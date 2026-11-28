import assert from 'node:assert/strict';
import { openExtensionDisclosure } from './lib/extension-disclosure';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BrowserWindow, OpenDialogOptions } from 'electron';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import type { ExtensionMetadata } from '../src/core/extension-authoring';
import { packageContents, type ExtensionSource } from '../src/core/extension-package';
import { pageName } from '../src/core/extension-pages';
import { shippedExtensionOrigins } from '../src/core/extension-provenance';
import type { ExtensionOrigin } from '../src/core/extension-state';
import { assetFiles, effectiveUiComponents, type Project } from '../src/core/model';
import { readExtensionFolder } from '../src/desktop/extension-library';
import { parseProject } from '../src/desktop/project-store';
import { installedExecutable, launchDesktopFixture } from './lib/desktop-fixture';
import {
  containedStoragePath, createStorageFixture, storageDigest, storageHash, storageIds, storageImageSize,
  storageMetadata, storageNames, storageNarrative, storageTreeHashes,
} from './lib/extension-storage-fixture';

if (installedExecutable) throw new Error('开发副本验收只使用统一构建后的隔离源码开发版。');
const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const parent = path.join(root, 'artifacts/extension-development-2026-11-25/editor');
await fs.mkdir(parent, { recursive: true });
const output = await fs.mkdtemp(path.join(parent, 'run-'));
assert.equal((await fs.realpath(output)).toLowerCase(), output.toLowerCase());
assert.equal(path.dirname(output).toLowerCase(), parent.toLowerCase());
const scratch = path.join(output, 'scratch'), profile = path.join(scratch, 'profile');
const contentRoot = path.join(scratch, 'content-root');
const developmentParent = path.join(scratch, '独立开发副本的保存位置-含中文和空格');
const draftParent = path.join(scratch, '保留当前作品草稿的另一个独立位置');
const copyFolderName = `${storageMetadata.id}-${storageMetadata.version}-dev`;
const copyDirectory = path.join(developmentParent, copyFolderName), copyFile = path.join(copyDirectory, 'project.vns.json');
const packages = path.join(scratch, 'new-packages');
const previousEnvironment = { content: process.env.VNS_CONTENT_ROOT, test: process.env.VNS_TEST_ROOT };
const checks: { name: string; durationMs: number }[] = [], screenshots: string[] = [], rendererErrors: string[] = [];
const renderers = new Set<string>(), evidence: Record<string, unknown> = {}, electronLog: string[] = [];
type ProcessRecord = { pid?: number; exited: boolean; forced?: boolean; normalMainClose?: boolean; exitCode?: number | null; signalCode?: string | null };
type NativeCall = { title?: string; properties?: OpenDialogOptions['properties']; canceled: boolean; files: string[]; ownerId?: number; ownerUrl?: string };
const processes: ProcessRecord[] = [];
const productSources = [
  'src/core/bridge.ts', 'src/core/extension-development.ts', 'src/core/extension-provenance.ts', 'src/core/extension-window.ts',
  'src/desktop/extension-development.ts', 'src/desktop/extension-library.ts', 'src/desktop/extension-window.ts', 'src/desktop/main.ts', 'src/desktop/preload.ts',
  'src/renderer/App.tsx', 'src/renderer/main.tsx', 'src/renderer/ExtensionWindow.tsx', 'src/renderer/ExtensionAuthor.tsx',
  'src/renderer/ExtensionDevelopmentDialog.tsx', 'src/renderer/ExtensionManager.tsx', 'src/renderer/extension-development.css', 'src/renderer/extensions.css',
  'scripts/verify-extension-development-editor.ts', 'scripts/lib/extension-storage-fixture.ts', 'scripts/lib/desktop-fixture.ts',
];
const revisionMetadata = {
  ...storageMetadata, name: '开发副本验收 · 修改后的页面与蓝图', version: '1.1.0',
  author: '开发副本验收 · 修改者', license: '本机合成素材，仅用于修改与再次分享验收',
} satisfies ExtensionMetadata;
const revisedControlName = '开发副本验收 · 已保存的页面文字';
const revisedText = '这段文字来自独立开发副本，新版本保留原作者和许可。';
let app: ElectronApplication | undefined, page: Page | undefined, extensionPage: Page | undefined, currentFile = '', phase = '准备隔离夹具', failure = '';
let ownedProcess: ReturnType<ElectronApplication['process']> | undefined;
const observedExtensionPages = new WeakSet<Page>();
let fixture: Awaited<ReturnType<typeof createStorageFixture>>, cachedDirectory = '', textId = '';
let sourceHashes: Record<string, string>, cachedHashes: Record<string, string>, authorHashes: Record<string, string>;
let recipientBytes: Buffer, originalImage: Buffer, savedCopy: Project, revision: ExtensionSource, revisionFolder = '';

