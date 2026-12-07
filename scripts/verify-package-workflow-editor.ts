import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import type { ExtensionWindowContext } from '../src/core/extension-window';
import { extensionMediaPath } from '../src/core/extension-package';
import { extensionMediaUrl } from '../src/core/extension-preview';
import { effectiveUiComponents, type Project } from '../src/core/model';
import { sameProjectValue } from '../src/core/project-history';
import { exportExtension } from '../src/desktop/extension-export';
import { readExtensionFolder } from '../src/desktop/extension-library';
import { parseProject, saveProject } from '../src/desktop/project-store';
import { installedExecutable, launchDesktopFixture } from './lib/desktop-fixture';
import { openExtensionDisclosure } from './lib/extension-disclosure';
import { containedStoragePath, createStorageFixture, storageDigest, storageHash, storageIds, storageImageSize, storageNames, storageNarrative, storageTreeHashes } from './lib/extension-storage-fixture';
import { saveWorkbenchProject, workbenchSaveButton, workbenchSaveState } from './lib/ui-design-controls';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

if (installedExecutable) throw new Error('只使用统一构建后的隔离源码开发版，不运行安装版。');

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const parent = path.join(root, 'artifacts/package-workflow-2026-11-27/editor');
await fs.mkdir(parent, { recursive: true });
assert.equal((await fs.realpath(parent)).toLowerCase(), parent.toLowerCase());
const output = await fs.mkdtemp(path.join(parent, 'run-'));
const scratch = path.join(output, 'scratch'), profile = path.join(scratch, 'profile');
const contentRoot = path.join(scratch, 'content-root'), isolatedTemp = path.join(scratch, 'temp');
const firstSave = path.join(scratch, 'new-work/project.vns.json');
const realProject = path.resolve(root, '../我的视觉小说1/project.vns.json');
const priorEnvironment = Object.fromEntries(['VNS_CONTENT_ROOT', 'VNS_TEST_ROOT', 'VNS_USER_DATA', 'TEMP', 'TMP'].map(key => [key, process.env[key]]));
const newName = '包工作流验收：尚未保存的新作品';
const packageId = 'verification.package-workflow', packageName = '包工作流 · 两张界面与一项主题';
const alternativeId = 'verification.package-workflow-alt', alternativeName = '包工作流 · 第二套外观';
const titleText = '包内标题预览：纸上故事', titleId = 'workflow_package_title';
const ownTextId = 'workflow_recipient_title', ownInitialText = '接收作品保留的标题';
const ownDraftText = '作品里仍未保存的界面草稿';
const ownBundleDraft = '整套替换前继续修改的未保存界面';
const dirtyName = '包工作流验收：尚未保存的名称修改';
const themeValue = .47;
const checks: { name: string; durationMs: number }[] = [], screenshots: string[] = [], rendererErrors: string[] = [];
const processes: { pid?: number; exited: boolean; code?: number | null; signal?: string | null }[] = [];
const evidence: Record<string, unknown> = {};
let app: ElectronApplication | undefined, main: Page | undefined, extension: Page | undefined;
let phase = '准备隔离工程', failure = '';

const installed = (project: Project) => project.extensions?.installed.find(entry => entry.id === packageId);
const adoptions = (project: Project) => project.extensions?.adoptions.filter(entry => entry.packageId === packageId).map(entry => entry.slot).sort() ?? [];
const ownText = (project: Project) => effectiveUiComponents(project.ui).find(component => component.id === ownTextId)?.text;
const button = (scope: Page | Locator, name: string) => scope.getByRole('button', { name, exact: true });
const manager = () => extension!.getByRole('dialog', { name: '扩展', exact: true });
const detail = () => manager().getByRole('region', { name: '扩展详情', exact: true });
const gallery = () => detail().getByRole('region', { name: '界面预览', exact: true });
const review = () => manager().getByRole('region', { name: '影响预览', exact: true });
const bundle = () => detail().getByRole('region', { name: '整套替换界面', exact: true });
const status = () => manager().locator('.extension-feedback').getByRole('status');
const card = (id = packageId) => manager().locator(`[data-extension-id="${id}"]`);
const parseFile = async (file: string) => parseProject(JSON.parse(await fs.readFile(containedStoragePath(scratch, file), 'utf8'))).project;
const fileMissing = async (file: string) => assert.rejects(fs.stat(containedStoragePath(scratch, file)), { code: 'ENOENT' });

