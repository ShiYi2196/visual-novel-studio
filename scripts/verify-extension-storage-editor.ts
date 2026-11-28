import assert from 'node:assert/strict';
import { openExtensionDisclosure } from './lib/extension-disclosure';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { MessageBoxOptions } from 'electron';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { blueprintNodeDefaults } from '../src/core/blueprint';
import { captureBlueprintFragment, serializeBlueprintFragment } from '../src/core/blueprint-clipboard';
import type { ExtensionStorageInfo } from '../src/core/bridge';
import { packageGraphKey } from '../src/core/content-package-page-graphs';
import { contentPackageCatalog, packageFolderTrail } from '../src/core/content-packages';
import { assetFiles, effectiveUiComponents, type Project } from '../src/core/model';
import { parseProject } from '../src/desktop/project-store';
import { installedExecutable, launchDesktopFixture } from './lib/desktop-fixture';
import { closeBlueprintOptions, fitBlueprintCanvas, openBlueprintOptions } from './lib/blueprint-canvas';
import { openContentFilters } from './lib/ui-disclosures';
import { cleanVerificationDirectories } from './lib/verification-cleanup';
import {
  containedStoragePath, createStorageFixture, storageDigest, storageHash,
  storageIds, storageImageSize, storageMetadata, storageNames, storageNarrative, storageTreeHashes,
} from './lib/extension-storage-fixture';

if (installedExecutable) throw new Error('扩展外置桌面验收只使用统一编译后的隔离源码开发版。');
const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const evidenceRoot = path.join(root, 'artifacts/package-workflow-2026-11-27/package-browser');
await fs.mkdir(evidenceRoot, { recursive: true });
assert.equal((await fs.realpath(evidenceRoot)).toLowerCase(), evidenceRoot.toLowerCase());
const output = await fs.mkdtemp(path.join(evidenceRoot, 'run-')), scratch = path.join(output, 'scratch');
const profile = path.join(scratch, 'shared-profile'), offlineProfile = path.join(scratch, 'offline-profile');
const portableFile = path.join(scratch, 'portable/project.vns.json');
const previousEnvironment = { contentRoot: process.env.VNS_CONTENT_ROOT, testRoot: process.env.VNS_TEST_ROOT };
const checks: { name: string; durationMs: number }[] = [], screenshots: string[] = [], rendererErrors: string[] = [];
const renderers = new Set<string>(), evidence: Record<string, unknown> = {};
const processes: { pid?: number; exited: boolean; forced?: boolean; code?: number | null; stderr: string[] }[] = [];
let app: ElectronApplication | undefined, page: Page | undefined, extension: Page | undefined, currentFile = '', phase = '准备隔离工程', failure = '';
let fixture: Awaited<ReturnType<typeof createStorageFixture>>, packageDirectory = '', sharedImage = '';
let originalPackageHashes: Record<string, string>, cachedPackageHashes: Record<string, string> = {}, authorHashes: Record<string, string>;
let assetId = '', graphId = '', imageId = '', textId = '';

type ConfirmationProbe = { answer: boolean; messages: string[] };
type DirectoryProbe = { response: number; prompts: { title?: string; message: string; detail?: string; buttons?: string[]; defaultId?: number }[]; opened: string[] };
const read = async (file = currentFile) => parseProject(JSON.parse(await fs.readFile(file, 'utf8'))).project;
const button = (scope: Locator | Page, name: string) => scope.getByRole('button', { name, exact: true });
const browser = () => page!.locator('.content-workspace[aria-label="资源管理器"]');
const card = (key: string) => browser().locator(`[data-content-key="${key}"]`);
const undo = () => button(page!, '撤销');
const manager = () => extension!.getByRole('dialog', { name: '扩展', exact: true });
const storagePanel = () => manager().getByRole('region', { name: '扩展存放位置', exact: true });
const settle = () => page!.evaluate(async () => { await document.fonts.ready; await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))); });

async function builtFiles() {
  const html = await fs.readFile(path.join(root, 'dist/index.html'), 'utf8');
  const files = ['dist/index.html', 'dist-desktop/main.cjs', 'dist-desktop/preload.cjs',
    ...[...html.matchAll(/(?:src|href)="(\.\/assets\/[^"?#]+\.(?:js|css))"/g)].map(match => 'dist/' + match[1].slice(2))];
  assert.ok(files.some(file => file.startsWith('dist/assets/') && file.endsWith('.js')), '先完成统一源码构建，再运行本脚本。');
  return Promise.all([...new Set(files)].map(async file => ({ file, sha256: await storageDigest(path.join(root, file)) })));
}

async function shot(name: string, surface = extension && !extension.isClosed() ? extension : page!) {
  await surface.evaluate(async () => { await document.fonts.ready; }); const filename = name + '.png';
  await surface.screenshot({ path: path.join(output, filename) }); screenshots.push(filename);
}

async function check(name: string, work: () => Promise<void>) {
  phase = name; const started = Date.now(); await work(); checks.push({ name, durationMs: Date.now() - started });
  await fs.writeFile(path.join(output, 'progress.json'), JSON.stringify({ phase, checks, screenshots, evidence }, null, 2));
  console.log('通过：' + name);
}

async function openEditor(file: string, userData = profile) {
  currentFile = file;
  app = await launchDesktopFixture({ root, profile: userData, projectFile: file, devUrl: '' });
  const child = app.process(), stderr: string[] = [];
  child.stderr?.on('data', (chunk: Buffer | string) => { if (stderr.length < 100) stderr.push(String(chunk).slice(0, 4000)); });
  processes.push({ pid: child.pid, exited: false, stderr });
  page = await app.firstWindow(); page.setDefaultTimeout(15_000); page.on('pageerror', error => rendererErrors.push(error.message));
  await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0]; if (window.isMaximized()) window.unmaximize();
    window.setContentSize(1600, 1000); window.webContents.setBackgroundThrottling(false);
  });
  await expect(page.locator('.project-title strong')).toHaveText((await read()).name, { timeout: 45_000 });
  assert.equal(path.resolve(fileURLToPath(page.url())), path.join(root, 'dist/index.html'));
  for (const source of await page.locator('script[type="module"][src]').evaluateAll(nodes => nodes.map(node => (node as HTMLScriptElement).src))) renderers.add(path.posix.basename(source));
  await page.evaluate('globalThis.__name = value => value');
}

