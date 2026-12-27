import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { createProject, projectSchema, type BlueprintGraph, type BlueprintNode, type Project, type UiComponent, type VariableValue } from '../src/core/model';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { ensureAssetAssignments } from '../src/core/asset-library';
import { pageAndBindingFormat } from '../src/core/project-format';
import { templatePage } from '../src/core/ui-object-authoring';
import { insertUiObjectRecipe } from '../src/core/ui-object-recipes';
import { insertUiObject, uiObjectMembers, uiObjectRoot } from '../src/core/ui-objects';
import { createUiEventGraph, ensureUiButtonEvent, ensureUiClickEvent } from '../src/core/ui-logic';
import { uiActionInfo } from '../src/core/ui-action-authoring';
import { uiButtonEvents } from '../src/core/ui-button-events';
import { uiButtonClickPlan, uiClickStepInfo } from '../src/core/ui-click-steps';
import { uiClickExecutionSteps } from '../src/core/ui-component-click-order';
import { validateProject } from '../src/core/validate';
import { launchDesktopFixture } from './lib/desktop-fixture';
import { assertPopoverItemsReachable } from './lib/popover-acceptance';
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
const counters = { press: 'qa_press_count', release: 'qa_release_count', click: 'qa_click_count', order: 'qa_event_order' };
const fixture = createProject('交互动作与事件验收');
fixture.resourceSettings = { importMode: 'copy', directory: 'assets', syncFolders: false };
fixture.playerDefaults = { musicVolume: .55, soundVolume: .8 };
fixture.ui.disabledPages = ['gallery'];
fixture.ui.pages = { main: { layout: 'custom' }, preferences: { layout: 'custom' }, messageBox: { layout: 'custom' } };
fixture.variables = Object.values(counters).map(id => ({ id, name: id, type: 'number', initial: 0, persistent: false }));
const passage = fixture.nodes.find(item => item.kind === 'passage');
assert.ok(passage?.kind === 'passage');
passage.lines[0].text = '交互动作与事件验收';

function clickTarget(project: Project, object: UiComponent) {
  const components = templatePage(project, 'ui:' + object.page)?.components;
  assert.ok(components, `缺少页面 ${object.page}`);
  const owner = uiObjectRoot(components, object.id);
  assert.ok(owner && owner.id === object.id, `缺少对象 ${object.id}`);
  const members = uiObjectMembers(components, owner.id).filter(member => member.kind === 'button');
  assert.equal(members.length, 1, `对象 ${owner.id} 应只有一个点击交互成员`);
  const member = members[0];
  assert.equal(member.objectId, owner.id);
  assert.equal(uiObjectRoot(components, member.id)?.id, owner.id);
  assert.equal(owner.action, undefined);
  assert.equal(uiButtonClickPlan(project.ui, owner), undefined);
  return { owner, member };
}
type ClickTarget = ReturnType<typeof clickTarget>;
function addButton(pageId: string, name: string, patch: Partial<UiComponent> = {}, kind: 'button' | 'imageButton' = 'button') {
  const owner = insertUiObjectRecipe(fixture, pageId, kind, {
    name, text: name, x: .07, y: .15, width: .25, height: .11, action: undefined, ...patch,
  });
  return clickTarget(fixture, owner);
}
const author = addButton('ui:main', '动作编辑按钮');
const host = insertUiObject(fixture, 'ui:main', undefined, { name: '空对象', x: .65, y: .38, width: .25, height: .11 });
const unavailable = addButton('ui:main', '停用画廊按钮', { action: 'gallery', x: .38 });
const single = addButton('ui:main', '只有点击事件', { y: .36 });
const imageButton = addButton('ui:main', '图文按钮验收', { x: .38, y: .64, width: .27, height: .12 }, 'imageButton');
const previewTarget = addButton('ui:preferences', '三阶段交互', {
  x: .35, y: .22, action: 'setPlayerPreference', preference: 'musicVolume', preferenceValue: .8,
});
const volumeRow = insertUiObjectRecipe(fixture, 'ui:preferences', 'volumeRow', {
  name: '预演音量读数', preference: 'musicVolume', x: .25, y: .5, width: .5, height: .12,
});
const slider = fixture.ui.components.find(item => item.kind === 'preference' && uiObjectRoot(fixture.ui.components, item.id)?.parentId === volumeRow.id);
assert.ok(slider?.objectId && slider.preference === 'musicVolume' && slider.slider?.showPercentage);
insertUiObject(fixture, 'ui:messageBox', 'text', { name: '提示文字', binding: 'confirmation', x: .22, y: .32, width: .58, height: .15 });
const yes = addButton('ui:messageBox', '确认按钮', { text: '确认', action: 'confirmYes', x: .22, y: .6 });
const no = addButton('ui:messageBox', '取消按钮', { text: '取消', action: 'confirmNo', x: .55, y: .6 });
const reusable = createBlueprintGraph('function', '交互验收可复用蓝图'); fixture.blueprints.push(reusable);
const mainGraph = createUiEventGraph(fixture, 'ui:main', '主页面事件');
const singleEntry = ensureUiClickEvent(fixture, mainGraph, single.member.id, 'ui:main');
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
const pressEntry = ensureUiButtonEvent(fixture, previewGraph, previewTarget.member.id, 'ui:preferences', 'press');
const releaseEntry = ensureUiButtonEvent(fixture, previewGraph, previewTarget.member.id, 'ui:preferences', 'release');
const clickEntry = ensureUiClickEvent(fixture, previewGraph, previewTarget.member.id, 'ui:preferences');
const pressed = recordTrigger(pressEntry, counters.press, 1);
wire(previewGraph, pressed, 'exec_out', node(previewGraph, 'setPlayerPreference', { preference: 'musicVolume', value: .2 }));
recordTrigger(releaseEntry, counters.release, 2); recordTrigger(clickEntry, counters.click, 3);
synchronizeBlueprintSignatures(fixture); ensureAssetAssignments(fixture);
fixture.schemaVersion = pageAndBindingFormat(fixture);

