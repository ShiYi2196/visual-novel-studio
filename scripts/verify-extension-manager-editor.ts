import assert from 'node:assert/strict';
import { openExtensionDisclosure } from './lib/extension-disclosure';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { blueprintNodeDefaults, blueprintPin, createBlueprintGraph, synchronizeBlueprintNodeValuePins } from '../src/core/blueprint';
import { createProject, effectiveUiComponents, type Project } from '../src/core/model';
import { addProjectGraphs } from '../src/core/project-resources';
import { exportExtension } from '../src/desktop/extension-export';
import { saveProject } from '../src/desktop/project-store';
import { installedExecutable, launchDesktopFixture } from './lib/desktop-fixture';
import { retiredExtensionFixtureDirectory } from './lib/retired-extension-fixtures';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

if (installedExecutable) throw new Error('此验收只使用当前源码的隔离开发构建。');
const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const parent = path.join(root, 'artifacts/package-foundation-2026-11-23/desktop');
await fs.mkdir(parent, { recursive: true });
const output = await fs.mkdtemp(path.join(parent, 'run-'));
const sandbox = path.join(output, 'fixture');
const firstFile = path.join(sandbox, 'writer/project.vns.json');
const portableFile = path.join(sandbox, 'portable/project.vns.json');
const profile = path.join(sandbox, 'writer-profile');
const freshProfile = path.join(sandbox, 'reader-profile');
const localId = 'qa.paper-layout', localName = '纸上对白（本地试装）', hintName = '读取胆识';
const wayfarerId = 'studio.wayfarer', wayfarerManifest = path.join(retiredExtensionFixtureDirectory(root, wayfarerId), 'extension.vns.json');
const localEdit = '作者调整过的说话人';
const picture = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aLngAAAAASUVORK5CYII=', 'base64');
// The same picture with a byte after its end: a second file with its own content hash.
const art = Buffer.concat([picture, Buffer.from([7])]);
const sha256 = (value: Buffer | string) => createHash('sha256').update(value).digest('hex');
const checks: string[] = [], errors: string[] = [], bundles = new Set<string>(), processes: number[] = [];
const evidence: Record<string, unknown> = {};
const fixture = createProject('本地扩展验收：作者已有的作品');
const passage = fixture.nodes.find(node => node.kind === 'passage');
assert.ok(passage?.kind === 'passage');
passage.lines[0].text = '这是作者写好的故事，换一张对话页也不能改变它。';
fixture.variables.push({ id: 'writer_score', type: 'number', name: '胆识', initial: 18, persistent: false });
fixture.assets.push({ id: 'writer_art', name: '作品题图', kind: 'image', category: 'ui', path: 'assets/writer-art.png' });
fixture.ui.pages = { ...fixture.ui.pages, main: { layout: 'custom' } };
fixture.ui.components.push(
  { id: 'writer_say', kind: 'text', name: '原来的旁注', page: 'say', text: '作品专用旁注', x: .12, y: .63, width: .65, height: .08 },
  { id: 'writer_choice_button', kind: 'button', name: '作品原选项按钮', page: 'choice', text: '保留这个选项', action: 'start', x: .32, y: .4, width: .36, height: .08 },
  { id: 'writer_art_view', kind: 'image', name: '题图', page: 'main', text: '', assetId: 'writer_art', x: 0, y: 0, width: 1, height: 1 },
  { id: 'writer_title', kind: 'text', name: '标题副题', page: 'main', text: '我的标题页', x: .2, y: .6, width: .6, height: .1 },
  { id: 'writer_start', kind: 'button', name: '开始按钮', page: 'main', text: '开始阅读', action: 'start', x: .4, y: .75, width: .2, height: .08 },
);