const button = (scope: Page | Locator, name: string) => scope.getByRole('button', { name, exact: true });
const manager = () => extensionPage!.getByRole('dialog', { name: '扩展', exact: true });
const details = () => manager().getByRole('region', { name: '扩展详情', exact: true });
const development = () => extensionPage!.getByRole('dialog', { name: '创建开发副本', exact: true });
const read = async (file = currentFile) => parseProject(JSON.parse(await fs.readFile(containedStoragePath(scratch, file), 'utf8'))).project;
const absent = async (file: string) => assert.rejects(fs.lstat(containedStoragePath(scratch, file)), { code: 'ENOENT' });
const originalOrigin = (): ExtensionOrigin => ({ id: storageMetadata.id, name: storageMetadata.name, version: storageMetadata.version, author: storageMetadata.author, license: storageMetadata.license });
const revisionOrigin = (): ExtensionOrigin => ({ id: revisionMetadata.id, name: revisionMetadata.name, version: revisionMetadata.version, author: revisionMetadata.author, license: revisionMetadata.license });
const originKey = (origin: ExtensionOrigin) => JSON.stringify([origin.id, origin.name, origin.version, origin.author, origin.license]);
const assertOrigin = (origins: readonly ExtensionOrigin[], expected: ExtensionOrigin) => assert.ok(origins.some(origin => originKey(origin) === originKey(expected)), '缺少完整来源署名：' + originKey(expected));

async function fingerprints(files: readonly string[]) {
  return Promise.all([...new Set(files)].map(async file => ({ file, sha256: await storageDigest(path.join(root, file)) })));
}

async function builtFiles() {
  const html = await fs.readFile(path.join(root, 'dist/index.html'), 'utf8');
  const files = ['dist/index.html', 'dist-desktop/main.cjs', 'dist-desktop/preload.cjs',
    ...[...html.matchAll(/(?:src|href)="(\.\/assets\/[^"?#]+\.(?:js|css))"/g)].map(match => 'dist/' + match[1].slice(2))];
  assert.ok(files.some(file => file.startsWith('dist/assets/') && file.endsWith('.js')), '先完成统一源码构建，再运行本脚本。');
  return fingerprints(files);
}

async function shot(name: string, surface = page!) {
  await surface.evaluate(async () => { await document.fonts.ready; await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))); });
  const file = name + '.png'; await surface.screenshot({ path: path.join(output, file) }); screenshots.push(file);
}

async function check(name: string, work: () => Promise<void>) {
  phase = name; const started = Date.now(); await work(); checks.push({ name, durationMs: Date.now() - started });
  await fs.writeFile(path.join(output, 'progress.json'), JSON.stringify({ phase, checks, screenshots, evidence }, null, 2));
  console.log('通过：' + name);
}

async function openEditor(file: string, userData = profile) {
  currentFile = containedStoragePath(scratch, file); containedStoragePath(scratch, userData);
  app = await launchDesktopFixture({ root, profile: userData, projectFile: currentFile, devUrl: '', confirmClose: true });
  ownedProcess = app.process();
  processes.push({ pid: ownedProcess.pid, exited: false });
  electronLog.push(`\nElectron ${ownedProcess.pid}: ${currentFile}\n`);
  ownedProcess.stdout?.on('data', bytes => electronLog.push(String(bytes))); ownedProcess.stderr?.on('data', bytes => electronLog.push(String(bytes)));
  page = await app.firstWindow(); page.setDefaultTimeout(15_000); page.on('pageerror', error => rendererErrors.push(error.message));
  await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0]; if (window.isMaximized()) window.unmaximize();
    window.setMinimumSize(480, 640); window.setContentSize(1600, 1000); window.webContents.setBackgroundThrottling(false);
  });
  await expect(page.locator('.project-title strong')).toHaveText((await read()).name, { timeout: 45_000 });
  assert.equal(path.resolve(fileURLToPath(page.url())), path.join(root, 'dist/index.html'));
  for (const source of await page.locator('script[type="module"][src]').evaluateAll(nodes => nodes.map(node => (node as HTMLScriptElement).src))) renderers.add(path.posix.basename(source));
  await page.evaluate('globalThis.__name = value => value');
}

async function closeEditor(fallback = false) {
  if (!app) return;
  const owned = app, child = ownedProcess;
  assert.ok(child);
  const record = processes.find(item => item.pid === child.pid)!;
  app = undefined; page = undefined; extensionPage = undefined;
  const exited = () => child.exitCode !== null || child.signalCode !== null;
  try {
    if (!fallback) assert.equal(exited(), false, '正常关闭验收开始时，主编辑器进程必须仍在运行。');
    if (!exited()) {
      if (fallback) await owned.close();
      else await owned.evaluate(({ BrowserWindow }) => {
        const editor = BrowserWindow.getAllWindows().find(window => !window.webContents.getURL().endsWith('#extensions'));
        if (!editor) throw new Error('主编辑器已退出，无法验收正常关闭。');
        setImmediate(() => editor.close());
      });
      await expect.poll(exited, { timeout: 30_000 }).toBe(true);
    }
    if (!fallback) { assert.equal(child.exitCode, 0, '主窗口正常关闭应以0退出。'); record.normalMainClose = true; }
  }
  catch (error) {
    if (!exited()) { record.forced = true; child.kill(); await expect.poll(exited, { timeout: 15_000 }).toBe(true); }
    throw error;
  } finally { record.exited = exited(); record.exitCode = child.exitCode; record.signalCode = child.signalCode; }
}

