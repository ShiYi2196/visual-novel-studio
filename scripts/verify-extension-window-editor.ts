import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { MessageBoxOptions, OpenDialogOptions, Rectangle, SaveDialogOptions } from 'electron';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import type { ExtensionMetadata } from '../src/core/extension-authoring';
import { pageName } from '../src/core/extension-pages';
import type { ExtensionWindowContext } from '../src/core/extension-window';
import { createProject, effectiveUiComponents, type Project } from '../src/core/model';
import { readExtensionFolder } from '../src/desktop/extension-library';
import { parseProject, saveProject } from '../src/desktop/project-store';
import { installedExecutable, launchDesktopFixture } from './lib/desktop-fixture';
import {
  containedStoragePath, createStorageFixture, storageDigest, storageHash, storageMetadata,
  storageNames, storageNarrative, storageTreeHashes,
} from './lib/extension-storage-fixture';

if (installedExecutable) throw new Error('独立扩展窗口验收只使用统一构建后的隔离源码开发版。');
const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const parent = path.join(root, 'artifacts/extension-development-2026-11-25/window');
await fs.mkdir(parent, { recursive: true });
assert.equal((await fs.realpath(parent)).toLowerCase(), parent.toLowerCase(), '验收输出根目录不能经过链接。');
const output = await fs.mkdtemp(path.join(parent, 'run-'));
assert.equal((await fs.realpath(output)).toLowerCase(), output.toLowerCase());
assert.equal(path.dirname(output).toLowerCase(), parent.toLowerCase());
const scratch = path.join(output, 'scratch'), profile = path.join(scratch, 'profile');
const contentRoot = path.join(scratch, 'content-root'), temporary = path.join(scratch, 'temp');
const exportParent = path.join(scratch, '独立窗口导出位置-含中文和空格');
const ownTextId = 'window_recipient_text', ownTextName = '独立窗口验收 · 作品文字';
const initialText = '主编辑器里的原始文字。';
const savedText = '并排编辑后，由扩展窗口保存的作品文字。';
const exportedText = '作品改变后，重新检查并导出的最新文字。';
const reopenDraftText = '关闭扩展窗口再打开，主编辑器仍保留的未保存文字。';
const previousEnvironment = Object.fromEntries(['VNS_CONTENT_ROOT', 'VNS_TEST_ROOT', 'TEMP', 'TMP'].map(name => [name, process.env[name]]));
const harnessSources = ['scripts/verify-extension-window-editor.ts', 'scripts/lib/extension-storage-fixture.ts', 'scripts/lib/desktop-fixture.ts', 'package.json', 'pnpm-lock.yaml'];
const checks: { name: string; durationMs: number }[] = [], screenshots: string[] = [], rendererErrors: string[] = [];
const renderers = new Set<string>(), evidence: Record<string, unknown> = {}, electronLog: string[] = [];
type Fingerprint = { file: string; sha256: string; modifiedMs: number; size: number };
type ProcessRecord = { pid?: number; exited: boolean; forced?: boolean; normalMainClose?: boolean; exitCode?: number | null; signalCode?: string | null };
type NativeWindow = { id: number; url: string; bounds: Rectangle; normalBounds: Rectangle; workArea: Rectangle; minimumSize: number[]; movable: boolean; resizable: boolean; modal: boolean; parent: number | null; visible: boolean; minimized: boolean; maximized: boolean };
type OpenCall = { owner: number | null; ownerUrl: string; title: string; properties: OpenDialogOptions['properties']; canceled: boolean; files: string[]; held: boolean };
type MessageCall = { owner: number | null; ownerUrl: string; title: string; message: string; buttons: string[]; response: number };
type NativeProbe = {
  nextFiles: string[]; holdNext: boolean; held: boolean; release?: () => void;
  opens: OpenCall[]; messages: MessageCall[]; saves: { owner: number | null; title: string; canceled: boolean }[]; restore: () => void;
};
const processes: ProcessRecord[] = [];
let app: ElectronApplication | undefined, main: Page | undefined, extension: Page | undefined;
let ownedProcess: ReturnType<ElectronApplication['process']> | undefined;
let mainId = 0, extensionId = 0, phase = '准备隔离夹具', failure = '', currentFile = '';
let fixture: Awaited<ReturnType<typeof createStorageFixture>>, recipient: Project, sameIdFile = '', otherIdFile = '';
let authorHashes: Record<string, string>, packageHashes: Record<string, string>, cachedHashes: Record<string, string>, cachedDirectory = '';
let untouchedProjectBytes: { file: string; bytes: Buffer }[] = [], recipientImageHash = '';
let sourceFingerprints: Fingerprint[] = [], buildFingerprints: Fingerprint[] = [], harnessFingerprints: Fingerprint[] = [];

const button = (scope: Page | Locator, name: string) => scope.getByRole('button', { name, exact: true });
const manager = () => extension!.getByRole('dialog', { name: '扩展', exact: true });
const details = () => manager().getByRole('region', { name: '扩展详情', exact: true });
const impact = () => manager().getByRole('region', { name: '影响预览', exact: true });
const authoring = () => extension!.getByRole('dialog', { name: '制作扩展', exact: true });
const exportReview = () => authoring().getByRole('region', { name: '导出预览', exact: true });
const read = async (file = currentFile) => parseProject(JSON.parse(await fs.readFile(containedStoragePath(scratch, file), 'utf8'))).project;
const ownText = (project: Project) => effectiveUiComponents(project.ui).find(component => component.id === ownTextId)?.text;
const installed = (project: Project) => project.extensions?.installed.find(item => item.id === storageMetadata.id);
const adopted = (project: Project) => project.extensions?.adoptions.some(item => item.packageId === storageMetadata.id) ?? false;