async function closeEditor() {
  if (!app) return;
  const owned = app, child = owned.process(), processRecord = processes.find(item => item.pid === child.pid)!;
  const exited = () => child.exitCode !== null || child.signalCode !== null;
  try {
    await closeManager();
    await owned.evaluate(({ BrowserWindow }) => {
      const editor = BrowserWindow.getAllWindows().find(window => !new URL(window.webContents.getURL()).hash);
      if (!editor) throw new Error('没有可正常关闭的主编辑器。');
      setTimeout(() => editor.close(), 0);
    });
    await expect.poll(exited, { timeout: 15_000 }).toBe(true);
  }
  catch (error) {
    if (!exited()) { processRecord.forced = true; child.kill(); await expect.poll(exited, { timeout: 15_000 }).toBe(true); }
    throw error;
  } finally { app = undefined; page = undefined; extension = undefined; processRecord.exited = exited(); processRecord.code = child.exitCode; }
  assert.equal(processRecord.code, 0);
}

async function reopen() { const file = currentFile; await closeEditor(); await openEditor(file); }

async function choose(file: string) {
  containedStoragePath(scratch, file);
  await app!.evaluate(({ dialog }, selected) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [selected] }); }, file);
}

async function openManager() {
  if (!extension || extension.isClosed()) {
    const opened = app!.waitForEvent('window');
    await button(page!, '扩展').click();
    extension = await opened;
    extension.setDefaultTimeout(15_000); extension.on('pageerror', error => rendererErrors.push(error.message));
    await extension.waitForURL('**#extensions');
  }
  await expect(manager()).toBeVisible(); return manager();
}

async function closeManager() {
  if (!extension || extension.isClosed()) return;
  const current = extension;
  await button(manager(), '关闭扩展').click(); await expect.poll(() => current.isClosed()).toBe(true);
  extension = undefined; await page!.bringToFront();
}

async function saveExtensionChanges() {
  const saveButton = button(manager(), '保存作品');
  await expect(saveButton).toBeEnabled(); await saveButton.click(); await expect(saveButton).toHaveCount(0, { timeout: 30_000 });
  await expect(manager().getByRole('status', { name: '作品同步状态' })).toHaveCount(0, { timeout: 30_000 });
  await expect(button(manager(), '关闭扩展')).toBeEnabled();
}

async function installedDetail() {
  const dialog = await openManager();
  if (!await dialog.getByRole('region', { name: '扩展详情', exact: true }).getByText('管理已添加的内容', { exact: false }).isVisible()) {
    await button(dialog, '本项目使用').click(); await dialog.locator(`[data-extension-id="${storageMetadata.id}"]`).click();
  }
  await openExtensionDisclosure(dialog, '管理已添加的内容');
  await expect(storagePanel()).toBeVisible(); return storagePanel();
}

async function refreshStoragePanel() {
  const panel = await installedDetail(); await expect(button(panel, '检查扩展文件')).toBeEnabled();
  await button(panel, '检查扩展文件').click(); await expect(button(panel, '检查扩展文件')).toBeEnabled(); return panel;
}

async function storage(project?: Project): Promise<ExtensionStorageInfo> {
  const snapshot = project ?? await read();
  return page!.evaluate(async project => {
    if (!window.studio?.extensionStorage) throw new Error('桌面桥接缺少 extensionStorage。');
    return window.studio.extensionStorage(project, 'verification.extension-storage');
  }, snapshot);
}

async function save() {
  const modified = (await fs.stat(currentFile)).mtimeMs;
  await page!.keyboard.press('Control+s');
  await expect.poll(async () => (await fs.stat(currentFile)).mtimeMs, { timeout: 15_000 }).not.toBe(modified);
  return read();
}

async function enterPackageFolder(key: string) {
  const entry = contentPackageCatalog(await read()).packages.find(item => item.record.id === storageMetadata.id);
  assert.ok(entry); assert.ok(entry.locations.has(key), `包内没有可定位的资源：${key}`);
  const folders = packageFolderTrail(entry, entry.locations.get(key));
  for (const folder of folders) await browser().locator(`[data-content-key=${JSON.stringify('package-folder:' + folder.id)}]`).dblclick();
  await expect(card(key)).toBeVisible();
  return folders;
}

async function openResources(packageView = true, key?: string) {
  await closeManager();
  await page!.locator('[data-workspace-tab="assets"]').click(); await expect(browser()).toBeVisible();
  await browser().getByLabel('资源显示范围', { exact: true }).selectOption('folder');
  await browser().getByLabel('搜索资源和蓝图', { exact: true }).fill('');
  if (packageView) await browser().locator(`[data-content-package-id="${storageMetadata.id}"]`).click();
  else await browser().locator('.content-tree').getByRole('button', { name: /^项目资源/ }).click();
  await expect(browser()).toHaveAttribute('data-content-source', packageView ? 'packages' : 'project');
  if (packageView && key) await enterPackageFolder(key);
  return browser();
}

