import assert from 'node:assert/strict';
import { openExtensionDisclosure } from './lib/extension-disclosure';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { contentPackageCatalog, packageFolderTrail } from '../src/core/content-packages';
import { exportExtension } from '../src/desktop/extension-export';
import { parseProject } from '../src/desktop/project-store';
import { installedExecutable, launchDesktopFixture } from './lib/desktop-fixture';
import {
  containedStoragePath, createStorageFixture, storageDigest, storageHash, storageIds, storageImageSize,
  storageMetadata, storageNames, storageTreeHashes,
} from './lib/extension-storage-fixture';

if (installedExecutable) throw new Error('包库位置验收只使用统一构建后的源码开发版。');
const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const parent = path.join(root, 'artifacts/extension-library-location-2026-11-25/editor');
await fs.mkdir(parent, { recursive: true });
const output = await fs.mkdtemp(path.join(parent, 'run-'));
assert.equal((await fs.realpath(output)).toLowerCase(), output.toLowerCase());
const scratch = path.join(output, 'scratch'), profile = path.join(scratch, 'profile');
const oldLibrary = path.join(profile, 'extensions'), settingsFile = path.join(profile, 'extension-library.json');
const destinationParent = path.join(scratch, '更换位置的独立共享目录-供多个文字作品共用');
const destination = path.join(destinationParent, 'vns-packages');
const contentRoot = path.join(scratch, 'content-root');
const priorEnvironment = { content: process.env.VNS_CONTENT_ROOT, test: process.env.VNS_TEST_ROOT };
const checks: { name: string; durationMs: number }[] = [], screenshots: string[] = [], rendererErrors: string[] = [];
const evidence: Record<string, unknown> = {}, processes: { pid?: number; exited: boolean; forced?: boolean }[] = [];
const renderers = new Set<string>();
let app: ElectronApplication | undefined, page: Page | undefined, phase = '准备', failure = '';
let fixture: Awaited<ReturnType<typeof createStorageFixture>>, assetId = '', mediaPath = '', projectBytes: Buffer;
let cachedHashes: Record<string, string>, sourceHashes: Record<string, string>, originalImage: Buffer;
const button = (scope: Page | Locator, name: string) => scope.getByRole('button', { name, exact: true });
const manager = () => page!.getByRole('dialog', { name: '扩展', exact: true });
const settings = () => page!.getByRole('dialog', { name: '包库设置', exact: true });
const preview = () => settings().getByRole('region', { name: '包库迁移预览', exact: true });
const read = async () => parseProject(JSON.parse(await fs.readFile(fixture.recipientFile, 'utf8'))).project;
const absent = async (file: string) => assert.rejects(fs.stat(containedStoragePath(scratch, file)), { code: 'ENOENT' });

async function shot(name: string) {
  await page!.evaluate(async () => { await document.fonts.ready; await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))); });
  const file = name + '.png'; await page!.screenshot({ path: path.join(output, file) }); screenshots.push(file);
}

async function check(name: string, work: () => Promise<void>) {
  phase = name; const started = Date.now(); await work(); checks.push({ name, durationMs: Date.now() - started });
  await fs.writeFile(path.join(output, 'progress.json'), JSON.stringify({ checks, screenshots, evidence }, null, 2));
  console.log('通过：' + name);
}

