import assert from 'node:assert/strict';
import { openExtensionDisclosure } from './lib/extension-disclosure';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { extensionThemeIds, extensionThemeNames } from '../src/core/extension-theme';
import { createProject, effectiveUiTheme, type FlowStyle, type Project, type UiComponent } from '../src/core/model';
import { readExtensionFolder } from '../src/desktop/extension-library';
import { parseProject, saveProject } from '../src/desktop/project-store';
import { installedExecutable, launchDesktopFixture } from './lib/desktop-fixture';
import { openDisclosureAncestors } from './lib/ui-disclosures';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

if (installedExecutable) throw new Error('外观扩展桌面验收仅使用隔离的开发构建。');
const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const parent = path.join(root, 'artifacts/extension-appearance-editor');
await fs.mkdir(parent, { recursive: true });
const output = await fs.mkdtemp(path.join(parent, 'run-')), scratch = path.join(output, 'scratch');
const authorFile = path.join(scratch, 'author/project.vns.json'), readerFile = path.join(scratch, 'reader/project.vns.json');
const packages = path.join(scratch, 'packages'), presetId = 'shared_look', skinId = 'appearance_skin', mapId = 'qa_appearance_map';
const slots = ['dialogueHeight', 'dialogueOpacity'] as const;
type Slot = typeof slots[number];
const offered = { dialogueHeight: .45, dialogueOpacity: 0 };
const checks: string[] = [], screenshots: string[] = [], errors: string[] = [], renderers = new Set<string>();
const sourceHashes = new Map<string, string>(), evidence: Record<string, unknown> = {}, processes: { pid?: number; exited: boolean; forced?: boolean }[] = [];
let app: ElectronApplication | undefined, page: Page | undefined, phase = '准备自制隔离工程', failure = '';

const read = async (file: string) => parseProject(JSON.parse(await fs.readFile(file, 'utf8'))).project;
const digest = async (file: string) => createHash('sha256').update(await fs.readFile(file)).digest('hex');
const button = (scope: Locator, name: string) => scope.getByRole('button', { name, exact: true });
const choose = (file: string) => app!.evaluate(({ dialog }, selected) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [selected] }); }, file);
const record = (message: string) => { checks.push(message); console.log('通过：' + message); };
async function shot(name: string) { await page!.screenshot({ path: path.join(output, name + '.png') }); screenshots.push(name + '.png'); }

async function image(project: Project, file: string, id: string, color: readonly [number, number, number], width = 360, height = 96) {
  const pixels = new PNG({ width, height });
  for (let offset = 0; offset < pixels.data.length; offset += 4) { pixels.data.set(color, offset); pixels.data[offset + 3] = 255; }
  const relative = `assets/${id}.png`, absolute = path.join(path.dirname(file), relative);
  await fs.mkdir(path.dirname(absolute), { recursive: true }); await fs.writeFile(absolute, PNG.sync.write(pixels));
  project.assets.push({ id, name: id === skinId ? '自制节点底图' : '未分享的场景图片', kind: 'image', category: id === skinId ? 'ui' : 'scene', path: relative, width, height });
  return absolute;
}

function story(project: Project, text: string) {
  const passage = project.nodes.find(node => node.kind === 'passage'); assert.ok(passage?.kind === 'passage');
  passage.lines[0].text = text; return passage.id;
}