async function confirm(answer: boolean) {
  await page!.evaluate(answer => {
    const target = window as Window & { __storageConfirmation?: ConfirmationProbe };
    target.__storageConfirmation = { answer, messages: [] };
    window.confirm = message => { const probe = target.__storageConfirmation!; probe.messages.push(message ?? ''); return probe.answer; };
  }, answer);
}

async function messages() {
  return page!.evaluate(() => (window as Window & { __storageConfirmation?: ConfirmationProbe }).__storageConfirmation?.messages ?? []);
}

async function assertWarning(resourceName: string, mode: 'content' | 'location' = 'content', count = 1) {
  const recorded = await messages(); assert.equal(recorded.length, count);
  for (const message of recorded) {
    assert.ok(message.includes(storageMetadata.name)); assert.ok(message.includes(resourceName));
    if (mode === 'content') { assert.match(message, /本地修改/); assert.match(message, /更新/); }
    else { assert.match(message, /不移动共享原文件/); assert.doesNotMatch(message, /本地修改|新版替换.*覆盖/); }
  }
  return recorded;
}

async function rename(key: string, name: string) {
  await card(key).click(); await card(key).press('F2');
  const dialog = page!.getByRole('dialog', { name: '重命名', exact: true }); await expect(dialog).toBeVisible();
  await dialog.getByLabel('内容名称', { exact: true }).fill(name); await button(dialog, '确定').click();
  if (await dialog.isVisible()) await button(dialog, '取消').click();
  await expect(dialog).toBeHidden(); await settle();
}

async function undoAll(maximum = 2) {
  for (let count = 0; count < maximum && await undo().isEnabled(); count++) { await undo().click(); await settle(); }
  await expect(undo()).toBeDisabled();
}

async function assertSourcesUntouched() {
  assert.deepEqual(await storageTreeHashes(fixture.folder), originalPackageHashes, '导入、作品编辑与另存不得改写来源包。');
  for (const [file, hash] of Object.entries(authorHashes)) assert.equal(await storageDigest(file), hash, '来源制作工程及图片不能被修改。');
  if (packageDirectory) assert.deepEqual(await storageTreeHashes(packageDirectory), cachedPackageHashes, '作品里的本地修改不能写回共享包原文件。');
}

async function previewPicture() {
  await card('asset:' + assetId).dblclick();
  const dialog = page!.getByRole('dialog', { name: '资源详情 ' + storageNames.asset, exact: true }); await expect(dialog).toBeVisible();
  const image = dialog.locator('.resource-preview-media img');
  await expect(image).toHaveJSProperty('naturalWidth', storageImageSize.width); await expect(image).toHaveJSProperty('naturalHeight', storageImageSize.height);
  const source = await image.getAttribute('src'); assert.ok(source); await shot('图片预览-' + (currentFile === portableFile ? '离线副本' : '共享原文件'));
  await button(dialog, '关闭资源预览').click(); return source;
}

async function directoryProbe() {
  await app!.evaluate(({ dialog, shell }) => {
    const target = globalThis as typeof globalThis & { __storageDirectory?: DirectoryProbe };
    target.__storageDirectory = { response: 1, prompts: [], opened: [] };
    dialog.showMessageBox = async (...args: unknown[]) => {
      const options = args.at(-1) as MessageBoxOptions;
      target.__storageDirectory!.prompts.push({ title: options.title, message: options.message, detail: options.detail, buttons: options.buttons, defaultId: options.defaultId });
      return { response: target.__storageDirectory!.response, checkboxChecked: false };
    };
    shell.openPath = async directory => { target.__storageDirectory!.opened.push(directory); return ''; };
  });
}

async function probeDirectories() {
  return app!.evaluate(() => (globalThis as typeof globalThis & { __storageDirectory?: DirectoryProbe }).__storageDirectory!);
}

