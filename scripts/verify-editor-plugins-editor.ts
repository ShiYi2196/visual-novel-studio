import assert from 'node:assert/strict';
import { openExtensionDisclosure } from './lib/extension-disclosure';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import type { IpcMainEvent, MessageBoxOptions, OpenDialogOptions } from 'electron';
import { editorPluginManifestFile, editorPluginManifestSchema, type EditorPluginInfo, type EditorPluginManifest, type EditorPluginPreview, type EditorPluginValues } from '../src/core/editor-plugin-schema';
import type { ExtensionWindowAction, ExtensionWindowContext, ExtensionWindowResult } from '../src/core/extension-window';
import type { Project } from '../src/core/model';
import { sameProjectValue } from '../src/core/project-history';
import { loadProject, saveProject } from '../src/desktop/project-store';
import { editorPluginFixtureChapterName, editorPluginFixtureId, editorPluginFixtureImage, editorPluginFixtureImportedText, editorPluginFixtureName, editorPluginFixtureProjectName, editorPluginFixtureText, editorPluginsCode, editorPluginsManifest, editorPluginsProject } from '../tests/fixtures/editor-plugins';
import { installedExecutable, launchDesktopFixture } from './lib/desktop-fixture';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

if (installedExecutable) throw new Error('编辑器插件验收只运行本轮统一构建后的源码开发版。');
const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const parent = path.join(root, 'artifacts/editor-plugins-scale-2026-11-26/plugins');
await fs.mkdir(parent, { recursive: true });
assert.equal((await fs.realpath(parent)).toLowerCase(), parent.toLowerCase());
const output = await fs.mkdtemp(path.join(parent, 'run-'));
const scratch = path.join(output, 'scratch'), profile = path.join(scratch, 'profile');
const projectFile = path.join(scratch, 'project/project.vns.json');
const content = path.join(scratch, 'content'), temporary = path.join(scratch, 'temp');
const destinationParent = path.join(scratch, '迁移后的共享包库'), destination = path.join(destinationParent, 'vns-packages');
const code = editorPluginsCode(scratch);
const priorEnvironment = Object.fromEntries(['VNS_CONTENT_ROOT', 'VNS_TEST_ROOT', 'TEMP', 'TMP'].map(name => [name, process.env[name]]));
const checks: { name: string; mode: 'desktop' | 'bridge'; durationMs: number }[] = [];
const screenshots: string[] = [], rendererErrors: string[] = [], electronLog: string[] = [];
const processes: { pid?: number; exited: boolean; normalClose?: boolean; forced?: boolean; exitCode?: number | null; signalCode?: string | null }[] = [];
const evidence: Record<string, unknown> = {};
let app: ElectronApplication | undefined, main: Page | undefined, extension: Page | undefined;
let child: ReturnType<ElectronApplication['process']> | undefined;
let phase = '准备隔离夹具', failure = '';
let scratchIdentity: Awaited<ReturnType<typeof fs.lstat>> | undefined;
let first: { file: string; manifest: EditorPluginManifest }, second: { file: string; manifest: EditorPluginManifest };
let sourceBytes: Buffer, original: Project, saved: Project;

type NativeProbe = { choices: string[][]; response: number; opens: { title: string; owner: string; files: string[] }[]; messages: { title: string; message: string; detail: string; owner: string; response: number }[] };
type RunDispatchProbe = { captured: number; released: boolean; requestId?: number; completion?: ExtensionWindowResult; release: () => void; restore: () => void };
type ActionDetails = ExtensionWindowAction extends infer Action ? Action extends ExtensionWindowAction ? Omit<Action, 'sessionKey' | 'revision'> : never : never;
const digest = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
const button = (scope: Page | Locator, name: string) => scope.getByRole('button', { name, exact: true });
const manager = () => extension!.getByRole('dialog', { name: '扩展', exact: true });
const browser = () => extension!.getByRole('region', { name: '编辑器工具列表', exact: true });
const toolStatus = () => browser().locator('.editor-plugin-feedback').getByRole('status');
const review = () => extension!.getByRole('region', { name: '工具结果预览', exact: true });
const applyButton = () => button(browser(), '确认应用');
const line = (project: Project) => {
  const node = project.nodes.find(item => item.id === 'fixture_passage');
  assert.ok(node?.kind === 'passage');
  const found = node.lines.find(item => item.id === 'fixture_line');
  assert.ok(found); return found;
};

function contained(target: string) {
  const absolute = path.resolve(target), relative = path.relative(scratch, absolute);
  assert.ok(relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative), '验收只能使用本轮 scratch 内的文件。');
  return absolute;
}

async function source(version: string) {
  const directory = contained(path.join(scratch, 'source-' + version));
  await fs.mkdir(directory);
  await fs.writeFile(path.join(directory, 'main.cjs'), code);
  const manifest = editorPluginsManifest(version, code), file = path.join(directory, editorPluginManifestFile);
  await fs.writeFile(file, JSON.stringify(manifest, null, 2) + '\n');
  return { file, manifest };
}