async function fixtures() {
  const author = createProject('制作方：对白框和自制节点外观'); author.id = 'qa_appearance_author';
  story(author, '作者的私有剧情不随外观分享。'); author.ui.dialogueHeight = offered.dialogueHeight; author.ui.dialogueOpacity = offered.dialogueOpacity;
  author.ui.background = '#fe1122'; author.ui.menuShortcutPage = 'preferences'; author.ui.disabledPages = ['gallery'];
  author.ui.activeInstanceId = 'author_derived'; author.ui.instances = [{ id: 'author_derived', name: '作者自己的界面方案', components: [], parameters: { dialogueHeight: .59, dialogueOpacity: .97 } }];
  author.variables.push({ id: 'author_private', name: '作者自己的剧情变量', type: 'number', initial: 19, persistent: false });
  await image(author, authorFile, skinId, [49, 189, 155]);
  await image(author, authorFile, 'private_scene', [90, 150, 210], 16, 16);
  const shared: FlowStyle = { id: presetId, name: '同名外观', skin: { idle: skinId, hover: skinId, pressed: skinId, selected: skinId, disabled: skinId, fit: 'stretch', brightness: { idle: 1, hover: 1, pressed: 1, selected: 1, disabled: 1 } },
    style: { fontSize: 30, align: 'right', textColor: '#ffffff', background: '#9f277d', letterSpacing: 1.5, captionParts: [{ fontSize: 18 }, { fontSize: 30 }] } };
  author.ui.flowStyles = [shared, { id: 'private_look', name: '未分享的作者预设', style: { fontSize: 42, textColor: '#fe1122' } }];
  author.chapters[0].flowchart = { name: '原作节点分配不能带走', styleId: presetId };
  const savedAuthor = (await saveProject(authorFile, author)).project;
  const skinFile = path.join(path.dirname(authorFile), savedAuthor.assets.find(asset => asset.id === skinId)!.path);
  const privateFile = path.join(path.dirname(authorFile), savedAuthor.assets.find(asset => asset.id === 'private_scene')!.path);
  for (const file of [authorFile, skinFile, privateFile]) sourceHashes.set(file, await digest(file));

  const reader = createProject('接收方：自己的渡口故事'); reader.id = 'qa_appearance_reader';
  const passageId = story(reader, '船已靠岸，外观扩展不应改动自己的故事。');
  reader.ui.dialogueHeight = .36; reader.ui.dialogueOpacity = .63; reader.ui.menuShortcutPage = 'pause'; reader.ui.disabledPages = ['staff', 'musicRoom'];
  reader.ui.activeInstanceId = 'reader_derived'; reader.ui.instances = [{ id: 'reader_derived', name: '接收方自己的方案覆盖', components: [], parameters: { dialogueHeight: .31, dialogueOpacity: .52 } }];
  reader.ui.flowStyles = [{ id: presetId, name: '同名外观', style: { fontSize: 24, align: 'center', textColor: '#ffffff', background: '#38444f', captionParts: [{ fontSize: 24 }, { fontSize: 24 }] } }];
  reader.chapters[0].flowchart = { styleId: presetId };
  reader.variables.push({ id: 'reader_progress', name: '渡口通关记录', type: 'number', initial: 7, persistent: true });
  const map: UiComponent = { id: mapId, name: '接收方剧情图', kind: 'flowchart', page: 'flowchart', text: '', x: .08, y: .15, width: .8, height: .6,
    style: { fontSize: 24, background: '#38444f', textColor: '#ffffff' }, list: { layout: 'flow', itemWidth: 360, itemHeight: 96, lockUnread: false, showProgress: false, confirmJump: false,
      flowContent: { mode: 'custom', custom: { entries: [{ nodeId: passageId, name: '壹｜自己的渡口', styleId: presetId, action: 'inspect' }], positions: { [passageId]: { x: 40, y: 40 } } } } } };
  reader.ui.pages = { flowchart: { layout: 'custom' }, say: { showQuickMenu: false } }; reader.ui.components = [map];
  await image(reader, readerFile, skinId, [56, 68, 79]);
  const savedReader = (await saveProject(readerFile, reader)).project;
  return { author: savedAuthor, reader: savedReader, shared, skinFile };
}

async function openEditor(file: string, profile: string, title: string) {
  app = await launchDesktopFixture({ root, profile: path.join(scratch, profile), projectFile: file, devUrl: '' });
  processes.push({ pid: app.process().pid, exited: false });
  page = await app.firstWindow(); page.setDefaultTimeout(15_000); page.on('pageerror', error => errors.push(error.message));
  await app.evaluate(({ BrowserWindow }) => { const window = BrowserWindow.getAllWindows()[0]; if (window.isMaximized()) window.unmaximize(); window.setContentSize(1600, 1000); window.webContents.setBackgroundThrottling(false); });
  await expect(page.locator('.project-title strong')).toHaveText(title, { timeout: 45_000 });
  assert.equal(path.resolve(fileURLToPath(page.url())), path.join(root, 'dist/index.html'));
  for (const source of await page.locator('script[type="module"][src]').evaluateAll(nodes => nodes.map(node => (node as HTMLScriptElement).src))) renderers.add(path.posix.basename(source));
}

async function closeEditor() {
  if (!app) return;
  const owned = app, child = owned.process(), processRecord = processes.find(item => item.pid === child.pid)!;
  const exited = () => child.exitCode !== null || child.signalCode !== null;
  try { await owned.close(); await expect.poll(exited, { timeout: 15_000 }).toBe(true); }
  catch (error) { if (!exited()) { processRecord.forced = true; child.kill(); } await expect.poll(exited, { timeout: 15_000 }).toBe(true); throw error; }
  finally { processRecord.exited = exited(); if (processRecord.exited) { app = undefined; page = undefined; } }
}