async function choose(file?: string) {
  if (file) containedStoragePath(scratch, file);
  await app!.evaluate(({ dialog }, selected) => {
    const target = globalThis as typeof globalThis & { __developmentOpenDialog?: { selected: string; calls: NativeCall[] } };
    const probe = target.__developmentOpenDialog ??= { selected: '', calls: [] }; probe.selected = selected;
    dialog.showOpenDialog = async (...parameters: unknown[]) => {
      const options = parameters.at(-1) as OpenDialogOptions, selected = target.__developmentOpenDialog!.selected;
      const owner = parameters.length > 1 ? parameters[0] as BrowserWindow | undefined : undefined;
      const result = { canceled: !selected, filePaths: selected ? [selected] : [] };
      target.__developmentOpenDialog!.calls.push({ title: options.title, properties: options.properties, canceled: result.canceled, files: result.filePaths, ownerId: owner?.id, ownerUrl: owner?.webContents.getURL() });
      return result;
    };
  }, file ?? '');
}

async function nativeCalls() {
  return app!.evaluate(() => (globalThis as typeof globalThis & { __developmentOpenDialog?: { calls: NativeCall[] } }).__developmentOpenDialog?.calls ?? []);
}

async function currentState() {
  const session = await page!.evaluate(() => window.studio!.getInitial());
  const preferences = await fs.readFile(path.join(profile, 'workspace.json')).then(storageHash, error => { if (error.code === 'ENOENT') return null; throw error; });
  return { projectId: session.project.id, path: session.path, title: await page!.locator('.project-title strong').innerText(), preferences };
}

async function untouched() {
  assert.deepEqual(await fs.readFile(fixture.recipientFile), recipientBytes, '创建和编辑开发副本不能改写当前接收作品。');
  assert.deepEqual(await storageTreeHashes(fixture.folder), sourceHashes, '创建、编辑和再次制作不能改写来源发行包。');
  assert.deepEqual(await storageTreeHashes(cachedDirectory), cachedHashes, '共享包原件不能跟随副本修改。');
  assert.deepEqual(await storageTreeHashes(path.dirname(fixture.authorFile)), authorHashes, '来源作者工程及素材不能被改写。');
}

async function openManager() {
  if (extensionPage?.isClosed()) extensionPage = undefined;
  extensionPage ??= app!.windows().find(candidate => !candidate.isClosed() && new URL(candidate.url()).hash === '#extensions');
  if (!extensionPage) {
    const opened = app!.waitForEvent('window', { timeout: 30_000 });
    await button(page!, '扩展').click(); extensionPage = await opened;
  }
  const selected = extensionPage;
  selected.setDefaultTimeout(15_000);
  await expect.poll(() => new URL(selected.url()).hash, { timeout: 30_000 }).toBe('#extensions');
  await selected.waitForLoadState('domcontentloaded');
  assert.equal(path.resolve(fileURLToPath(selected.url())), path.join(root, 'dist/index.html'));
  if (!observedExtensionPages.has(selected)) {
    observedExtensionPages.add(selected); selected.on('pageerror', error => rendererErrors.push('扩展窗口：' + error.message));
    selected.on('close', () => { if (extensionPage === selected) extensionPage = undefined; });
    for (const source of await selected.locator('script[type="module"][src]').evaluateAll(nodes => nodes.map(node => (node as HTMLScriptElement).src))) renderers.add(path.posix.basename(source));
    await selected.evaluate('globalThis.__name = value => value');
  }
  await selected.bringToFront();
  await expect(manager()).toBeVisible();
}

async function closeManager() {
  const owned = extensionPage;
  if (!owned || owned.isClosed()) { extensionPage = undefined; return; }
  await Promise.all([owned.waitForEvent('close', { timeout: 15_000 }), button(manager(), '关闭扩展').click()]);
  if (extensionPage === owned) extensionPage = undefined;
}

async function sizeExtension(width: number, height: number, minimum = [640, 480]) {
  await app!.evaluate(({ BrowserWindow }, requested) => {
    const window = BrowserWindow.getAllWindows().find(candidate => candidate.webContents.getURL() === requested.url);
    if (!window) throw new Error('扩展验收窗口已关闭。');
    if (window.isMaximized()) window.unmaximize();
    window.setMinimumSize(requested.minimum[0], requested.minimum[1]); window.setContentSize(requested.width, requested.height);
  }, { url: extensionPage!.url(), width, height, minimum });
}

async function openDevelopment() {
  await openManager(); await expect(details()).toBeVisible();
  await openExtensionDisclosure(details(), '开发者选项');
  await button(details(), '创建开发副本…').click(); await expect(development()).toBeVisible();
  await expect(button(development(), '选择位置并创建')).toBeEnabled();
}

async function startCreation(directory?: string) {
  await choose(directory); const count = (await nativeCalls()).length;
  await button(development(), '选择位置并创建').click();
  await expect.poll(async () => (await nativeCalls()).length).toBe(count + 1);
  const call = (await nativeCalls()).at(-1)!;
  assert.match(call.title ?? '', /选择开发副本的保存位置/); assert.ok(call.properties?.includes('openDirectory'));
  assert.equal(call.ownerUrl, extensionPage!.url(), '开发副本原生选择器应归属扩展独立窗口。');
  assert.equal(call.canceled, !directory); assert.deepEqual(call.files, directory ? [directory] : []);
}

