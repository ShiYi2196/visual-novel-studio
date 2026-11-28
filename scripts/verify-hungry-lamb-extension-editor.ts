import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect as baseExpect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { extensionCoverPath } from '../src/core/extension-cover';
import { extensionMediaDigest, extensionMediaPath, type ExtensionSource } from '../src/core/extension-package';
import { samePage, visiblePage, type ManagedPage } from '../src/core/extension-pages';
import { adoptedPage, extensionResourceModified } from '../src/core/extensions';
import { assetFiles, type Project, type UiComponent } from '../src/core/model';
import { isTimelineResource } from '../src/core/project-resources';
import { uiPageControllerProjection } from '../src/core/ui-logic';
import { pageAudioSetting } from '../src/core/ui-page-media';
import { ExtensionLibrary, extensionManifestFile, readExtensionFolder } from '../src/desktop/extension-library';
import { PROJECT_FILENAME } from '../src/desktop/project-store';
import { digest, inside, isolate, readProject, regular } from './lib/bundled-components-fixture';
import { installedExecutable, launchDesktopFixture } from './lib/desktop-fixture';
import { openExtensionDisclosure } from './lib/extension-disclosure';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

assert.ok(!installedExecutable, '只验收统一构建后的开发版，不启动安装版。');
const root = await fs.realpath(fileURLToPath(new URL('..', import.meta.url)));
assert.equal(path.relative(root, await fs.realpath('.')), '', '请从 editor 目录运行。');
const evidenceRoot = inside(root, process.env.VNS_HUNGRY_LAMB_EVIDENCE ?? 'artifacts/hungry-lamb-package-2026-11-27');
for (const directory of [path.dirname(evidenceRoot), evidenceRoot, inside(evidenceRoot, 'editor')]) {
  await fs.mkdir(directory).catch(error => { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; });
  assert.equal(path.relative(directory, await fs.realpath(directory)), '');
  assert.ok((await fs.lstat(directory)).isDirectory());
}
const output = await fs.mkdtemp(inside(evidenceRoot, 'editor/run-')), scratch = inside(output, 'scratch');
const profile = inside(scratch, 'profile'), projects = inside(scratch, 'projects'), promptLog = inside(scratch, 'close-prompts.jsonl');
const mediaId = 'local.hungry-lamb-interface', retiredId = 'studio.hungry-lamb-interface-layout';
type Slot = 'save' | 'preferences' | 'gallery';
const expect = baseExpect.configure({ timeout: 45_000 });
const checks: string[] = [], errors: string[] = [], shots: string[] = [], inspected: Record<string, unknown> = {};
const dialogs: { phase: string; type: string; message: string }[] = [];
const processes: { pid?: number; code?: number | null; signal?: string | null; normal: boolean }[] = [];
const hashes = new Map<string, string>(), renderers = new Map<string, string>();
let app: ElectronApplication | undefined, page: Page | undefined, extension: Page | undefined;
let isolation: Awaited<ReturnType<typeof isolate>> | undefined, phase = '准备隔离验收', failure = '';
const previousTestRoot = process.env.VNS_TEST_ROOT;
const main = () => { assert.ok(page && !page.isClosed()); return page; };
const manager = () => { assert.ok(extension && !extension.isClosed()); return extension.getByRole('dialog', { name: '扩展', exact: true }); };
const catalog = () => manager().getByRole('region', { name: '扩展列表', exact: true });
const details = () => manager().getByRole('region', { name: '扩展详情', exact: true });
const button = (surface: Page | Locator, name: string) => surface.getByRole('button', { name, exact: true });
const card = (id: string) => catalog().locator(`[data-extension-id="${id}"]`);
const record = (text: string) => { checks.push(text); console.log('通过：' + text); };
const sourceHash = async (file: string) => { const value = await digest(await regular(file)); if (hashes.has(file)) assert.equal(value, hashes.get(file), file); else hashes.set(file, value); return value; };
const watch = (surface: Page) => {
  surface.setDefaultTimeout(45_000); surface.on('pageerror', error => errors.push(error.message));
  surface.on('dialog', async dialog => {
    const entry = { phase, type: dialog.type(), message: dialog.message() }; dialogs.push(entry);
    console.log('编辑器对话框：' + JSON.stringify(entry)); await dialog.dismiss();
  });
};
const within = (parent: string, child: string) => { const relative = path.relative(parent, child); return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative); };

function explicitInput(key: string) {
  const value = process.env[key]; assert.ok(value && path.isAbsolute(value), `请显式设置 ${key} 的本轮绝对路径。`);
  const result = path.resolve(value);
  assert.ok(!within(path.resolve(root, '../我的视觉小说1'), result), '验收不能读取真实作品。');
  assert.ok(!within(inside(root, 'artifacts'), result) || within(evidenceRoot, result), '验收不得进入其他批次的证据或临时目录。');
  return result;
}

async function shot(name: string, surface: Page | Locator = main()) { const file = name + '.png'; await surface.screenshot({ path: inside(output, file) }); shots.push(file); }

