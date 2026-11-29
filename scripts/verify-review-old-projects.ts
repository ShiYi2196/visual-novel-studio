import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { constants, createReadStream, promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { assetFiles, type Asset, type Project, type UiButtonState, type UiComponent } from '../src/core/model';
import { sameProjectValue } from '../src/core/project-history';
import { uiSkinAsset, uiStateColor, uiTextColor, uiTooltip } from '../src/core/ui';
import { resolveUiControllerPage } from '../src/core/ui-controller-routes';
import { resolveUiHierarchy, uiHierarchyProblems } from '../src/core/ui-hierarchy';
import { confirmationSlot } from '../src/core/ui-native-confirmation';
import { dialogueIndicatorSetting, pageAudioSetting, pageSoundSetting } from '../src/core/ui-page-media';
import { uiPageTheme } from '../src/core/ui-page-settings';
import { inspectLegacyUiMigration, migrateLegacyUiProject } from '../src/core/ui-project-migration';
import { validateProject } from '../src/core/validate';
import { parseProject } from '../src/desktop/project-store';
import { compileProject } from '../src/runtime/compiler';
import { installedExecutable, launchDesktopFixture } from './lib/desktop-fixture';
import { openUiPreviewWindow } from './lib/ui-preview-window';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

assert.equal(installedExecutable, undefined, '旧作迁移只用隔离开发版。');
const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const samePath = (left: string, right: string) => path.relative(left, right) === '';
assert.ok(samePath(root, await fs.realpath(root)), '工作区不能经由链接。');
const projectFilename = 'project.vns.json';
const works = [
  { name: '我的视觉小说0', count: 140, sha256: '774ad334a2e598375768bc647da77baf4b09e73137740f163578041817f913aa' },
  { name: '我的视觉小说1', count: 139, sha256: 'b909f48755116e508db2e9e85c47cc2dd0b60b897667a451feb4996ea88b0d3e' },
];
const screenshotPages = ['main', 'say', 'messageBox'] as const;
const isLegacy = (component: UiComponent) => !component.objectRoot && !component.objectId;
const sha = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT';

async function plainDirectory(directory: string, create = false) {
  if (create) await fs.mkdir(directory).catch(error => { if (error.code !== 'EEXIST') throw error; });
  const info = await fs.lstat(directory);
  assert.ok(info.isDirectory() && !info.isSymbolicLink() && samePath(directory, await fs.realpath(directory)), '目录不能经由链接：' + directory);
  return directory;
}

async function readOnlySource(directory: string, relative: string) {
  const segments = relative.split(/[/\\]/);
  assert.ok(segments.every(part => part && part !== '.' && part !== '..' && !/[\x00-\x1f:]/u.test(part) && !/[. ]$/u.test(part)), '文件名不在源目录白名单内。');
  let file = directory;
  for (const part of segments.slice(0, -1)) file = await plainDirectory(path.join(file, part));
  file = path.join(file, segments.at(-1)!);
  const info = await fs.lstat(file);
  assert.ok(info.isFile() && !info.isSymbolicLink() && samePath(file, await fs.realpath(file)), '只读取目录内普通文件。');
  return { file, size: info.size };
}

async function digestFile(file: string) {
  const hash = createHash('sha256');
  for await (const data of createReadStream(file, { flags: 'r' })) hash.update(data);
  return hash.digest('hex');
}

async function copyEvidenceAssets(project: Project, source: string, fixture: string) {
  const ids = new Set<string>(), assets = new Map(project.assets.map(asset => [asset.id, asset]));
  const collect = (value: unknown) => {
    if (typeof value === 'string' && assets.has(value)) ids.add(value);
    else if (value && typeof value === 'object') Object.values(value).forEach(collect);
  };
  for (const page of screenshotPages) {
    collect(project.ui.pages?.[page]);
    collect(project.ui.components.filter(component => component.page === page));
  }
  for (const value of [project.ui.fontAssetId, project.ui.menuBackgroundId, project.ui.menuMusicId, project.ui.hoverSoundId, project.ui.clickSoundId, project.ui.continueIndicatorId]) collect(value);
  const files = new Map<string, { source: string; bytes: number; sha256: string }>();
  const byAsset = new Map<string, string[]>();
  let bytes = 0;
  for (const id of ids) {
    const asset = assets.get(id)!;
    assert.ok(!asset.externalPath && !Object.keys(asset.externalFiles ?? {}).length && asset.kind !== 'script', '禁止读取外部路径或脚本。');
    const relativeFiles = assetFiles(asset).map(relative => relative.replaceAll('\\', '/'));
    byAsset.set(id, relativeFiles);
    for (const relative of relativeFiles) {
      assert.match(relative, /^assets\/.+\.(?:png|jpe?g|webp|ogg|wav|mp3|ttf|otf|atlas|json)$/iu, '只复制三页明示引用的媒体。');
      if (files.has(relative)) continue;
      const sourceFile = await readOnlySource(source, relative);
      bytes += sourceFile.size;
      assert.ok(bytes <= 64 * 1024 * 1024 && files.size < 80, '证据素材超出单份作品的范围上限。');
      const destination = path.join(fixture, relative);
      await fs.mkdir(path.dirname(destination), { recursive: true });
      const hash = await digestFile(sourceFile.file);
      await fs.copyFile(sourceFile.file, destination, constants.COPYFILE_EXCL);
      assert.equal(await digestFile(destination), hash, '隔离素材内容不一致。');
      files.set(relative, { source: sourceFile.file, bytes: sourceFile.size, sha256: hash });
    }
  }
  return { bytes, files, byAsset };
}

const persisted = (value: unknown) => JSON.parse(JSON.stringify(value)) as unknown;
const identity = (value: unknown) => sha(JSON.stringify(value));
function same(actual: unknown, expected: unknown, message: string) { assert.ok(sameProjectValue(actual, expected), message); }

function metadata(asset: Asset) {
  const { path: _path, spine, ...metadata } = asset;
  if (!spine) return metadata;
  const { atlasPath: _atlas, pages, ...schema } = spine;
  return { ...metadata, spine: { ...schema, pages: pages.map(({ path: _page, ...item }) => item) } };
}

function untouchedContent(project: Project) {
  const { ui: _ui, schemaVersion: _format, assets: _assets, blueprints: _blueprints, timelinePresets: _timelines, ...other } = project;
  return other;
}

function appearance(project: Project) {
  const { components: _components, menuMusicId: _music, menuMusicFade: _fade, continueIndicatorId: _indicator, continueIndicatorWidth: _markerWidth, ...other } = project.ui;
  return other;
}

function exactFields<Component extends object, Key extends keyof Component>(record: Component, keys: readonly Key[]) {
  return Object.fromEntries(keys.map(key => [key, record[key]]));
}

const actionFields = ['action', 'blueprintId', 'preference', 'preferenceCharacterId', 'preferenceValue', 'events', 'shortcut', 'clickSoundId', 'hoverSoundId', 'disabled', 'enabledWhen', 'selectedWhen', 'nativeSlot', 'confirmBeforeClick'] as const;
const layoutFields = ['x', 'y', 'width', 'height', 'layer', 'childLayer', 'inheritState', 'layout', 'editor', 'active', 'visible', 'visibleWhen', 'saveMode'] as const;
const backgroundFields = { idle: 'background', hover: 'hoverBackground', pressed: 'pressedBackground', selected: 'selectedBackground', disabled: 'disabledBackground' } as const;

function assertUiMeaning(before: Project, after: Project, count: number) {
  const beforeRows = before.ui.components, afterRows = after.ui.components;
  assert.equal(beforeRows.length, count);
  assert.deepEqual(uiHierarchyProblems(afterRows), []);
  assert.equal(afterRows.filter(isLegacy).length, 0);
  assert.equal(new Set(afterRows.map(component => component.id)).size, afterRows.length);
  same(appearance(after), appearance(before), '画布页面设置与非迁移外观配置有变化。');
  same(pageAudioSetting(after, 'ui:main')?.setting, pageAudioSetting(before, 'ui:main')?.setting, '标题音乐设置有变化。');
  same(exactFields(dialogueIndicatorSetting(after), ['assetId', 'width']), exactFields(dialogueIndicatorSetting(before), ['assetId', 'width']), '对白继续提示有变化。');
  const byId = new Map(afterRows.map(component => [component.id, component]));
  const ownerOf = (id: string) => byId.get(id)?.objectId;
  const viewport = { width: before.width, height: before.height };
  const pages = new Set(beforeRows.map(component => component.page));
  for (const page of pages) {
    const pageId = 'ui:' + page;
    same(pageSoundSetting(after, pageId), pageSoundSetting(before, pageId), `${pageId} 的默认按钮音效有变化。`);
    const oldResolved = resolveUiControllerPage(before, beforeRows.filter(component => component.page === page), pageId);
    const newResolved = resolveUiControllerPage(after, afterRows.filter(component => component.page === page), pageId);
    assert.deepEqual(newResolved.problems, oldResolved.problems, `${pageId} 迁移新增控制器接线问题。`);
    const oldPaint = resolveUiHierarchy(oldResolved.components, { viewport, design: true });
    const newPaint = resolveUiHierarchy(newResolved.components, { viewport, design: true });
    const oldIds = new Set(oldPaint.map(row => row.component.id)), newById = new Map(newPaint.map(row => [row.component.id, row]));
    assert.deepEqual(newPaint.filter(row => oldIds.has(row.component.id)).map(row => row.component.id), [...oldIds], `${pageId} 绘制层序有变化。`);
    const theme = uiPageTheme(before, pageId);
    for (const old of oldResolved.components) {
      const owner = byId.get(ownerOf(old.id) ?? ''), next = newResolved.components.find(component => component.id === old.id);
      assert.ok(owner?.objectRoot && next?.objectId === owner.id, `${old.id} 原功能身份缺少对应对象。`);
      assert.equal(owner!.parentId, old.parentId ? ownerOf(old.parentId) : undefined, `${old.id} 父子关系有变化。`);
      same(exactFields(owner!, layoutFields), exactFields(old, layoutFields), `${old.id} 布局或可见性设置有变化。`);
      assert.equal(owner!.style?.opacity, old.style?.opacity);
      assert.equal(owner!.style?.playerOpacity, old.style?.playerOpacity);
      const members = newResolved.components.filter(component => component.objectId === owner!.id);
      const projected = newById.get(old.id), original = oldPaint.find(row => row.component.id === old.id);
      assert.ok(original?.geometry && projected?.geometry, `${old.id} 缺少迁移前后的有效几何。`);
      assert.equal(projected.visible, original.visible, `${old.id} 绘制可见性有变化。`);
      for (const field of ['x', 'y', 'width', 'height'] as const) assert.ok(Math.abs(projected.geometry.bounds[field] - original.geometry.bounds[field]) < 1e-7, `${old.id} 实际 ${field} 有变化。`);
      if (old.kind !== 'button') {
        const omitOwnerFields = ({ objectId: _object, name: _name, id: _id, kind: _kind, style, controller: _logic, ...component }: UiComponent) => {
          const { opacity: _opacity, playerOpacity: _playerOpacity, ...memberStyle } = style ?? {};
          const omit: Set<string> = new Set([...layoutFields, 'parentId', 'disabled', 'selectedWhen', 'enabledWhen']);
          if (old.page === 'messageBox' && before.ui.pages?.messageBox?.layout === 'custom' && old.binding === 'confirmation' && !old.nativeSlot && next?.nativeSlot === confirmationSlot.confirmation) omit.add('nativeSlot');
          return { ...Object.fromEntries(Object.entries(component).filter(([key]) => !omit.has(key))), style: memberStyle };
        };
        assert.equal(next!.kind, old.kind === 'panel' ? 'image' : old.kind);
        same(omitOwnerFields(next!), omitOwnerFields(old), `${old.id} 功能数据、原生绑定或组件样式有变化。`);
        continue;
      }
      assert.equal(next!.kind, 'button');
      same(exactFields(next!, actionFields), exactFields(old, actionFields), `${old.id} 点击事件、动作、音效或启用条件有变化。`);
      assert.equal(uiTooltip(next!), uiTooltip(old), `${old.id} 悬停提示有变化。`);
      const image = members.find(component => component.kind === 'image'), caption = members.find(component => component.kind === 'text');
      assert.ok(image && image.objectId === next!.objectId);
      assert.equal(Boolean(caption), !old.skin?.hideText);
      if (caption) {
        assert.equal(caption.text, old.text);
        const captionFields = ['fontAssetId', 'fontSize', 'textColor', 'hoverTextColor', 'disabledTextColor', 'selectedTextColor', 'outlineWidth', 'outlineColor', 'outlineOpacity', 'shadowX', 'shadowY', 'shadowBlur', 'shadowSpread', 'shadowColor', 'shadowOpacity'] as const;
        same(exactFields(caption.style ?? {}, captionFields), exactFields(old.style ?? {}, captionFields), `${old.id} 文字外观有变化。`);
      }
      for (const state of Object.keys(backgroundFields) as UiButtonState[]) {
        const asset = uiSkinAsset({ ...old.skin, idle: old.assetId ?? old.skin?.idle }, state);
        assert.equal(uiSkinAsset({ ...image.skin, idle: image.assetId }, state), asset, `${old.id} ${state} 素材有变化。`);
        assert.equal(image.style?.[backgroundFields[state]], asset ? '#00000000' : uiStateColor(old, state, theme.accent));
        if (caption) assert.equal(uiTextColor(caption, theme, state), uiTextColor(old, theme, state));
      }
    }
  }
  return { pages: pages.size, objects: afterRows.filter(component => component.objectRoot).length, components: afterRows.filter(component => component.objectId).length };
}

async function expectLoadedImages(container: Locator) {
  const probes = container.locator('img[data-ui-image-probe]');
  await expect.poll(() => probes.evaluateAll(images => images.length > 0 && images.every(image => image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0)), { timeout: 15_000 }).toBe(true);
}

async function captureCanvases(editor: Page, output: string, phase: string, confirmationId: string) {
  const picker = editor.getByLabel('设计页面', { exact: true });
  for (const kind of screenshotPages) {
    await picker.selectOption(kind);
    const canvas = editor.locator('.ui-canvas.page-' + kind);
    await expect(canvas).toBeVisible();
    if (kind === 'messageBox') {
      const caption = canvas.locator(`[data-component-id="${confirmationId}"]`).getByLabel('确认提示', { exact: true }).locator(':scope > div');
      const sample = editor.getByLabel('样例文案', { exact: true });
      await editor.getByLabel('底层参考画面', { exact: true }).selectOption('main');
      await expectLoadedImages(canvas.locator('[data-reference-page="main"]'));
      await expect(canvas.locator('.ui-confirmation-native')).toHaveCount(0);
      await sample.selectOption('long');
      await expect(caption).toContainText('即将离开当前页面');
      await sample.selectOption('short');
      await expect(caption).toHaveText('确定要继续吗？');
    }
    await expectLoadedImages(canvas);
    await canvas.screenshot({ path: path.join(output, `${phase}-${kind}.png`), animations: 'disabled' });
  }
  await picker.selectOption('main');
  await expectLoadedImages(editor.locator('.ui-canvas.page-main'));
}

async function tryTitleToggle(app: ElectronApplication, editor: Page, id: string, targetId: string, output: string, phase: string) {
  const preview = await openUiPreviewWindow(app, editor);
  const main = preview.locator('[data-preview-page="ui:main"]');
  const component = (item: string) => main.locator(`[data-preview-component="${item}"]`);
  const button = component(id), target = component(targetId);
  await expect(target).toBeVisible();
  await expect(button).toHaveAttribute('role', 'button');
  await button.focus();
  await button.press('Enter');
  await expect(target).toHaveCount(0);
  await preview.screenshot({ path: path.join(output, `${phase}-title-toggle.png`), animations: 'disabled' });
  await button.press('Enter');
  await expect(target).toBeVisible();
  await preview.close();
}

function titleToggle(project: Project) {
  const graph = project.blueprints.find(item => item.uiPageId === 'ui:main' && item.nodes.some(node => node.type === 'getUiProperty' && node.properties.property === 'visible'));
  const read = graph?.nodes.find(node => node.type === 'getUiProperty' && node.properties.property === 'visible');
  assert.ok(graph && read);
  const wire = graph.links.find(link => link.toNodeId === read.id && link.toPinId === 'componentId');
  const target = wire ? graph.nodes.find(node => node.id === wire.fromNodeId)?.properties.value : read.properties.componentId;
  const button = graph.nodes.find(node => node.type === 'eventClick')?.properties.componentId;
  assert.ok(typeof target === 'string' && typeof button === 'string');
  return { graph, target, button };
}

const parent = await plainDirectory(path.join(await plainDirectory(path.join(root, 'artifacts'), true), 'code-review-fixes-2026-11-29'), true);
const output = await fs.mkdtemp(path.join(await plainDirectory(path.join(parent, 'old-projects'), true), 'run-'));
const scratch = await plainDirectory(path.join(output, 'scratch'), true);
const report = { passed: false, works: [] as Record<string, unknown>[], cleanup: undefined as unknown, failure: undefined as string | undefined };
const failures: unknown[] = [];

function assertNoNewErrors(before: ReturnType<typeof validateProject>, after: ReturnType<typeof validateProject>, message: string) {
  const expected = before.filter(issue => issue.severity === 'error').map(issue => JSON.stringify([issue.code, issue.message]));
  for (const issue of after.filter(issue => issue.severity === 'error')) {
    const index = expected.indexOf(JSON.stringify([issue.code, issue.message]));
    assert.ok(index >= 0, `${message}：${issue.message}`);
    expected.splice(index, 1);
  }
}

for (const [index, work] of works.entries()) {
  const result: Record<string, unknown> = { name: work.name, expected: work.count, status: 'running' };
  report.works.push(result);
  const evidence = await plainDirectory(path.join(output, `work-${index}`), true), isolated = await plainDirectory(path.join(scratch, `work-${index}`), true);
  const fixture = await plainDirectory(path.join(isolated, 'fixture'), true), fixtureFile = path.join(fixture, projectFilename);
  const profile = await plainDirectory(path.join(isolated, 'profile'), true);
  const env = { APPDATA: path.join(isolated, 'roaming'), LOCALAPPDATA: path.join(isolated, 'local'), TEMP: path.join(isolated, 'temp'), TMP: path.join(isolated, 'temp'), TMPDIR: path.join(isolated, 'temp'), VNS_CONTENT_ROOT: path.join(isolated, 'content'), VNS_TEST_ROOT: isolated };
  const previous = new Map(Object.keys(env).map(name => [name, process.env[name]]));
  const rendererErrors: string[] = [], processExits: { pid?: number; exitCode: number | null }[] = [];
  let sourceFile: string | undefined, sourceSha: string | undefined, app: ElectronApplication | undefined, editor: Page | undefined;
  const quit = async () => {
    if (!app) return;
    const owned = app, child = owned.process();
    try {
      await owned.evaluate(({ BrowserWindow }) => { for (const window of BrowserWindow.getAllWindows()) window.close(); });
      await expect.poll(() => child.exitCode, { timeout: 15_000 }).toBe(0);
    } finally {
      if (child.exitCode === null) await owned.close();
      processExits.push({ pid: child.pid, exitCode: child.exitCode });
      app = undefined;
    }
  };
  const launch = async (name: string) => {
    const owned = app = await launchDesktopFixture({ root, projectFile: fixtureFile, profile });
    const watch = (page: Page) => page.on('pageerror', error => rendererErrors.push(error.message));
    owned.on('window', watch);
    editor = await owned.firstWindow(); watch(editor);
    editor.setDefaultTimeout(15_000);
    await expect(editor.locator('.project-title strong')).toHaveText(name, { timeout: 45_000 });
    assert.ok(samePath(fileURLToPath(editor.url()), path.join(root, 'dist', 'index.html')), '只运行此次开发构建。');
    const session = await editor.evaluate(() => window.studio!.getInitial());
    assert.ok(session.path && samePath(fixtureFile, session.path), '桌面不得打开原作或其他工程。');
    await editor.getByRole('navigation', { name: '工作区' }).getByRole('button', { name: '界面', exact: true }).click();
    await expect(editor.getByLabel('设计页面', { exact: true })).toBeVisible({ timeout: 15_000 });
    return { owned, page: editor, opened: session.project };
  };
  const trigger = (page: Page) => page.getByRole('button', { name: '一键迁移旧版控件为对象＋组件…', exact: true });
  try {
    const source = await plainDirectory(path.join(path.dirname(root), work.name));
    sourceFile = (await readOnlySource(source, projectFilename)).file;
    const bytes = await fs.readFile(sourceFile), raw = JSON.parse(bytes.toString('utf8')) as Project;
    sourceSha = sha(bytes);
    result.source = { path: sourceFile, bytes: bytes.length, beforeSha256: sourceSha, storedFormat: raw.schemaVersion };
    assert.equal(sourceSha, work.sha256, '真实原件与本轮只读基线不一致。');
    assert.equal(raw.ui.components.filter(isLegacy).length, work.count);
    await fs.writeFile(fixtureFile, bytes, { flag: 'wx' });
    assert.equal(await digestFile(fixtureFile), sourceSha);
    const prepared = parseProject(raw).project;
    assert.ok(prepared.assets.every(asset => !asset.externalPath && !Object.keys(asset.externalFiles ?? {}).length), '不对含外部引用的作品发起桌面验收。');
    const copied = await copyEvidenceAssets(prepared, source, fixture);
    result.evidenceMedia = { files: copied.files.size, bytes: copied.bytes, assetRecords: copied.byAsset.size, physicalCopies: true, sharedCacheUsed: false };
    for (const directory of new Set(Object.values(env))) await fs.mkdir(directory, { recursive: true });
    Object.assign(process.env, env);

    const { owned, page, opened: before } = await launch(prepared.name);
    const options = { scope: 'all', includePageMedia: true, skipUnsupported: false } as const;
    const expected = inspectLegacyUiMigration(before, options);
    result.plan = { ...expected, skipped: expected.skipped.map(({ componentId, pageId, reason }) => ({ componentId, pageId, reason })) };
    const confirmation = before.ui.components.find(component => component.page === 'messageBox' && component.binding === 'confirmation');
    assert.ok(confirmation);
    await expect(trigger(page)).toBeVisible();
    await captureCanvases(page, evidence, 'before', confirmation.id);
    const toggle = titleToggle(before);
    await tryTitleToggle(owned, page, toggle.button, toggle.target, evidence, 'before');
    await trigger(page).click();
    const dialog = page.getByRole('dialog', { name: '旧版控件迁移为对象＋组件' });
    await dialog.getByLabel('整个作品').check();
    await dialog.getByLabel(/同时迁移旧版标题音乐/).check();
    await expect(dialog.getByRole('status')).toHaveText(`发现旧版控件 ${work.count} 个：将拆分图文按钮 ${expected.buttonSplitCount} 个，转换其他控件 ${expected.controlCount} 个，保留 ${expected.skipped.length} 个。`);
    await page.screenshot({ path: path.join(evidence, 'migration-preview.png'), animations: 'disabled' });
    assert.deepEqual(expected.skipped, [], '真正的一键验收不接受跳过旧控件。');
    assert.ok(expected.canApply);
    await dialog.getByRole('button', { name: '开始迁移', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(trigger(page)).toHaveCount(0);
    assert.equal(await digestFile(fixtureFile), sourceSha, '提交界面草稿尚未保存，不应改写主工程文件。');
    await page.getByRole('button', { name: '撤销', exact: true }).click();
    await expect(trigger(page)).toBeVisible();
    await page.getByRole('button', { name: '重做', exact: true }).click();
    await expect(trigger(page)).toHaveCount(0);
    result.undoRedo = true;
    await captureCanvases(page, evidence, 'after', confirmation.id);
    await page.screenshot({ path: path.join(evidence, 'object-hierarchy.png'), animations: 'disabled' });
    await tryTitleToggle(owned, page, toggle.button, toggle.target, evidence, 'after');

    await page.getByRole('button', { name: '保存界面', exact: true }).click();
    await expect(page.locator('.ui-save-status')).toHaveText('已保存', { timeout: 45_000 });
    assert.equal(await digestFile(fixtureFile + '.previous'), sourceSha, '显式保存应保留隔离副本的原字节备份。');
    const disk = await fs.readFile(fixtureFile);
    const saved = parseProject(JSON.parse(disk.toString('utf8'))).project;
    result.saved = { sha256: sha(disk), format: saved.schemaVersion };
    same(untouchedContent(saved), untouchedContent(before), '非界面作品内容（剧情、角色、变量、扩展等）不能变化。');
    same(saved.assets.map(metadata), before.assets.map(metadata), '所有素材 ID、分类及元数据应保留。');
    assert.deepEqual(saved.assets.map(asset => asset.id), raw.assets.map(asset => asset.id), '真实原文件素材编号与顺序保持。');
    for (const asset of saved.assets) {
      const oldFiles = copied.byAsset.get(asset.id);
      if (!oldFiles) continue;
      for (const [fileIndex, relative] of assetFiles(asset).entries()) {
        const copiedFile = await readOnlySource(fixture, relative);
        assert.equal(await digestFile(copiedFile.file), copied.files.get(oldFiles[fileIndex])?.sha256, `${asset.id} 保存后的媒体字节有变化。`);
      }
    }
    const migrated = migrateLegacyUiProject(before, options).project;
    same(saved.ui, migrated.ui, '桌面保存未保留核心给出的完整迁移结果。');
    same(saved.blueprints, migrated.blueprints, '桌面保存改变了迁移蓝图结果。');
    same(saved.timelinePresets, migrated.timelinePresets, '桌面保存改变了迁移时间轴结果。');
    const nextToggle = titleToggle(saved);
    same(nextToggle.graph.links, toggle.graph.links, '标题开关连线必须保留。');
    assert.equal(nextToggle.button, toggle.button);
    assert.equal(nextToggle.target, saved.ui.components.find(item => item.id === toggle.target)?.objectId, '标题显隐必须改接新的布局对象。');
    result.topology = assertUiMeaning(before, saved, work.count);
    const previousIssues = validateProject(before), nextIssues = validateProject(saved);
    const previousCompilerIssues = compileProject(before).diagnostics, nextCompilerIssues = compileProject(saved).diagnostics;
    assertNoNewErrors(previousIssues, nextIssues, '迁移新增项目诊断错误');
    assertNoNewErrors(previousCompilerIssues, nextCompilerIssues, '迁移新增编译错误');
    const errorCount = (issues: typeof nextIssues) => issues.filter(issue => issue.severity === 'error').length;
    result.preserved = { assets: saved.assets.length, nodes: saved.nodes.length, storySha256: identity(untouchedContent(saved)), errorsBefore: errorCount(previousIssues), errorsAfter: errorCount(nextIssues), compilerErrorsBefore: errorCount(previousCompilerIssues), compilerErrorsAfter: errorCount(nextCompilerIssues) };
    const repeat = inspectLegacyUiMigration(saved, options);
    assert.equal(repeat.legacyCount, 0); assert.equal(repeat.canApply, false);
    await quit();

    const reopened = await launch(saved.name);
    await expect(trigger(reopened.page)).toHaveCount(0);
    same(persisted(reopened.opened), persisted(saved), '真实关闭后重开，持久化内容有变化。');
    await tryTitleToggle(reopened.owned, reopened.page, toggle.button, toggle.target, evidence, 'reopened');
    await quit();
    assert.equal(await digestFile(fixtureFile), sha(disk));
    assert.deepEqual(rendererErrors, []);
    result.reopened = true;
    result.status = 'passed';
  } catch (error) {
    result.status = 'failed'; result.failure = String(error); failures.push(error);
    if (editor && !editor.isClosed()) await editor.screenshot({ path: path.join(evidence, 'failure.png') }).catch(() => undefined);
  } finally {
    await quit().catch(error => { failures.push(error); result.closeFailure = String(error); result.status = 'failed'; });
    for (const [name, previousValue] of previous) { if (previousValue === undefined) delete process.env[name]; else process.env[name] = previousValue; }
    if (sourceFile && sourceSha) try {
      const afterSha256 = await digestFile(sourceFile);
      Object.assign(result.source as object, { afterSha256, unchanged: afterSha256 === sourceSha });
      assert.equal(afterSha256, sourceSha, '真实原件校验和改变。');
    } catch (error) { failures.push(error); result.sourceFailure = String(error); result.status = 'failed'; }
    result.processExits = processExits;
    result.rendererErrors = rendererErrors;
  }
}

try {
  report.cleanup = await cleanVerificationDirectories(output, ['scratch']);
  const cleanup = report.cleanup as Awaited<ReturnType<typeof cleanVerificationDirectories>>;
  assert.deepEqual(cleanup.errors, []);
  await fs.lstat(scratch).then(() => assert.fail('专项隔离目录仍存在。'), error => { if (!missing(error)) throw error; });
} catch (error) { failures.push(error); }
report.passed = failures.length === 0;
report.failure = failures.map(String).join('\n') || undefined;
await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
console.log(output);
if (failures.length) throw new AggregateError(failures, '旧作副本迁移验收失败。');