async function closeDevelopment(name = '取消') {
  await button(development(), name).click(); await expect(development()).toBeHidden();
  await expect(manager()).toBeVisible(); await expect(button(details(), '创建开发副本…')).toBeFocused();
}

async function developmentLayout() {
  const layout = await development().evaluate(element => {
    const box = element.getBoundingClientRect(), footer = element.querySelector('footer')!.getBoundingClientRect();
    const overflow = [...element.querySelectorAll('.extension-development-content, dd, p, footer')].filter(node => node.scrollWidth > node.clientWidth + 1).map(node => node.className || node.tagName);
    return { viewport: { width: innerWidth, height: innerHeight }, box: { left: box.left, top: box.top, right: box.right, bottom: box.bottom }, footer: { top: footer.top, bottom: footer.bottom }, overflow };
  });
  assert.equal(layout.viewport.width, 500); assert.ok(layout.box.left >= 0 && layout.box.top >= 0);
  assert.ok(layout.box.right <= layout.viewport.width && layout.box.bottom <= layout.viewport.height);
  assert.ok(layout.footer.top >= 0 && layout.footer.bottom <= layout.viewport.height); assert.deepEqual(layout.overflow, []);
  return layout;
}

function completeContents(project: Project) {
  const contents: Record<string, unknown> = { ...structuredClone(project) };
  for (const field of ['id', 'name', 'schemaVersion', 'assets', 'extensions', 'exportSettings']) delete contents[field];
  return contents;
}

async function validateCopy(file: string) {
  const project = await read(file), directory = containedStoragePath(scratch, path.dirname(file));
  assert.match(project.id, /^dev_[0-9a-f]{32}$/); assert.notEqual(project.id, fixture.source.project.id);
  assert.equal(project.name, storageMetadata.name + '（开发副本）'); assert.ok(project.schemaVersion >= fixture.source.project.schemaVersion);
  assert.deepEqual(completeContents(project), completeContents(fixture.source.project), '完整普通工程的剧情、页面、蓝图和其他设置必须保留。');
  assert.deepEqual(storageNarrative(project), storageNarrative(fixture.source.project));
  assert.equal(project.exportSettings, undefined); assert.equal(project.extensions?.installed.length ?? 0, 0); assert.equal(project.extensions?.adoptions.length ?? 0, 0);
  assertOrigin(shippedExtensionOrigins(project), originalOrigin()); await absent(path.join(directory, 'extension.vns.json'));
  const assetHashes: Record<string, string> = {};
  assert.equal(project.assets.length, fixture.source.project.assets.length);
  for (const sourceAsset of fixture.source.project.assets) {
    const local = project.assets.find(asset => asset.id === sourceAsset.id); assert.ok(local);
    const metadata = (asset: typeof local) => {
      const value: Record<string, unknown> = { ...asset };
      for (const key of ['path', 'sourcePath', 'externalPath', 'externalFiles']) delete value[key];
      return value;
    };
    assert.deepEqual(metadata(local), metadata(sourceAsset)); assert.equal(local.sourcePath, undefined); assert.equal(local.externalPath, undefined); assert.equal(local.externalFiles, undefined);
    const originals = assetFiles(sourceAsset), locals = assetFiles(local); assert.equal(locals.length, originals.length);
    for (const [index, relative] of locals.entries()) {
      assert.match(relative, /^assets\/[0-9a-f]{64}\.[a-z0-9]+$/);
      const manifest = fixture.source.manifest.files.find(item => item.path === originals[index]); assert.ok(manifest);
      const localFile = containedStoragePath(directory, path.join(directory, relative));
      assert.equal((await fs.realpath(localFile)).toLowerCase(), localFile.toLowerCase());
      assetHashes[relative] = await storageDigest(localFile); assert.equal(assetHashes[relative], manifest.sha256);
    }
  }
  const notes = await fs.readFile(path.join(directory, '开发说明.md'), 'utf8');
  for (const value of [storageMetadata.id, storageMetadata.name, storageMetadata.version, storageMetadata.author, storageMetadata.license, '制作扩展', '高级设置']) assert.ok(notes.includes(value));
  assert.match(notes, /不含发行清单/); assert.match(notes, /不支持自动挂载、热更新或同步/);
  const tree = await storageTreeHashes(directory);
  assert.deepEqual(Object.keys(tree).sort(), [...Object.keys(assetHashes), 'project.vns.json', '开发说明.md'].sort());
  return { project, file, directory, hashes: tree, assetHashes, origins: shippedExtensionOrigins(project) };
}

async function selectText(componentId: string) {
  await page!.bringToFront();
  await page!.locator('[data-workspace-tab="ui"]').click();
  await page!.getByLabel('界面编辑模式', { exact: true }).getByRole('button', { name: '设计', exact: true }).click();
  await page!.getByLabel('设计页面', { exact: true }).selectOption('say');
  await page!.locator(`[data-hierarchy-id="${componentId}"] .ui-hierarchy-caption`).click();
  return page!.getByRole('textbox', { name: '控件显示名称', exact: true });
}