async function inspectPageGallery() {
  const gallery = details().getByRole('region', { name: '界面预览', exact: true });
  const select = gallery.getByRole('combobox', { name: '预览界面', exact: true });
  await expect(select).toBeVisible({ timeout: 120_000 });
  const pages = await select.locator('option').evaluateAll(options => options.map(option => ({ id: (option as HTMLOptionElement).value, name: option.textContent! })));
  assert.equal(pages.length, 11);
  await button(gallery, '下一张界面').click(); await expect(select).toHaveValue(pages[1].id);
  await button(gallery, '上一张界面').click(); await expect(select).toHaveValue(pages[0].id);
  await button(gallery, '上一张界面').press('ArrowLeft'); await expect(select).toHaveValue(pages.at(-1)!.id);
  await button(gallery, '上一张界面').press('ArrowRight'); await expect(select).toHaveValue(pages[0].id);
  const viewport = await gallery.locator('.extension-page-viewport').boundingBox(); assert.ok(viewport);
  assert.ok(Math.abs(viewport.width / viewport.height - 16 / 9) < .01, '预览框应贴合实际图片，不留过宽的左右空栏。');
  const navigation = [];
  for (const direction of ['上一张界面', '下一张界面']) {
    const arrow = button(gallery, direction), bounds = await arrow.boundingBox(); assert.ok(bounds);
    assert.ok(bounds.x > viewport.x && bounds.x + bounds.width < viewport.x + viewport.width);
    assert.ok(Math.abs(bounds.y + bounds.height / 2 - viewport.y - viewport.height / 2) < 2);
    assert.ok(direction === '上一张界面' ? bounds.x + bounds.width < viewport.x + viewport.width / 3 : bounds.x > viewport.x + viewport.width * 2 / 3);
    const style = await arrow.evaluate(element => { const style = getComputedStyle(element); return { blur: style.backdropFilter, color: style.color, opacity: Number(style.opacity) }; });
    assert.notEqual(style.blur, 'none'); navigation.push({ direction, bounds, style });
  }
  inspected.previewNavigation = navigation;
  await button(gallery, '下一张界面').hover();
  await expect.poll(() => button(gallery, '下一张界面').evaluate(element => getComputedStyle(element).opacity)).toBe('1');
  await shot('01a-preview-navigation-hover', gallery);
  await gallery.locator('h4').click();
  await shot('01a-preview-navigation', gallery);
  for (const [index, item] of pages.entries()) {
    await select.selectOption(item.id);
    const canvas = gallery.locator('.extension-page-canvas');
    await expect(canvas).toHaveAttribute('aria-label', item.name + '外观预览');
    if (item.id === 'page_staff') await expect(canvas).toContainText('返回');
    else await expect.poll(() => canvas.locator('img').evaluateAll(images => images.filter(image => (image as HTMLImageElement).naturalWidth > 0).length), { timeout: 120_000 }).toBeGreaterThan(0);
    if (item.id === 'page_choice') {
      for (const text of ['一起继续前行', '先在这里休息', '询问前方的道路']) await expect(canvas.getByText(text, { exact: true })).toBeVisible();
    }
    if (item.id === 'page_history') {
      await expect(canvas).toContainText('别着急，故事才刚刚开始。');
      await expect(canvas.locator('[data-history-viewport]')).toBeVisible();
      await expect.poll(() => canvas.locator('[data-history-viewport]').evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true);
      await expect(canvas.locator('[data-flow-scrollbar="vertical"][aria-label="历史对话滚动条"]')).toBeVisible();
    }
    if (item.id === 'page_preferences') {
      const resolution = canvas.locator('[data-preview-component="hl_settings_resolution"] select');
      await expect(resolution.locator('option:checked')).toHaveText('1280 × 720');
      await expect(canvas.locator('[data-preview-component="hl_settings_resolution"] .ui-skin-image')).toBeVisible();
      await expect.poll(() => resolution.evaluate(element => {
        const style = getComputedStyle(element), measurement = document.createElement('canvas').getContext('2d')!;
        measurement.font = style.font;
        const horizontal = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight), vertical = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
        return style.appearance === 'none' && style.backgroundColor === 'rgba(0, 0, 0, 0)' && element.clientHeight - vertical >= parseFloat(style.fontSize) && element.clientWidth - horizontal >= measurement.measureText((element as HTMLSelectElement).selectedOptions[0].text).width;
      })).toBe(true);
    }
    if (item.id === 'page_main') {
      const version = canvas.locator('[data-preview-component="hl_title_version"] .ui-text-content');
      await expect(version).toHaveText(/^Version: \S+/);
      await expect.poll(() => version.evaluate(element => {
        const range = document.createRange(); range.selectNodeContents(element);
        return getComputedStyle(element).scrollbarWidth === 'none' && range.getClientRects().length === 1 && range.getBoundingClientRect().width <= element.clientWidth + 1;
      })).toBe(true);
    }
    await expect(gallery.getByText('这张界面暂时无法预览。', { exact: true })).toHaveCount(0);
    await shot('01a-preview-' + String(index + 1).padStart(2, '0'), gallery);
  }
  await select.selectOption(pages[0].id);
  await expect.poll(() => gallery.locator('.extension-page-canvas img').evaluateAll(images => images.length > 0 && images.every(image => (image as HTMLImageElement).complete && (image as HTMLImageElement).naturalWidth > 0)), { timeout: 120_000 }).toBe(true);
  inspected.pageGallery = pages;
}

