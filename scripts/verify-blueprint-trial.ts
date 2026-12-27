import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Locator, type Page } from '@playwright/test';
import { ensureAssetAssignments } from '../src/core/asset-library';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { projectSchema, type BlueprintGraph, type BlueprintPin, type Project } from '../src/core/model';
import { latestProjectFormat } from '../src/core/project-format';
import { validateProject } from '../src/core/validate';
import { loadProject } from '../src/desktop/project-store';
import { layoutBlueprint } from '../src/renderer/blueprint-layout';
import { createBlueprintEarlyReturnFixture } from './lib/blueprint-early-return';
import { addTrialShareGraph, shareGraphId } from './lib/blueprint-trial-share';
import { addTrialRounds, roundsId } from './lib/blueprint-trial-rounds';
import { captureAuthorUiPage, closeAuthorUiElectron, createAuthorUiRun, launchAuthorUiElectron, readyAuthorUiWindow, saveAuthorUiFixture,
  type AuthorUiFixture, type AuthorUiProcess, type AuthorUiTheme } from './lib/author-ui-desktop-fixture';
import { expectWorkbenchSaved, saveWorkbenchProject } from './lib/ui-design-controls';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const graphId = 'bp_early_return';
const childId = 'bp_trial_wait';
const canvas = (page: Page) => page.locator('[aria-label="蓝图节点画布"]:visible');
const properties = (page: Page) => page.locator('aside[aria-label="蓝图属性"]:visible');

function checked(project: Project) {
  const parsed = projectSchema.parse(project);
  assert.deepEqual(validateProject(parsed).filter(issue => issue.severity === 'error'), []);
  return parsed;
}