async function picture(name: string) {
  await closeManager();
  await page!.locator('[data-workspace-tab="assets"]').click();
  const browser = page!.locator('.content-workspace[aria-label="资源管理器"]'); await expect(browser).toBeVisible();
  await browser.getByLabel('资源显示范围', { exact: true }).selectOption('folder');
  await browser.getByLabel('搜索资源和蓝图', { exact: true }).fill('');
  await browser.locator('.content-tree').getByRole('button', { name: /^项目资源/ }).click();
  await browser.getByLabel('资源显示范围', { exact: true }).selectOption('all');
  await browser.locator(`[data-content-key="asset:${storageIds.asset}"]`).dblclick();
  const dialog = page!.getByRole('dialog', { name: '资源详情 ' + storageNames.asset, exact: true }); await expect(dialog).toBeVisible();
  const image = dialog.locator('.resource-preview-media img');
  await expect(image).toHaveJSProperty('naturalWidth', storageImageSize.width); await expect(image).toHaveJSProperty('naturalHeight', storageImageSize.height);
  const asset = (await read()).assets.find(item => item.id === storageIds.asset); assert.ok(asset);
  const bytes = await page!.evaluate(async relative => {
    const response = await fetch(window.studio!.assetUrl(relative)); if (!response.ok) throw new Error('副本素材读取失败：' + response.status);
    return Array.from(new Uint8Array(await response.arrayBuffer()));
  }, asset.path);
  assert.equal(storageHash(Buffer.from(bytes)), storageHash(originalImage));
  evidence[name] = { path: asset.path, sha256: storageHash(Buffer.from(bytes)), width: storageImageSize.width, height: storageImageSize.height };
  await shot(name); await button(dialog, '关闭资源预览').click();
}

async function assertSavedRevision() {
  const project = await read(copyFile), text = effectiveUiComponents(project.ui).find(component => component.id === storageIds.text); assert.ok(text);
  assert.equal(text.name, revisedControlName); assert.equal(text.text, revisedText); assertOrigin(shippedExtensionOrigins(project), originalOrigin());
  return project;
}