async function checkDevelopmentCopy(source: ExtensionSource, recipientFile: string) {
  assert.ok(app && extension); const before = await digest(recipientFile), libraryRoot = inside(profile, 'extensions');
  const library = new ExtensionLibrary(libraryRoot, inside(root, 'resources/extensions'));
  const cached = await library.getDirectory(mediaId, source.manifest.version); assert.ok(within(libraryRoot, cached), '开发副本必须取自本轮导入的共享包。');
  assert.deepEqual(await library.source(mediaId, source.manifest.version), source);
  await sourceHash(inside(cached, extensionManifestFile)); assert.equal(await sourceHash(inside(cached, PROJECT_FILENAME)), source.manifest.project);
  for (const file of source.manifest.files) assert.equal(await sourceHash(inside(cached, extensionMediaPath(file.sha256, file.path))), file.sha256);
  const parent = inside(scratch, 'development'); await fs.mkdir(parent);
  await app.evaluate(({ dialog }, directory) => {
    dialog.showOpenDialog = async (...args: unknown[]) => {
      const options = args.at(-1) as Electron.OpenDialogOptions;
      if (!options.title?.includes('开发副本的保存位置') || !options.properties?.includes('openDirectory')) throw new Error('创建开发副本没有请求选择保存目录。');
      return { canceled: false, filePaths: [directory] };
    };
  }, parent);
  await openExtensionDisclosure(details(), '开发者选项'); await button(details(), '创建开发副本…').click();
  const confirmation = extension.getByRole('dialog', { name: '创建开发副本', exact: true }); await button(confirmation, '选择位置并创建').click();
  await expect(confirmation.getByRole('heading', { name: '开发副本已创建', exact: true })).toBeVisible({ timeout: 180_000 });
  const directory = inside(parent, `${mediaId}-${source.manifest.version}-dev`), projectFile = inside(directory, PROJECT_FILENAME);
  await expect(confirmation.locator('[data-development-project]')).toHaveText(projectFile); await shot('01-development-copy', extension);
  const copy = await readProject(projectFile); assert.notEqual(copy.id, source.project.id); assert.deepEqual(copy.extensions?.installed ?? [], []);
  assert.deepEqual(copy.ui, source.project.ui); assert.deepEqual(copy.blueprints, source.project.blueprints); assert.deepEqual(copy.timelinePresets, source.project.timelinePresets);
  assert.deepEqual(copy.assets.map(asset => asset.id).sort(), source.project.assets.map(asset => asset.id).sort());
  const declared = new Map(source.manifest.files.map(file => [file.path, file.sha256])), verified = new Map<string, string>();
  for (const original of source.project.assets) {
    const asset = copy.assets.find(item => item.id === original.id); assert.ok(asset && asset.kind === original.kind);
    assert.ok(!asset.sourcePath && !asset.externalPath && !Object.keys(asset.externalFiles ?? {}).length);
    const paths = assetFiles(asset), originals = assetFiles(original); assert.equal(paths.length, originals.length);
    for (const [index, relative] of paths.entries()) {
      const expected = declared.get(originals[index].replaceAll('\\', '/')); assert.ok(expected);
      if (!verified.has(relative)) verified.set(relative, await digest(await regular(inside(directory, relative))));
      assert.equal(verified.get(relative), expected, `开发副本未带齐原文件：${relative}`);
    }
  }
  const mainPage = uiPageControllerProjection(copy, 'ui:main'); assert.deepEqual(mainPage.problems, []);
  const start = mainPage.components.find(part => part.kind === 'button' && part.action === 'start'); assert.ok(start);
  const wired = (id: string | null | undefined, kind: Project['assets'][number]['kind']) => {
    const asset = copy.assets.find(item => item.id === id && item.kind === kind); assert.ok(asset && verified.has(asset.path), `开发副本缺少已接线的 ${kind} 素材：${id}`);
    return { id: asset.id, sha256: verified.get(asset.path) };
  };
  const actor = mainPage.components.find(part => part.kind === 'spine'); assert.ok(actor?.spine?.autoplay && actor.spine.animation === 'idle');
  inspected.developmentCopy = { assets: copy.assets.length, files: verified.size, startButton: start.id,
    image: wired(mainPage.components.find(part => part.id === 'hl_title_town')?.assetId, 'image'), spine: wired(actor.assetId, 'spine'),
    font: wired(mainPage.components.find(part => part.id === 'hl_title_version')?.style?.fontAssetId, 'font'),
    click: wired(start.clickSoundId, 'audio'), hover: wired(start.hoverSoundId, 'audio'), menu: wired(pageAudioSetting(copy, 'ui:main')?.setting.assetId, 'audio') };
  await button(confirmation, '完成').click(); await expect(confirmation).toBeHidden();
  const active = await main().evaluate(() => window.studio!.getInitial()); assert.equal(active.path, recipientFile); assert.equal(await digest(recipientFile), before);
  record(`通过扩展详情创建独立开发副本，${copy.assets.length} 项素材的 ${verified.size} 个文件与来源哈希一致，标题图片、字体、按钮音效、音乐与待机骨骼已接线，接收作品保持不变。`);
}

