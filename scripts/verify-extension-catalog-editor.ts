import assert from 'node:assert/strict';
import { uiImageFixturePng } from './lib/ui-image-fixture';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { blueprintNodeDefaults, createBlueprintGraph } from '../src/core/blueprint';
import { packageFilePath, type ExtensionSelection } from '../src/core/extension-authoring';
import { extensionCoverFile, extensionCoverPath } from '../src/core/extension-cover';
import { extensionMediaPath } from '../src/core/extension-package';
import { compareExtensionVersions, type ExtensionManifest } from '../src/core/extensions';
import { readThemeSetting } from '../src/core/extension-theme';
import { createProject, type Project } from '../src/core/model';
import { pageAndBindingFormat } from '../src/core/project-format';
import { addProjectGraphs } from '../src/core/project-resources';
import { insertUiObject } from '../src/core/ui-objects';
import { exportExtension } from '../src/desktop/extension-export';
import { ExtensionLibrary, readExtensionFolder } from '../src/desktop/extension-library';
import { assetSourcePath, loadProject, saveProject } from '../src/desktop/project-store';
import { installedExecutable, launchDesktopFixture } from './lib/desktop-fixture';
import { retiredExtensionFixtureDirectory } from './lib/retired-extension-fixtures';
import { officialBasePackageId } from '../src/core/official-base-contract';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

if (installedExecutable) throw new Error('扩展目录验收仅使用隔离的开发构建。');
const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const parent = path.join(root, 'artifacts/extension-catalog-editor');
await fs.mkdir(parent, { recursive: true });
const output = await fs.mkdtemp(path.join(parent, 'run-')), scratch = path.join(output, 'scratch');
const profile = path.join(scratch, 'profile'), readerFile = path.join(scratch, 'reader/project.vns.json');
const packageParent = path.join(scratch, 'packages'), localLibrary = path.join(profile, 'extensions');
const legacyId = 'qa.catalog-00', legacyResource = 'theme_continue_indicator', imageAssetId = 'catalog_indicator', marker = 'QA_CATALOG';
const retiredCoverFolders = ['studio.wayfarer-kit-1.0.2', 'studio.neutral-1.0.3', 'studio.martial-growth-1.1.2'] as const;
const checks: string[] = [], screenshots: string[] = [], errors: string[] = [], renderers = new Set<string>();
const evidence: Record<string, unknown> = {}, sourceHashes = new Map<string, string>();
let app: ElectronApplication | undefined, main: Page | undefined, page: Page | undefined, phase = '准备隔离作品和本机库', failure = '';

const read = async () => (await loadProject(readerFile, undefined, null)).project;
const digest = async (file: string) => createHash('sha256').update(await fs.readFile(file)).digest('hex');
const manager = () => page!.getByRole('dialog', { name: '扩展', exact: true });
const browser = () => manager().getByRole('region', { name: '扩展列表', exact: true });
const detail = () => manager().getByRole('region', { name: '扩展详情', exact: true });
const review = () => manager().getByRole('region', { name: '影响预览', exact: true });
const button = (scope: Locator, name: string) => scope.getByRole('button', { name, exact: true });
const search = () => browser().getByRole('searchbox', { name: '搜索扩展', exact: true });
const filter = () => browser().getByRole('combobox', { name: '扩展内容类型', exact: true });
const status = () => browser().getByRole('combobox', { name: '扩展状态', exact: true });
const card = (id: string) => browser().locator(`.extension-card[data-extension-id="${id}"]`);
const viewport = () => browser().locator('.extension-list');
const record = (message: string) => { checks.push(message); console.log('通过：' + message); };
async function shot(name: string) { await page!.screenshot({ path: path.join(output, name + '.png') }); screenshots.push(name + '.png'); }

