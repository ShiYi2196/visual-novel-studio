import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { createProject, projectSchema, type BlueprintGraph, type BlueprintNode, type Project, type UiComponent, type VariableValue } from '../src/core/model';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { ensureAssetAssignments } from '../src/core/asset-library';
import { insertUiTemplate, uiPartNames } from '../src/core/ui-component-templates';
import { createUiEventGraph, ensureUiButtonEvent, ensureUiClickEvent, uiClickHandlers } from '../src/core/ui-logic';
import { uiActionInfo } from '../src/core/ui-action-authoring';
import { uiButtonEvents, uiClickEventDescription } from '../src/core/ui-button-events';
import { launchDesktopFixture } from './lib/desktop-fixture';
import { expectWorkbenchSaved, saveWorkbenchProject, workbenchSaveState } from './lib/ui-design-controls';
import { openDisclosureAncestors } from './lib/ui-disclosures';
import { openUiPreviewWindow, showUiPreviewTestData } from './lib/ui-preview-window';
import { readUiPreviewDraft } from './lib/ui-preview-snapshot';
import { cleanVerificationDirectories, type VerificationCleanup } from './lib/verification-cleanup';

// Run only after the main agent's final, unified build. This script never reads
// real works, recursively inventories artifacts, or manages unrelated processes.
if (process.env.VNS_INSTALLED_EXE) throw new Error('此验收需要使用统一编译后的编辑器源码版。');
const root = path.resolve('.'), artifacts = path.join(root, 'artifacts');
const outputParent = path.resolve(process.env.VNS_UI_INTERACTION_VERIFY_OUTPUT ?? path.join(artifacts, 'ui-interaction-authoring-2026-11-20'));
const relative = path.relative(artifacts, outputParent);
assert.ok(relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative), '验收输出须位于本项目 artifacts 的子目录。');
const output = path.join(outputParent, `editor-${new Date().toISOString().replaceAll(':', '-')}-${randomUUID().slice(0, 8)}`);
const projectFile = path.join(output, 'project', 'project.vns.json'), profile = path.join(output, 'profile');
const ids = { author: 'qa_author_button', host: 'qa_assembly_host', unavailable: 'qa_unavailable_button', single: 'qa_single_event', preview: 'qa_preview_button', volume: 'qa_preview_volume', yes: 'qa_confirm_yes', no: 'qa_confirm_no' };
const counters = { press: 'qa_press_count', release: 'qa_release_count', click: 'qa_click_count', order: 'qa_event_order' };
const fixture = createProject('交互动作与事件验收');
fixture.schemaVersion = 2;
fixture.resourceSettings = { importMode: 'copy', directory: 'assets', syncFolders: false };
fixture.playerDefaults = { musicVolume: .55, soundVolume: .8 };
fixture.ui.disabledPages = ['gallery'];
fixture.ui.pages = { main: { layout: 'custom' }, preferences: { layout: 'custom' }, messageBox: { layout: 'custom' } };
fixture.variables = Object.values(counters).map(id => ({ id, name: id, type: 'number', initial: 0, persistent: false }));
const base = { text: '', x: .07, y: .15, width: .25, height: .11, clickSoundId: null, hoverSoundId: null };
fixture.ui.components = [
  { ...base, id: ids.author, name: '动作编辑按钮', text: '动作编辑按钮', kind: 'button', page: 'main' },
  { ...base, id: ids.host, name: '空容器', kind: 'panel', page: 'main', x: .65, y: .38 },
  { ...base, id: ids.unavailable, name: '停用画廊旧按钮', text: '旧画廊', kind: 'button', page: 'main', action: 'gallery', x: .38 },
  { ...base, id: ids.single, name: '只有点击事件', text: '只有点击事件', kind: 'button', page: 'main', y: .36 },
  { ...base, id: ids.preview, name: '三阶段交互', text: '三阶段交互', kind: 'button', page: 'preferences', x: .35, y: .22,
    action: 'setPlayerPreference', preference: 'musicVolume', preferenceValue: .8 },
  { ...base, id: ids.volume, name: '预演音量读数', text: '音乐音量', kind: 'preference', page: 'preferences', preference: 'musicVolume', slider: { showPercentage: true }, x: .25, y: .5, width: .5, height: .12 },
  { ...base, id: ids.yes, name: '确认按钮', text: '确认', kind: 'button', page: 'messageBox', action: 'confirmYes', x: .22, y: .6 },
  { ...base, id: ids.no, name: '取消按钮', text: '取消', kind: 'button', page: 'messageBox', action: 'confirmNo', x: .55, y: .6 },
];
const imageButton = insertUiTemplate(fixture, 'ui:main', 'imageButton');
Object.assign(imageButton, { name: '图文按钮验收', text: '图文按钮验收', x: .38, y: .64, width: .27, height: .12 });
const reusable = createBlueprintGraph('function', '交互验收可复用蓝图'); fixture.blueprints.push(reusable);
const mainGraph = createUiEventGraph(fixture, 'ui:main', '主页面事件');
ensureUiClickEvent(fixture, mainGraph, ids.single, 'ui:main');
const previewGraph = createUiEventGraph(fixture, 'ui:preferences', '三阶段记录');
function node(graph: BlueprintGraph, type: BlueprintNode['type'], properties: Record<string, VariableValue>) {
  const result = blueprintNodeDefaults(type); Object.assign(result.properties, properties); graph.nodes.push(result); return result;
}
function wire(graph: BlueprintGraph, from: BlueprintNode, outputId: string, to: BlueprintNode, inputId = 'exec_in') {
  assert.equal(connectBlueprintPins(graph, from.id, outputId, to.id, inputId), undefined);
}
function execPin(target: BlueprintNode) { const pin = target.pins.find(pin => pin.direction === 'output' && pin.dataType === 'exec'); assert.ok(pin); return pin.id; }
function recordTrigger(entry: BlueprintNode, variableId: string, digit: number) {
  const read = node(previewGraph, 'getVariable', { variableId }), add = node(previewGraph, 'math', { operation: 'add', b: 1 });
  const write = node(previewGraph, 'setVariable', { variableId });
  const order = node(previewGraph, 'getVariable', { variableId: counters.order });
  const ten = node(previewGraph, 'math', { operation: 'multiply', b: 10 }), append = node(previewGraph, 'math', { operation: 'add', b: digit });
  const sequence = node(previewGraph, 'setVariable', { variableId: counters.order });
  synchronizeBlueprintSignatures(fixture);
  wire(previewGraph, read, 'value', add, 'a'); wire(previewGraph, add, 'result', write, 'value'); wire(previewGraph, entry, execPin(entry), write);
  wire(previewGraph, order, 'value', ten, 'a'); wire(previewGraph, ten, 'result', append, 'a'); wire(previewGraph, append, 'result', sequence, 'value');
  wire(previewGraph, write, 'exec_out', sequence); return sequence;
}
const pressEntry = ensureUiButtonEvent(fixture, previewGraph, ids.preview, 'ui:preferences', 'press');
const releaseEntry = ensureUiButtonEvent(fixture, previewGraph, ids.preview, 'ui:preferences', 'release');
const clickEntry = ensureUiClickEvent(fixture, previewGraph, ids.preview, 'ui:preferences');
const pressed = recordTrigger(pressEntry, counters.press, 1);
wire(previewGraph, pressed, 'exec_out', node(previewGraph, 'setPlayerPreference', { preference: 'musicVolume', value: .2 }));
recordTrigger(releaseEntry, counters.release, 2); recordTrigger(clickEntry, counters.click, 3);
synchronizeBlueprintSignatures(fixture); ensureAssetAssignments(fixture);