async function launch(projectFile?: string) {
  assert.ok(!app); assert.ok(!projectFile || within(projects, projectFile));
  app = await launchDesktopFixture({ root, profile, projectFile, projectHub: !projectFile, confirmClose: true });
  processes.push({ pid: app.process().pid, normal: false }); page = await app.firstWindow(); watch(page);
  await app.evaluate(({ BrowserWindow }) => { const window = BrowserWindow.getAllWindows()[0]; if (window.isMaximized()) window.unmaximize(); window.setContentSize(1520, 950); window.webContents.setBackgroundThrottling(false); });
  if (projectFile) await expect(page.locator('.project-title strong')).toHaveText((await readProject(projectFile)).name);
  else await expect(page.getByRole('main', { name: '项目窗口', exact: true })).toBeVisible();
  assert.equal(path.relative(inside(root, 'dist/index.html'), fileURLToPath(page.url())), '');
  const assets = await page.locator('script[type="module"][src], link[rel="stylesheet"][href]').evaluateAll(elements => elements.map(element => element instanceof HTMLScriptElement ? element.src : (element as HTMLLinkElement).href));
  assert.ok(assets.some(url => url.endsWith('.js')) && assets.some(url => url.endsWith('.css')));
  for (const url of assets) { const file = fileURLToPath(url); const hash = await digest(await regular(file)); if (renderers.has(file)) assert.equal(hash, renderers.get(file)); renderers.set(file, hash); }
  const library = await page.evaluate(() => window.studio!.extensionLibraryLocation!());
  assert.equal(path.relative(inside(profile, 'extensions'), library.directory), '');
  assert.equal(path.relative(inside(root, 'resources/extensions'), library.bundledDirectory), '', '必须使用开发版的真实随附目录。'); assert.deepEqual(library.problems, []);
}

async function createBlank(name: string) {
  const editor = main(); await button(editor.getByRole('navigation', { name: '项目操作', exact: true }), '新建项目').click();
  const choices = editor.getByRole('group', { name: '选择项目模板', exact: true });
  await choices.getByRole('button').filter({ has: editor.getByText('空白项目', { exact: true }) }).click();
  await editor.getByLabel('新项目名称', { exact: true }).fill(name); await editor.getByLabel('新项目保存位置', { exact: true }).fill(projects);
  await button(editor, '创建并打开项目').click(); await expect(editor.locator('.project-title strong')).toHaveText(name);
  const file = inside(projects, name, PROJECT_FILENAME), project = await readProject(file);
  assert.deepEqual(project.extensions?.installed ?? [], []); assert.deepEqual(project.assets, []); assert.deepEqual(project.ui.components, []);
  return { file, project };
}

async function openManager() {
  assert.ok(app && !extension); const window = app.waitForEvent('window'); await button(main(), '扩展').click(); extension = await window; watch(extension);
  await extension.waitForURL('**#extensions'); await expect(catalog()).toBeVisible(); await expect(catalog().locator('.extension-catalog-heading')).toContainText(/\d+ 个扩展/);
}

async function checkCatalog(label: string, source?: ExtensionSource) {
  const entries = await main().evaluate(() => window.studio!.extensionCatalog!());
  const matching = entries.filter(entry => /饿殍|hungry-lamb/i.test(`${entry.id} ${entry.name}`));
  assert.deepEqual(matching, source ? [source.manifest] : [], '可发现的饿殍扩展只能源于已导入的原外观包。');
  await expect(card(retiredId)).toHaveCount(0); await catalog().getByRole('searchbox', { name: '搜索扩展' }).fill('饿殍');
  if (source) await expect(card(mediaId)).toBeVisible();
  else await expect(catalog().getByRole('heading', { name: '没有匹配的扩展' })).toBeVisible();
  await expect(catalog().locator('[data-extension-id]')).toHaveCount(source ? 1 : 0);
  inspected[label] = { available: matching.map(entry => ({ id: entry.id, name: entry.name, version: entry.version })), otherPackages: entries.length - matching.length };
}

async function closeManager() {
  assert.ok(extension); const current = extension; await button(manager(), '关闭扩展').click(); await expect.poll(() => current.isClosed()).toBe(true);
  extension = undefined; await main().bringToFront();
}

async function confirm(action: string) {
  const impact = manager().getByRole('region', { name: '影响预览', exact: true }); await expect(impact).toBeVisible({ timeout: 120_000 });
  await expect(button(impact, action)).toBeEnabled(); await button(impact, action).click(); await expect(impact).toHaveCount(0, { timeout: 120_000 });
}

async function saveExtensionChanges() {
  const saveButton = button(manager(), '保存作品');
  await expect(saveButton).toBeEnabled(); await saveButton.click(); await expect(saveButton).toHaveCount(0, { timeout: 120_000 });
  await expect(manager().getByRole('status', { name: '作品同步状态', exact: true })).toHaveCount(0, { timeout: 120_000 });
  await expect(button(manager(), '关闭扩展')).toBeEnabled();
}