async function openManager() {
  await page!.getByRole('button', { name: '扩展', exact: true }).click();
  const manager = page!.getByRole('dialog', { name: '扩展', exact: true }); await expect(manager).toBeVisible(); return manager;
}

async function preview(manager: Locator, trigger: Locator, confirm: string) {
  await trigger.click(); const review = manager.getByRole('region', { name: '影响预览', exact: true });
  await expect(review).toBeVisible(); await expect(button(review, confirm)).toBeEnabled(); return review;
}

async function finish(review: Locator, label: string) { await button(review, label).click(); await expect(review).toBeHidden(); }

async function useTheme(manager: Locator, slot: Slot, mode: 'adopt' | 'restore', cancel = false) {
  const row = manager.locator(`[data-extension-resource="${extensionThemeIds[slot]}"]`), name = extensionThemeNames[slot];
  const confirm = mode === 'adopt' ? '确认采用' : '确认恢复';
  const review = await preview(manager, button(row, (mode === 'adopt' ? '采用' : '恢复原') + name), confirm);
  await expect(review.getByRole('region', { name: name + '变更', exact: true })).toBeVisible();
  await expect(review).toContainText('当前'); await expect(review).toContainText(mode === 'adopt' ? '采用后' : '恢复后');
  await finish(review, cancel ? '取消' : confirm);
}

function workData(project: Project) {
  const { extensions: _extensions, schemaVersion: _format, ui: _ui, assets: _assets, contentBrowser: _library, ...work } = project; return work;
}

async function seeImportedPreset(id: string, name: string) {
  await page!.locator('[data-workspace-tab="ui"]').click();
  await page!.getByLabel('界面编辑模式', { exact: true }).getByRole('button', { name: '设计', exact: true }).click();
  await page!.getByLabel('设计页面', { exact: true }).selectOption('flowchart');
  await page!.locator(`[data-hierarchy-id="${mapId}"] .ui-hierarchy-caption`).click();
  const inspector = page!.locator('.ui-inspector[data-ui-flow-view]'); await expect(inspector).toHaveAttribute('data-ui-flow-view', 'map');
  const mapView = inspector.locator('.ui-inspector-view:not([hidden])');
  await openDisclosureAncestors(mapView.locator('[data-ui-inspector-group="flow-style"] > summary'));
  await button(mapView, '管理全部外观预设').click(); await expect(inspector).toHaveAttribute('data-ui-flow-view', 'preset');
  const presetView = inspector.locator('.ui-inspector-view:not([hidden])'), picker = presetView.getByLabel('编辑节点外观预设', { exact: true });
  await expect(picker.locator(`option[value="${presetId}"]`)).toHaveText('同名外观');
  await expect(picker.locator(`option[value="${id}"]`)).toHaveText(name);
  await picker.selectOption(id); await expect(presetView.locator('.ui-flow-styles')).toHaveAttribute('data-flow-preset-id', id);
  await expect(presetView.locator('[data-flow-preview-reference="unapplied"]')).toBeVisible();
  await expect(presetView).toContainText('0 处剧情引用'); await expect(presetView).toContainText('未应用的示例');
  await openDisclosureAncestors(presetView.locator('[data-ui-inspector-group="flow-preset-manage"] > summary'));
  await expect(presetView.getByLabel('预设名称', { exact: true })).toHaveValue(name);
  await shot('04-现有预设编辑器中的未分配外观');
}

