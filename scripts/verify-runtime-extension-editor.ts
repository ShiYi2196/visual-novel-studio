import assert from 'node:assert/strict';
import { openExtensionDisclosure } from './lib/extension-disclosure';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { expect, type ElectronApplication, type Page } from '@playwright/test';
import type { MessageBoxOptions, OpenDialogOptions } from 'electron';
import { createProject } from '../src/core/model';
import { runtimeExtensionManifestFile, runtimeExtensionManifestSchema } from '../src/core/runtime-extension-schema';
import { runtimeExtensionCacheKey } from '../src/desktop/runtime-extension-library';
import { saveProject } from '../src/desktop/project-store';
import { installedExecutable, launchDesktopFixture } from './lib/desktop-fixture';

if (installedExecutable) throw new Error('高级代码扩展桌面验收只运行统一构建后的源码开发版。');
const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const parent = path.join(root, 'artifacts/local-generalization-2026-11-26/native-editor');
await fs.mkdir(parent, { recursive: true });
assert.equal((await fs.realpath(parent)).toLowerCase(), parent.toLowerCase());
const output = await fs.mkdtemp(path.join(parent, 'run-'));
const scratch = path.join(output, 'scratch'), profile = path.join(scratch, 'profile'), projectFile = path.join(scratch, 'project/project.vns.json');
await fs.mkdir(scratch);
const scratchIdentity = await fs.lstat(scratch);
let app: ElectronApplication | undefined, main: Page | undefined, extension: Page | undefined;
let child: ReturnType<ElectronApplication['process']> | undefined;
let mainWindowId: number | undefined;
const checks: string[] = [], screenshots: string[] = [], errors: string[] = [];
const electronLog: string[] = [];
const report: Record<string, unknown> = { checks, screenshots, errors };
const previousEnvironment = { VNS_CONTENT_ROOT: process.env.VNS_CONTENT_ROOT, TEMP: process.env.TEMP, TMP: process.env.TMP };
type NativeProbe = { choices: string[][]; response: number; opens: { title: string; owner: string; files: string[] }[]; messages: { title: string; message: string; detail: string; owner: string; response: number }[] };
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

async function source(version: string) {
  const directory = path.join(scratch, 'source-' + version), bytes = Buffer.from('label vnsx_verification_nativeui_calculate(value=3):\n    return {"result": value * 2}\n');
  await fs.mkdir(directory);
  await fs.writeFile(path.join(directory, 'main.rpy'), bytes);
  const manifest = runtimeExtensionManifestSchema.parse({ format: 'vns-runtime-extension', formatVersion: 1, id: 'verification.nativeui', name: '代码入口桌面验收', version,
    author: '隔离验收作者', license: '本机隔离验收', description: '验证本地导入、信任与更新，不执行第三方代码。', platform: 'windows-renpy-8.5',
    entries: [{ id: 'calculate', name: '数值翻倍', label: 'vnsx_verification_nativeui_calculate', inputs: [{ id: 'value', name: '原值', type: 'number', defaultValue: 3 }], outputs: [{ id: 'result', name: '结果', type: 'number', defaultValue: 0 }] }],
    files: [{ path: 'main.rpy', sha256: digest(bytes) }] });
  const file = path.join(directory, runtimeExtensionManifestFile);
  await fs.writeFile(file, JSON.stringify(manifest, null, 2));
  return { file, manifest };
}

async function choose(...files: string[]) {
  for (const file of files) assert.ok(path.resolve(file).toLowerCase().startsWith((scratch + path.sep).toLowerCase()));
  await app!.evaluate((_electron, selected) => { (globalThis as typeof globalThis & { __nativeUi: NativeProbe }).__nativeUi.choices = selected.map(file => [file]); }, files);
}

async function response(value: number) {
  await app!.evaluate((_electron, selected) => { (globalThis as typeof globalThis & { __nativeUi: NativeProbe }).__nativeUi.response = selected; }, value);
}

async function current() {
  const context = await extension!.evaluate(() => window.studio!.getExtensionWindowContext!());
  assert.ok(context); return context;
}