async function fingerprints(files: readonly string[]): Promise<Fingerprint[]> {
  return Promise.all([...new Set(files)].sort().map(async file => {
    const target = path.join(root, file), info = await fs.lstat(target);
    assert.ok(info.isFile() && !info.isSymbolicLink(), '只记录普通源码或构建文件：' + target);
    assert.equal((await fs.realpath(target)).toLowerCase(), target.toLowerCase());
    return { file, sha256: await storageDigest(target), modifiedMs: info.mtimeMs, size: info.size };
  }));
}

async function builtFiles() {
  const html = await fs.readFile(path.join(root, 'dist/index.html'), 'utf8');
  const files = ['dist/index.html', 'dist-desktop/main.cjs', 'dist-desktop/preload.cjs',
    ...[...html.matchAll(/(?:src|href)="(\.\/assets\/[^"?#]+\.(?:js|css))"/g)].map(match => 'dist/' + match[1].slice(2))];
  assert.ok(files.some(file => file.startsWith('dist/assets/') && file.endsWith('.js')), '先完成统一源码构建，再运行本脚本。');
  return fingerprints(files);
}

async function productFiles() {
  const sourceHashes = await storageTreeHashes(path.join(root, 'src'));
  return fingerprints(Object.keys(sourceHashes).map(file => 'src/' + file));
}

async function recordRenderer(page: Page) {
  const location = new URL(page.url()); assert.equal(location.protocol, 'file:'); location.hash = '';
  assert.equal(path.resolve(fileURLToPath(location)), path.join(root, 'dist/index.html'));
  for (const source of await page.locator('script[type="module"][src]').evaluateAll(nodes => nodes.map(node => (node as HTMLScriptElement).src))) {
    const filename = path.posix.basename(new URL(source).pathname);
    assert.ok(buildFingerprints.some(file => file.file === 'dist/assets/' + filename), '窗口必须加载本轮记录的构建。');
    renderers.add(filename);
  }
  await page.evaluate('globalThis.__name = value => value');
}

function observe(page: Page) {
  page.setDefaultTimeout(15_000);
  page.on('pageerror', error => rendererErrors.push(page.url() + ': ' + error.message));
  page.on('dialog', dialog => { rendererErrors.push('意外脚本提示：' + dialog.message()); void dialog.dismiss(); });
}

async function shot(name: string) {
  for (const [surface, page] of [['main', main], ['extension', extension]] as const) {
    if (!page || page.isClosed()) continue;
    await page.evaluate(async () => { await document.fonts.ready; await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))); });
    const file = `${name}-${surface}.png`;
    await page.screenshot({ path: path.join(output, file) }); screenshots.push(file);
  }
}

async function check(name: string, work: () => Promise<void>) {
  phase = name; const started = Date.now(); await work(); checks.push({ name, durationMs: Date.now() - started });
  await fs.writeFile(path.join(output, 'progress.json'), JSON.stringify({ phase, checks, screenshots, evidence }, null, 2));
  console.log('通过：' + name);
}

async function windows(): Promise<NativeWindow[]> {
  return app!.evaluate(({ BrowserWindow, screen }) => BrowserWindow.getAllWindows().map(window => ({
    id: window.id, url: window.webContents.getURL(), bounds: window.getBounds(), normalBounds: window.getNormalBounds(),
    workArea: screen.getDisplayMatching(window.getBounds()).workArea, minimumSize: window.getMinimumSize(),
    movable: window.isMovable(), resizable: window.isResizable(), modal: window.isModal(), parent: window.getParentWindow()?.id ?? null,
    visible: window.isVisible(), minimized: window.isMinimized(), maximized: window.isMaximized(),
  })));
}

async function context(): Promise<ExtensionWindowContext> {
  const value = await extension!.evaluate(() => window.studio!.getExtensionWindowContext!());
  assert.ok(value, '扩展窗口应收到主编辑器的真实上下文。'); return value;
}

async function cleanContext() {
  await expect.poll(async () => (await context()).blockedReason, { timeout: 30_000 }).toBe('');
  assert.equal((await context()).canSave, false);
}

async function choose(file?: string, hold = false) {
  if (file) containedStoragePath(scratch, file);
  await app!.evaluate((_electron, next) => {
    const probe = (globalThis as typeof globalThis & { __extensionWindowProbe: NativeProbe }).__extensionWindowProbe;
    assertIdle(probe);
    probe.nextFiles = next.file ? [next.file] : []; probe.holdNext = next.hold;
    function assertIdle(current: NativeProbe) { if (current.held) throw new Error('前一个原生选择窗口仍在等待。'); }
  }, { file: file ?? '', hold });
}

async function nativeState() {
  return app!.evaluate(() => {
    const probe = (globalThis as typeof globalThis & { __extensionWindowProbe: NativeProbe }).__extensionWindowProbe;
    return { opens: probe.opens, messages: probe.messages, saves: probe.saves, held: probe.held };
  });
}

async function releaseChooser() {
  await app?.evaluate(() => (globalThis as typeof globalThis & { __extensionWindowProbe?: NativeProbe }).__extensionWindowProbe?.release?.());
}