try {
  const contentRoot = path.join(scratch, 'content-root');
  await fs.mkdir(path.join(contentRoot, 'extensions'), { recursive: true }); await fs.mkdir(path.join(contentRoot, 'templates'), { recursive: true });
  process.env.VNS_CONTENT_ROOT = contentRoot; delete process.env.VNS_TEST_ROOT;
  evidence.build = await builtFiles(); fixture = await createStorageFixture(scratch, true);
  originalPackageHashes = await storageTreeHashes(fixture.folder);
  authorHashes = { [fixture.authorFile]: await storageDigest(fixture.authorFile), [fixture.authorImage]: await storageDigest(fixture.authorImage) };
  const narrative = storageNarrative(fixture.recipient);
  await openEditor(fixture.recipientFile);

  await check('真实导入、取消和安装小图片／页面／蓝图包', async () => {
    const dialog = await openManager(), before = await fs.readFile(currentFile);
    await choose(path.join(fixture.folder, 'extension.vns.json')); await button(dialog, '选择本地扩展…').click();
    await dialog.locator(`[data-extension-id="${storageMetadata.id}"]`).click();
    await button(dialog, '添加到项目').click();
    const review = dialog.getByRole('region', { name: '影响预览', exact: true }); await expect(review).toBeVisible();
    await button(review, '取消').click(); assert.deepEqual(await fs.readFile(currentFile), before);
    await button(dialog, '添加到项目').click(); await button(review, '确认添加').click(); await expect(review).toBeHidden();
    assert.deepEqual(await fs.readFile(currentFile), before, '添加普通扩展先应用到内存，不自动改写工程文件');
    await saveExtensionChanges();
    const installed = await read(), record = installed.extensions?.installed.find(item => item.id === storageMetadata.id); assert.ok(record);
    assert.equal(installed.schemaVersion, 10); assert.deepEqual(storageNarrative(installed), narrative);
    const installedPage = record.resources.find(resource => resource.kind === 'page'); assert.ok(installedPage?.kind === 'page');
    assetId = record.idMap[storageIds.asset]; graphId = record.idMap[storageIds.graph];
    imageId = installedPage.baseline.components.find(component => component.name === storageNames.image)?.id ?? '';
    textId = installedPage.baseline.components.find(component => component.name === storageNames.text)?.id ?? '';
    assert.ok(assetId && graphId && imageId && textId);
    const asset = installed.assets.find(item => item.id === assetId); assert.ok(asset); assert.match(asset.path, /^vns-extension-media\/[a-f0-9]{64}\.png$/);
    const sharedRoot = path.join(profile, 'extensions');
    const matchingDirectories: string[] = [];
    for (const entry of await fs.readdir(sharedRoot, { withFileTypes: true })) {
      assert.ok(!entry.isSymbolicLink(), '本轮共享库不能经过链接。');
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      const directory = containedStoragePath(scratch, path.join(sharedRoot, entry.name));
      const manifest = JSON.parse(await fs.readFile(path.join(directory, 'extension.vns.json'), 'utf8'));
      if (manifest.id === storageMetadata.id && manifest.version === storageMetadata.version) matchingDirectories.push(directory);
    }
    assert.equal(matchingDirectories.length, 1, '同一包和版本必须只有一个独立原文件目录。'); packageDirectory = matchingDirectories[0];
    sharedImage = containedStoragePath(scratch, path.join(packageDirectory, asset.path));
    assert.equal(await storageDigest(sharedImage), await storageDigest(fixture.authorImage)); cachedPackageHashes = await storageTreeHashes(packageDirectory);
    await assert.rejects(fs.stat(path.join(path.dirname(currentFile), 'vns-extension-media')), { code: 'ENOENT' });
    const state = await storage(installed); assert.deepEqual({ localFiles: state.localFiles, sharedFiles: state.sharedFiles, problems: state.problems }, { localFiles: 0, sharedFiles: 1, problems: [] });
    containedStoragePath(sharedRoot, state.directory, true);
    const panel = await installedDetail(); await expect(panel.locator('[data-extension-directory]')).toHaveText(state.directory);
    await expect(panel.locator('[data-extension-storage-count]')).toHaveText('共享目录 1 个 · 作品内副本 0 个');
    await expect(panel).toContainText('另存为'); await shot('01-安装与外置目录');
    const events = installedPage.baseline.logic?.graphs[0]; assert.ok(events);
    const previewKey = packageGraphKey(record.id, events.id), beforePreview = await fs.readFile(currentFile);
    await openResources(true, previewKey);
    await expect(card(previewKey)).toHaveAttribute('data-content-read-only', 'true');
    await card(previewKey).dblclick();
    const graphPreview = page!.getByRole('dialog', { name: '只读蓝图 ' + events.name, exact: true });
    const graphCanvas = graphPreview.locator('.content-package-graph-canvas'), graphCards = graphCanvas.locator('.content-package-graph-node');
    const measureGraph = () => graphCanvas.evaluate(canvas => {
      const frame = canvas.getBoundingClientRect();
      const viewport = canvas.querySelector<HTMLElement>('.react-flow__viewport');
      const transform = viewport ? getComputedStyle(viewport).transform : 'none';
      const scale = transform === 'none' ? 1 : new DOMMatrix(transform).a;
      const cards = [...canvas.querySelectorAll('.content-package-graph-node')].map(node => {
        const box = node.getBoundingClientRect();
        return { width: box.width, height: box.height, inside: box.top >= frame.top && box.bottom <= frame.bottom && box.left >= frame.left && box.right <= frame.right };
      });
      return { scale, cards };
    });
    const expectReadableGraph = async () => {
      await expect(graphCards).toHaveCount(2);
      await expect(graphPreview.locator('.react-flow__edge-path')).toHaveCount(1);
      await expect.poll(async () => {
        const { scale, cards } = await measureGraph();
        return scale >= .75 && scale <= 1 && cards.length === 2 && cards.every(node => node.width >= 135 && node.height >= 32 && node.inside);
      }).toBe(true);
      for (const card of await graphCards.all()) assert.ok((await card.boundingBox())!.width >= 135);
    };
    await expectReadableGraph();
    await shot('01b-未采用页面逻辑只读');
    const initialGraphZoom = (await measureGraph()).scale;
    await graphPreview.locator('.react-flow__controls-zoomin').click();
    await expect.poll(async () => (await measureGraph()).scale).toBeGreaterThan(initialGraphZoom);
    await button(graphPreview, '关闭蓝图预览').click(); await expect(graphPreview).toBeHidden();
    await card(previewKey).dblclick(); await expectReadableGraph();
    evidence.readOnlyGraph = { firstZoom: initialGraphZoom, reopened: await measureGraph() };
    await button(graphPreview, '关闭蓝图预览').click(); await expect(graphPreview).toBeHidden();
    assert.deepEqual(await fs.readFile(currentFile), beforePreview);
    const reopenedDialog = await openManager(); await installedDetail();
    await openExtensionDisclosure(reopenedDialog, '内容与单项操作');
    const pageResource = record.resources.find(resource => resource.kind === 'page'); assert.ok(pageResource?.kind === 'page');
    await button(reopenedDialog.locator(`[data-extension-resource="${pageResource.id}"]`), '用作对话页').click();
    const adoptionReview = reopenedDialog.getByRole('region', { name: '影响预览', exact: true });
    await button(adoptionReview, '确认采用').click(); await expect(adoptionReview).toBeHidden();
    await saveExtensionChanges();
    const adopted = await read(); assert.deepEqual(storageNarrative(adopted), narrative);
    assert.ok(effectiveUiComponents(adopted.ui).some(component => component.id === imageId && component.assetId === assetId));
    const liveKey = 'blueprint:' + events.id; await openResources(true, liveKey);
    await expect(card(liveKey)).not.toHaveAttribute('data-content-read-only', 'true');
    await card(liveKey).dblclick(); await expect(page!.locator('.blueprint-graph-node').first()).toBeVisible();
    evidence.installed = { state, record, imagePath: asset.path, schemaVersion: installed.schemaVersion };
    await assertSourcesUntouched(); await reopen(); await expect(undo()).toBeDisabled();
  });

  await check('项目与扩展包分树、分区搜索、全局搜索和实际图片预览', async () => {
    const surface = await openResources(false), search = surface.getByLabel('搜索资源和蓝图', { exact: true });
    const projectFolderId = (await read()).contentBrowser?.assignments['asset:storage_project_picture'];
    if (projectFolderId) await card('folder:' + projectFolderId).dblclick();
    await search.fill('外置存储');
    await expect(card('asset:storage_project_picture')).toBeVisible(); await expect(card('asset:' + assetId)).toHaveCount(0); await expect(card('blueprint:' + graphId)).toHaveCount(0);
    await surface.locator(`[data-content-package-id="${storageMetadata.id}"]`).click();
    await expect(card('asset:' + assetId)).toHaveCount(0); await expect(card('blueprint:' + graphId)).toHaveCount(0); await expect(card('asset:storage_project_picture')).toHaveCount(0);
    await expect(surface.locator('[data-content-virtual-folder]')).toHaveCount(2);
    await expect(surface).toContainText('界面'); await expect(surface).toContainText('扩展详情');
    await search.fill('外置存储'); await openContentFilters(surface); await surface.getByRole('checkbox', { name: '筛选图片', exact: true }).check();
    await expect(surface.locator('[data-content-virtual-folder]')).toHaveCount(1);
    await surface.getByRole('checkbox', { name: '筛选图片', exact: true }).uncheck(); await surface.getByRole('button', { name: '类型筛选', exact: true }).click();
    await search.fill(storageMetadata.id);
    const folders = await enterPackageFolder('asset:' + assetId);
    for (const folder of folders) await expect(surface.getByLabel('资源位置').getByRole('button', { name: folder.name, exact: true })).toBeVisible();
    const assetCard = card('asset:' + assetId), tileSize = surface.getByRole('slider', { name: '资源缩略图大小' });
    await tileSize.press('Home'); await tileSize.press('ArrowRight'); await tileSize.press('ArrowRight'); await expect(tileSize).toHaveValue('128');
    await assetCard.hover();
    const viewport = await page!.evaluate(() => ({ width: window.innerWidth, ratio: window.devicePixelRatio }));
    await page!.keyboard.down('Control');
    try { await page!.mouse.wheel(0, -120); await expect(tileSize).toHaveValue('144'); await page!.mouse.wheel(0, 120); await expect(tileSize).toHaveValue('128'); }
    finally { await page!.keyboard.up('Control'); }
    assert.deepEqual(await page!.evaluate(() => ({ width: window.innerWidth, ratio: window.devicePixelRatio })), viewport, '缩略图改变时页面不得缩放');
    await search.fill('外置存储');
    await surface.getByLabel('资源显示范围', { exact: true }).selectOption('all');
    for (const key of ['asset:storage_project_picture', 'asset:' + assetId, 'blueprint:' + graphId]) await expect(card(key)).toBeVisible();
    await shot('02-全部匹配与来源分树'); await openResources(true, 'asset:' + assetId); evidence.sharedImagePreview = await previewPicture();
    await expect(undo()).toBeDisabled(); await assertSourcesUntouched();
  });

  await check('包蓝图改名取消无变化／无历史，接受可撤销且连续编辑只确认一次', async () => {
    const baseline = await read(), bytes = await fs.readFile(currentFile); await openResources(true, 'blueprint:' + graphId);
    await confirm(false); await rename('blueprint:' + graphId, '取消的扩展蓝图修改');
    evidence.cancelledBlueprint = await assertWarning(storageNames.graph);
    await expect(card('blueprint:' + graphId)).toContainText(storageNames.graph); await expect(undo()).toBeDisabled();
    assert.deepEqual(await fs.readFile(currentFile), bytes);
    await confirm(true); await rename('blueprint:' + graphId, '外置存储 · 已确认的蓝图修改');
    await assertWarning(storageNames.graph); await expect(undo()).toBeEnabled();
    assert.equal((await save()).blueprints.find(graph => graph.id === graphId)?.name, '外置存储 · 已确认的蓝图修改');
    await rename('blueprint:' + graphId, '外置存储 · 同一蓝图继续修改');
    assert.equal((await messages()).length, 1); await expect(card('blueprint:' + graphId)).toContainText('同一蓝图继续修改');
    await undoAll(); await expect(card('blueprint:' + graphId)).toContainText(storageNames.graph);
    assert.deepEqual(await save(), baseline); await assertSourcesUntouched(); await shot('03-蓝图撤销后来源保持');
  });

  await check('包蓝图粘贴被宿主拒绝时节点、选择和历史不变，界面没有成功提示', async () => {
    await reopen(); const baseline = await read(), bytes = await fs.readFile(currentFile);
    const target = baseline.blueprints.find(graph => graph.id === graphId); assert.ok(target);
    const staged = structuredClone(target), added = blueprintNodeDefaults('delay');
    added.id = 'storage_refused_fragment'; added.name = '外置存储 · 应被取消的分享节点'; added.x = 380; added.y = 120; staged.nodes.push(added);
    const text = serializeBlueprintFragment(captureBlueprintFragment(baseline, staged, [added.id]));
    await page!.locator('[data-workspace-tab="blueprint"]').click();
    await page!.getByLabel('蓝图资源', { exact: true }).selectOption('graph:' + graphId); await fitBlueprintCanvas(page!);
    const workspace = page!.locator('.generic-blueprint-workspace:visible'), canvas = workspace.locator('.flow-container');
    const nodes = canvas.locator('.react-flow__node'), selected = canvas.locator('.react-flow__node.selected');
    await canvas.locator(`.react-flow__node[data-id="${target.nodes[0].id}"] .graph-node-title strong`).first().click();
    await expect(selected).toHaveCount(1); await expect(undo()).toBeDisabled();
    const beforeNodes = await nodes.evaluateAll(elements => elements.map(element => element.getAttribute('data-id')).sort());
    const beforeSelection = await selected.evaluateAll(elements => elements.map(element => element.getAttribute('data-id')).sort());
    await page!.evaluate(text => {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { readText: async () => text, writeText: async () => undefined } });
    }, text);
    await confirm(false); await button(await openBlueprintOptions(page!), '粘贴蓝图片段').click();
    const status = workspace.locator('.blueprint-status');
    await expect(status).toContainText(/取消|未粘贴/); await expect(status).not.toContainText(/已粘贴|已添加|可一次撤销/);
    const warning = await assertWarning(storageNames.graph); await closeBlueprintOptions(page!);
    await expect(nodes).toHaveCount(target.nodes.length);
    assert.deepEqual(await nodes.evaluateAll(elements => elements.map(element => element.getAttribute('data-id')).sort()), beforeNodes);
    assert.deepEqual(await selected.evaluateAll(elements => elements.map(element => element.getAttribute('data-id')).sort()), beforeSelection);
    await expect(undo()).toBeDisabled(); await expect(page!.locator('.dirty-dot')).toHaveCount(0);
    assert.deepEqual(await fs.readFile(currentFile), bytes);
    evidence.refusedBlueprintPaste = { warning, beforeNodes, beforeSelection, status: await status.innerText() };
    await shot('03b-包蓝图拒绝粘贴后保持选择'); assert.deepEqual(await save(), baseline); await assertSourcesUntouched();
  });

  await check('收藏不触发包编辑确认，素材分类取消和接受遵守历史保护', async () => {
    await reopen(); await openResources(true, 'asset:' + assetId); await card('asset:' + assetId).click(); await confirm(false);
    await button(browser(), '收藏资源').click(); assert.deepEqual(await messages(), []);
    await expect(card('asset:' + assetId).locator('.content-favorite-mark')).toHaveCount(1); await undoAll(1);
    await expect(card('asset:' + assetId).locator('.content-favorite-mark')).toHaveCount(0);
    const category = browser().getByLabel('素材分类', { exact: true }); await expect(category).toHaveValue('ui');
    const baseline = await read(), bytes = await fs.readFile(currentFile);
    await category.selectOption('scene'); await expect(category).toHaveValue('ui'); await expect(undo()).toBeDisabled();
    evidence.cancelledCategory = await assertWarning(storageNames.asset); assert.deepEqual(await fs.readFile(currentFile), bytes);
    await confirm(true); await category.selectOption('scene'); await expect(category).toHaveValue('scene'); await assertWarning(storageNames.asset);
    assert.equal((await save()).assets.find(asset => asset.id === assetId)?.category, 'scene');
    await undoAll(1); await expect(category).toHaveValue('ui'); assert.deepEqual(await save(), baseline); await assertSourcesUntouched();
  });

  await check('包资源移动和父文件夹改名先确认，来源分树与共享原文件保持', async () => {
    await reopen(); await openResources(true, 'blueprint:' + graphId); await card('blueprint:' + graphId).click();
    const destination = browser().getByLabel('移动所选资源到文件夹', { exact: true }), key = 'blueprint:' + graphId;
    const baseline = await read(); await confirm(false); await destination.selectOption(storageIds.child);
    await expect(destination).toHaveValue(''); await expect(undo()).toBeDisabled(); evidence.cancelledMove = await assertWarning(storageNames.graph, 'location');
    assert.deepEqual(await read(), baseline);
    await confirm(true); await destination.selectOption(storageIds.child); await assertWarning(storageNames.graph, 'location');
    assert.equal((await save()).contentBrowser?.assignments[key], storageIds.child); await expect(card(key)).toBeVisible();
    await undoAll(1); assert.deepEqual(await save(), baseline);
    await destination.selectOption(storageIds.child); assert.equal((await messages()).length, 1); await save(); await assertSourcesUntouched();
    await reopen(); await openResources(false); await confirm(false);
    await rename('folder:' + storageIds.folder, '取消父目录修改'); await expect(undo()).toBeDisabled();
    await expect(card('folder:' + storageIds.folder)).toContainText(storageNames.folder); evidence.cancelledParent = await assertWarning(storageNames.graph, 'location');
    await confirm(true); await rename('folder:' + storageIds.folder, '外置存储 · 已确认的父目录'); await assertWarning(storageNames.graph, 'location');
    assert.equal((await save()).contentBrowser?.folders.find(folder => folder.id === storageIds.folder)?.name, '外置存储 · 已确认的父目录');
    await undoAll(1); await save(); await assertSourcesUntouched(); await openResources(true, key);
    await expect(card(key)).toBeVisible(); await card(key).click(); await expect(browser().getByRole('complementary', { name: '资源预览' })).toContainText(storageMetadata.name);
    await shot('04-包资源归档仍保留包来源');
  });

  await check('页面真实草稿取消无历史，接受与连续编辑及保存仅警告一次', async () => {
    await reopen(); await page!.locator('[data-workspace-tab="ui"]').click();
    await page!.getByLabel('界面编辑模式', { exact: true }).getByRole('button', { name: '设计', exact: true }).click();
    await page!.getByLabel('设计页面', { exact: true }).selectOption('say');
    await page!.locator(`[data-hierarchy-id="${textId}"] .ui-hierarchy-caption`).click();
    const name = page!.getByRole('textbox', { name: '控件显示名称', exact: true }), bytes = await fs.readFile(currentFile);
    await expect(name).toHaveValue(storageNames.text); await expect(undo()).toBeDisabled();
    await confirm(false); await name.fill('取消的页面草稿'); await expect(name).toHaveValue(storageNames.text);
    await expect(undo()).toBeDisabled(); await expect(page!.locator('.ui-save-status')).toHaveText('已保存'); assert.deepEqual(await fs.readFile(currentFile), bytes);
    evidence.cancelledPageDraft = await assertWarning('对话');
    await confirm(true); await name.fill('外置存储 · 已确认的页面草稿'); await expect(page!.locator('.ui-save-status')).toHaveText('未保存');
    await assertWarning('对话'); assert.deepEqual(await fs.readFile(currentFile), bytes);
    await name.fill('外置存储 · 同一页面继续修改'); assert.equal((await messages()).length, 1);
    await undoAll(); await expect(name).toHaveValue(storageNames.text); await expect(page!.locator('.ui-save-status')).toHaveText('已保存');
    await name.fill('外置存储 · 最终保存的页面草稿'); await button(page!, '保存界面').click();
    await expect(page!.locator('.ui-save-status')).toHaveText('已保存', { timeout: 30_000 }); assert.equal((await messages()).length, 1);
    assert.equal(effectiveUiComponents((await read()).ui).find(component => component.id === textId)?.name, '外置存储 · 最终保存的页面草稿');
    await expect(page!.locator(`.ui-canvas [data-component-id="${imageId}"]`)).toBeVisible(); await shot('05-包页面草稿与图片');
    await assertSourcesUntouched();
  });

  await check('普通保存仍使用外置素材，共享目录打开必须经过风险提醒', async () => {
    await page!.locator('[data-workspace-tab="assets"]').click(); const before = await read(); assert.deepEqual(await save(), before);
    await assert.rejects(fs.stat(path.join(path.dirname(currentFile), 'vns-extension-media')), { code: 'ENOENT' });
    const state = await storage(); assert.equal(state.sharedFiles, 1); assert.equal(state.localFiles, 0); assert.deepEqual(state.problems, []);
    const panel = await installedDetail(); await directoryProbe(); await button(panel, '打开共享包目录').click();
    await expect(button(panel, '打开共享包目录')).toBeEnabled();
    let probe = await probeDirectories(); assert.equal(probe.prompts.length, 1); assert.deepEqual(probe.opened, []);
    assert.deepEqual(probe.prompts[0].buttons, ['打开目录', '取消']); assert.equal(probe.prompts[0].defaultId, 1);
    assert.match(probe.prompts[0].message + probe.prompts[0].detail, /多个作品共用/); assert.match(probe.prompts[0].detail!, /移动、删除或修改/);
    await app!.evaluate(() => { (globalThis as typeof globalThis & { __storageDirectory?: DirectoryProbe }).__storageDirectory!.response = 0; });
    await button(panel, '打开共享包目录').click(); await expect(button(panel, '打开共享包目录')).toBeEnabled();
    probe = await probeDirectories(); assert.equal(probe.prompts.length, 2); assert.equal(probe.opened.length, 1);
    containedStoragePath(path.join(profile, 'extensions'), probe.opened[0], true); evidence.directoryWarning = probe;
    assert.deepEqual(await read(), before); await assertSourcesUntouched();
  });

  await check('桥接、扩展详情与窗口焦点提示共享文件缺失或外部改动', async () => {
    const original = await fs.readFile(sharedImage), projectBytes = await fs.readFile(currentFile);
    const parked = containedStoragePath(scratch, sharedImage + '.missing-fixture'); containedStoragePath(scratch, sharedImage);
    await fs.rename(sharedImage, parked);
    try {
      const state = await storage(); assert.equal(state.problems.length, 1); assert.equal(state.localFiles + state.sharedFiles, 0); assert.match(state.problems[0], /缺失|不可读取/);
      const panel = await refreshStoragePanel(); await expect(panel.getByRole('alert')).toContainText('扩展文件需要处理'); await expect(panel).toContainText(state.problems[0]);
      await closeManager();
      await page!.evaluate(() => window.dispatchEvent(new Event('focus')));
      await expect(page!.getByText(/有 1 个扩展文件缺失或已改变，请打开/)).toBeVisible();
      evidence.missingSharedFile = state; await shot('06-共享文件缺失提示'); assert.deepEqual(await fs.readFile(currentFile), projectBytes);
    } finally { containedStoragePath(scratch, parked); containedStoragePath(scratch, sharedImage); await fs.rename(parked, sharedImage); }
    await expect((await refreshStoragePanel()).getByRole('alert')).toHaveCount(0);
    await fs.writeFile(containedStoragePath(scratch, sharedImage), Buffer.concat([original, Buffer.from([23])]));
    try {
      const state = await storage(); assert.equal(state.problems.length, 1); assert.equal(state.localFiles + state.sharedFiles, 0); assert.match(state.problems[0], /改变|损坏/);
      const panel = await refreshStoragePanel(); await expect(panel.getByRole('alert')).toContainText('已经改变的文件不会自动覆盖');
      evidence.changedSharedFile = state; await shot('07-共享文件外部改动提示'); assert.deepEqual(await fs.readFile(currentFile), projectBytes);
    } finally { await fs.writeFile(containedStoragePath(scratch, sharedImage), original); }
    const restored = await storage(); assert.deepEqual(restored.problems, []); assert.equal(restored.sharedFiles, 1); await refreshStoragePanel(); await assertSourcesUntouched();
  });

  await check('另存收集完整媒体，空共享库的新 profile 可离线打开和预览', async () => {
    await closeManager(); const before = await read();
    await fs.mkdir(path.dirname(portableFile), { recursive: true }); containedStoragePath(scratch, portableFile);
    await app!.evaluate(({ dialog }, file) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: file }); }, portableFile);
    await page!.keyboard.press('Control+Shift+s');
    await expect.poll(async () => fs.readFile(portableFile, 'utf8').catch(error => { if (error.code === 'ENOENT') return ''; throw error; }), { timeout: 30_000 }).not.toBe('');
    await expect(page!.locator('.project-title')).toHaveAttribute('title', portableFile); currentFile = portableFile;
    const portable = await read(); assert.deepEqual(portable, before); assert.deepEqual(storageNarrative(portable), narrative);
    const relative = portable.assets.find(asset => asset.id === assetId)!.path;
    assert.equal(await storageDigest(path.join(path.dirname(portableFile), relative)), storageHash(await fs.readFile(sharedImage)));
    const allPaths = new Set([...portable.extensions!.installed.flatMap(record => record.resources.flatMap(resource => resource.kind === 'asset' ? assetFiles(resource.baseline) : [])), ...portable.assets.flatMap(assetFiles)]);
    for (const file of allPaths) assert.ok((await fs.stat(path.join(path.dirname(portableFile), file))).isFile(), '另存要收集当前和扩展基准所需的全部文件。');
    await assertSourcesUntouched(); await closeEditor(); await openEditor(portableFile, offlineProfile);
    assert.deepEqual(await read(), portable);
    assert.deepEqual(await page!.evaluate(() => window.studio!.extensionCatalog!()), []);
    const state = await storage(portable); assert.deepEqual({ localFiles: state.localFiles, sharedFiles: state.sharedFiles, problems: state.problems }, { localFiles: 1, sharedFiles: 0, problems: [] });
    const sharedEntries = await fs.readdir(path.join(offlineProfile, 'extensions')).catch(error => { if (error.code === 'ENOENT') return []; throw error; }); assert.deepEqual(sharedEntries, []);
    await openResources(true, 'asset:' + assetId); evidence.offlineImagePreview = await previewPicture();
    await page!.locator('[data-workspace-tab="ui"]').click(); await page!.getByLabel('界面编辑模式', { exact: true }).getByRole('button', { name: '设计', exact: true }).click();
    await page!.getByLabel('设计页面', { exact: true }).selectOption('say');
    await expect(page!.locator(`[data-hierarchy-id="${textId}"]`)).toContainText('外置存储 · 最终保存的页面草稿');
    await expect(page!.locator(`.ui-canvas [data-component-id="${imageId}"]`)).toBeVisible();
    await shot('08-空共享库离线打开'); evidence.offline = { storage: state, schemaVersion: portable.schemaVersion, assetPaths: [...allPaths], catalog: [] };
    await assertSourcesUntouched();
  });

  await closeEditor(); assert.deepEqual(rendererErrors, []); assert.equal(renderers.size, 1); assert.deepEqual(await builtFiles(), evidence.build);
  evidence.sourceHashes = { originalPackage: originalPackageHashes, sharedPackage: cachedPackageHashes, author: Object.fromEntries(Object.entries(authorHashes).map(([file, hash]) => [path.relative(scratch, file), hash])) };
  phase = '完成';
} catch (error) {
  failure = error instanceof Error ? error.stack ?? error.message : String(error); process.exitCode = 1;
  if (page && !page.isClosed()) await shot('failure').catch(() => undefined);
} finally {
  try { await closeEditor(); } catch (error) { failure += '\n' + String(error); process.exitCode = 1; }
  if (previousEnvironment.contentRoot === undefined) delete process.env.VNS_CONTENT_ROOT; else process.env.VNS_CONTENT_ROOT = previousEnvironment.contentRoot;
  if (previousEnvironment.testRoot === undefined) delete process.env.VNS_TEST_ROOT; else process.env.VNS_TEST_ROOT = previousEnvironment.testRoot;
  let cleanup: Awaited<ReturnType<typeof cleanVerificationDirectories>> | undefined;
  try { cleanup = await cleanVerificationDirectories(output, ['scratch']); if (cleanup.errors.length) process.exitCode = 1; }
  catch (error) { failure += '\n' + String(error); process.exitCode = 1; }
  const report = { passed: !failure && !!cleanup && !cleanup.errors.length, phase, failure, checks, screenshots, rendererErrors, renderers: [...renderers], processes, evidence, cleanup,
    validationCommands: ['corepack pnpm typecheck', 'corepack pnpm test', 'corepack pnpm build', 'corepack pnpm exec tsx scripts/verify-extension-storage-editor.ts'],
    runtimeAcceptance: '本脚本验证另存完整媒体和空库桌面打开；真实游戏构建与运行由统一验收中的独立 Ren\'Py 脚本验证。',
  };
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2)); console.log(path.join(output, 'report.json'));
}