try {
  await fs.mkdir(path.join(contentRoot, 'extensions'), { recursive: true }); await fs.mkdir(path.join(contentRoot, 'templates'));
  for (const directory of [developmentParent, draftParent, packages]) await fs.mkdir(directory);
  process.env.VNS_CONTENT_ROOT = contentRoot; delete process.env.VNS_TEST_ROOT;
  evidence.build = await builtFiles(); evidence.productSources = await fingerprints(productSources);
  evidence.scope = { editor: '统一构建后的源码开发版', fixture: '本轮合成工程、PNG、独立profile与空内容根', runtime: '本脚本不运行Ren’Py或付费AI' };
  fixture = await createStorageFixture(scratch); sourceHashes = await storageTreeHashes(fixture.folder);
  authorHashes = await storageTreeHashes(path.dirname(fixture.authorFile)); originalImage = await fs.readFile(fixture.authorImage);
  await openEditor(fixture.recipientFile);

  await check('实际导入采用、原生取消和Esc均保留当前作品与焦点', async () => {
    await openManager(); await choose(path.join(fixture.folder, 'extension.vns.json')); await button(manager(), '选择本地扩展…').click();
    await expect(button(manager(), '选择本地扩展…')).toBeEnabled(); await manager().locator(`[data-extension-id="${storageMetadata.id}"]`).click();
    await button(manager(), '添加到项目').click();
    const review = manager().getByRole('region', { name: '影响预览', exact: true }); await expect(review).toBeVisible();
    await button(review, '确认添加').click(); await expect(review).toBeHidden();
    const offered = fixture.source.manifest.provides.find(item => item.kind === 'page' && item.slot === 'say'); assert.ok(offered);
    await button(manager().locator(`[data-extension-resource="${offered.id}"]`), '用作' + pageName('say')).click();
    await expect(review).toBeVisible(); await button(review, '确认采用').click(); await expect(review).toBeHidden();
    const installed = (await read()).extensions?.installed.find(item => item.id === storageMetadata.id); assert.ok(installed);
    const installedPage = installed.resources.find(resource => resource.kind === 'page' && resource.id === offered.id); assert.ok(installedPage?.kind === 'page');
    textId = installedPage.baseline.components.find(component => component.name === storageNames.text)?.id ?? ''; assert.ok(textId); recipientBytes = await fs.readFile(fixture.recipientFile);
    cachedDirectory = path.join(profile, 'extensions', storageHash(storageMetadata.id + '@' + storageMetadata.version));
    cachedHashes = await storageTreeHashes(cachedDirectory);
    evidence.sourceHashes = { author: authorHashes, originalPackage: sourceHashes, sharedPackage: cachedHashes, recipient: storageHash(recipientBytes) };
    const before = await currentState(); await openDevelopment();
    for (const value of [storageMetadata.name, storageMetadata.author, storageMetadata.license, copyFolderName]) await expect(development()).toContainText(value);
    await shot('01-开发副本说明', extensionPage); await startCreation(); await expect(button(development(), '选择位置并创建')).toBeEnabled();
    await expect(development().getByRole('alert')).toHaveCount(0); await expect(development().locator('[data-development-project]')).toHaveCount(0);
    await absent(copyDirectory); assert.deepEqual(await fs.readdir(developmentParent), []); assert.deepEqual(await currentState(), before); await untouched();
    await extensionPage!.keyboard.press('Escape'); await expect(development()).toBeHidden(); await expect(manager()).toBeVisible();
    await expect(button(details(), '创建开发副本…')).toBeFocused();
    await openDevelopment(); await closeDevelopment(); assert.deepEqual(await currentState(), before); await untouched();
    evidence.cancel = { before, after: await currentState(), nativeCalls: await nativeCalls() };
  });

  await check('已有同名目标和工程内位置被拒绝，原件与当前作品不变', async () => {
    const occupiedParent = path.join(scratch, 'occupied'), occupied = path.join(occupiedParent, copyFolderName);
    await fs.mkdir(occupied, { recursive: true }); await fs.writeFile(path.join(occupied, 'retain.txt'), '已有文件必须保持原样', { flag: 'wx' });
    const occupiedHashes = await storageTreeHashes(occupied), before = await currentState();
    await openDevelopment(); await startCreation(occupiedParent); await expect(development().getByRole('alert')).toContainText('目标已存在');
    await expect(button(development(), '选择位置并创建')).toBeEnabled(); await expect(development().locator('[data-development-project]')).toHaveCount(0);
    assert.deepEqual(await storageTreeHashes(occupied), occupiedHashes); await shot('02-已有目标保护', extensionPage);
    await startCreation(path.dirname(fixture.recipientFile)); await expect(development().getByRole('alert')).toContainText('当前工程之外');
    await expect(button(development(), '选择位置并创建')).toBeEnabled(); await absent(path.join(path.dirname(fixture.recipientFile), copyFolderName));
    await closeDevelopment(); assert.deepEqual(await currentState(), before); await untouched();
    evidence.rejectedTargets = { occupied: occupiedHashes, project: path.dirname(fixture.recipientFile), nativeCalls: await nativeCalls() };
  });

  await check('窄窗创建完整普通开发副本，结果给出完整工程路径且不切换作品', async () => {
    const before = await currentState(); await openDevelopment();
    const geometry = await app!.evaluate(({ BrowserWindow }, url) => {
      const window = BrowserWindow.getAllWindows().find(candidate => candidate.webContents.getURL() === url);
      if (!window) throw new Error('扩展验收窗口已关闭。');
      return { minimum: window.getMinimumSize(), content: window.getContentSize() };
    }, extensionPage!.url());
    await sizeExtension(500, 760, [500, 480]);
    evidence.narrowExplanation = await developmentLayout(); await shot('03-窄窗开发说明', extensionPage);
    await startCreation(developmentParent);
    const result = development().getByRole('region', { name: '开发副本创建结果', exact: true });
    await expect(result).toBeVisible(); await expect(development().locator('[data-development-project]')).toHaveText(copyFile);
    await expect(result.getByRole('heading', { name: '开发副本已创建', exact: true })).toBeFocused();
    evidence.narrowResult = await developmentLayout(); await shot('04-窄窗完整路径', extensionPage);
    evidence.copy = await validateCopy(copyFile); assert.deepEqual(await currentState(), before); await untouched();
    await sizeExtension(geometry.content[0], geometry.content[1], geometry.minimum);
    await shot('05-完整普通工程创建结果', extensionPage); await closeDevelopment('完成');
    assert.deepEqual(await currentState(), before); evidence.unchangedCurrent = { before, after: await currentState() };
  });

  await check('主编辑器真实未保存草稿在独立扩展窗口创建副本后仍保留', async () => {
    const name = await selectText(textId), draftName = '开发副本验收 · 当前作品未保存草稿';
    await page!.evaluate(() => { window.confirm = () => true; }); await expect(name).toHaveValue(storageNames.text); await name.fill(draftName);
    await expect(page!.locator('.ui-save-status')).toHaveText('未保存'); await expect(page!.locator('.project-title .dirty-dot')).toBeVisible();
    await expect(manager().getByRole('status', { name: '作品同步状态', exact: true })).toContainText('未保存');
    const before = await currentState(); await openDevelopment(); await startCreation(draftParent);
    const separateFile = path.join(draftParent, copyFolderName, 'project.vns.json');
    await expect(development().getByRole('region', { name: '开发副本创建结果', exact: true })).toBeVisible();
    await expect(development().locator('[data-development-project]')).toHaveText(separateFile);
    assert.deepEqual(await currentState(), before); await expect(name).toHaveValue(draftName); await expect(page!.locator('.ui-save-status')).toHaveText('未保存');
    const separate = await validateCopy(separateFile); assert.notEqual(separate.project.id, (await read(copyFile)).id);
    assert.equal(effectiveUiComponents(separate.project.ui).find(component => component.id === storageIds.text)?.name, storageNames.text);
    await untouched(); await shot('06-真实未保存草稿保留');
    evidence.unsavedDraft = { route: '主编辑器真实页面输入与独立扩展窗口的创建按钮及原生选择器。', extensionUrl: extensionPage!.url(), before, after: await currentState(), draftName, separate, nativeCalls: await nativeCalls() };
    await closeDevelopment('完成'); await page!.bringToFront();
    await button(page!, '撤销').click(); await expect(name).toHaveValue(storageNames.text); await expect(page!.locator('.ui-save-status')).toHaveText('已保存');
  });

  await check('工具栏打开独立副本、真实编辑保存，素材可读且原包不变', async () => {
    await closeManager();
    await choose(copyFile); await button(page!, '打开工程').click(); currentFile = copyFile;
    await expect(page!.locator('.project-title strong')).toHaveText(storageMetadata.name + '（开发副本）', { timeout: 30_000 });
    const session = await page!.evaluate(() => window.studio!.getInitial()); assert.equal(session.path, copyFile); assert.equal(session.project.id, (await read()).id);
    const before = await fs.readFile(copyFile), name = await selectText(storageIds.text); await expect(name).toHaveValue(storageNames.text);
    await name.fill(revisedControlName); await page!.getByRole('textbox', { name: '文字', exact: true }).fill(revisedText);
    await expect(page!.locator('.ui-save-status')).toHaveText('未保存'); assert.deepEqual(await fs.readFile(copyFile), before);
    await button(page!, '保存界面').click(); await expect(page!.locator('.ui-save-status')).toHaveText('已保存', { timeout: 30_000 });
    await expect.poll(async () => effectiveUiComponents((await read()).ui).find(component => component.id === storageIds.text)?.text).toBe(revisedText);
    savedCopy = await assertSavedRevision(); assert.deepEqual(storageNarrative(savedCopy), storageNarrative(fixture.source.project));
    await shot('07-副本实际编辑保存'); await picture('08-副本素材可读'); await untouched();
    evidence.editedCopy = { project: savedCopy, sha256: await storageDigest(copyFile), origins: shippedExtensionOrigins(savedCopy) };
  });

  await check('从已保存副本经真实界面制作原编号的新版本，来源与素材保留', async () => {
    const before = await fs.readFile(copyFile); await openManager(); await button(manager(), '制作扩展…').click();
    const form = extensionPage!.getByRole('dialog', { name: '制作扩展', exact: true }); await expect(form).toBeVisible();
    for (const [name, value] of [['扩展名称', revisionMetadata.name], ['作者', revisionMetadata.author], ['许可', revisionMetadata.license], ['简介', revisionMetadata.description ?? '']]) await form.getByLabel(name, { exact: true }).fill(value);
    await form.locator('details.extension-author-advanced > summary').click();
    await form.getByLabel('扩展编号', { exact: true }).fill(revisionMetadata.id); await form.getByLabel('版本号', { exact: true }).fill(revisionMetadata.version);
    await form.getByRole('group', { name: '要分享的页面', exact: true }).getByRole('checkbox', { name: new RegExp('^' + pageName('say')) }).check();
    await form.getByRole('group', { name: '要分享的蓝图', exact: true }).getByRole('checkbox', { name: storageNames.graph, exact: true }).check();
    await expect(form.locator('input[type="checkbox"]:checked')).toHaveCount(2); await button(form, '检查内容').click();
    const review = form.getByRole('region', { name: '导出预览', exact: true }); await expect(review).toBeVisible();
    const sources = review.getByRole('region', { name: '内容来源', exact: true }); await expect(sources).toBeVisible();
    for (const value of Object.values(originalOrigin())) await expect(sources).toContainText(value);
    evidence.revisionPreview = await sources.innerText(); await sources.scrollIntoViewIfNeeded(); await shot('09-新版本来源预览', extensionPage);
    await choose(packages); await button(form, '选择文件夹并保存').click();
    await expect(form.getByRole('heading', { name: '扩展已保存', exact: true })).toBeVisible({ timeout: 30_000 });
    assert.equal((await nativeCalls()).at(-1)?.ownerUrl, extensionPage!.url(), '制作扩展原生选择器应归属扩展独立窗口。');
    await button(form, '完成').click(); await expect(form).toBeHidden(); assert.deepEqual(await fs.readFile(copyFile), before);
    revisionFolder = path.join(packages, `${revisionMetadata.id}-${revisionMetadata.version}`); revision = await readExtensionFolder(revisionFolder);
    assert.equal(revision.manifest.id, storageMetadata.id); assert.equal(revision.manifest.version, '1.1.0'); assert.equal(revision.manifest.author, revisionMetadata.author);
    const text = effectiveUiComponents(revision.project.ui).find(component => component.id === storageIds.text); assert.ok(text); assert.equal(text.name, revisedControlName); assert.equal(text.text, revisedText);
    const contents = packageContents(revision); assert.deepEqual(contents.problems, []);
    assert.deepEqual(revision.manifest.provides.map(resource => resource.kind).sort(), ['blueprint', 'page']);
    for (const resource of contents.resources) assertOrigin(resource.sources ?? [], originalOrigin());
    const origins = shippedExtensionOrigins(revision.project); assertOrigin(origins, originalOrigin()); assertOrigin(origins, revisionOrigin());
    for (const file of revision.manifest.files) assert.equal(await storageDigest(containedStoragePath(revisionFolder, path.join(revisionFolder, file.path))), file.sha256);
    evidence.revision = { manifest: revision.manifest, origins, project: revision.project, hashes: await storageTreeHashes(revisionFolder) }; await untouched();
  });

  await check('关闭后在无原共享包的隔离profile重开开发副本，保存内容与素材保持', async () => {
    await closeManager();
    const savedHash = await storageDigest(copyFile); await closeEditor();
    const offlineProfile = path.join(scratch, 'offline-copy-profile'); await openEditor(copyFile, offlineProfile);
    assert.deepEqual(await assertSavedRevision(), savedCopy); assert.equal(await storageDigest(copyFile), savedHash);
    await absent(path.join(offlineProfile, 'extensions', storageHash(storageMetadata.id + '@' + storageMetadata.version)));
    const name = await selectText(storageIds.text); await expect(name).toHaveValue(revisedControlName); await expect(page!.getByRole('textbox', { name: '文字', exact: true })).toHaveValue(revisedText);
    await expect(page!.locator('.ui-save-status')).toHaveText('已保存'); await picture('10-离线重开开发副本'); await untouched();
    evidence.reopenedCopy = { sha256: savedHash, projectId: (await read()).id, origins: shippedExtensionOrigins(await read()) };
  });

  await check('新发行包可独立重开，来源署名完整，构建源码未变且自有Electron全部退出', async () => {
    await closeEditor(); const revisionFile = path.join(revisionFolder, 'project.vns.json'), offlineProfile = path.join(scratch, 'offline-revision-profile');
    await openEditor(revisionFile, offlineProfile); assert.deepEqual(await read(), revision.project);
    await absent(path.join(offlineProfile, 'extensions', storageHash(storageMetadata.id + '@' + storageMetadata.version)));
    const name = await selectText(storageIds.text); await expect(name).toHaveValue(revisedControlName); await expect(page!.getByRole('textbox', { name: '文字', exact: true })).toHaveValue(revisedText);
    const origins = shippedExtensionOrigins(await read()); assertOrigin(origins, originalOrigin()); assertOrigin(origins, revisionOrigin());
    await picture('11-新包独立重开与素材'); await untouched();
    evidence.reopenedRevision = { projectId: (await read()).id, origins, sha256: await storageDigest(revisionFile) };
    await closeEditor(); assert.deepEqual(rendererErrors, []); assert.equal(renderers.size, 1);
    assert.ok(processes.every(record => record.exited && record.normalMainClose && record.exitCode === 0 && !record.forced), '所有自有 Electron 必须经过主窗口正常关闭并以0退出。');
    assert.deepEqual(await builtFiles(), evidence.build); assert.deepEqual(await fingerprints(productSources), evidence.productSources);
  });
} catch (error) {
  failure = error instanceof Error ? error.stack ?? error.message : String(error); console.error('失败：' + phase + '\n' + failure);
  if (extensionPage && !extensionPage.isClosed()) await shot('failure-extension', extensionPage).catch(() => undefined);
  if (page && !page.isClosed()) await shot('failure').catch(() => undefined);
} finally {
  try { await closeEditor(true); } catch (error) { failure ||= String(error); }
  for (const [name, value] of [['VNS_CONTENT_ROOT', previousEnvironment.content], ['VNS_TEST_ROOT', previousEnvironment.test]] as const) {
    if (value === undefined) delete process.env[name]; else process.env[name] = value;
  }
  const cleanup: { removed: string[]; absent: string[]; errors: string[] } = { removed: [], absent: [], errors: [] };
  try {
    assert.ok(processes.every(record => record.exited), '自有 Electron 尚未退出，保留其隔离 scratch。');
    assert.equal((await fs.realpath(output)).toLowerCase(), output.toLowerCase()); assert.equal(path.dirname(output).toLowerCase(), parent.toLowerCase());
    assert.match(path.relative(parent, output), /^run-[^\\/]+$/);
    const target = containedStoragePath(output, scratch); assert.equal(target.toLowerCase(), path.join(output, 'scratch').toLowerCase());
    const info = await fs.lstat(target); assert.ok(info.isDirectory() && !info.isSymbolicLink());
    assert.equal((await fs.realpath(target)).toLowerCase(), target.toLowerCase());
    await fs.rm(target, { recursive: true, force: false, maxRetries: 0 }); await assert.rejects(fs.lstat(target), { code: 'ENOENT' }); cleanup.removed.push(target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') cleanup.absent.push(scratch); else cleanup.errors.push(String(error));
  }
  if (cleanup.errors.length) failure ||= cleanup.errors.join('\n');
  await fs.writeFile(path.join(output, 'electron.log'), electronLog.join(''));
  await fs.writeFile(path.join(output, 'cleanup.json'), JSON.stringify(cleanup, null, 2));
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify({ ok: !failure, phase, failure, checks, screenshots, rendererErrors, renderers: [...renderers], processes, evidence, cleanup }, null, 2));
  console.log(output); if (failure) process.exitCode = 1;
}