async function quit(save: boolean, projectName: string) {
  assert.ok(app && !extension); const worker = app.process(), processRecord = processes.at(-1)!;
  const previous = await fs.readFile(promptLog, 'utf8');
  await app.evaluate(({ BrowserWindow, dialog }, log) => {
    dialog.showMessageBox = async (...args: unknown[]) => {
      const options = args.at(-1) as Electron.MessageBoxOptions, buttons = options.buttons ?? [];
      process.getBuiltinModule('fs').appendFileSync(log, JSON.stringify({ title: options.title, message: options.message, buttons }) + '\n');
      return { response: options.title === '保存工程' && buttons[0] === '保存' ? 0 : options.cancelId ?? 0, checkboxChecked: false };
    };
    const windows = BrowserWindow.getAllWindows(); if (windows.length !== 1) throw new Error('退出前应该只有隔离主窗口。'); setImmediate(() => windows[0].close());
  }, promptLog);
  await expect.poll(() => worker.exitCode ?? worker.signalCode).toBe(0);
  processRecord.code = worker.exitCode; processRecord.signal = worker.signalCode; processRecord.normal = true; app = undefined; page = undefined;
  const prompts = (await fs.readFile(promptLog, 'utf8')).slice(previous.length).trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
  inspected[`关窗 ${processes.length} ${projectName}`] = prompts;
  assert.deepEqual(prompts.map(prompt => prompt.title), save ? ['保存工程'] : []);
  if (save) { assert.deepEqual(prompts[0].buttons, ['保存', '不保存', '取消']); assert.ok(String(prompts[0].message).includes(projectName)); }
}

function story(project: Project) {
  const { id, name, width, height, chapters, scenes, nodes, entryId, characters, variables, scriptText, storyGroups, gameFlow } = project;
  const system = new Set(project.extensions?.installed.flatMap(item => item.gameData?.added ?? []));
  for (const variable of variables) if (system.has(variable.id)) assert.ok(variable.source, '扩展声明的系统来源不能是故事变量。');
  return { id, name, width, height, chapters, scenes, nodes, entryId, characters, variables: variables.filter(item => !system.has(item.id)), scriptText, storyGroups, gameFlow };
}

function checkPages(project: Project, original: Project, id: string, resources: ManagedPage[], adopted: Set<Slot>) {
  assert.deepEqual(story(project), story(original)); assert.deepEqual(project.extensions?.installed.map(item => item.id), [id]);
  assert.deepEqual(project.extensions!.adoptions.map(item => item.slot).sort(), [...adopted].sort());
  for (const resource of resources) {
    if (adopted.has(resource.slot as Slot)) {
      const active = project.extensions!.adoptions.find(item => item.packageId === id && item.resourceId === resource.id && item.schemeId === 'base'); assert.ok(active);
      assert.ok(samePage(adoptedPage(project, resource, active, false), resource.baseline), `采用后的 ${resource.slot} 与扩展基准不同。`);
    } else assert.ok(samePage(visiblePage(project, 'base', resource.slot), visiblePage(original, 'base', resource.slot)), `未采用或已恢复的 ${resource.slot} 被改动。`);
  }
}

function pageControl(slot: Slot, part: UiComponent) {
  if (slot === 'save') return part.kind === 'saveSlots' || part.repeat?.source === 'saveSlots';
  if (slot === 'preferences') return part.kind === 'preference' || part.kind === 'preferenceChoice' || !!part.preference;
  return part.kind === 'galleryGrid' || part.repeat?.source === 'galleryEntries';
}