async function current(): Promise<ExtensionWindowContext> {
  const context = await extension!.evaluate(() => window.studio!.getExtensionWindowContext!());
  assert.ok(context, '扩展窗口必须连接实际作品上下文。'); return context;
}

async function catalog(): Promise<EditorPluginInfo[]> {
  return extension!.evaluate(() => window.studio!.listEditorPlugins!());
}

async function info(version = '1.0.0') {
  const found = (await catalog()).find(item => item.manifest.id === editorPluginFixtureId && item.manifest.version === version);
  assert.ok(found, '插件版本必须出现在实际本机目录中。');
  contained(found.directory); return found;
}

async function action(details: ActionDetails): Promise<ExtensionWindowResult> {
  const context = await current();
  return extension!.evaluate(async request => {
    try { return await window.studio!.requestExtensionWindowAction!(request); }
    catch (error) { return { status: 'failed' as const, message: error instanceof Error ? error.message : String(error) }; }
  }, { ...details, sessionKey: context.sessionKey, revision: context.revision });
}

async function runBridge(commandId: string, values: EditorPluginValues = {}, version = '1.0.0') {
  const plugin = await info(version);
  return action({ kind: 'editor-plugin-run', manifest: plugin.manifest, fingerprint: plugin.fingerprint, commandId, values });
}

async function previewBridge(commandId: string, values: EditorPluginValues = {}): Promise<EditorPluginPreview> {
  const result = await runBridge(commandId, values);
  assert.equal(result.status, 'completed', result.message); assert.ok(result.editorPluginPreview);
  return result.editorPluginPreview;
}

async function cleanContext() {
  await expect.poll(async () => {
    const { blockedReason, canSave } = await current();
    return { blockedReason, canSave };
  }, { timeout: 30_000 }).toEqual({ blockedReason: '', canSave: false });
}

async function save() {
  if ((await current()).canSave) await button(extension!, '保存作品').click();
  await cleanContext();
  saved = (await loadProject(projectFile, undefined, null)).project;
  assert.ok(sameProjectValue(saved, (await current()).project), '保存后的作品必须等同于主编辑器当前内容。');
}

async function choose(...files: string[]) {
  for (const file of files) contained(file);
  await app!.evaluate((_electron, selected) => { (globalThis as typeof globalThis & { __editorPluginProbe: NativeProbe }).__editorPluginProbe.choices = selected.map(file => [file]); }, files);
}

async function response(value: number) {
  await app!.evaluate((_electron, selected) => { (globalThis as typeof globalThis & { __editorPluginProbe: NativeProbe }).__editorPluginProbe.response = selected; }, value);
}

async function installProbe() {
  await app!.evaluate(({ dialog, BrowserWindow }, scope) => {
    const probe: NativeProbe = { choices: [], response: 1, opens: [], messages: [] };
    (globalThis as typeof globalThis & { __editorPluginProbe: NativeProbe }).__editorPluginProbe = probe;
    dialog.showOpenDialog = (async (...parameters: unknown[]) => {
      const owner = parameters[0] instanceof BrowserWindow ? parameters[0] : undefined, options = parameters.at(-1) as OpenDialogOptions;
      const files = probe.choices.shift() ?? [];
      if (!files.every(file => file.toLowerCase().startsWith((scope.scratch + scope.separator).toLowerCase()))) throw new Error('原生选择器目标越过本轮隔离目录。');
      probe.opens.push({ title: options.title ?? '', owner: owner?.webContents.getURL() ?? '', files });
      return { canceled: !files.length, filePaths: files };
    }) as typeof dialog.showOpenDialog;
    dialog.showMessageBox = (async (...parameters: unknown[]) => {
      const owner = parameters[0] instanceof BrowserWindow ? parameters[0] : undefined, options = parameters.at(-1) as MessageBoxOptions;
      probe.messages.push({ title: options.title ?? '', message: options.message, detail: options.detail ?? '', owner: owner?.webContents.getURL() ?? '', response: probe.response });
      return { response: probe.response, checkboxChecked: false };
    }) as typeof dialog.showMessageBox;
  }, { scratch, separator: path.sep });
}