async function save() {
  await button(extension!, '保存作品并刷新').click();
  await expect.poll(async () => (await current()).blockedReason).toBe('');
}

async function shot(name: string) {
  await expect(extension!.locator('.runtime-extension-content')).toHaveAttribute('aria-busy', 'false');
  await extension!.screenshot({ path: path.join(output, name + '.png') }); screenshots.push(name + '.png');
}

async function acknowledgeTrust() {
  await extension!.getByRole('checkbox', { name: '我信任此版本及其随附代码，允许在此电脑上用于 Windows 试玩和导出。' }).check();
}

async function check(name: string, work: () => Promise<void>) {
  await work(); checks.push(name);
  await fs.writeFile(path.join(output, 'progress.json'), JSON.stringify(report, null, 2));
}

try {
  const temporary = path.join(scratch, 'temp'), content = path.join(scratch, 'content');
  for (const directory of [temporary, path.join(content, 'extensions'), path.join(content, 'templates')]) await fs.mkdir(directory, { recursive: true });
  process.env.VNS_CONTENT_ROOT = content; process.env.TEMP = temporary; process.env.TMP = temporary;
  await fs.mkdir(path.dirname(projectFile));
  await saveProject(projectFile, createProject('高级代码扩展隔离验收'));
  const first = await source('1.0.0'), second = await source('1.0.1');
  const html = await fs.readFile(path.join(root, 'dist/index.html'), 'utf8');
  report.build = { html: digest(Buffer.from(html)), main: digest(await fs.readFile(path.join(root, 'dist-desktop/main.cjs'))), preload: digest(await fs.readFile(path.join(root, 'dist-desktop/preload.cjs'))) };
  app = await launchDesktopFixture({ root, profile, projectFile, confirmClose: true }); child = app.process();
  child.stdout?.on('data', bytes => electronLog.push(String(bytes))); child.stderr?.on('data', bytes => electronLog.push(String(bytes)));
  main = await app.firstWindow(); main.setDefaultTimeout(20_000);
  await app.evaluate(() => { Object.defineProperty(globalThis, '__name', { value: new Function('value', 'return value'), configurable: true }); });
  await main.evaluate('globalThis.__name = value => value');
  await app.evaluate(({ app }, directory) => app.setPath('temp', directory), temporary);
  main.on('pageerror', error => errors.push(error.message));
  await expect(main.locator('.project-title strong')).toHaveText('高级代码扩展隔离验收', { timeout: 45_000 });
  mainWindowId = await app.evaluate(({ BrowserWindow }, expectedUrl) => {
    const windows = BrowserWindow.getAllWindows().filter(window => window.webContents.getURL() === expectedUrl);
    if (windows.length !== 1) throw new Error('无法唯一识别验收主窗口。');
    return windows[0].id;
  }, main.url());
  report.mainWindowId = mainWindowId;
  await app.evaluate(({ dialog, BrowserWindow }) => {
    const state: NativeProbe = { choices: [], response: 1, opens: [], messages: [] };
    (globalThis as typeof globalThis & { __nativeUi: NativeProbe }).__nativeUi = state;
    dialog.showOpenDialog = (async (...args: unknown[]) => {
      const owner = args[0] instanceof BrowserWindow ? args[0] : undefined, options = args.at(-1) as OpenDialogOptions;
      const files = state.choices.shift() ?? [];
      state.opens.push({ title: options.title ?? '', owner: owner?.webContents.getURL() ?? '', files });
      return { canceled: !files.length, filePaths: files };
    }) as typeof dialog.showOpenDialog;
    dialog.showMessageBox = (async (...args: unknown[]) => {
      const owner = args[0] instanceof BrowserWindow ? args[0] : undefined, options = args.at(-1) as MessageBoxOptions;
      const message = { title: options.title ?? '', message: options.message, detail: options.detail ?? '', owner: owner?.webContents.getURL() ?? '', response: state.response };
      state.messages.push(message); console.log('[native-editor-dialog] ' + JSON.stringify(message));
      return { response: state.response, checkboxChecked: true };
    }) as typeof dialog.showMessageBox;
  });
  await button(main, '扩展').click();
  await expect.poll(() => app!.windows().find(page => page.url().endsWith('#extensions'))?.url()).toContain('#extensions');
  extension = app.windows().find(page => page.url().endsWith('#extensions'))!; extension.setDefaultTimeout(20_000);
  await extension.evaluate('globalThis.__name = value => value');
  extension.on('pageerror', error => errors.push(error.message));
  await openExtensionDisclosure(extension.getByRole('dialog', { name: '扩展', exact: true }), '更多操作'); await button(extension, '高级代码').click();
  await check('导入只读展示，不执行、不自动信任', async () => {
    await choose(first.file); await button(extension!, '选择代码扩展…').click();
    await expect(extension!.locator('[data-extension-native-state]')).toHaveAttribute('data-extension-native-state', 'untrusted');
    await expect(extension!.getByRole('region', { name: '高级代码扩展', exact: true })).toContainText('Windows 游戏运行时');
    assert.equal((await current()).project.runtimeExtensions?.length ?? 0, 0);
    await shot('01-import-untrusted');
  });
  await check('取消添加保留作品，确认创建固定入口并保存', async () => {
    await button(extension!, '添加到作品…').click();
    await extension!.getByRole('region', { name: '高级代码扩展变更预览' }).getByRole('button', { name: '取消', exact: true }).click();
    assert.equal((await current()).project.runtimeExtensions?.length ?? 0, 0);
    await button(extension!, '添加到作品…').click(); await button(extension!, '确认添加或更新').click();
    await expect.poll(async () => (await current()).project.runtimeExtensions?.length).toBe(1);
    const project = (await current()).project;
    assert.equal(project.blueprints.filter(graph => graph.native?.packageId === first.manifest.id).length, 1);
    report.entryGraph = project.blueprints.find(graph => graph.native?.packageId === first.manifest.id)!.id;
    await save(); await shot('02-installed');
  });
  await check('取消信任保留状态，明确确认后信任', async () => {
    await button(extension!, '检查并信任…').click();
    await expect(button(extension!, '确认信任此内容')).toBeDisabled();
    await acknowledgeTrust();
    await response(1); await button(extension!, '确认信任此内容').click();
    await expect(extension!.locator('[data-extension-native-state]')).toHaveAttribute('data-extension-native-state', 'untrusted');
    await button(extension!, '检查并信任…').click();
    await acknowledgeTrust();
    await response(0); await button(extension!, '确认信任此内容').click();
    await expect(extension!.locator('[data-extension-native-state]')).toHaveAttribute('data-extension-native-state', 'trusted');
    await shot('03-trusted');
  });
  await check('高级代码入口显示固定接口，主窗撤销重做保持调用身份', async () => {
    await main!.bringToFront(); await main!.locator('[data-workspace-tab="blueprint"]').click();
    await main!.getByRole('combobox', { name: '蓝图资源', exact: true }).selectOption('graph:' + report.entryGraph);
    const details = main!.getByRole('region', { name: '高级代码入口', exact: true });
    await expect(details).toContainText('数值翻倍'); await expect(details).toContainText('原值'); await expect(details).toContainText('结果');
    await expect(button(main!, '添加节点')).toHaveCount(0);
    await expect(button(main!, '自动排列蓝图')).toBeDisabled();
    await main!.screenshot({ path: path.join(output, '04-native-entry.png') }); screenshots.push('04-native-entry.png');
    await button(main!, '撤销').click();
    await expect.poll(async () => (await current()).project.runtimeExtensions?.length ?? 0).toBe(0);
    await button(main!, '重做').click();
    await expect.poll(async () => (await current()).project.blueprints.find(graph => graph.native?.packageId === first.manifest.id)?.id).toBe(report.entryGraph);
    await expect.poll(async () => (await current()).blockedReason).toBe('');
    await extension!.bringToFront();
  });
  await check('损坏包显示原因、允许撤销原信任且不能重新授予', async () => {
    const code = path.join(profile, 'extensions/runtime', runtimeExtensionCacheKey(first.manifest), 'main.rpy');
    assert.ok(code.toLowerCase().startsWith((profile + path.sep).toLowerCase()));
    const original = await fs.readFile(code);
    await fs.writeFile(code, Buffer.from('label vnsx_verification_nativeui_calculate(value=3):\n    return {"result": value * 7}\n'));
    await button(extension!, '检查代码内容').click();
    await expect(extension!.locator('[data-extension-native-state]')).toHaveAttribute('data-extension-native-state', 'unavailable');
    await expect(extension!.getByRole('region', { name: '高级代码扩展', exact: true })).toContainText('高级代码文件已改变');
    await button(extension!, '撤销信任…').click();
    await extension!.getByRole('region', { name: '撤销代码信任', exact: true }).getByRole('button', { name: '取消', exact: true }).click();
    await expect(button(extension!, '撤销信任…')).toBeEnabled();
    await button(extension!, '撤销信任…').click(); await button(extension!, '确认撤销信任').click();
    await expect(extension!.locator('.runtime-extension-content')).toHaveAttribute('aria-busy', 'false');
    await expect(extension!.locator('[data-extension-native-state]')).toHaveAttribute('data-extension-native-state', 'unavailable');
    await expect(button(extension!, '检查并信任…')).toBeDisabled();
    await shot('05-damaged-revoked');
    await fs.writeFile(code, original); await button(extension!, '检查代码内容').click();
    await expect(extension!.locator('[data-extension-native-state]')).toHaveAttribute('data-extension-native-state', 'untrusted');
    await button(extension!, '检查并信任…').click(); await acknowledgeTrust(); await button(extension!, '确认信任此内容').click();
    await expect(extension!.locator('[data-extension-native-state]')).toHaveAttribute('data-extension-native-state', 'trusted');
  });
  await check('更新保留入口编号，新版本重新信任', async () => {
    await choose(second.file); await button(extension!, '选择代码扩展…').click();
    await expect(extension!.locator('[data-extension-native-state]')).toHaveAttribute('data-extension-native-state', 'untrusted');
    await button(extension!, '更新到此版本…').click(); await button(extension!, '确认添加或更新').click(); await save();
    const project = (await current()).project;
    assert.equal(project.runtimeExtensions![0].version, '1.0.1');
    assert.equal(project.blueprints.find(graph => graph.native?.packageId === first.manifest.id)!.id, report.entryGraph);
    await expect(button(extension!, '检查并信任…')).toBeEnabled(); await shot('06-updated-untrusted');
  });
  await check('主窗撤销重做使旧移除预览失效', async () => {
    await button(extension!, '从作品移除…').click();
    const review = extension!.getByRole('region', { name: '高级代码扩展变更预览', exact: true });
    const reviewed = await current();
    await main!.bringToFront(); await button(main!, '撤销').click();
    await expect.poll(async () => (await current()).project.runtimeExtensions?.[0].version).toBe('1.0.0');
    await expect(review.getByRole('button', { name: '确认移除', exact: true })).toBeDisabled();
    await expect(review).toContainText('作品已变化，请取消并重新核对。');
    await button(main!, '重做').click();
    await expect.poll(async () => (await current()).project.runtimeExtensions?.[0].version).toBe('1.0.1');
    assert.ok((await current()).revision > reviewed.revision);
    await expect(review.getByRole('button', { name: '确认移除', exact: true })).toBeDisabled();
    await extension!.bringToFront(); await shot('07-stale-review');
    await review.getByRole('button', { name: '取消', exact: true }).click();
  });
  await check('移除可取消，确认后保存且代码缓存仍可浏览', async () => {
    await button(extension!, '从作品移除…').click();
    await extension!.getByRole('region', { name: '高级代码扩展变更预览' }).getByRole('button', { name: '取消', exact: true }).click();
    assert.equal((await current()).project.runtimeExtensions?.length, 1);
    await button(extension!, '从作品移除…').click(); await button(extension!, '确认移除').click(); await save();
    assert.equal((await current()).project.runtimeExtensions?.length, 0);
    await expect(button(extension!, '添加到作品…')).toBeEnabled(); await shot('08-removed');
  });
  await check('从示范包源制作固定版本，不覆盖源且不自动加入作品', async () => {
    const sourceParent = path.join(scratch, 'author-source'), publishedParent = path.join(scratch, 'published');
    await fs.mkdir(sourceParent); await fs.mkdir(publishedParent);
    await choose(sourceParent); await button(extension!, '新建代码包源…').click();
    await expect(extension!.getByRole('status').filter({ hasText: '已创建可编辑代码包源' })).toBeVisible();
    const sourceFolder = path.join(sourceParent, 'author.example-1.0.0-source'), manifestFile = path.join(sourceFolder, runtimeExtensionManifestFile);
    const sourceManifest = await fs.readFile(manifestFile), sourceCode = await fs.readFile(path.join(sourceFolder, 'main.rpy'));
    await fs.writeFile(path.join(sourceFolder, 'main.rpy'), Buffer.from(sourceCode.toString('utf8').replace('value * 2', 'value * 4')));
    const editedCode = await fs.readFile(path.join(sourceFolder, 'main.rpy'));
    await choose(manifestFile, publishedParent); await button(extension!, '制作代码包…').click();
    await expect(extension!.getByRole('status').filter({ hasText: '代码包已制作并加入本机' })).toBeVisible();
    const publishedFolder = path.join(publishedParent, 'author.example-1.0.0');
    const publishedManifest = runtimeExtensionManifestSchema.parse(JSON.parse(await fs.readFile(path.join(publishedFolder, runtimeExtensionManifestFile), 'utf8')));
    assert.equal(publishedManifest.files[0].sha256, digest(editedCode));
    assert.deepEqual(await fs.readFile(path.join(publishedFolder, 'main.rpy')), editedCode);
    assert.deepEqual(await fs.readFile(manifestFile), sourceManifest);
    assert.equal((await current()).project.runtimeExtensions?.length ?? 0, 0);
    await expect(extension!.locator('[data-extension-native-state]')).toHaveAttribute('data-extension-native-state', 'untrusted');
    await shot('09-created-published');
  });
  const dialogs = await app.evaluate(() => (globalThis as typeof globalThis & { __nativeUi: NativeProbe }).__nativeUi);
  report.dialogs = dialogs;
  assert.ok(dialogs.opens.length >= 5); assert.ok(dialogs.messages.length >= 3);
  assert.ok(dialogs.opens.every(dialog => dialog.owner.endsWith('#extensions')));
  assert.ok(dialogs.messages.every(dialog => dialog.owner.endsWith('#extensions')));
  assert.ok(dialogs.messages.filter(dialog => dialog.title === '信任此版本的高级代码').every(dialog => dialog.detail.includes('隔离验收作者') && /[a-f0-9]{64}/.test(dialog.detail)));
  assert.deepEqual(errors, []);
  await expect.poll(async () => (await current()).blockedReason).toBe('');
  assert.equal((await current()).canSave, false);
  await expect(main.locator('.project-title .dirty-dot')).toHaveCount(0);
  await expect(main.locator('.app-shell')).toHaveAttribute('aria-busy', 'false');
  const beforeClose = await app.evaluate(({ app, BrowserWindow }) => {
    const record = (event: string, fields: Record<string, unknown> = {}) => console.log('[native-editor-close] ' + JSON.stringify({ event, at: new Date().toISOString(), ...fields }));
    app.on('before-quit', () => record('before-quit'));
    app.on('will-quit', event => record('will-quit', { prevented: event.defaultPrevented }));
    app.on('window-all-closed', () => record('window-all-closed'));
    app.on('quit', (_event, exitCode) => record('quit', { exitCode }));
    return BrowserWindow.getAllWindows().map(window => {
      const identity = { id: window.id, url: window.webContents.getURL() };
      window.on('close', event => record('window-close', { ...identity, prevented: event.defaultPrevented }));
      window.on('closed', () => record('window-closed', identity));
      window.on('unresponsive', () => record('window-unresponsive', identity));
      window.webContents.on('render-process-gone', (_event, details) => record('render-process-gone', { ...identity, ...details }));
      return identity;
    });
  });
  report.beforeClose = beforeClose;
  const extensionWindowId = beforeClose.find(window => window.url === extension!.url())?.id;
  assert.ok(extensionWindowId);
  await button(extension, '关闭扩展').click();
  await expect.poll(() => extension!.isClosed(), { timeout: 15_000 }).toBe(true);
  await expect.poll(() => app!.evaluate(({ BrowserWindow }, identity) => { const window = BrowserWindow.fromId(identity); return !window || window.isDestroyed(); }, extensionWindowId)).toBe(true);
  report.closeTarget = await app.evaluate(({ BrowserWindow }, identity) => {
    const editor = BrowserWindow.fromId(identity.id);
    if (!editor || editor.isDestroyed() || editor.webContents.getURL() !== identity.url || identity.url.endsWith('#extensions')) throw new Error('主窗口身份已变化，不能验收正常关闭。');
    const target = { id: editor.id, url: editor.webContents.getURL(), remainingWindowIds: BrowserWindow.getAllWindows().map(window => window.id) };
    console.log('[native-editor-close] ' + JSON.stringify({ event: 'request-main-close', ...target }));
    setImmediate(() => editor.close());
    return target;
  }, { id: mainWindowId, url: main.url() });
  await expect.poll(() => main!.isClosed(), { timeout: 30_000 }).toBe(true);
  await expect.poll(() => child!.exitCode, { timeout: 30_000 }).not.toBeNull();
  assert.equal(child.exitCode, 0); report.exitCode = child.exitCode; app = undefined;
  report.normalMainClose = true;
  report.passed = true;
} catch (error) {
  report.passed = false; report.error = error instanceof Error ? error.stack : String(error);
  if (app && child?.exitCode === null && child.signalCode === null) report.closeFailureState = await app.evaluate(({ BrowserWindow }) => ({
    windows: BrowserWindow.getAllWindows().map(window => ({ id: window.id, url: window.webContents.getURL(), visible: window.isVisible(), focused: window.isFocused() })),
    dialogs: (globalThis as typeof globalThis & { __nativeUi?: NativeProbe }).__nativeUi,
  })).catch(reason => ({ snapshotError: String(reason) }));
  if (main && !main.isClosed()) {
    report.mainTextAtFailure = await main.locator('body').innerText({ timeout: 3000 }).then(text => text.slice(-6000)).catch(reason => String(reason));
    await main.screenshot({ path: path.join(output, 'failure-main.png') }).then(() => screenshots.push('failure-main.png')).catch(() => undefined);
  }
  if (extension && !extension.isClosed()) await shot('failure').catch(() => undefined);
} finally {
  if (app) { report.fallbackClose = true; await app.close().catch(error => { report.closeError = String(error); }); app = undefined; }
  report.finalProcess = { pid: child?.pid, exitCode: child?.exitCode, signalCode: child?.signalCode };
  for (const [key, value] of Object.entries(previousEnvironment)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
  await fs.writeFile(path.join(output, 'electron.log'), electronLog.join(''));
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  const currentIdentity = await fs.lstat(scratch);
  assert.equal(path.dirname(scratch).toLowerCase(), output.toLowerCase());
  assert.equal(path.dirname(output).toLowerCase(), parent.toLowerCase());
  assert.equal((await fs.realpath(scratch)).toLowerCase(), scratch.toLowerCase());
  assert.ok(currentIdentity.isDirectory() && !currentIdentity.isSymbolicLink());
  assert.equal(currentIdentity.dev, scratchIdentity.dev); assert.equal(currentIdentity.ino, scratchIdentity.ino);
  if (child && child.exitCode === null && child.signalCode === null) throw new Error('本轮编辑器尚未退出，保留 scratch，不删除。');
  await fs.rm(scratch, { recursive: true });
  await fs.writeFile(path.join(output, 'cleanup.json'), JSON.stringify({ removed: scratch }, null, 2));
}
console.log(JSON.stringify({ output, passed: report.passed, checks }, null, 2));
if (!report.passed) process.exitCode = 1;
