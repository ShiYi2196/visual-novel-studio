import { expectWorkbenchSaved, openUiPageOptions, openUiPageUsage, saveWorkbenchProject, workbenchSaveState } from './lib/ui-design-controls';
import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createProject, type Project } from '../src/core/model';
import { addStoryParameter, storyParametersId } from '../src/core/parameter-sets';
import { colorContrast } from '../src/renderer/editor-theme';
import { createCustomUiPage, newStartupPage } from '../src/core/game-flow';
import { flowNodeIds, flowNodeName, flowStepNodeId, gameFlowRoute } from '../src/core/game-flow-graph';
import { addUiSystemPresenter } from '../src/core/ui-system-presenter-authoring';
import { assignSystemPage } from '../src/core/ui-system-page-settings';
import { blueprintNodeDefaults, blueprintPin, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintNodeValuePins } from '../src/core/blueprint';
import { exampleBuilder } from '../src/core/blueprint-examples';
import { validateProject } from '../src/core/validate';
import { parseProject, saveProject } from '../src/desktop/project-store';
import { readSavedProjectSource } from './lib/saved-project-data';
import { addSampleObject } from './lib/sample-prefab';
import { isolate } from './lib/bundled-components-fixture';
import { installedExecutable, launchDesktopFixture } from './lib/desktop-fixture';
import { assertPopoverItemsReachable } from './lib/popover-acceptance';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