async function openEditor() {
  app = await launchDesktopFixture({ root, profile, projectFile, confirmClose: true, devUrl: '' });
  child = app.process(); processes.push({ pid: child.pid, exited: false });
  child.stdout?.on('data', bytes => electronLog.push(String(bytes))); child.stderr?.on('data', bytes => electronLog.push(String(bytes)));
  main = await app.firstWindow(); main.setDefaultTimeout(20_000);
  await app.evaluate(() => { Object.defineProperty(globalThis, '__name', { value: new Function('value', 'return value'), configurable: true }); });
  await app.evaluate(({ app, BrowserWindow }, directory) => {
    app.setPath('temp', directory);
    const window = BrowserWindow.getAllWindows()[0];
    if (window.isMaximized()) window.unmaximize();
    window.setContentSize(1440, 920); window.webContents.setBackgroundThrottling(false);
  }, temporary);
  main.on('pageerror', error => rendererErrors.push(error.message));
  main.on('dialog', dialog => { rendererErrors.push('意外脚本提示：' + dialog.message()); void dialog.dismiss(); });
  await main.evaluate('globalThis.__name = value => value');
  await expect(main.locator('.project-title strong')).toHaveText(editorPluginFixtureProjectName, { timeout: 45_000 });
  assert.equal(path.resolve(fileURLToPath(main.url())), path.join(root, 'dist/index.html'));
  await installProbe();
  await button(main, '扩展').click();
  await expect.poll(() => app!.windows().find(page => page.url().endsWith('#extensions'))?.url()).toContain('#extensions');
  extension = app.windows().find(page => page.url().endsWith('#extensions'))!;
  extension.setDefaultTimeout(20_000); extension.on('pageerror', error => rendererErrors.push(error.message));
  extension.on('dialog', dialog => { rendererErrors.push('意外脚本提示：' + dialog.message()); void dialog.dismiss(); });
  await extension.evaluate('globalThis.__name = value => value');
  await expect(manager()).toBeVisible();
  await button(extension, '编辑器工具').click(); await expect(browser()).toBeVisible();
  await cleanContext();
}

async function closeEditor(normal = true) {
  if (!app || !child) return;
  const owned = app, process = child, record = processes.find(item => item.pid === process.pid)!;
  const exited = () => process.exitCode !== null || process.signalCode !== null;
  try {
    if (!exited() && normal) {
      if (extension && !extension.isClosed()) { await button(extension, '关闭扩展').click(); await expect.poll(() => extension!.isClosed()).toBe(true); }
      assert.ok(main && !main.isClosed());
      await owned.evaluate(({ BrowserWindow }, url) => {
        const matching = BrowserWindow.getAllWindows().filter(window => !window.isDestroyed() && !window.webContents.isDestroyed() && window.webContents.getURL() === url);
        if (matching.length !== 1 || url.endsWith('#extensions')) throw new Error('无法唯一识别本轮主窗口。');
        setImmediate(() => matching[0].close());
      }, main.url());
      await expect.poll(exited, { timeout: 30_000 }).toBe(true);
      assert.equal(process.exitCode, 0); record.normalClose = true;
    } else if (!exited()) { await owned.close(); await expect.poll(exited, { timeout: 15_000 }).toBe(true); }
  } catch (error) {
    if (!exited()) { record.forced = true; await owned.close().catch(() => undefined); }
    if (!exited()) { process.kill(); await expect.poll(exited, { timeout: 15_000 }).toBe(true); }
    throw error;
  } finally {
    record.exited = exited(); record.exitCode = process.exitCode; record.signalCode = process.signalCode;
    app = undefined; main = undefined; extension = undefined;
  }
}

async function shot(name: string) {
  await extension!.evaluate(async () => { await document.fonts.ready; await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))); });
  const filename = name + '.png'; await extension!.screenshot({ path: path.join(output, filename) }); screenshots.push(filename);
}

async function check(name: string, mode: 'desktop' | 'bridge', work: () => Promise<void>) {
  phase = name; const started = Date.now(); await work();
  checks.push({ name, mode, durationMs: Date.now() - started });
  await fs.writeFile(path.join(output, 'progress.json'), JSON.stringify({ phase, checks, screenshots, evidence }, null, 2));
  console.log('通过：' + name);
}

async function selectCommand(id: string) {
  await browser().getByRole('combobox', { name: '工具命令', exact: true }).selectOption(id);
}

async function runUi() {
  await button(browser(), '运行并预览').click();
  await expect(review()).toBeVisible({ timeout: 35_000 });
}

async function openVersion(version = '1.0.0') {
  if (await browser().getByRole('button', { name: '返回编辑器工具列表', exact: true }).isVisible()) await button(browser(), '返回编辑器工具列表').click();
  await browser().locator(`[data-editor-plugin="${editorPluginFixtureId}"][data-editor-plugin-version="${version}"]`).click();
}

async function refresh() {
  await button(browser(), '刷新工具').click();
  await expect(browser().locator('.editor-plugin-content')).toHaveAttribute('aria-busy', 'false');
}

