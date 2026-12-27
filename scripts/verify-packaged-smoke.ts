import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { ChildProcess } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron, expect, type ElectronApplication, type Page } from '@playwright/test';
import type { Project } from '../src/core/model';
import type { RuntimeEvent } from '../src/core/bridge';
import { digest, openSavedProject, packagedBinaries, savedProject, verificationEnvironment } from './verify-installed';
import { expectWorkbenchSaved, saveWorkbenchProject, workbenchSaveState } from './lib/ui-design-controls';
import { openStoryMode } from './lib/story-workspace';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const releaseRoot = path.join(root, 'artifacts');
const inside = (parent: string, child: string) => {
  const relative = path.relative(parent, child);
  return !!relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
};
const requested = process.env.VNS_RELEASE_VERIFY_ROOT;
const suppliedExe = process.env.VNS_INSTALLED_EXE;
assert.equal(path.resolve(process.cwd()).toLowerCase(), root.toLowerCase(), '请从编辑器仓库根目录运行。');
assert.ok(requested && path.isAbsolute(requested), 'VNS_RELEASE_VERIFY_ROOT 需指定全新验收目录的绝对路径。');
assert.ok(suppliedExe && path.isAbsolute(suppliedExe), 'VNS_INSTALLED_EXE 需指定解压后程序的绝对路径。');
const output = path.resolve(requested), executable = path.resolve(suppliedExe);
assert.ok(inside(releaseRoot, output) && inside(releaseRoot, executable), '验收目录与程序都应位于 artifacts 下。');
assert.equal(path.basename(executable), 'Visual Novel Studio.exe');
assert.ok(process.argv.slice(2).every(arg => arg === '--portable'), '仅支持 --portable 参数。');
const portable = process.argv.includes('--portable');
const version = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8')).version;
const canonicalRelease = await fs.realpath(releaseRoot), canonicalExe = await fs.realpath(executable);
assert.ok(inside(canonicalRelease, canonicalExe), '程序链接超出验收目录。');
const parent = await fs.realpath(path.dirname(output));
assert.ok(parent.toLowerCase() === canonicalRelease.toLowerCase() || inside(canonicalRelease, parent), '输出位置超出验收目录。');
assert.ok(!inside(path.dirname(canonicalExe), path.join(parent, path.basename(output))), '截图与工程需放在程序目录之外。');
await fs.mkdir(output);
const environment = await verificationEnvironment(path.join(output, 'isolated'));
const evidence = path.join(output, 'evidence'), projects = path.join(output, 'projects');
const profile = portable ? path.join(path.dirname(executable), 'data') : path.join(output, 'profile');
const documents = path.join(profile, 'documents');
const marker = '这是发布验收对白' + randomUUID().slice(0, 8) + '。';
const name = (portable ? '便携包' : '安装包') + '发布验收_' + randomUUID().slice(0, 8);
const checks: string[] = [], errors: string[] = [], events: RuntimeEvent[] = [], blockedRequests: string[] = [];
const processes: { pid?: number; exited: boolean; code?: number | null }[] = [];
const report: Record<string, unknown> = {
  status: 'running', version, portable, output, executable, profile, marker, checks, errors, blockedRequests, processes,
  externalApiCalled: false, cleanupTargets: [projects, path.join(output, 'isolated')],
  limits: ['使用解压后的程序、隔离配置和新建工程。', '检查 Godot 试玩状态与剧情内容，截图仅记录编辑器。'],
};
let application: ElectronApplication | undefined, page: Page | undefined, phase = 'package identity';
let ownedChild: ChildProcess | undefined, closing: Promise<void> | undefined;
const projectFile = path.join(projects, 'project.vns.json');
let saved: Project, projectHash: string;
const observed = new WeakSet<Page>();
const persist = () => fs.writeFile(path.join(output, 'report.json'), JSON.stringify({ ...report, phase }, null, 2));
const allowedUrl = (value: string) => {
  try {
    const url = new URL(value);
    return ['file:', 'studio-asset:', 'data:', 'blob:', 'about:', 'devtools:', 'chrome-devtools:'].includes(url.protocol)
      || ['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol) && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  } catch { return false; }
};
const observe = (window: Page) => {
  if (observed.has(window)) return;
  observed.add(window); window.on('pageerror', error => errors.push(error.message));
  window.on('console', message => { if (message.type() === 'error') errors.push('console: ' + message.text()); });
};
async function launch() {
  application = await electron.launch({ executablePath: executable, cwd: path.dirname(executable),
    args: portable ? [] : ['--user-data-dir=' + profile], env: environment, timeout: 120_000 });
  // Cache the owned process before Playwright disposes its implementation map.
  // application.process() after context.close() can no longer resolve _object.
  ownedChild = application.process();
  const processRecord = { pid: ownedChild.pid, exited: false } as typeof processes[number];
  processes.push(processRecord);
  ownedChild.once('exit', code => { processRecord.exited = true; processRecord.code = code; });
  application.on('window', observe); for (const window of application.windows()) observe(window);
  // tsx keepNames may serialize nested function bindings with __name. Install
  // the identity helper using a raw string, before any transferred function.
  await application.evaluate('globalThis.__name = value => value');
  await application.context().addInitScript('globalThis.__name = value => value');
  // Also cover Electron net.fetch; browser routing alone cannot intercept it.
  await application.evaluate(({ app, session, dialog, shell }, input) => {
    app.setPath('documents', input.documents);
    shell.openPath = async () => '';
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: input.projectFile });
    const local = (value: string) => {
      try { const url = new URL(value); return ['file:', 'studio-asset:', 'data:', 'blob:', 'about:', 'devtools:', 'chrome-devtools:'].includes(url.protocol)
        || ['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol) && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname); } catch { return false; }
    };
    (globalThis as any).__releaseBlockedRequests = [];
    session.defaultSession.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (details, callback) => {
      const cancel = !local(details.url); if (cancel) (globalThis as any).__releaseBlockedRequests.push(details.url); callback({ cancel });
    });
  }, { documents, projectFile });
  await fs.mkdir(documents, { recursive: true });
  await application.context().route('**/*', route => {
    if (allowedUrl(route.request().url())) return route.continue();
    blockedRequests.push(route.request().url()); return route.abort('blockedbyclient');
  });
  const actual = await application.evaluate(({ app }) => ({ version: app.getVersion(), packaged: app.isPackaged, profile: app.getPath('userData') }));
  assert.equal(actual.packaged, true); assert.equal(actual.version, version);
  assert.equal(path.resolve(actual.profile).toLowerCase(), profile.toLowerCase());
  assert.ok(inside(canonicalRelease, await fs.realpath(profile)), 'Resolved profile escapes this release round.');
  report.actual = actual;
  page = await application.firstWindow({ timeout: 120_000 }); observe(page);
  await page.evaluate('globalThis.__name = value => value');
  await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
  await expect(page.locator('.project-browser')).toBeVisible({ timeout: 120_000 });
}
async function close() {
  if (closing) return closing;
  if (!application) return;
  const current = application, child = ownedChild, context = current.context();
  // Detach once, so a failed close cannot re-enter a disposed app in finally.
  application = undefined; page = undefined; ownedChild = undefined;
  closing = (async () => {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    blockedRequests.push(...await current.evaluate(() => (globalThis as any).__releaseBlockedRequests ?? []).catch(() => []));
    await current.evaluate(async ({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows()[0];
      if (window && !window.isDestroyed()) await window.webContents.executeJavaScript('window.studio?.controlPreview?.("stop")');
    }).catch(error => { errors.push('preview shutdown: ' + String(error)); });
    await current.evaluate(({ BrowserWindow }) => { for (const window of BrowserWindow.getAllWindows()) window.destroy(); }).catch(() => undefined);
    try { await context.close(); }
    catch (error) { if (child.exitCode === null && child.signalCode === null) { child.kill(); errors.push('context shutdown: ' + String(error)); } }
    if (child.exitCode === null && child.signalCode === null) await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => { child.removeListener('exit', exited); reject(new Error('Owned Electron did not exit within 30 seconds.')); }, 30_000);
      const exited = () => { clearTimeout(timer); resolve(); }; child.once('exit', exited);
      if (child.exitCode !== null || child.signalCode !== null) { child.removeListener('exit', exited); exited(); }
    });
    assert.ok(child.exitCode !== null || child.signalCode !== null, 'Owned Electron must finish before restart or cleanup.');
  })();
  try { await closing; } finally { closing = undefined; }
}
async function qaImage(source: string, destination: string) {
  const image = await application!.evaluate(({ nativeImage }, source) => {
    const original = nativeImage.createFromPath(source), size = original.getSize();
    if (original.isEmpty()) throw new Error('Empty QA image: ' + source);
    const ratio = Math.min(1, 1280 / Math.max(size.width, size.height));
    const reduced = original.resize({ width: Math.max(1, Math.round(size.width * ratio)), height: Math.max(1, Math.round(size.height * ratio)), quality: 'good' });
    return { dimensions: reduced.getSize(), png: reduced.toPNG().toString('base64') };
  }, source);
  assert.ok(Math.max(image.dimensions.width, image.dimensions.height) <= 1280);
  await fs.writeFile(destination, Buffer.from(image.png, 'base64'));
}
async function capture(label: string) {
  const full = path.join(evidence, label + '.png'), qa = path.join(evidence, label + '-qa.png');
  await page!.screenshot({ path: full }); await qaImage(full, qa);
}
const readSaved = () => savedProject(projectFile);
try {
  await fs.mkdir(evidence); await fs.mkdir(projects);
  const binaries = await packagedBinaries(path.dirname(executable));
  assert.deepEqual(binaries, await packagedBinaries(path.join(root, 'release/win-unpacked')));
  report.binaries = binaries;
  const portableMarker = path.join(path.dirname(executable), 'portable.json');
  if (portable) {
    const metadata = JSON.parse(await fs.readFile(portableMarker, 'utf8'));
    assert.equal(metadata.version, version); assert.equal(metadata.dataDirectory, 'data');
    await assert.rejects(fs.lstat(profile), (error: NodeJS.ErrnoException) => error.code === 'ENOENT', 'Portable data must be fresh.');
  } else await assert.rejects(fs.lstat(portableMarker), (error: NodeJS.ErrnoException) => error.code === 'ENOENT', '安装包不应包含便携版标记。');
  report.cleanupTargets = [projects, profile, path.join(output, 'isolated')];
  phase = '首次启动'; await launch();
  checks.push(portable ? '便携包使用程序旁新建的 data 目录。' : '安装包使用隔离的用户目录，版本与当前工程一致。');
  phase = '创建空白工程';
  const hub = page!.getByRole('main', { name: '项目窗口', exact: true });
  await hub.getByRole('navigation', { name: '项目操作' }).getByRole('button', { name: '新建项目', exact: true }).click();
  await hub.getByLabel('新项目名称', { exact: true }).fill(name);
  await hub.getByRole('group', { name: '选择项目模板' }).getByRole('button', { name: /^空白项目/ }).click();
  await hub.getByRole('button', { name: '创建草稿', exact: true }).click();
  await expect(page!.locator('.project-title strong')).toHaveText(name, { timeout: 120_000 });
  await openStoryMode(page!, 'script');
  const originalLine = '这是修改前的对白。';
  await page!.getByLabel('第1行对白', { exact: true }).fill(originalLine);
  await saveWorkbenchProject(page!, 60_000);
  assert.ok(inside(await fs.realpath(projects), await fs.realpath(projectFile)), '工程路径超出验收目录。');
  const original = await readSaved(); assert.equal(original.name, name);
  assert.ok(original.nodes.some(node => node.kind === 'passage' && node.lines[0]?.text === originalLine));
  report.projectFile = projectFile;
  checks.push('从空白项目创建草稿，编辑第一行对白并首次保存。');
  phase = '编辑并保存'; await openStoryMode(page!, 'text');
  const source = page!.getByLabel('中文文本剧本', { exact: true });
  const originalText = await source.inputValue(); assert.ok(originalText.includes(originalLine));
  await source.fill(originalText.replace(originalLine, marker));
  await expect(workbenchSaveState(page!)).toHaveAttribute('data-unsaved', 'true');
  await page!.getByRole('button', { name: '应用到项目', exact: true }).click();
  await expect(workbenchSaveState(page!)).toHaveAttribute('data-unsaved', 'true');
  await saveWorkbenchProject(page!, 60_000);
  const changedText = await source.inputValue(); assert.ok(changedText.includes(marker));
  saved = await readSaved(); assert.equal(saved.id, original.id);
  assert.ok(saved.nodes.some(node => node.kind === 'passage' && node.lines[0]?.text === marker));
  assert.ok(saved.scriptText?.content.includes(marker)); report.projectId = saved.id; projectHash = await digest(projectFile);
  await capture('saved-project'); checks.push('中文文本修改写入剧情与文本，保存状态恢复为已保存。');
  phase = '完整重启'; const savedId = saved.id; await close(); await launch();
  await openSavedProject(page!, projectFile);
  await expect(page!.locator('.project-title strong')).toHaveText(name, { timeout: 60_000 });
  await openStoryMode(page!, 'text'); await expect(page!.getByRole('textbox', { name: '中文文本剧本', exact: true })).toHaveValue(changedText);
  await expectWorkbenchSaved(page!); saved = await readSaved(); assert.equal(saved.id, savedId); assert.equal(await digest(projectFile), projectHash);
  await capture('reopened-project'); checks.push('完整退出并重启同一发布二进制，从最近项目打开；身份、完整改稿和干净保存状态保持。');
  phase = 'Godot 试玩';
  const existing = new Set(await fs.readdir(environment.TEMP));
  await page!.evaluate(() => { (window as any).__releaseEvents = []; window.studio!.onRuntimeEvent(event => (window as any).__releaseEvents.push(event)); });
  await page!.getByRole('button', { name: '试玩', exact: true }).click();
  await expect(page!.locator('.play-workspace')).toHaveAttribute('data-preview-state', 'running', { timeout: 120_000 });
  await expect.poll(() => page!.evaluate(() => (window as any).__releaseEvents.some((event: RuntimeEvent) =>
    event.kind === 'preview' && event.engine === 'godot' && event.phase === 'running' && event.sessionId)), { timeout: 60_000 }).toBe(true);
  events.push(...await page!.evaluate(() => (window as any).__releaseEvents as RuntimeEvent[]));
  const running = events.find(event => event.kind === 'preview' && event.engine === 'godot' && event.phase === 'running' && event.sessionId);
  assert.ok(running?.sessionId);
  const previews = (await fs.readdir(environment.TEMP, { withFileTypes: true })).filter(entry =>
    entry.isDirectory() && !existing.has(entry.name) && entry.name.startsWith('vns-godot-'));
  assert.equal(previews.length, 1, '应仅生成一个 Godot 试玩工程。');
  const story = await fs.readFile(path.join(environment.TEMP, previews[0].name, 'story.json'), 'utf8');
  assert.ok(story.includes(marker), 'Godot 试玩未包含修改后的对白。');
  report.runtime = { engine: running.engine, sessionId: running.sessionId };
  await capture('godot-preview'); checks.push('Godot 试玩进入运行状态，生成的剧情包含重开后的最新对白。');
  phase = '停止试玩'; await page!.locator('.play-workspace').getByRole('button', { name: '停止试玩（Shift+F5）', exact: true }).click();
  await expect(page!.locator('.play-workspace')).toHaveCount(0);
  await expect(page!.getByRole('button', { name: '试玩', exact: true })).toBeEnabled({ timeout: 60_000 });
  await page!.evaluate(() => window.studio!.controlPreview!('stop'));
  events.splice(0, events.length, ...await page!.evaluate(() => (window as any).__releaseEvents as RuntimeEvent[]));
  assert.ok(!events.some(event => event.phase === 'failed' || event.diagnostics?.some(item => item.severity === 'error')));
  await expectWorkbenchSaved(page!); checks.push('停止试玩后编辑状态恢复，未出现失败或错误诊断。');
  await close(); assert.equal(await digest(projectFile), projectHash); report.savedProjectSha256 = projectHash;
  assert.deepEqual(errors, []); assert.deepEqual(blockedRequests, []); assert.ok(processes.every(item => item.exited));
  report.status = 'passed'; phase = 'complete';
} catch (error) {
  report.status = 'failed'; report.failure = String(error); process.exitCode = 1;
  if (page) {
    await capture('failure').catch(captureError => { report.captureFailure = String(captureError); });
    events.splice(0, events.length, ...await page.evaluate(() => (window as any).__releaseEvents ?? []).catch(() => []));
  }
} finally {
  await close().catch(error => { report.status = 'failed'; report.closeFailure = String(error); process.exitCode = 1; });
  await fs.writeFile(path.join(output, 'events.json'), JSON.stringify(events, null, 2));
  report.eventsFile = path.join(output, 'events.json'); await persist();
  console.log(JSON.stringify({ status: report.status, portable, output, checks: checks.length, report: path.join(output, 'report.json') }, null, 2));
}