try {
  await fs.mkdir(packages, { recursive: true }); const fixture = await fixtures();
  phase = '通过制作扩展界面选择两项数值和一个预设';
  await openEditor(authorFile, 'author-profile', fixture.author.name);
  const beforeAuthor = await fs.readFile(authorFile), authorManager = await openManager();
  await button(authorManager, '制作扩展…').click(); const form = page!.getByRole('dialog', { name: '制作扩展', exact: true });
  for (const [label, value] of [['扩展名称', '自制对白框和节点外观'], ['作者', '本机隔离验收'], ['许可', '自制合成素材，仅供本机验收']]) await form.getByLabel(label, { exact: true }).fill(value);
  await expect(button(form, '检查内容')).toBeDisabled();
  for (const slot of slots) { const choice = form.locator(`[data-extension-theme-choice="${slot}"]`); await expect(choice).toBeEnabled(); await choice.check(); }
  const presetChoices = form.getByRole('group', { name: '要分享的节点外观预设', exact: true });
  await presetChoices.locator(`[data-extension-flow-style-choice="${presetId}"]`).check();
  await expect(form.locator('input[type="checkbox"]:checked')).toHaveCount(3);
  await expect(presetChoices.locator('[data-extension-flow-style-choice="private_look"]')).not.toBeChecked();
  await button(form, '检查内容').click(); const exportPreview = form.getByRole('region', { name: '导出预览', exact: true });
  const verifyDetails = async (scope: Locator) => {
    await expect(scope.locator('[data-extension-theme-preview="dialogueHeight"]')).toContainText('画面高度的 45%');
    await expect(scope.locator('[data-extension-theme-preview="dialogueOpacity"]')).toContainText('不透明度 0%');
    const preset = scope.locator(`[data-extension-flow-style-preview="${presetId}"]`);
    await expect(preset).toContainText('同名外观'); await expect(preset).toContainText('30 px'); await expect(preset).toContainText('2 段文字样式'); await expect(preset).toContainText('独立底图设置');
    await expect(scope).not.toContainText('画面高度的 59%'); await expect(scope).not.toContainText('不透明度 97%');
    await expect(scope).not.toContainText('未分享的作者预设');
  };
  await verifyDetails(exportPreview); await shot('01-制作基础数值与所选预设');
  await choose(packages); await button(form, '选择文件夹并保存').click(); await expect(form.getByRole('heading', { name: '扩展已保存', exact: true })).toBeVisible();
  assert.deepEqual(await fs.readFile(authorFile), beforeAuthor); await closeEditor();
  const folders = await fs.readdir(packages); assert.equal(folders.length, 1);
  const folder = path.join(packages, folders[0]), shared = await readExtensionFolder(folder), packageId = shared.manifest.id;
  assert.deepEqual(shared.manifest.provides.map(item => item.kind).sort(), ['flowStyle', 'theme', 'theme']);
  assert.deepEqual(shared.manifest.provides.map(item => item.id).sort(), [presetId, ...slots.map(slot => extensionThemeIds[slot])].sort());
  assert.equal(shared.project.ui.dialogueHeight, offered.dialogueHeight); assert.equal(shared.project.ui.dialogueOpacity, 0);
  assert.deepEqual(shared.project.ui.flowStyles, [fixture.shared]); assert.deepEqual(shared.project.assets.map(item => item.id), [skinId]);
  assert.equal(shared.manifest.files.length, 1); assert.equal(shared.manifest.files[0].sha256, sourceHashes.get(fixture.skinFile));
  assert.deepEqual(shared.manifest.bindings, []); assert.deepEqual(shared.project.variables, []); assert.deepEqual(shared.project.blueprints, []); assert.deepEqual(shared.project.characters, []);
  assert.deepEqual(shared.project.ui.components, []); assert.equal(shared.project.ui.activeInstanceId, undefined); assert.equal(shared.project.ui.instances, undefined);
  assert.equal(shared.project.ui.background, createProject().ui.background); assert.equal(shared.project.ui.menuShortcutPage, undefined); assert.equal(shared.project.ui.disabledPages, undefined);
  assert.ok(shared.project.chapters.every(chapter => chapter.flowchart === undefined));
  assert.ok(!JSON.stringify(shared.project).includes('作者的私有剧情')); assert.ok(!JSON.stringify(shared.project).includes('原作节点分配不能带走'));
  evidence.export = { provides: shared.manifest.provides, files: shared.manifest.files, base: offered, excludedScheme: effectiveUiTheme(fixture.author.ui).dialogueHeight };
  record('真实制作界面导出基础高度 45%、不透明度 0% 和选中的自制预设；未带入作者方案覆盖、剧情、变量、节点分配或无关素材。');

  phase = '接收方从全页列表查看详情并取消添加';
  await openEditor(readerFile, 'reader-profile', fixture.reader.name); let manager = await openManager();
  const original = await read(readerFile), beforeInstall = await fs.readFile(readerFile);
  await choose(path.join(folder, 'extension.vns.json')); await button(manager, '选择本地扩展…').click();
  await expect(manager.getByRole('region', { name: '扩展列表', exact: true })).toBeVisible();
  await expect(manager.getByRole('region', { name: '扩展详情', exact: true })).toBeHidden();
  await manager.locator(`[data-extension-id="${packageId}"]`).click();
  await expect(manager.getByRole('region', { name: '扩展列表', exact: true })).toBeHidden();
  await expect(manager.getByRole('region', { name: '扩展详情', exact: true })).toBeVisible();
  const add = () => preview(manager, button(manager, '添加到项目'), '确认添加');
  const overview = await add(); await verifyDetails(overview); await expect(overview).toContainText('保留作品已有的同名预设');
  await shot('02-添加预览与同名隔离提示'); await finish(overview, '取消'); assert.deepEqual(await fs.readFile(readerFile), beforeInstall);
  record('导入后显示扩展列表，点击才进入详情；添加预览可查看零值和同名隔离提示，取消时工程逐字节不变。');

  phase = '添加只入预设库并自动进入本项目详情';
  await finish(await add(), '确认添加');
  await expect(button(manager, '本项目使用')).toHaveAttribute('aria-pressed', 'true');
  await expect(manager.getByRole('region', { name: '扩展列表', exact: true })).toBeHidden();
  const added = await read(readerFile), installed = added.extensions?.installed.find(item => item.id === packageId); assert.ok(installed); assert.equal(added.schemaVersion, 8);
  const managedPreset = installed.resources.find(item => item.kind === 'flowStyle'); assert.ok(managedPreset?.kind === 'flowStyle');
  const incomingId = installed.idMap[presetId], incomingSkin = installed.idMap[skinId]; assert.ok(incomingId && incomingSkin);
  assert.notEqual(incomingId, presetId); assert.notEqual(incomingSkin, skinId);
  const imported = added.ui.flowStyles?.find(item => item.id === incomingId); assert.ok(imported);
  assert.equal(imported.name, '同名外观 2'); assert.deepEqual(imported, managedPreset.baseline);
  assert.deepEqual(imported.style, fixture.shared.style); assert.deepEqual(imported.skin, { ...fixture.shared.skin, idle: incomingSkin, hover: incomingSkin, pressed: incomingSkin, selected: incomingSkin, disabled: incomingSkin });
  const styleRow = manager.locator(`[data-extension-resource="${presetId}"]`); await expect(styleRow.getByRole('button')).toHaveCount(0);
  await expect(styleRow.locator(`[data-extension-flow-style-preview="${incomingId}"]`)).toContainText(imported.name);
  const check = (project: Project, height: boolean, opacity: boolean, kept = true) => {
    const expected = structuredClone(original.ui);
    if (kept) expected.flowStyles = [...original.ui.flowStyles!, imported];
    if (height) expected.dialogueHeight = offered.dialogueHeight; if (opacity) expected.dialogueOpacity = offered.dialogueOpacity;
    assert.deepEqual(project.ui, expected); assert.deepEqual(workData(project), workData(original));
    assert.deepEqual(project.assets.filter(item => original.assets.some(asset => asset.id === item.id)), original.assets);
    for (const [key, folderId] of Object.entries(original.contentBrowser?.assignments ?? {})) assert.equal(project.contentBrowser?.assignments[key], folderId);
    assert.equal(effectiveUiTheme(project.ui).dialogueHeight, .31); assert.equal(effectiveUiTheme(project.ui).dialogueOpacity, .52);
  };
  check(added, false, false); const carried = added.assets.find(item => item.id === incomingSkin); assert.ok(carried);
  assert.match(carried.path, /^vns-extension-media\/[a-f0-9]{64}\.png$/); assert.equal(await digest(path.join(path.dirname(readerFile), carried.path)), sourceHashes.get(fixture.skinFile));
  await shot('03-添加后直接进入项目详情');
  evidence.install = { schemaVersion: added.schemaVersion, importedId: incomingId, importedName: imported.name, importedSkin: incomingSkin, originalPreset: original.ui.flowStyles![0] };
  record('确认添加后自动进入本项目详情；只新增重命名预设与底图，不覆盖同名旧预设、基础主题、方案或任何节点分配，预设没有采用按钮。');

  phase = '从界面剧情图的既有预设编辑器查看新增预设';
  const beforeBrowse = await fs.readFile(readerFile); await button(manager, '关闭扩展').click(); await expect(manager).toBeHidden();
  await seeImportedPreset(incomingId, imported.name); assert.deepEqual(await fs.readFile(readerFile), beforeBrowse); check(await read(readerFile), false, false);
  record('关闭扩展后可通过界面→剧情图→管理全部外观预设选中新增项；显示未应用示例和零处引用，浏览不写入或分配预设。');

  phase = '独立采用高度与显式零不透明度';
  manager = await openManager(); await button(manager, '本项目使用').click(); await manager.locator(`[data-extension-id="${packageId}"]`).click();
  for (const slot of slots) {
    const before = await fs.readFile(readerFile); await useTheme(manager, slot, 'adopt', true); assert.deepEqual(await fs.readFile(readerFile), before);
    await useTheme(manager, slot, 'adopt'); check(await read(readerFile), true, slot === 'dialogueOpacity');
  }
  const both = await read(readerFile); await shot('05-高度和零不透明度分别采用');
  const adopted = both.extensions!.installed.find(item => item.id === packageId)!;
  for (const slot of slots) { const resource = adopted.resources.find(item => item.kind === 'theme' && item.slot === slot); assert.ok(resource?.kind === 'theme'); assert.deepEqual(resource.previous, { value: original.ui[slot] }); }
  evidence.adopted = { baseHeight: both.ui.dialogueHeight, baseOpacity: both.ui.dialogueOpacity, effectiveHeight: effectiveUiTheme(both.ui).dialogueHeight, effectiveOpacity: effectiveUiTheme(both.ui).dialogueOpacity, scheme: both.ui.instances };
  record('两项采用均可取消且逐字节不变；只采用高度不动不透明度，再采用显式 0，两项基础值改变但原方案覆盖仍独立优先。');

  phase = '关闭重开后独立恢复';
  await closeEditor(); await openEditor(readerFile, 'reader-profile', fixture.reader.name); check(await read(readerFile), true, true);
  manager = await openManager(); await button(manager, '本项目使用').click(); await manager.locator(`[data-extension-id="${packageId}"]`).click();
  for (const slot of slots) {
    const before = await fs.readFile(readerFile); await useTheme(manager, slot, 'restore', true); assert.deepEqual(await fs.readFile(readerFile), before);
    await useTheme(manager, slot, 'restore'); check(await read(readerFile), false, slot === 'dialogueHeight');
    if (slot === 'dialogueHeight') await shot('06-重开后仅恢复高度保留零不透明度');
  }
  const restored = await read(readerFile); assert.equal(restored.ui.dialogueHeight, .36); assert.equal(restored.ui.dialogueOpacity, .63);
  const restoredRecord = restored.extensions!.installed.find(item => item.id === packageId)!;
  for (const slot of slots) { const resource = restoredRecord.resources.find(item => item.kind === 'theme' && item.slot === slot); assert.ok(resource?.kind === 'theme'); assert.equal(Object.hasOwn(resource, 'previous'), false); }
  await shot('07-分别恢复原值及保留派生方案');
  record('关闭重开保留采用状态；恢复高度时零不透明度仍在，再单独恢复原不透明度，取消恢复不落盘，派生方案及预设库全程保持。');

  phase = '移除未分配预设并核对源文件';
  await openExtensionDisclosure(manager, '管理已添加的内容'); await finish(await preview(manager, button(manager, '移除扩展'), '确认移除'), '确认移除');
  const removed = await read(readerFile); check(removed, false, false, false);
  assert.deepEqual(removed.assets, original.assets); assert.deepEqual(removed.contentBrowser, original.contentBrowser); assert.equal(removed.extensions, original.extensions);
  for (const [file, expected] of sourceHashes) assert.equal(await digest(file), expected);
  record('移除后预设库和素材表回到接收方原状；本轮作者工程与所有自制源图片的哈希前后一致。');
  await closeEditor(); assert.deepEqual(errors, []); phase = '完成';
} catch (error) {
  failure = error instanceof Error ? error.stack ?? error.message : String(error); process.exitCode = 1;
  if (page && !page.isClosed()) await shot('failure').catch(() => undefined);
} finally {
  try { await closeEditor(); } catch (error) { failure += '\n' + String(error); process.exitCode = 1; }
  let cleanup: Awaited<ReturnType<typeof cleanVerificationDirectories>> | undefined;
  try { cleanup = await cleanVerificationDirectories(output, ['scratch']); if (cleanup.errors.length) process.exitCode = 1; }
  catch (error) { failure += '\n清理失败：' + String(error); process.exitCode = 1; }
  const report = { passed: !failure && !!cleanup && !cleanup.errors.length, phase, failure, checks, errors, renderers: [...renderers], evidence, screenshots, processes, cleanup };
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify({ output, ...report }, null, 2));
}