async function installNativeProbe() {
  await app!.evaluate(({ BrowserWindow, dialog }, sandbox) => {
    const originalOpen = dialog.showOpenDialog, originalMessage = dialog.showMessageBox, originalSave = dialog.showSaveDialog;
    const probe: NativeProbe = { nextFiles: [], holdNext: false, held: false, opens: [], messages: [], saves: [], restore: () => undefined };
    (globalThis as typeof globalThis & { __extensionWindowProbe: NativeProbe }).__extensionWindowProbe = probe;
    const ownerOf = (parameters: unknown[]) => parameters[0] instanceof BrowserWindow ? parameters[0] : undefined;
    dialog.showOpenDialog = (async (...parameters: unknown[]) => {
      const owner = ownerOf(parameters), options = parameters.at(-1) as OpenDialogOptions;
      const files = probe.nextFiles, held = probe.holdNext; probe.nextFiles = []; probe.holdNext = false;
      if (!files.every(file => file.toLowerCase().startsWith((sandbox.scratch + sandbox.separator).toLowerCase()))) throw new Error('原生选择目标必须位于本轮 scratch。');
      if (held && options.title !== '选择扩展保存位置') throw new Error('本组只能等待真实的扩展导出位置选择。');
      const result = { canceled: !files.length, filePaths: files };
      probe.opens.push({ owner: owner?.id ?? null, ownerUrl: owner?.webContents.getURL() ?? '', title: options.title ?? '', properties: options.properties, canceled: result.canceled, files, held });
      if (held) {
        probe.held = true;
        await new Promise<void>(resolve => { probe.release = resolve; });
        probe.held = false; probe.release = undefined;
      }
      return result;
    }) as typeof dialog.showOpenDialog;
    dialog.showMessageBox = (async (...parameters: unknown[]) => {
      const owner = ownerOf(parameters), options = parameters.at(-1) as MessageBoxOptions;
      const response = options.cancelId ?? 0;
      probe.messages.push({ owner: owner?.id ?? null, ownerUrl: owner?.webContents.getURL() ?? '', title: options.title ?? '', message: options.message, buttons: options.buttons ?? [], response });
      return { response, checkboxChecked: false };
    }) as typeof dialog.showMessageBox;
    dialog.showSaveDialog = (async (...parameters: unknown[]) => {
      const owner = ownerOf(parameters), options = parameters.at(-1) as SaveDialogOptions;
      probe.saves.push({ owner: owner?.id ?? null, title: options.title ?? '', canceled: true });
      return { canceled: true, filePath: '' };
    }) as typeof dialog.showSaveDialog;
    probe.restore = () => { probe.release?.(); dialog.showOpenDialog = originalOpen; dialog.showMessageBox = originalMessage; dialog.showSaveDialog = originalSave; };
  }, { scratch, separator: path.sep });
}

async function openExtensions() {
  const existing = app!.windows().find(page => !page.isClosed() && page.url().endsWith('#extensions'));
  if (existing) { await button(main!, '扩展').click(); extension = existing; }
  else {
    const pendingWindow = app!.waitForEvent('window'); await button(main!, '扩展').click(); extension = await pendingWindow;
    await extension.waitForURL('**#extensions'); await recordRenderer(extension);
  }
  await expect(manager()).toBeVisible({ timeout: 30_000 });
  const snapshot = (await windows()).filter(window => window.url.endsWith('#extensions'));
  assert.equal(snapshot.length, 1); extensionId = snapshot[0].id;
}

async function selectOwnText() {
  await main!.bringToFront(); await main!.locator('[data-workspace-tab="ui"]').click();
  await main!.getByLabel('界面编辑模式', { exact: true }).getByRole('button', { name: '设计', exact: true }).click();
  await main!.getByLabel('设计页面', { exact: true }).selectOption('main');
  await main!.locator(`[data-hierarchy-id="${ownTextId}"] .ui-hierarchy-caption`).click();
  const field = main!.getByRole('textbox', { name: '文字', exact: true }); await expect(field).toBeEditable(); return field;
}

async function editOwnText(value: string) {
  const field = await selectOwnText(); await field.fill(value);
  await main!.getByRole('textbox', { name: '控件显示名称', exact: true }).click();
  await expect(main!.locator('.ui-save-status')).toHaveText('未保存'); await expect(main!.locator('.project-title .dirty-dot')).toBeVisible();
  await expect.poll(async () => ownText((await context()).project)).toBe(value);
  await expect.poll(async () => (await context()).canSave).toBe(true);
  assert.match((await context()).blockedReason, /未保存/); return field;
}

async function prepareAuthor(metadata: ExtensionMetadata) {
  if (await impact().isVisible()) await button(impact(), '取消').click();
  await button(manager(), '制作扩展…').click(); await expect(authoring()).toBeVisible();
  for (const [name, value] of [['扩展名称', metadata.name], ['作者', metadata.author], ['许可', metadata.license], ['简介', metadata.description ?? '']]) await authoring().getByLabel(name, { exact: true }).fill(value);
  await authoring().locator('details.extension-author-advanced > summary').click();
  await authoring().getByLabel('扩展编号', { exact: true }).fill(metadata.id); await authoring().getByLabel('版本号', { exact: true }).fill(metadata.version);
  await authoring().getByRole('group', { name: '要分享的页面', exact: true }).getByRole('checkbox', { name: new RegExp('^' + pageName('main')) }).check();
  await button(authoring(), '检查内容').click(); await expect(exportReview()).toBeVisible();
}