async function createPackage(index: number, version = '1.0.0') {
  const number = String(index).padStart(2, '0'), id = `qa.catalog-${number}`;
  const directory = path.join(scratch, `author-${number}-${version}`), work = createProject(`目录制作工程 ${number}`);
  work.id = `qa_catalog_author_${number}`;
  const selection: ExtensionSelection = { pages: [], blueprints: [] };
  if (index === 0) {
    await fs.mkdir(path.join(directory, 'assets'), { recursive: true });
    const file = path.join(directory, 'assets/indicator.png');
    await fs.writeFile(file, uiImageFixturePng(version !== '1.0.0'));
    work.assets.push({ id: imageAssetId, name: '目录验收提示图 ' + version, kind: 'image', category: 'ui', path: 'assets/indicator.png' });
    work.ui.continueIndicatorId = imageAssetId; work.ui.continueIndicatorWidth = version === '1.0.0' ? 25 : 75;
    selection.themes = ['continueIndicator'];
  } else {
    work.ui.pages = { ...work.ui.pages, say: { layout: 'custom' } };
    insertUiObject(work, 'ui:say', 'text', { name: '可编辑目录样例', text: `目录样例 ${number}`, x: .1, y: .7, width: .8, height: .1 });
    selection.pages = ['say'];
    if (index % 4 === 0) { work.ui.dialogueOpacity = .4 + index / 100; selection.themes = ['dialogueOpacity']; }
    if (index % 4 === 2) {
      const graph = createBlueprintGraph('function', '目录中的返回蓝图'), finish = blueprintNodeDefaults('return', 1);
      graph.id = `catalog_graph_${number}`; graph.nodes.push(finish);
      graph.links.push({ id: `catalog_link_${number}`, fromNodeId: graph.nodes[0].id, fromPinId: 'exec', toNodeId: finish.id, toPinId: 'exec_in' });
      addProjectGraphs(work, graph); selection.blueprints = [graph.id];
    }
    if (index % 4 === 3) {
      const presetId = `catalog_style_${number}`;
      work.ui.flowStyles = [{ id: presetId, name: '目录中的文字外观', style: { fontSize: 26, textColor: '#c6dfed', background: '#253442', radius: 12 } }];
      selection.flowStyles = [presetId];
    }
  }
  await fs.mkdir(directory, { recursive: true });
  const sourceFile = path.join(directory, 'project.vns.json'), saved = (await saveProject(sourceFile, work)).project;
  const folder = await exportExtension(saved, directory, packageParent, selection, {
    id, name: `目录样例 ${number}`, version, author: index % 2 === 0 ? '目录作者甲' : '目录作者乙', license: 'CC0-1.0',
    description: `${marker} ${index === 3 ? '雾中客栈描述' : '可编辑的本地界面样例'}。${'包含制作方提供的界面或外观，供本机隔离验收。'.repeat(index === 19 ? 8 : 1)}`,
  });
  if (index < 2) {
    const manifestFile = path.join(folder, 'extension.vns.json'), cover = path.join(folder, extensionCoverPath);
    const manifest = JSON.parse(await fs.readFile(manifestFile, 'utf8')) as ExtensionManifest;
    const image = new PNG({ width: 384, height: 216 });
    for (let offset = 0; offset < image.data.length; offset += 4) {
      image.data[offset] = version === '1.0.0' ? 40 : 116;
      image.data[offset + 1] = 56 + Math.floor(offset / (384 * 4)) / 2;
      image.data[offset + 2] = 130;
      image.data[offset + 3] = 255;
    }
    const bytes = PNG.sync.write(image);
    await fs.mkdir(path.dirname(cover), { recursive: true }); await fs.writeFile(cover, bytes);
    manifest.files.push({ path: extensionCoverPath, sha256: createHash('sha256').update(bytes).digest('hex') });
    await fs.writeFile(manifestFile, JSON.stringify(manifest));
  }
  const source = await readExtensionFolder(folder);
  assert.equal(source.manifest.id, id);
  assert.equal(source.manifest.version, version);
  if (index === 0) {
    const savedImage = saved.assets.find(asset => asset.id === imageAssetId), exportedImage = source.project.assets.find(asset => asset.id === imageAssetId);
    assert.ok(savedImage?.kind === 'image' && exportedImage?.kind === 'image');
    const imageDigest = await digest(assetSourcePath(directory, savedImage));
    assert.equal(exportedImage.path, packageFilePath(imageDigest, savedImage.path));
    assert.equal(await digest(assetSourcePath(folder, exportedImage)), imageDigest);
    assert.deepEqual(source.manifest.provides.map(item => item.kind), ['theme']);
    assert.deepEqual(source.manifest.files.map(file => file.path).sort(), [exportedImage.path, extensionCoverPath]);
    assert.ok(source.project.extensions?.credits?.some(credit => credit.id === id && credit.version === version && credit.themes?.includes('continueIndicator')));
    assert.equal(source.project.schemaVersion, pageAndBindingFormat(source.project));
  }
  for (const relative of ['extension.vns.json', 'project.vns.json', ...source.manifest.files.map(file => file.path)]) {
    const file = path.join(folder, relative); sourceHashes.set(file, await digest(file));
  }
  sourceHashes.set(sourceFile, await digest(sourceFile));
  return { folder, manifest: source.manifest };
}