async function openEditor() {
  app = await launchDesktopFixture({ root, profile, projectFile: fixture.recipientFile, devUrl: '' });
  processes.push({ pid: app.process().pid, exited: false });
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

async function closeEditor() {
  if (!app) return;
  const owned = app, child = owned.process(), record = processes.find(item => item.pid === child.pid)!;
  app = undefined; page = undefined;
  const exited = () => child.exitCode !== null || child.signalCode !== null;
  try { await owned.close(); await expect.poll(exited, { timeout: 15_000 }).toBe(true); }
  catch (error) {
    if (!exited()) { record.forced = true; child.kill(); await expect.poll(exited, { timeout: 15_000 }).toBe(true); }
    throw error;
  } finally { record.exited = exited(); }
}

async function choose(file?: string) {
  if (file) containedStoragePath(scratch, file);
  await app!.evaluate(({ dialog }, selected) => {
    dialog.showOpenDialog = async () => ({ canceled: !selected, filePaths: selected ? [selected] : [] });
  }, file ?? '');
}

async function openManager() {
  if (!await manager().isVisible()) await button(page!, '扩展').click();
  await expect(manager()).toBeVisible();
}

async function openSettings() {
  await openManager(); await openExtensionDisclosure(manager(), '更多操作'); await button(manager(), '包库设置…').click();
  await expect(settings()).toBeVisible(); await expect(button(settings(), '选择新位置…')).toBeEnabled();
}

async function selectLocation(directory: string) {
  await choose(directory); await button(settings(), '选择新位置…').click();
  await expect(button(settings(), '选择新位置…')).toBeEnabled();
}

async function addVersion(folder: string) {
  await openManager(); await choose(path.join(folder, 'extension.vns.json'));
  await button(manager(), '选择本地扩展…').click();
  await expect(button(manager(), '选择本地扩展…')).toBeEnabled();
  await expect(manager().locator(`[data-extension-id="${storageMetadata.id}"]`).first()).toBeVisible();
}

async function picture() {
  if (await manager().isVisible()) await button(manager(), '关闭扩展').click();
  await page!.locator('[data-workspace-tab="assets"]').click();
  const browser = page!.locator('.content-workspace[aria-label="资源管理器"]');
  await expect(browser).toBeVisible(); await browser.getByLabel('资源显示范围', { exact: true }).selectOption('folder');
  await browser.locator(`[data-content-package-id="${storageMetadata.id}"]`).click();
  const project = parseProject(JSON.parse(await fs.readFile(fixture.recipientFile, 'utf8'))).project;
  const entry = contentPackageCatalog(project).packages.find(item => item.record.id === storageMetadata.id);
  assert.ok(entry); assert.ok(entry.locations.has('asset:' + assetId));
  for (const folder of packageFolderTrail(entry, entry.locations.get('asset:' + assetId))) {
    await browser.locator(`[data-content-key=${JSON.stringify('package-folder:' + folder.id)}]`).dblclick();
  }
  await browser.locator(`[data-content-key="asset:${assetId}"]`).dblclick();
  const dialog = page!.getByRole('dialog', { name: '资源详情 ' + storageNames.asset, exact: true });
  await expect(dialog).toBeVisible(); const image = dialog.locator('.resource-preview-media img');
  await expect(image).toHaveJSProperty('naturalWidth', storageImageSize.width);
  await expect(image).toHaveJSProperty('naturalHeight', storageImageSize.height);
  const bytes = await page!.evaluate(async relative => {
    const response = await fetch(window.studio!.assetUrl(relative));
    if (!response.ok) throw new Error('共享图片读取失败：' + response.status);
    return Array.from(new Uint8Array(await response.arrayBuffer()));
  }, mediaPath);
  assert.equal(storageHash(Buffer.from(bytes)), storageHash(originalImage));
  await shot('图片可用-' + screenshots.length); await button(dialog, '关闭资源预览').click();
}

async function untouched() {
  assert.deepEqual(await fs.readFile(fixture.recipientFile), projectBytes, '迁移不能改写作品。');
  assert.deepEqual(await storageTreeHashes(fixture.folder), sourceHashes, '迁移不能改写发行包。');
}

try {
  await fs.mkdir(path.join(contentRoot, 'extensions'), { recursive: true }); await fs.mkdir(path.join(contentRoot, 'templates'));
  await fs.mkdir(destinationParent); process.env.VNS_CONTENT_ROOT = contentRoot; delete process.env.VNS_TEST_ROOT;
  const html = await fs.readFile(path.join(root, 'dist/index.html'), 'utf8');
  const binaries = ['dist/index.html', 'dist-desktop/main.cjs', 'dist-desktop/preload.cjs',
    ...[...html.matchAll(/(?:src|href)="(\.\/assets\/[^"?#]+\.(?:js|css))"/g)].map(match => 'dist/' + match[1].slice(2))];
  evidence.build = await Promise.all(binaries.map(async file => ({ file, sha256: await storageDigest(path.join(root, file)) })));
  fixture = await createStorageFixture(scratch); sourceHashes = await storageTreeHashes(fixture.folder);
  originalImage = await fs.readFile(fixture.authorImage);
  const author = parseProject(JSON.parse(await fs.readFile(fixture.authorFile, 'utf8'))).project;
  const nextFolder = await exportExtension(author, path.dirname(fixture.authorFile), path.join(scratch, 'packages'), { pages: ['say'], blueprints: [storageIds.graph] }, { ...storageMetadata, version: '1.1.0' });
  const finalFolder = await exportExtension(author, path.dirname(fixture.authorFile), path.join(scratch, 'packages'), { pages: ['say'], blueprints: [storageIds.graph] }, { ...storageMetadata, version: '1.2.0' });
  await openEditor();

  await check('实际导入与安装，包库显示两个缓存版本', async () => {
    await addVersion(fixture.folder);
    await manager().locator(`[data-extension-id="${storageMetadata.id}"]`).click();
    await button(manager(), '添加到项目').click();
    const review = manager().getByRole('region', { name: '影响预览', exact: true });
    await button(review, '确认添加').click(); await expect(review).toBeHidden();
    const installed = await read(), record = installed.extensions?.installed.find(item => item.id === storageMetadata.id); assert.ok(record);
    assetId = record.idMap[storageIds.asset]; mediaPath = installed.assets.find(asset => asset.id === assetId)!.path;
    assert.equal(installed.schemaVersion, 10); await absent(path.join(path.dirname(fixture.recipientFile), mediaPath));
    await addVersion(nextFolder); cachedHashes = await storageTreeHashes(oldLibrary); projectBytes = await fs.readFile(fixture.recipientFile);
    await openSettings(); await expect(settings().locator('[data-library-current]')).toHaveText(oldLibrary);
    await expect(settings().locator('[data-library-versions]')).toHaveText('2 个');
    await expect(settings().locator('[data-library-bundled]')).toHaveText(path.join(contentRoot, 'extensions'));
    await shot('01-包库位置');
  });

  await check('文件夹选择与迁移预览取消无写入，Esc保留扩展页与焦点', async () => {
    await choose(); await button(settings(), '选择新位置…').click(); await expect(button(settings(), '选择新位置…')).toBeEnabled();
    await expect(preview()).toBeHidden(); await absent(settingsFile); await absent(destination);
    await selectLocation(destinationParent); await expect(preview()).toBeVisible();
    await expect(preview().locator('[data-library-preview-versions]')).toHaveText('2 个');
    await expect(button(settings(), '复制并切换')).toBeEnabled();
    await absent(settingsFile); await absent(destination); await shot('02-纯读迁移预览');
    await button(settings(), '取消迁移').click(); await expect(preview()).toBeHidden();
    await absent(destination); assert.deepEqual(await storageTreeHashes(oldLibrary), cachedHashes); await untouched();
    await page!.keyboard.press('Escape'); await expect(settings()).toBeHidden(); await expect(manager()).toBeVisible();
    await expect(manager().locator('.extension-more > summary')).toBeFocused(); await openSettings();
  });

  await check('工程内目录与已有目标被拒绝且不改动文件', async () => {
    await selectLocation(path.dirname(fixture.recipientFile)); await expect(settings().getByRole('alert')).toBeVisible();
    if (await preview().isVisible()) await expect(button(settings(), '复制并切换')).toBeDisabled();
    await absent(path.join(path.dirname(fixture.recipientFile), 'vns-packages'));
    const occupiedParent = path.join(scratch, 'occupied'), occupied = path.join(occupiedParent, 'vns-packages');
    await fs.mkdir(occupied, { recursive: true }); const sentinel = path.join(occupied, 'retain.txt'); await fs.writeFile(sentinel, '保持原样', { flag: 'wx' });
    await selectLocation(occupiedParent); await expect(settings().getByRole('alert')).toBeVisible();
    if (await preview().isVisible()) await expect(button(settings(), '复制并切换')).toBeDisabled();
    assert.equal(await fs.readFile(sentinel, 'utf8'), '保持原样'); await absent(settingsFile); await untouched();
    await shot('03-已有目标保护');
  });

  await check('预览之后源素材被修改时拒绝切换', async () => {
    await selectLocation(destinationParent); await expect(button(settings(), '复制并切换')).toBeEnabled();
    const imageFile = containedStoragePath(scratch, path.join(oldLibrary, storageHash(storageMetadata.id + '@' + storageMetadata.version), mediaPath));
    const changed = Buffer.from(originalImage); changed[changed.length - 1] ^= 1;
    await fs.writeFile(imageFile, changed);
    try {
      await button(settings(), '复制并切换').click(); await expect(settings().getByRole('alert')).toBeVisible();
      await expect(button(settings(), '选择新位置…')).toBeEnabled(); await expect(button(settings(), '复制并切换')).toBeDisabled();
      await absent(settingsFile); await absent(destination); await untouched(); await shot('04-源文件变化保护');
    } finally { await fs.writeFile(imageFile, originalImage); }
    assert.deepEqual(await storageTreeHashes(oldLibrary), cachedHashes);
  });

  await check('窄窗完整预览，复制全部版本后立即切换并保留旧库', async () => {
    await selectLocation(destinationParent); await expect(button(settings(), '复制并切换')).toBeEnabled();
    await app!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(560, 800));
    const overflow = await settings().evaluate(element => ({ width: element.getBoundingClientRect().width, viewport: innerWidth, content: [...element.querySelectorAll('.extension-library-location-content, dd')].filter(node => node.scrollWidth > node.clientWidth + 1).map(node => node.className) }));
    assert.equal(overflow.viewport, 560); assert.ok(overflow.width <= overflow.viewport); assert.deepEqual(overflow.content, []); await shot('05-窄窗预览');
    await app!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1600, 1000));
    await button(settings(), '复制并切换').click();
    await expect(settings().getByRole('status', { name: '包库切换结果' })).toBeVisible();
    await expect(settings().locator('[data-library-current]')).toHaveText(destination);
    await expect(settings().locator('[data-library-previous]')).toHaveText(oldLibrary);
    assert.deepEqual(await storageTreeHashes(oldLibrary), cachedHashes); assert.deepEqual(await storageTreeHashes(destination), cachedHashes);
    const configuration = JSON.parse(await fs.readFile(settingsFile, 'utf8'));
    assert.deepEqual(configuration, { formatVersion: 1, directory: destination }); evidence.configuration = configuration;
    await untouched(); await shot('06-复制并切换成功'); await button(settings(), '完成').click();
    const state = await page!.evaluate(async project => window.studio!.extensionStorage!(project, 'verification.extension-storage'), await read());
    containedStoragePath(destination, state.directory); assert.deepEqual(state.problems, []); assert.equal(state.sharedFiles, 1); evidence.storage = state;
    await picture();
  });

  await check('旧库离线后重启使用新库，新导入版本写到新位置', async () => {
    await closeEditor(); const parked = containedStoragePath(scratch, path.join(scratch, 'parked-old-library'));
    containedStoragePath(scratch, oldLibrary); await fs.rename(oldLibrary, parked);
    await openEditor(); await openSettings(); await expect(settings().locator('[data-library-current]')).toHaveText(destination);
    await expect(settings().locator('[data-library-versions]')).toHaveText('2 个'); await button(settings(), '关闭').click();
    await picture(); await addVersion(finalFolder); await openSettings();
    await expect(settings().locator('[data-library-versions]')).toHaveText('3 个');
    const manifest = JSON.parse(await fs.readFile(path.join(destination, storageHash(storageMetadata.id + '@1.2.0'), 'extension.vns.json'), 'utf8'));
    assert.equal(manifest.version, '1.2.0'); await absent(oldLibrary); assert.deepEqual(await storageTreeHashes(parked), cachedHashes);
    await untouched(); await shot('07-重启与新版本导入'); await button(settings(), '关闭').click();
  });
  await check('自定义包库失联明确提示，导入不重建空库', async () => {
    await closeEditor(); const parked = containedStoragePath(scratch, path.join(scratch, 'parked-new-library'));
    containedStoragePath(scratch, destination); await fs.rename(destination, parked);
    const configuration = await fs.readFile(settingsFile);
    try {
      await openEditor(); await openSettings(); await expect(settings().getByRole('alert')).toBeVisible();
      await expect(settings().locator('[data-library-current]')).toHaveText(destination); await shot('08-包库失联提示');
      await button(settings(), '关闭').click(); await choose(path.join(finalFolder, 'extension.vns.json'));
      await button(manager(), '选择本地扩展…').click(); await expect(button(manager(), '选择本地扩展…')).toBeEnabled();
      await expect(manager().getByRole('alert')).toBeVisible(); await absent(destination); await absent(oldLibrary);
      assert.deepEqual(await fs.readFile(settingsFile), configuration); await untouched();
    } finally { await closeEditor(); await fs.rename(parked, destination); }
  });
  await check('损坏的本机设置不被默认库或导入操作覆盖', async () => {
    const configuration = await fs.readFile(settingsFile), damaged = Buffer.from('{"formatVersion":');
    await fs.writeFile(settingsFile, damaged);
    try {
      await openEditor(); await openSettings(); await expect(settings().getByRole('alert')).toBeVisible();
      await shot('09-损坏设置提示'); await button(settings(), '关闭').click();
      await choose(path.join(finalFolder, 'extension.vns.json')); await button(manager(), '选择本地扩展…').click();
      await expect(button(manager(), '选择本地扩展…')).toBeEnabled(); await expect(manager().getByRole('alert')).toBeVisible();
      assert.deepEqual(await fs.readFile(settingsFile), damaged); await absent(oldLibrary); await untouched();
    } finally { await closeEditor(); await fs.writeFile(settingsFile, configuration); }
  });
  assert.deepEqual(rendererErrors, []); await closeEditor();
} catch (error) {
  failure = error instanceof Error ? error.stack ?? error.message : String(error);
  console.error('失败：' + phase + '\n' + failure);
  if (page) await shot('failure').catch(() => undefined);
} finally {
  try { await closeEditor(); } catch (error) { failure ||= String(error); }
  for (const [name, value] of [['VNS_CONTENT_ROOT', priorEnvironment.content], ['VNS_TEST_ROOT', priorEnvironment.test]] as const) {
    if (value === undefined) delete process.env[name]; else process.env[name] = value;
  }
  const cleanup: { removed: string[]; absent: string[]; errors: string[] } = { removed: [], absent: [], errors: [] };
  try {
    assert.equal((await fs.realpath(output)).toLowerCase(), output.toLowerCase());
    assert.equal(path.dirname(output).toLowerCase(), parent.toLowerCase());
    const target = containedStoragePath(output, scratch); assert.equal(target, path.join(output, 'scratch'));
    assert.equal((await fs.realpath(target)).toLowerCase(), target.toLowerCase());
    assert.ok((await fs.lstat(target)).isDirectory());
    await fs.rm(target, { recursive: true, force: false, maxRetries: 0 }); cleanup.removed.push(target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') cleanup.absent.push(scratch);
    else cleanup.errors.push(String(error));
  }
  if (cleanup.errors.length) failure ||= cleanup.errors.join('\n');
  await fs.writeFile(path.join(output, 'cleanup.json'), JSON.stringify(cleanup, null, 2));
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify({ ok: !failure, phase, failure, checks, screenshots, rendererErrors, renderers: [...renderers], processes, evidence, cleanup }, null, 2));
  console.log(output); if (failure) process.exitCode = 1;
}
