import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { ensureAssetAssignments } from '../src/core/asset-library';
import { createExtensionDevelopmentProject } from '../src/core/extension-development';
import { extensionCoverFile } from '../src/core/extension-cover';
import { assetFiles, type Project } from '../src/core/model';
import { sameProjectValue } from '../src/core/project-history';
import { withStoredTextFormat } from '../src/core/project-format';
import { extensionManifestFile, readExtensionFolder } from '../src/desktop/extension-library';
import { containedPath, parseProject, PROJECT_FILENAME } from '../src/desktop/project-store';
import { readPublishedProjectSource } from '../src/desktop/published-project-source';
import { currentTemplateSuffix } from '../src/desktop/template-library';
import { installedExecutable, launchDesktopFixture } from './lib/desktop-fixture';
import { missing, plainDirectory, projectFiles, readPlain, samePath, serialized, sha256, templateOptions } from './lib/game-template-files';
import { openUiPreviewWindow } from './lib/ui-preview-window';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

assert.ok(!installedExecutable, '此次验收只能运行开发构建。');
const { source, templates, version } = templateOptions();
const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
await plainDirectory(root); await plainDirectory(source); await plainDirectory(templates);
let output = root;
for (const segment of ['artifacts', version === '1.1.3' ? 'list-components-and-templates-2026-12-02' : 'code-review-fixes-2026-11-29', 'templates']) {
  output = path.join(output, segment);
  await fs.mkdir(output).catch(error => { if (error.code !== 'EEXIST') throw error; }); await plainDirectory(output);
}
output = await fs.mkdtemp(path.join(output, 'run-'));
const scratch = path.join(output, 'scratch'), profile = path.join(scratch, 'profile'), projects = path.join(scratch, 'projects');
const temporary = path.join(scratch, 'temp');
const env = { TEMP: temporary, TMP: temporary, TMPDIR: temporary, TEMPDIR: temporary, VNS_TEST_TEMP_ROOT: temporary, VNS_TEST_ROOT: scratch, APPDATA: path.join(scratch, 'roaming'), LOCALAPPDATA: path.join(scratch, 'local'), VNS_CONTENT_ROOT: path.join(scratch, 'content'), RENPY_PATH_TO_SAVES: path.join(scratch, 'saves') };
const previous = new Map(Object.keys(env).map(key => [key, process.env[key]]));
const specs = [
  { id: 'aihong', folder: 'aihong', name: '哀鸿模板', work: '哀鸿模板独立作品' },
  { id: 'builtin:hungry-lamb', folder: 'builtin-hungry-lamb' + (version === '1.1.3' ? currentTemplateSuffix : ''), name: '饿殍模板', work: '饿殍模板独立作品' },
] as const;
type Spec = typeof specs[number];
type Snapshot = { project: Project; projectSha256: string; media: Record<string, string> };
const originals = new Map<string, Snapshot>(), saved = new Map<string, Snapshot>(), packageHashes = new Map<string, string>();
const report = { checks: [] as string[], screenshots: [] as string[], errors: [] as string[], processes: [] as { pid?: number; exitCode: number | null }[], sources: {} as Record<string, unknown>, projects: {} as Record<string, unknown>, package: {} as Record<string, unknown>, cleanup: undefined as unknown, success: false };
const record = (check: string) => { report.checks.push(check); console.log('通过：' + check); };
const button = (area: Page | Locator, name: string) => area.getByRole('button', { name, exact: true });
const workDir = (spec: Spec) => path.join(projects, spec.work);
const same = (left: unknown, right: unknown, message: string) => assert.ok(sameProjectValue(left, right), message);
const sorted = (items: string[]) => [...items].sort();
let owned: ElectronApplication | undefined, page: Page | undefined, metadataHash: string | undefined;
const hub = () => page!.getByRole('main', { name: '项目窗口', exact: true });
async function snapshot(directory: string, copyTo?: string): Promise<Snapshot> {
  const capture = async (relative: string) => {
    const bytes = await readPlain(directory, relative, relative === PROJECT_FILENAME ? 32 * 1024 * 1024 : undefined);
    if (copyTo) {
      const file = containedPath(copyTo, relative);
      await fs.mkdir(path.dirname(file), { recursive: true });
      await plainDirectory(path.dirname(file));
      await fs.writeFile(file, bytes, { flag: 'wx' });
      assert.equal(sha256(await readPlain(copyTo, relative)), sha256(bytes));
    }
    return bytes;
  };
  const bytes = await capture(PROJECT_FILENAME);
  const published = await readPublishedProjectSource(path.join(directory, PROJECT_FILENAME));
  assert.deepEqual(published.bytes, bytes);
  const project = parseProject(published.value).project, media: Record<string, string> = {};
  for (const relative of projectFiles(project)) media[relative] = sha256(await capture(relative));
  return { project, projectSha256: sha256(bytes), media };
}
async function shot(target: Locator | Page, name: string) {
  await target.screenshot({ path: path.join(output, name + '.png'), animations: 'disabled' }); report.screenshots.push(name + '.png');
}
async function start() {
  owned = await launchDesktopFixture({ root, profile, projectHub: true });
  const watch = (target: Page) => target.on('pageerror', error => report.errors.push(error.message));
  owned.on('window', watch); page = await owned.firstWindow(); watch(page);
  page.setDefaultTimeout(20_000);
  await expect(hub()).toBeVisible({ timeout: 60_000 });
  assert.ok(samePath(fileURLToPath(page.url()), path.join(root, 'dist/index.html')));
}
async function close() {
  if (!owned) return;
  const current = owned, child = current.process();
  try {
    await current.evaluate(({ BrowserWindow }) => { for (const window of BrowserWindow.getAllWindows()) window.close(); });
    await expect.poll(() => child.exitCode, { timeout: 25_000 }).toBe(0);
  } finally {
    if (child.exitCode === null && child.signalCode === null) await current.close();
    report.processes.push({ pid: child.pid, exitCode: child.exitCode });
    if (child.exitCode !== null || child.signalCode !== null) { owned = undefined; page = undefined; }
  }
}
async function verifyCatalog(theme: string) {
  const catalog = await page!.evaluate(() => window.studio!.getProjectHub!());
  assert.deepEqual(sorted(catalog.templates.filter(item => item.available).map(item => item.id)), sorted(specs.map(spec => spec.id)));
  assert.equal(catalog.templates.length, 2);
  await button(hub(), '模板库').click();
  await expect(hub().locator('.template-library-card')).toHaveCount(2);
  for (const spec of specs) await expect(hub().getByRole('article', { name: '模板 ' + spec.name, exact: true })).toBeVisible();
  await shot(page!, theme + '-library');
  await button(hub(), '新建项目').click();
  const starts = hub().getByRole('group', { name: '选择项目模板' });
  await expect(starts.getByRole('button')).toHaveCount(3);
  assert.deepEqual(sorted(await starts.locator('strong').allTextContents()), sorted(['空白项目', ...specs.map(spec => spec.name)]));
  await shot(page!, theme + '-new-project');
}
async function saveAndCheck(spec: Spec) {
  const target = workDir(spec), original = originals.get(spec.id)!;
  await expect(page!.locator('.project-title strong')).toHaveText(spec.work, { timeout: 120_000 });
  await button(page!, '保存工程').click();
  await expect.poll(() => fs.stat(path.join(target, PROJECT_FILENAME + '.previous')).then(stat => stat.size, error => { if (missing(error)) return 0; throw error; }), { timeout: 90_000 }).toBeGreaterThan(0);
  const result = await snapshot(target); saved.set(spec.id, result);
  const actual = result.project, expected = original.project;
  assert.notEqual(actual.id, expected.id);
  assert.equal(actual.name, spec.work);
  for (const key of ['ui', 'nodes', 'blueprints', 'characters', 'variables', 'extensions', 'chapters', 'scenes', 'timelinePresets'] as const) same(actual[key], expected[key], `${spec.name}：${key} 已改变`);
  const before = expected.contentBrowser!, after = actual.contentBrowser!;
  same(after.assignments, before.assignments, '现有素材及其他内容的归档 ID 必须全部保持。');
  const canonical = structuredClone(expected); ensureAssetAssignments(canonical);
  const originalIds = new Set(before.folders.map(item => item.id));
  const added = after.folders.filter(item => !originalIds.has(item.id));
  const categorized = before.folders.flatMap(item => {
    const next = after.folders.find(folder => folder.id === item.id);
    return next?.category !== item.category ? [{ id: item.id, name: item.name, from: item.category ?? null, to: next?.category ?? null }] : [];
  });
  const browserChanges = { originalFolders: before.folders.length, savedFolders: after.folders.length, preservedAssignments: Object.keys(before.assignments).length, categorized, added };
  await fs.writeFile(path.join(output, spec.folder + '-browser-changes.json'), serialized(browserChanges), { flag: 'wx' });
  const normalizedBrowser = canonical.contentBrowser!;
  normalizedBrowser.folders = normalizedBrowser.folders.map(folder => {
    if (originalIds.has(folder.id)) return folder;
    const target = added.filter(item => !item.parentId && item.name === folder.name && item.category === folder.category);
    assert.ok(!folder.parentId && folder.category && target.length === 1, '只允许补全标准顶层分类目录。');
    return { ...folder, id: target[0].id };
  });
  same(after, normalizedBrowser, `${spec.name}：内容浏览器发生标准保存整理之外的变动。`);
  assert.deepEqual(actual.assets.map(asset => asset.id), expected.assets.map(asset => asset.id));
  for (const [index, asset] of actual.assets.entries()) {
    const basis = expected.assets[index];
    assert.equal(asset.kind, basis.kind); assert.equal(asset.category, basis.category); assert.equal(asset.name, basis.name);
    assert.deepEqual(assetFiles(asset).map(file => result.media[file]), assetFiles(basis).map(file => original.media[file]), `${spec.name}：${asset.name} 素材字节有变化`);
  }
  report.projects[spec.id] = { templateProjectId: expected.id, savedProjectId: actual.id, savedSha256: result.projectSha256, components: actual.ui.components.length, blueprints: actual.blueprints.length, assets: actual.assets.length, files: Object.keys(result.media).length, filesSha256: sha256(serialized(result.media)) };
  record(spec.name + '实际创建并显式保存，作品身份独立，剧情、界面、来源和每项素材字节保持。');
}
async function previewPages(theme: string) {
  const editor = page!;
  await button(editor.getByRole('navigation', { name: '工作区' }), '界面').click();
  const picker = editor.getByLabel('设计页面', { exact: true });
  const pages: Record<string, string[]> = { main: ['hl_title_town', 'hl_title_logo'], say: ['hl_say_backdrop'], messageBox: ['hl_confirm_backdrop'] };
  if (version === '1.1.3') pages.voiceSettings = ['hl_voice_background_image', 'hl_voice_system_title_image', 'hl_voice_close_image'];
  const project = saved.get('builtin:hungry-lamb')!.project;
  for (const [kind, roleIds] of Object.entries(pages)) {
    const resources = roleIds.map(roleId => {
      const assetId = project.ui.components.find(item => item.id === roleId)?.assetId;
      assert.ok(assetId, roleId);
      return assetId;
    });
    await picker.selectOption(kind);
    const canvas = editor.locator('.ui-canvas.page-' + kind);
    const loaded = async (area: Locator) => {
      await expect(area).toBeVisible();
      const probes = area.locator('img[data-ui-image-probe]');
      await expect.poll(() => probes.evaluateAll((nodes, ids) => ids.every(id => nodes.some(node => node.getAttribute('data-ui-image-probe') === id)) && nodes.every(node => node instanceof HTMLImageElement && node.complete && node.naturalWidth > 0 && node.naturalHeight > 0), resources), { timeout: 30_000 }).toBe(true);
    };
    await loaded(canvas);
    await shot(canvas, `${theme}-hungry-${kind}-canvas`);
    const preview = await openUiPreviewWindow(owned!, editor);
    await expect(preview.locator('html')).toHaveAttribute('data-editor-theme', await editor.locator('html').getAttribute('data-editor-theme') ?? '');
    await loaded(preview.locator(`[data-preview-page="ui:${kind}"]:visible`).last());
    await shot(preview, `${theme}-hungry-${kind}-preview`);
    await button(preview, '关闭预览').click();
    await expect.poll(() => preview.isClosed()).toBe(true);
  }
  record(`${theme} 的 ${Object.keys(pages).length} 张饿殍界面均已在设计画布及独立预览中载入来源图像。`);
}
async function setLight() {
  const editor = page!, settings = editor.getByRole('dialog', { name: '作品设置', exact: true });
  await button(editor, '作品设置').click(); await button(settings, '编辑器外观').click();
  await settings.getByRole('group', { name: '编辑器配色' }).getByRole('button', { name: /^浅色/u }).click();
  await expect(editor.locator('html')).toHaveAttribute('data-editor-light', 'true');
  await button(settings, '关闭作品设置').click();
}
try {
  for (const dir of new Set([scratch, profile, projects, ...Object.values(env)])) { await fs.mkdir(dir, { recursive: true }); await plainDirectory(dir); }
  Object.assign(process.env, env);
  for (const folder of ['aihong', 'studio-martial-growth']) {
    const bytes = await readPlain(path.join(root, 'resources/templates', folder), PROJECT_FILENAME, 32 * 1024 * 1024).catch(error => { if (missing(error)) return undefined; throw error; });
    if (bytes) {
      const target = path.join(env.VNS_CONTENT_ROOT, 'templates', folder); await fs.mkdir(target, { recursive: true });
      await fs.writeFile(path.join(target, PROJECT_FILENAME), bytes, { flag: 'wx' });
    }
  }
  for (const spec of specs) {
    const captured = await snapshot(path.join(templates, spec.folder), path.join(profile, 'templates', spec.folder));
    assert.equal(captured.project.name, spec.name); originals.set(spec.id, captured);
    report.sources[spec.id] = { projectSha256: captured.projectSha256, fileCount: Object.keys(captured.media).length, mediaSha256: sha256(serialized(captured.media)) };
  }
  if (version === '1.1.3') {
    const folder = 'builtin-hungry-lamb';
    const legacy = await snapshot(path.join(templates, folder), path.join(profile, 'templates', folder));
    assert.notEqual(legacy.project.id, originals.get('builtin:hungry-lamb')!.project.id);
    report.sources.previousHungryLamb = { projectSha256: legacy.projectSha256, fileCount: Object.keys(legacy.media).length };
  }
  const library = await readExtensionFolder(source), hungry = originals.get('builtin:hungry-lamb')!;
  const transformed = createExtensionDevelopmentProject(library, hungry.project.id);
  transformed.project.name = '饿殍模板';
  same(hungry.project, withStoredTextFormat(transformed.project), '本机饿殍模板与原包内容或来源有变化。');
  assert.notEqual(hungry.project.id, library.project.id); assert.equal(library.manifest.version, version);
  packageHashes.set(PROJECT_FILENAME, library.manifest.project);
  packageHashes.set(extensionManifestFile, sha256(await readPlain(source, extensionManifestFile)));
  const metaBytes = await readPlain(path.join(templates, specs[1].folder), 'metadata.json');
  metadataHash = sha256(metaBytes);
  const meta = JSON.parse(metaBytes.toString('utf8'));
  assert.equal(meta.templateId, specs[1].id); assert.equal(meta.projectId, hungry.project.id);
  assert.equal(meta.source.id, library.manifest.id); assert.equal(meta.source.version, library.manifest.version);
  assert.equal(meta.source.manifestSha256, packageHashes.get(extensionManifestFile)); assert.equal(meta.source.projectSha256, library.manifest.project);
  const expectedMedia = [];
  for (const entry of library.manifest.files) {
    const mapped = transformed.files.get(entry.path)!;
    const relative = version === '1.1.3' && entry.path === extensionCoverFile(library.manifest)?.path && !Object.hasOwn(hungry.media, mapped) ? entry.path : mapped;
    const bytes = await readPlain(source, entry.path);
    assert.equal(sha256(bytes), entry.sha256); packageHashes.set(entry.path, entry.sha256);
    const local = await readPlain(path.join(templates, specs[1].folder), relative); assert.equal(sha256(local), entry.sha256);
    expectedMedia.push({ source: entry.path, target: relative, sha256: entry.sha256, bytes: bytes.length });
  }
  assert.deepEqual(meta.media, expectedMedia);
  report.package = { id: library.manifest.id, version: library.manifest.version, projectSha256: library.manifest.project, manifestSha256: packageHashes.get(extensionManifestFile), media: expectedMedia.length, templateMetadataSha256: metadataHash };
  record('真实本机哀鸿和饿殍模板按引用物理复制，未复制备份；饿殍普通工程、许可及全部原包文件与清单相符。');

  await start(); await expect(page!.locator('html')).toHaveAttribute('data-editor-light', 'false'); await verifyCatalog('dark');
  const aihong = specs[0];
  await hub().getByRole('group', { name: '选择项目模板' }).getByRole('button', { name: new RegExp(aihong.name) }).click();
  await hub().getByLabel('新项目名称', { exact: true }).fill(aihong.work);
  await hub().getByLabel('新项目保存位置', { exact: true }).fill(projects);
  await button(hub(), '创建并打开项目').click(); await saveAndCheck(aihong);
  const hungrySpec = specs[1];
  await button(page!, '新建工程').click();
  const selector = page!.getByLabel('工程模板', { exact: true });
  await expect.poll(() => selector.locator('option').evaluateAll(options => options.map(item => (item as HTMLOptionElement).value).sort())).toEqual(sorted(['blank', ...specs.map(spec => spec.id)]));
  await selector.selectOption(hungrySpec.id); await page!.getByLabel('作品名称', { exact: true }).fill(hungrySpec.work);
  await shot(page!, 'dark-editor-new');
  await fs.mkdir(workDir(hungrySpec));
  await owned!.evaluate(({ dialog }, file) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: file }); }, path.join(workDir(hungrySpec), PROJECT_FILENAME));
  await button(page!, '创建作品').click(); await saveAndCheck(hungrySpec);
  assert.notEqual(saved.get(aihong.id)!.project.id, saved.get(hungrySpec.id)!.project.id);
  await previewPages('dark'); await setLight(); await previewPages('light'); await close();

  for (const spec of specs) {
    await start(); await expect(page!.locator('html')).toHaveAttribute('data-editor-light', 'true');
    if (spec === specs[0]) await verifyCatalog('light');
    await button(hub(), '最近项目').click();
    await hub().locator('.recent-project-open').filter({ hasText: spec.work }).click();
    await expect(page!.locator('.project-title strong')).toHaveText(spec.work, { timeout: 90_000 });
    const actual = await page!.evaluate(() => window.studio!.getInitial());
    assert.ok(actual.path && samePath(actual.path, path.join(workDir(spec), PROJECT_FILENAME))); assert.ok(!actual.recovered);
    same(actual.project, saved.get(spec.id)!.project, '重开后的工程不一致。');
    await shot(page!, 'light-reopened-' + spec.folder); await close();
    assert.equal(sha256(await readPlain(workDir(spec), PROJECT_FILENAME)), saved.get(spec.id)!.projectSha256);
    record(spec.name + '关闭后从最近项目重新打开，工程内容及磁盘指纹未变。');
  }
} catch (error) {
  report.errors.push(error instanceof Error ? error.stack ?? error.message : String(error));
  if (page && !page.isClosed()) await shot(page, 'failure').catch(() => undefined);
} finally {
  await close().catch(error => report.errors.push(String(error)));
  for (const [key, before] of previous) { if (before === undefined) delete process.env[key]; else process.env[key] = before; }
  try {
    for (const spec of specs) {
      const before = originals.get(spec.id);
      if (before) assert.deepEqual(await snapshot(path.join(templates, spec.folder)), before, '真实来源模板或媒体字节变化：' + spec.name);
    }
    for (const [relative, hash] of packageHashes) assert.equal(sha256(await readPlain(source, relative)), hash, '原包文件变化：' + relative);
    if (metadataHash) assert.equal(sha256(await readPlain(path.join(templates, specs[1].folder), 'metadata.json')), metadataHash);
    if (originals.size === specs.length && metadataHash) record('两个本机模板、饿殍包清单／工程及媒体均经前后 SHA-256 核对。');
  } catch (error) { report.errors.push(String(error)); }
  try {
    assert.ok(!owned, 'Electron 未退出，保留隔离目录。');
    const cleanup = await cleanVerificationDirectories(output, ['scratch']); report.cleanup = cleanup;
    assert.deepEqual(cleanup.errors, []); assert.equal(cleanup.removed.length, 1);
  } catch (error) { report.errors.push(String(error)); }
  report.success = report.errors.length === 0;
  await fs.writeFile(path.join(output, 'report.json'), serialized(report), { flag: 'wx' });
  console.log(serialized({ success: report.success, report: path.join(output, 'report.json'), errors: report.errors }));
  if (!report.success) process.exitCode = 1;
}