if (installedExecutable) throw new Error('流程图验收仅使用隔离的开发版编辑器。');
const root = path.resolve('.');
const output = path.join(root, 'artifacts/game-flow-editor', new Date().toISOString().replaceAll(':', '-'));
const projectFile = path.join(output, 'project/project.vns.json');
await fs.mkdir(path.dirname(projectFile), { recursive: true });
const initial = createProject('统一流程蓝图验收');
addSampleObject(initial, { id: 'title_info', kind: 'button', page: 'main', name: '标题说明按钮', text: '查看说明', action: 'preferences', x: .6, y: .6, width: .3, height: .1 });
const existingPage = createCustomUiPage(initial, '已有页面');
const chartId = 'startup_chart';
initial.ui.customPages.push({ id: chartId, name: '路线册', modal: true, components: [
  { id: 'chart_host', name: '剧情路线', page: 'custom', kind: 'panel', objectRoot: true, text: '', x: 0, y: 0, width: 1, height: 1 },
] });
addUiSystemPresenter(initial, chartId, 'chart_host', 'flowchart', true);
assignSystemPage(initial, 'flowchart', chartId);
const existingCoinsId = addStoryParameter(initial, '持有金币', 'number');
const rewardFlagId = addStoryParameter(initial, '已领取奖励', 'boolean');
const allowanceId = addStoryParameter(initial, '启动补贴', 'number');
const startupGraph = createBlueprintGraph('function', '启动演出');
const allowance = blueprintPin('allowance', '补贴金额', 'input', 'number', 20);
startupGraph.exposedInputs.push(allowance);
const coinsOutput = blueprintPin('starting_coins', '开局金币', 'output', 'number', 0);
startupGraph.exposedOutputs.push(coinsOutput);
const writeCoins = blueprintNodeDefaults('setOutput', 1);
writeCoins.properties = { outputId: coinsOutput.id, value: 100 };
startupGraph.nodes.push(writeCoins);
synchronizeBlueprintNodeValuePins(initial, startupGraph, writeCoins);
const connectionProblem = connectBlueprintPins(startupGraph, startupGraph.nodes[0].id, 'exec', writeCoins.id, 'exec_in');
if (connectionProblem) throw new Error(connectionProblem);
const alternateGraph = createBlueprintGraph('function', '备用启动演出');
const alternate = exampleBuilder(alternateGraph);
alternate.chain(alternateGraph.nodes[0], alternate.node('return'));
initial.blueprints.push(startupGraph, alternateGraph);
initial.scenes.push({ id: 'other_scene', chapterId: initial.chapters[0].id, name: '其他场景' });
initial.nodes.push({ kind: 'passage', id: 'other_passage', name: '其他剧情', sceneId: 'other_scene', x: 40, y: 120, next: initial.nodes.find(n => n.kind === 'end')!.id, lines: [{ id: 'other_line', text: '其他场景内容', actions: [] }] });
await saveProject(projectFile, initial);
const checks: string[] = [], errors: string[] = [];
let app: ElectronApplication | undefined, page: Page | undefined, phase = 'launch';
const read = async () => parseProject((await readSavedProjectSource(projectFile)).value).project;
const node = (id: string) => page!.locator('.react-flow__node[data-id="' + id + '"]');
async function save() {
  await saveWorkbenchProject(page!);
}
async function expectMenuNode(pageId: string, description: string) {
  const inspector = page!.getByLabel('流程节点属性', { exact: true });
  await expect(inspector.getByLabel('节点页面', { exact: true })).toHaveValue(pageId);
  const summary = inspector.getByText(description, { exact: false });
  await expect(summary).toBeVisible();
  await summary.scrollIntoViewIfNeeded();
  await expect(summary).toBeInViewport({ ratio: 1 });
  await expect(inspector.locator('.ui-page-arguments, .ui-page-opening, .game-flow-check')).toHaveCount(0);
  await expect(inspector.getByLabel(/节点完成方式|节点停留秒数|节点取消后|存读档用途/)).toHaveCount(0);
  await expect(inspector.getByRole('button', { name: '重置为菜单默认方式' })).toHaveCount(0);
}
async function focus(id: string) {
  const saved = await read();
  const label = id === flowNodeIds.story ? '游戏内容' : saved.nodes.find(node => node.id === id)?.name ?? flowNodeName(saved, id);
  await page!.getByLabel('搜索流程图', { exact: true }).fill(label);
  await page!.getByRole('region', { name: '流程图搜索结果', exact: true }).locator('[data-find-node="' + id + '"]').click();
  await expect(node(id)).toHaveClass(/selected/);
  await page!.waitForTimeout(220);
}
async function fit() {
  await page!.getByRole('button', { name: '适应全图', exact: true }).click();
  await page!.locator('.react-flow__viewport').evaluate(async viewport => {
    let previous = '', steady = 0;
    for (let frame = 0; frame < 65 && steady < 8; frame++) {
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      const transform = viewport.getAttribute('style') ?? '';
      steady = previous === transform ? steady + 1 : 0;
      previous = transform;
    }
  });
}
async function dragWire(source: string, target: string) {
  await fit();
  const outlet = node(source).locator('.react-flow__handle.source[data-handleid="next"]');
  const inlet = node(target).locator('.react-flow__handle.target[data-handleid="in"]');
  await page!.keyboard.down('Control');
  try {
    await outlet.dragTo(inlet, { steps: 20 });
  } finally {
    await page!.keyboard.up('Control');
  }
  await expect(workbenchSaveState(page!)).toHaveAttribute('data-unsaved', 'true');
}
async function selectEdge(id: string) {
  const edge = page!.locator('.react-flow__edge[data-id="' + id + '"]');
  const point = await edge.locator('.react-flow__edge-path').evaluate(element => {
    const path = element as SVGPathElement, transform = path.getScreenCTM()!;
    for (const fraction of [.3, .7, .5, .15, .85, .4, .6]) {
      const local = path.getPointAtLength(path.getTotalLength() * fraction);
      const screen = new DOMPoint(local.x, local.y).matrixTransform(transform);
      if (document.elementFromPoint(screen.x, screen.y)?.closest('.react-flow__edge') === path.closest('.react-flow__edge')) return { x: screen.x, y: screen.y };
    }
    throw new Error('没有找到可单击的连线位置');
  });
  await page!.mouse.click(point.x, point.y);
  await expect(edge).toHaveClass(/selected/);
}
const isolation = await isolate(path.join(output, 'scratch'));
try {
  app = await launchDesktopFixture({ root, profile: isolation.env.VNS_USER_DATA, projectFile });
  page = await app.firstWindow(); page.on('pageerror', e => errors.push(e.message));
  await expect(page.locator('.project-title strong')).toHaveText(initial.name);
  await page.locator('.view-tabs').getByRole('button', { name: '流程图', exact: true }).click();
  await expect(page.getByRole('region', { name: '流程图', exact: true })).toBeVisible();
  await expect(page.locator('.react-flow')).toHaveCount(1);
  await expect(page.getByLabel('流程图层级')).toHaveCount(0);
  await expect(node(flowNodeIds.launch)).toBeVisible();
  await expect(node(flowNodeIds.title)).toBeVisible();
  await expect(node(flowNodeIds.story)).toBeVisible();
  await expect(node(initial.entryId)).toHaveCount(0);
  expect((await read()).gameFlow).toBeUndefined();
  checks.push('旧工程顶层显示启动、标题、新游戏、读档与游戏内容容器，查看不改写工程。');

  phase = 'load page navigation';
  for (const method of ['double-click', 'inspector']) {
    await focus(flowNodeIds.load);
    if (method === 'double-click') { await node(flowNodeIds.load).dblclick(); await page.getByRole('button', { name: '编辑界面', exact: true }).first().click(); }
    else await page.getByRole('button', { name: '编辑读档页面', exact: true }).click();
    await expect(page.getByLabel('设计页面', { exact: true })).toHaveValue('save');
    await page.getByRole('button', { name: '画布预览', exact: true }).click();
    await expect(page.getByLabel('存读档预览页面', { exact: true })).toHaveValue('load');
    await page.getByRole('button', { name: '关闭画布预览', exact: true }).click();
    await expectWorkbenchSaved(page);
    await page.locator('[data-workspace-tab="flowchart"]').click();
  }
  checks.push('读档节点双击与属性入口均打开存读档设计页的读档预览，不制造未保存修改。');

  phase = 'create page and connect';
  await page.locator('.view-tabs').getByRole('button', { name: '界面', exact: true }).click();
  await openUiPageOptions(page); await page.getByRole('button', { name: '新建自定义页面', exact: true }).click();
  const wizard = page.getByRole('dialog', { name: '页面入口', exact: true });
  await expect(wizard).toHaveCount(0);
  await openUiPageUsage(page);
  await expect(wizard).toBeVisible();
  await wizard.getByLabel('何时打开').selectOption('beforeTitle');
  await wizard.getByLabel('页面接入完成方式', { exact: true }).selectOption('confirm');
  await wizard.getByRole('button', { name: '加入流程', exact: true }).click();
  await expect(wizard.getByRole('status')).toContainText('已加入标题前流程');
  await page.screenshot({ path: path.join(output, 'page-connection.png') });
  await wizard.getByRole('button', { name: '在流程蓝图中查看' }).click();
  await expect(page.getByRole('region', { name: '流程图', exact: true })).toBeVisible();
  await expect(workbenchSaveState(page)).toHaveAttribute('data-unsaved', 'true');
  await save();
  let saved = await read();
  const custom = saved.ui.customPages.at(-1)!, first = saved.gameFlow!.beforeTitle.steps[0], a = flowStepNodeId(first.id);
  await expect(node(a)).toHaveClass(/selected/);
  await expect(page.getByLabel('节点页面')).toHaveValue(custom.id);
  await expect(page.getByLabel('节点完成方式')).toHaveValue('confirm');
  expect(first).toMatchObject({ kind: 'page', completion: 'confirm', opening: { wait: true, lifetime: 'owner' } });
  expect(saved.blueprints.find(g => g.uiPageId === custom.id)?.nodes.some(n => n.type === 'showUiPage')).toBe(false);
  checks.push('从页面入口定位到同一张流程图的页面节点，统一保存后保留完成方式与等待设置。');

  phase = 'node parameters';
  await page.getByLabel('节点完成方式').selectOption('auto');
  await page.getByLabel('节点停留秒数').fill('0.5');
  await page.locator('.ui-page-opening-details > summary').click();
  await page.getByLabel('节点底层输入').selectOption('modeless');
  await focus(flowNodeIds.launch);
  for (const repeat of ['launch', 'title', 'profile', 'version']) {
    await page.getByLabel('启动节点执行时机').selectOption(repeat);
    await save();
    expect((await read()).gameFlow!.beforeTitle.repeat).toBe(repeat);
  }
  checks.push('启动节点的四种执行时机均可在作者界面选择并保存为对应策略。');
  await page.getByLabel('首次执行版本').fill('2026.10');
  await focus(a);
  await page.getByRole('button', { name: '插入蓝图演出', exact: true }).click();
  const add = page.getByRole('dialog', { name: '添加流程节点', exact: true });
  await add.locator(`[data-node-picker-item="blueprint:${startupGraph.id}"]`).click();
  await save(); saved = await read();
  const second = saved.gameFlow!.beforeTitle.steps.at(-1)!, b = flowStepNodeId(second.id);
  await expect(node(b)).toHaveClass(/selected/);
  expect(saved.gameFlow!.connections![a]).toBe(b);
  expect(saved.gameFlow!.beforeTitle.steps[0]).toMatchObject({ kind: 'page', duration: .5, modal: false });
  await page.screenshot({ path: path.join(output, 'node-inspector.png') });
  checks.push('选中节点后在右侧编辑完成方式、时长和模态；从选中连线插入蓝图演出并自动衔接。');

  phase = '启动演出绑定和取消接收结果';
  const flowPanel = page.getByLabel('流程节点属性', { exact: true });
  const coinsReceiver = flowPanel.getByRole('combobox', { name: '接收结果 开局金币', exact: true });
  const originalVariables = saved.variables;
  const saveResult = async () => {
    await expect(workbenchSaveState(page!)).toHaveAttribute('data-unsaved', 'true');
    await save();
    return read();
  };
  const expectCoinsReceiver = async (project: Project, variableId = '', expectedFormat = 54) => {
    await expect(coinsReceiver).toHaveValue(variableId);
    await expect(coinsReceiver.locator(`option[value="${existingCoinsId}"]`)).toContainText('持有金币');
    await expect(coinsReceiver.locator(`option[value="${rewardFlagId}"]`)).toHaveCount(0);
    const step = project.gameFlow?.beforeTitle.steps.find(item => item.id === second.id);
    expect(step).toMatchObject({ kind: 'blueprint', graphId: startupGraph.id });
    if (variableId) {
      expect(project.schemaVersion).toBe(expectedFormat);
      expect(step).toHaveProperty('outputs', { [coinsOutput.id]: variableId });
    } else {
      expect(step).not.toHaveProperty(['outputs', coinsOutput.id]);
    }
  };
  expect(saved.schemaVersion).toBeLessThan(54);
  expect(originalVariables.find(variable => variable.id === rewardFlagId)).toMatchObject({ type: 'boolean', parameterSetId: storyParametersId });
  await expect(coinsReceiver).toBeVisible();
  await expectCoinsReceiver(saved);
  await expect(coinsReceiver.locator('option[value=""]')).toContainText('不接收');
  await expect(coinsReceiver.locator('option[value="__create__"]')).toHaveCount(1);
  await coinsReceiver.selectOption(existingCoinsId);
  const bound = await saveResult();
  await expectCoinsReceiver(bound, existingCoinsId);
  expect(bound.variables).toEqual(originalVariables);
  await coinsReceiver.selectOption('');
  const cleared = await saveResult();
  await expectCoinsReceiver(cleared);
  expect(cleared.variables).toEqual(originalVariables);
  checks.push('开局金币只列出数值故事参数，首次绑定持有金币时升至工程格式 54，取消接收后清除绑定并保留原参数。');

  phase = '启动演出新建接收参数与撤销重做';
  await coinsReceiver.selectOption('__create__');
  const created = await saveResult();
  const matchingCoins = created.variables.filter(variable => variable.name === coinsOutput.name);
  expect(matchingCoins).toHaveLength(1);
  const [createdCoins] = matchingCoins;
  expect(createdCoins).toMatchObject({ type: 'number', persistent: false, parameterSetId: storyParametersId });
  expect(createdCoins.source).toBeUndefined();
  expect(created.variables.filter(variable => variable.id !== createdCoins.id)).toEqual(originalVariables);
  await expectCoinsReceiver(created, createdCoins.id);
  await page.getByRole('button', { name: /^撤销/ }).click();
  const undone = await saveResult();
  await expectCoinsReceiver(undone);
  await expect(coinsReceiver.locator(`option[value="${createdCoins.id}"]`)).toHaveCount(0);
  expect(undone.variables).toEqual(originalVariables);
  await page.getByRole('button', { name: /^重做/ }).click();
  const redone = await saveResult();
  await expectCoinsReceiver(redone, createdCoins.id);
  expect(redone.variables).toEqual(created.variables);
  expect(validateProject(redone).filter(issue => issue.severity === 'error')).toEqual([]);
  await expect(coinsReceiver.locator('option:checked')).toContainText(coinsOutput.name);
  await coinsReceiver.scrollIntoViewIfNeeded();
  await expect(coinsReceiver).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: path.join(output, 'startup-blueprint-output.png') });
  checks.push('新建同名本局数值故事参数并绑定，一次撤销同时移除参数与绑定，一次重做恢复原标识和绑定，保存读盘一致。');

  phase = '启动演出固定值切换为故事参数并撤销重做';
  const source = flowPanel.getByRole('combobox', { name: '输入来源 ' + allowance.name, exact: true });
  const amountField = flowPanel.getByLabel('节点参数 ' + allowance.name, { exact: true });
  const startupStep = (project: Project) => {
    const step = project.gameFlow?.beforeTitle.steps.find(item => item.id === second.id);
    if (step?.kind !== 'blueprint') throw new Error('启动演出步骤已丢失');
    return step;
  };
  await expect(source).toHaveValue('');
  await expect(source.locator(`option[value="${allowanceId}"]`)).toHaveText('启动补贴');
  await expect(source.locator(`option[value="${rewardFlagId}"]`)).toHaveCount(0);
  await expect(source.locator('option[value="__create__"]')).toHaveCount(0);
  await expect(amountField).toHaveValue('20');
  await amountField.fill('41');
  await amountField.press('Tab');
  await expect(source).toHaveValue('__fixed__');
  const fixed = startupStep(await saveResult());
  expect(fixed.inputs).toEqual({ [allowance.id]: 41 });
  expect(fixed.inputBindings).toBeUndefined();
  await source.selectOption(allowanceId);
  await expect(amountField).toHaveCount(0);
  const withInput = await saveResult();
  await expectCoinsReceiver(withInput, createdCoins.id, 56);
  expect(withInput.variables).toEqual(created.variables);
  expect(startupStep(withInput).inputs ?? {}).toEqual({});
  expect(startupStep(withInput).inputBindings).toEqual({ [allowance.id]: allowanceId });
  await page.getByRole('button', { name: /^撤销/ }).click();
  await expect(amountField).toHaveValue('41');
  expect(startupStep(await saveResult())).toEqual(fixed);
  await page.getByRole('button', { name: /^重做/ }).click();
  await expect(source).toHaveValue(allowanceId);
  expect(startupStep(await saveResult())).toEqual(startupStep(withInput));
  await source.scrollIntoViewIfNeeded();
  await expect(source).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: path.join(output, 'startup-blueprint-input.png'), animations: 'disabled' });
  checks.push('启动演出保留原数值框，切换输入来源后升至格式 56，单次撤销恢复固定值，重做保留接收结果。');

  phase = '启动演出更换蓝图与撤销';
  const graphPicker = flowPanel.getByLabel('节点蓝图', { exact: true });
  await graphPicker.selectOption(alternateGraph.id);
  await expect(source).toHaveCount(0);
  await expect(coinsReceiver).toHaveCount(0);
  const swapped = startupStep(await saveResult());
  expect(swapped.graphId).toBe(alternateGraph.id);
  expect(swapped.inputs ?? {}).toEqual({});
  expect(swapped.inputBindings).toBeUndefined();
  expect(swapped.outputs).toBeUndefined();
  await page.getByRole('button', { name: /^撤销/ }).click();
  await expect(source).toHaveValue(allowanceId);
  await expect(coinsReceiver).toHaveValue(createdCoins.id);
  expect(startupStep(await saveResult())).toEqual(startupStep(withInput));
  checks.push('切换开场蓝图清空旧输入和接收，一次撤销恢复原绑定。');

  phase = 'wires undo and delete';
  await focus(a); await page.getByLabel('流程后续节点').selectOption(flowNodeIds.title);
  await focus(b); await page.getByLabel('流程后续节点').selectOption(a);
  await dragWire(flowNodeIds.launch, b);
  await save(); saved = await read();
  expect(gameFlowRoute(saved, 'beforeTitle').steps.map(s => s.id)).toEqual([second.id, first.id]);
  await page.getByRole('button', { name: /^撤销/ }).click();
  await save(); expect(gameFlowRoute(await read(), 'beforeTitle').steps.map(s => s.id)).toEqual([first.id]);
  await page.getByRole('button', { name: /^重做/ }).click();
  await save(); expect(gameFlowRoute(await read(), 'beforeTitle').steps.map(s => s.id)).toEqual([second.id, first.id]);
  const canvasBeforeSelection = await page.locator('.flow-container').boundingBox();
  await selectEdge(flowNodeIds.launch + ':next');
  await expect(page.locator('.story-connections, .connection-label')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '断开选中连线', exact: true })).toHaveCount(0);
  expect(await page.locator('.flow-container').boundingBox()).toEqual(canvasBeforeSelection);
  expect(await page.locator('.react-flow__edge.selected .react-flow__edgeupdater').evaluateAll(elements => elements.every(element => getComputedStyle(element).opacity === '0'))).toBe(true);
  await page.screenshot({ path: path.join(output, 'selected-wire.png') });
  await page.keyboard.press('Delete');
  await save(); expect(gameFlowRoute(await read(), 'beforeTitle').complete).toBe(false);
  await page.getByRole('button', { name: /^撤销/ }).click();
  await save(); expect(gameFlowRoute(await read(), 'beforeTitle').complete).toBe(true);
  await selectEdge('flow:load:restore');
  await page.keyboard.press('Delete');
  await expect(page.locator('.react-flow__edge[data-id="flow:load:restore"]')).toHaveCount(1);
  await focus(b);
  const title = await node(b).locator('.graph-node-title strong').boundingBox();
  if (!title) throw new Error('Missing node title');
  const oldPosition = (await read()).gameFlow!.positions![b];
  await page.mouse.move(title.x + title.width / 2, title.y + title.height / 2);
  await page.mouse.down(); await page.mouse.move(title.x + title.width / 2 + 40, title.y + title.height / 2 + 30, { steps: 10 }); await page.mouse.up();
  await save(); expect((await read()).gameFlow!.positions![b]).not.toEqual(oldPosition);
  checks.push('真实拖线改变执行顺序；撤销/重做、断开与恢复、节点拖动持久化通过，内置读档路径不可误删。');

  phase = 'existing button connection';
  await focus(a);
  await page.getByRole('button', { name: '编辑页面与内部事件' }).click();
  await expect(page.getByLabel('设计页面', { exact: true })).toHaveValue(custom.id);
  await openUiPageUsage(page);
  await wizard.getByRole('button', { name: '添加入口', exact: true }).click();
  await wizard.getByLabel('何时打开').selectOption('button');
  await wizard.getByLabel('页面接入按钮', { exact: true }).selectOption('base:title_info');
  await expect(wizard.locator('.page-connection-bindings')).toContainText('设置');
  await wizard.getByLabel('页面接入按钮方式').selectOption('append');
  await wizard.getByRole('button', { name: '绑定按钮', exact: true }).click();
  await wizard.getByRole('button', { name: '完成', exact: true }).click();
  await save(); saved = await read();
  expect(saved.ui.components.find(c => c.id === 'title_info')?.action).toBe('preferences');
  expect(saved.ui.components.find(c => c.id === 'title_info')?.events?.beforeClick).toBeTruthy();
  await openUiPageUsage(page);
  const usages = wizard.locator('details').filter({ has: page.locator(':scope > summary', { hasText: '打开位置' }) });
  if (await usages.getAttribute('open') === null) await usages.locator(':scope > summary').click();
  await expect(wizard.getByRole('button', { name: '按钮 · 基础界面 / 标题 / 标题说明按钮 / 点击交互', exact: true })).toBeVisible();
  await wizard.getByRole('button', { name: /流程蓝图 · 标题前流程/ }).click();
  await expect(node(a)).toHaveClass(/selected/);
  checks.push('接入已有按钮保留原操作；使用位置可回到同一画布的准确节点。');

  phase = '新游戏节点的试玩入口';
  await focus(flowNodeIds.newGame);
  const previewStart = page.getByLabel('预览流程起点', { exact: true });
  await expect(previewStart).toBeVisible();
  await expect(previewStart.locator('option[value="newGame"]')).toHaveText('从新游戏试玩');
  const newGamePreview = flowPanel.getByRole('button', { name: '从新游戏预览', exact: true });
  await expect(newGamePreview).toBeVisible();
  await expect(newGamePreview).toBeEnabled();
  await newGamePreview.scrollIntoViewIfNeeded();
  await expect(newGamePreview).toBeInViewport({ ratio: 1 });
  await expectWorkbenchSaved(page);
  await page.screenshot({ path: path.join(output, 'new-game-preview-button.png') });

  phase = 'new game and cross-scene entry';
  await page.getByRole('button', { name: '插入页面', exact: true }).click();
  const menuItems = add.locator('[data-node-picker-item^="page:ui:"]');
  await expect(menuItems).toHaveCount(4);
  await expect(add.locator('[data-node-picker-item="page:' + chartId + '"]')).toHaveCount(0);
  await expect(add.locator('[data-node-picker-item="page:ui:flowchart"]')).toContainText('路线册');
  await expect(add.locator('[data-node-picker-item="page:ui:save"]')).toContainText('仅读档');
  await assertPopoverItemsReachable(add, [menuItems.first(), menuItems.last(), add.locator('[data-node-picker-item]').last()]);
  await add.locator(`[data-node-picker-item="page:${custom.id}"]`).click();
  await save(); saved = await read();
  const opening = saved.gameFlow!.beforeNewGame[0];
  expect(gameFlowRoute(saved, 'beforeNewGame').steps.map(s => s.id)).toEqual([opening.id]);
  expect(saved.gameFlow!.connections![flowStepNodeId(opening.id)]).toBe(flowNodeIds.story);
  await expect(node(flowStepNodeId(opening.id))).toHaveClass(/selected/);
  await expect(newGamePreview).toHaveCount(0);
  checks.push('流程图提供「从新游戏试玩」，选中新游戏节点时可用「从新游戏预览」，切换到后续页面后按钮消失。');
  const insertedBounds = await node(flowStepNodeId(opening.id)).boundingBox();
  expect(insertedBounds).not.toBeNull();
  for (const card of await page.locator('.react-flow__node').all()) {
    if (await card.getAttribute('data-id') === flowStepNodeId(opening.id)) continue;
    const bounds = await card.boundingBox();
    if (insertedBounds && bounds) expect(insertedBounds.x + insertedBounds.width <= bounds.x || bounds.x + bounds.width <= insertedBounds.x || insertedBounds.y + insertedBounds.height <= bounds.y || bounds.y + bounds.height <= insertedBounds.y).toBe(true);
  }
  await expect(page.locator('.react-flow__node-story')).toHaveCount(0);
  const passageId = initial.nodes.find(n => n.kind === 'passage')!.id;
  await focus(flowNodeIds.story);
  await page.locator('.story-entry-setting > summary').click();
  await page.getByLabel('新的故事入口', { exact: true }).selectOption(passageId);
  await page.getByRole('button', { name: '设为故事入口…', exact: true }).click();
  await page.getByRole('dialog', { name: '更改故事入口', exact: true }).getByRole('button', { name: '更改入口', exact: true }).click();
  await save(); expect((await read()).entryId).toBe(passageId);
  await page.getByRole('button', { name: /^撤销/ }).click();
  await save(); expect((await read()).entryId).toBe(initial.entryId);
  await focus('other_passage');
  await expect(page.getByRole('region', { name: '流程图', exact: true })).toHaveAttribute('data-flow-scope', 'scene:other_scene:');
  await focus(initial.entryId);
  await expect(node(initial.entryId)).toBeVisible();
  checks.push('新游戏页面连接游戏内容，故事入口通过明确设置与确认修改；全工程搜索跨小章节定位实际节点。');

  phase = '普通页面与开场菜单互换';
  await focus(flowStepNodeId(opening.id));
  const pageChoice = page.getByLabel('节点页面', { exact: true });
  await expect(pageChoice.locator('option[value^="ui:"]')).toHaveCount(4);
  await expect(pageChoice.locator('option[value="' + chartId + '"]')).toHaveCount(0);
  await page.getByLabel('流程节点说明').fill('开场选择');
  await page.getByLabel('节点预设', { exact: true }).selectOption('dialog');
  await page.getByLabel('节点完成方式').selectOption('auto');
  await page.getByLabel('节点停留秒数').fill('1.5');
  await page.getByLabel('节点停留秒数').press('Tab');
  await page.getByLabel('节点取消后').selectOption('title');
  const skip = page.getByRole('checkbox', { name: '允许玩家按空格跳过这一页' });
  await skip.check();
  await pageChoice.selectOption(existingPage.id);
  await expect(page.getByLabel('节点预设', { exact: true })).toHaveValue('dialog');
  await expect(page.getByLabel('节点停留秒数')).toHaveValue('1.5');
  await expect(page.getByLabel('节点取消后')).toHaveValue('title');
  await expect(skip).toBeChecked();
  await pageChoice.selectOption('ui:save');
  await expectMenuNode('ui:save', '读档成功后直接恢复存档进度');
  await save(); saved = await read();
  const loadStep = gameFlowRoute(saved, 'beforeNewGame').steps[0];
  expect(loadStep).toEqual({ id: opening.id, name: '开场选择', ...newStartupPage(saved, 'ui:save') });
  expect(loadStep).toMatchObject({ saveMode: 'load', completion: 'close', cancel: 'continue', allowSkip: false });
  await expect(page.getByLabel('流程后续节点')).toHaveValue(flowNodeIds.story);
  await fit();
  await page.screenshot({ path: path.join(output, 'startup-load-node.png') });
  await pageChoice.selectOption('ui:gallery');
  await expectMenuNode('ui:gallery', '按作品配置显示画廊');
  const missingGallery = flowPanel.getByRole('alert').filter({ hasText: '画廊没有可显示' });
  await expect(missingGallery).toHaveCount(1);
  await expect(missingGallery).toBeVisible();
  for (const theme of ['codexLight', 'codexDark']) {
    await page.evaluate(value => {
      localStorage.setItem('vns:editor-theme', value);
      window.dispatchEvent(new StorageEvent('storage', { key: 'vns:editor-theme' }));
    }, theme);
    await expect(page.locator('html')).toHaveAttribute('data-editor-theme', theme);
    const colors = await missingGallery.evaluate(element => [getComputedStyle(element).color, getComputedStyle(element.closest('.game-flow-inspector')!).backgroundColor]);
    const [ink, panel] = colors.map(rgb => '#' + rgb.match(/[0-9]+/g)!.slice(0, 3).map(value => Number(value).toString(16).padStart(2, '0')).join(''));
    const ratio = colorContrast(ink, panel);
    expect(ratio).toBeGreaterThanOrEqual(4.5);
    checks.push(theme + ' 菜单错误提示对比度 ' + ratio.toFixed(2));
    await page.screenshot({ path: path.join(output, 'startup-gallery-issue-' + theme + '.png') });
  }
  await save(); saved = await read();
  expect(gameFlowRoute(saved, 'beforeNewGame').steps[0]).toEqual({ id: opening.id, name: '开场选择', ...newStartupPage(saved, 'ui:gallery') });
  await flowPanel.getByRole('button', { name: '编辑画廊页面', exact: true }).click();
  await expect(page.getByLabel('设计页面', { exact: true })).toHaveValue('gallery');
  await openUiPageUsage(page);
  await wizard.getByRole('button', { name: '添加入口', exact: true }).click();
  await wizard.getByLabel('何时打开').selectOption('beforeTitle');
  await expect(wizard.getByRole('alert')).toContainText('试玩前请补齐内容');
  await expect(wizard.getByRole('button', { name: '加入流程', exact: true })).toBeEnabled();
  await wizard.getByRole('button', { name: '返回列表', exact: true }).click();
  await wizard.getByRole('button', { name: /流程蓝图 · 新游戏前流程/ }).click();
  await expect(missingGallery).toHaveCount(1);
  await pageChoice.selectOption('ui:preferences');
  await expectMenuNode('ui:preferences', '内建的设置面板');
  await expect(missingGallery).toHaveCount(0);
  checks.push('空画廊只提示一次，直达画廊编辑页后可返回原节点，改用设置页后不再显示旧错误。');
  await pageChoice.selectOption(custom.id);
  await expect(page.getByLabel('节点完成方式')).toHaveValue('close');
  await expect(page.getByLabel('节点取消后')).toHaveValue('continue');
  await expect(skip).not.toBeChecked();
  await save(); saved = await read();
  expect(gameFlowRoute(saved, 'beforeNewGame').steps[0]).toEqual({ id: opening.id, name: '开场选择', ...newStartupPage(saved, custom.id) });
  checks.push('普通页面间保留完成和显示设置，切换菜单时清除冲突参数，读档只保存读取用途，节点名称和完成连线保留。');

  phase = '默认流程图的两种开场入口';
  await page.getByRole('button', { name: '插入页面', exact: true }).click();
  await add.getByLabel('搜索要添加的节点').fill('路线册');
  await expect(add.locator('[data-node-picker-item]')).toHaveCount(1);
  await add.locator('[data-node-picker-item="page:ui:flowchart"]').click();
  await expectMenuNode('ui:flowchart', '直接进入选中的剧情');
  await save(); saved = await read();
  const chartStep = gameFlowRoute(saved, 'beforeNewGame').steps[1];
  expect(chartStep).toMatchObject({ kind: 'page', pageId: 'ui:flowchart' });
  await page.getByRole('button', { name: '编辑页面与内部事件', exact: true }).click();
  await expect(page.getByLabel('设计页面', { exact: true })).toHaveValue(chartId);
  await openUiPageUsage(page);
  await expect(wizard.getByRole('button', { name: /流程蓝图 · 新游戏前流程/ })).toHaveCount(1);
  await wizard.getByRole('button', { name: '添加入口', exact: true }).click();
  await wizard.getByLabel('何时打开').selectOption('beforeTitle');
  await expect(wizard.getByText(/直接进入选中的剧情/)).toBeVisible();
  await expect(wizard.locator('.ui-page-arguments, .ui-page-opening, .page-call-extra, .game-flow-check')).toHaveCount(0);
  await wizard.getByRole('button', { name: '加入流程', exact: true }).click();
  await wizard.getByRole('button', { name: '在流程蓝图中查看' }).click();
  await expectMenuNode('ui:flowchart', '直接进入选中的剧情');
  await expect(pageChoice.locator('option:checked')).toContainText('路线册');
  await expect(pageChoice.locator('option[value="' + chartId + '"]')).toHaveCount(0);
  await save(); saved = await read();
  const directChart = gameFlowRoute(saved, 'beforeTitle').steps.at(-1)!;
  expect(directChart).toEqual({ id: directChart.id, ...newStartupPage(saved, chartId) });
  await expect(node(flowStepNodeId(directChart.id))).toHaveClass(/selected/);
  await fit();
  await page.screenshot({ path: path.join(output, 'startup-custom-chart.png') });
  checks.push('路线册在选择器中只出现一次，插入时保存系统地址，编辑跳到自定义页面，直接接入也能定位到同一菜单。');

  phase = 'project settings and reload';
  await page.getByRole('button', { name: '作品设置', exact: true }).click();
  const settings = page.getByRole('dialog', { name: '作品设置', exact: true });
  await settings.getByRole('button', { name: '作品信息', exact: true }).click();
  await expect(settings.getByRole('button', { name: '编辑游戏流程', exact: true })).toHaveCount(0);
  await settings.getByRole('button', { name: '完成', exact: true }).click();
  const beforeReload = await read();
  await page.reload();
  await expect(page.locator('.project-title strong')).toHaveText(initial.name);
  await page.locator('.view-tabs').getByRole('button', { name: '流程图', exact: true }).click();
  await focus(flowNodeIds.launch);
  await expect(page.getByLabel('首次执行版本')).toHaveValue('2026.10');
  await focus(flowStepNodeId(directChart.id));
  await expectMenuNode('ui:flowchart', '直接进入选中的剧情');
  await expect(page.getByLabel('流程后续节点')).toHaveValue(flowNodeIds.title);
  await focus(flowStepNodeId(chartStep.id));
  await expectMenuNode('ui:flowchart', '直接进入选中的剧情');
  await expect(page.getByLabel('流程后续节点')).toHaveValue(flowNodeIds.story);
  await focus(b);
  const reloaded = await read();
  await expectCoinsReceiver(reloaded, createdCoins.id, 56);
  await expect(source).toHaveValue(allowanceId);
  expect(startupStep(reloaded).inputBindings).toEqual({ [allowance.id]: allowanceId });
  expect(reloaded.variables.find(variable => variable.id === createdCoins.id)).toEqual(createdCoins);
  await expect(coinsReceiver.locator('option:checked')).toContainText(coinsOutput.name);
  checks.push('重载工程后，启动演出仍按原参数标识读取启动补贴并接收开局金币，属性框显示同名参数。');
  await focus(a); await expect(page.getByLabel('节点停留秒数')).toHaveValue('0.5');
  for (const width of [1024, 1280, 1920]) {
    await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows().find(w => !w.isDestroyed())!.setContentSize(size, 768), width);
    await fit();
    await expect.poll(() => page!.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await expect(page.locator('.react-flow')).toHaveCount(1);
    await expect(page.getByLabel('流程节点属性')).toBeVisible();
    await page.screenshot({ path: path.join(output, 'unified-flow-' + width + '.png') });
  }
  expect((await read()).gameFlow).toEqual(beforeReload.gameFlow);
  expect(validateProject(await read()).filter(issue => issue.severity === 'error')).toEqual([]);
  checks.push('作品信息没有特殊流程入口；保存重开保留节点、连线、参数及布局；1024/1280/1920 无页面横向溢出。');
  phase = '接收参数的使用位置与替换';
  const openReceiver = async () => {
    await page!.locator('[data-workspace-tab="variables"]').click();
    const storySet = page!.locator('[data-parameter-set-id="parameters_story"]');
    const receiver = page!.locator('[data-parameter-id="' + createdCoins.id + '"]');
    await expect(storySet.or(receiver).first()).toBeVisible();
    if (await storySet.isVisible()) await storySet.click();
    await receiver.click();
    return page!.getByRole('complementary', { name: '参数设置', exact: true });
  };
  const detail = await openReceiver();
  await detail.locator('summary').filter({ hasText: '使用位置' }).click();
  const location = detail.getByRole('button', { name: /标题前流程.*启动演出.*开局金币/ });
  await expect(location).toBeVisible();
  await location.click();
  await expect(node(b)).toHaveClass(/selected/);
  await expect(coinsReceiver).toHaveValue(createdCoins.id);
  await openReceiver();
  await detail.getByRole('button', { name: '删除参数', exact: true }).click();
  const deletion = page.getByRole('dialog', { name: '删除参数', exact: true });
  await expect(deletion.getByRole('button', { name: '确认删除参数' })).toBeDisabled();
  await deletion.getByLabel('引用如何处理').selectOption(existingCoinsId);
  await page.screenshot({ path: path.join(output, 'startup-replace-output.png') });
  await deletion.getByRole('button', { name: '替换引用并删除' }).click();
  const transferred = await saveResult();
  expect(transferred.variables.some(variable => variable.id === createdCoins.id)).toBe(false);
  expect(transferred.gameFlow?.beforeTitle.steps.find(item => item.id === second.id)).toMatchObject({ outputs: { [coinsOutput.id]: existingCoinsId } });
  await page.getByRole('button', { name: /^撤销/ }).click();
  const restored = await saveResult();
  expect(restored.gameFlow).toEqual(beforeReload.gameFlow);
  expect(restored.variables).toEqual(beforeReload.variables);
  checks.push('从故事参数使用位置定位接收节点，替换引用并删除后保存，一次撤销同时恢复接收关系和参数。');
  expect(errors).toEqual([]);
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify({ status: 'passed', checks, errors, projectFile }, null, 2));
  console.log('PASS: ' + path.join(output, 'report.json'));
} catch (e) {
  await page?.screenshot({ path: path.join(output, 'failure.png') }).catch(() => undefined);
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify({ status: 'failed', phase, checks, errors, error: String(e), projectFile }, null, 2));
  console.error(phase, e); console.log('Report: ' + path.join(output, 'report.json')); process.exitCode = 1;
} finally {
  isolation.restore();
  if (app) {
    const pid = app.process().pid; await app.close();
    let alive = false; if (pid) { try { process.kill(pid, 0); alive = true; } catch { /* fixture exited */ } }
    await fs.writeFile(path.join(output, 'processes.json'), JSON.stringify({ pid, alive }));
    if (alive) { console.error('Fixture process remained alive'); process.exitCode = 1; }
  }
  const cleanup = await cleanVerificationDirectories(output, ['project', 'scratch']);
  expect(cleanup.errors).toEqual([]);
}