async function openProject(file: string) {
  const before = (await nativeState()).opens.length; await choose(file); await main!.bringToFront(); await button(main!, '打开工程').click();
  currentFile = containedStoragePath(scratch, file);
  await expect(main!.locator('.project-title strong')).toHaveText((await read()).name, { timeout: 30_000 });
  await expect.poll(async () => (await nativeState()).opens.length).toBe(before + 1);
  const call = (await nativeState()).opens.at(-1)!; assert.equal(call.owner, mainId); assert.deepEqual(call.files, [file]); assert.equal(call.title, '打开作品');
  await expect.poll(async () => (await context()).project.name).toBe((await read()).name);
  const session = await main!.evaluate(() => window.studio!.getInitial()); assert.equal(session.path, file); assert.equal(session.project.id, (await read()).id);
  await cleanContext(); await expect(manager().locator('.extension-project-name')).toHaveText((await read()).name);
}

async function requestNativeClose(id: number) {
  await app!.evaluate(({ BrowserWindow }, windowId) => {
    const window = BrowserWindow.fromId(windowId); if (!window) throw new Error('待关闭的本轮窗口不存在。'); window.close();
  }, id);
}

function addEditableText(project: Project, text = initialText) {
  project.width = 1280; project.height = 720;
  project.ui.pages = { ...project.ui.pages, main: { layout: 'custom' } };
  project.ui.components.push(
    { id: ownTextId, name: ownTextName, kind: 'text', page: 'main', text, x: .1, y: .18, width: .8, height: .16, style: { fontSize: 30, textColor: '#ffffff' } },
    { id: 'window_recipient_start', name: '独立窗口验收 · 开始按钮', kind: 'button', page: 'main', action: 'start', text: '开始游戏', x: .35, y: .55, width: .3, height: .1 },
  ); return project;
}

async function untouched() {
  assert.deepEqual(await storageTreeHashes(path.dirname(fixture.authorFile)), authorHashes, '来源作者工程和素材不能被本轮编辑改写。');
  assert.deepEqual(await storageTreeHashes(fixture.folder), packageHashes, '来源发行包必须保持原样。');
  assert.equal(await storageDigest(fixture.recipientImage), recipientImageHash, '作品自己的图片必须保持原样。');
  for (const item of untouchedProjectBytes) assert.deepEqual(await fs.readFile(item.file), item.bytes, '只打开的另一作品文件必须保持原样。');
  if (cachedDirectory) assert.deepEqual(await storageTreeHashes(cachedDirectory), cachedHashes, '共享扩展原件不能随作品草稿变化。');
}

async function closeFixture() {
  if (!app) return;
  const owned = app, child = ownedProcess;
  assert.ok(child);
  const record = processes.find(item => item.pid === child.pid)!;
  const exited = () => child.exitCode !== null || child.signalCode !== null;
  try {
    if (!exited()) {
      await owned.evaluate(() => (globalThis as typeof globalThis & { __extensionWindowProbe?: NativeProbe }).__extensionWindowProbe?.restore()).catch(() => undefined);
      await owned.close(); await expect.poll(exited, { timeout: 15_000 }).toBe(true);
    }
  } catch (error) {
    if (!exited()) { record.forced = true; child.kill(); await expect.poll(exited, { timeout: 15_000 }).toBe(true); }
    throw error;
  } finally { record.exited = exited(); record.exitCode = child.exitCode; record.signalCode = child.signalCode; app = undefined; }
}

