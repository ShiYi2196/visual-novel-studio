import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Locator, type Page } from '@playwright/test';
import { ensureAssetAssignments } from '../src/core/asset-library';
import { blueprintNodeDefaults, blueprintPin, callablePins, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { projectSchema, type BlueprintGraph, type Project } from '../src/core/model';
import { latestProjectFormat } from '../src/core/project-format';
import { validateProject } from '../src/core/validate';
import { loadProject } from '../src/desktop/project-store';
import { captureAuthorUiPage, closeAuthorUiElectron, createAuthorUiRun, launchAuthorUiElectron, readyAuthorUiWindow, saveAuthorUiFixture,
  type AuthorUiFixture, type AuthorUiProcess, type AuthorUiShot, type AuthorUiTheme } from './lib/author-ui-desktop-fixture';
import { fitBlueprintCanvas } from './lib/blueprint-canvas';
import { assertPopoverItemsReachable } from './lib/popover-acceptance';
import { expectWorkbenchSaved, workbenchSaveState } from './lib/ui-design-controls';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const graphId = 'promote_function', callerId = 'promote_caller', mathId = 'promote_math', callId = 'promote_call';
const loopId = 'promote_loop', bodyId = 'promote_body', branchId = 'promote_branch';
const sharedId = 'promote_shared', fixedId = 'shared_literal', sumId = 'shared_sum';
const searchId = 'promote_search', searchLoopId = 'search_loop', matchId = 'search_match', returnId = 'search_return', scoreId = 'search_score';
const action = '设为输入参数', outputAction = '设为输出结果', existingName = '基础值', inputName = '加数';
const canvas = (page: Page) => page.locator('[aria-label="蓝图节点画布"]:visible');
const properties = (page: Page) => page.locator('aside[aria-label="蓝图属性"]:visible');
const card = (page: Page, id: string) => canvas(page).locator(`.react-flow__node[data-id="${id}"]`);
const pin = (page: Page, nodeId: string, pinId: string) => card(page, nodeId).locator(`.blueprint-pin-slot[data-pin-id="${pinId}"]`);
const dialog = (page: Page) => page.getByRole('dialog', { name: action, exact: true });
const outputDialog = (page: Page) => page.getByRole('dialog', { name: outputAction, exact: true });
const source = (page: Page) => dialog(page).locator('select[aria-label="要公开的值"]');
const defaultValue = (page: Page) => dialog(page).locator('.blueprint-promote-default strong');
const parameter = (page: Page) => dialog(page).locator('input[aria-label="输入参数名称"]');
const submit = (page: Page) => dialog(page).getByRole('button', { name: '创建并接线', exact: true });

function graphOf(project: Project, id: string) {
  const graph = project.blueprints.find(item => item.id === id);
  assert.ok(graph, `缺少隔离蓝图 ${id}`);
  return graph;
}

function checked(project: Project) {
  const parsed = projectSchema.parse(project);
  assert.deepEqual(validateProject(parsed).filter(issue => issue.severity === 'error'), []);
  return parsed;
}

function searchGraph() {
  const graph = createBlueprintGraph('function', '循环查找'); graph.id = searchId;
  Object.assign(graph.nodes[0], { x: 0, y: 200 });
  const loop = { ...blueprintNodeDefaults('forLoop'), id: searchLoopId, x: 284, y: 200 };
  const match = { ...blueprintNodeDefaults('branch'), id: matchId, x: 592, y: 0 };
  const finish = { ...blueprintNodeDefaults('return'), id: returnId, name: '找到时返回', x: 1216, y: 0 };
  const score = { ...blueprintNodeDefaults('math'), id: scoreId, x: 592, y: 400 };
  score.properties.a = 6; score.properties.b = 2;
  graph.nodes.push(loop, match, finish, score);
  assert.equal(connectBlueprintPins(graph, graph.nodes[0].id, 'exec', searchLoopId, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(graph, searchLoopId, 'loop_body', matchId, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(graph, matchId, 'true', returnId, 'exec_in'), undefined);
  return graph;
}

function prepare({ project }: AuthorUiFixture) {
  project.schemaVersion = latestProjectFormat;
  const graph = createBlueprintGraph('function', '计算总值'); graph.id = graphId;
  graph.exposedInputs.push(blueprintPin('base', existingName, 'input', 'number', 2));
  Object.assign(graph.nodes[0], { x: 0, y: 80 });
  const loop = { ...blueprintNodeDefaults('forLoop'), id: loopId, x: 284, y: 80 };
  const body = { ...blueprintNodeDefaults('delay'), id: bodyId, name: '循环体等待', x: 624, y: 0 };
  const branch = { ...blueprintNodeDefaults('branch'), id: branchId, x: 624, y: 172 };
  const math = { ...blueprintNodeDefaults('math'), id: mathId, x: 490, y: 360 };
  math.properties.a = 3; math.properties.b = 7;
  graph.nodes.push(loop, body, branch, math);
  assert.equal(connectBlueprintPins(graph, graph.nodes[0].id, 'exec', loopId, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(graph, loopId, 'loop_body', bodyId, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(graph, loopId, 'completed', branchId, 'exec_in'), undefined);
  const caller = createBlueprintGraph('function', '调用计算总值'); caller.id = callerId;
  const call = { ...blueprintNodeDefaults('callFunction', 1), id: callId, properties: { graphId, arg_base: 11 } };
  caller.nodes.push(call);
  assert.equal(connectBlueprintPins(caller, caller.nodes[0].id, 'exec', call.id, 'exec_in'), undefined);
  const shared = createBlueprintGraph('macro', '复用同一个数'); shared.id = sharedId;
  const fixed = { ...blueprintNodeDefaults('literal'), id: fixedId, x: 80, y: 250 };
  fixed.properties.value = 4; fixed.pins[0].dataType = 'number';
  const sum = { ...blueprintNodeDefaults('math'), id: sumId, x: 460, y: 250 };
  shared.nodes.push(fixed, sum);
  for (const target of ['a', 'b']) assert.equal(connectBlueprintPins(shared, fixed.id, 'value', sum.id, target), undefined);
  project.blueprints.push(graph, caller, shared, searchGraph());
  synchronizeBlueprintSignatures(project); ensureAssetAssignments(project);
  return checked(project);
}

async function readSavedProject(fixture: AuthorUiFixture) {
  const session = await loadProject(fixture.projectFile, fixture.project.id, null);
  assert.equal(session.recovered, false, '验收不能使用恢复稿或备份。');
  assert.equal(session.project.id, fixture.project.id);
  return checked(session.project);
}

async function openGraph(page: Page, id: string) {
  await page.getByLabel('蓝图资源', { exact: true }).selectOption('graph:' + id);
  await expect(canvas(page)).toHaveAttribute('data-graph-id', id);
  await fitBlueprintCanvas(page);
}

async function openCaller(page: Page, inputCount: number) {
  await openGraph(page, callerId);
  await expect(card(page, callId).locator('.blueprint-pin-slot[data-pin-id^="arg_"]')).toHaveCount(inputCount);
  await expect(pin(page, callId, 'arg_base').locator('input')).toHaveValue('11');
}

const renderedIds = (locator: Locator) => locator.evaluateAll(elements => elements.map(element => element.getAttribute('data-id')).sort());

async function expectCanvas(page: Page, graph: BlueprintGraph, addedNode?: string, addedLinks: string[] = []) {
  const flow = canvas(page), nodes = graph.nodes.map(node => node.id), links = graph.links.map(link => link.id);
  if (addedNode) nodes.push(addedNode);
  await expect(flow).toHaveAttribute('data-graph-id', graph.id);
  await expect.poll(() => renderedIds(flow.locator('.react-flow__node'))).toEqual(nodes.sort());
  await expect.poll(() => renderedIds(flow.locator('.react-flow__edge'))).toEqual([...links, ...addedLinks].sort());
}

async function wireId(page: Page, label: string, exceptId?: string) {
  const edge = canvas(page).locator(`.react-flow__edge[aria-label="连线：${label}"]${exceptId ? `:not([data-id="${exceptId}"])` : ''}`);
  await expect(edge).toHaveCount(1);
  await expect.poll(() => edge.locator('.react-flow__edge-path').evaluate(element => (element as SVGPathElement).getTotalLength())).toBeGreaterThan(0);
  const id = await edge.getAttribute('data-id'); assert.ok(id);
  return id;
}

async function expectOriginal(page: Page, original: BlueprintGraph) {
  await expectCanvas(page, original);
  await expect(pin(page, mathId, 'a').locator('input')).toHaveValue('3');
  await expect(pin(page, mathId, 'b').locator('input')).toHaveValue('7');
  await expectWorkbenchSaved(page);
}

async function openFromInspector(page: Page) {
  await card(page, mathId).locator('.graph-node-title strong').click();
  await expect(canvas(page).locator('.react-flow__node.selected')).toHaveAttribute('data-id', mathId);
  await properties(page).getByRole('button', { name: action, exact: true }).click();
  await expect(dialog(page)).toBeVisible();
  await expect(source(page)).toBeVisible();
  await expect.poll(() => source(page).locator('option').evaluateAll(options => options.map(option => option.getAttribute('value')).sort())).toEqual(['a', 'b']);
  await source(page).selectOption('a'); await expect(source(page)).toHaveValue('a');
  await expect(defaultValue(page)).toHaveText('3');
  await source(page).selectOption('b');
}

async function openFromWire(page: Page, shot: AuthorUiShot, direction: 'input' | 'output' = 'input') {
  await fitBlueprintCanvas(page);
  const isInput = direction === 'input';
  const flow = canvas(page), handle = card(page, mathId).locator(isInput ? '.react-flow__handle.target[data-handleid="b"]' : '.react-flow__handle.source[data-handleid="result"]');
  await handle.hover();
  const box = await handle.boundingBox(); assert.ok(box);
  const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const end = await flow.locator('.react-flow__pane').evaluate((pane, origin) => {
    const bounds = pane.getBoundingClientRect();
    const nodes = [...pane.querySelectorAll('.react-flow__node')].map(node => node.getBoundingClientRect());
    for (const top of [origin.y, bounds.top + bounds.height * .5, bounds.top + bounds.height * .75]) {
      for (let left = bounds.left + 70; left < bounds.right - 70; left += 32) {
        if (Math.hypot(origin.x - left, origin.y - top) < 120 || document.elementFromPoint(left, top) !== pane) continue;
        if (!nodes.some(node => left > node.left - 40 && left < node.right + 40 && top > node.top - 40 && top < node.bottom + 40)) return { x: left, y: top };
      }
    }
    throw new Error('未找到可松开连线的画布空白处。');
  }, start);
  await page.mouse.move(start.x, start.y); await page.mouse.down();
  try { await page.mouse.move(end.x, end.y, { steps: 24 }); } finally { await page.mouse.up(); }
  const menu = flow.locator('.node-picker[role="dialog"]'), items = menu.locator('button[data-node-picker-item]');
  const promote = menu.locator(`button[data-node-picker-item="promote_${direction}"]`);
  await expect(menu.getByRole('textbox', { name: '搜索要添加的节点', exact: true })).toBeFocused();
  await expect(promote.getByText(isInput ? action : outputAction, { exact: true })).toBeVisible();
  await expect(promote).toBeEnabled();
  await assertPopoverItemsReachable(menu, [items.first(), items.last(), promote]);
  await shot(isInput ? '01-从第二个数拖线' : '05-从计算结果拖线');
  await promote.click(); await expect(menu).toHaveCount(0);
  await expect(isInput ? dialog(page) : outputDialog(page)).toBeVisible();
}

async function expectSecondValue(page: Page) {
  await expect(source(page)).toHaveValue('b');
  await expect(defaultValue(page)).toHaveText('7');
  await expect(defaultValue(page)).toBeVisible(); await expect(defaultValue(page)).toBeInViewport();
  await expect(parameter(page)).toBeVisible();
}

async function createAndConnect(page: Page, original: BlueprintGraph, name: string, shot?: AuthorUiShot) {
  await parameter(page).fill(name); await expect(submit(page)).toBeEnabled();
  if (shot) await shot('02-设为输入参数');
  await submit(page).click(); await expect(dialog(page)).toHaveCount(0);
  const selected = canvas(page).locator('.react-flow__node.selected');
  await expect(selected).toHaveCount(1);
  await expect(selected.locator('.node-kind-getInput .graph-node-title strong')).toHaveText(name);
  const readerId = await selected.getAttribute('data-id'); assert.ok(readerId);
  const linkId = await wireId(page, `输入 · ${name} → 数学运算 · 第二个数`);
  await expectCanvas(page, original, readerId, [linkId]);
  await expect(pin(page, mathId, 'a').locator('input')).toHaveValue('3');
  await expect(pin(page, mathId, 'b').locator('input')).toHaveCount(0);
  await expect(pin(page, mathId, 'b').locator('.blueprint-pin-source')).toContainText(name);
  await expect(workbenchSaveState(page)).toHaveAttribute('data-unsaved', 'true');
  return { readerId, linkId };
}

async function undoPromotion(page: Page, original: BlueprintGraph) {
  await canvas(page).focus(); await page.keyboard.press('Control+z');
  await expectOriginal(page, original);
  await expect(page.locator('.blueprint-status:visible')).not.toContainText('已创建输入');
  await properties(page).getByRole('button', { name: '输入与输出', exact: true }).click();
  await expect(properties(page).locator('[data-interface-pin-id]')).toHaveCount(1);
  await expect(properties(page).locator('[data-interface-pin-id="base"]')).toContainText(existingName);
}

async function inspectInput(page: Page) {
  const panel = properties(page);
  await panel.getByRole('button', { name: '输入与输出', exact: true }).click();
  const rows = panel.locator('[data-interface-pin-id]');
  await expect(rows).toHaveCount(2);
  const edit = page.getByRole('button', { name: '编辑输入参数 ' + inputName, exact: true });
  const row = rows.filter({ has: edit });
  await row.locator(edit).click();
  const inputId = await row.getAttribute('data-interface-pin-id'); assert.ok(inputId && inputId !== 'base');
  const value = panel.getByLabel(inputName + '的默认值', { exact: true });
  await expect(panel.getByLabel(inputName + '使用默认值', { exact: true })).toBeChecked();
  await value.scrollIntoViewIfNeeded(); await expect(value).toBeInViewport(); await expect(value).toHaveValue('7');
  return inputId;
}

async function openOutputFromInspector(page: Page, nodeId: string) {
  await card(page, nodeId).locator('.graph-node-title strong').click();
  await properties(page).getByRole('button', { name: outputAction, exact: true }).click();
  await expect(outputDialog(page)).toBeVisible();
}

async function createOutput(page: Page, name: string, shot?: AuthorUiShot) {
  const modal = outputDialog(page), create = modal.getByRole('button', { name: '创建并接线', exact: true });
  await modal.getByLabel('输出结果名称', { exact: true }).fill(name);
  await expect(create).toBeEnabled();
  if (shot) await shot('06-设为输出结果');
  await create.click(); await expect(modal).toHaveCount(0);
  const writer = canvas(page).locator('.react-flow__node.selected:has(.node-kind-setOutput)');
  await expect(writer).toBeVisible(); await expect(canvas(page).locator('.node-kind-setOutput')).toHaveCount(1);
  await expect(workbenchSaveState(page)).toHaveAttribute('data-unsaved', 'true');
  const writerId = await writer.getAttribute('data-id'); assert.ok(writerId);
  return writerId;
}

async function checkSharedLiteral(page: Page, original: BlueprintGraph, shot: AuthorUiShot) {
  await openGraph(page, sharedId);
  const fixed = card(page, fixedId), flow = canvas(page);
  await expectCanvas(page, original);
  await fixed.locator('.node-kind-literal .graph-node-title strong').click();
  await properties(page).getByRole('button', { name: action, exact: true }).click();
  await expect(defaultValue(page)).toHaveText('4');
  await expect(dialog(page)).toContainText('2 条连线');
  await parameter(page).fill('共享数值');
  await dialog(page).getByRole('button', { name: '创建并替换', exact: true }).click();
  await expect(fixed.locator('.node-kind-getInput .graph-node-title strong')).toHaveText('共享数值');
  for (const target of ['a', 'b']) await expect(pin(page, sumId, target).locator('.blueprint-pin-source')).toContainText('共享数值');
  await expectCanvas(page, original);
  await fitBlueprintCanvas(page); await shot('04-原地保留两条出线');
  await flow.focus(); await page.keyboard.press('Control+z');
  await expect(fixed.locator('.node-kind-literal')).toBeVisible();
  await expectWorkbenchSaved(page); await expectCanvas(page, original);

  await fitBlueprintCanvas(page); await openOutputFromInspector(page, sumId);
  const writerId = await createOutput(page, '共享总值');
  await expectCanvas(page, original, writerId, [
    await wireId(page, '事件开始 · 开始 → 输出 · 共享总值 · 执行'),
    await wireId(page, '数学运算 · 结果 → 输出 · 共享总值 · 输出值'),
  ]);
  await flow.focus(); await page.keyboard.press('Control+z');
  await expectCanvas(page, original); await expectWorkbenchSaved(page);
}

async function checkOutput(page: Page, fixture: AuthorUiFixture, saved: Project, shot: AuthorUiShot) {
  const flow = canvas(page), name = '计算总分', before = graphOf(saved, graphId);
  const modal = outputDialog(page), position = modal.locator('.blueprint-promote-default strong');
  const field = modal.getByLabel('输出结果名称', { exact: true });
  const create = modal.getByRole('button', { name: '创建并接线', exact: true });
  const expectOriginalWires = async () => {
    const ids = [
      await wireId(page, '事件开始 · 开始 → 计数循环 · 执行'),
      await wireId(page, '计数循环 · 每次执行 → 循环体等待 · 执行'),
      await wireId(page, '计数循环 · 全部完成 → 条件分支 · 执行'),
      await wireId(page, `输入 · ${inputName} → 数学运算 · 第二个数`),
    ];
    assert.deepEqual(ids, before.links.map(link => link.id), '原执行线和输入数据线的端点及标识须保持不变。');
    await expect(flow.locator('.react-flow__edge[aria-label^="连线：循环体等待 · "]')).toHaveCount(0);
  };
  await openGraph(page, graphId); await expectCanvas(page, before); await expectOriginalWires();
  await shot('04b-循环完成后分支的两个出口');
  await openOutputFromInspector(page, mathId); await expect(modal).toContainText('1 处调用或绑定');
  await field.fill('  '); await expect(create).toBeDisabled();
  await field.press('Escape'); await expect(modal).toHaveCount(0);
  await expectWorkbenchSaved(page); await expectCanvas(page, before);
  await openFromWire(page, shot, 'output');
  await expect(modal.getByLabel('要公开的值', { exact: true })).toHaveValue('result');
  await expect(modal).toContainText('写入位置'); await expect(position).toContainText('2 个出口');
  await expect(position).toBeVisible(); await expect(position).toBeInViewport();
  const loopHint = modal.getByText('循环完成');
  await expect(loopHint).toBeVisible(); await expect(loopHint).toBeInViewport();
  const writerId = await createOutput(page, name, shot);
  const expectMerged = async () => {
    await expect(flow.locator('.node-kind-setOutput')).toHaveCount(1);
    await expect(card(page, writerId).locator('.node-kind-setOutput')).toBeVisible();
    await expect(pin(page, writerId, 'value').locator('.blueprint-pin-source')).toContainText('数学运算 · 结果');
    const links = [
      { id: await wireId(page, `条件分支 · 满足 → 输出 · ${name} · 执行`), fromNodeId: branchId, fromPinId: 'true', toNodeId: writerId, toPinId: 'exec_in' },
      { id: await wireId(page, `条件分支 · 不满足 → 输出 · ${name} · 执行`), fromNodeId: branchId, fromPinId: 'false', toNodeId: writerId, toPinId: 'exec_in' },
      { id: await wireId(page, `数学运算 · 结果 → 输出 · ${name} · 输出值`), fromNodeId: mathId, fromPinId: 'result', toNodeId: writerId, toPinId: 'value' },
    ];
    await expectCanvas(page, before, writerId, links.map(link => link.id));
    await expectOriginalWires();
    return links;
  };
  const addedLinks = await expectMerged();
  await fitBlueprintCanvas(page); await shot('07-写入结果与参数');
  await flow.focus(); await page.keyboard.press('Control+z');
  await expect(flow.locator('.node-kind-setOutput')).toHaveCount(0);
  await expectCanvas(page, before); await expectOriginalWires();
  await expect(page.locator('.blueprint-status:visible')).not.toContainText('已创建输出');
  await expectWorkbenchSaved(page); await fitBlueprintCanvas(page); await shot('07b-撤销后恢复两个出口');
  await openCaller(page, 2);
  await expect(card(page, callId).locator('[data-pin-id^="out_"]')).toHaveCount(0);
  await flow.focus(); await page.keyboard.press('Control+y');
  const result = card(page, callId).locator('.blueprint-pin-slot[data-pin-id^="out_"]');
  await expect(result).toHaveCount(1); await expect(result).toContainText(name);
  const resultId = await result.getAttribute('data-pin-id'); assert.ok(resultId);
  await fitBlueprintCanvas(page); await shot('08-调用节点接出结果');
  await openGraph(page, graphId);
  assert.deepEqual(await expectMerged(), addedLinks, '重做须恢复原来的写入节点和三条连线。');
  await expect(workbenchSaveState(page)).toHaveAttribute('data-unsaved', 'true');
  await shot('09-重做后两路汇合写入');
  await openOutputFromInspector(page, mathId); await field.fill(name); await expect(create).toBeDisabled(); await expect(modal.getByRole('alert')).toContainText('同名');
  await field.press('Escape'); await expect(modal).toHaveCount(0);
  await flow.focus(); await page.keyboard.press('Control+s'); await expectWorkbenchSaved(page, 30_000);
  const restored = await readSavedProject(fixture), graph = graphOf(restored, graphId);
  const outputPin = blueprintPin(resultId.slice(4), name, 'output', 'number', 0);
  assert.deepEqual(graph.exposedOutputs, [outputPin]); assert.deepEqual(graph.exposedInputs, before.exposedInputs);
  const write = graph.nodes.find(node => node.id === writerId); assert.ok(write && write.type === 'setOutput');
  assert.equal(write.properties.outputId, outputPin.id); assert.deepEqual(graph.nodes, [...before.nodes, write]);
  assert.equal(write.pins.find(item => item.id === 'value' && item.direction === 'input')?.dataType, 'number');
  assert.deepEqual(graph.links.filter(link => link.fromNodeId === bodyId), [], '循环体结束时不能写入输出。');
  assert.deepEqual(graph.links.slice(0, before.links.length), before.links, '循环、分支和原值的数据线须完整保留。');
  assert.equal(graph.links.length, before.links.length + addedLinks.length);
  assert.deepEqual(new Set(graph.links.slice(before.links.length)), new Set(addedLinks), '两个分支出口和原计算结果须接入同一写入节点。');
  assert.deepEqual(graphOf(restored, sharedId), graphOf(saved, sharedId));
  const caller = graphOf(saved, callerId);
  assert.deepEqual(graphOf(restored, callerId), { ...caller, nodes: caller.nodes.map(node => node.id === callId ? { ...node, pins: callablePins(graph) } : node) });
  await fitBlueprintCanvas(page);
  await card(page, writerId).locator('.graph-node-title strong').click();
  await flow.focus(); await page.keyboard.press('Delete');
  await expectCanvas(page, before);
  const panel = properties(page);
  await panel.getByRole('button', { name: '输入与输出', exact: true }).click();
  const detail = panel.locator(`[data-interface-details-id="${outputPin.id}"]`);
  const gaps = detail.getByRole('combobox', { name: '选择缺口', exact: true });
  await expect(gaps.locator('option')).toHaveText(['1. 条件分支 · 满足', '2. 条件分支 · 不满足']);
  await expect(detail.getByRole('button', { name: '补齐写入' })).toHaveCount(0);
  const highlight = flow.locator('.blueprint-pin-slot[data-output-gap]');
  await detail.getByRole('button', { name: '定位缺口', exact: true }).click();
  await expect(highlight).toHaveAttribute('data-pin-id', 'true');
  await expect(gaps).toBeInViewport(); await expect(highlight).toBeInViewport();
  await gaps.focus(); await gaps.press('ArrowDown');
  await expect(gaps).toHaveValue('1'); await expect(highlight).toHaveAttribute('data-pin-id', 'false');
  await expect(detail).toContainText('「条件分支 · 不满足」');
  await expect(pin(page, branchId, 'false')).toHaveCSS('outline-style', 'solid');
  await card(page, branchId).locator('.graph-node-title strong').hover({ trial: true });
  await shot('09b-键盘切换到不满足出口');
  await flow.focus(); await page.keyboard.press('Control+z');
  await expectCanvas(page, graph); await expectWorkbenchSaved(page);
  await expect(highlight).toHaveCount(0); await expect(gaps).toHaveCount(0);
  await expect(detail).toContainText('每条路线都有写入');
}

function checkSearchWiring(before: BlueprintGraph, graph: BlueprintGraph, outputId: string, name: string) {
  assert.deepEqual(graph.exposedInputs, before.exposedInputs);
  assert.deepEqual(graph.exposedOutputs, [blueprintPin(outputId, name, 'output', 'number', 0)]);
  assert.deepEqual(graph.nodes.filter(node => node.type !== 'setOutput'), before.nodes);
  const writers = graph.nodes.filter(node => node.type === 'setOutput');
  assert.equal(writers.length, 2);
  for (const writer of writers) {
    assert.equal(writer.properties.outputId, outputId);
    assert.equal(writer.pins.find(item => item.id === 'value' && item.direction === 'input')?.dataType, 'number');
  }
  const original = before.links.find(link => link.toNodeId === returnId); assert.ok(original);
  const incoming = graph.links.find(link => link.id === original.id);
  const completed = graph.links.find(link => link.fromNodeId === searchLoopId && link.fromPinId === 'completed');
  assert.ok(incoming && completed, '返回前的原入线标识和循环完成出口都应可定位。');
  const earlyId = incoming.toNodeId, completedId = completed.toNodeId;
  assert.notEqual(earlyId, completedId);
  assert.deepEqual(writers.map(writer => writer.id).sort(), [earlyId, completedId].sort());
  const expected = [
    ...before.links.map(link => link.id === original.id ? { ...link, toNodeId: earlyId } : link),
    { fromNodeId: earlyId, fromPinId: 'exec_out', toNodeId: returnId, toPinId: 'exec_in' },
    { fromNodeId: searchLoopId, fromPinId: 'completed', toNodeId: completedId, toPinId: 'exec_in' },
    ...writers.map(writer => ({ fromNodeId: scoreId, fromPinId: 'result', toNodeId: writer.id, toPinId: 'value' })),
  ];
  assert.equal(graph.links.length, expected.length, '不满足时应继续循环，不能多接执行线。');
  for (const link of expected) expect(graph.links).toContainEqual(expect.objectContaining(link));
  return { firstId: writers[0].id, secondId: writers[1].id, completedId };
}

async function checkSearchNavigation(page: Page, graph: BlueprintGraph, writers: ReturnType<typeof checkSearchWiring>, shot: AuthorUiShot) {
  const { firstId, secondId, completedId } = writers;
  const flow = canvas(page), panel = properties(page), selected = flow.locator('.react-flow__node.selected');
  const outputId = graph.exposedOutputs[0].id, outputs = panel.locator('[data-interface-direction="output"]');
  const detail = outputs.locator(`[data-interface-details-id="${outputId}"]`);
  const next = panel.getByRole('button', { name: '下一处写入', exact: true });
  const showCoverage = async (status: string, button: string) => {
    await panel.getByRole('button', { name: '输入与输出', exact: true }).click();
    await outputs.locator(`[data-interface-pin-id="${outputId}"] .blueprint-member-select`).click();
    const message = detail.getByText(status), locate = detail.getByRole('button', { name: button, exact: true });
    await expect(message).toBeVisible(); await expect(locate).toBeEnabled();
    await locate.scrollIntoViewIfNeeded(); await expect(locate).toBeInViewport(); await expect(message).toBeInViewport();
    return locate;
  };
  const expectWriter = async (id: string) => {
    await expect(selected).toHaveAttribute('data-id', id);
    await expect(selected.locator('.node-kind-setOutput')).toBeInViewport();
    await selected.locator('.graph-node-title strong').hover({ trial: true });
    await expect(next).toBeEnabled(); await next.scrollIntoViewIfNeeded(); await expect(next).toBeInViewport();
  };
  await fitBlueprintCanvas(page);
  await card(page, secondId).locator('.graph-node-title strong').click(); await expectWriter(secondId);
  const locate = await showCoverage('每条路线都有写入', '定位写入');
  await shot('13-每条路线都有写入');
  await locate.click(); await expectWriter(firstId); await shot('14-定位首个写入节点');
  await next.click(); await expectWriter(secondId); await shot('15-切换到下一处写入');
  await next.click(); await expectWriter(firstId); await expectWorkbenchSaved(page);

  await fitBlueprintCanvas(page);
  await card(page, completedId).locator('.graph-node-title strong').click(); await expectWriter(completedId);
  await flow.focus(); await page.keyboard.press('Delete');
  const missing = { ...graph, nodes: graph.nodes.filter(node => node.id !== completedId),
    links: graph.links.filter(link => link.fromNodeId !== completedId && link.toNodeId !== completedId) };
  await expectCanvas(page, missing);
  await expect(workbenchSaveState(page)).toHaveAttribute('data-unsaved', 'true');
  await fitBlueprintCanvas(page);
  const gap = await showCoverage('可能沿用默认值', '定位缺口');
  await shot('16-循环完成缺少写入');
  await gap.click(); await expect(selected).toHaveAttribute('data-id', searchLoopId);
  await expect(selected).toBeInViewport(); await selected.locator('.graph-node-title strong').hover({ trial: true });
  await expect(pin(page, searchLoopId, 'completed')).toHaveAttribute('data-output-gap', 'true');
  await expect(detail.getByRole('button', { name: '补齐写入' })).toBeInViewport();
  await shot('17-定位缺口到计数循环');
  const repair = await showCoverage('可能沿用默认值', '补齐写入');
  await expect(detail).toContainText('数学运算 · 结果'); await repair.click();
  await expect(selected.locator('.node-kind-setOutput')).toBeVisible();
  const replacement = await selected.getAttribute('data-id'); assert.ok(replacement && !graph.nodes.some(node => node.id === replacement));
  const originalValue = missing.links.find(link => link.fromNodeId === scoreId && link.toPinId === 'value'); assert.ok(originalValue);
  const addedLinks = [await wireId(page, '计数循环 · 全部完成 → 输出 · 查找得分 · 执行'), await wireId(page, '数学运算 · 结果 → 输出 · 查找得分 · 输出值', originalValue.id)];
  await expectCanvas(page, missing, replacement, addedLinks);
  await expect(flow.locator('[data-output-gap]')).toHaveCount(0);
  await fitBlueprintCanvas(page); await showCoverage('每条路线都有写入', '定位写入');
  await expect(detail.getByRole('button', { name: '补齐写入' })).toHaveCount(0);
  await shot('17b-补齐写入后保留原路线');
  await flow.focus(); await page.keyboard.press('Control+z'); await expectCanvas(page, missing);
  await expect(page.locator('.blueprint-status:visible')).not.toContainText('补齐 1 处写入');
  await showCoverage('可能沿用默认值', '补齐写入');
  await flow.focus(); await page.keyboard.press('Control+y'); await expectCanvas(page, missing, replacement, addedLinks);
  await flow.focus(); await page.keyboard.press('Control+z'); await expectCanvas(page, missing);
  await flow.focus(); await page.keyboard.press('Control+z');
  await expectCanvas(page, graph); await expectWorkbenchSaved(page);
  await fitBlueprintCanvas(page); await showCoverage('每条路线都有写入', '定位写入');
  await expect(detail).not.toContainText('可能沿用默认值'); await expectWorkbenchSaved(page);
  await shot('18-撤销删除后恢复两处写入');
}

async function checkEarlyReturn(page: Page, fixture: AuthorUiFixture, before: BlueprintGraph, shot: AuthorUiShot) {
  const flow = canvas(page), panel = properties(page), modal = outputDialog(page), name = '查找得分';
  const writers = flow.locator('.react-flow__node:has(.node-kind-setOutput)'), edges = flow.locator('.react-flow__edge');
  const interfaceTab = panel.getByRole('button', { name: '输入与输出', exact: true });
  const outputs = panel.locator('[data-interface-direction="output"]'), row = outputs.locator('[data-interface-pin-id]');
  await openGraph(page, searchId); await expectCanvas(page, before); await expectWorkbenchSaved(page);
  const original = before.links.find(link => link.toNodeId === returnId); assert.ok(original);
  const incoming = flow.locator(`.react-flow__edge[data-id="${original.id}"]`);
  const originalLabel = await incoming.getAttribute('aria-label'); assert.ok(originalLabel);
  await openOutputFromInspector(page, scoreId);
  await expect(modal.getByRole('combobox')).toHaveValue('result');
  for (const hint of [/提前返回/, /2\s*处写入/]) {
    const message = modal.getByText(hint).first();
    await expect(message).toBeVisible(); await expect(message).toBeInViewport();
  }
  await modal.getByRole('textbox').fill(name);
  const create = modal.locator('button[type="submit"]'); await expect(create).toBeEnabled();
  await shot('10-提前返回与两处写入');
  await create.click(); await expect(modal).toHaveCount(0);
  await expect(writers).toHaveCount(2); await expect(edges).toHaveCount(before.links.length + 4);
  const insertedLabel = await incoming.getAttribute('aria-label'); assert.ok(insertedLabel && insertedLabel !== originalLabel);
  const writerIds = await renderedIds(writers), linkIds = await renderedIds(edges);
  await expect(workbenchSaveState(page)).toHaveAttribute('data-unsaved', 'true');
  await fitBlueprintCanvas(page); await shot('11-返回前与循环完成各写一次');
  await interfaceTab.click(); await expect(row).toHaveCount(1);
  const outputId = await row.getAttribute('data-interface-pin-id'); assert.ok(outputId);

  await flow.focus(); await page.keyboard.press('Control+z');
  await expectCanvas(page, before); await expect(writers).toHaveCount(0); await expectWorkbenchSaved(page);
  await expect(incoming).toHaveAttribute('aria-label', originalLabel);
  await interfaceTab.click(); await expect(outputs).toBeVisible(); await expect(row).toHaveCount(0);
  await fitBlueprintCanvas(page); await shot('12-撤销后恢复循环内返回');
  await flow.focus(); await page.keyboard.press('Control+y');
  await expect.poll(() => renderedIds(writers)).toEqual(writerIds);
  await expect.poll(() => renderedIds(edges)).toEqual(linkIds);
  await expect(incoming).toHaveAttribute('aria-label', insertedLabel);
  await expect(workbenchSaveState(page)).toHaveAttribute('data-unsaved', 'true');
  await flow.focus(); await page.keyboard.press('Control+s'); await expectWorkbenchSaved(page, 30_000);
  const graph = graphOf(await readSavedProject(fixture), searchId);
  const savedWriters = checkSearchWiring(before, graph, outputId, name);
  await expectCanvas(page, graph);
  await checkSearchNavigation(page, graph, savedWriters, shot);
}

async function exercise(page: Page, fixture: AuthorUiFixture, shot: AuthorUiShot) {
  const original = await readSavedProject(fixture), originalGraph = graphOf(original, graphId);
  await page.locator('[data-workspace-tab="blueprint"]').click();
  await openGraph(page, graphId); await expectOriginal(page, originalGraph);
  await openFromInspector(page); await expectSecondValue(page);
  await parameter(page).fill(existingName); await expect(submit(page)).toBeDisabled();
  await expect(dialog(page).getByRole('alert')).toBeVisible();
  await parameter(page).fill('取消的加数'); await expect(submit(page)).toBeEnabled();
  await parameter(page).press('Escape'); await expect(dialog(page)).toHaveCount(0);
  await expectOriginal(page, originalGraph);
  assert.deepEqual(await readSavedProject(fixture), original, '取消不应修改隔离工程。');

  await openFromWire(page, shot); await expectSecondValue(page);
  await createAndConnect(page, originalGraph, '拖线加数'); await undoPromotion(page, originalGraph);
  await openCaller(page, 1); await expectWorkbenchSaved(page);
  await openGraph(page, graphId); await expectOriginal(page, originalGraph);
  await openFromInspector(page); await expectSecondValue(page);
  const { readerId, linkId } = await createAndConnect(page, originalGraph, inputName, shot);
  await fitBlueprintCanvas(page);
  const inputId = await inspectInput(page);
  const flow = canvas(page), reader = card(page, readerId), wire = flow.locator(`.react-flow__edge[data-id="${linkId}"] .react-flow__edge-path`);
  await expect(reader).toBeInViewport(); await expect(wire).toBeVisible();
  await shot('03-读取输入与默认值');

  await undoPromotion(page, originalGraph);
  await flow.focus(); await page.keyboard.press('Control+y');
  await expectCanvas(page, originalGraph, readerId, [linkId]);
  await expect(reader.locator('.node-kind-getInput .graph-node-title strong')).toHaveText(inputName);
  await expect(wire).toBeVisible();
  await expect(pin(page, mathId, 'b').locator('.blueprint-pin-source')).toContainText(inputName);
  assert.equal(await inspectInput(page), inputId, '重做须恢复同一个参数。');
  await openCaller(page, 2);
  const argument = pin(page, callId, 'arg_' + inputId);
  await expect(argument.locator('.blueprint-pin-label')).toHaveText(inputName);
  await expect(argument.locator('input')).toHaveValue('7');
  await expect(workbenchSaveState(page)).toHaveAttribute('data-unsaved', 'true');
  await flow.focus(); await page.keyboard.press('Control+s'); await expectWorkbenchSaved(page, 30_000);

  const saved = await readSavedProject(fixture), graph = graphOf(saved, graphId), caller = graphOf(saved, callerId);
  const input = graph.exposedInputs.find(item => item.id === inputId); assert.ok(input);
  expect(input).toMatchObject({ name: inputName, direction: 'input', dataType: 'number', defaultValue: 7, required: false });
  assert.deepEqual(graph.exposedInputs, [...originalGraph.exposedInputs, input]);
  const read = graph.nodes.find(node => node.id === readerId);
  assert.ok(read && read.type === 'getInput'); assert.equal(read.properties.inputId, inputId);
  assert.equal(read.pins.find(item => item.id === 'value' && item.direction === 'output')?.dataType, 'number');
  assert.equal(graph.nodes.length, originalGraph.nodes.length + 1);
  assert.deepEqual(graph.nodes.filter(node => node.id !== readerId), originalGraph.nodes, '原节点和断线后的固定值须保持不变。');
  assert.deepEqual(graph.links, [...originalGraph.links, { id: linkId, fromNodeId: readerId, fromPinId: 'value', toNodeId: mathId, toPinId: 'b' }]);
  const before = graphOf(original, callerId);
  assert.deepEqual(caller, { ...before, nodes: before.nodes.map(node => node.id === callId ? { ...node, pins: callablePins(graph) } : node) }, '调用者应只同步签名，保留原有传值和连线。');
  await checkSharedLiteral(page, graphOf(saved, sharedId), shot);
  await checkOutput(page, fixture, saved, shot);
  await checkEarlyReturn(page, fixture, graphOf(original, searchId), shot);
}

assert.deepEqual(process.argv.slice(2), []);
assert.ok(!process.env.VNS_INSTALLED_EXE && !process.env.VNS_DEV_URL, '只验收本仓库的开发构建。');
const output = await createAuthorUiRun(root), scratch = path.join(output, 'scratch');
const environment = new Map<string, string | undefined>();
const records: AuthorUiProcess[] = [];

async function run(theme: AuthorUiTheme) {
  const label = theme === 'codexDark' ? '深色' : '浅色';
  const fixture = await saveAuthorUiFixture(path.join(scratch, theme), label + '蓝图输入参数', prepare);
  const display = { width: 1440, height: 900, scale: 1, theme };
  const record: AuthorUiProcess = { normalCloseRequested: false, closeObserved: false, fallback: false };
  const errors: string[] = [];
  records.push(record);
  const app = await launchAuthorUiElectron(root, fixture, display, record);
  try {
    app.context().on('weberror', event => errors.push(event.error().message));
    const page = await app.firstWindow({ timeout: 30_000 });
    await readyAuthorUiWindow(app, page, root, fixture, display, record);
    await exercise(page, fixture, async name => {
      const { png } = await captureAuthorUiPage(app, page, page, root, fixture);
      await fs.writeFile(path.join(output, `${label}-${name}.png`), png, { flag: 'wx' });
    });
  } finally {
    await closeAuthorUiElectron(app, record);
  }
  assert.deepEqual(errors, []);
  console.log(`${label}通过，已核对输入和输出的属性栏与拖线创建、取消、重名、单出口接线、循环完成后两路汇合、提前返回与循环完成分开写入、写入切换与缺口定位、撤销重做、调用者和保存读盘。`);
}

try {
  for (const key of ['APPDATA', 'LOCALAPPDATA', 'USERPROFILE', 'HOME', 'TEMP', 'TMP', 'TMPDIR']) {
    environment.set(key, process.env[key]);
    const directory = path.join(scratch, key);
    await fs.mkdir(directory, { recursive: true }); process.env[key] = directory;
  }
  await run('codexDark'); await run('codexLight');
} finally {
  for (const [key, value] of environment) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
  assert.ok(records.every(record => record.pid === undefined || record.closeObserved), '未确认隔离进程退出，保留临时目录 ' + scratch);
  assert.equal(path.relative(output, await fs.realpath(output)), '', '验收目录发生变化，拒绝清理。');
  const cleanup = await cleanVerificationDirectories(output, ['scratch']);
  assert.deepEqual(cleanup.errors, []);
  console.log('请目检深浅主题截图 ' + output);
}