async function prepare({ project }: AuthorUiFixture) {
  project.schemaVersion = latestProjectFormat;
  const { graph, loop, remember } = createBlueprintEarlyReturnFixture();
  const child = createBlueprintGraph('macro', '记录查找进度');
  child.id = childId;
  const delay = blueprintNodeDefaults('delay'), write = blueprintNodeDefaults('setVariable'), call = blueprintNodeDefaults('callMacro');
  const enabled = blueprintNodeDefaults('getVariable'), check = blueprintNodeDefaults('branch');
  enabled.properties = { scope: 'player', variableId: 'show_progress' };
  check.name = '显示查找进度';
  delay.properties.seconds = 0.25;
  write.properties = { scope: 'project', variableId: 'visited', value: true };
  call.properties.graphId = child.id;
  child.nodes.push(enabled, check, delay, write);
  graph.nodes.push(call);
  project.variables.push({ id: 'visited', name: '已开始查找', type: 'boolean', initial: false, persistent: false });
  project.variables.push({ id: 'show_progress', name: '显示进度', type: 'boolean', initial: true, persistent: true });
  project.blueprints.push(graph, child);
  synchronizeBlueprintSignatures(project);
  assert.equal(connectBlueprintPins(child, child.nodes[0].id, 'exec', check.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(child, enabled.id, 'value', check.id, 'condition'), undefined);
  assert.equal(connectBlueprintPins(child, check.id, 'true', delay.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(child, check.id, 'false', write.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(child, delay.id, 'exec_out', write.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(graph, loop.id, 'loop_body', call.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(graph, call.id, 'exec_out', remember.id, 'exec_in'), undefined);
  const share = addTrialShareGraph(project);
  const { rounds } = addTrialRounds(project, false);
  for (const owner of [graph, child, share.graph, rounds]) {
    const layout = await layoutBlueprint({ id: owner.id, layoutOptions: { 'elk.algorithm': 'layered', 'elk.direction': 'RIGHT', 'elk.spacing.nodeNode': '64', 'elk.layered.spacing.nodeNodeBetweenLayers': '90' },
      children: owner.nodes.map(node => ({ id: node.id, width: 330, height: 280 })),
      edges: owner.links.map(link => ({ id: link.id, sources: [link.fromNodeId], targets: [link.toNodeId] })) });
    for (const node of owner.nodes) {
      const position = layout.children?.find(item => item.id === node.id);
      assert.ok(position?.x !== undefined && position.y !== undefined);
      node.x = position.x; node.y = position.y;
    }
  }
  ensureAssetAssignments(project);
  return checked(project);
}

function graphOf(project: Project, id: string) {
  const graph = project.blueprints.find(item => item.id === id);
  assert.ok(graph, `隔离工程缺少蓝图 ${id}`);
  return graph;
}

function inputFor(panel: Locator, pin: BlueprintPin) {
  return panel.getByRole('spinbutton', { name: '试算参数 · ' + pin.name, exact: true });
}

function pageRegion(page: Page) {
  return page.getByRole('region', { name: '蓝图试算', exact: true });
}

async function readSavedProject(fixture: AuthorUiFixture) {
  const session = await loadProject(fixture.projectFile, fixture.project.id, null);
  assert.equal(session.recovered, false, '工程读取不能依赖恢复稿或备份。');
  assert.equal(session.project.id, fixture.project.id);
  return checked(session.project);
}

async function openGraph(page: Page, graph: BlueprintGraph) {
  await page.locator('[data-workspace-tab="blueprint"]').click();
  const selector = page.getByLabel('蓝图资源', { exact: true });
  await selector.selectOption('graph:' + graph.id);
  await expect(selector).toHaveValue('graph:' + graph.id);
  await expect(selector.locator('option:checked')).toHaveText(graph.name);
  await expect(canvas(page)).toHaveAttribute('data-graph-id', graph.id);
}

async function exerciseStarters(page: Page, fixture: AuthorUiFixture, capture: (name: string) => Promise<void>) {
  const original = await readSavedProject(fixture);
  assert.deepEqual(original.blueprints, []);
  await page.locator('[data-workspace-tab="blueprint"]').click();
  const empty = page.locator('.performance-empty');
  const toolbar = page.locator('.performance-workspace > .workspace-toolbar');
  const picker = toolbar.getByLabel('蓝图资源', { exact: true });
  const more = toolbar.getByRole('button', { name: '更多蓝图类型', exact: true });
  const choices = page.getByRole('dialog', { name: '更多蓝图类型', exact: true });
  const start = empty.getByRole('button', { name: '从试算示例开始', exact: true });
  const panel = properties(page), trial = pageRegion(page);
  const run = trial.getByRole('button', { name: '运行一次', exact: true });
  const selected = picker.locator('option:checked');
  const add = async (name: string) => {
    await more.click();
    await choices.getByRole('button', { name, exact: true }).click();
    await expect(choices).toBeHidden();
  };
  await expect(start).toBeInViewport();
  await expect(empty.getByRole('button', { name: '新建蓝图', exact: true })).toBeEnabled();
  await more.focus(); await page.keyboard.press('Enter');
  await expect(choices).toBeInViewport();
  await capture('新建选项');
  await page.keyboard.press('Escape');
  await expect(choices).toBeHidden();
  await expectWorkbenchSaved(page);
  await start.click();
  await expect(selected).toHaveText('达标判断');
  await expect(canvas(page).locator('.react-flow__node')).toHaveCount(5);
  await expect(canvas(page).locator('.react-flow__edge')).toHaveCount(4);
  await expect(run).toBeInViewport({ ratio: 0.95 });
  await expect(trial).toContainText('从 49 改成 50');
  const score = trial.getByRole('spinbutton', { name: '试算参数 · 当前积分', exact: true });
  const target = trial.getByRole('spinbutton', { name: '试算参数 · 达标分数', exact: true });
  const result = trial.locator('output[aria-label="试算结果 · 是否达标"]');
  await expect(score).toHaveValue('49'); await expect(target).toHaveValue('50');
  await expect(result).toHaveCount(0);
  await run.click(); await expect(result).toHaveText('否');
  await score.fill('50'); await expect(result).toHaveCount(0);
  await run.click(); await expect(result).toHaveText('是');
  await expect(result).toBeInViewport();
  await capture('试算示例');
  await saveWorkbenchProject(page, 30_000);
  const saved = await readSavedProject(fixture);
  assert.equal(saved.blueprints.length, 1);
  const [example] = saved.blueprints;
  assert.equal(example.kind, 'function');
  assert.deepEqual(example.exposedInputs.map(pin => pin.defaultValue), [49, 50]);
  assert.deepEqual(saved.variables, original.variables);
  assert.deepEqual(saved.nodes, original.nodes);
  assert.deepEqual(saved.ui, original.ui);
  await canvas(page).focus(); await page.keyboard.press('Control+z');
  await expect(start).toBeVisible();
  await page.keyboard.press('Control+y');
  await expect(canvas(page)).toHaveAttribute('data-graph-id', example.id);
  await expect(result).toHaveCount(0);
  const toggle = panel.getByRole('button', { name: '试算蓝图', exact: true });
  for (const label of ['用户节点', '可复用流程']) {
    await add(label);
    await expect(selected).toHaveText(label);
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(canvas(page).locator('.react-flow__node')).toHaveCount(1);
  }
  await toolbar.getByRole('button', { name: '新建蓝图', exact: true }).click();
  await expect(selected).toHaveText('新的蓝图');
  await expect(toggle).toHaveCount(0);
  await add('试算示例 · 达标判断');
  await expect(selected).toHaveText('达标判断 2');
  await expect(run).toBeInViewport();
  await expect(score).toHaveValue('49');
  await toggle.click();
  await panel.getByRole('button', { name: '节点参数', exact: true }).click();
  await panel.getByRole('button', { name: '输入与输出', exact: true }).click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await saveWorkbenchProject(page, 30_000);
  const final = await readSavedProject(fixture);
  assert.deepEqual(final.blueprints.map(graph => graph.kind), ['function', 'macro', 'function', 'effect', 'function']);
  assert.equal(final.blueprints[3].performanceKind, 'dialogue');
  assert.deepEqual(final.blueprints[0], example);
  assert.deepEqual(final.timelinePresets, original.timelinePresets);
}

async function expectWireInView(page: Page, fromId: string, toId: string) {
  await expect.poll(() => canvas(page).evaluate((pane, ids) => {
    const bounds = pane.getBoundingClientRect();
    const obstacles = Array.from(pane.querySelectorAll('.react-flow__minimap, .react-flow__controls'), element => element.getBoundingClientRect());
    return ids.every(id => {
      const node = pane.querySelector(`.react-flow__node[data-id="${CSS.escape(id)}"]`);
      if (!node) return false;
      const box = node.getBoundingClientRect();
      return box.width > 0 && box.height > 0 && box.left >= bounds.left && box.right <= bounds.right && box.top >= bounds.top && box.bottom <= bounds.bottom
        && obstacles.every(obstacle => box.right <= obstacle.left || box.left >= obstacle.right || box.bottom <= obstacle.top || box.top >= obstacle.bottom);
    });
  }, [fromId, toId]), { message: '点选试算连线后，两端节点应完整可见，且不被小地图或缩放控件遮挡。' }).toBe(true);
}

async function exerciseCalls(page: Page, fixture: AuthorUiFixture, original: Project, capture: (name: string) => Promise<void>) {
  const graph = graphOf(original, roundsId);
  const call = graph.nodes.find(node => node.type === 'callFunction');
  const loop = graph.nodes.find(node => node.type === 'forLoop');
  assert.ok(call && loop);
  assert.equal(graph.links.some(link => link.fromNodeId === call.id), false);
  await openGraph(page, graph);
  const panel = properties(page);
  await panel.getByRole('button', { name: '输入与输出', exact: true }).click();
  await panel.getByRole('button', { name: '试算蓝图', exact: true }).click();
  const trial = pageRegion(page);
  await trial.getByRole('button', { name: '运行一次', exact: true }).click();
  await expect(trial.getByRole('status', { name: '试算结果', exact: true })).toContainText('没有公开输出');
  await trial.getByRole('button', { name: /^执行路线/ }).click();
  const rounds = trial.getByRole('button', { name: `定位步骤 · ${call.name}`, exact: true });
  const details = trial.getByRole('group', { name: '调用详情 · 达标判断', exact: true });
  await expect(rounds).toHaveCount(3);
  for (const index of [0, 2, 1]) {
    await rounds.nth(index).click();
    await expect(canvas(page).locator('.react-flow__node.selected')).toHaveAttribute('data-id', call.id);
    await expect(details.locator('output')).toHaveText([String(index + 49), '50', index ? '是' : '否']);
    await expect(details).toBeInViewport({ ratio: .98 });
    await expect(details).not.toContainText('沿用默认值');
    await expect(canvas(page).locator('.blueprint-trial-edge')).toHaveCount(1);
  }
  await trial.locator('[data-trial-link]').click();
  await expectWireInView(page, loop.id, call.id);
  await expect(details).toBeInViewport({ ratio: .98 });
  await capture('逐轮调用');
  await saveWorkbenchProject(page, 30_000);
  assert.deepEqual(await readSavedProject(fixture), original, '调用详情只属于当前试算，不能写入工程。');
}

async function exerciseFailure(page: Page, fixture: AuthorUiFixture, original: Project, capture: (name: string) => Promise<void>) {
  const graph = graphOf(original, shareGraphId);
  const people = graph.exposedInputs.find(pin => pin.id === 'people');
  const divide = graph.nodes.find(node => node.properties.operation === 'divide');
  const write = graph.nodes.find(node => node.type === 'setOutput');
  assert.ok(people && divide && write);
  await openGraph(page, graph);
  const panel = properties(page);
  await panel.getByRole('button', { name: '输入与输出', exact: true }).click();
  await panel.getByRole('button', { name: '试算蓝图', exact: true }).click();
  const trial = pageRegion(page);
  const count = inputFor(trial, people);
  const run = trial.getByRole('button', { name: '运行一次', exact: true });
  const output = trial.locator('output[aria-label="试算结果 · 人均积分"]');
  await expect(run).toBeInViewport({ ratio: .98 });
  await run.click();
  await expect(output).toHaveText('120');
  await expect(output).toBeInViewport({ ratio: .98 });
  const route = trial.getByRole('button', { name: /^执行路线/ });
  const next = trial.getByRole('button', { name: '下一步', exact: true });
  const previous = trial.getByRole('button', { name: '上一步', exact: true });
  const inspect = trial.getByRole('group', { name: '本步连线值', exact: true });
  const highlighted = canvas(page).locator('.blueprint-trial-edge');
  const writers = trial.getByRole('button', { name: `定位步骤 · ${write.name}`, exact: true });
  const quantityLink = graph.links.find(link => link.toNodeId === divide.id && link.toPinId === 'b');
  const outputLink = graph.links.find(link => link.toNodeId === write.id && link.toPinId === 'value');
  assert.ok(quantityLink && outputLink);
  const quantity = inspect.locator(`[data-trial-link="${quantityLink.id}"]`);
  const value = inspect.locator(`[data-trial-link="${outputLink.id}"]`);
  await route.click();
  await expect(previous).toBeDisabled();
  await next.click();
  await expect(previous).toBeDisabled();
  await expect(inspect).toContainText('第 1 步');
  await expect(writers).toHaveCount(3);
  await writers.first().click();
  await expect(highlighted).toHaveCount(6);
  await expect(quantity).toHaveAccessibleName(/计算剩余人数 .* = 3$/);
  await expect(value).toHaveAccessibleName(/ = 40$/);
  await next.click();
  await expect(inspect).toContainText('没有读取数据线');
  await expect(highlighted).toHaveCount(0);
  await previous.click();
  await expect(value).toHaveAccessibleName(/ = 40$/);
  await writers.nth(1).click();
  await expect(quantity).toHaveAccessibleName(/ = 2$/);
  await expect(value).toHaveAccessibleName(/ = 60$/);
  await quantity.click();
  await expect(quantity).toHaveAttribute('aria-pressed', 'true');
  await expect(highlighted).toHaveCount(1);
  await expect(highlighted).toHaveAttribute('data-id', quantityLink.id);
  await expect(highlighted).toHaveAccessibleName(/本步读值 2$/);
  const selected = canvas(page).locator('.react-flow__node.selected');
  await expect(selected).toHaveAttribute('data-id', quantityLink.fromNodeId);
  await expectWireInView(page, quantityLink.fromNodeId, quantityLink.toNodeId);
  await expect(inspect).toBeInViewport();
  await expect(output).toHaveText('120');
  await capture('逐步查看');
  await inspect.getByRole('button', { name: /^定位第 / }).click();
  await expect(selected).toHaveAttribute('data-id', write.id);
  await expect(highlighted).toHaveCount(6);
  await writers.last().click();
  await expect(quantity).toHaveAccessibleName(/ = 1$/);
  await expect(value).toHaveAccessibleName(/ = 120$/);
  await next.click();
  await next.click();
  await expect(next).toBeDisabled();
  await writers.first().click();
  await route.click();
  await expect(highlighted).toHaveCount(0);
  await expect(inspect).toHaveCount(0);
  await route.click();
  await writers.first().click();
  await count.fill('3');
  await expect(inspect).toHaveCount(0);
  await expect(highlighted).toHaveCount(0);
  await run.click();
  const issue = trial.getByRole('alert');
  const locate = trial.getByRole('button', { name: '定位问题 · ' + divide.name, exact: true });
  const readings = trial.getByRole('group', { name: '出错时读到的连线值' });
  await expect(issue).toHaveText('除数不能为零。');
  await expect(issue).toBeInViewport({ ratio: .98 });
  await expect(readings.getByText('第一个数 = 120', { exact: true })).toBeVisible();
  await expect(readings.getByText('第二个数 = 0', { exact: true })).toBeVisible();
  await expect(output).toHaveCount(0);
  await expect(trial.getByRole('button', { name: /^执行路线/ })).toHaveAttribute('aria-expanded', 'true');
  const stopped = trial.getByRole('button', { name: '定位步骤 · ' + write.name + ' · 在此停止', exact: true });
  await expect(stopped).toBeVisible();
  await expect(trial.getByRole('button', { name: /等待 · 0.25 秒$/ })).toHaveCount(2);
  await stopped.click();
  await expect(selected).toHaveAttribute('data-id', write.id);
  await expect(selected).toBeInViewport();
  await expect(quantity).toHaveAccessibleName(/ = 0$/);
  await expect(value).toHaveCount(0);
  await locate.click();
  await expect(selected).toHaveAttribute('data-id', divide.id);
  await expect(selected).toBeInViewport();
  await expect(issue).toBeInViewport();
  await expect(stopped).toBeInViewport();
  await expectWorkbenchSaved(page);
  await capture('试算错误定位');
  await saveWorkbenchProject(page, 30_000);
  assert.deepEqual(await readSavedProject(fixture), original, '失败路线和已完成的前两轮不能写回作品。');
  await count.fill('5');
  await expect(issue).toHaveCount(0);
  await expect(locate).toHaveCount(0);
  await expect(stopped).toHaveCount(0);
  await expect(readings).toHaveCount(0);
  await run.click();
  await expect(output).toHaveText('60');
  await expect(trial.getByText('累计跳过等待 · 0.75 秒', { exact: true })).toBeVisible();
  await expectWorkbenchSaved(page);
}

async function exercise(page: Page, fixture: AuthorUiFixture, capture: (name: string) => Promise<void>) {
  const original = await readSavedProject(fixture);
  const graph = graphOf(original, graphId);
  assert.equal(graph.kind, 'function', '试算夹具必须是可复用普通函数。');
  const countPin = graph.exposedInputs.find(pin => pin.id === 'count');
  const targetPin = graph.exposedInputs.find(pin => pin.id === 'target');
  const outputPin = graph.exposedOutputs[0];
  assert.ok(countPin && targetPin && outputPin);
  assert.deepEqual([countPin.defaultValue, targetPin.defaultValue], [4, 2]);
  assert.deepEqual([countPin.dataType, targetPin.dataType, outputPin.dataType], ['number', 'number', 'number']);
  assert.equal(graph.exposedOutputs.length, 1);
  const branch = graph.nodes.find(node => node.type === 'branch');
  assert.ok(branch);
  const earlyOutputLink = graph.links.find(link => link.fromNodeId === branch.id && link.fromPinId === 'true');
  assert.ok(earlyOutputLink);
  const earlyWriter = graph.nodes.find(node => node.id === earlyOutputLink.toNodeId);
  assert.ok(earlyWriter);

  await openGraph(page, graph);
  await expectWorkbenchSaved(page);
  const panel = properties(page);
  const interfaceTab = panel.getByRole('button', { name: '输入与输出', exact: true });
  await interfaceTab.scrollIntoViewIfNeeded();
  await interfaceTab.click();
  const trialToggle = panel.getByRole('button', { name: '试算蓝图', exact: true });
  await trialToggle.scrollIntoViewIfNeeded();
  await expect(trialToggle).toBeVisible();
  await trialToggle.click();

  const trial = pageRegion(page);
  const route = trial.getByRole('button', { name: /^执行路线/ });
  const elapsed = trial.getByText(/^累计跳过等待/);
  const changed = trial.getByText('已开始查找 · 否 → 是', { exact: true });
  await expect(trial).toBeVisible();
  await trialToggle.scrollIntoViewIfNeeded();
  await trialToggle.click();
  await expect(trial).toBeHidden();
  await trialToggle.scrollIntoViewIfNeeded();
  await trialToggle.click();
  await expect(trial).toBeVisible();
  const countInput = inputFor(trial, countPin);
  const targetInput = inputFor(trial, targetPin);
  const result = trial.locator('output[aria-label="试算结果 · ' + outputPin.name + '"]');
  const run = trial.getByRole('button', { name: '运行一次', exact: true });
  const restore = trial.getByRole('button', { name: '恢复初始值', exact: true });
  await countInput.scrollIntoViewIfNeeded();
  await expect(countInput).toHaveAttribute('type', 'number');
  await expect(countInput).toHaveAttribute('aria-label', '试算参数 · ' + countPin.name);
  await expect(countInput).toHaveValue('4');
  await expect(targetInput).toHaveAttribute('type', 'number');
  await expect(targetInput).toHaveAttribute('aria-label', '试算参数 · ' + targetPin.name);
  await expect(targetInput).toHaveValue('2');

  await run.scrollIntoViewIfNeeded();
  await run.click();
  await expect(result).toBeVisible();
  await expect(result).toHaveAttribute('aria-label', '试算结果 · ' + outputPin.name);
  await expect(result).toHaveText('2');
  await expect(elapsed).toHaveText('累计跳过等待 · 0.5 秒');
  await expect(changed).toBeVisible();
  assert.match((await result.textContent())?.trim() ?? '', /^-?\d+(?:\.\d+)?$/, '输出只能包含数值文本。');

  const start = trial.locator('summary', { hasText: '变量起始值' });
  const progress = trial.getByLabel('试算起始值 · 本机参数 · 显示进度', { exact: true });
  const visited = trial.getByLabel('试算起始值 · 作品参数 · 已开始查找', { exact: true });
  await start.click();
  await expect(progress).toHaveValue('true');
  await expect(visited).toHaveValue('false');
  await progress.selectOption('false');
  await expect(result).toHaveCount(0);
  await expect(route).toBeHidden();
  await run.click();
  await expect(result).toHaveText('2');
  await expect(elapsed).toHaveCount(0);
  await expect(changed).toBeVisible();
  await route.click();
  await expect(trial.getByRole('button', { name: /显示查找进度 · 不满足$/ })).toHaveCount(2);
  await route.click();
  await visited.selectOption('true');
  await expect(result).toHaveCount(0);
  await expect(start).toHaveText('变量起始值 · 已调整 2 项');
  await run.click();
  await expect(result).toHaveText('2');
  await expect(changed).toHaveCount(0);
  await expect(elapsed).toHaveCount(0);
  await expectWorkbenchSaved(page);
  await result.scrollIntoViewIfNeeded();
  await expect(visited).toBeInViewport();
  await expect(progress).toBeInViewport();
  await capture('变量起始值');
  await saveWorkbenchProject(page, 30_000);
  assert.deepEqual(await readSavedProject(fixture), original, '试算的变量起始值不能写回作品或本机参数。');
  await restore.click();
  await expect(progress).toHaveValue('true');
  await expect(visited).toHaveValue('false');
  await start.click();
  await run.click();
  await expect(elapsed).toHaveText('累计跳过等待 · 0.5 秒');
  await expect(changed).toBeVisible();

  await targetInput.scrollIntoViewIfNeeded();
  await targetInput.fill('9');
  await expect(result).toHaveCount(0);
  await expect(route).toBeHidden();
  await expectWorkbenchSaved(page);
  await run.scrollIntoViewIfNeeded();
  await run.click();
  await expect(result).toHaveText('-1');
  await expect(elapsed).toHaveText('累计跳过等待 · 1 秒');
  await expect(changed).toBeVisible();
  assert.match((await result.textContent())?.trim() ?? '', /^-?\d+(?:\.\d+)?$/, '输出只能包含数值文本。');
  await saveWorkbenchProject(page, 30_000);
  assert.deepEqual(await readSavedProject(fixture), original, '保存临时试算值不能污染工程磁盘数据。');

  await countInput.scrollIntoViewIfNeeded();
  await countInput.fill('0');
  await expect(result).toHaveCount(0);
  await expect(route).toBeHidden();
  await expectWorkbenchSaved(page);
  await run.scrollIntoViewIfNeeded();
  await run.click();
  await expect(result).toHaveText('-1');
  await expect(elapsed).toHaveCount(0);
  await expect(changed).toHaveCount(0);

  await targetInput.scrollIntoViewIfNeeded();
  await targetInput.fill('2');
  await expect(result).toHaveCount(0);
  await expect(route).toBeHidden();
  await expectWorkbenchSaved(page);
  await run.scrollIntoViewIfNeeded();
  await run.click();
  await expect(result).toHaveText('-1');

  await restore.scrollIntoViewIfNeeded();
  await restore.click();
  await expect(countInput).toHaveValue('4');
  await expect(targetInput).toHaveValue('2');
  await expect(result).toHaveCount(0);
  await expectWorkbenchSaved(page);
  await run.scrollIntoViewIfNeeded();
  await run.click();
  await expect(result).toHaveText('2');

  await saveWorkbenchProject(page, 30_000);
  assert.deepEqual(await readSavedProject(fixture), original, '试算、恢复及保存不能污染工程磁盘数据。');

  const locate = trial.getByRole('button', { name: '定位步骤 · ' + earlyWriter.name, exact: true });
  await route.scrollIntoViewIfNeeded();
  await route.click();
  await expect(locate).toBeVisible();
  await expect(trial.getByRole('button', { name: '定位步骤 · 条件分支 · 不满足', exact: true })).toHaveCount(1);
  await expect(trial.getByRole('button', { name: '定位步骤 · 条件分支 · 满足', exact: true })).toHaveCount(1);
  await expect(trial.getByRole('button', { name: '定位步骤 · 计数循环 · 每次执行', exact: true })).toHaveCount(2);
  await expect(locate).toHaveAttribute('aria-label', '定位步骤 · ' + earlyWriter.name);
  await route.click();
  await expect(locate).toBeHidden();
  await route.click();
  await expect(locate).toBeVisible();
  await result.scrollIntoViewIfNeeded();
  await expect(result).toBeInViewport();
  await locate.scrollIntoViewIfNeeded();
  await expect(locate).toBeInViewport();
  await expect(result).toBeInViewport();
  await locate.click();
  const selected = canvas(page).locator('.react-flow__node.selected');
  await expect(selected).toHaveAttribute('data-id', earlyWriter.id);
  await expect(selected).toBeVisible();
  await expect(selected).toBeInViewport();
  await expect(result).toHaveText('2');
  await expect(locate).toHaveAttribute('aria-current', 'step');
  await expect(locate).toBeInViewport();
  await capture('蓝图试算');
  const child = graphOf(original, childId), delay = child.nodes.find(node => node.type === 'delay');
  assert.ok(delay);
  const delays = trial.getByRole('button', { name: `定位步骤 · ${child.name} › ${delay.name} · 0.25 秒`, exact: true });
  await expect(delays).toHaveCount(2);
  await delays.last().click();
  await expect(canvas(page)).toHaveAttribute('data-graph-id', child.id);
  await expect(selected).toHaveAttribute('data-id', delay.id);
  await expect(selected).toBeInViewport();
  const back = page.getByRole('button', { name: '返回调用位置', exact: true });
  await expect(properties(page).getByRole('group', { name: '本步连线值' })).toContainText('0.25 秒');
  await back.click();
  await expect(canvas(page)).toHaveAttribute('data-graph-id', graph.id);
  await expect(result).toHaveText('2');
  await expect(delays.last()).toHaveAttribute('aria-current', 'step');
  await expect(delays.last()).toBeInViewport();
  await countInput.fill('12');
  await targetInput.fill('10');
  await run.click();
  await expect(result).toHaveText('10');
  await route.click();
  const next = trial.getByRole('button', { name: '下一步', exact: true });
  const previous = trial.getByRole('button', { name: '上一步', exact: true });
  const stepList = trial.getByRole('list', { name: '试算执行路线' });
  const inspect = trial.getByRole('group', { name: '本步连线值' });
  await expect(stepList.getByRole('listitem')).toHaveCount(50);
  await stepList.getByRole('button').last().click();
  await expect(inspect).toContainText('第 50 步');
  await next.press('Enter');
  await expect(inspect).toContainText('第 51 步');
  await expect(stepList).toHaveAttribute('start', '51');
  await expect(stepList.getByRole('button').first()).toHaveAttribute('aria-current', 'step');
  await previous.click();
  await expect(inspect).toContainText('第 50 步');
  await expect(stepList).toHaveAttribute('start', '1');
  await expect(stepList.getByRole('button').last()).toHaveAttribute('aria-current', 'step');
  await expect(stepList.getByRole('button').last()).toBeInViewport();
  await trial.getByRole('button', { name: '下一页', exact: true }).click();
  await expect(stepList).toHaveAttribute('start', '51');
  await expect(inspect).toHaveCount(0);
  const childBranch = stepList.getByRole('button', { name: /显示查找进度 · 满足$/ }).last();
  await childBranch.click();
  await expect(canvas(page)).toHaveAttribute('data-graph-id', child.id);
  const childInspect = properties(page).getByRole('group', { name: '本步连线值' });
  await expect(childInspect.getByRole('button', { name: /定位来源 .* = 是$/ })).toBeVisible();
  await expect(canvas(page).locator('.blueprint-trial-edge')).toHaveCount(1);
  await childInspect.getByRole('button', { name: /定位来源 .* = 是$/ }).click();
  const childSource = child.nodes.find(node => node.type === 'getVariable');
  const childCheck = child.nodes.find(node => node.type === 'branch');
  assert.ok(childSource && childCheck);
  await expect(selected).toHaveAttribute('data-id', childSource.id);
  await expectWireInView(page, childSource.id, childCheck.id);
  await capture('子图连线');
  await back.click();
  await expect(canvas(page)).toHaveAttribute('data-graph-id', graph.id);
  await expect(countInput).toHaveValue('12');
  await expect(targetInput).toHaveValue('10');
  await expect(result).toHaveText('10');
  await expect(stepList).toHaveAttribute('start', '51');
  await expect(childBranch).toHaveAttribute('aria-current', 'step');
  await expect(childBranch).toBeInViewport();
  await expect(canvas(page).locator('.blueprint-trial-edge')).toHaveCount(0);
  await saveWorkbenchProject(page, 30_000);
  assert.deepEqual(await readSavedProject(fixture), original, '逐步查看和返回子图不能把试算进度保存进作品。');
  await expectWorkbenchSaved(page);
  await exerciseFailure(page, fixture, original, capture);
  await exerciseCalls(page, fixture, original, capture);
}

assert.deepEqual(process.argv.slice(2), []);
assert.ok(!process.env.VNS_INSTALLED_EXE && !process.env.VNS_DEV_URL, '只验收本仓库开发版。');
const output = await createAuthorUiRun(root), scratch = path.join(output, 'scratch');
const environment = new Map<string, string | undefined>();
const records: AuthorUiProcess[] = [];

async function run(theme: AuthorUiTheme, empty = false) {
  const label = theme === 'codexDark' ? '深色' : '浅色';
  const fixture = await saveAuthorUiFixture(path.join(scratch, empty ? `${theme}-empty` : theme), label + '蓝图试算', empty ? undefined : prepare);
  const display = { width: empty && theme === 'codexLight' ? 1240 : 1440, height: empty && theme === 'codexLight' ? 800 : 900, scale: 1, theme };
  const record: AuthorUiProcess = { normalCloseRequested: false, closeObserved: false, fallback: false };
  const errors: string[] = [];
  records.push(record);
  const app = await launchAuthorUiElectron(root, fixture, display, record);
  try {
    app.context().on('weberror', event => errors.push(event.error().message));
    const page = await app.firstWindow({ timeout: 30_000 });
    await readyAuthorUiWindow(app, page, root, fixture, display, record);
    const check = empty ? exerciseStarters : exercise;
    await check(page, fixture, async name => {
      const { png } = await captureAuthorUiPage(app, page, page, root, fixture);
      await fs.writeFile(path.join(output, `${label}-${name}.png`), png, { flag: 'wx' });
    });
  } finally {
    await closeAuthorUiElectron(app, record);
  }
  assert.deepEqual(errors, []);
  console.log(empty ? `${label}主题通过空工程新建、试算示例、撤销重做和默认值读盘检查。` : `${label}主题通过试算、临时起始值、逐轮调用、路线与公式定位、失败后重跑和保存读盘检查。`);
}

try {
  await fs.mkdir(scratch, { recursive: true });
  for (const key of ['APPDATA', 'LOCALAPPDATA', 'USERPROFILE', 'HOME', 'TEMP', 'TMP', 'TMPDIR']) {
    environment.set(key, process.env[key]);
    const directory = path.join(scratch, key);
    await fs.mkdir(directory, { recursive: true });
    process.env[key] = directory;
  }
  await run('codexDark', true);
  await run('codexLight', true);
  await run('codexDark');
  await run('codexLight');
} finally {
  for (const [key, value] of environment) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  assert.ok(records.every(record => record.pid === undefined || record.closeObserved), '未确认隔离进程退出，保留临时目录 ' + scratch);
  assert.equal(path.relative(output, await fs.realpath(output)), '', '验收目录发生变化，拒绝清理。');
  const cleanup = await cleanVerificationDirectories(output, ['scratch']);
  assert.deepEqual(cleanup.errors, []);
  console.log('深浅主题截图保留于 ' + output);
}