async function buildFingerprints() {
  const html = await fs.readFile(path.join(root, 'dist/index.html'), 'utf8');
  const files = ['dist/index.html', 'dist-desktop/main.cjs', 'dist-desktop/preload.cjs',
    ...[...html.matchAll(/(?:src|href)="(\.\/assets\/[^"?#]+\.(?:js|css))"/g)].map(match => 'dist/' + match[1].slice(2))];
  assert.ok(files.some(file => /^dist\/assets\/.+\.js$/.test(file)), '请完成统一构建后再运行桌面验收。');
  return Promise.all(files.map(async file => ({ file, sha256: await storageDigest(path.join(root, file)) })));
}

function observe(page: Page) {
  page.setDefaultTimeout(15_000);
  page.on('pageerror', error => rendererErrors.push(`${page.url()}: ${error.message}`));
  const loaded = new URL(page.url());
  loaded.hash = '';
  assert.equal(path.resolve(fileURLToPath(loaded)), path.join(root, 'dist/index.html'));
}

async function shot(name: string, page = extension ?? main) {
  if (!page || page.isClosed()) return;
  const file = `${name}.png`;
  await page.screenshot({ path: path.join(output, file), animations: 'disabled' });
  screenshots.push(file);
}

async function check(name: string, work: () => Promise<void>) {
  phase = name;
  const started = Date.now();
  await work();
  checks.push({ name, durationMs: Date.now() - started });
  await fs.writeFile(path.join(output, 'progress.json'), JSON.stringify({ phase, checks, screenshots, evidence }, null, 2));
  console.log('通过：' + name);
}

type FileProbe = { open?: string; save?: string; opens: string[]; saves: string[] };
async function launch(projectFile?: string) {
  app = await launchDesktopFixture({ root, profile, projectFile, devUrl: '' });
  processes.push({ pid: app.process().pid, exited: false });
  main = await app.firstWindow();
  await main.waitForURL('**/dist/index.html');
  observe(main);
  await app.evaluate(({ BrowserWindow, dialog }) => {
    const target = globalThis as typeof globalThis & { __packageWorkflowFiles: FileProbe };
    target.__packageWorkflowFiles = { opens: [], saves: [] };
    const probe = target.__packageWorkflowFiles;
    dialog.showOpenDialog = async () => { const selected = probe.open; probe.open = undefined; if (selected) probe.opens.push(selected); return { canceled: !selected, filePaths: selected ? [selected] : [] }; };
    dialog.showSaveDialog = async () => { const selected = probe.save; probe.save = undefined; probe.saves.push(selected ?? '意外的保存提示'); return { canceled: !selected, filePath: selected ?? '' }; };
    const editor = BrowserWindow.getAllWindows()[0];
    if (editor.isMaximized()) editor.unmaximize();
    editor.setContentSize(1450, 910);
    editor.webContents.setBackgroundThrottling(false);
  });
  await expect(button(main, '扩展')).toBeEnabled({ timeout: 45_000 });
}

async function choose(kind: 'open' | 'save', file: string) {
  await app!.evaluate((_electron, selected) => {
    const probe = (globalThis as typeof globalThis & { __packageWorkflowFiles: FileProbe }).__packageWorkflowFiles;
    probe[selected.kind] = selected.file;
  }, { kind, file: containedStoragePath(scratch, file) });
}

const saveCalls = () => app!.evaluate(() => (globalThis as typeof globalThis & { __packageWorkflowFiles: FileProbe }).__packageWorkflowFiles.saves);

async function closeApp() {
  if (!app) return;
  const owned = app, child = owned.process(), result = processes.find(entry => entry.pid === child.pid)!;
  app = undefined; main = undefined; extension = undefined;
  const exited = () => child.exitCode !== null || child.signalCode !== null;
  try { await owned.close(); await expect.poll(exited, { timeout: 15_000 }).toBe(true); }
  catch (error) {
    if (!exited()) { child.kill(); await expect.poll(exited, { timeout: 15_000 }).toBe(true); }
    throw error;
  } finally { result.exited = exited(); result.code = child.exitCode; result.signal = child.signalCode; }
  assert.equal(result.code, 0);
}

async function openExtensions() {
  if (extension && !extension.isClosed()) { await extension.bringToFront(); return; }
  const opened = app!.waitForEvent('window');
  await main!.bringToFront(); await button(main!, '扩展').click();
  extension = await opened;
  await extension.waitForURL('**#extensions');
  observe(extension);
  await app!.evaluate(({ BrowserWindow }) => {
    const dialog = BrowserWindow.getAllWindows().find(window => window.webContents.getURL().endsWith('#extensions'))!;
    if (dialog.isMaximized()) dialog.unmaximize();
    dialog.setContentSize(1220, 870);
    dialog.webContents.setBackgroundThrottling(false);
  });
  await expect(manager()).toBeVisible();
}

async function context(): Promise<ExtensionWindowContext> {
  const current = await extension!.evaluate(() => window.studio!.getExtensionWindowContext!());
  assert.ok(current, '扩展必须已连接主编辑器。');
  return current;
}

async function waitProject(projectCheck: (project: Project) => unknown, value: unknown) {
  await expect.poll(async () => projectCheck((await context()).project), { timeout: 15_000 }).toEqual(value);
}

async function selectCatalog(id = packageId, name = packageName) {
  await extension!.bringToFront();
  await button(manager(), '本机可用').click();
  await card(id).click();
  await expect(detail().getByRole('heading', { name, exact: true })).toBeVisible();
}

async function selectInstalled(id = packageId) {
  await extension!.bringToFront();
  await button(manager(), '本项目使用').click();
  await card(id).click();
  await expect(detail()).toBeVisible();
}

async function previewInstall() {
  await button(detail(), '添加到项目').click();
  await expect(review()).toBeVisible();
  await expect(button(review(), '确认添加')).toBeEnabled();
}

async function confirmAction(action: string) {
  await button(review(), action).click();
  await expect(review()).toBeHidden();
  await expect(status()).toContainText(/可撤销.*尚未保存/);
}

async function previewProjectImage(project: Project) {
  const assetId = installed(project)?.idMap[storageIds.asset];
  assert.ok(assetId);
  await main!.bringToFront();
  await main!.locator('[data-workspace-tab="assets"]').click();
  const browser = main!.locator('.content-workspace[aria-label="资源管理器"]');
  await browser.getByLabel('资源显示范围', { exact: true }).selectOption('folder');
  await browser.locator(`[data-content-package-id="${packageId}"]`).click();
  await browser.getByLabel('资源显示范围', { exact: true }).selectOption('all');
  await browser.getByLabel('搜索资源和蓝图', { exact: true }).fill(storageNames.asset);
  await browser.locator(`[data-content-key="asset:${assetId}"]`).dblclick();
  const preview = main!.getByRole('dialog', { name: '资源详情 ' + storageNames.asset, exact: true });
  const image = preview.locator('.resource-preview-media img');
  await expect(image).toHaveJSProperty('naturalWidth', storageImageSize.width);
  await expect(image).toHaveJSProperty('naturalHeight', storageImageSize.height);
  const source = await image.getAttribute('src');
  assert.ok(source?.startsWith('studio-asset://project/'));
  await shot('02-未保存作品的扩展素材', main);
  await button(preview, '关闭资源预览').click();
  return source;
}

async function changeHistory(action: '撤销' | '重做') {
  await main!.bringToFront();
  await button(main!, action).click();
}

async function visibleImage(prefix: string) {
  const probe = gallery().locator(`img[data-ui-image-probe][src^="${prefix}"]`);
  await expect(probe).toHaveCount(1);
  await expect(probe).toHaveJSProperty('naturalWidth', storageImageSize.width);
  await expect(probe).toHaveJSProperty('naturalHeight', storageImageSize.height);
}

try {
  await fs.mkdir(path.join(contentRoot, 'extensions'), { recursive: true });
  await fs.mkdir(path.join(contentRoot, 'templates'), { recursive: true });
  await fs.mkdir(isolatedTemp, { recursive: true });
  process.env.VNS_CONTENT_ROOT = contentRoot; delete process.env.VNS_TEST_ROOT;
  process.env.TEMP = isolatedTemp; process.env.TMP = isolatedTemp;
  const build = await buildFingerprints(), realHash = await storageDigest(realProject);
  evidence.build = build;
  const fixture = await createStorageFixture(scratch);
  const author = await parseFile(fixture.authorFile);
  author.ui.pages = { ...author.ui.pages, main: { layout: 'custom' } };
  author.ui.components.push({ id: titleId, name: '包内标题', page: 'main', kind: 'text', text: titleText, x: .2, y: .25, width: .6, height: .15 });
  author.ui.dialogueOpacity = themeValue;
  const folder = await exportExtension(author, path.dirname(fixture.authorFile), path.join(scratch, 'packages'),
    { pages: ['main', 'say'], blueprints: [storageIds.graph], themes: ['dialogueOpacity'] },
    { id: packageId, name: packageName, version: '1.0.0', author: '隔离验收作者', license: 'CC0-1.0', description: '两张真实界面、一张自制测试图与一项主题。' });
  const { manifest } = await readExtensionFolder(folder), media = manifest.files[0];
  const manifestFile = path.join(folder, 'extension.vns.json');
  const mediaUrl = extensionMediaUrl(manifest, media.path), mediaBytes = await fs.readFile(path.join(folder, media.path));
  const relativeMedia = extensionMediaPath(media.sha256, media.path);
  const originalPackage = await storageTreeHashes(folder);
  const alternative = structuredClone(author);
  alternative.ui.components.find(component => component.id === titleId)!.text = '包内的第二套标题预览';
  alternative.ui.dialogueOpacity = .68;
  const alternativeFolder = await exportExtension(alternative, path.dirname(fixture.authorFile), path.join(scratch, 'packages'),
    { pages: ['main', 'say'], themes: ['dialogueOpacity'], blueprints: [] },
    { id: alternativeId, name: alternativeName, version: '1.0.0', author: '隔离验收作者', license: 'CC0-1.0' });
  const recipient = structuredClone(fixture.recipient);
  recipient.ui.pages = { ...recipient.ui.pages, main: { layout: 'custom' } };
  recipient.ui.components.push({ id: ownTextId, name: '接收作品自己的文字', page: 'main', kind: 'text', text: ownInitialText, x: .1, y: .2, width: .8, height: .15 });
  await saveProject(fixture.recipientFile, recipient);
  const originalRecipient = await parseFile(fixture.recipientFile), recipientBytes = await fs.readFile(fixture.recipientFile);

  await launch();
  await check('没有工程路径的新作品：先看两张真实包界面，翻页、选页和媒体分段读取正常', async () => {
    await button(main!, '新建工程').click();
    await main!.getByLabel('作品名称', { exact: true }).fill(newName);
    await main!.getByLabel('工程模板', { exact: true }).selectOption('blank');
    await expect(main!.locator('.project-title .dirty-dot')).toBeVisible();
    const confirmation = main!.waitForEvent('dialog').then(async dialog => {
      const shown = { type: dialog.type(), message: dialog.message() };
      if (shown.type === 'confirm' && shown.message === '当前工程有未保存的修改，继续新建？') await dialog.accept();
      else await dialog.dismiss();
      assert.deepEqual(shown, { type: 'confirm', message: '当前工程有未保存的修改，继续新建？' });
      evidence.newProjectConfirmation = shown;
    });
    await Promise.all([confirmation, button(main!, '创建作品').click()]);
    await expect(main!.locator('.project-title strong')).toHaveText(newName);
    const session = await main!.evaluate(() => window.studio!.getInitial());
    assert.equal(session.path, null);
    await openExtensions();
    await choose('open', manifestFile);
    await button(manager(), '选择本地扩展…').click();
    await selectCatalog();
    assert.equal((await context()).blockedReason, '');
    await expect(gallery().locator('select option')).toHaveCount(2);
    await gallery().getByLabel('预览界面', { exact: true }).selectOption('page_main');
    await expect(gallery().getByText(titleText, { exact: true })).toBeVisible();
    await button(gallery(), '下一张界面').click();
    await expect(gallery().getByLabel('预览界面', { exact: true })).toHaveValue('page_say');
    await visibleImage('studio-asset://extension-media/');
    await expect(gallery().getByText('共享包中的固定文字', { exact: true })).toBeVisible();
    await shot('01-添加前的包界面与图片');
    await button(gallery(), '上一张界面').press('ArrowRight');
    await expect(gallery().getByLabel('预览界面', { exact: true })).toHaveValue('page_main');
    const responses = await app!.evaluate(async ({ net }, address) => {
      const head = await net.fetch(address, { method: 'HEAD' });
      const partial = await net.fetch(address, { headers: { Range: 'bytes=0-7' } });
      const missing = await net.fetch(address.slice(0, address.lastIndexOf('/') + 1) + 'project.vns.json');
      return { head: { status: head.status, length: head.headers.get('content-length'), type: head.headers.get('content-type'), body: (await head.arrayBuffer()).byteLength },
        partial: { status: partial.status, range: partial.headers.get('content-range'), body: Array.from(new Uint8Array(await partial.arrayBuffer())) }, missing: missing.status };
    }, mediaUrl);
    assert.deepEqual(responses, { head: { status: 200, length: String(mediaBytes.length), type: 'image/png', body: 0 },
      partial: { status: 206, range: `bytes 0-7/${mediaBytes.length}`, body: [...mediaBytes.subarray(0, 8)] }, missing: 404 });
    evidence.media = responses;
    assert.equal(installed((await context()).project), undefined);
    assert.deepEqual(await saveCalls(), []); await fileMissing(firstSave);
  });

  await check('未保存作品可预览并撤销扩展；首次保存冲突保留可重启恢复的草稿', async () => {
    await previewInstall();
    await confirmAction('确认添加');
    const project = (await context()).project;
    assert.equal(installed(project)?.version, manifest.version);
    assert.deepEqual(adoptions(project), []);
    assert.equal((await main!.evaluate(() => window.studio!.getInitial())).path, null);
    assert.ok(project.assets.some(asset => asset.path === relativeMedia));
    evidence.resourcePreview = await previewProjectImage(project);
    await changeHistory('撤销');
    await waitProject(item => !!installed(item), false);
    await changeHistory('重做');
    await waitProject(item => installed(item)?.version, manifest.version);
    assert.deepEqual(await saveCalls(), []); await fileMissing(firstSave);

    const recovery = containedStoragePath(profile, path.join(profile, 'draft.vns.json.autosave'));
    const recoveryProject = async () => JSON.parse(await fs.readFile(recovery, 'utf8')) as { project: Project; projectDirty?: boolean };
    await expect.poll(async () => {
      const item = await recoveryProject().catch(() => undefined);
      return item && { id: item.project.id, version: installed(item.project)?.version, dirty: item.projectDirty };
    }).toEqual({ id: project.id, version: manifest.version, dirty: true });
    const targetRoot = containedStoragePath(scratch, path.dirname(firstSave));
    const conflictFile = containedStoragePath(targetRoot, path.join(targetRoot, relativeMedia));
    const invalidMedia = Buffer.from('首次保存不应覆盖这份同路径测试文件');
    await fs.mkdir(path.dirname(conflictFile), { recursive: true });
    assert.equal((await fs.realpath(path.dirname(conflictFile))).toLowerCase(), path.resolve(targetRoot, path.dirname(relativeMedia)).toLowerCase());
    await fs.writeFile(conflictFile, invalidMedia, { flag: 'wx' });
    await choose('save', firstSave);
    await workbenchSaveButton(main!).click();
    const saveStatus = main!.locator('.status-message');
    await expect(saveStatus).toContainText(/保存工程失败：.*扩展素材缺失、已改变或不可读取/);
    await expect(saveStatus).toContainText(relativeMedia);
    evidence.firstSaveError = await saveStatus.textContent();
    assert.deepEqual(await saveCalls(), [firstSave]);
    assert.equal((await main!.evaluate(() => window.studio!.getInitial())).path, null);
    await expect(main!.locator('.project-title .dirty-dot')).toBeVisible();
    await waitProject(item => installed(item)?.version, manifest.version);
    const preserved = await recoveryProject();
    assert.equal(preserved.project.id, project.id);
    assert.equal(installed(preserved.project)?.version, manifest.version);
    assert.equal(preserved.projectDirty, true);
    await fileMissing(firstSave);
    assert.deepEqual(await fs.readFile(conflictFile), invalidMedia);
    await shot('02b-首次保存遇到同路径损坏素材', main);

    await closeApp(); await launch();
    await expect(main!.locator('.project-title strong')).toHaveText(newName);
    await expect(main!.locator('.project-title .dirty-dot')).toBeVisible();
    const recovered = await main!.evaluate(() => window.studio!.getInitial());
    assert.equal(recovered.path, null);
    assert.equal(recovered.recovered, true);
    assert.equal(recovered.project.id, project.id);
    assert.equal(installed(recovered.project)?.version, manifest.version);
    assert.deepEqual(await fs.readFile(conflictFile), invalidMedia);
    await fs.unlink(conflictFile);
    await choose('save', firstSave);
    await saveWorkbenchProject(main!);
    await expect.poll(async () => (await main!.evaluate(() => window.studio!.getInitial())).path).toBe(firstSave);
    assert.deepEqual(await saveCalls(), [firstSave]);
    await fileMissing(recovery);
    assert.equal(installed(await parseFile(firstSave))?.version, manifest.version);
    evidence.firstSaveRecovered = { projectId: recovered.project.id, packageVersion: manifest.version, attempts: 2 };
    await closeApp();
    await launch(firstSave); await expect(main!.locator('.project-title strong')).toHaveText(newName);
    await openExtensions(); await selectInstalled();
    await waitProject(item => installed(item)?.version, manifest.version);
    await gallery().getByLabel('预览界面', { exact: true }).selectOption('page_say');
    await visibleImage('studio-asset://project/');
  });

  await check('作品设置与界面修改均未保存时，旧影响预览失效；刷新后添加仍不保存', async () => {
    await main!.bringToFront(); await choose('open', fixture.recipientFile); await button(main!, '打开工程').click();
    await expect(main!.locator('.project-title strong')).toHaveText(originalRecipient.name);
    await waitProject(item => item.id, originalRecipient.id);
    await button(main!, '作品设置').click();
    const settings = main!.getByRole('dialog', { name: '作品设置', exact: true });
    await settings.getByLabel('作品名称', { exact: true }).fill(dirtyName);
    await button(settings, '关闭作品设置').click();
    await main!.locator('[data-workspace-tab="ui"]').click();
    await main!.getByLabel('界面编辑模式', { exact: true }).getByRole('button', { name: '设计', exact: true }).click();
    await main!.getByLabel('设计页面', { exact: true }).selectOption('main');
    await main!.locator(`[data-hierarchy-id="${ownTextId}"] .ui-hierarchy-caption`).click();
    await waitProject(item => item.name, dirtyName);
    await selectCatalog(); await previewInstall();
    const oldContext = await context();

    await main!.bringToFront();
    await main!.getByRole('textbox', { name: '文字', exact: true }).fill(ownDraftText);
    await main!.getByRole('textbox', { name: '控件显示名称', exact: true }).click();
    await expect(workbenchSaveState(main!)).toHaveAttribute('data-unsaved', 'true');
    await waitProject(ownText, ownDraftText);
    assert.ok((await context()).revision > oldContext.revision);
    await extension!.bringToFront();
    await expect(review().getByRole('alert')).toContainText(/工程已变化|重新核对/);
    await expect(button(review(), '确认添加')).toBeDisabled();
    const stale = await extension!.evaluate(async ({ sessionKey, revision, manifest }) => {
      try {
        const result = await window.studio!.requestExtensionWindowAction!({ kind: 'apply', sessionKey, revision, command: { kind: 'install', packageId: manifest.id }, manifest });
        return { status: result.status, message: result.message };
      } catch (error) { return { status: 'rejected', message: String(error) }; }
    }, { sessionKey: oldContext.sessionKey, revision: oldContext.revision, manifest });
    assert.ok(stale.status === 'rejected' || stale.status === 'failed');
    assert.match(stale.message ?? '', /更改|变化|重新核对/);
    evidence.stale = stale;
    assert.equal(installed((await context()).project), undefined);
    assert.deepEqual(await fs.readFile(fixture.recipientFile), recipientBytes);
    await shot('03-作品改变后拒绝旧影响预览');

    await button(review(), '取消').click(); await previewInstall(); await confirmAction('确认添加');
    const added = (await context()).project;
    assert.equal(added.name, dirtyName); assert.equal(ownText(added), ownDraftText);
    assert.deepEqual(storageNarrative(added), storageNarrative(originalRecipient));
    assert.deepEqual(await saveCalls(), []);
    assert.deepEqual(await fs.readFile(fixture.recipientFile), recipientBytes);
    await expect(main!.locator('[data-workspace-tab="ui"]')).toHaveClass(/\bactive\b/);
    await changeHistory('撤销'); await waitProject(item => !!installed(item), false);
    assert.equal(ownText((await context()).project), ownDraftText);
    assert.equal((await context()).project.name, dirtyName);
    await changeHistory('重做'); await waitProject(item => installed(item)?.version, manifest.version);
  });

  await check('整套替换两张页面和主题可取消、撤销和重做；撤销不影响此前单独采用的标题页', async () => {
    await main!.bringToFront();
    await main!.locator(`[data-hierarchy-id="${ownTextId}"] .ui-hierarchy-caption`).click();
    await main!.getByRole('textbox', { name: '文字', exact: true }).fill(ownBundleDraft);
    await main!.getByRole('textbox', { name: '控件显示名称', exact: true }).click();
    await expect(workbenchSaveState(main!)).toHaveAttribute('data-unsaved', 'true');
    await waitProject(ownText, ownBundleDraft);
    await selectInstalled();
    const replace = button(bundle(), '一键替换界面与素材');
    await replace.click();
    await expect(button(review(), '确认整套替换')).toBeEnabled();
    await expect(review()).toContainText('对白框不透明度');
    await shot('04-整套替换前的影响预览');
    await button(review(), '取消').click();
    assert.deepEqual(adoptions((await context()).project), []);
    await replace.click(); await confirmAction('确认整套替换');
    const adopted = (await context()).project;
    assert.deepEqual(adoptions(adopted), ['main', 'say']); assert.equal(adopted.ui.dialogueOpacity, themeValue);
    assert.deepEqual(storageNarrative(adopted), storageNarrative(originalRecipient));
    assert.equal(adopted.name, dirtyName);
    await changeHistory('撤销'); await waitProject(adoptions, []);
    assert.equal(ownText((await context()).project), ownBundleDraft);
    assert.equal((await context()).project.ui.dialogueOpacity, originalRecipient.ui.dialogueOpacity);
    await changeHistory('重做'); await waitProject(adoptions, ['main', 'say']);
    assert.equal((await context()).project.ui.dialogueOpacity, themeValue);
    await changeHistory('撤销'); await waitProject(adoptions, []);

    await extension!.bringToFront();
    await openExtensionDisclosure(detail(), '内容与单项操作');
    await button(detail().locator('[data-extension-resource="page_main"]'), '用作标题页').click();
    await confirmAction('确认采用'); await waitProject(adoptions, ['main']);
    const installedTitle = (await context()).project.extensions?.adoptions.find(entry => entry.slot === 'main');
    assert.ok(installedTitle);
    await button(bundle(), '一键替换界面与素材').click(); await confirmAction('确认整套替换');
    await waitProject(adoptions, ['main', 'say']);
    await changeHistory('撤销'); await waitProject(adoptions, ['main']);
    assert.deepEqual((await context()).project.extensions?.adoptions.find(entry => entry.slot === 'main'), installedTitle);
    assert.equal((await context()).project.ui.dialogueOpacity, originalRecipient.ui.dialogueOpacity);
    await changeHistory('重做'); await waitProject(adoptions, ['main', 'say']);

    await extension!.bringToFront();
    await choose('open', path.join(alternativeFolder, 'extension.vns.json'));
    await button(manager(), '选择本地扩展…').click();
    await selectCatalog(alternativeId, alternativeName); await previewInstall(); await confirmAction('确认添加');
    const beforeAlternative = (await context()).project;
    assert.deepEqual(adoptions(beforeAlternative), ['main', 'say']);
    await selectInstalled(alternativeId);
    await button(bundle(), '一键替换界面与素材').click(); await confirmAction('确认整套替换');
    await waitProject(item => item.extensions?.adoptions.filter(entry => entry.packageId === alternativeId).map(entry => entry.slot).sort(), ['main', 'say']);
    assert.equal((await context()).project.ui.dialogueOpacity, .68);
    await changeHistory('撤销'); await waitProject(item => sameProjectValue(item, beforeAlternative), true);
    await changeHistory('撤销'); await waitProject(item => item.extensions?.installed.some(entry => entry.id === alternativeId), false);
    await changeHistory('撤销'); await waitProject(adoptions, ['main']);
    await changeHistory('撤销'); await waitProject(adoptions, []);
    assert.equal(ownText((await context()).project), ownBundleDraft);
    await expect(main!.locator('[data-workspace-tab="ui"]')).toHaveClass(/\bactive\b/);
    assert.deepEqual(await saveCalls(), []); assert.deepEqual(await fs.readFile(fixture.recipientFile), recipientBytes);
  });

  await check('单次移除可撤销；显式保存并重开后两张界面、主题与原作品草稿都还在', async () => {
    await selectInstalled();
    await openExtensionDisclosure(detail(), '管理已添加的内容');
    await button(detail(), '移除扩展').click(); await confirmAction('确认移除');
    await waitProject(item => !!installed(item), false); assert.equal(ownText((await context()).project), ownBundleDraft);
    await changeHistory('撤销'); await waitProject(item => installed(item)?.version, manifest.version);
    assert.deepEqual(await fs.readFile(fixture.recipientFile), recipientBytes);
    await selectInstalled();
    await button(bundle(), '一键替换界面与素材').click(); await confirmAction('确认整套替换');
    await waitProject(adoptions, ['main', 'say']);
    await main!.bringToFront();
    await expect(workbenchSaveState(main!)).toHaveAttribute('data-unsaved', 'true'); await saveWorkbenchProject(main!);
    await expect.poll(async () => (await parseFile(fixture.recipientFile)).name).toBe(dirtyName);
    const saved = await parseFile(fixture.recipientFile);
    assert.deepEqual(adoptions(saved), ['main', 'say']); assert.equal(saved.ui.dialogueOpacity, themeValue);
    assert.deepEqual(storageNarrative(saved), storageNarrative(originalRecipient));
    assert.ok(saved.extensions?.adoptions.some(entry => entry.slot === 'main' && entry.previous.components.some(component => component.id === ownTextId && component.text === ownBundleDraft)));
    assert.deepEqual(await saveCalls(), []);
    await fs.copyFile(fixture.recipientFile, path.join(output, 'saved-project.vns.json'));
    await closeApp(); await launch(fixture.recipientFile);
    await expect(main!.locator('.project-title strong')).toHaveText(dirtyName);
    await openExtensions(); await selectInstalled();
    await waitProject(adoptions, ['main', 'say']);
    await gallery().getByLabel('预览界面', { exact: true }).selectOption('page_say');
    await visibleImage('studio-asset://project/');
    await expect(gallery()).toContainText('当前方案正在使用');
    await shot('05-保存重开后的整套界面');
    evidence.saved = { sha256: await storageDigest(fixture.recipientFile), adoptions: adoptions(saved), dialogueOpacity: saved.ui.dialogueOpacity, packageMedia: relativeMedia };
  });

  await closeApp();
  assert.deepEqual(rendererErrors, []);
  assert.deepEqual(await storageTreeHashes(folder), originalPackage);
  assert.deepEqual(await buildFingerprints(), build);
  assert.equal(await storageDigest(realProject), realHash, '真实作品仅作只读指纹比对。');
  evidence.source = { manifest: originalPackage, media: storageHash(mediaBytes), realProject: realHash };
  phase = '完成';
} catch (error) {
  failure = error instanceof Error ? error.stack ?? error.message : String(error);
  process.exitCode = 1;
  await shot('failure-extension', extension).catch(() => undefined);
  await shot('failure-main', main).catch(() => undefined);
} finally {
  try { await closeApp(); } catch (error) { failure += '\n' + String(error); process.exitCode = 1; }
  for (const [key, value] of Object.entries(priorEnvironment)) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
  let cleanup: Awaited<ReturnType<typeof cleanVerificationDirectories>> | undefined;
  try { cleanup = await cleanVerificationDirectories(output, ['scratch']); if (cleanup.errors.length) process.exitCode = 1; }
  catch (error) { failure += '\n' + String(error); process.exitCode = 1; }
  const report = { passed: !failure && !!cleanup && !cleanup.errors.length, phase, failure, checks, screenshots, rendererErrors, processes, evidence, cleanup };
  const file = path.join(output, 'report.json');
  await fs.writeFile(file, JSON.stringify(report, null, 2));
  if (failure) console.error(failure);
  console.log(file);
}