async function inspect(project: Project, slot: Slot, label: string, source: ExtensionSource, sample: Project, sampleFile: string) {
  const editor = main(); await editor.locator('[data-workspace-tab="ui"]').click(); await button(editor.getByLabel('界面编辑模式', { exact: true }), '设计').click();
  const picker = editor.getByLabel('设计页面', { exact: true }); await picker.selectOption(slot); await expect(picker).toHaveValue(slot);
  await editor.getByLabel('画面缩放比例', { exact: true }).selectOption('fit');
  const canvas = editor.locator('.ui-canvas.page-' + slot), parts = uiPageControllerProjection(project, 'ui:' + slot).components;
  const candidates = parts.filter(part => pageControl(slot, part)); assert.ok(candidates.length, `${slot} 没有系统功能对象。`);
  await expect.poll(async () => {
    const present = await canvas.locator('[data-component-id]').evaluateAll(elements => elements.map(element => element.getAttribute('data-component-id')));
    return candidates.some(part => present.includes(part.id));
  }, { message: `${slot} 的真实画布上没有绘制对应系统功能组件。` }).toBe(true);
  const onCanvas = await canvas.locator('[data-component-id]').evaluateAll(elements => elements.map(element => element.getAttribute('data-component-id')));
  const visible = candidates.find(part => onCanvas.includes(part.id)); assert.ok(visible);
  const owner = parts.find(part => part.objectRoot && part.id === (visible.objectId ?? visible.id)); assert.ok(owner, `${slot} 的功能组件没有布局对象。`);
  const row = editor.locator(`[data-hierarchy-id="${owner.id}"]`); await row.locator('.ui-hierarchy-caption').click(); await expect(row).toHaveAttribute('aria-selected', 'true');
  const control = canvas.locator(`[data-component-id="${visible.id}"]`); await expect(control).toBeVisible(); await expect(control).toHaveClass(new RegExp(`\\b${visible.kind}\\b`));
  const observations: Record<string, unknown> = { slot, object: owner.id, objectName: owner.name, component: visible.id, kind: visible.kind };
  const installed = project.extensions!.installed.find(item => item.id === mediaId)!;
  if (slot === 'preferences') {
    const resolution = parts.find(part => part.preference === 'windowSize'); assert.ok(resolution);
    const caption = canvas.locator(`[data-component-id="${resolution.id}"] .ui-preference-caption`);
    await expect(caption).toHaveText('1280 × 720');
    await expect.poll(() => caption.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  }
  const loadedImages = () => canvas.locator('img').evaluateAll(elements => elements.flatMap(element => {
    const image = element as HTMLImageElement; if (!image.complete || !image.naturalWidth || !image.naturalHeight) return [];
    const address = new URL(image.currentSrc), host = image.closest('[data-component-id]');
    if (address.protocol !== 'studio-asset:' || address.hostname !== 'project' || !host && !image.classList.contains('stage-background')) return [];
    const surface = image.hasAttribute('data-ui-image-probe') ? host?.querySelector('svg.ui-image-surface image') : image;
    const box = surface?.getBoundingClientRect(); if (!box || !box.width || !box.height) return [];
    return [{ path: decodeURIComponent(address.pathname.slice(1)), component: host?.getAttribute('data-component-id') ?? 'page-background', width: image.naturalWidth, height: image.naturalHeight }];
  }));
  await expect.poll(async () => (await loadedImages()).length, { message: `${slot} 画布必须实际解码并绘制本机包图片。` }).toBeGreaterThan(0);
  const images = await loadedImages(), displayed = images[0];
  const asset = project.assets.find(item => item.path === displayed.path), origin = installed.resources.find(item => item.kind === 'asset' && item.projectId === asset?.id);
  assert.ok(asset?.kind === 'image' && origin?.kind === 'asset'); const sha256 = extensionMediaDigest(asset.path); assert.ok(sha256);
  assert.ok(source.manifest.files.some(file => file.sha256 === sha256 && file.path !== extensionCoverPath));
  const sampleAsset = sample.assets.find(item => item.id === origin.id) ?? sample.assets.find(item => item.kind === 'image' && item.name === asset.name);
  assert.ok(sampleAsset?.kind === 'image' && !sampleAsset.externalPath && !sampleAsset.externalFiles?.[sampleAsset.path], `新版样品没有此本地图像：${asset.name}`);
  assert.equal(await sourceHash(inside(path.dirname(sampleFile), sampleAsset.path)), sha256, '画布上的素材必须来自指定新版样品。');
  if (sampleAsset.width) assert.equal(displayed.width, sampleAsset.width); if (sampleAsset.height) assert.equal(displayed.height, sampleAsset.height);
  observations.media = { ...displayed, sampleId: sampleAsset.id, sha256, decodedImages: images.length };
  inspected[label] = observations; await shot(label);
}

async function exercise(source: ExtensionSource, mediaRoot: string, sample: Project, sampleFile: string) {
  phase = '未导入时的离线目录'; await launch(); const { file, project: original } = await createBlank('隔离验收 本机原外观'); const before = await digest(file);
  await openManager(); await checkCatalog('unconfigured-catalog'); await shot('00-unconfigured', extension!); assert.equal(await digest(file), before);
  record('新用户的离线目录使用开发版真实随附内容，搜索“饿殍”没有结果，空白作品未被改动。');
  phase = '通过清单导入本机原外观包'; assert.ok(app);
  await app.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); }, inside(mediaRoot, extensionManifestFile));
  await button(manager(), '选择本地扩展…').click(); await expect(card(mediaId)).toBeVisible({ timeout: 180_000 }); await checkCatalog('imported-catalog', source);
  assert.equal(await digest(file), before); await card(mediaId).click(); await expect(details()).toContainText(source.manifest.name); await expect(details()).toContainText(source.manifest.license);
  if (source.manifest.files.some(item => item.path === extensionCoverPath)) {
    const cover = details().locator('.extension-cover-detail'); await expect(cover).toHaveAttribute('data-extension-cover', 'ready');
    await expect.poll(() => cover.locator('img').evaluate(image => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  }
  await inspectPageGallery(); await shot('01-media-details', extension!); phase = '从本机扩展详情创建可编辑的开发副本'; await checkDevelopmentCopy(source, file);
  phase = '向空白作品添加原外观包'; await button(details(), '添加到项目').click(); await confirm('取消'); assert.equal(await digest(file), before);
  await button(details(), '添加到项目').click(); await confirm('确认添加'); assert.equal(await digest(file), before, '添加扩展不应自动保存作品。');
  await saveExtensionChanges(); const installed = await readProject(file), pkg = installed.extensions?.installed.find(item => item.id === mediaId); assert.ok(pkg);
  assert.deepEqual(pkg.manifest, source.manifest); assert.deepEqual(installed.ui.components, original.ui.components);
  const resources = pkg.resources.filter((item): item is ManagedPage => item.kind === 'page');
  const adopted = new Set<Slot>(); checkPages(installed, original, mediaId, resources, adopted);
  for (const kind of ['image', 'audio', 'spine'] as const) assert.ok(installed.assets.some(item => item.kind === kind && extensionMediaDigest(item.path)), `缺少安装后的 ${kind} 素材。`);
  const selected: Slot[] = ['save', 'preferences', 'gallery'];
  const chosen = selected.map(slot => { const matching = resources.filter(resource => resource.slot === slot); assert.equal(matching.length, 1, `应仅有一张 ${slot} 可采用。`); return matching[0]; });
  record('导入后只找到有图片、音乐和骨骼动画的本机原外观包；发现与取消添加均不落盘，确认添加不会自动采用页面。');

  phase = '逐页采用与画布';
  for (const resource of chosen) {
    await openExtensionDisclosure(details(), '内容与单项操作'); const unchanged = await digest(file);
    await details().locator(`[data-extension-resource="${resource.id}"]`).getByRole('button', { name: /^用作/ }).click(); await confirm('确认采用');
    assert.equal(await digest(file), unchanged, '采用页面不应自动保存作品。'); await saveExtensionChanges();
    adopted.add(resource.slot as Slot); checkPages(await readProject(file), original, mediaId, resources, adopted);
  }
  await shot('02-adopted', extension!); await closeManager(); const adoptedProject = await readProject(file);
  for (const slot of selected) await inspect(adoptedProject, slot, `03-${slot}`, source, sample, sampleFile);
  record('逐页采用存档、设置、画廊，其他页面和剧本不变。三页都可从层级选中实际功能对象，画布绘制的原包图片与指定样品的尺寸、字节一致。');

  phase = '关窗保存与新进程重开';
  const version = '4.1.2'; await button(main(), '作品设置').click(); const settings = main().getByRole('dialog', { name: '作品设置', exact: true });
  const versionInput = settings.getByLabel('版本', { exact: true }), priorDialogs = dialogs.length, priorHash = await digest(file);
  await expect(versionInput).toHaveValue(original.version); await versionInput.fill(version); await versionInput.press('Tab');
  const edition = { requested: version, displayed: await versionInput.inputValue(), disk: (await readProject(file)).version, dialogs: dialogs.slice(priorDialogs), errors: [...errors] };
  inspected.versionEdit = edition; console.log('版本修改观察：' + JSON.stringify(edition));
  assert.deepEqual(edition.dialogs, [], '修改作品版本不应要求编辑扩展内容。'); assert.deepEqual(edition.errors, []);
  await expect(versionInput).toHaveValue(version); await button(settings, '完成').click(); await expect(main().locator('.project-title .dirty-dot')).toBeVisible();
  assert.equal(await digest(file), priorHash, '设置操作不应自动覆盖磁盘。');
  assert.equal((await readProject(file)).version, original.version); await quit(true, original.name); const saved = await readProject(file); assert.equal(saved.version, version);
  await launch(file); const session = await main().evaluate(() => window.studio!.getInitial()); assert.equal(session.path, file); assert.equal(session.project.version, version);
  assert.equal(session.recovered, false); assert.equal(session.uiDraft, undefined); checkPages(session.project, original, mediaId, resources, adopted);
  const presets = pkg.resources.filter(resource => resource.kind === 'blueprint' && isTimelineResource(resource.baseline)); assert.equal(presets.length, 2);
  for (const resource of presets) for (const snapshot of [saved, session.project]) assert.equal(extensionResourceModified(snapshot, mediaId, resource.id), false, `只改作品版本不得留下时间轴本地修改：${resource.name}`);
  inspected.reopened = { diskVersion: saved.version, reopenedVersion: session.project.version, recovered: session.recovered, unchangedPresets: presets.map(resource => resource.name) };
  await inspect(session.project, 'save', '04-reopened', source, sample, sampleFile);
  record('修改版本不弹出扩展修改确认；关窗选择保存后，新进程从磁盘读回原外观和作品版本，两张时间轴仍与安装基准一致。');

  phase = '恢复与移除'; await openManager(); await button(manager(), '本项目使用').click(); await expect(catalog().locator('[data-extension-id]')).toHaveCount(1); await card(mediaId).click();
  for (const resource of [...chosen].reverse()) {
    await openExtensionDisclosure(details(), '内容与单项操作'); const unchanged = await digest(file);
    await details().locator(`[data-extension-resource="${resource.id}"]`).getByRole('button', { name: /^恢复原/ }).click(); await confirm('确认恢复');
    assert.equal(await digest(file), unchanged, '恢复页面不应自动保存作品。'); await saveExtensionChanges();
    adopted.delete(resource.slot as Slot); checkPages(await readProject(file), original, mediaId, resources, adopted);
  }
  await shot('05-restored', extension!); await openExtensionDisclosure(manager(), '管理已添加的内容'); const beforeRemove = await digest(file);
  await button(manager(), '移除扩展').click(); await confirm('确认移除'); assert.equal(await digest(file), beforeRemove, '移除扩展不应自动保存作品。'); await saveExtensionChanges();
  const removed = await readProject(file); assert.deepEqual(story(removed), story(original)); assert.deepEqual(removed.assets, []); assert.deepEqual(removed.extensions?.installed ?? [], []);
  assert.deepEqual(removed.extensions?.adoptions ?? [], []); assert.deepEqual(removed.blueprints, original.blueprints);
  assert.deepEqual(removed.timelinePresets ?? [], original.timelinePresets ?? []); assert.deepEqual(removed.ui.flowStyles ?? [], original.ui.flowStyles ?? []);
  assert.deepEqual(removed.ui.components, original.ui.components); await closeManager(); await quit(false, original.name);
  record('逐页恢复不影响其余采用；从作品移除后，素材、组件、时间轴、蓝图、节点外观和采用记录均无残留，剧情不变。');
  return { file, sha256: await digest(file) };
}

try {
  const sampleFile = explicitInput('VNS_HUNGRY_LAMB_PROJECT'), mediaRoot = explicitInput('VNS_HUNGRY_LAMB_EXTENSION'); assert.equal(path.basename(sampleFile), PROJECT_FILENAME);
  assert.equal(path.relative(mediaRoot, await fs.realpath(mediaRoot)), '', '只允许指定本机生成的普通扩展目录。');
  assert.ok(!within(root, mediaRoot), '本机原外观包不得从编辑器仓库随附。');
  const sample = await readProject(sampleFile); await sourceHash(sampleFile); assert.equal(sample.id, 'project_hungry_lamb_interface_sample');
  const source = await readExtensionFolder(mediaRoot), { manifest } = source; assert.equal(manifest.id, mediaId); assert.deepEqual(manifest.dependencies, []);
  assert.ok(manifest.files.some(file => file.path !== extensionCoverPath));
  await sourceHash(inside(mediaRoot, extensionManifestFile)); assert.equal(await sourceHash(inside(mediaRoot, PROJECT_FILENAME)), manifest.project);
  for (const file of manifest.files) assert.equal(await sourceHash(inside(mediaRoot, file.path)), file.sha256);
  isolation = await isolate(scratch); process.env.VNS_CONTENT_ROOT = inside(root, 'resources'); delete process.env.VNS_TEST_ROOT;
  await fs.mkdir(projects); await fs.writeFile(promptLog, '', { flag: 'wx' });
  const recipient = await exercise(source, mediaRoot, sample, sampleFile);
  phase = '共享包持续可发现但不自动添加到新作品'; await launch(); const clean = await createBlank('隔离验收 未添加任何包'); const pristine = await digest(clean.file);
  await openManager(); await checkCatalog('available-after-restart', source); await shot('06-available-empty-work', extension!);
  await button(manager(), '本项目使用').click(); await expect(catalog().getByRole('heading', { name: '本项目尚未添加扩展' })).toBeVisible(); await closeManager(); await quit(false, clean.project.name);
  assert.equal(await digest(clean.file), pristine); assert.equal(await digest(recipient.file), recipient.sha256); assert.deepEqual(errors, []); assert.deepEqual(dialogs, []);
  record('新进程仍可发现已导入的原外观包；第二个空白作品没有自动安装，浏览与退出均未改写两份作品。'); phase = '完成';
} catch (error) {
  failure = error instanceof Error ? error.stack ?? error.message : String(error); process.exitCode = 1; console.error(phase, failure);
  const visible = extension && !extension.isClosed() ? extension : page; if (visible && !visible.isClosed()) await shot('failure', visible).catch(() => undefined);
} finally {
  if (app) { const worker = app.process(), processRecord = processes.at(-1); try { await app.close(); await expect.poll(() => worker.exitCode !== null || worker.signalCode !== null).toBe(true); } catch (error) { errors.push(String(error)); } if (processRecord) { processRecord.code = worker.exitCode; processRecord.signal = worker.signalCode; } }
  isolation?.restore(); if (previousTestRoot === undefined) delete process.env.VNS_TEST_ROOT; else process.env.VNS_TEST_ROOT = previousTestRoot;
  try { for (const [file, sha256] of hashes) assert.equal(await digest(await regular(file)), sha256, '只读来源发生变化：' + file); } catch (error) { errors.push(String(error)); }
  const cleanup = await cleanVerificationDirectories(output, ['scratch']).catch(error => ({ removed: [], absent: [], errors: [{ path: scratch, error: String(error) }] }));
  if (failure || errors.length || cleanup.errors.length) process.exitCode = 1;
  await fs.writeFile(inside(output, 'report.json'), JSON.stringify({ status: process.exitCode ? 'failed' : 'passed', phase, failure, checks, errors, dialogs, shots, inspected, processes, renderers: Object.fromEntries(renderers), sourceHashes: Object.fromEntries(hashes), cleanup }, null, 2) + '\n');
  console.log(inside(output, 'report.json'));
}