interface OwnedProcess { pid?: number; exited: boolean; exitCode: number | null; signalCode: string | null }
const checks: string[] = [], errors: string[] = [], screenshots: string[] = [], ownedProcesses: OwnedProcess[] = [];
const evidence: Record<string, unknown> = {};
const watched = new WeakSet<Page>();
let app: ElectronApplication | undefined, page: Page, activeProcess: OwnedProcess | undefined, phase = '准备合成工程';
let status = 'running', failure: string | undefined, cleanup: VerificationCleanup | undefined;
const button = (name: string) => page.getByRole('button', { name, exact: true });
const shell = () => page.locator('.ui-inspector');
const view = () => shell().locator('.ui-inspector-view:not([hidden])');
const field = (name: string) => view().getByLabel(name, { exact: true });
const group = (id: string) => view().locator(`[data-ui-inspector-group="${id}"]`);
const action = () => field('点击动作');
const clickOperations = () => view().getByRole('group', { name: '点击操作', exact: true });
const addOperation = () => clickOperations().getByRole('button', { name: '添加操作', exact: true });
const operationMenu = () => page.getByRole('dialog', { name: '可添加的点击步骤', exact: true });
const installed = () => shell().locator('[data-ui-installed-component="button"]');
const hierarchy = (id: string) => page.locator(`[data-hierarchy-id="${id}"]`);
const popup = () => page.locator('[data-editor-select-search]');
const query = () => popup().getByRole('combobox', { name: '搜索选项', exact: true });
const options = () => popup().getByRole('listbox');
const draft = () => readUiPreviewDraft(app!, page);
const read = async () => projectSchema.parse(JSON.parse(await fs.readFile(projectFile, 'utf8')));
function component(project: Project, id: string) { const item = project.ui.components.find(item => item.id === id); assert.ok(item, `缺少控件 ${id}`); return item; }
async function report() {
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify({ status, phase, checks, errors, screenshots, ownedProcesses, ownedProcessesExited: ownedProcesses.every(item => item.exited), evidence, cleanup, failure }, null, 2));
}
function watch(renderer: Page) { if (!watched.has(renderer)) { watched.add(renderer); renderer.on('pageerror', error => errors.push(error.message)); } }
async function frame() { await page.evaluate(async () => { await document.fonts.ready; await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))); }); }
async function capture(name: string, surface: Page | Locator = page) {
  const file = name + '.png'; await surface.screenshot({ path: path.join(output, file), animations: 'disabled' }); screenshots.push(file);
}
async function check(name: string, run: () => Promise<void>) { phase = name; await run(); checks.push(name); await report(); console.log('通过 ' + name); }
async function launch() {
  app = await launchDesktopFixture({ root, projectFile, profile });
  activeProcess = { pid: app.process().pid, exited: false, exitCode: null, signalCode: null }; ownedProcesses.push(activeProcess);
  app.on('window', watch); page = await app.firstWindow(); page.setDefaultTimeout(12_000); watch(page);
  await app.evaluate(({ BrowserWindow }) => { const window = BrowserWindow.getAllWindows()[0]; if (window.isMaximized()) window.unmaximize(); window.setContentSize(1460, 960); window.webContents.setBackgroundThrottling(false); });
  await expect(page.locator('.project-title strong')).toHaveText(fixture.name, { timeout: 45_000 });
  assert.ok(page.url().startsWith('file:') && decodeURIComponent(page.url()).includes('/dist/index.html'), '必须运行最终构建的 renderer。');
  await page.evaluate('globalThis.__name = value => value');
  evidence.rendererBundles = await page.locator('script[type="module"][src]').evaluateAll(items => items.map(item => (item as HTMLScriptElement).src.split('/').pop()));
  await page.locator('[data-workspace-tab="ui"]').click(); await design();
}
async function close() {
  if (!app) return;
  const owned = app, process = owned.process(), record = activeProcess!;
  try { await owned.close(); }
  finally { await expect.poll(() => process.exitCode !== null || process.signalCode !== null, { timeout: 20_000 }).toBe(true); record.exited = true; record.exitCode = process.exitCode; record.signalCode = process.signalCode; app = undefined; activeProcess = undefined; }
}
async function design() { await page.getByLabel('界面编辑模式').getByRole('button', { name: '设计', exact: true }).click(); }
async function openPage(id: string) { await page.getByLabel('设计页面', { exact: true }).selectOption(id); await page.getByLabel('画面缩放比例', { exact: true }).selectOption('50'); }
async function select(id: string) { await hierarchy(id).locator('.ui-hierarchy-caption').click(); await expect(hierarchy(id)).toHaveAttribute('aria-selected', 'true'); }
async function disclosure(id: string) {
  if (id !== 'interaction' && !(await group(id).count())) await disclosure('interaction');
  const details = group(id); await expect(details).toHaveCount(1); await openDisclosureAncestors(details);
  if (!(await details.evaluate(element => (element as HTMLDetailsElement).open))) await details.locator(':scope > summary').click();
  return details;
}
async function selectActionButton(id = ids.author) { await openPage(component(fixture, id).page); await select(id); await disclosure('interaction'); await expect(action()).toBeVisible(); }
async function save() {
  await saveWorkbenchProject(page); return read();
}
function onlyActionChanged(before: Project, after: Project, id: string, value?: UiComponent['action']) {
  const expected = { ...component(before, id) }; if (value) expected.action = value; else delete expected.action;
  assert.deepEqual(component(after, id), expected, '只改变目标控件的原动作字段。');
  assert.deepEqual({ ...after, ui: { ...after.ui, components: before.ui.components } }, before, '动作选择不得改其他控件、事件或工程格式。');
}
async function openAction(keyboard = false) {
  if (keyboard) { await action().focus(); await page.keyboard.press('Enter'); }
  else { const bounds = await action().boundingBox(); assert.ok(bounds); await page.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2); }
  await expect(popup()).toHaveAttribute('role', 'dialog'); await expect(popup()).toBeVisible(); await expect(query()).toBeFocused(); return query();
}
async function choose(value: NonNullable<UiComponent['action']> | '', search = value ? uiActionInfo[value].name : '无操作') {
  await (await openAction()).fill(search);
  const option = options().getByRole('option', { name: value ? uiActionInfo[value].name : '无操作', exact: true });
  await expect(option).toHaveCount(1); await option.click(); await expect(popup()).toHaveCount(0); await expect(action()).toHaveValue(value); await expect(action()).toBeFocused();
}
async function actionChanges() {
  return action().evaluate(element => {
    const target = element as HTMLSelectElement & { qaChanges?: number }; if (target.qaChanges === undefined) { target.qaChanges = 0; target.addEventListener('change', () => target.qaChanges = (target.qaChanges ?? 0) + 1); } return target.qaChanges;
  });
}
async function labelPoint(part: 'text' | 'blank') {
  return action().evaluate((element, part) => {
    const label = (element as HTMLSelectElement).labels?.[0], caption = label?.querySelector('.field-label');
    if (!label || !caption) throw new Error('点击动作必须有原生标签。');
    const range = document.createRange(); range.selectNodeContents(caption); const text = range.getBoundingClientRect(), bounds = caption.getBoundingClientRect();
    if (part === 'blank' && bounds.right - text.right < 6) throw new Error('点击动作标签应有可测试的实际留白。');
    const x = part === 'blank' ? text.right + 3 : text.left + Math.min(3, text.width / 2), y = text.top + text.height / 2;
    const hit = document.elementFromPoint(x, y); if (!hit || hit.closest('label') !== label || hit.closest('input,select,button,summary')) throw new Error('标签坐标未命中预期区域。'); return { x, y };
  }, part);
}
async function setPanelWidth(width: number) {
  const panel = page.locator('[data-dock-panel="inspector"]'), bounds = await panel.boundingBox();
  const divider = await page.getByRole('separator', { name: '调整右侧面板宽度', exact: true }).boundingBox(); assert.ok(bounds && divider);
  const x = divider.x + divider.width / 2, y = divider.y + 25;
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + bounds.width - width, y, { steps: 6 }); await page.mouse.up(); await frame();
  const actual = await panel.boundingBox(); assert.ok(actual && Math.abs(actual.width - width) <= 8, `实际宽度 ${actual?.width}，预期 ${width}`); return actual!.width;
}
async function theme(name: '深色' | '浅色') {
  await button('作品设置').click(); const dialog = page.getByRole('dialog', { name: '作品设置', exact: true });
  await dialog.getByRole('button', { name: '编辑器外观', exact: true }).click();
  await dialog.getByRole('group', { name: '编辑器配色', exact: true }).getByRole('button').filter({ has: page.locator('strong', { hasText: name }) }).click();
  await dialog.getByRole('button', { name: '完成', exact: true }).click(); await expect(dialog).toHaveCount(0);
  await expect(page.locator('html')).toHaveAttribute('data-editor-light', String(name === '浅色'));
}