interface OwnedProcess { pid?: number; exited: boolean; exitCode: number | null; signalCode: string | null }
const checks: string[] = [], errors: string[] = [], screenshots: string[] = [], ownedProcesses: OwnedProcess[] = [];
const evidence: Record<string, unknown> = {};
const watched = new WeakSet<Page>();
let app: ElectronApplication | undefined, page: Page, activeProcess: OwnedProcess | undefined, phase = '准备合成工程';
let status = 'running', failure: string | undefined, cleanup: VerificationCleanup | undefined;
const button = (name: string) => page.getByRole('button', { name, exact: true });
const inspector = () => page.locator('[data-dock-panel="inspector"]:visible');
const cards = (owner: UiComponent) => inspector().locator(`.ui-inspector-shell .inspector-scroll:visible .ui-inspector-view:not([hidden]) [data-ui-object-components="${owner.id}"]`);
const card = ({ owner, member }: ClickTarget) => cards(owner).locator(`[data-ui-object-component="${member.id}"]`);
const details = (target: ClickTarget) => card(target).locator(':scope > details.ui-inline-component-card');
const clickOperations = (target: ClickTarget) => details(target).locator(`[data-ui-click-steps="${target.member.id}"]`);
const slot = (target = author) => clickOperations(target).locator('.ui-action-slot[data-depth="0"]');
const action = (target = author) => slot(target).locator(':scope > .ui-action-slot-head .ui-action-slot-select');
const field = (name: string, target = author) => slot(target).getByLabel(name, { exact: true });
const operationMenu = () => page.getByRole('dialog', { name: '可添加的点击步骤', exact: true });
const query = () => operationMenu().getByRole('searchbox', { name: '搜索步骤名称或说明', exact: true });
const option = (id: string) => operationMenu().locator(`[data-ui-click-add-option="${id}"]`);
const description = () => operationMenu().locator('.ui-click-steps-menu-description');
const replacement = () => slot().getByRole('alertdialog', { name: '替换动作', exact: true });
const hierarchy = (owner: UiComponent) => page.getByRole('tree', { name: '界面对象树', exact: true }).locator(`[data-hierarchy-id="${owner.id}"]`);
const draft = () => readUiPreviewDraft(app!, page);
const read = async () => projectSchema.parse(JSON.parse(await fs.readFile(projectFile, 'utf8')));
function authorPlan(project: Project) {
  const { member } = clickTarget(project, author.owner);
  assert.equal(member.id, author.member.id);
  const attachment = uiButtonClickPlan(project.ui, member);
  assert.ok(attachment?.plan && attachment.mount.event === 'click');
  assert.equal(attachment.plan.steps.length, 1);
  return attachment.plan;
}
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
async function select(owner: UiComponent) {
  await page.getByLabel('设计页面', { exact: true }).selectOption(owner.page);
  await hierarchy(owner).locator('.ui-hierarchy-caption').click();
  await expect(hierarchy(owner)).toHaveAttribute('aria-selected', 'true');
  const settings = inspector().getByRole('tab', { name: /^(对象设置|组件设置)$/u });
  if (await settings.count() === 1 && await settings.getAttribute('aria-selected') !== 'true') await settings.click();
  await expect(cards(owner)).toBeVisible();
}
async function revealMember(target: ClickTarget) {
  await openDisclosureAncestors(details(target).locator(':scope > summary'));
  await expect(clickOperations(target)).toBeVisible();
  await clickOperations(target).scrollIntoViewIfNeeded();
}
async function inspect(target = author) {
  await select(target.owner);
  await revealMember(target);
  await expect(action(target)).toBeVisible();
}
async function interactionGroup(target: ClickTarget, id: 'interaction-button-events' | 'interaction-sounds') {
  const more = details(target).locator(`[data-ui-inspector-group="interaction-more-${target.member.id}"]`);
  await openDisclosureAncestors(more.locator(':scope > summary'));
  const group = more.locator(`[data-ui-inspector-group="${id}"]`);
  await openDisclosureAncestors(group.locator(':scope > summary'));
  return group;
}
async function save() {
  await saveWorkbenchProject(page); return read();
}
function expectBuiltin(project: Project, value: NonNullable<UiComponent['action']>) {
  const plan = authorPlan(project), step = plan.steps[0];
  assert.ok(step.kind === 'builtin');
  assert.equal(step.action, value);
  return step;
}
async function openAction(target = author) {
  await action(target).click();
  await expect(query()).toBeFocused();
}
async function dismissAction(target = author) {
  await page.keyboard.press('Escape');
  await expect(operationMenu()).toBeHidden();
  await expect(action(target)).toBeFocused();
}
async function confirmReplacement() {
  await replacement().getByRole('button', { name: '替换动作', exact: true }).click();
  await expect(replacement()).toHaveCount(0);
}
async function chooseBuiltin(value: 'load' | 'preferences' | 'setPlayerPreference') {
  const replace = await slot().getAttribute('data-action-kind') !== 'noop';
  await openAction();
  await query().fill(uiActionInfo[value].name);
  await option('builtin:' + value).click();
  await expect(operationMenu()).toBeHidden();
  if (replace) await confirmReplacement();
  await expect(action()).toHaveText(uiActionInfo[value].name);
}
async function eventMenu(target: ClickTarget) {
  await slot(target).getByRole('button', { name: '点击时更多操作', exact: true }).click();
  const menu = page.getByRole('menu', { name: '点击时更多操作', exact: true });
  const edit = menu.getByRole('menuitem', { name: '编辑点击事件图', exact: true });
  await expect(edit).toBeVisible();
  return edit;
}
async function setPanelWidth(width: number) {
  const panel = inspector(), bounds = await panel.boundingBox();
  const divider = await page.getByRole('separator', { name: '调整右侧面板宽度', exact: true }).boundingBox(); assert.ok(bounds && divider);
  const x = divider.x + divider.width / 2, y = divider.y + 25;
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + bounds.width - width, y, { steps: 6 }); await page.mouse.up(); await frame();
  const actual = await panel.boundingBox(); assert.ok(actual && Math.abs(actual.width - width) <= 8, `实际宽度 ${actual?.width}，预期 ${width}`); return actual!.width;
}
async function theme(name: '深色' | '浅色') {
  await button('作品设置').click(); const dialog = page.getByRole('dialog', { name: '作品设置', exact: true });
  await dialog.getByRole('button', { name: '编辑器外观', exact: true }).click();
  const option = dialog.getByRole('group', { name: '编辑器配色', exact: true }).getByRole('button', { name: name === '浅色' ? /^浅色/u : /^深色/u });
  await option.click();
  await expect(page.locator('html')).toHaveAttribute('data-editor-theme', name === '浅色' ? 'codexLight' : 'codexDark');
  await dialog.getByRole('button', { name: '关闭作品设置', exact: true }).click(); await expect(dialog).toHaveCount(0);
  await frame();
}