let app: ElectronApplication | undefined, page: Page | undefined, extensionPage: Page | undefined, currentFile = firstFile, phase = '准备隔离工程', failure = '';
const read = async (file = currentFile): Promise<Project> => JSON.parse(await fs.readFile(file, 'utf8'));
const bytes = (file = currentFile) => fs.readFile(file);
const widgets = (project: Project, slot: string) => effectiveUiComponents(project.ui).filter(component => component.page === slot);
const narrative = (project: Project) => ({ nodes: project.nodes, chapters: project.chapters, scenes: project.scenes, entryId: project.entryId, variables: project.variables });
const active = (project: Project, slot: string) => project.extensions?.adoptions.find(row => row.slot === slot);
const lock = (project: Project, id = localId) => project.extensions?.installed.find(row => row.id === id);
const hintGraph = (project: Project) => project.blueprints.find(graph => graph.name === hintName);
const manager = () => extensionPage!.getByRole('dialog', { name: '扩展', exact: true });
const review = () => manager().getByRole('region', { name: '影响预览', exact: true });
const button = (name: string) => manager().getByRole('button', { name, exact: true });
const choice = (id = localId) => manager().locator(`[data-extension-id="${id}"]`);
const parameter = () => manager().getByLabel('作品参数：胆识', { exact: true });
const record = (message: string) => { checks.push(message); console.log(`PASS ${checks.length}: ${message}`); };
const shot = (name: string, surface = extensionPage && !extensionPage.isClosed() ? extensionPage : page!) => surface.screenshot({ path: path.join(output, name + '.png') });
const pickFromDialog = (selected: string) => app!.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); }, selected);

/**
 * Another author's package, made the way authors make one: a small work with a
 * dialogue page, a picture, a blueprint its button calls and a parameter it
 * reads, written out by the same export the editor's 制作扩展 uses.
 */