try {
  for (const directory of [path.join(contentRoot, 'extensions'), path.join(contentRoot, 'templates'), temporary, exportParent]) await fs.mkdir(directory, { recursive: true });
  process.env.VNS_CONTENT_ROOT = contentRoot; delete process.env.VNS_TEST_ROOT; process.env.TEMP = temporary; process.env.TMP = temporary;
  buildFingerprints = await builtFiles(); sourceFingerprints = await productFiles(); harnessFingerprints = await fingerprints(harnessSources);
  const newestSource = sourceFingerprints.reduce((first, second) => first.modifiedMs > second.modifiedMs ? first : second);
  const oldestBuild = Math.min(...buildFingerprints.map(file => file.modifiedMs));
  assert.ok(newestSource.modifiedMs <= oldestBuild, '产品源码晚于构建，请全部实现并统一构建后再验收：' + newestSource.file);
  evidence.build = buildFingerprints; evidence.productSources = sourceFingerprints; evidence.harness = harnessFingerprints;
  evidence.freshness = { sourceCount: sourceFingerprints.length, newestSource, oldestBuild };
  evidence.scope = { temporary: scratch, reports: output, editor: '隔离源码开发版', fixtures: '本轮合成工程、PNG、独立 profile、空内容根', operations: '界面真实点击；桥接只准备或读取、原生选择器 stub、真实 BrowserWindow 几何与关闭', realProjects: '未读取或修改', historyArtifacts: '未遍历' };
  fixture = await createStorageFixture(scratch);
  recipient = (await saveProject(fixture.recipientFile, addEditableText(fixture.recipient), path.dirname(fixture.recipientFile))).project;
  const sameId = addEditableText(createProject('独立窗口验收 · 同编号的另一个文件'), '另一个文件里的同编号文字。'); sameId.id = recipient.id;
  sameIdFile = path.join(scratch, 'same-id-project', 'project.vns.json'); await saveProject(sameIdFile, sameId);
  const otherId = addEditableText(createProject('独立窗口验收 · 不同编号的作品'), '另一个作品自己的文字。'); otherId.id = 'qa_extension_window_other';
  otherIdFile = path.join(scratch, 'other-project', 'project.vns.json'); await saveProject(otherIdFile, otherId);
  untouchedProjectBytes = await Promise.all([sameIdFile, otherIdFile].map(async file => ({ file, bytes: await fs.readFile(file) })));
  authorHashes = await storageTreeHashes(path.dirname(fixture.authorFile)); packageHashes = await storageTreeHashes(fixture.folder); recipientImageHash = await storageDigest(fixture.recipientImage);
  currentFile = fixture.recipientFile;
  app = await launchDesktopFixture({ root, profile, projectFile: currentFile, devUrl: '', confirmClose: true });
  ownedProcess = app.process();
  processes.push({ pid: ownedProcess.pid, exited: false });
  ownedProcess.stdout?.on('data', bytes => electronLog.push(String(bytes))); ownedProcess.stderr?.on('data', bytes => electronLog.push(String(bytes)));
  app.on('window', observe); main = await app.firstWindow(); observe(main);
  await app.evaluate(({ app, BrowserWindow }, directory) => {
    Object.defineProperty(globalThis, '__name', { value: new Function('value', 'return value'), configurable: true });
    app.setPath('temp', directory);
    const window = BrowserWindow.getAllWindows().find(window => !window.webContents.getURL().endsWith('#extensions'))!;
    if (window.isMaximized()) window.unmaximize(); window.setContentSize(1600, 1000); window.webContents.setBackgroundThrottling(false);
  }, temporary);
  await expect(main.locator('.project-title strong')).toHaveText(recipient.name, { timeout: 45_000 }); await recordRenderer(main);
  mainId = (await windows()).find(window => !window.url.endsWith('#extensions'))!.id; await installNativeProbe();

  await check('主扩展按钮打开独立非模态窗口，可调整位置大小且重复点击复用', async () => {
    await openExtensions(); const before = (await windows()).find(window => window.id === extensionId)!;
    assert.equal(before.modal, false); assert.equal(before.parent, null); assert.equal(before.movable, true); assert.equal(before.resizable, true); assert.equal(before.visible, true);
    await expect(manager()).toHaveAttribute('aria-modal', 'false'); assert.equal(await manager().evaluate(element => element.matches(':modal')), false);
    await expect(main!.getByRole('dialog', { name: '扩展', exact: true })).toHaveCount(0); await expect(main!.locator('.app-shell')).not.toHaveAttribute('inert', '');
    assert.equal((await context()).project.id, recipient.id); await cleanContext();
    const sameWindow = extension, sameWindowId = extensionId; await openExtensions(); assert.equal(extension, sameWindow); assert.equal(extensionId, sameWindowId);
    assert.equal((await windows()).length, 2);
    const geometry = await app!.evaluate(({ BrowserWindow }, id) => {
      const window = BrowserWindow.fromId(id)!, before = window.getBounds();
      const [minimumWidth, minimumHeight] = window.getMinimumSize();
      window.setBounds({ x: before.x + 24, y: before.y + 18, width: Math.max(minimumWidth, before.width - 100), height: Math.max(minimumHeight, before.height - 80) });
      return { before, after: window.getBounds() };
    }, extensionId);
    assert.ok(geometry.after.x !== geometry.before.x || geometry.after.y !== geometry.before.y);
    assert.ok(geometry.after.width !== geometry.before.width || geometry.after.height !== geometry.before.height);
    evidence.independentWindow = { before, after: (await windows()).find(window => window.id === extensionId), geometry, method: '真实 BrowserWindow 原生移动和缩放；不声称验证了系统标题栏鼠标拖动' };
    await shot('01-独立非模态复用');
  });

  await check('主窗真实编辑使安装预览过期，子窗保存刷新后重新核对再添加', async () => {
    const originalBytes = await fs.readFile(currentFile), originalContext = await context();
    await choose(path.join(fixture.folder, 'extension.vns.json')); await button(manager(), '选择本地扩展…').click();
    await manager().locator(`[data-extension-id="${storageMetadata.id}"]`).click();
    const imported = (await nativeState()).opens.at(-1)!; assert.equal(imported.title, '选择扩展清单'); assert.equal(imported.owner, extensionId); assert.ok(imported.ownerUrl.endsWith('#extensions'));
    cachedDirectory = path.join(profile, 'extensions', storageHash(storageMetadata.id + '@' + storageMetadata.version)); cachedHashes = await storageTreeHashes(cachedDirectory);
    await button(details(), '添加到项目').click(); await expect(impact()).toBeVisible(); await expect(button(impact(), '确认添加')).toBeEnabled();
    const beforeEdit = await context(); await editOwnText(savedText); const changed = await context();
    assert.equal(changed.sessionKey, beforeEdit.sessionKey); assert.ok(changed.revision > beforeEdit.revision);
    await expect(impact().getByRole('alert')).toContainText('工程已变化，请取消并重新核对。'); await expect(button(impact(), '确认添加')).toBeDisabled();
    assert.deepEqual(await fs.readFile(currentFile), originalBytes); assert.equal(installed(changed.project), undefined); await shot('02-主窗草稿使旧预览失效');
    await button(manager(), '保存作品并刷新').click(); await cleanContext(); await expect(main!.locator('.ui-save-status')).toHaveText('已保存');
    await expect.poll(async () => ownText(await read())).toBe(savedText); const refreshed = await context(); assert.ok(refreshed.revision > changed.revision);
    await expect(button(impact(), '确认添加')).toBeDisabled(); await expect(impact().getByRole('alert')).toContainText('工程已变化，请取消并重新核对。');
    await button(impact(), '取消').click(); await button(details(), '添加到项目').click(); await expect(button(impact(), '确认添加')).toBeEnabled();
    await button(impact(), '确认添加').click(); await expect(impact()).toBeHidden({ timeout: 30_000 }); await cleanContext();
    assert.ok(installed((await context()).project)); assert.ok(installed(await read())); assert.equal(ownText((await context()).project), savedText);
    await expect(button(manager(), '本项目使用')).toHaveAttribute('aria-pressed', 'true'); await expect(details()).toContainText(storageMetadata.name);
    evidence.install = { before: originalContext, edited: changed, saved: refreshed, installed: await context(), nativeImport: imported };
    await untouched(); await shot('03-保存刷新后实际添加');
  });

  await check('实际采用在主界面显示，添加和采用保留主编辑器撤销重做', async () => {
    const offered = fixture.source.manifest.provides.find(item => item.kind === 'page' && item.slot === 'say'); assert.ok(offered);
    const row = manager().locator(`[data-extension-resource="${offered.id}"]`); await button(row, '用作' + pageName('say')).click();
    await expect(impact()).toBeVisible(); await button(impact(), '确认采用').click(); await expect(impact()).toBeHidden({ timeout: 30_000 }); await cleanContext();
    const adoptedProject = (await context()).project; assert.equal(adopted(adoptedProject), true); assert.equal(adopted(await read()), true);
    await expect(row).toContainText('正在使用');
    const packageText = effectiveUiComponents(adoptedProject.ui).find(component => component.name === storageNames.text && component.page === 'say'); assert.ok(packageText);
    await main!.bringToFront(); await main!.locator('[data-workspace-tab="ui"]').click();
    await main!.getByLabel('界面编辑模式', { exact: true }).getByRole('button', { name: '设计', exact: true }).click(); await main!.getByLabel('设计页面', { exact: true }).selectOption('say');
    await main!.locator(`[data-hierarchy-id="${packageText.id}"] .ui-hierarchy-caption`).click(); await expect(main!.getByRole('textbox', { name: '文字', exact: true })).toHaveValue(packageText.text);
    await shot('04-主编辑器显示实际采用'); await main!.locator('[data-workspace-tab="script"]').click();
    await expect(button(main!, '撤销')).toBeEnabled(); await button(main!, '撤销').click();
    await expect.poll(async () => adopted((await context()).project)).toBe(false); assert.ok(installed((await context()).project));
    await button(main!, '撤销').click(); await expect.poll(async () => !!installed((await context()).project)).toBe(false);
    assert.equal(ownText((await context()).project), savedText); await expect(button(main!, '重做')).toBeEnabled();
    await button(main!, '重做').click(); await expect.poll(async () => !!installed((await context()).project)).toBe(true); assert.equal(adopted((await context()).project), false);
    await button(main!, '重做').click(); await expect.poll(async () => adopted((await context()).project)).toBe(true); await cleanContext();
    assert.deepEqual(storageNarrative((await context()).project), storageNarrative(recipient)); assert.equal(ownText((await context()).project), savedText);
    evidence.history = { adopted: adoptedProject, restored: (await context()).project, operations: ['撤销采用', '撤销添加', '重做添加', '重做采用'] }; await untouched(); await shot('05-添加采用撤销重做');
  });

  await check('制作预览在主窗修改及保存后持续过期，返回修改重新检查才可导出', async () => {
    const metadata: ExtensionMetadata = { id: 'verification.extension-window.review', name: '独立窗口验收 · 过期导出预览', version: '1.0.0', author: '隔离验收作者', license: '本机合成内容，仅用于验收' };
    await prepareAuthor(metadata); await expect(button(exportReview(), '选择文件夹并保存')).toBeEnabled(); const before = await context();
    await editOwnText(exportedText); await expect(exportReview().getByText('作品已变化，请返回修改并重新检查内容。', { exact: true })).toBeVisible();
    await expect(button(exportReview(), '选择文件夹并保存')).toBeDisabled(); const changed = await context(); assert.ok(changed.revision > before.revision); await shot('06-制作预览过期');
    await button(main!, '保存界面').click(); await cleanContext(); await expect(main!.locator('.ui-save-status')).toHaveText('已保存'); assert.equal(ownText(await read()), exportedText);
    await expect(button(exportReview(), '选择文件夹并保存')).toBeDisabled(); await expect(exportReview().getByText('作品已变化，请返回修改并重新检查内容。', { exact: true })).toBeVisible();
    await button(exportReview(), '返回修改').click(); await button(authoring(), '检查内容').click(); await expect(button(exportReview(), '选择文件夹并保存')).toBeEnabled();
    await expect(exportReview().getByRole('alert')).toHaveCount(0); evidence.staleAuthoring = { before, changed, afterSave: await context(), newPreview: await exportReview().innerText() };
    await shot('07-返回修改后重新检查'); await button(authoring(), '返回扩展').click(); await expect(authoring()).toBeHidden(); await untouched();
  });

  await check('切换不同文件及同作品编号时重置上下文、旧影响预览和制作表单', async () => {
    const existingWindow = extensionId, originalContext = await context(), originalBytes = await fs.readFile(fixture.recipientFile);
    const offered = fixture.source.manifest.provides.find(item => item.kind === 'page' && item.slot === 'say'); assert.ok(offered);
    await button(manager().locator(`[data-extension-resource="${offered.id}"]`), '恢复原' + pageName('say')).click(); await expect(impact()).toBeVisible();
    await openProject(sameIdFile); const same = await context(); assert.equal(same.project.id, originalContext.project.id); assert.notEqual(same.sessionKey, originalContext.sessionKey);
    await expect(impact()).toHaveCount(0); await expect(authoring()).toHaveCount(0); await expect(details()).toBeHidden(); assert.equal(installed(same.project), undefined);
    await prepareAuthor({ id: 'verification.extension-window.discarded', name: '切换作品必须清掉的制作表单', version: '1.0.0', author: '应清空的作者', license: '应清空的许可' });
    await openProject(otherIdFile); const other = await context(); assert.notEqual(other.project.id, same.project.id); assert.notEqual(other.sessionKey, same.sessionKey);
    await expect(authoring()).toHaveCount(0); await expect(impact()).toHaveCount(0); await expect(details()).toBeHidden();
    await button(manager(), '制作扩展…').click(); await expect(authoring()).toBeVisible();
    for (const label of ['扩展名称', '作者', '许可', '简介']) await expect(authoring().getByLabel(label, { exact: true })).toHaveValue('');
    await expect(authoring().locator('input[type="checkbox"]:checked')).toHaveCount(0); await expect(exportReview()).toHaveCount(0);
    await button(authoring(), '返回扩展').click(); await openProject(fixture.recipientFile); const returned = await context(); assert.notEqual(returned.sessionKey, other.sessionKey);
    assert.equal(extensionId, existingWindow); assert.equal((await windows()).filter(window => window.url.endsWith('#extensions')).length, 1);
    assert.deepEqual(await fs.readFile(fixture.recipientFile), originalBytes); await untouched();
    await manager().locator(`[data-extension-id="${storageMetadata.id}"]`).click(); await button(details(), '管理已用版本').click();
    evidence.projectSwitch = { originalContext, sameIdFile, same, otherIdFile, other, returned, reusedWindowId: existingWindow }; await shot('08-换文件清预览表单');
  });

  await check('关闭子窗再开恢复正常尺寸，主窗未保存草稿和真实文字仍保留', async () => {
    const beforeFile = await fs.readFile(currentFile); await editOwnText(reopenDraftText); const before = (await windows()).find(window => window.id === extensionId)!;
    const closedWindowId = extensionId, oldPage = extension!; await button(manager(), '关闭扩展').click(); await expect.poll(() => oldPage.isClosed()).toBe(true);
    assert.equal((await windows()).filter(window => window.url.endsWith('#extensions')).length, 0);
    await expect(main!.getByRole('textbox', { name: '文字', exact: true })).toHaveValue(reopenDraftText); await expect(main!.locator('.ui-save-status')).toHaveText('未保存');
    await openExtensions(); assert.notEqual(extensionId, closedWindowId); const after = (await windows()).find(window => window.id === extensionId)!;
    assert.equal(after.modal, false); assert.equal(after.parent, null); assert.equal(after.minimized, false); assert.equal(after.maximized, false);
    assert.ok(Math.abs(after.bounds.width - before.bounds.width) <= 2); assert.ok(Math.abs(after.bounds.height - before.bounds.height) <= 2);
    assert.ok(after.bounds.width >= after.minimumSize[0] && after.bounds.height >= after.minimumSize[1]);
    assert.ok(after.bounds.width <= after.workArea.width && after.bounds.height <= after.workArea.height);
    assert.equal(ownText((await context()).project), reopenDraftText); assert.equal((await context()).canSave, true); assert.match((await context()).blockedReason, /未保存/);
    assert.deepEqual(await fs.readFile(currentFile), beforeFile); await shot('09-重开子窗保留主草稿');
    await button(main!, '撤销').click(); await expect(main!.getByRole('textbox', { name: '文字', exact: true })).toHaveValue(exportedText); await cleanContext();
    evidence.reopened = { before, after, draft: reopenDraftText, savedFileSha256: storageHash(beforeFile) }; await untouched();
  });

  await check('原生导出选择属于扩展窗，制作及忙碌时主子窗关闭受保护，实际导出成功', async () => {
    const metadata: ExtensionMetadata = { id: 'verification.extension-window.busy', name: '独立窗口验收 · 最新实际导出', version: '1.0.0', author: '隔离验收作者', license: '本机合成内容，仅用于验收' };
    await prepareAuthor(metadata); await expect(button(exportReview(), '选择文件夹并保存')).toBeEnabled();
    const beforeClose = await nativeState(); await requestNativeClose(mainId);
    await expect.poll(async () => (await nativeState()).messages.length).toBe(beforeClose.messages.length + 1);
    const blockedMain = (await nativeState()).messages.at(-1)!; assert.match(blockedMain.message, /先完成或取消扩展窗口中的操作/); assert.equal(blockedMain.owner, mainId);
    assert.equal(main!.isClosed(), false); assert.equal(extension!.isClosed(), false); await expect(authoring()).toBeVisible();
    await choose(exportParent, true); await button(exportReview(), '选择文件夹并保存').click();
    await expect.poll(async () => (await nativeState()).held).toBe(true); const choosing = (await nativeState()).opens.at(-1)!;
    assert.equal(choosing.title, '选择扩展保存位置'); assert.equal(choosing.owner, extensionId); assert.ok(choosing.ownerUrl.endsWith('#extensions')); assert.deepEqual(choosing.files, [exportParent]);
    await expect(main!.locator('.app-shell')).toHaveAttribute('aria-busy', 'true'); await expect(main!.locator('.app-shell')).toHaveAttribute('inert', '');
    await requestNativeClose(extensionId); assert.equal(extension!.isClosed(), false); assert.equal((await windows()).filter(window => window.url.endsWith('#extensions')).length, 1);
    await expect(extension!.locator('.extension-feedback .extension-error')).toHaveText('请先完成或取消扩展窗口中的操作，再关闭。'); await expect(authoring()).toBeVisible();
    await shot('10-导出忙碌关闭保护'); await releaseChooser();
    await expect(authoring().getByRole('heading', { name: '扩展已保存', exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(main!.locator('.app-shell')).toHaveAttribute('aria-busy', 'false'); await cleanContext();
    const folder = path.join(exportParent, `${metadata.id}-${metadata.version}`), source = await readExtensionFolder(folder);
    assert.equal(source.manifest.id, metadata.id); assert.equal(source.manifest.version, metadata.version); assert.equal(source.manifest.author, metadata.author);
    assert.equal(ownText(source.project), exportedText); assert.deepEqual(source.manifest.provides.map(resource => resource.kind), ['page']);
    for (const file of source.manifest.files) assert.equal(await storageDigest(containedStoragePath(folder, path.join(folder, file.path))), file.sha256);
    evidence.busyClose = { blockedMain, choosing, exported: { manifest: source.manifest, project: source.project, hashes: await storageTreeHashes(folder) } };
    await shot('11-实际导出最新内容'); await button(authoring(), '完成').click(); await expect(authoring()).toBeHidden();
    await expect(button(manager(), '关闭扩展')).toBeEnabled(); await untouched();
  });

  await check('主窗口通过正常关闭链退出，无孤立扩展窗进程，构建源码与来源哈希保持', async () => {
    await cleanContext(); await expect(main!.locator('.project-title .dirty-dot')).toHaveCount(0); assert.equal(ownText(await read()), exportedText);
    await untouched(); evidence.native = await nativeState(); assert.deepEqual((evidence.native as Awaited<ReturnType<typeof nativeState>>).saves, []);
    const child = ownedProcess!, record = processes.find(item => item.pid === child.pid)!;
    evidence.beforeMainClose = await windows(); assert.equal((evidence.beforeMainClose as NativeWindow[]).length, 2);
    await requestNativeClose(mainId);
    await expect.poll(() => main!.isClosed(), { timeout: 30_000 }).toBe(true); await expect.poll(() => extension!.isClosed(), { timeout: 30_000 }).toBe(true);
    await expect.poll(() => child.exitCode !== null || child.signalCode !== null, { timeout: 30_000 }).toBe(true); record.normalMainClose = true;
    await closeFixture(); assert.ok(processes.every(record => record.exited && record.normalMainClose && !record.forced), '自有 Electron 应由主窗口正常关闭链退出。');
    assert.deepEqual(rendererErrors, []); assert.equal(renderers.size, 1); assert.deepEqual(await builtFiles(), buildFingerprints);
    assert.deepEqual(await productFiles(), sourceFingerprints); assert.deepEqual(await fingerprints(harnessSources), harnessFingerprints);
    evidence.normalMainClose = { mainClosed: main!.isClosed(), extensionClosed: extension!.isClosed(), processes, productSourceCount: sourceFingerprints.length }; await untouched();
  });
} catch (error) {
  failure = error instanceof Error ? error.stack ?? error.message : String(error); console.error('失败：' + phase + '\n' + failure);
  if (app && ownedProcess?.exitCode === null && ownedProcess.signalCode === null) {
    evidence.nativeAtFailure = await nativeState().catch(() => undefined); await shot('failure').catch(() => undefined);
  }
} finally {
  try { await closeFixture(); } catch (error) { failure ||= String(error); }
  for (const [name, value] of Object.entries(previousEnvironment)) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
  const cleanup: { removed: string[]; absent: string[]; errors: string[] } = { removed: [], absent: [], errors: [] };
  let scratchVerified = false;
  try {
    assert.ok(processes.every(record => record.exited), '自有 Electron 尚未退出，保留其隔离 scratch。');
    assert.equal((await fs.realpath(parent)).toLowerCase(), parent.toLowerCase()); assert.equal((await fs.realpath(output)).toLowerCase(), output.toLowerCase());
    assert.equal(path.dirname(output).toLowerCase(), parent.toLowerCase()); assert.match(path.relative(parent, output), /^run-[^\\/]+$/);
    const target = containedStoragePath(output, scratch); assert.equal(target.toLowerCase(), path.join(output, 'scratch').toLowerCase());
    const info = await fs.lstat(target); assert.ok(info.isDirectory() && !info.isSymbolicLink()); assert.equal((await fs.realpath(target)).toLowerCase(), target.toLowerCase());
    scratchVerified = true;
    const verify = async (directory: string) => {
      for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
        const file = containedStoragePath(target, path.join(directory, entry.name)); assert.ok(!entry.isSymbolicLink(), '本轮 scratch 出现链接，保留目录等待检查：' + file);
        if (entry.isDirectory()) { assert.equal((await fs.realpath(file)).toLowerCase(), file.toLowerCase()); await verify(file); }
        else assert.ok(entry.isFile(), '本轮 scratch 出现非常规文件，保留目录：' + file);
      }
    };
    await verify(target); await fs.rm(target, { recursive: true, force: false, maxRetries: 0 }); await assert.rejects(fs.lstat(target), { code: 'ENOENT' }); cleanup.removed.push(target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT' && !scratchVerified) cleanup.absent.push(scratch); else cleanup.errors.push(String(error));
  }
  if (cleanup.errors.length) failure ||= cleanup.errors.join('\n');
  await fs.writeFile(path.join(output, 'electron.log'), electronLog.join(''));
  await fs.writeFile(path.join(output, 'cleanup.json'), JSON.stringify(cleanup, null, 2));
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify({ ok: !failure, phase, failure, checks, screenshots, rendererErrors, renderers: [...renderers], processes, evidence, cleanup }, null, 2));
  console.log(output); if (failure) process.exitCode = 1;
}