async function fixtures() {
  await fs.mkdir(packageParent, { recursive: true });
  const library = new ExtensionLibrary(localLibrary, path.join(root, 'resources/extensions'));
  assert.ok((await library.list()).every(item => item.id !== 'studio.wayfarer-kit' && item.id !== 'studio.neutral'));
  for (const folder of retiredCoverFolders) {
    const local = retiredExtensionFixtureDirectory(root, folder), source = await readExtensionFolder(local);
    for (const relative of ['extension.vns.json', 'project.vns.json', ...source.manifest.files.map(file => file.path)]) {
      const file = path.join(local, relative); sourceHashes.set(file, await digest(file));
    }
    assert.deepEqual(await library.add(path.join(local, 'extension.vns.json')), source.manifest);
  }
  const fixtureManifests: ExtensionManifest[] = [];
  for (let index = 0; index < 20; index++) {
    const source = await createPackage(index);
    const imported = await library.add(path.join(source.folder, 'extension.vns.json'));
    assert.deepEqual(imported, source.manifest);
    fixtureManifests.push(source.manifest);
    if (index === 1) {
      const cover = extensionCoverFile(source.manifest); assert.ok(cover);
      const key = createHash('sha256').update(`${source.manifest.id}@${source.manifest.version}`).digest('hex');
      await fs.unlink(path.join(localLibrary, key, extensionMediaPath(cover.sha256, cover.path)));
    }
  }
  const update = await createPackage(0, '2.0.0'), latest = new Map<string, ExtensionManifest>();
  for (const manifest of await library.list()) {
    const existing = latest.get(manifest.id);
    if (!existing || compareExtensionVersions(manifest.version, existing.version) > 0) latest.set(manifest.id, manifest);
  }
  const catalog = [...latest.values()].filter(item => item.id !== officialBasePackageId);
  for (const manifest of fixtureManifests) assert.deepEqual(latest.get(manifest.id), manifest);
  const legacySource = fixtureManifests.find(manifest => manifest.id === legacyId); assert.ok(legacySource);
  const reader = createProject('扩展目录验收：接收方自己的故事'); reader.id = 'qa_catalog_reader';
  const passage = reader.nodes.find(node => node.kind === 'passage'); assert.ok(passage?.kind === 'passage');
  passage.lines[0].text = '换对白继续图标后，仍然是接收方自己的故事。';
  reader.variables.push({ id: 'catalog_progress', name: '保留的通关记录', type: 'number', initial: 17, persistent: true });
  await fs.mkdir(path.join(path.dirname(readerFile), 'assets'), { recursive: true });
  await fs.writeFile(path.join(path.dirname(readerFile), 'assets/original.png'), uiImageFixturePng());
  reader.assets.push({ id: imageAssetId, name: '接收方原来的提示图', kind: 'image', category: 'ui', path: 'assets/original.png' });
  reader.ui.continueIndicatorId = imageAssetId; reader.ui.continueIndicatorWidth = 40;
  reader.ui.menuShortcutPage = 'pause'; reader.ui.disabledPages = ['staff'];
  await saveProject(readerFile, reader);
  return { catalog, legacySource, update, original: await read() };
}

async function openEditor(title: string) {
  app = await launchDesktopFixture({ root, profile, projectFile: readerFile });
  main = await app.firstWindow(); main.setDefaultTimeout(12_000); main.on('pageerror', error => errors.push(error.message));
  await expect(main.locator('.project-title strong')).toHaveText(title, { timeout: 45_000 });
  assert.equal(fileURLToPath(main.url()), path.join(root, 'dist/index.html'));
  assert.equal(path.resolve(await app.evaluate(({ app }) => app.getPath('userData'))), path.resolve(profile));
}

async function resize(width: number, height: number) {
  await app!.evaluate(({ BrowserWindow }, size) => {
    const window = BrowserWindow.getAllWindows().find(candidate => candidate.webContents.getURL().endsWith('#extensions'));
    if (!window) throw new Error('扩展验收窗口不存在。');
    if (window.isMaximized()) window.unmaximize();
    window.setMinimumSize(480, 640); window.setContentSize(size.width, size.height);
  }, { width, height });
  await expect.poll(() => page!.evaluate(target => Math.abs(window.innerWidth - target), width)).toBeLessThanOrEqual(1);
}

async function closeEditor() {
  if (!app) return;
  const child = app.process(); await app.close();
  await expect.poll(() => child.exitCode !== null || child.signalCode !== null).toBe(true);
  app = undefined; main = undefined; page = undefined;
}