async function makeSource(version: 1 | 2) {
  const directory = path.join(sandbox, 'package-author-' + version), destination = path.join(sandbox, 'local-source-' + version);
  const work = createProject('纸上对白的制作工程');
  work.assets.push({ id: 'paper', name: '纸张底图', kind: 'image', category: 'ui', path: 'assets/paper.png' });
  work.variables.push({ id: 'courage', name: '胆识', type: 'number', initial: 2, persistent: false });
  work.ui.pages = { ...work.ui.pages, say: { layout: 'custom' } };
  work.ui.components.push(
    { id: 'paper_bg', kind: 'image', name: '纸张背景', page: 'say', text: '', assetId: 'paper', x: 0, y: .62, width: 1, height: .38 },
    { id: 'who', kind: 'text', name: version === 1 ? '试装姓名' : '新版姓名', page: 'say', text: '', binding: 'speaker', x: version === 1 ? .09 : .16, y: .68, width: .6, height: .08 },
    { id: 'what', kind: 'text', name: '试装正文', page: 'say', text: '', binding: 'dialogue', x: .09, y: .8, width: .8, height: .14 },
    { id: 'badge', kind: 'text', name: '胆识徽记', page: 'say', text: '胆识过人', visibleWhen: { kind: 'compare', variableId: 'courage', operator: 'gte', value: 3 }, x: .74, y: .68, width: .16, height: .06 },
    { id: 'hint', kind: 'button', name: '提示按钮', page: 'say', text: '提示', action: 'blueprint', blueprintId: 'paper_hint', x: .9, y: .9, width: .08, height: .06 },
  );
  const graph = createBlueprintGraph('function', hintName), readNode = blueprintNodeDefaults('getVariable', 1), writeNode = blueprintNodeDefaults('setOutput', 2);
  graph.id = 'paper_hint'; graph.nodes[0].id = 'paper_hint_start'; readNode.id = 'paper_hint_read'; writeNode.id = 'paper_hint_write';
  graph.exposedOutputs = [blueprintPin('level', '胆识等级', 'output', 'number', 0)];
  Object.assign(readNode.properties, { scope: 'project', variableId: 'courage' });
  Object.assign(writeNode.properties, { outputId: 'level' });
  graph.nodes.push(readNode, writeNode);
  graph.links.push({ id: 'paper_hint_wire_1', fromNodeId: 'paper_hint_start', fromPinId: 'exec', toNodeId: 'paper_hint_write', toPinId: 'exec_in' },
    { id: 'paper_hint_wire_2', fromNodeId: 'paper_hint_read', fromPinId: 'value', toNodeId: 'paper_hint_write', toPinId: 'value' });
  addProjectGraphs(work, graph);
  for (const node of graph.nodes) synchronizeBlueprintNodeValuePins(work, graph, node);
  await fs.mkdir(path.join(directory, 'assets'), { recursive: true }); await fs.mkdir(destination);
  await fs.writeFile(path.join(directory, 'assets/paper.png'), picture, { flag: 'wx' });
  const saved = (await saveProject(path.join(directory, 'project.vns.json'), work)).project;
  const folder = await exportExtension(saved, directory, destination, { pages: ['say'], blueprints: [] },
    { id: localId, name: localName, version: `${version}.0.0`, author: '本地验收', license: 'CC0-1.0', description: '带纸张图片的对话版式，按钮调用一张读取胆识的蓝图。' });
  return path.join(folder, 'extension.vns.json');
}
async function openEditor(file: string, useProfile: string) {
  currentFile = file;
  app = await launchDesktopFixture({ root, projectFile: file, profile: useProfile });
  page = await app.firstWindow(); page.setDefaultTimeout(12_000);
  page.on('pageerror', error => errors.push(error.message));
  await app.evaluate(({ BrowserWindow }) => { const editor = BrowserWindow.getAllWindows()[0]; if (editor.isMaximized()) editor.unmaximize(); editor.setContentSize(1350, 900); });
  await expect(page.locator('.project-title strong')).toHaveText(fixture.name, { timeout: 45_000 });
  assert.equal(fileURLToPath(page.url()), path.join(root, 'dist/index.html'));
  for (const bundle of await page.locator('script[type="module"][src]').evaluateAll(scripts => scripts.map(script => (script as HTMLScriptElement).src.split('/').pop()!))) bundles.add(bundle);
}
async function closeEditor() {
  if (!app) return;
  const child = app.process(); await app.close();
  await expect.poll(() => child.exitCode !== null || child.signalCode !== null).toBe(true);
  if (child.pid) processes.push(child.pid);
  app = undefined; page = undefined; extensionPage = undefined;
}
async function openManager() {
  const opened = app!.waitForEvent('window', { predicate: candidate => candidate !== page });
  await page!.getByRole('button', { name: '扩展', exact: true }).click(); extensionPage = await opened;
  await extensionPage.waitForURL('**#extensions'); extensionPage.setDefaultTimeout(12_000);
  extensionPage.on('pageerror', error => errors.push(error.message));
  await expect(manager()).toBeVisible();
}
async function closeManager() {
  assert.ok(extensionPage);
  await Promise.all([extensionPage.waitForEvent('close'), button('关闭扩展').click()]);
  extensionPage = undefined;
}
async function addSource(file: string, id = localId) {
  await pickFromDialog(file);
  await button('选择本地扩展…').click();
  await expect(choice(id)).toBeVisible(); await choice(id).click();
}
async function impact(action: string, confirmation: string) {
  if (action === '移除扩展' || action === '解除关联') await openExtensionDisclosure(manager(), '管理已添加的内容');
  await button(action).click(); await expect(review()).toBeVisible();
  const confirm = review().getByRole('button', { name: confirmation, exact: true });
  await expect(confirm).toBeEnabled();
  return confirm;
}
async function apply(action: string, confirmation: string) {
  await (await impact(action, confirmation)).click(); await expect(review()).toBeHidden();
}
async function installed(id = localId) {
  await button('本项目使用').click(); await choice(id).click();
}
async function designPage() {
  await page!.locator('[data-workspace-tab="ui"]').click();
  await page!.getByLabel('设计页面', { exact: true }).selectOption('say');
}