await fs.mkdir(path.dirname(projectFile), { recursive: true });
try {
  const initial = projectSchema.parse(fixture);
  const diagnostics = validateProject(initial);
  assert.deepEqual(diagnostics.filter(issue => issue.severity === 'error'), []);
  const unbound = diagnostics.find(issue => issue.code === 'ui.button.unbound' && issue.ui?.componentId === imageButton.member.id);
  assert.ok(unbound, '图文按钮的未绑定提示应指向点击交互成员。');
  await fs.writeFile(projectFile, JSON.stringify(initial, null, 2));
  await fs.writeFile(path.join(output, 'fixture-before.json'), JSON.stringify(initial, null, 2));
  await launch();
  await check('01 普通按钮与图文按钮的点击交互成员使用同一动作槽、事件图入口和按钮音效', async () => {
    for (const target of [author, imageButton]) {
      await inspect(target);
      await expect(details(target).locator(':scope > summary .ui-group-title')).toHaveText('点击交互');
      await expect(slot(target)).toHaveAttribute('data-action-kind', 'noop');
      await expect(action(target)).toHaveAccessibleName('选择点击时动作');
      await expect(action(target)).toHaveText('无操作');
      await expect(clickOperations(target).locator('[data-ui-click-external]')).toHaveCount(0);
      await eventMenu(target);
      await page.keyboard.press('Escape');
      await expect(slot(target).getByRole('button', { name: '点击时更多操作', exact: true })).toBeFocused();
      const sounds = await interactionGroup(target, 'interaction-sounds');
      await expect(sounds.locator(':scope > summary .ui-group-title')).toHaveText('按钮音效');
      await expect(sounds.getByLabel('启用按钮音效', { exact: true })).toBeEnabled();
    }
    await expectWorkbenchSaved(page);
    await action(imageButton).scrollIntoViewIfNeeded();
    await capture('01-unified-interaction', inspector());
    evidence.names = { member: '点击交互', field: '点击时', event: '编辑点击事件图', sound: '按钮音效' };
  });
  await check('02 空对象添加和移除点击交互成员，撤销重做保留成员身份', async () => {
    await select(host);
    const before = await draft();
    assert.equal(uiObjectMembers(before.ui.components, host.id).length, 0);
    await cards(host).getByRole('button', { name: '为当前对象添加组件', exact: true }).click();
    const menu = cards(host).getByRole('group', { name: '可添加的对象组件', exact: true });
    await menu.getByRole('searchbox', { name: '搜索对象组件', exact: true }).fill('点击交互');
    await menu.getByRole('button', { name: '添加点击交互组件', exact: true }).click();
    await expect(cards(host).locator('[data-ui-member-focused="true"]')).toHaveCount(1);
    const added = await draft(), target = clickTarget(added, host);
    assert.deepEqual(uiObjectMembers(added.ui.components, host.id), [target.member]);
    await expect(card(target)).toHaveAttribute('data-ui-member-focused', 'true');
    await revealMember(target);
    await expect(slot(target)).toHaveAttribute('data-action-kind', 'noop');
    const operations = card(target).locator(':scope > .ui-card-header-menu');
    await operations.locator('summary[aria-haspopup="menu"]').click();
    await operations.getByRole('menuitem', { name: '移除点击交互组件', exact: true }).click();
    await expect(card(target)).toHaveCount(0);
    await expect(hierarchy(host)).toHaveAttribute('aria-selected', 'true');
    assert.deepEqual(await draft(), before);
    await button('撤销').click(); await expect(card(target)).toBeVisible(); assert.deepEqual(await draft(), added);
    await button('重做').click(); await expect(card(target)).toHaveCount(0); assert.deepEqual(await draft(), before);
    await button('撤销').click();
    assert.deepEqual(clickTarget(await save(), host), target);
    evidence.assembly = { owner: host.id, memberId: target.member.id, identityPreservedThroughUndo: true };
  });
  await check('03 鼠标选择动作只给目标成员挂载点击计划，一次撤销恢复草稿', async () => {
    await inspect();
    const before = await save(), disk = await fs.readFile(projectFile, 'utf8');
    await chooseBuiltin('load');
    const after = await draft(), plan = authorPlan(after);
    expectBuiltin(after, 'load');
    await expect(clickOperations(author)).toHaveAttribute('data-ui-click-plan', plan.id);
    const expected = structuredClone(before);
    const { member } = clickTarget(expected, author.owner);
    const attachment = uiButtonClickPlan(after.ui, clickTarget(after, author.owner).member);
    assert.ok(attachment);
    member.scriptBehaviors = [attachment.mount];
    (expected.ui.clickPlans ??= []).push(plan);
    expected.schemaVersion = pageAndBindingFormat(expected);
    assert.deepEqual(after, expected);
    assert.equal(await fs.readFile(projectFile, 'utf8'), disk, '搜索选中先更新草稿，不能擅自保存工程。'); await expect(workbenchSaveState(page)).toHaveAttribute('data-unsaved', 'true');
    await button('撤销').click(); assert.deepEqual(await draft(), before); await expect(slot()).toHaveAttribute('data-action-kind', 'noop');
    await button('重做').click(); assert.deepEqual(await draft(), after); await expect(action()).toHaveText(uiActionInfo.load.name);
    await action().scrollIntoViewIfNeeded(); await capture('03-live-action-draft', inspector());
    assert.deepEqual(await save(), after);
    evidence.instantAction = { memberId: author.member.id, planId: plan.id, savedId: 'load', undoRedo: true };
  });
  await check('04 动作按用途分组，名称、用途和说明均可搜索，说明跟随键盘和鼠标', async () => {
    const before = await draft();
    await openAction();
    const items = operationMenu().locator('[data-ui-click-add-option]');
    await assertPopoverItemsReachable(operationMenu(), [items.first(), items.last()]);
    for (const value of ['save', 'load', 'preferences'] as const) {
      const entry = operationMenu().locator('[data-ui-click-add-group="打开界面"]').getByRole('button', { name: uiActionInfo[value].name, exact: true });
      await expect(entry).toHaveAttribute('data-ui-click-add-option', 'builtin:' + value);
      await expect(entry).toHaveAttribute('title', uiActionInfo[value].description);
    }
    await expect(option('blueprint')).toHaveAccessibleName(uiClickStepInfo.blueprint.name);
    await expect(option('noop')).toHaveAccessibleName(uiClickStepInfo.noop.name);
    evidence.actionCatalog = await items.evaluateAll(entries => entries.map(entry => ({
      id: entry.getAttribute('data-ui-click-add-option'), name: entry.getAttribute('aria-label'),
      group: entry.closest('[data-ui-click-add-group]')?.getAttribute('data-ui-click-add-group'), description: entry.getAttribute('title'),
    })));
    await query().fill('不会直接覆盖'); await expect(items).toHaveCount(1);
    await option('builtin:save').hover();
    await expect(description().locator('strong')).toHaveText(uiActionInfo.save.name);
    await expect(description().locator('span')).toHaveText(uiActionInfo.save.description);
    await query().fill('音乐播放');
    const music = operationMenu().locator('[data-ui-click-add-group="音乐播放"]');
    await expect(music.locator('[data-ui-click-add-option^="builtin:"]')).toHaveCount(6);
    await option('builtin:musicPrevious').focus(); await page.keyboard.press('ArrowDown');
    await expect(option('builtin:musicNext')).toBeFocused();
    await expect(description().locator('strong')).toHaveText(uiActionInfo.musicNext.name);
    await option('builtin:musicStop').hover();
    await expect(description().locator('strong')).toHaveText(uiActionInfo.musicStop.name);
    await expect(description().locator('span')).toHaveText(uiActionInfo.musicStop.description);
    await capture('04-action-search-description'); await dismissAction(); assert.deepEqual(await draft(), before);
  });
  await check('05 搜索无结果、退出菜单和取消替换均不写入或增加撤销步骤', async () => {
    const before = await save(), disk = await fs.readFile(projectFile, 'utf8');
    await chooseBuiltin('preferences');
    const changed = await draft();
    expectBuiltin(changed, 'preferences');
    await openAction(); await query().fill('不存在的动作__qa');
    await expect(operationMenu().locator('[data-ui-click-add-option]')).toHaveCount(0);
    await expect(operationMenu().getByRole('status')).toHaveText('没有匹配的步骤。');
    await page.keyboard.press('Enter'); await expect(operationMenu()).toBeVisible(); await dismissAction();
    await openAction(); await query().fill('存档'); await option('builtin:save').click();
    await replacement().getByRole('button', { name: '取消', exact: true }).click();
    await expect(action()).toHaveText(uiActionInfo.preferences.name);
    assert.deepEqual(await draft(), changed); assert.equal(await fs.readFile(projectFile, 'utf8'), disk);
    await button('撤销').click(); assert.deepEqual(await draft(), before);
    await button('重做').click(); assert.deepEqual(await draft(), changed); await save();
    evidence.cancellation = { noResults: true, escape: true, cancelledReplacement: true, extraUndoSteps: 0 };
  });
  await check('06 键盘搜索和分类导航保持选项身份，确认替换只提交一次', async () => {
    const before = await save();
    await action().press('Enter'); await expect(query()).toBeFocused();
    await query().fill('打开界面 档'); await page.keyboard.press('ArrowDown');
    await expect(option('builtin:save')).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    const heading = operationMenu().getByRole('button', { name: '打开界面', exact: true });
    await expect(heading).toBeFocused();
    await heading.press('ArrowLeft'); await expect(heading).toHaveAttribute('aria-expanded', 'false');
    await heading.press('ArrowRight'); await expect(heading).toHaveAttribute('aria-expanded', 'true');
    await heading.press('ArrowRight'); await expect(option('builtin:save')).toBeFocused();
    await page.keyboard.press('ArrowDown'); await expect(option('builtin:load')).toBeFocused();
    await page.keyboard.press('Enter');
    await replacement().getByRole('button', { name: '替换动作', exact: true }).press('Enter');
    await expect(action()).toHaveText(uiActionInfo.load.name);
    const after = await draft(); expectBuiltin(after, 'load');
    assert.equal(authorPlan(after).id, authorPlan(before).id);
    await button('撤销').click(); assert.deepEqual(await draft(), before);
    await button('重做').click(); assert.deepEqual(await draft(), after); await save();
  });
  await check('07 调用蓝图和玩家设置按动作显示，撤销替换恢复原步骤及实参', async () => {
    const before = await save();
    await openAction(); await query().fill(reusable.name);
    await option('blueprint').click();
    await operationMenu().getByLabel('选择步骤目标', { exact: true }).selectOption(reusable.id);
    await operationMenu().getByRole('button', { name: '添加选定步骤', exact: true }).click();
    await confirmReplacement();
    await expect(field('蓝图')).toHaveValue(reusable.id); await expect(field('玩家设置')).toHaveCount(0);
    const bound = await draft(), call = authorPlan(bound).steps[0];
    assert.ok(call.kind === 'blueprint' && call.graphId === reusable.id);
    await chooseBuiltin('setPlayerPreference');
    await expect(field('蓝图')).toHaveCount(0); await expect(field('玩家设置')).toHaveValue('musicVolume');
    await button('撤销').click(); assert.deepEqual(await draft(), bound);
    await button('重做').click(); await expect(field('玩家设置')).toBeVisible();
    await field('玩家设置').selectOption('soundVolume'); await field('玩家设置').selectOption('musicVolume');
    await field('设置值').fill('0.35'); await field('设置值').press('Tab');
    const setting = await draft(), preference = expectBuiltin(setting, 'setPlayerPreference');
    assert.equal(preference.preference, 'musicVolume');
    assert.deepEqual(preference.value?.base, { kind: 'literal', value: .35 });
    await chooseBuiltin('load');
    await expect(field('蓝图')).toHaveCount(0); await expect(field('玩家设置')).toHaveCount(0); await expect(field('设置值')).toHaveCount(0);
    await button('撤销').click(); await expect(field('设置值')).toHaveValue('0.35'); assert.deepEqual(await draft(), setting);
    await button('重做').click();
    const final = await save(); expectBuiltin(final, 'load');
    assert.equal(authorPlan(final).id, authorPlan(before).id);
    evidence.conditionalFields = { blueprintId: call.graphId, preference: preference.preference, value: preference.value?.base, finalAction: 'load' };
  });
  async function inspectUnavailable() {
    await select(unavailable.owner); await revealMember(unavailable);
    const preserved = clickOperations(unavailable).locator('.ui-click-steps-primary select');
    await expect(preserved).toHaveValue('gallery');
    await expect(preserved.locator('option[value="gallery"]')).toBeDisabled();
    await expect(preserved.locator('option[value="gallery"]')).toHaveText(`${uiActionInfo.gallery.name}（当前页面不可用）`);
  }
  await check('08 停用画廊的已有动作保留且不可选，确认框成员显示各自的弹窗结果', async () => {
    const before = await save();
    await inspectUnavailable();
    assert.equal(clickTarget(before, unavailable.owner).member.action, 'gallery');
    await inspect(); await openAction(); await query().fill('画廊');
    await expect(option('builtin:gallery')).toHaveCount(0); await dismissAction();
    for (const [target, value] of [[yes, 'confirmYes'], [no, 'confirmNo']] as const) {
      await inspect(target);
      await expect(action(target)).toHaveText(uiActionInfo[value].name);
      await openAction(target);
      const results = operationMenu().locator('[data-ui-click-add-group="弹窗结果"]');
      for (const result of ['confirmYes', 'confirmNo'] as const) {
        await expect(results.getByRole('button', { name: uiActionInfo[result].name, exact: true })).toBeEnabled();
      }
      await dismissAction(target);
    }
    assert.deepEqual(await draft(), before);
    evidence.availability = { preservedDisabledAction: 'gallery', confirmationMembers: [yes.member.id, no.member.id] };
  });
  await check('09 未绑定提示定位图文按钮对象及其点击成员，定位不修改草稿', async () => {
    await inspect(); const before = await save();
    await page.locator('.status-bar > button').first().click();
    const diagnostic = page.locator('.problems-panel .diagnostic-main').filter({ hasText: unbound.message });
    await expect(diagnostic).toHaveCount(1); await diagnostic.click();
    await expect(hierarchy(imageButton.owner)).toHaveAttribute('aria-selected', 'true');
    await expect(card(imageButton)).toHaveAttribute('data-ui-member-focused', 'true');
    await expect(action(imageButton)).toBeVisible(); await expect(slot(imageButton)).toHaveAttribute('data-action-kind', 'noop');
    await action(imageButton).scrollIntoViewIfNeeded();
    await capture('09-diagnostic-action-focus'); await button('关闭问题面板').click(); assert.deepEqual(await draft(), before);
  });
  await check('10 更多操作创建并定位同一成员事件，已连线的事件在主操作之前显示', async () => {
    await inspect(); const before = await save();
    await (await eventMenu(author)).click();
    const selectedNode = page.locator('.react-flow__node.selected:visible');
    await expect(selectedNode).toHaveCount(1);
    const nodeId = await selectedNode.getAttribute('data-id'); assert.ok(nodeId);
    await design(); await inspect();
    const after = await draft();
    const clicks = after.blueprints.flatMap(graph => graph.nodes).filter(node => node.type === 'eventClick' && node.properties.componentId === author.member.id);
    assert.equal(clicks.length, 1); assert.equal(clicks[0].id, nodeId);
    assert.deepEqual(after.ui, before.ui); assert.equal(after.schemaVersion, before.schemaVersion);
    const order = uiClickExecutionSteps(after, 'ui:main', author.member.id);
    assert.deepEqual(order.map(item => item.source), ['event', 'clickPlan']);
    assert.equal(order[0].nodeId, nodeId); assert.equal(order[1].planId, authorPlan(after).id);
    const extra = await interactionGroup(author, 'interaction-button-events');
    await expect(extra.locator(':scope > summary .ui-group-title')).toHaveText('其他触发时机');
    for (const trigger of ['press', 'release'] as const) {
      const event = uiButtonEvents[trigger];
      const row = extra.locator('.ui-inspector-event-row').filter({ has: page.getByRole('button', { name: `添加${event.name}事件`, exact: true }) });
      await expect(row.locator(':scope > span')).toHaveText(event.name);
      await expect(row).toHaveAttribute('title', event.description);
    }
    for (const [target, expectedId] of [[author, nodeId], [single, singleEntry.id]] as const) {
      await inspect(target);
      await expect(clickOperations(target).locator('[data-ui-click-external]')).toHaveCount(0);
      await (await eventMenu(target)).click();
      await expect(selectedNode).toHaveAttribute('data-id', expectedId);
      await design();
    }
    await inspect(previewTarget);
    const linked = clickOperations(previewTarget).locator('[data-ui-click-external="event"]');
    await expect(linked).toHaveCount(1);
    await expect(action(previewTarget)).toHaveAccessibleName('选择随后执行动作');
    await linked.locator('.ui-click-source-link').click();
    await expect(selectedNode).toHaveAttribute('data-id', clickEntry.id);
    await design(); await inspect(previewTarget);
    assert.deepEqual(await draft(), after, '重复定位事件应保留原节点和动作计划。');
    await save();
    evidence.eventAuthoring = { owner: author.owner.id, memberId: author.member.id, nodeId, eventCount: clicks.length, orderedSources: order.map(item => item.source) };
  });
  let preview: Page;
  const previewFrame = () => preview.locator('.ui-logic-preview-frame');
  const previewButton = () => previewFrame().locator(`[data-preview-component="${previewTarget.member.id}"][role="button"]`);
  const volume = () => previewFrame().locator(`[data-preview-component="${slider.id}"]`);
  const previewParameter = (id: string) => preview.getByLabel('预演参数 ' + id, { exact: true });
  async function previewCounts(press: number, release: number, click: number, order: number) {
    for (const [id, value] of [[counters.press, press], [counters.release, release], [counters.click, click], [counters.order, order]] as const) await expect(previewParameter(id)).toHaveValue(String(value));
  }
  async function previewPoint() { const bounds = await previewButton().boundingBox(); assert.ok(bounds && bounds.width > 2); return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2, outsideX: bounds.x + bounds.width + 20 }; }
  await check('11 预演真实鼠标按下立即执行，松开后才依次执行松开、点击和原动作', async () => {
    await inspect(previewTarget); const before = await save();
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
    await inspect(previewTarget); const before = await save(), layouts: unknown[] = [];
    for (const name of ['深色', '浅色'] as const) {
      await theme(name);
      for (const width of [260, 360]) {
        const actual = await setPanelWidth(width);
        const extra = await interactionGroup(previewTarget, 'interaction-button-events');
        const area = details(previewTarget);
        await frame();
        const metrics = await area.evaluate(element => {
          const panel = element.closest('[data-dock-panel]')!.getBoundingClientRect();
          const outside = Array.from(element.querySelectorAll<HTMLElement>('input,select,button,summary,small,p')).filter(item => {
            const box = item.getBoundingClientRect();
            return box.width > 0 && (box.left < panel.left - 1 || box.right > panel.right + 1);
          }).map(item => item.getAttribute('aria-label') || item.textContent?.trim());
          return { clientWidth: element.clientWidth, scrollWidth: element.scrollWidth, outside };
        });
        assert.ok(metrics.scrollWidth <= metrics.clientWidth + 1, `交互栏横向溢出：${JSON.stringify(metrics)}`); assert.deepEqual(metrics.outside, []);
        for (const target of [
          extra.getByRole('button', { name: '编辑按下时事件', exact: true }),
          extra.getByRole('button', { name: '编辑松开时事件', exact: true }),
          clickOperations(previewTarget).locator('[data-ui-click-external="event"] .ui-click-source-link'),
          action(previewTarget),
        ]) {
          await target.scrollIntoViewIfNeeded(); await expect(target).toBeInViewport(); await expect(target).toBeEnabled();
        }
        await capture(`13-interaction-${name === '浅色' ? 'light' : 'dark'}-${width}`, inspector());
        await openAction(previewTarget); await query().fill('不会直接覆盖');
        await option('builtin:save').hover();
        await expect(description().locator('span')).toHaveText(uiActionInfo.save.description);
        const searchMetrics = await operationMenu().evaluate(element => {
          const box = element.getBoundingClientRect(), detail = element.querySelector('.ui-click-steps-menu-description')!.getBoundingClientRect();
          return { left: box.left, right: box.right, width: element.clientWidth, scrollWidth: element.scrollWidth, viewport: innerWidth, detailBottom: detail.bottom, bottom: box.bottom };
        });
        assert.ok(searchMetrics.left >= 0 && searchMetrics.right <= searchMetrics.viewport && searchMetrics.scrollWidth <= searchMetrics.width + 1 && searchMetrics.detailBottom <= searchMetrics.bottom + 1, `搜索层溢出：${JSON.stringify(searchMetrics)}`);
        await capture(`13-action-search-${name === '浅色' ? 'light' : 'dark'}-${width}`);
        await dismissAction(previewTarget); layouts.push({ theme: name, width: actual, metrics, searchMetrics });
      }
    }
    await setPanelWidth(360); await theme('深色'); assert.deepEqual(await draft(), before); evidence.narrowLayouts = layouts;
  });
  await check('14 保存并完整退出重开后，成员、动作计划、事件和预演参数初值原样保留', async () => {
    const saved = await save(), bytes = await fs.readFile(projectFile, 'utf8'); await fs.writeFile(path.join(output, 'fixture-saved.json'), bytes);
    assert.deepEqual(validateProject(saved).filter(issue => issue.severity === 'error'), []);
    await close(); assert.ok(ownedProcesses[0].exited); await launch(); await inspect();
    expectBuiltin(saved, 'load');
    await expect(clickOperations(author)).toHaveAttribute('data-ui-click-plan', authorPlan(saved).id);
    await expect(action()).toHaveText(uiActionInfo.load.name);
    await eventMenu(author); await page.keyboard.press('Escape');
    const restored = await draft();
    assert.deepEqual(restored, saved);
    const retained = clickTarget(restored, host);
    await inspect(retained); await expect(slot(retained)).toHaveAttribute('data-action-kind', 'noop');
    await inspectUnavailable();
    await inspect(previewTarget); await expect(action(previewTarget)).toHaveText(uiActionInfo.setPlayerPreference.name);
    await expect(field('玩家设置', previewTarget)).toHaveValue('musicVolume'); await expect(field('设置值', previewTarget)).toHaveValue('0.8');
    const nodes = restored.blueprints.flatMap(graph => graph.nodes);
    const clickEvents = nodes.filter(node => node.type === 'eventClick' && node.properties.componentId === author.member.id);
    const previewEvents = nodes.filter(node => ['eventClick', 'eventButton'].includes(node.type) && node.properties.componentId === previewTarget.member.id);
    assert.equal(clickEvents.length, 1);
    assert.deepEqual(previewEvents.map(node => node.id).sort(), [pressEntry.id, releaseEntry.id, clickEntry.id].sort());
    assert.deepEqual(await read(), saved); assert.equal(await fs.readFile(projectFile, 'utf8'), bytes);
    for (const id of Object.values(counters)) assert.equal(saved.variables.find(item => item.id === id)?.initial, 0);
    await expectWorkbenchSaved(page); assert.deepEqual(errors, []);
    await field('设置值', previewTarget).scrollIntoViewIfNeeded(); await capture('14-reopened-interaction', inspector());
    evidence.saved = { schemaVersion: saved.schemaVersion, clickEvents: clickEvents.length, previewEvents: previewEvents.length, countersRemainZero: true, exactFilePreservedOnReopen: true };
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