async function openManager() {
  const opened = app!.waitForEvent('window', { predicate: candidate => candidate !== main });
  await main!.getByRole('button', { name: '扩展', exact: true }).click();
  page = await opened; await page.waitForURL('**#extensions'); page.setDefaultTimeout(12_000);
  page.on('pageerror', error => errors.push(error.message)); await page.evaluate('globalThis.__name = value => value');
  await resize(1420, 900);
  for (const source of await page.locator('script[type="module"][src]').evaluateAll(nodes => nodes.map(node => (node as HTMLScriptElement).src))) renderers.add(path.posix.basename(source));
  await expect(manager()).toBeVisible(); await expect(manager()).toHaveAttribute('aria-modal', 'false'); await expect(browser()).toBeVisible();
  await expect(browser().locator('.extension-catalog-heading')).not.toContainText('正在读取');
}

async function expectManagerClosed() {
  const closing = page!;
  await Promise.all([closing.waitForEvent('close'), closing.keyboard.press('Escape').catch(error => {
    if (!/Target page, context or browser has been closed/.test(String(error))) throw error;
  })]);
  await expect(main!.locator('.project-title strong')).toBeVisible();
}

async function visibleIds() {
  return browser().locator('.extension-card').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-extension-id')!).sort());
}

async function expectIds(manifests: ExtensionManifest[]) {
  await expect.poll(visibleIds).toEqual(manifests.map(item => item.id).sort());
  await expect(browser().locator('.extension-catalog-heading')).toContainText(`${manifests.length} 个扩展`);
}

async function listState() {
  return {
    query: await search().inputValue(), kind: await filter().inputValue(),
    scroll: await viewport().evaluate(node => node.scrollTop), focus: await page!.evaluate(() => document.activeElement?.getAttribute('data-extension-id')),
  };
}

async function expectListState(saved: Awaited<ReturnType<typeof listState>>, id: string) {
  await expect(browser()).toBeVisible(); await expect(detail()).toBeHidden(); await expect(search()).toHaveValue(saved.query);
  await expect(filter()).toHaveValue(saved.kind); await expect(card(id)).toBeFocused();
  await expect.poll(async () => Math.abs(await viewport().evaluate(node => node.scrollTop) - saved.scroll)).toBeLessThanOrEqual(2);
}

async function noHorizontalOverflow(label: string) {
  const layout = await manager().evaluate(element => {
    const bounds = element.getBoundingClientRect();
    const selectors = ['.extension-workspace', '.extension-browser', '.extension-list', '.extension-card-grid', '.extension-browser-tools', '.extension-toolbar', '.extension-main', '.extension-detail', '.extension-review'];
    const overflow = selectors.flatMap(selector => Array.from(element.querySelectorAll<HTMLElement>(selector)).flatMap(node => {
      if (!node.getClientRects().length) return [];
      const rect = node.getBoundingClientRect();
      return node.scrollWidth > node.clientWidth + 1 || rect.left < -1 || rect.right > window.innerWidth + 1 ? [{ selector, clientWidth: node.clientWidth, scrollWidth: node.scrollWidth, left: rect.left, right: rect.right }] : [];
    }));
    return { width: window.innerWidth, height: window.innerHeight, left: bounds.left, top: bounds.top, dialogWidth: bounds.width, dialogHeight: bounds.height, overflow };
  });
  assert.ok(Math.abs(layout.dialogWidth - layout.width) <= 1 && Math.abs(layout.dialogHeight - layout.height) <= 1);
  assert.ok(Math.abs(layout.left) <= 1 && Math.abs(layout.top) <= 1); assert.deepEqual(layout.overflow, [], label);
  evidence[label] = layout;
}

async function confirm(action: string, confirmation: string) {
  await button(detail(), action).click(); await expect(review()).toBeVisible();
  await expect(button(review(), confirmation)).toBeEnabled(); await button(review(), confirmation).click();
  await expect(review()).toBeHidden(); await expect(detail()).toBeVisible();
  await saveChanges();
}

async function saveChanges() {
  await button(manager(), '保存作品').click();
  await expect(button(manager(), '保存作品')).toBeHidden();
  await expect(main!.locator('.workbench-save-state')).toHaveAttribute('data-unsaved', 'false');
}

function workData(project: Project) {
  return { id: project.id, name: project.name, nodes: project.nodes, chapters: project.chapters, scenes: project.scenes, entryId: project.entryId, variables: project.variables, characters: project.characters, blueprints: project.blueprints };
}