try {
  await fs.mkdir(path.join(path.dirname(firstFile), 'assets'), { recursive: true });
  await fs.writeFile(path.join(path.dirname(firstFile), 'assets/writer-art.png'), art, { flag: 'wx' });
  await saveProject(firstFile, fixture);
  const source1 = await makeSource(1), source2 = await makeSource(2);
  const packaged = JSON.parse(await fs.readFile(source1, 'utf8'));
  assert.equal(packaged.formatVersion, 2);
  assert.deepEqual(packaged.provides, [{ kind: 'page', id: 'page_say', name: '对话页', slot: 'say' }]);
  assert.deepEqual(packaged.bindings, [{ id: 'courage', name: '胆识', type: 'number', access: 'read' }]);
  assert.deepEqual(packaged.files, [{ path: `assets/${sha256(picture)}.png`, sha256: sha256(picture) }]);
  assert.deepEqual((await fs.readdir(path.dirname(source1))).sort(), ['assets', 'extension.vns.json', 'project.vns.json']);
  await openEditor(firstFile, profile);
  const initial = await read(), initialBytes = await bytes();
  const oldSay = widgets(initial, 'say'), oldChoice = widgets(initial, 'choice'), oldMain = widgets(initial, 'main');
  record('本地扩展是一个文件夹：清单、一份普通工程和按内容命名的素材；清单只列出提供的页面和需要作品提供的参数。');

  phase = '本机资源、影响预览与取消';
  await openManager(); await button('本机可用').click();
  await expect(choice('studio.attribute-check')).toBeVisible(); await expect(choice(wayfarerId)).toHaveCount(0);
  await addSource(wayfarerManifest, wayfarerId);
  await expect(manager().locator('[data-extension-resource="dialogue"]')).toBeVisible(); await expect(manager().locator('[data-extension-resource="choices"]')).toBeVisible();
  await addSource(source1);
  await expect(manager().locator('[data-extension-resource="page_say"]')).toContainText('对话页');
  await expect(manager().locator('.extension-carried')).toContainText('随附 1 个素材文件');
  await button('添加到项目').click(); await expect(review()).toBeVisible();
  await expect(review().getByRole('alert')).toContainText('请为“胆识”选择');
  await expect(review().getByRole('button', { name: '确认添加', exact: true })).toBeDisabled();
  await review().getByRole('button', { name: '取消', exact: true }).click(); await expect(review()).toBeHidden();
  await parameter().selectOption({ label: '胆识' });
  await impact('添加到项目', '确认添加');
  await expect(review()).toContainText('读取作品参数：胆识 → 胆识'); await expect(review()).toContainText(`添加：${hintName}`); await expect(review()).toContainText('随内容加入 1 项素材');
  assert.deepEqual(await bytes(), initialBytes); await shot('01-install-preview');
  await review().getByRole('button', { name: '取消', exact: true }).click(); await expect(review()).toBeHidden();
  await expect(parameter()).toHaveValue('writer_score');
  assert.deepEqual(await bytes(), initialBytes);
  record('能从底栏打开扩展、看到随附玩法并明确导入旧行旅及本地扩展。未选参数时不能添加；预览列出参数、蓝图和随附素材，取消后选好的参数仍在，工程文件未改写。');

  phase = '安装只添加资源';
  await apply('添加到项目', '确认添加');
  const added = await read(), image = added.assets.find(asset => asset.name === '纸张底图'), blueprint = hintGraph(added);
  assert.ok(image && blueprint); assert.ok(!image.externalPath && !path.isAbsolute(image.path));
  assert.equal(image.path, `vns-extension-media/${sha256(picture)}.png`);
  assert.equal(sha256(await bytes(path.join(path.dirname(firstFile), image.path))), sha256(picture));
  assert.equal(lock(added)?.version, '1.0.0'); assert.equal(active(added, 'say'), undefined);
  assert.deepEqual(lock(added)?.bindings, { courage: 'writer_score' });
  assert.equal(blueprint.nodes.find(node => node.type === 'getVariable')?.properties.variableId, 'writer_score');
  assert.deepEqual(widgets(added, 'say'), oldSay); assert.deepEqual(widgets(added, 'choice'), oldChoice); assert.deepEqual(widgets(added, 'main'), oldMain);
  assert.deepEqual(narrative(added), narrative(initial));
  record('添加只登记内容和版本：页面未被采用，随附图片按内容哈希存入作品，蓝图读取的是作者选定的作品参数；原剧情、参数和各页面不变。');

  phase = '从锁定版本补齐丢失的素材';
  const mediaFile = path.join(path.dirname(firstFile), image.path), savedBeforeRepair = await bytes();
  await fs.unlink(mediaFile); await installed(); await openExtensionDisclosure(manager(), '管理已添加的内容'); await button('补齐缺失素材').click();
  await expect(manager().getByRole('status')).toContainText('已补齐 1 个素材文件');
  assert.deepEqual(await fs.readFile(mediaFile), picture); assert.deepEqual(await bytes(), savedBeforeRepair);
  record('实际移除隔离工程中的图片后，补齐按钮恢复原字节，工程文件不变。');

  phase = '采用与恢复';
  await installed(); await impact('用作对话页', '确认采用');
  await review().getByRole('button', { name: '取消', exact: true }).click(); assert.deepEqual(widgets(await read(), 'say'), oldSay);
  await apply('用作对话页', '确认采用');
  const adopted = await read(), say = widgets(adopted, 'say');
  const who = say.find(row => row.binding === 'speaker'), wall = say.find(row => row.kind === 'image');
  assert.ok(who && wall); assert.equal(wall.assetId, image.id);
  assert.equal(say.find(row => row.name === '提示按钮')?.blueprintId, blueprint.id);
  assert.deepEqual(say.find(row => row.name === '胆识徽记')?.visibleWhen, { kind: 'compare', variableId: 'writer_score', operator: 'gte', value: 3 });
  assert.equal(active(adopted, 'say')?.packageId, localId); assert.ok(!say.some(control => control.id === 'writer_say'));
  assert.deepEqual(widgets(adopted, 'choice'), oldChoice); assert.deepEqual(widgets(adopted, 'main'), oldMain);
  assert.deepEqual(narrative(adopted), narrative(initial));
  await apply('恢复原对话页', '确认恢复');
  const restored = await read(); assert.deepEqual(widgets(restored, 'say'), oldSay); assert.equal(active(restored, 'say'), undefined);
  assert.deepEqual(restored.ui.pages, initial.ui.pages);
  await apply('用作对话页', '确认采用');
  assert.deepEqual(widgets(await read(), 'say'), say);
  record('单独采用对话页只替换该槽位，控件指向作品里的图片、蓝图和参数；恢复取回作者原控件和页面设置，再采用得到相同布局。');

  phase = '作者制作扩展与试装';
  const shareRoot = path.join(sandbox, 'share'), priorShare = await bytes();
  await fs.mkdir(shareRoot);
  await button('制作扩展…').click();
  const author = extensionPage!.getByRole('dialog', { name: '制作扩展', exact: true });
  const offered = author.locator('.extension-author-items[aria-label="要分享的页面"] label');
  // The choice page still uses the native layout, so it is not offered at all.
  await expect(offered).toHaveText([/^标题页/, /^对话页/]);
  await offered.filter({ hasText: '对话页' }).getByRole('checkbox').check();
  await author.getByLabel('扩展名称', { exact: true }).fill('可分享的标题页');
  await author.getByLabel('作者', { exact: true }).fill('独立作者');
  await author.getByLabel('许可', { exact: true }).fill('本地测试许可');
  await author.getByRole('button', { name: '检查内容', exact: true }).click();
  await expect(author.getByRole('alert')).toContainText(`来自扩展“${localName}”`); await shot('02-author-refused');
  await expect(author.getByRole('button', { name: '选择文件夹并保存' })).toBeDisabled();
  await author.getByRole('button', { name: '返回修改' }).click();
  await offered.filter({ hasText: '对话页' }).getByRole('checkbox').uncheck();
  await offered.filter({ hasText: '标题页' }).getByRole('checkbox').check();
  await author.getByRole('button', { name: '检查内容', exact: true }).click();
  await expect(author.getByRole('region', { name: '导出预览' })).toContainText('包含 1 个页面和 1 项素材。'); await shot('03-author-preview');
  await pickFromDialog(shareRoot);
  await author.getByRole('button', { name: '选择文件夹并保存' }).click();
  await expect(author.getByRole('heading', { name: '扩展已保存' })).toBeVisible();
  await author.getByRole('button', { name: '完成' }).click();
  assert.deepEqual(await bytes(), priorShare);
  const folders = await fs.readdir(shareRoot); assert.equal(folders.length, 1);
  const sharedFolder = path.join(shareRoot, folders[0]), sharedFile = path.join(sharedFolder, 'extension.vns.json');
  const shared = JSON.parse(await fs.readFile(sharedFile, 'utf8')), sharedProject = await fs.readFile(path.join(sharedFolder, 'project.vns.json'));
  assert.equal(folders[0], `${shared.id}-1.0.0`);
  assert.deepEqual(shared.provides, [{ kind: 'page', id: 'page_main', name: '标题页', slot: 'main' }]);
  assert.deepEqual(shared.bindings, []);
  assert.deepEqual(shared.files, [{ path: `assets/${sha256(art)}.png`, sha256: sha256(art) }]);
  assert.deepEqual(await fs.readFile(path.join(sharedFolder, shared.files[0].path)), art);
  assert.equal(shared.project, sha256(sharedProject));
  for (const secret of ['这是作者写好的故事', '作品专用旁注', 'writer_score', '纸张底图', sandbox, sandbox.replaceAll('\\', '\\\\'), sandbox.replaceAll('\\', '/')]) assert.equal(sharedProject.toString('utf8').includes(secret), false, secret);
  await addSource(sharedFile, shared.id);
  await apply('添加到项目', '确认添加');
  const tried = await read();
  assert.deepEqual(widgets(tried, 'main'), oldMain); assert.equal(active(tried, 'main'), undefined);
  assert.deepEqual(widgets(tried, 'say'), say); assert.equal(active(tried, 'say')?.packageId, localId);
  assert.equal(tried.assets.filter(asset => asset.name === '作品题图').length, 2);
  assert.deepEqual(await fs.readFile(path.join(path.dirname(firstFile), `vns-extension-media/${sha256(art)}.png`)), art);
  await apply('移除扩展', '确认移除');
  const untried = await read();
  assert.equal(lock(untried, shared.id), undefined); assert.equal(untried.assets.filter(asset => asset.name === '作品题图').length, 1);
  assert.deepEqual(widgets(untried, 'main'), oldMain); assert.deepEqual(widgets(untried, 'say'), say);
  evidence.sharedPackage = { folder: folders[0], provides: shared.provides, files: shared.files };
  record('仍是原生布局的选项页不在可选之列；来自别的扩展的对话页说明原因后不能制作。作者自己的标题页可无代码制包并带上图片，包里没有剧情、参数和本机路径；重新添加不接管页面，移除后作者原有内容不变。');

  phase = '真实界面草稿与保存保护';
  await closeManager(); await designPage();
  const readName = page!.locator(`[data-hierarchy-id="${who.id}"]`);
  await readName.click(); await readName.press('F2');
  const editor = page!.locator('.ui-hierarchy').getByLabel('控件名称', { exact: true });
  await editor.fill(localEdit); await editor.press('Enter');
  await expect(page!.locator('.dirty-dot')).toBeVisible();
  await openManager(); await expect(button('保存作品')).toBeVisible();
  assert.equal(widgets(await read(), 'say').find(item => item.id === who.id)?.name, who.name);
  await button('保存作品').click(); await expect(button('保存作品')).toBeHidden();
  await expect.poll(async () => widgets(await read(), 'say').find(item => item.id === who.id)?.name).toBe(localEdit);
  record('作者直接在界面工作区修改姓名控件。扩展识别草稿，明确保存前不改磁盘，确认后保留编辑。');

  phase = '更新默认保留作品修改';
  await button('本机可用').click(); await addSource(source2);
  await expect(parameter()).toHaveValue('writer_score');
  await impact('更新到此版本', '确认更新'); await expect(review()).toContainText('保留本地修改：对话页'); await shot('04-update-with-local-edit');
  await review().getByRole('button', { name: '确认更新', exact: true }).click(); await expect(review()).toBeHidden();
  const updated = await read(); assert.equal(lock(updated)?.version, '2.0.0');
  assert.equal(widgets(updated, 'say').find(item => item.id === who.id)?.name, localEdit);
  assert.equal(widgets(updated, 'say').find(item => item.id === who.id)?.x, who.x);
  assert.deepEqual(lock(updated)?.bindings, { courage: 'writer_score' }); assert.equal(hintGraph(updated)?.id, blueprint.id);
  assert.deepEqual(narrative(updated), narrative(initial)); assert.deepEqual(widgets(updated, 'main'), oldMain);
  record('本地第二版改变了同一控件的名字和位置；按默认方案更新后，包锁到新版并沿用原参数，作者改名与原有位置仍在。');

  phase = '实际另存与空白配置重开';
  await closeManager();
  await fs.mkdir(path.dirname(portableFile), { recursive: true });
  await app!.evaluate(({ dialog }, file) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: file }); }, portableFile);
  await page!.keyboard.press('Control+Shift+s');
  await expect.poll(async () => fs.stat(portableFile).then(stat => stat.isFile(), () => false)).toBe(true);
  assert.equal(sha256(await bytes(path.join(path.dirname(portableFile), image.path))), sha256(picture));
  await closeEditor(); await openEditor(portableFile, freshProfile);
  await openManager(); await button('本机可用').click(); await expect(choice('studio.attribute-check')).toBeVisible(); await expect(choice(wayfarerId)).toHaveCount(0); await expect(choice()).toHaveCount(0);
  await installed(); await expect(button('恢复原对话页')).toBeVisible();
  const reopened = await read(); assert.deepEqual(lock(reopened), lock(updated)); assert.deepEqual(widgets(reopened, 'say'), widgets(updated, 'say'));
  assert.deepEqual(narrative(reopened), narrative(initial)); await shot('05-offline-installed');
  await closeManager(); await designPage();
  const paper = page!.locator(`.ui-canvas [data-component-id="${wall.id}"] img`).first();
  await expect(paper).toBeVisible(); await expect.poll(() => paper.evaluate(img => (img as HTMLImageElement).naturalWidth)).toBe(1);
  await expect(page!.locator(`[data-hierarchy-id="${who.id}"]`)).toContainText(localEdit); await shot('06-portable-dialogue');
  record('另存为复制了项目和素材；全新编辑器配置不含本地包，已装记录仍可查看，画布实际解码图片并显示作者的控件。');

  phase = '撤销包管理但保留作品';
  await openManager(); await installed();
  await openExtensionDisclosure(manager(), '管理已添加的内容'); await button('移除扩展').click(); await expect(review()).toBeVisible();
  await expect(review().getByRole('button', { name: '确认移除', exact: true })).toBeDisabled();
  await review().getByRole('button', { name: '取消', exact: true }).click();
  await apply('解除关联', '确认解除关联');
  const detached = await read(); assert.equal(lock(detached), undefined); assert.deepEqual(narrative(detached), narrative(initial));
  assert.deepEqual(widgets(detached, 'say'), widgets(updated, 'say')); assert.deepEqual(widgets(detached, 'main'), oldMain);
  assert.equal(hintGraph(detached)?.id, blueprint.id);
  assert.equal(sha256(await bytes(path.join(path.dirname(portableFile), image.path))), sha256(picture));
  assert.equal(lock(await read(firstFile))?.version, '2.0.0');
  evidence.imageSha256 = sha256(picture); evidence.removedFromPortableOnly = !lock(detached) && !!lock(await read(firstFile));
  record('使用中的修改页不能直接删除；解除关联保留有效控件、蓝图、剧情、参数和素材，原工程的安装记录不受另存副本影响。');
  assert.deepEqual(errors, []);
} catch (error) {
  failure = error instanceof Error ? error.stack ?? error.message : String(error); process.exitCode = 1;
  if (page && !page.isClosed()) await shot('failure').catch(() => undefined);
} finally {
  try { await closeEditor(); } catch (error) { failure += '\n' + String(error); process.exitCode = 1; }
  const cleanup = await cleanVerificationDirectories(output, ['fixture']);
  if (cleanup.errors.length) process.exitCode = 1;
  const report = { passed: !failure && !cleanup.errors.length, phase, checks, errors, failure, renderer: [...bundles], processes, evidence, cleanup };
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ output, ...report }, null, 2));
}