await fs.mkdir(path.dirname(projectFile), { recursive: true });
try {
  await fs.writeFile(projectFile, JSON.stringify(projectSchema.parse(fixture), null, 2));
  await fs.writeFile(path.join(output, 'fixture-before.json'), JSON.stringify(projectSchema.parse(fixture), null, 2));
  await launch();
  await check('01 普通按钮与图文按钮统一显示交互、点击动作、点击时入口，单项无需执行顺序', async () => {
    assert.equal(uiPartNames.button, '交互');
    for (const id of [ids.author, imageButton.id]) {
      await openPage('main'); await select(id); await disclosure('interaction');
      await expect(group('interaction').locator(':scope > summary .ui-group-title')).toHaveText('交互');
      await expect(installed().getByRole('button', { name: '配置交互组件', exact: true })).toBeVisible();
      await expect(installed().getByRole('button', { name: '移除交互组件', exact: true })).toBeVisible();
      await expect(clickOperations()).toHaveCount(1); await expect(action()).toHaveCount(1);
      await expect(action().locator('xpath=..').locator('.field-label')).toHaveText('点击动作');
      await expect(field('点击行为')).toHaveCount(0);
      await expect(addOperation()).toBeVisible(); await addOperation().click();
      await expect(operationMenu().getByRole('button', { name: '添加点击时事件', exact: true })).toHaveAttribute('title', uiClickEventDescription);
      await page.keyboard.press('Escape'); await expect(addOperation()).toBeFocused();
      await expect(group('interaction-click-order')).toHaveCount(0);
      await disclosure('interaction-sounds'); await expect(group('interaction-sounds').locator(':scope > summary .ui-group-title')).toHaveText('按钮音效');
    }
    await capture('01-unified-interaction', page.locator('[data-dock-panel="inspector"]'));
    evidence.names = { part: '交互', field: '点击动作', event: '点击时', sound: '按钮音效' };
  });
  await check('02 空容器装卸交互组件、撤销与重做保留同一部件身份和名称', async () => {
    await openPage('main'); await select(ids.host); const before = await draft();
    await shell().getByRole('button', { name: '为当前控件添加组件', exact: true }).click();
    const menu = shell().getByLabel('可添加的组件', { exact: true });
    await expect(menu.getByRole('button', { name: '添加交互组件', exact: true })).toBeVisible(); await menu.getByRole('button', { name: '添加交互组件', exact: true }).click();
    await expect(installed()).toHaveCount(1); const added = await draft();
    const children = added.ui.components.filter(item => item.parentId === ids.host && item.templatePart === 'button'); assert.equal(children.length, 1); const child = children[0];
    assert.equal(child.kind, 'button'); assert.equal(child.name, '交互');
    await expect(view().locator('[data-ui-installed-settings="button"] [data-ui-installed-settings-title]')).toHaveText('交互'); await expect(action()).toBeVisible();
    await installed().getByRole('button', { name: '移除交互组件', exact: true }).click(); await expect(installed()).toHaveCount(0);
    assert.deepEqual(await draft(), before, '卸下新增部件应回到原容器数据。');
    await button('撤销').click(); assert.deepEqual(await draft(), added); await button('重做').click(); assert.deepEqual(await draft(), before);
    await button('撤销').click(); const retained = await save(); assert.deepEqual(component(retained, child.id), child);
    evidence.assembly = { owner: ids.host, childId: child.id, identityPreservedThroughUndo: true };
  });
  await check('03 真实鼠标搜索动作一次写入即时草稿，原文件未保存前不变且撤销重做完整', async () => {
    await selectActionButton(); const before = await save(), disk = await fs.readFile(projectFile, 'utf8');
    const changesBefore = await actionChanges(); await choose('load', '读档');
    await expect(action().locator('xpath=../..')).toHaveAttribute('title', uiActionInfo.load.description);
    assert.equal(await actionChanges(), changesBefore + 1); const after = await draft(); onlyActionChanged(before, after, ids.author, 'load');
    assert.equal(await fs.readFile(projectFile, 'utf8'), disk, '搜索选中先更新草稿，不能擅自保存工程。'); await expect(workbenchSaveState(page)).toHaveAttribute('data-unsaved', 'true');
    await button('撤销').click(); assert.deepEqual(await draft(), before); await expect(action()).toHaveValue('');
    await button('重做').click(); assert.deepEqual(await draft(), after); await expect(action()).toHaveValue('load');
    await capture('03-live-action-draft', page.locator('[data-dock-panel="inspector"]')); await save();
    evidence.instantAction = { source: 'mouse + real option search', oneChange: true, savedId: 'load', undoRedo: true };
  });
  await check('04 动作按用途分组，名称、用途及说明均可搜索，底部详情跟随键盘候选与鼠标', async () => {
    await selectActionButton(); const before = await draft();
    const native = await action().locator('option').evaluateAll(items => items.map(item => { const option = item as HTMLOptionElement; return { value: option.value, name: option.label, group: option.parentElement instanceof HTMLOptGroupElement ? option.parentElement.label : '', description: option.dataset.optionDescription }; }));
    for (const [value, name] of [['save', '打开存档界面'], ['load', '打开读档界面'], ['preferences', '打开设置界面'], ['blueprint', '执行蓝图'], ['', '无操作']]) assert.equal(native.find(item => item.value === value)?.name, name);
    assert.ok(native.every(item => item.description?.trim()));
    for (const value of ['save', 'load', 'preferences']) assert.equal(native.find(item => item.value === value)?.group, '打开界面');
    await (await openAction()).fill('不会直接覆盖'); await expect(options().getByRole('option')).toHaveCount(1);
    await expect(popup().locator('.editor-select-description strong')).toHaveText('打开存档界面');
    await expect(popup().locator('.editor-select-description span')).toHaveText(uiActionInfo.save.description);
    await query().fill('音乐播放'); await expect(options().getByRole('option')).toHaveCount(6);
    await expect(options().getByRole('option', { name: '播放上一首', exact: true }).locator('small')).toHaveText('音乐播放');
    await page.keyboard.press('ArrowDown'); await expect(popup().locator('.editor-select-description strong')).toHaveText('播放下一首');
    await options().getByRole('option', { name: '停止音乐播放', exact: true }).hover();
    await expect(popup().locator('.editor-select-description strong')).toHaveText('停止音乐播放'); await expect(popup().locator('.editor-select-description span')).toHaveText(uiActionInfo.musicStop.description);
    await capture('04-action-search-description'); await page.keyboard.press('Escape'); assert.deepEqual(await draft(), before);
    evidence.actionCatalog = native;
  });
  await check('05 无结果、Escape、标签空白及同项点击均不写入，也不增加撤销步骤', async () => {
    await selectActionButton(); const before = await save(); await choose('preferences'); const changed = await draft(), disk = await fs.readFile(projectFile, 'utf8'); const count = await actionChanges();
    await (await openAction()).fill('不存在的动作__qa'); await expect(options().getByRole('option')).toHaveCount(0);
    await expect(popup().getByRole('status')).toHaveText('没有匹配的选项'); await expect(popup().locator('.editor-select-description strong')).toHaveText('没有匹配的选项');
    await page.keyboard.press('Enter'); await expect(popup()).toBeVisible(); await page.keyboard.press('Escape'); await expect(action()).toBeFocused();
    const blank = await labelPoint('blank'); await openAction(); await query().fill('存档'); await page.mouse.click(blank.x, blank.y); await expect(popup()).toHaveCount(0);
    await page.mouse.click(blank.x, blank.y); await expect(popup()).toHaveCount(0);
    const text = await labelPoint('text'); await page.mouse.click(text.x, text.y); await expect(popup()).toBeVisible(); await page.keyboard.press('Escape'); await expect(action()).toBeFocused();
    await choose('preferences'); assert.equal(await actionChanges(), count); assert.deepEqual(await draft(), changed); assert.equal(await fs.readFile(projectFile, 'utf8'), disk);
    await button('撤销').click(); assert.deepEqual(await draft(), before, '取消和同项不能阻挡一次动作修改的撤销。');
    await button('重做').click(); assert.deepEqual(await draft(), changed); await save();
    evidence.cancellation = { noResults: true, escape: true, realLabelWhitespace: true, sameOption: true, extraUndoSteps: 0 };
  });
  await check('06 键盘搜索、首尾移动和确认只提交一次，Tab取消后从原控件继续焦点', async () => {
    await selectActionButton(); const before = await save(), count = await actionChanges();
    await (await openAction(true)).fill('打开界面'); await page.keyboard.press('ArrowDown');
    await expect(popup().locator('.editor-select-description strong')).toHaveText('打开读档界面'); await page.keyboard.press('Enter');
    await expect(popup()).toHaveCount(0); await expect(action()).toHaveValue('load'); await expect(action()).toBeFocused(); assert.equal(await actionChanges(), count + 1);
    const after = await draft(); onlyActionChanged(before, after, ids.author, 'load');
    await openAction(true); await page.keyboard.press('Home'); await expect(popup().locator('.editor-select-description strong')).toHaveText('无操作');
    await page.keyboard.press('End'); await expect(popup().locator('.editor-select-description strong')).toHaveText('设置玩家选项');
    await page.keyboard.press('Tab'); await expect(popup()).toHaveCount(0); await expect(addOperation()).toBeFocused();
    await page.keyboard.press('Shift+Tab'); await expect(action()).toBeFocused();
    await page.keyboard.press('ArrowDown'); await expect(query()).toBeFocused(); await page.keyboard.press('Escape'); await expect(action()).toBeFocused();
    assert.equal(await actionChanges(), count + 1); assert.deepEqual(await draft(), after);
    await button('撤销').click(); assert.deepEqual(await draft(), before); await button('重做').click(); assert.deepEqual(await draft(), after); await save();
  });
  await check('07 调用蓝图和玩家设置只随相关动作出现，切换动作保留已选字段和原格式', async () => {
    await selectActionButton(); const before = await save(); await choose('blueprint'); await expect(field('调用蓝图')).toBeVisible(); await expect(field('玩家设置')).toHaveCount(0);
    await field('调用蓝图').selectOption(reusable.id); const bound = await draft(); assert.equal(component(bound, ids.author).blueprintId, reusable.id);
    await choose('setPlayerPreference'); await expect(field('调用蓝图')).toHaveCount(0); await expect(field('玩家设置')).toBeVisible(); await expect(field('设置值')).toBeVisible();
    await field('玩家设置').selectOption('musicVolume'); await field('设置值').fill('0.35'); await field('设置值').press('Tab');
    const setting = await draft(); assert.equal(component(setting, ids.author).preference, 'musicVolume'); assert.equal(component(setting, ids.author).preferenceValue, .35); assert.equal(component(setting, ids.author).blueprintId, reusable.id);
    await choose('load'); await expect(field('调用蓝图')).toHaveCount(0); await expect(field('玩家设置')).toHaveCount(0); await expect(field('设置值')).toHaveCount(0);
    const final = await save(); assert.equal(final.schemaVersion, before.schemaVersion); assert.equal(component(final, ids.author).preferenceValue, .35); assert.equal(component(final, ids.author).blueprintId, reusable.id);
    evidence.conditionalFields = { blueprintId: reusable.id, preference: 'musicVolume', preferenceValue: .35, finalAction: 'load' };
  });
  await check('08 已停用页面的旧动作仍保留但不可选，确认与取消动作仅确认对话框可用', async () => {
    await selectActionButton(ids.unavailable); const before = await save(); await expect(action()).toHaveValue('gallery');
    await expect(action().locator('option[value="gallery"]')).toHaveJSProperty('disabled', true); await expect(action().locator('option[value="gallery"]')).toHaveText('打开画廊（当前页面不可用）');
    await expect(action().locator('xpath=../..')).toHaveAttribute('title', /原动作已保留/u);
    await (await openAction()).fill('画廊'); const disabled = options().getByRole('option', { name: '打开画廊（当前页面不可用）', exact: true }); await expect(disabled).toBeDisabled();
    await page.keyboard.press('Enter'); await expect(action()).toHaveValue('gallery'); await expect(popup()).toBeVisible(); await page.keyboard.press('Escape'); assert.deepEqual(await draft(), before);
    await selectActionButton(); await expect(action().locator('option[value="gallery"]')).toHaveCount(0); await expect(action().locator('option[value="confirmYes"],option[value="confirmNo"]')).toHaveCount(0);
    await openPage('messageBox'); await select(ids.yes); await disclosure('interaction');
    await expect(action().locator('option[value="confirmYes"]')).toHaveText('确认当前对话框'); await expect(action().locator('option[value="confirmNo"]')).toHaveText('取消当前对话框');
    await expect(action().locator('optgroup[label="确认与小游戏"]')).toHaveCount(1); await expect(action()).toHaveValue('confirmYes');
    await select(ids.no); await disclosure('interaction'); await expect(action()).toHaveValue('confirmNo'); assert.deepEqual(await draft(), before);
    evidence.availability = { preservedDisabledAction: 'gallery', confirmationPage: 'messageBox', authorConfirmOptions: 0 };
  });
  await check('09 问题提示定位未绑定按钮后聚焦点击动作，定位不修改草稿', async () => {
    await selectActionButton(); const before = await save(); await select(ids.unavailable);
    await page.locator('.status-bar > button').first().click();
    const diagnostic = page.locator('.problems-panel .diagnostic-main').filter({ hasText: `按钮“${imageButton.name}”尚未绑定点击行为` }); await expect(diagnostic).toHaveCount(1); await diagnostic.click();
    await expect(hierarchy(imageButton.id)).toHaveAttribute('aria-selected', 'true'); await expect(action()).toBeFocused(); await expect(action()).toHaveValue('');
    await capture('09-diagnostic-action-focus'); await button('关闭问题面板').click(); assert.deepEqual(await draft(), before);
  });
  await check('10 点击时入口创建一次、重复定位同一节点，其他时机有说明且多项才显示顺序', async () => {
    await selectActionButton(); const before = await save(); await addOperation().click(); await operationMenu().getByRole('button', { name: '添加点击时事件', exact: true }).click();
    const selectedNode = page.locator('.react-flow__node.selected'); await expect(selectedNode).toHaveCount(1); const nodeId = await selectedNode.getAttribute('data-id'); assert.ok(nodeId);
    await design(); await select(ids.author); await disclosure('interaction'); const after = await draft();
    const clicks = after.blueprints.flatMap(graph => graph.nodes).filter(node => node.type === 'eventClick' && node.properties.componentId === ids.author); assert.equal(clicks.length, 1); assert.equal(clicks[0].id, nodeId);
    assert.equal(component(after, ids.author).action, component(before, ids.author).action); assert.deepEqual(after.ui, before.ui); assert.equal(after.schemaVersion, before.schemaVersion);
    await expect(clickOperations().getByRole('button', { name: '编辑点击时事件', exact: true })).toBeVisible();
    const positions = await clickOperations().evaluate(element => Array.from(element.querySelectorAll<HTMLElement>('select,button')).map(item => item.getAttribute('aria-label')));
    assert.deepEqual(positions.slice(0, 3), ['编辑点击时事件', '点击动作', '添加操作'], '执行前置的点击事件在主操作之前，添加始终放在最后。');
    await disclosure('interaction-click-order'); await expect(group('interaction-click-order').getByRole('list', { name: '按钮执行顺序', exact: true }).locator('li')).toHaveCount(2);
    await clickOperations().getByRole('button', { name: '编辑点击时事件', exact: true }).click(); await expect(page.locator(`.react-flow__node[data-id="${nodeId}"]`)).toHaveClass(/selected/);
    await design(); await select(ids.author); await disclosure('interaction'); assert.deepEqual(await draft(), after, '编辑既有事件只能定位，不能重复新建。');
    const extra = await disclosure('interaction-button-events'); await expect(extra.locator(':scope > summary .ui-group-title')).toHaveText('其他触发时机');
    for (const name of ['press', 'release'] as const) {
      const row = extra.locator('.ui-inspector-event-row').filter({ has: page.getByRole('button', { name: `添加${uiButtonEvents[name].name}事件`, exact: true }) });
      await expect(row.locator(':scope > span')).toHaveText(uiButtonEvents[name].name); await expect(row.locator('.ui-inspector-event-description')).toBeVisible(); await expect(row.locator('.ui-inspector-event-description')).toHaveText(uiButtonEvents[name].description);
    }
    await select(ids.single); await disclosure('interaction'); await expect(group('interaction-click-order')).toHaveCount(0);
    await expect(clickOperations().getByRole('button', { name: '编辑点击时事件', exact: true })).toBeVisible(); await save();
    evidence.eventAuthoring = { owner: ids.author, nodeId, eventCount: 1, orderedSources: uiClickHandlers(after, 'ui:main', ids.author).map(item => item.source) };
  });
  let preview: Page;
  const previewButton = () => preview.locator(`[data-preview-component="${ids.preview}"]`);
  const volume = () => preview.locator(`[data-preview-component="${ids.volume}"]`);
  const previewParameter = (id: string) => preview.getByLabel('预演参数 ' + id, { exact: true });
  async function previewCounts(press: number, release: number, click: number, order: number) {
    for (const [id, value] of [[counters.press, press], [counters.release, release], [counters.click, click], [counters.order, order]] as const) await expect(previewParameter(id)).toHaveValue(String(value));
  }
  async function previewPoint() { const bounds = await previewButton().boundingBox(); assert.ok(bounds && bounds.width > 2); return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2, outsideX: bounds.x + bounds.width + 20 }; }
  await check('11 预演真实鼠标按下立即执行，松开后才依次执行松开、点击和原动作', async () => {
    await selectActionButton(ids.preview); const before = await save();
    preview = await openUiPreviewWindow(app!, page); watch(preview);
    await app!.evaluate(({ BrowserWindow }) => { const window = BrowserWindow.getAllWindows().find(window => window.webContents.getURL().endsWith('#ui-preview')); window?.setContentSize(1120, 930); window?.webContents.setBackgroundThrottling(false); });
    await preview.evaluate('globalThis.__name = value => value'); await showUiPreviewTestData(preview);
    await expect(preview.getByLabel('当前预演页面', { exact: true })).toHaveText('设置'); await preview.getByRole('button', { name: '恢复测试值', exact: true }).click();
    await previewCounts(0, 0, 0, 0); await expect(volume()).toContainText('55%');
    const point = await previewPoint(); await preview.mouse.move(point.x, point.y); await preview.mouse.down();
    try { await previewCounts(1, 0, 0, 1); await expect(volume()).toContainText('20%'); await capture('11-preview-pressed', preview); }
    finally { await preview.mouse.up(); }
    await previewCounts(1, 1, 1, 123); await expect(volume()).toContainText('80%'); await capture('11-preview-clicked', preview);
    await previewButton().focus(); await preview.keyboard.down('Enter'); await preview.keyboard.down('Enter'); await preview.keyboard.up('Enter');
    await previewCounts(2, 2, 2, 123123); await expect(volume()).toContainText('80%');
    await preview.keyboard.press('Space'); await previewCounts(3, 3, 3, 123123123);
    assert.deepEqual(await draft(), before, '预演参数和音量不得写入界面草稿。');
    evidence.mouseAndKeyboard = { mouseOrder: 123, enterOrder: 123123, spaceOrder: 123123123, heldMusicVolume: .2, clickedMusicVolume: .8, repeatedKeyIgnored: true };
  });
  await check('12 预演按下后拖出松开只执行按下、松开，取消点击后仍可再次正常操作', async () => {
    const before = await read(); await preview.bringToFront(); await preview.getByRole('button', { name: '恢复测试值', exact: true }).click();
    const point = await previewPoint(); await preview.mouse.move(point.x, point.y); await preview.mouse.down();
    try { await previewCounts(1, 0, 0, 1); await preview.mouse.move(point.outsideX, point.y, { steps: 5 }); }
    finally { await preview.mouse.up(); }
    await previewCounts(1, 1, 0, 12); await expect(volume()).toContainText('20%');
    await capture('12-preview-drag-cancel', preview);
    const next = await previewPoint(); await preview.mouse.click(next.x, next.y); await previewCounts(2, 2, 1, 12123); await expect(volume()).toContainText('80%');
    await preview.getByRole('button', { name: /^执行轨迹/ }).click();
    const trace = preview.getByRole('complementary', { name: '蓝图执行轨迹', exact: true }); await expect(trace).toBeVisible();
    const writes = await trace.locator('[data-trace-kind="variable"]').count();
    evidence.dragCancellation = { cancelledOrder: 12, clicksAfterCancel: 0, nextOrder: 12123, traceVariableWrites: writes, counters: { press: 2, release: 2, click: 1 } };
    await capture('12-preview-final-trace', preview);
    await page.evaluate(() => window.studio!.closeUiPreviewWindow!()); await expect.poll(() => preview.isClosed()).toBe(true); await page.bringToFront();
    assert.deepEqual(await read(), before); assert.deepEqual(await draft(), before);
  });
  await check('13 260与360像素明暗属性栏及动作搜索均无横向溢出，关键入口可见可操作', async () => {
    await selectActionButton(ids.preview); const before = await save(), layouts: unknown[] = [];
    for (const name of ['深色', '浅色'] as const) {
      await theme(name);
      for (const width of [260, 360]) {
        const actual = await setPanelWidth(width); await disclosure('interaction'); await disclosure('interaction-button-events');
        const area = group('interaction');
        const metrics = await area.evaluate(element => {
          const panel = element.closest('[data-dock-panel]')!.getBoundingClientRect();
          return { clientWidth: element.clientWidth, scrollWidth: element.scrollWidth, outside: Array.from(element.querySelectorAll<HTMLElement>('input,select,button,summary,small,p')).filter(item => { const box = item.getBoundingClientRect(); return box.width > 0 && (box.left < panel.left - 1 || box.right > panel.right + 1); }).map(item => item.getAttribute('aria-label') || item.textContent?.trim()) };
        });
        assert.ok(metrics.scrollWidth <= metrics.clientWidth + 1, `交互栏横向溢出：${JSON.stringify(metrics)}`); assert.deepEqual(metrics.outside, []);
        for (const target of [action(), clickOperations().getByRole('button', { name: '编辑点击时事件', exact: true }), group('interaction-button-events').getByRole('button', { name: '编辑按下时事件', exact: true }), group('interaction-button-events').getByRole('button', { name: '编辑松开时事件', exact: true })]) { await target.scrollIntoViewIfNeeded(); await expect(target).toBeVisible(); }
        await action().scrollIntoViewIfNeeded(); await capture(`13-interaction-${name === '浅色' ? 'light' : 'dark'}-${width}`, page.locator('[data-dock-panel="inspector"]'));
        await (await openAction()).fill('不会直接覆盖'); await expect(popup().locator('.editor-select-description span')).toHaveText(uiActionInfo.save.description);
        const searchMetrics = await popup().evaluate(element => { const box = element.getBoundingClientRect(); const detail = element.querySelector('.editor-select-description')!.getBoundingClientRect(); return { left: box.left, right: box.right, width: element.clientWidth, scrollWidth: element.scrollWidth, viewport: innerWidth, detailBottom: detail.bottom, bottom: box.bottom }; });
        assert.ok(searchMetrics.left >= 0 && searchMetrics.right <= searchMetrics.viewport && searchMetrics.scrollWidth <= searchMetrics.width + 1 && searchMetrics.detailBottom <= searchMetrics.bottom + 1, `搜索层溢出：${JSON.stringify(searchMetrics)}`);
        await capture(`13-action-search-${name === '浅色' ? 'light' : 'dark'}-${width}`); await page.keyboard.press('Escape'); layouts.push({ theme: name, width: actual, metrics, searchMetrics });
      }
    }
    await setPanelWidth(360); await theme('深色'); assert.deepEqual(await draft(), before); evidence.narrowLayouts = layouts;
  });
  await check('14 保存、完整退出重开后动作、部件、事件计数默认及条件字段原样保留', async () => {
    const saved = await save(), bytes = await fs.readFile(projectFile, 'utf8'); await fs.writeFile(path.join(output, 'fixture-saved.json'), bytes);
    await close(); assert.ok(ownedProcesses[0].exited); await launch(); await selectActionButton(); await expect(action()).toHaveValue('load');
    assert.equal(component(saved, ids.author).blueprintId, reusable.id); assert.equal(component(saved, ids.author).preferenceValue, .35);
    await expect(clickOperations().getByRole('button', { name: '编辑点击时事件', exact: true })).toBeVisible();
    await select(ids.host); await expect(installed()).toHaveCount(1); await expect(installed().getByRole('button', { name: '配置交互组件', exact: true })).toBeVisible();
    await selectActionButton(ids.unavailable); await expect(action()).toHaveValue('gallery'); await expect(action().locator('option[value="gallery"]')).toHaveJSProperty('disabled', true);
    await selectActionButton(ids.preview); await expect(action()).toHaveValue('setPlayerPreference'); await expect(field('玩家设置')).toHaveValue('musicVolume'); await expect(field('设置值')).toHaveValue('0.8');
    assert.deepEqual(await read(), saved); assert.deepEqual(await draft(), saved); assert.equal(await fs.readFile(projectFile, 'utf8'), bytes);
    for (const id of Object.values(counters)) assert.equal(saved.variables.find(item => item.id === id)?.initial, 0);
    await expectWorkbenchSaved(page); assert.deepEqual(errors, []); await capture('14-reopened-interaction', page.locator('[data-dock-panel="inspector"]'));
    evidence.saved = { schemaVersion: saved.schemaVersion, clickEvents: saved.blueprints.flatMap(graph => graph.nodes).filter(node => node.type === 'eventClick' && node.properties.componentId === ids.author).length, previewEvents: saved.blueprints.flatMap(graph => graph.nodes).filter(node => ['eventClick', 'eventButton'].includes(node.type) && node.properties.componentId === ids.preview).length, countersRemainZero: true, exactFilePreservedOnReopen: true };
  });
  assert.equal(checks.length, 14); status = 'passed';
} catch (error) {
  status = 'failed'; failure = error instanceof Error ? error.stack : String(error); process.exitCode = 1; console.error(failure);
  const visible = app?.windows()[0]; if (visible && !visible.isClosed()) await capture('failure', visible).catch(() => undefined);
} finally {
  try { await close(); assert.ok(ownedProcesses.every(item => item.exited), '本次自有 Electron 进程必须全部退出。'); }
  catch (error) { status = 'failed'; process.exitCode = 1; failure = [failure, String(error)].filter(Boolean).join('\n'); }
  try { cleanup = await cleanVerificationDirectories(output, ['project', 'profile']); assert.deepEqual(cleanup.errors, []); }
  catch (error) { status = 'failed'; process.exitCode = 1; failure = [failure, String(error)].filter(Boolean).join('\n'); }
  await report(); console.log(output);
}