try {
  await fs.mkdir(scratch); scratchIdentity = await fs.lstat(scratch);
  for (const directory of [temporary, destinationParent, path.join(content, 'extensions'), path.join(content, 'templates'), path.join(scratch, 'project/assets')]) await fs.mkdir(directory, { recursive: true });
  process.env.VNS_CONTENT_ROOT = content; delete process.env.VNS_TEST_ROOT; process.env.TEMP = temporary; process.env.TMP = temporary;
  await fs.writeFile(path.join(scratch, 'project/assets/background.png'), editorPluginFixtureImage);
  await saveProject(projectFile, editorPluginsProject());
  original = (await loadProject(projectFile, undefined, null)).project; saved = original;
  first = await source('1.0.0'); second = await source('1.0.1'); sourceBytes = await fs.readFile(first.file);
  const html = await fs.readFile(path.join(root, 'dist/index.html'), 'utf8');
  const built = ['dist/index.html', 'dist-desktop/main.cjs', 'dist-desktop/preload.cjs', 'dist-desktop/editor-plugin-worker.cjs', ...[...html.matchAll(/(?:src|href)="(\.\/assets\/[^"?#]+\.(?:js|css))"/g)].map(match => 'dist/' + match[1].slice(2))];
  evidence.build = await Promise.all(built.map(async file => ({ file, sha256: digest(await fs.readFile(path.join(root, file))) })));
  evidence.manifests = [first.manifest, second.manifest]; evidence.codeSha256 = digest(code);
  await openEditor();

  await check('从本地导入并展示，未启用时不运行也不改变作品', 'desktop', async () => {
    await choose(first.file); await button(browser(), '选择编辑器工具…').click();
    await expect(browser().locator('.editor-plugin-detail h3')).toContainText(editorPluginFixtureName);
    const plugin = await info(); assert.equal(plugin.enabled, false); assert.equal(plugin.problem, undefined);
    await expect(browser()).toContainText(editorPluginFixtureName);
    await expect(button(browser(), '运行并预览')).toBeDisabled();
    assert.ok(sameProjectValue((await current()).project, original));
    await shot('01-import-disabled');
  });

  await check('启用确认展示作者与内容指纹，取消保持停用', 'desktop', async () => {
    await response(1); await button(browser(), '启用工具…').click();
    await expect(toolStatus()).toContainText('已取消，启用状态保持不变');
    await expect.poll(async () => (await info()).enabled).toBe(false);
    await response(0); await button(browser(), '启用工具…').click();
    await expect.poll(async () => (await info()).enabled).toBe(true);
    await expect(button(browser(), '运行并预览')).toBeEnabled();
    const probe = await app!.evaluate(() => (globalThis as typeof globalThis & { __editorPluginProbe: NativeProbe }).__editorPluginProbe);
    assert.deepEqual(probe.messages.map(item => item.response), [1, 0]);
    for (const message of probe.messages) {
      assert.ok(message.owner.endsWith('#extensions')); assert.match(message.detail, /本机隔离验收作者/);
      assert.ok(message.detail.includes((await info()).fingerprint)); assert.match(message.detail, /账户|权限/);
    }
    evidence.trustDialogs = probe.messages;
    await shot('02-enabled');
  });

  await check('只读工具显示结果，作品无脏标记和修改提案', 'desktop', async () => {
    await selectCommand('statistics'); await runUi();
    await expect(review()).toContainText('隔离作品统计');
    assert.ok(sameProjectValue((await current()).project, original));
    assert.equal((await current()).canSave, false);
    assert.ok(!await applyButton().isVisible() || !await applyButton().isEnabled());
    await expect(main!.locator('.project-title .dirty-dot')).toHaveCount(0);
    await shot('03-read-only');
  });

  await check('文本先预览后追加章节，整次修改可撤销重做', 'desktop', async () => {
    await selectCommand('import_text'); await runUi();
    await expect(review()).toContainText(editorPluginFixtureChapterName);
    assert.ok(sameProjectValue((await current()).project, original));
    assert.deepEqual((await loadProject(projectFile, undefined, null)).project, original);
    await applyButton().click();
    await expect.poll(async () => (await current()).project.chapters.length).toBe(original.chapters.length + 1);
    const updated = (await current()).project, chapter = updated.chapters.find(item => item.name === editorPluginFixtureChapterName);
    assert.ok(chapter); const sceneIds = new Set(updated.scenes.filter(scene => scene.chapterId === chapter.id).map(scene => scene.id));
    const passages = updated.nodes.filter(node => node.kind === 'passage' && sceneIds.has(node.sceneId));
    assert.equal(passages.length, 2); assert.deepEqual(passages.flatMap(node => node.kind === 'passage' ? node.lines.map(item => item.text) : []), editorPluginFixtureImportedText.split('\n').filter(Boolean));
    assert.equal(updated.entryId, original.entryId); assert.deepEqual(updated.nodes.slice(0, original.nodes.length), original.nodes);
    assert.equal((await current()).canSave, true);
    await main!.bringToFront(); await button(main!, '撤销').click();
    await expect.poll(async () => (await current()).project.chapters.length).toBe(original.chapters.length);
    assert.ok(sameProjectValue((await current()).project, original));
    await button(main!, '重做').click(); await expect.poll(async () => (await current()).project.chapters.length).toBe(updated.chapters.length);
    assert.ok(sameProjectValue((await current()).project, updated));
    await extension!.bringToFront(); await save();
    evidence.appended = { chapterId: chapter.id, nodeIds: passages.map(node => node.id) };
    await shot('04-import-applied');
  });

  await check('批量改名保留素材编号、路径、台词演出和物理文件', 'desktop', async () => {
    const before = (await current()).project;
    await selectCommand('prefix_names'); await runUi();
    await expect(review()).toContainText('整理_原始背景'); assert.deepEqual((await current()).project, before);
    await applyButton().click(); await expect.poll(async () => (await current()).project.assets[0].name).toBe('整理_原始背景');
    const after = (await current()).project;
    assert.deepEqual(after.assets[0], { ...before.assets[0], name: '整理_原始背景' });
    assert.deepEqual(after.nodes, before.nodes); assert.equal(after.entryId, before.entryId);
    assert.deepEqual(await fs.readFile(path.join(scratch, 'project/assets/background.png')), editorPluginFixtureImage);
    await save(); await shot('05-rename-preserves-references');
  });

  await check('替换台词保留行身份、人物、演出和其余台词', 'desktop', async () => {
    const before = (await current()).project;
    await selectCommand('replace_line'); await runUi(); await applyButton().click();
    await expect.poll(async () => line((await current()).project).text).toBe('工具修改后的新台词。');
    const after = (await current()).project;
    assert.deepEqual(line(after), { ...line(before), text: '工具修改后的新台词。' });
    assert.deepEqual(after.characters, before.characters); assert.deepEqual(after.assets, before.assets);
    await save(); await shot('06-line-text-keeps-performance');
  });

  await check('修改工具输入使已有结果失效，不能应用旧内容', 'desktop', async () => {
    const before = (await current()).project;
    await selectCommand('import_text'); await runUi();
    await browser().getByLabel('章节名称', { exact: true }).fill('输入已变化，必须重新运行');
    assert.ok(!await applyButton().isVisible() || !await applyButton().isEnabled());
    assert.deepEqual((await current()).project, before); await shot('07-input-invalidates-preview');
  });

  await check('主编辑器修改和撤销重做后，旧提案令牌不能再次应用', 'bridge', async () => {
    const before = (await current()).project;
    const preview = await previewBridge('import_text', { title: '过期提案不能添加', text: '这一句不应被写入。' });
    await main!.bringToFront(); await button(main!, '撤销').click();
    await expect.poll(async () => line((await current()).project).text).toBe(editorPluginFixtureText);
    await button(main!, '重做').click();
    await expect.poll(async () => line((await current()).project).text).toBe('工具修改后的新台词。');
    await extension!.bringToFront(); await save();
    const result = await action({ kind: 'editor-plugin-apply', token: preview.token });
    assert.notEqual(result.status, 'completed'); assert.match(result.message ?? '', /变化|过期|失效|重新/);
    assert.deepEqual((await current()).project, before); evidence.staleProposal = result;
    await shot('08-stale-token-protected');
  });

  await check('无效引用提案被拒绝，作品和撤销历史保持原样', 'bridge', async () => {
    const before = (await current()).project, result = await runBridge('invalid_reference');
    assert.equal(result.status, 'failed'); assert.match(result.message ?? '', /找不到|不存在|引用|段落/);
    assert.deepEqual((await current()).project, before); assert.equal((await current()).canSave, false);
    evidence.invalidReference = result;
  });

  await check('尚未启动时立即取消，放行旧请求也不执行插件代码', 'desktop', async () => {
    const before = (await current()).project, marker = contained(path.join(scratch, 'editor-plugin-cancel-before-start.txt'));
    const positiveMarker = contained(path.join(scratch, 'editor-plugin-execution-control.txt'));
    await assert.rejects(fs.stat(marker), { code: 'ENOENT' });
    await selectCommand('mark_execution');
    await browser().getByLabel('隔离执行标记路径', { exact: true }).fill(marker);
    await app!.evaluate(({ BrowserWindow, ipcMain }, expectedUrl) => {
      const matching = BrowserWindow.getAllWindows().filter(window => window.webContents.getURL() === expectedUrl);
      if (matching.length !== 1 || expectedUrl.endsWith('#extensions')) throw new Error('无法唯一识别本轮主窗口。');
      const contents = matching[0].webContents, originalSend = contents.send;
      let held: { channel: string; args: unknown[] } | undefined;
      const state: RunDispatchProbe = { captured: 0, released: false, release: () => undefined, restore: () => undefined };
      const scope = globalThis as typeof globalThis & { __editorPluginRunDispatch?: RunDispatchProbe };
      if (scope.__editorPluginRunDispatch) throw new Error('上一次请求暂停探针尚未恢复。');
      const intercept = (channel: string, ...args: unknown[]) => {
        const message = args[0] as { id?: unknown; action?: { kind?: unknown; commandId?: unknown } } | undefined;
        if (!state.captured && channel === 'studio:extensions-window-action' && message?.action?.kind === 'editor-plugin-run') {
          if (typeof message.id !== 'number' || message.action.commandId !== 'mark_execution') throw new Error('请求暂停探针遇到非预期命令。');
          held = { channel, args }; state.requestId = message.id; state.captured++;
          return;
        }
        originalSend.call(contents, channel, ...args);
      };
      const receiveResult = (event: IpcMainEvent, raw: unknown) => {
        const message = raw as { id?: unknown; result?: ExtensionWindowResult } | undefined;
        if (event.sender === contents && event.senderFrame === contents.mainFrame && message && message.id === state.requestId && message.result) state.completion = message.result;
      };
      state.release = () => {
        if (!held || state.released) throw new Error('没有可以放行的旧运行请求。');
        state.released = true; contents.send = originalSend;
        originalSend.call(contents, held.channel, ...held.args);
      };
      state.restore = () => {
        if (contents.send === intercept) contents.send = originalSend;
        ipcMain.removeListener('studio:extensions-window-action-result', receiveResult);
        delete scope.__editorPluginRunDispatch;
      };
      scope.__editorPluginRunDispatch = state;
      contents.send = intercept;
      ipcMain.on('studio:extensions-window-action-result', receiveResult);
    }, main!.url());
    try {
      await button(browser(), '运行并预览').click();
      await expect.poll(() => app!.evaluate(() => (globalThis as typeof globalThis & { __editorPluginRunDispatch?: RunDispatchProbe }).__editorPluginRunDispatch?.captured)).toBe(1);
      await assert.rejects(fs.stat(marker), { code: 'ENOENT' });
      await expect(button(browser(), '取消执行')).toBeVisible(); await button(browser(), '取消执行').click();
      const cancellationBarrier = await current();
      assert.ok(sameProjectValue(cancellationBarrier.project, before));
      await app!.evaluate(() => (globalThis as typeof globalThis & { __editorPluginRunDispatch?: RunDispatchProbe }).__editorPluginRunDispatch!.release());
      await expect.poll(() => app!.evaluate(() => (globalThis as typeof globalThis & { __editorPluginRunDispatch?: RunDispatchProbe }).__editorPluginRunDispatch?.completion?.status)).toMatch(/failed|cancelled/);
      const completion = await app!.evaluate(() => {
        const probe = (globalThis as typeof globalThis & { __editorPluginRunDispatch?: RunDispatchProbe }).__editorPluginRunDispatch!;
        return { captured: probe.captured, released: probe.released, requestId: probe.requestId, result: probe.completion };
      });
      assert.match(completion.result?.message ?? '', /取消/);
      await expect(toolStatus()).toContainText('已取消');
      await expect(button(browser(), '运行并预览')).toBeEnabled();
      await assert.rejects(fs.stat(marker), { code: 'ENOENT' });
      assert.ok(sameProjectValue((await current()).project, before)); await cleanContext();
      await shot('09-before-dispatch-cancelled');
      await selectCommand('statistics'); await runUi(); await expect(review()).toContainText('隔离作品统计');
      await assert.rejects(fs.stat(marker), { code: 'ENOENT' });
      await selectCommand('mark_execution');
      await browser().getByLabel('隔离执行标记路径', { exact: true }).fill(positiveMarker);
      await runUi(); await expect(review()).toContainText('执行标记已写入');
      assert.equal(await fs.readFile(positiveMarker, 'utf8'), 'editor-plugin-worker-executed');
      await assert.rejects(fs.stat(marker), { code: 'ENOENT' });
      evidence.cancelBeforeDispatch = { ...completion, cancellationBarrierRevision: cancellationBarrier.revision, markerAbsent: true, subsequentStatisticsSucceeded: true, positiveExecutionMarker: path.basename(positiveMarker) };
    } finally {
      await app!.evaluate(() => (globalThis as typeof globalThis & { __editorPluginRunDispatch?: RunDispatchProbe }).__editorPluginRunDispatch?.restore());
    }
  });

  await check('运行中的工具可以取消，主编辑器随即恢复操作', 'desktop', async () => {
    const before = (await current()).project;
    await selectCommand('waiting'); await button(browser(), '运行并预览').click();
    await expect(button(browser(), '取消执行')).toBeVisible(); await button(browser(), '取消执行').click();
    await expect(button(browser(), '运行并预览')).toBeEnabled({ timeout: 15_000 });
    assert.deepEqual((await current()).project, before); await cleanContext();
    await shot('09-cancelled');
  });

  await check('超过执行时限自动结束并提示原因，作品不受影响', 'desktop', async () => {
    const before = (await current()).project;
    await button(browser(), '运行并预览').click();
    await expect(browser().getByRole('alert')).toContainText(/超过|超时/, { timeout: 45_000 });
    await expect(button(browser(), '运行并预览')).toBeEnabled();
    assert.deepEqual((await current()).project, before); await cleanContext();
    await shot('10-timeout');
  });

  await check('停用同时阻止新运行和旧提案应用', 'bridge', async () => {
    const preview = await previewBridge('import_text', { title: '停用后不能添加', text: '此提案不应被写入。' }), before = (await current()).project;
    await button(browser(), '停用工具').click(); await expect.poll(async () => (await info()).enabled).toBe(false);
    const rejectedRun = await runBridge('statistics'), rejectedApply = await action({ kind: 'editor-plugin-apply', token: preview.token });
    assert.notEqual(rejectedRun.status, 'completed'); assert.notEqual(rejectedApply.status, 'completed');
    assert.deepEqual((await current()).project, before);
    await response(0); await button(browser(), '启用工具…').click(); await expect.poll(async () => (await info()).enabled).toBe(true);
    evidence.disabled = { rejectedRun, rejectedApply }; await shot('11-disabled-old-proposal');
  });

  await check('包库迁移包含编辑器插件，保留旧库与精确指纹启用状态', 'desktop', async () => {
    const before = await info(), bytes = await fs.readFile(projectFile);
    await button(extension!, '本机可用').click(); await openExtensionDisclosure(manager(), '更多操作'); await button(manager(), '包库设置…').click();
    const settings = extension!.getByRole('dialog', { name: '包库设置', exact: true });
    await expect(settings.locator('[data-library-versions]')).toHaveText('1 个');
    await choose(destinationParent); await button(settings, '选择新位置…').click();
    await expect(settings.getByRole('region', { name: '包库迁移预览', exact: true })).toBeVisible();
    await expect(settings.locator('[data-library-preview-versions]')).toHaveText('1 个');
    await button(settings, '复制并切换').click();
    await expect(settings.locator('[data-library-current]')).toHaveText(destination);
    await button(settings, '完成').click(); await button(extension!, '编辑器工具').click();
    const after = await info(); assert.ok(after.directory.toLowerCase().startsWith((destination + path.sep).toLowerCase()));
    assert.equal(after.fingerprint, before.fingerprint); assert.equal(after.enabled, true);
    assert.deepEqual(await fs.readFile(path.join(after.directory, 'main.cjs')), await fs.readFile(path.join(before.directory, 'main.cjs')));
    assert.deepEqual(await fs.readFile(projectFile), bytes); evidence.libraryMigration = { before, after };
    await openVersion(); await shot('12-library-migrated');
  });

  await check('正常关闭重开后保留插件启用、迁移位置和作品修改', 'desktop', async () => {
    await cleanContext(); const before = (await current()).project, prior = await info();
    await closeEditor(); await openEditor();
    assert.ok(sameProjectValue((await current()).project, before)); const after = await info();
    assert.equal(after.directory, prior.directory); assert.equal(after.fingerprint, prior.fingerprint); assert.equal(after.enabled, true);
    assert.equal('editorPlugins' in before, false); assert.equal('editorPluginTrust' in before, false);
    await openVersion(); await selectCommand('statistics'); await runUi(); await expect(review()).toContainText('隔离作品统计');
    await shot('13-restart-persisted');
  });

  await check('新版本必须重新启用，文件外改可撤销信任且恢复后仍停用', 'desktop', async () => {
    await choose(second.file); await button(browser(), '选择编辑器工具…').click();
    await expect(browser().locator('.editor-plugin-detail h3')).toContainText('v1.0.1');
    const newer = await info('1.0.1'); assert.equal(newer.enabled, false);
    assert.notEqual(newer.fingerprint, (await info()).fingerprint);
    await expect(button(browser(), '运行并预览')).toBeDisabled();
    await response(0); await button(browser(), '启用工具…').click(); await expect.poll(async () => (await info('1.0.1')).enabled).toBe(true);
    const codeFile = contained(path.join(newer.directory, 'main.cjs'));
    await fs.writeFile(codeFile, code + '\nmodule.exports.changed = true;\n');
    await refresh(); await openVersion('1.0.1');
    const damaged = await info('1.0.1'); assert.equal(damaged.enabled, false); assert.match(damaged.problem ?? '', /改变|指纹|校验/);
    await expect(button(browser(), '运行并预览')).toBeDisabled();
    const result = await runBridge('statistics', {}, '1.0.1'); assert.notEqual(result.status, 'completed');
    await button(browser(), '清除本机启用记录').click();
    await fs.writeFile(codeFile, code);
    await refresh(); await openVersion('1.0.1');
    const restored = await info('1.0.1'); assert.equal(restored.enabled, false); assert.equal(restored.problem, undefined);
    await expect(button(browser(), '运行并预览')).toBeDisabled();
    const restoredRun = await runBridge('statistics', {}, '1.0.1'); assert.notEqual(restoredRun.status, 'completed');
    assert.deepEqual(await fs.readFile(first.file), sourceBytes); assert.equal(await fs.readFile(path.join(path.dirname(first.file), 'main.cjs'), 'utf8'), code);
    evidence.changedCode = { info: damaged, result, restored, restoredRun }; await shot('14-changed-content-blocked');
  });

  await check('从示例源码制作固定版本，保持开发源并拒绝同版覆盖', 'desktop', async () => {
    const sourceParent = contained(path.join(scratch, '工具开发源'));
    await fs.mkdir(sourceParent); await choose(sourceParent); await button(browser(), '新建工具源码…').click();
    await expect(toolStatus()).toContainText('已创建示例源码');
    const created = await fs.readdir(sourceParent, { withFileTypes: true });
    assert.equal(created.length, 1); assert.ok(created[0].isDirectory() && !created[0].isSymbolicLink());
    const directory = contained(path.join(sourceParent, created[0].name)), manifestFile = path.join(directory, editorPluginManifestFile);
    const originalManifest = await fs.readFile(manifestFile), metadata = editorPluginManifestSchema.parse(JSON.parse(originalManifest.toString('utf8')));
    const codeFile = path.join(directory, 'main.cjs'), sourceCode = await fs.readFile(codeFile, 'utf8'), editedCode = sourceCode + '\nmodule.exports.localDevelopment = true;\n';
    await fs.writeFile(codeFile, editedCode);
    await choose(manifestFile); await button(browser(), '制作工具版本…').click();
    await expect(toolStatus()).toContainText('已制作并加入本机');
    const published = (await catalog()).find(item => item.manifest.id === metadata.id && item.manifest.version === metadata.version);
    assert.ok(published); contained(published.directory); assert.equal(published.enabled, false);
    assert.equal(published.manifest.files.find(file => file.path === 'main.cjs')?.sha256, digest(editedCode));
    assert.equal(await fs.readFile(path.join(published.directory, 'main.cjs'), 'utf8'), editedCode);
    assert.deepEqual(await fs.readFile(manifestFile), originalManifest); assert.ok(sameProjectValue((await current()).project, saved));
    await fs.writeFile(codeFile, editedCode + '\nmodule.exports.secondEdit = true;\n');
    await choose(manifestFile); await button(browser(), '制作工具版本…').click();
    await expect(browser().getByRole('alert')).toContainText(/同一.*版本|版本号/);
    assert.equal(await fs.readFile(path.join(published.directory, 'main.cjs'), 'utf8'), editedCode);
    evidence.developmentSource = { sourceManifest: metadata, published };
    await shot('15-development-source');
  });

  await cleanContext(); assert.ok(sameProjectValue((await current()).project, saved)); assert.deepEqual(rendererErrors, []);
  await closeEditor();
} catch (error) {
  failure = error instanceof Error ? error.stack ?? error.message : String(error);
  console.error('失败：' + phase + '\n' + failure);
  if (extension && !extension.isClosed()) {
    evidence.failureText = await extension.locator('body').innerText({ timeout: 3000 }).then(text => text.slice(-10_000)).catch(reason => String(reason));
    await shot('failure').catch(() => undefined);
  }
  if (main && !main.isClosed()) await main.screenshot({ path: path.join(output, 'failure-main.png') }).then(() => screenshots.push('failure-main.png')).catch(() => undefined);
} finally {
  await closeEditor(false).catch(error => { failure ||= String(error); });
  for (const [name, value] of Object.entries(priorEnvironment)) if (value === undefined) delete process.env[name]; else process.env[name] = value;
  await fs.writeFile(path.join(output, 'electron.log'), electronLog.join(''));
  const report = { passed: !failure, phase, failure, checks, screenshots, rendererErrors, processes, evidence, scope: 'Windows 当前统一构建的编辑器插件；原生文件选择与信任框由隔离夹具固定响应，业务按钮和跨窗协议真实执行。' };
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  if (processes.some(process => !process.exited)) throw new Error('本轮进程未退出，保留 scratch，不清理。');
  if (scratchIdentity) {
    const actual = await fs.lstat(scratch);
    assert.ok(actual.isDirectory() && !actual.isSymbolicLink()); assert.equal(actual.dev, scratchIdentity.dev); assert.equal(actual.ino, scratchIdentity.ino);
    assert.equal((await fs.realpath(scratch)).toLowerCase(), scratch.toLowerCase());
    const cleanup = await cleanVerificationDirectories(output, ['scratch']);
    if (cleanup.errors.length) throw new Error('本轮隔离目录清理未完成，详见 cleanup.json。');
  }
}
console.log(JSON.stringify({ output, passed: !failure, checks: checks.length, screenshots: screenshots.length }, null, 2));
if (failure) process.exitCode = 1;