try {
  const fixture = await fixtures(); await openEditor(fixture.original.name); const initialBytes = await fs.readFile(readerFile);
  await openManager(); await expectIds(fixture.catalog);
  phase = '默认整页网格';
  await expect(detail()).toBeHidden(); await expect(review()).toBeHidden(); await expect(manager().locator('.extension-main')).toBeHidden();
  await expect(manager().getByRole('button', { name: '添加到项目', exact: true })).toBeHidden();
  await noHorizontalOverflow('宽窗整页');
  const grid = await browser().locator('.extension-card-grid').evaluate(node => ({ columns: getComputedStyle(node).gridTemplateColumns.split(' ').length, width: node.getBoundingClientRect().width }));
  assert.ok(grid.columns >= 3 && grid.width > 1300);
  await shot('01-默认整页网格'); evidence.catalog = fixture.catalog.map(item => ({ id: item.id, version: item.version, kinds: item.provides.map(resource => resource.kind) }));
  record('二十个本地样例、显式导入的历史包与随附玩法一起出现在多列整页网格；初始不打开详情或添加预览。');

  phase = '封面、缺图和更多操作';
  await search().fill(legacyId);
  await expect(card(legacyId).locator('[data-extension-cover]')).toHaveAttribute('data-extension-cover', 'ready');
  await expect(card(legacyId).locator('img')).toHaveAttribute('loading', 'lazy');
  await expect(card(legacyId).locator('img')).toHaveAttribute('src', /^studio-asset:\/\/extension-cover\/qa\.catalog-00\/1\.0\.0\//);
  const more = manager().locator('.extension-more > summary');
  await expect(button(manager(), '包库设置…')).toBeHidden(); await more.focus(); await more.press('Enter');
  await expect(button(manager(), '包库设置…')).toBeVisible(); await page!.keyboard.press('Escape');
  await expect(button(manager(), '包库设置…')).toBeHidden(); await expect(more).toBeFocused();
  await card(legacyId).click(); await expect(detail().getByRole('img', { name: '目录样例 00 · 封面预览' })).toBeVisible();
  await expect(button(detail(), '添加到项目')).toBeVisible(); await expect(button(detail(), '创建开发副本…')).toBeHidden();
  await button(manager(), '返回扩展列表').click();
  await search().fill('qa.catalog-01'); await expect(card('qa.catalog-01').locator('[data-extension-cover]')).toHaveAttribute('data-extension-cover', 'missing');
  await search().fill('qa.catalog-02'); await expect(card('qa.catalog-02').locator('[data-extension-cover]')).toHaveAttribute('data-extension-cover', 'missing');
  await search().fill('');
  assert.deepEqual(await fs.readFile(readerFile), initialBytes);
  record('卡片懒加载本机封面，缺图保持占位；详情显示同版本封面和主要操作，高级入口默认折叠。');

  phase = '显式导入的测试样本真实封面';
  for (const [id, version] of [['studio.wayfarer-kit', '1.0.2'], ['studio.martial-growth', '1.1.2'], ['studio.neutral', '1.0.3']]) {
    await search().fill(id);
    await expect(card(id).locator('[data-extension-cover]')).toHaveAttribute('data-extension-cover', 'ready');
    await card(id).click(); await expect(detail().locator('[data-extension-cover]')).toHaveAttribute('data-extension-cover', 'ready');
    const image = detail().locator('[data-extension-cover] img');
    await expect(image).toHaveAttribute('src', new RegExp(`/${version.replaceAll('.', '\\.')}/`));
    assert.deepEqual(await image.evaluate(node => [(node as HTMLImageElement).naturalWidth, (node as HTMLImageElement).naturalHeight]), [1280, 720]);
    await shot(`cover-${id}`); await button(manager(), '返回扩展列表').click();
  }
  await search().fill('');
  assert.deepEqual(await fs.readFile(readerFile), initialBytes);
  record('显式导入的行旅完整界面、中性界面和松风玩法均在卡片和详情显示本地示意图，浏览不修改作品。');

  phase = '制作向导 Esc 不关闭父列表';
  await button(manager(), '制作扩展…').click();
  const author = page!.getByRole('dialog', { name: '制作扩展', exact: true }); await expect(author).toBeVisible(); await expect(author).toHaveAttribute('aria-modal', 'true');
  await page!.keyboard.press('Escape'); await expect(author).toBeHidden(); await expect(manager()).toBeVisible();
  await expect(browser()).toBeVisible(); await expect(detail()).toBeHidden(); await expectIds(fixture.catalog);
  assert.deepEqual(await fs.readFile(readerFile), initialBytes);
  record('列表打开制作向导后，Esc 只关闭向导，父扩展列表继续显示，作品未改写。');

  phase = '名称作者编号描述搜索和类型筛选';
  for (const query of ['目录样例 19', '目录作者甲', 'QA.CATALOG-12', '雾中客栈描述']) {
    await search().fill(query);
    const lower = query.toLocaleLowerCase();
    await expectIds(fixture.catalog.filter(item => `${item.name} ${item.id} ${item.description} ${item.author}`.toLocaleLowerCase().includes(lower)));
  }
  await search().fill(marker);
  for (const [name, kind] of [['界面', 'page'], ['蓝图', 'blueprint'], ['基础主题', 'theme'], ['节点外观预设', 'flowStyle']] as const) {
    await filter().selectOption({ label: name }); await expect(filter()).toHaveValue(kind);
    const expected = fixture.catalog.filter(item => item.description.includes(marker) && item.provides.some(resource => resource.kind === kind));
    assert.ok(expected.length > 0); await expectIds(expected);
  }
  await search().fill('不存在的目录内容'); await expectIds([]);
  await expect(browser().getByRole('heading', { name: '没有匹配的扩展', exact: true })).toBeVisible();
  await shot('02-无匹配内容'); await button(browser(), '清除筛选').click(); await expectIds(fixture.catalog);
  await expect(search()).toHaveValue(''); await expect(filter()).toHaveValue('all');
  await button(manager(), '本项目使用').click(); await expectIds([]);
  await expect(browser().getByRole('heading', { name: '本项目尚未添加扩展', exact: true })).toBeVisible();
  await button(browser(), '浏览本机扩展').click(); await expectIds(fixture.catalog);
  record('名称、作者、大小写不同的编号和描述都能搜索；四种内容筛选与搜索叠加，空态可清除或前往本机库。');

  phase = '详情返回保留筛选滚动焦点';
  await search().fill(marker); await filter().selectOption({ label: '界面' });
  await viewport().hover(); await page!.mouse.wheel(0, 6000);
  await expect.poll(() => viewport().evaluate(node => node.scrollTop)).toBeGreaterThan(100);
  const lastId = 'qa.catalog-19'; await card(lastId).focus(); const before = await listState();
  await card(lastId).press('Enter'); await expect(detail()).toBeVisible(); await expect(browser()).toBeHidden();
  await expect(button(manager(), '返回扩展列表')).toBeFocused();
  await noHorizontalOverflow('宽窗详情'); await shot('03-独立详情');
  await button(manager(), '返回扩展列表').click(); await expectListState(before, lastId);
  await card(lastId).press('Enter'); await expect(detail()).toBeVisible(); await page!.keyboard.press('Escape');
  await expectListState(before, lastId); evidence.returnState = { before, after: await listState() };
  await shot('04-返回保留滚动焦点');
  await button(manager(), '本项目使用').click(); await expect(search()).toHaveValue(''); await expect(filter()).toHaveValue('all');
  await button(manager(), '本机可用').click(); await expect(search()).toHaveValue(marker); await expect(filter()).toHaveValue('page');
  await expect.poll(async () => Math.abs(await viewport().evaluate(node => node.scrollTop) - before.scroll)).toBeLessThanOrEqual(2);
  record('回车打开详情，返回按钮与 Esc 都还原搜索、类型、滚动和卡片焦点；两个来源列表分别保留筛选。');

  phase = '影响预览到关闭的 Esc 链';
  await search().fill(''); await filter().selectOption('all');
  await card(legacyId).click(); await expect(detail()).toBeVisible(); await button(detail(), '添加到项目').click();
  await expect(review()).toBeVisible(); await expect(button(review(), '确认添加')).toBeEnabled();
  await expect(review()).toContainText('目录验收提示图 1.0.0'); await shot('05-主题添加预览');
  await page!.keyboard.press('Escape'); await expect(review()).toBeHidden(); await expect(detail()).toBeVisible();
  await expect(button(detail(), '添加到项目')).toBeFocused(); assert.deepEqual(await fs.readFile(readerFile), initialBytes);
  await page!.keyboard.press('Escape'); await expect(browser()).toBeVisible(); await expect(card(legacyId)).toBeFocused(); await expect(manager()).toBeVisible();
  await expectManagerClosed(); assert.deepEqual(await fs.readFile(readerFile), initialBytes);
  record('Esc 依次取消影响预览、回到详情、回到列表、关闭扩展；取消时接收作品逐字节未改，焦点回到原操作。');

  phase = '真实旧主题添加采用恢复';
  await openManager(); await card(legacyId).click(); await confirm('添加到项目', '确认添加');
  const added = await read(), installed = added.extensions?.installed.find(item => item.id === legacyId); assert.ok(installed);
  assert.ok(added.schemaVersion >= fixture.original.schemaVersion); assert.equal(installed.version, '1.0.0'); assert.deepEqual(added.ui, fixture.original.ui);
  assert.deepEqual(workData(added), workData(fixture.original));
  const imageId = installed.idMap[imageAssetId]; assert.ok(imageId); assert.notEqual(imageId, fixture.original.ui.continueIndicatorId);
  const indicator = added.assets.find(item => item.id === imageId); assert.ok(indicator);
  const manifest = fixture.legacySource;
  const cover = extensionCoverFile(manifest); assert.ok(cover);
  const imageFile = manifest.files.find(file => extensionMediaPath(file.sha256, file.path) === indicator.path); assert.ok(imageFile);
  const cacheKey = createHash('sha256').update(`${manifest.id}@${manifest.version}`).digest('hex');
  assert.equal(await digest(path.join(localLibrary, cacheKey, indicator.path)), imageFile.sha256);
  assert.equal(added.assets.some(asset => asset.path.includes(cover.sha256)), false);
  await button(manager(), '返回扩展列表').click(); await expect(card(legacyId).locator('.extension-card-status')).toHaveText('已添加');
  await search().fill('目录作者甲'); await filter().selectOption({ label: '基础主题' }); await expectIds([installed.manifest]);
  await button(manager(), '本机可用').click(); await expect(search()).toHaveValue(''); await expect(filter()).toHaveValue('all');
  await expect(card(legacyId).locator('.extension-card-status')).toHaveText('已添加');
  await button(manager(), '本项目使用').click(); await expect(search()).toHaveValue('目录作者甲'); await expect(filter()).toHaveValue('theme');
  await card(legacyId).click();
  const theme = () => detail().locator(`[data-extension-resource="${legacyResource}"]`);
  await button(theme(), '采用对白继续图标').click(); await expect(review()).toBeVisible(); await expect(review()).toContainText('目录验收提示图 1.0.0');
  await expect(button(review(), '确认采用')).toBeEnabled(); await button(review(), '确认采用').click(); await expect(review()).toBeHidden();
  await saveChanges();
  const adopted = await read(); assert.deepEqual(readThemeSetting(adopted.ui, 'continueIndicator'), { assetId: imageId, value: 25 });
  assert.deepEqual(adopted.ui, { ...fixture.original.ui, continueIndicatorId: imageId, continueIndicatorWidth: 25 });
  assert.deepEqual(workData(adopted), workData(fixture.original)); await shot('06-旧主题实际采用');
  await button(theme(), '恢复原对白继续图标').click(); await expect(review()).toBeVisible();
  await expect(button(review(), '确认恢复')).toBeEnabled(); await button(review(), '确认恢复').click(); await expect(review()).toBeHidden();
  await saveChanges();
  const restored = await read(); assert.deepEqual(restored.ui, fixture.original.ui); assert.deepEqual(workData(restored), workData(fixture.original));
  await expect(button(theme(), '采用对白继续图标')).toBeVisible();
  evidence.theme = { schemaVersion: restored.schemaVersion, original: readThemeSetting(fixture.original.ui, 'continueIndicator'), adopted: readThemeSetting(adopted.ui, 'continueIndicator'), restored: readThemeSetting(restored.ui, 'continueIndicator'), assetPath: indicator.path };
  record('添加旧主题时重映射冲突的素材编号，采用和恢复对白继续图标及宽度，核对剧情与变量。');

  phase = '本地新版导入与更新状态';
  await app!.evaluate(({ dialog }, selected) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [selected] }); }, path.join(fixture.update.folder, 'extension.vns.json'));
  await button(manager(), '选择本地扩展…').click(); await expect(browser()).toBeVisible(); await expect(detail()).toBeHidden();
  await expect(card(legacyId)).toBeFocused(); await expect(card(legacyId).locator('.extension-card-status')).toHaveText('可更新');
  await expect(card(legacyId).locator('.extension-card-title')).toContainText('v2.0.0');
  await expect(card(legacyId).locator('img')).toHaveAttribute('src', /^studio-asset:\/\/extension-cover\/qa\.catalog-00\/2\.0\.0\//);
  await button(manager(), '本项目使用').click(); await expect(search()).toHaveValue('目录作者甲');
  await expect(card(legacyId).locator('.extension-card-status')).toHaveText('可更新'); await expect(card(legacyId).locator('.extension-card-title')).toContainText('v1.0.0');
  await status().selectOption('update'); await expectIds([installed.manifest]);
  await status().selectOption('all');
  await card(legacyId).click(); await button(detail(), '查看更新').click();
  const version = detail().getByLabel('本机版本', { exact: true }); await expect(version).toHaveValue('2.0.0');
  await version.selectOption('1.0.0'); await expect(button(detail(), '核对此版本')).toBeVisible(); await version.selectOption('2.0.0');
  const beforeUpdate = await fs.readFile(readerFile); await button(detail(), '更新到此版本').click(); await expect(review()).toBeVisible();
  await expect(button(review(), '确认更新')).toBeEnabled(); await page!.keyboard.press('Escape'); await expect(review()).toBeHidden();
  await expect(version).toHaveValue('2.0.0'); await expect(button(detail(), '更新到此版本')).toBeFocused(); assert.deepEqual(await fs.readFile(readerFile), beforeUpdate);
  await confirm('更新到此版本', '确认更新'); const updated = await read();
  assert.equal(updated.extensions?.installed.find(item => item.id === legacyId)?.version, '2.0.0');
  assert.deepEqual(updated.ui, fixture.original.ui); assert.deepEqual(workData(updated), workData(fixture.original));
  await button(manager(), '返回扩展列表').click(); await expect(card(legacyId).locator('.extension-card-status')).toHaveText('已添加');
  await button(manager(), '本机可用').click(); await expect(card(legacyId).locator('.extension-card-status')).toHaveText('已添加');
  await shot('07-更新后卡片状态');
  record('导入新版后先展示卡片，项目旧版本与本机新版本均提示可更新；预览取消保留版本选择，实际更新后恢复已添加状态。');

  phase = '窄窗列表详情和影响预览';
  await search().fill(marker); await filter().selectOption('all'); await resize(560, 820);
  await noHorizontalOverflow('窄窗列表'); await shot('08-窄窗列表');
  await card('qa.catalog-19').click(); await expect(detail()).toBeVisible(); await noHorizontalOverflow('窄窗长描述详情'); await shot('09-窄窗长描述详情');
  await button(detail(), '添加到项目').click(); await expect(review()).toBeVisible(); await noHorizontalOverflow('窄窗影响预览'); await shot('10-窄窗影响预览');
  await page!.keyboard.press('Escape'); await expect(detail()).toBeVisible(); await page!.keyboard.press('Escape'); await expect(browser()).toBeVisible();
  await expect(card('qa.catalog-19')).toBeFocused(); await expectManagerClosed();
  record('560 像素窄窗下列表、长描述详情和影响预览均无横向溢出，Esc 返回和卡片焦点仍正确。');

  phase = '保存重开与源包保护';
  await closeEditor(); await openEditor(fixture.original.name); await openManager(); await button(manager(), '本项目使用').click();
  await expect(card(legacyId).locator('.extension-card-status')).toHaveText('已添加'); await card(legacyId).click();
  await expect(detail().locator('.extension-metadata')).toContainText('v2.0.0'); await expect(button(theme(), '采用对白继续图标')).toBeVisible();
  assert.deepEqual((await read()).ui, fixture.original.ui);
  for (const [file, expected] of sourceHashes) assert.equal(await digest(file), expected, '源包或制作工程被修改：' + file);
  assert.deepEqual(errors, []); await closeEditor();
  record('保存重开后新版安装记录和已恢复主题保持一致；所有自制源包及制作工程哈希不变，无页面脚本错误。');
  phase = '完成';
} catch (error) {
  failure = error instanceof Error ? error.stack ?? error.message : String(error); process.exitCode = 1;
  if (page && !page.isClosed()) await shot('failure').catch(() => undefined);
} finally {
  try { await closeEditor(); } catch (error) { failure += '\n' + String(error); process.exitCode = 1; }
  const cleanup = await cleanVerificationDirectories(output, ['scratch']);
  if (cleanup.errors.length) process.exitCode = 1;
  const report = { passed: !failure && !cleanup.errors.length, phase, failure, checks, errors, renderers: [...renderers], evidence, screenshots, cleanup };
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify({ output, ...report }, null, 2));
}
