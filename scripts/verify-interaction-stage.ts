import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Locator, type Page } from '@playwright/test';
import { newNode, type BlueprintGraph, type BlueprintNode, type Project, type Variable } from '../src/core/model';
import { blueprintPin, createBlueprintGraph } from '../src/core/blueprint';
import { interactionBlueprintCall } from '../src/core/interaction-blueprint';
import { gameParametersId, storyParametersId } from '../src/core/parameter-sets';
import type { StoryEventStarter } from '../src/core/story-event-starter';
import { createVisualObject } from '../src/core/visual-object';
import { parseProject } from '../src/desktop/project-store';
import { readPageAssetProject } from '../src/desktop/ui-page-asset-store';
import { captureAuthorUiPage, closeAuthorUiElectron, launchAuthorUiElectron, readyAuthorUiWindow, saveAuthorUiFixture, type AuthorUiFixture, type AuthorUiProcess, type AuthorUiTheme } from './lib/author-ui-desktop-fixture';
import { openStoryMode } from './lib/story-workspace';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

const root = await fs.realpath(fileURLToPath(new URL('..', import.meta.url)));
assert.equal(await fs.realpath('.'), root);
assert.ok(!process.env.VNS_INSTALLED_EXE && !process.env.VNS_DEV_URL, '仅使用本仓库的开发构建。');
const artifacts = path.join(root, 'artifacts');
await fs.mkdir(artifacts, { recursive: true });
assert.equal(await fs.realpath(artifacts), artifacts);
const output = await fs.mkdtemp(path.join(artifacts, 'interaction-stage-'));
const scratch = path.join(output, 'scratch');
const records: AuthorUiProcess[] = [];
const transition = { mode: 'dissolve', duration: .45 } as const;
const guide = { id: 'window_guide', name: '引路人' };
const accessFlag = { id: 'window_key', name: '已取得钥匙', initial: true };

function prepare({ project }: AuthorUiFixture) {
  const passage = project.nodes.find(node => node.kind === 'passage');
  const ending = project.nodes.find(node => node.kind === 'end');
  assert.ok(passage && ending);
  project.characters.push({ ...guide, color: '#8cbbd2', expressions: [] });
  project.variables.unshift(
    { id: 'window_hints', name: '显示提示', type: 'boolean', initial: false, persistent: true, parameterSetId: gameParametersId },
    { ...accessFlag, type: 'boolean', persistent: false, parameterSetId: storyParametersId },
  );
  const prop = createVisualObject('text');
  Object.assign(prop, { name: '纸条', text: '窗边有信', width: .24, height: .12, persistent: true, instanceId: 'clue' });
  Object.assign(prop.keyframes[0], { x: .25, y: .4, rotation: -5 });
  passage.lines[0].actions.push(prop);
  const record = createBlueprintGraph('function', '记录纸条出现');
  record.exposedInputs.push(blueprintPin('amount', '线索增量', 'input', 'number', 11), blueprintPin('unlock', '解锁图鉴', 'input', 'boolean', true));
  const required = createBlueprintGraph('function', '指定线索名称');
  required.exposedInputs.push({ ...blueprintPin('title', '线索名称', 'input', 'string'), required: true });
  project.blueprints.push(record, required);
  const interaction = newNode('interaction', passage.sceneId);
  assert.ok(interaction.kind === 'interaction');
  interaction.name = '查看房间';
  interaction.hotspots[0] = { ...interaction.hotspots[0], id: 'window_spot', name: '窗边', target: ending.id };
  interaction.cancel = ending.id;
  interaction.transitions = { window_spot: transition, cancel: { mode: 'none' } };
  passage.next = interaction.id;
  project.nodes.splice(project.nodes.indexOf(ending), 0, interaction);
}

function interactionOf(project: Project) {
  const interaction = project.nodes.find(node => node.kind === 'interaction');
  assert.ok(interaction);
  return interaction;
}

function assertReplyLine(project: Project, id: string, next: string, text: string, speakerId?: string) {
  const passage = project.nodes.find(node => node.id === id);
  assert.ok(passage?.kind === 'passage' && passage.lines.length === 1);
  assert.equal(passage.next, next);
  const [line] = passage.lines;
  assert.ok(!line.silent);
  assert.equal(line.text, text);
  assert.equal(line.speakerId, speakerId);
  assert.deepEqual(line.actions, []);
  return line;
}

function assertStarterGraph(project: Project, starter: StoryEventStarter) {
  const flag = starter.kind === 'flag';
  const type = flag ? 'boolean' : 'number';
  const variable = project.variables.find(item => item.name === starter.name);
  assert.ok(variable && variable.parameterSetId === storyParametersId && !variable.persistent && !variable.source);
  assert.equal(variable.type, type);
  assert.equal(variable.initial, flag ? false : 0);
  const graph = project.blueprints.find(item => item.name === (flag ? '记录' : '累计') + starter.name);
  assert.ok(graph && graph.kind === 'function' && !graph.native && !graph.script);
  assert.equal(graph.exposedInputs.length, 1);
  const [pin] = graph.exposedInputs;
  assert.equal(pin.name, flag ? '设为' : '本次增量');
  assert.equal(pin.dataType, type);
  assert.equal(pin.defaultValue, starter.value);
  const connected = (from: BlueprintNode, output: string, to: BlueprintNode, input: string) => graph.links.some(link =>
    link.fromNodeId === from.id && link.fromPinId === output && link.toNodeId === to.id && link.toPinId === input);
  const event = graph.nodes.find(node => node.type === 'event');
  const input = graph.nodes.find(node => node.type === 'getInput' && node.properties.inputId === pin.id);
  const write = graph.nodes.find(node => node.type === 'setVariable' && node.properties.variableId === variable.id);
  assert.ok(event && input && write && connected(event, 'exec', write, 'exec_in'));
  if (flag) {
    assert.ok(connected(input, 'value', write, 'value'));
  } else {
    const read = graph.nodes.find(node => node.type === 'getVariable' && node.properties.variableId === variable.id);
    const sum = graph.nodes.find(node => node.type === 'math' && node.properties.operation === 'add');
    assert.ok(read && sum && connected(read, 'value', sum, 'a') && connected(input, 'value', sum, 'b'));
    assert.ok(connected(sum, 'result', write, 'value'));
  }
  return { graph, variable };
}

function assertStarterState(actual: Project, expected: Project) {
  assert.deepEqual(actual.nodes, expected.nodes);
  assert.deepEqual(actual.blueprints, expected.blueprints);
  assert.deepEqual(actual.variables, expected.variables);
}

function flagComparison(variableId: string, value: boolean) {
  return { kind: 'compare', variableId, operator: 'eq', value } as const;
}

async function exercise(page: Page, fixture: AuthorUiFixture, shot: (name: string) => Promise<void>) {
  const original = interactionOf(fixture.project);
  const passage = fixture.project.nodes.find(node => node.kind === 'passage');
  assert.ok(passage && original.cancel);
  await openStoryMode(page, 'script');
  const card = page.locator('.script-scroll .passage-section[data-node-kind="interaction"]');
  await card.locator('.passage-header').click();
  const preview = page.locator('.story-preview-content');
  const stage = preview.locator('.preview-interaction-stage');
  const surface = stage.locator('.interaction-surface');
  const regions = stage.locator('.stage-line-list > button');
  const name = stage.getByRole('textbox', { name: '区域名称', exact: true });
  const target = stage.getByLabel('点击后前往', { exact: true });
  const selection = stage.getByLabel('选择互动区域', { exact: true });
  const reply = stage.locator('details.interaction-reply');
  const replySummary = reply.locator(':scope > summary');
  const replySpeaker = reply.locator('select[aria-label="回应说话人"]');
  const replyText = reply.locator('input[aria-label="回应内容"]');
  const replyRoute = reply.locator('select[aria-label="回应后去向"]');
  const addReply = reply.getByRole('button', { name: '添加回应', exact: true });
  const applyReply = reply.getByRole('button', { name: '应用修改', exact: true });
  const discardReply = reply.getByRole('button', { name: '放弃修改', exact: true });
  const conditions = stage.locator('details.interaction-conditions');
  const conditionSummary = conditions.locator(':scope > summary');
  const character = conditions.getByRole('combobox', { name: '需要角色在场', exact: true });
  const showCondition = conditions.getByRole('checkbox', { name: '满足条件时显示', exact: true });
  const conditionValue = conditions.getByRole('combobox', { name: '状态值', exact: true });
  const draw = stage.getByRole('button', { name: '拖框新增', exact: true });
  const remove = stage.getByRole('button', { name: '删除当前互动区域', exact: true });
  const header = page.locator('.header-actions');
  const undo = () => header.getByRole('button', { name: '撤销', exact: true }).click();
  const redo = () => header.getByRole('button', { name: '重做', exact: true }).click();
  const readProject = async () => {
    const bytes = await fs.readFile(fixture.projectFile);
    const data = await readPageAssetProject(fixture.projectFile, JSON.parse(bytes.toString('utf8')), bytes.length);
    return parseProject(data).project;
  };
  const saveProject = async () => {
    await page.keyboard.press('Control+s');
    await expect(page.locator('.workbench-save-state')).toHaveText('已保存', { timeout: 30_000 });
    return readProject();
  };
  const save = async () => interactionOf(await saveProject());
  const openReply = async () => {
    await expect(reply).toHaveCount(1);
    await expect(stage.locator('details details.interaction-reply')).toHaveCount(0);
    await expect(replySummary).toHaveText(/^点击后回应/);
    if (await reply.getAttribute('open') === null) await replySummary.click();
    await expect(replySpeaker).toBeVisible();
    await expect(replyText).toBeVisible();
    await expect(replyText).toHaveJSProperty('type', 'text');
    await expect(replyRoute).toBeVisible();
    await expect(replyRoute.locator('option[value="continue"]')).toHaveText('继续剧情');
  };
  const expectReply = async (speaker: string, text: string, route: 'return' | 'continue') => {
    await openReply();
    await expect(replySpeaker).toHaveValue(speaker);
    await expect(replyText).toHaveValue(text);
    await expect(replyRoute).toHaveValue(route);
  };
  const captureReply = async (label: string) => {
    await reply.scrollIntoViewIfNeeded();
    await expect(reply).toBeInViewport({ ratio: .98 });
    await expect(replyText).toBeInViewport({ ratio: .98 });
    assert.ok(await reply.evaluate(panel => {
      const bounds = panel.getBoundingClientRect();
      const stageBounds = panel.closest('.preview-interaction-stage')!.getBoundingClientRect();
      return panel.scrollWidth <= panel.clientWidth + 1 && bounds.left >= stageBounds.left - 1 && bounds.right <= stageBounds.right + 1
        && [...panel.querySelectorAll('summary, select, input, button')].every(field => {
          const rect = field.getBoundingClientRect();
          return rect.width > 0 && rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1;
        });
    }), '点击后回应或其控件超出舞台栏宽。');
    await shot(label);
  };
  const undoReplyInsertion = async (before: Project, priorTarget: string) => {
    await undo();
    await expect(target).toHaveValue(priorTarget);
    await openReply();
    await expect(replyText).toHaveValue('');
    await expect(addReply).toBeDisabled();
    assertStarterState(await saveProject(), before);
    await replySummary.click();
  };
  const exerciseReply = async (hotspotId: string) => {
    await expect(selection).toHaveValue(hotspotId);
    await expect(target).toHaveValue('');
    const before = await saveProject();
    const interaction = interactionOf(before);
    const hotspot = interaction.hotspots.find(item => item.id === hotspotId);
    assert.ok(hotspot && !hotspot.target && interaction.cancel);
    const returning = '那本书里夹着一封信。';
    const continuing = '信封上画着一座灯塔。';
    await openReply();
    await expect(replySpeaker.locator('option[value=""]')).toHaveText('旁白');
    await expect(replySpeaker.locator(`option[value="${guide.id}"]`)).toHaveText(guide.name);
    await expect(replyRoute.locator('option')).toHaveCount(2);
    await expect(replyRoute.locator('option[value="return"]')).toHaveText('返回此互动');
    await expect(replyText).toHaveValue('');
    await expect(addReply).toBeDisabled();
    await replySpeaker.selectOption(guide.id);
    await replyRoute.selectOption('return');
    await replyText.fill('   ');
    await expect(addReply).toBeDisabled();
    await replyText.press('Enter');
    await expect(target).toHaveValue('');
    await replyText.fill(returning);
    await expect(addReply).toBeEnabled();
    await expect(page.locator('.workbench-save-state')).toHaveAttribute('data-unsaved', 'false');
    await captureReply('reply-open');
    const divider = page.getByRole('separator', { name: '调整文本与预览宽度', exact: true });
    const ratio = Number(await divider.getAttribute('aria-valuenow'));
    for (let position = ratio; position < 75; position += 2) await divider.press('ArrowRight');
    await expect(divider).toHaveAttribute('aria-valuenow', '75');
    await expect.poll(() => stage.evaluate(element => element.clientWidth)).toBeLessThanOrEqual(360);
    await captureReply('reply-narrow');

    await addReply.click();
    await expect(target).not.toHaveValue('');
    const replyId = await target.inputValue();
    const created = await saveProject();
    assert.equal(created.nodes.length, before.nodes.length + 1);
    assert.ok(!before.nodes.some(node => node.id === replyId));
    assert.deepEqual(interactionOf(created), { ...interaction, hotspots: interaction.hotspots.map(item =>
      item.id === hotspotId ? { ...item, target: replyId } : item) });
    const line = assertReplyLine(created, replyId, interaction.id, returning, guide.id);
    await expectReply(guide.id, returning, 'return');
    await expect(card.getByRole('button', { name: '在舞台编辑 书柜' })).toContainText('返回调查');
    await captureReply('reply-added');
    await divider.press('Home');
    await expect(divider).toHaveAttribute('aria-valuenow', String(ratio));

    await replyText.fill('   ');
    await expect(applyReply).toBeDisabled();
    await replyText.press('Enter');
    await expect(page.locator('.workbench-save-state')).toHaveAttribute('data-unsaved', 'false');
    await replyText.fill('放弃这次修改');
    await replySpeaker.selectOption('');
    await replyRoute.selectOption('continue');
    await expect(applyReply).toBeEnabled();
    await discardReply.click();
    await expectReply(guide.id, returning, 'return');
    await expect(page.locator('.workbench-save-state')).toHaveAttribute('data-unsaved', 'false');
    await replySpeaker.selectOption('');
    await replyText.fill(continuing);
    await replyRoute.selectOption('continue');
    await applyReply.click();
    await expect(page.locator('.workbench-save-state')).toHaveAttribute('data-unsaved', 'true');
    const edited = await saveProject();
    assert.deepEqual(interactionOf(edited), interactionOf(created));
    assert.equal(edited.nodes.length, created.nodes.length);
    assert.equal(assertReplyLine(edited, replyId, interaction.cancel, continuing).id, line.id);
    await expectReply('', continuing, 'continue');
    await expect(card.getByRole('button', { name: '在舞台编辑 书柜' })).not.toContainText('返回调查');
    await captureReply('reply-edited');

    await undo();
    await expectReply(guide.id, returning, 'return');
    assertStarterState(await saveProject(), created);
    await undo();
    await expect(target).toHaveValue('');
    await redo();
    await expect(target).toHaveValue(replyId);
    await expectReply(guide.id, returning, 'return');
    await redo();
    await expectReply('', continuing, 'continue');
    assertStarterState(await saveProject(), edited);
    await undo();
    await expectReply(guide.id, returning, 'return');
    await undoReplyInsertion(before, '');
    await expect(selection).toHaveValue(hotspotId);
    await expect(name).toHaveValue('书柜');
  };
  const exerciseReplyAfterBlueprint = async (before: Project, callId: string) => {
    await expect(target).toHaveValue(callId);
    await openReply();
    await expect(replyRoute.locator('option')).toHaveCount(1);
    await expect(replyRoute).toHaveValue('continue');
    const text = '书页间露出了纸条的一角。';
    await replySpeaker.selectOption('');
    await replyText.fill(text);
    await expect(addReply).toBeEnabled();
    await captureReply('reply-blueprint');
    await addReply.click();
    await expect(page.locator('.workbench-save-state')).toHaveAttribute('data-unsaved', 'true');
    const saved = await saveProject();
    await expect(target).toHaveValue(callId);
    await expectReply('', text, 'continue');
    await expect(replyRoute.locator('option')).toHaveCount(1);
    const call = interactionBlueprintCall(saved.nodes.find(node => node.id === callId));
    assert.ok(call?.node.next);
    const replyId = call.node.next;
    assertReplyLine(saved, replyId, passage.id, text);
    assert.equal(saved.nodes.length, before.nodes.length + 1);
    assert.deepEqual(saved.nodes.filter(node => node.id !== replyId), before.nodes.map(node =>
      node.id === callId ? { ...node, next: replyId } : node));
    await captureReply('reply-blueprint-added');
    await undoReplyInsertion(before, callId);
  };
  const expectConditions = async (...comparisons: ReturnType<typeof flagComparison>[]) => {
    await expect(conditionSummary).toBeVisible();
    await expect(conditionSummary).toHaveText(/^可点击条件/);
    if (await conditions.getAttribute('open') === null) await conditionSummary.click();
    await expect(character).toBeVisible();
    await expect(showCondition).toBeVisible();
    await expect(showCondition).toBeChecked({ checked: comparisons.length > 0 });
    if (!comparisons.length) {
      await expect(conditions.locator('.condition-editor')).toHaveCount(0);
      return;
    }
    const grouped = comparisons.length > 1;
    if (grouped) {
      await expect(conditions.getByRole('combobox', { name: '条件组合方式', exact: true }).first()).toHaveValue('all');
      await expect(conditions.locator('.condition-child')).toHaveCount(comparisons.length);
    }
    for (const [index, comparison] of comparisons.entries()) {
      const editor = grouped ? conditions.locator('.condition-child').nth(index) : conditions;
      await expect(editor.getByRole('combobox', { name: '条件组合方式', exact: true })).toHaveValue(comparison.kind);
      await expect(editor.getByRole('combobox', { name: '条件状态', exact: true })).toHaveValue(comparison.variableId);
      await expect(editor.getByRole('combobox', { name: '比较方式', exact: true })).toHaveValue(comparison.operator);
      await expect(editor.getByRole('combobox', { name: '状态值', exact: true })).toHaveValue(String(comparison.value));
    }
  };
  const captureConditions = async (label: string) => {
    await conditions.scrollIntoViewIfNeeded();
    const field = await showCondition.isChecked() ? conditionValue.last() : showCondition;
    await field.scrollIntoViewIfNeeded();
    await expect(field).toBeInViewport({ ratio: .95 });
    assert.ok(await conditions.evaluate(element => element.scrollWidth <= element.clientWidth + 1), '可点击条件超出舞台宽度。');
    await shot(label);
  };
  const exerciseStarter = async (panel: Locator, picker: Locator, starter: StoryEventStarter,
    checkBinding: (project: Project, graph: BlueprintGraph, variable: Variable) => Promise<void>, onceCase?: 'once' | 'once-all') => {
    const open = panel.getByRole('button', { name: '从示例创建', exact: true });
    const form = panel.getByRole('group', { name: '事件蓝图示例', exact: true });
    const kind = form.getByRole('combobox', { name: '示例类型', exact: true });
    const parameters = form.getByRole('combobox', { name: '故事参数', exact: true });
    const flagValue = form.getByRole('combobox', { name: '设为', exact: true });
    const once = form.getByRole('checkbox', { name: '仅可点击一次', exact: true });
    const parameter = form.getByRole('textbox', { name: '新参数名称', exact: true });
    const create = form.getByRole('button', { name: '创建并绑定', exact: true });
    const inputs = panel.getByRole('group', { name: '本次参数', exact: true });
    await expect(picker).toHaveValue('');
    const before = await readProject();
    if (starter.kind === 'flag' && !starter.value) {
      await open.click();
      await expect(flagValue).toHaveValue('true');
      await expect(once).toBeVisible();
      await expect(once).not.toBeChecked();
      await once.check();
      await parameters.selectOption(accessFlag.id);
      await expect(once).toHaveCount(0);
      await parameters.selectOption('');
      await expect(once).not.toBeChecked();
      await once.check();
      await kind.selectOption('counter');
      await expect(once).toHaveCount(0);
      await kind.selectOption('flag');
      await expect(once).not.toBeChecked();
      await once.check();
      await flagValue.selectOption('false');
      await expect(once).toHaveCount(0);
      await flagValue.selectOption('true');
      await expect(once).not.toBeChecked();
      await parameter.fill('放弃创建');
      await expect(create).toBeEnabled();
      await form.getByRole('button', { name: '取消创建', exact: true }).click();
      await expect(form).toHaveCount(0);
      await expect(open).toBeFocused();
      await open.press('Enter');
      await expect(kind).toBeFocused();
      await kind.press('Escape');
      await expect(open).toBeFocused();
      await expect(picker).toHaveValue('');
      await expect(page.locator('.workbench-save-state')).toHaveAttribute('data-unsaved', 'false');
    }
    await open.click();
    await expect(kind).toBeVisible();
    if (starter.kind === 'counter') await expect(once).toHaveCount(0);
    if (await kind.inputValue() !== starter.kind) await kind.selectOption(starter.kind);
    await expect(parameters).toHaveValue('');
    await parameter.fill(starter.name);
    if (starter.kind === 'flag') {
      if (await flagValue.inputValue() !== String(starter.value)) await flagValue.selectOption(String(starter.value));
    } else {
      const amount = form.getByRole('spinbutton', { name: '每次增减', exact: true });
      await amount.fill('');
      await expect(create).toBeDisabled();
      await expect(form.getByRole('alert')).toBeVisible();
      await amount.fill(String(starter.value));
    }
    const eligible = starter.kind === 'flag' && starter.value;
    if (eligible) {
      await expect(once).toBeVisible();
      await expect(once).not.toBeChecked();
      if (onceCase) {
        await once.check();
        await expect(once).toBeChecked();
      }
    } else {
      await expect(once).toHaveCount(0);
    }
    await expect(create).toBeEnabled();
    await expect(page.locator('.workbench-save-state')).toHaveAttribute('data-unsaved', 'false');
    const shotName = onceCase === 'once-all' ? undefined : `starter-${onceCase ?? (eligible ? 'once-default' : starter.kind)}`;
    if (shotName) {
      await form.scrollIntoViewIfNeeded();
      await create.scrollIntoViewIfNeeded();
      await expect(create).toBeInViewport();
      if (eligible) await expect(once).toBeInViewport();
      await shot(shotName);
    }
    await create.click();
    await expect(form).toHaveCount(0);
    await expect(inputs).toBeVisible();
    await expect(panel.getByRole('button', { name: '编辑蓝图', exact: true })).toBeVisible();
    await expect(page.locator('.generic-blueprint-workspace:visible')).toHaveCount(0);
    const saved = await saveProject();
    assert.equal(saved.blueprints.length, before.blueprints.length + 1);
    assert.equal(saved.variables.length, before.variables.length + 1);
    const { graph, variable } = assertStarterGraph(saved, starter);
    assert.ok(!before.variables.some(item => item.id === variable.id));
    await checkBinding(saved, graph, variable);
    const value = inputs.getByLabel(graph.exposedInputs[0].name, { exact: true });
    await expect(value).toBeDisabled();
    await expect(value).toHaveValue(String(starter.value));
    if (shotName) {
      await panel.scrollIntoViewIfNeeded();
      await expect(value).toBeInViewport();
      await shot(`${shotName}-bound`);
    }
    await undo();
    await expect(open).toBeVisible();
    await expect(picker).toHaveValue('');
    await expect(picker.locator(`option[value="${graph.id}"]`)).toHaveCount(0);
    await expect(inputs).toHaveCount(0);
    assertStarterState(await saveProject(), before);
    return { before, saved, graph, variable };
  };
  const drag = async (mode: 'readonly' | 'cancel' | 'create' | 'overlap') => {
    await surface.scrollIntoViewIfNeeded();
    await expect(surface).toBeInViewport({ ratio: .98 });
    const box = await surface.boundingBox();
    assert.ok(box && box.width > 100 && box.height > 50);
    const overRegion = mode === 'overlap' || mode === 'readonly';
    await page.mouse.move(box.x + box.width * (overRegion ? .45 : .92), box.y + box.height * (overRegion ? .5 : .79));
    await page.mouse.down();
    try {
      await page.mouse.move(box.x + box.width * .7, box.y + box.height * .18, { steps: 8 });
      if (mode === 'readonly') {
        await expect(stage.locator('.interaction-draft')).toHaveCount(0);
        return;
      }
      await expect(stage.locator('.interaction-draft')).toBeVisible();
      await expect(regions).toHaveCount(1);
      if (mode === 'cancel') await page.keyboard.press('Escape');
      if (mode === 'create') await shot('drawing');
    } finally {
      await page.mouse.up();
    }
    await expect(stage.locator('.interaction-draft')).toHaveCount(0);
  };

  await expect(regions).toHaveCount(1);
  await expect(draw).toHaveCount(0);
  await expect(name).toHaveCount(0);
  await expect(target).toHaveCount(0);
  await expect(conditions).toHaveCount(0);
  await expect(reply).toHaveCount(0);
  await drag('readonly');
  await expect(page.locator('.workbench-save-state')).toHaveAttribute('data-unsaved', 'false');
  const openWindow = card.getByRole('button', { name: '在舞台编辑 窗边', exact: true });
  await openWindow.press('Enter');
  await expect(selection).toHaveValue('window_spot');
  await expect(page.locator('.workbench-save-state')).toHaveAttribute('data-unsaved', 'false');
  await expect(remove).toBeDisabled();
  await expect(name).toHaveValue('窗边');
  await draw.click();
  await drag('cancel');
  await expect(draw).toHaveAttribute('aria-pressed', 'false');
  await expect(regions).toHaveCount(1);
  await expect(page.locator('.workbench-save-state')).toHaveAttribute('data-unsaved', 'false');
  await draw.click();
  await drag('overlap');
  await expect(regions).toHaveCount(2);
  await expect(draw).toHaveAttribute('aria-pressed', 'false');
  await undo();
  await expect(regions).toHaveCount(1);
  await drag('create');
  await expect(regions).toHaveCount(2);
  const addedId = await selection.inputValue();
  assert.ok(addedId && addedId !== 'window_spot');
  await undo();
  await expect(regions).toHaveCount(1);
  await redo();
  await expect(regions).toHaveCount(2);
  await selection.selectOption(addedId);
  const initialName = await name.inputValue();
  await name.fill('放弃改名');
  await name.press('Escape');
  await expect(name).toHaveValue(initialName);
  await name.fill('书柜');
  await name.press('Enter');
  await expect(card).toContainText('书柜');
  await exerciseReply(addedId);
  await target.selectOption(passage.id);
  await expect(regions.last()).toContainText(passage.name);
  await undo();
  await expect(target).toHaveValue('');
  await expect(name).toHaveValue('书柜');
  await undo();
  await expect(name).toHaveValue(initialName);
  await redo();
  await redo();
  await expect(target).toHaveValue(passage.id);
  await openWindow.click();
  await expect(selection).toHaveValue('window_spot');
  await card.getByRole('button', { name: '在舞台编辑 书柜', exact: true }).click();
  await expect(selection).toHaveValue(addedId);
  await target.scrollIntoViewIfNeeded();
  await expect(target).toBeInViewport();
  await shot('connected');
  const saved = await save();
  const added = saved.hotspots.find(item => item.id === addedId);
  assert.ok(added && added.name === '书柜' && added.target === passage.id);
  assert.ok(Math.abs(added.x - .7) < .02 && Math.abs(added.y - .18) < .02);
  assert.ok(Math.abs(added.width - .22) < .02 && Math.abs(added.height - .61) < .02);
  assert.deepEqual(saved.hotspots[0], original.hotspots[0]);

  await selection.selectOption('window_spot');
  await expect(target).toHaveValue(original.cancel);
  await target.selectOption('');
  const detached = await save();
  assert.equal(detached.hotspots[0].target, undefined);
  assert.deepEqual(detached.transitions, original.transitions);
  await target.selectOption(passage.id);
  const reconnected = await save();
  assert.equal(reconnected.hotspots[0].target, passage.id);
  assert.deepEqual(reconnected.transitions, original.transitions);
  await remove.click();
  await expect(regions).toHaveCount(1);
  const deleted = await save();
  assert.deepEqual(deleted.transitions, { cancel: { mode: 'none' } });
  assert.deepEqual(deleted.hotspots, [added]);
  await undo();
  await expect(regions).toHaveCount(2);
  const restored = await save();
  assert.deepEqual(restored.hotspots, reconnected.hotspots);
  assert.deepEqual(restored.transitions, original.transitions);
  await selection.selectOption('window_spot');
  const binding = stage.getByLabel('点击对象', { exact: true });
  await binding.selectOption('stage:visual:clue');
  const bound = stage.locator('.interaction-hotspot[data-bound="true"]');
  await expect(bound).toHaveCount(1);
  await bound.press('ArrowRight');
  await bound.press('Control+ArrowUp');
  const withBinding = await save();
  assert.deepEqual(withBinding.hotspots[0], { ...restored.hotspots[0], objectTarget: { kind: 'visual', instanceId: 'clue' } });
  await binding.scrollIntoViewIfNeeded();
  await shot('object');
  await binding.selectOption('');
  assert.deepEqual((await save()).hotspots, restored.hotspots);
  const clickBinding = stage.locator('.interaction-blueprint');
  const clickGraph = fixture.project.blueprints.find(item => item.name === '记录纸条出现')!;
  const requiredGraph = fixture.project.blueprints.find(item => item.name === '指定线索名称')!;
  await expectConditions();
  await expect(character).toHaveValue('');
  await expect(showCondition).toBeEnabled();
  await clickBinding.locator('summary').click();
  const insertGraph = clickBinding.getByRole('button', { name: '插入蓝图', exact: true });
  const clickPicker = clickBinding.getByRole('combobox', { name: '选择互动蓝图', exact: true });
  const checkClickBinding = async (project: Project, createdGraph: BlueprintGraph) => {
    const interaction = interactionOf(project);
    const callId = interaction.hotspots.find(item => item.id === 'window_spot')?.target;
    const call = interactionBlueprintCall(project.nodes.find(item => item.id === callId));
    assert.ok(call && call.node.next === passage.id);
    assert.equal(call.graphId, createdGraph.id);
    assert.equal(call.action.inputs, undefined);
    assert.deepEqual(interaction.transitions, restored.transitions);
    await expect(selection).toHaveValue('window_spot');
    await expect(target).toHaveValue(call.node.id);
    await expect(clickBinding.locator('summary')).toContainText(createdGraph.name);
  };
  for (const value of [false, true]) {
    const regular = await exerciseStarter(clickBinding, clickPicker, { kind: 'flag', name: '已看路牌', value }, checkClickBinding);
    assert.equal(interactionOf(regular.saved).hotspots[0].condition, undefined);
    await expect(selection).toHaveValue('window_spot');
    await expect(target).toHaveValue(passage.id);
  }
  const access = flagComparison(accessFlag.id, accessFlag.initial);
  const exerciseOnce = async (scenario: 'once' | 'once-all') => {
    const combined = scenario === 'once-all';
    const prior = combined ? [access] : [];
    const checkOnce = async (project: Project, createdGraph: BlueprintGraph, createdVariable: Variable) => {
      await checkClickBinding(project, createdGraph);
      await expectConditions(...prior, flagComparison(createdVariable.id, false));
      await expect(character).toHaveValue(combined ? guide.id : '');
      await expect(conditionSummary).toContainText(`${createdVariable.name}等于关闭`);
    };
    const { saved, before, graph, variable } = await exerciseStarter(clickBinding, clickPicker,
      { kind: 'flag', name: '已查看纸条', value: true }, checkOnce, scenario);
    const unread = flagComparison(variable.id, false);
    const condition = combined ? { kind: 'all', conditions: [access, unread] } : unread;
    const hotspot = interactionOf(saved).hotspots[0];
    assert.deepEqual(interactionOf(saved).hotspots, [
      { ...interactionOf(before).hotspots[0], target: hotspot.target, condition }, added,
    ]);
    await expect(target).toHaveValue(passage.id);
    await expectConditions(...prior);
    await expect(character).toHaveValue(combined ? guide.id : '');
    await redo();
    await checkOnce(saved, graph, variable);
    assertStarterState(await saveProject(), saved);
    await captureConditions(`conditions-${scenario}`);
    return { before, hotspot, unread };
  };
  const single = await exerciseOnce('once');
  const reference = stage.getByRole('combobox', { name: '参考演出', exact: true });
  const automatic = await reference.inputValue();
  const satisfied = conditions.getByText('按参考剧情的状态，满足这条条件。', { exact: true });
  await expect(satisfied).toBeVisible();
  await reference.selectOption(passage.id);
  await expect(conditions.getByText('请在试玩的运行状态里核对实际值。', { exact: true })).toBeVisible();
  await reference.selectOption(automatic);
  await expect(satisfied).toBeVisible();
  await expect(page.locator('.workbench-save-state')).toHaveAttribute('data-unsaved', 'false');
  const editedCondition = flagComparison(single.unread.variableId, true);
  await conditionValue.selectOption('true');
  await expectConditions(editedCondition);
  await expect(conditionSummary).toContainText('已查看纸条等于开启');
  await expect(conditions.getByText('按参考剧情的状态，不满足这条条件。', { exact: true })).toBeVisible();
  const edited = await saveProject();
  assert.deepEqual(interactionOf(edited).hotspots, [{ ...single.hotspot, condition: editedCondition }, added]);
  await captureConditions('conditions-edited');
  await showCondition.uncheck();
  await expectConditions();
  await expect(conditionSummary).not.toContainText('已查看纸条');
  assert.deepEqual((await save()).hotspots, [{ ...restored.hotspots[0], target: single.hotspot.target }, added]);
  await captureConditions('conditions-cleared');
  await undo();
  await expectConditions(editedCondition);
  assertStarterState(await saveProject(), edited);
  await captureConditions('conditions-restored');
  await undo();
  await expectConditions(single.unread);
  await undo();
  await expectConditions();
  assertStarterState(await saveProject(), single.before);

  await character.selectOption(guide.id);
  await expect(conditionSummary).toContainText(guide.name);
  await showCondition.check();
  await expectConditions(access);
  assert.deepEqual((await save()).hotspots, [{ ...restored.hotspots[0], characterId: guide.id, condition: access }, added]);
  const combined = await exerciseOnce('once-all');
  await undo();
  await expectConditions(access);
  assertStarterState(await saveProject(), combined.before);
  await undo();
  await expectConditions();
  await expect(character).toHaveValue(guide.id);
  await undo();
  await expect(character).toHaveValue('');
  assertStarterState(await saveProject(), single.before);
  await conditionSummary.click();
  await expect(target).toHaveValue(passage.id);
  await clickPicker.selectOption(requiredGraph.id);
  await expect(insertGraph).toBeDisabled();
  await expect(clickBinding.getByRole('alert')).toContainText('线索名称');
  await clickBinding.getByLabel('单独设置线索名称').check();
  await clickBinding.getByLabel('线索名称', { exact: true }).fill('未提交的草稿');
  await expect(insertGraph).toBeEnabled();
  await clickPicker.selectOption(clickGraph.id);
  const clickAmount = clickBinding.getByLabel('线索增量', { exact: true });
  const clickUnlock = clickBinding.getByLabel('解锁图鉴', { exact: true });
  await clickBinding.getByLabel('单独设置线索增量').check();
  await clickAmount.fill('0');
  await clickBinding.getByLabel('单独设置解锁图鉴').check();
  await clickUnlock.selectOption('false');
  await expect(target).toHaveValue(passage.id);
  await insertGraph.click();
  await expect(clickBinding.locator('summary')).toContainText(clickGraph.name);
  const firstCallId = await target.inputValue();
  assert.notEqual(firstCallId, passage.id);
  await expect(clickAmount).toHaveValue('0');
  await expect(clickUnlock).toHaveValue('false');
  await clickAmount.fill('9');
  await clickBinding.getByRole('button', { name: '取消', exact: true }).click();
  await expect(clickAmount).toHaveValue('0');
  await selection.selectOption(addedId);
  await target.selectOption(firstCallId);
  await clickBinding.locator('summary').click();
  const separate = clickBinding.getByRole('button', { name: '为此区域单独设置' });
  await expect(clickBinding.getByRole('status')).toContainText('窗边');
  await expect(clickAmount).toHaveCount(0);
  await separate.click();
  await expect(clickAmount).toHaveValue('0');
  const secondCallId = await target.inputValue();
  assert.notEqual(firstCallId, secondCallId);
  await clickAmount.fill('6');
  await clickUnlock.selectOption('true');
  const applyInputs = clickBinding.getByRole('button', { name: '应用参数' });
  await applyInputs.click();
  await expect(applyInputs).toHaveCount(0);
  await clickBinding.scrollIntoViewIfNeeded();
  assert.ok(await clickBinding.evaluate(element => element.scrollWidth <= element.clientWidth + 1));
  await shot('click-inputs');
  const clickSaved = await saveProject();
  const calls = [firstCallId, secondCallId].map(id => {
    const node = clickSaved.nodes.find(item => item.id === id);
    assert.ok(node?.kind === 'passage' && node.next === passage.id);
    const action = node.lines[0].actions[0];
    assert.ok(action.kind === 'blueprint' && action.blueprintId === clickGraph.id);
    return action.inputs;
  });
  assert.deepEqual(calls, [{ amount: 0, unlock: false }, { amount: 6, unlock: true }]);
  assert.deepEqual(interactionOf(clickSaved).transitions, restored.transitions);
  await exerciseReplyAfterBlueprint(clickSaved, secondCallId);
  await expect(clickAmount).toHaveValue('6');
  await expect(selection).toHaveValue(addedId);
  await clickBinding.getByRole('button', { name: '全部恢复默认' }).click();
  await applyInputs.click();
  await expect(clickAmount).toBeDisabled();
  await expect(clickAmount).toHaveValue('11');
  await undo();
  await expect(clickAmount).toHaveValue('6');
  await undo();
  await expect(clickAmount).toHaveValue('0');
  await expect(clickUnlock).toHaveValue('false');
  await undo();
  await expect(target).toHaveValue(firstCallId);
  await expect(separate).toBeVisible();
  await redo();
  await expect(target).toHaveValue(secondCallId);
  await undo();
  await undo();
  await expect(target).toHaveValue(passage.id);
  await undo();
  assert.deepEqual((await save()).hotspots, restored.hotspots);
  await selection.selectOption('window_spot');
  await preview.getByRole('button', { name: '编辑舞台', exact: true }).click();
  await expect(target).toHaveCount(0);
  await expect(draw).toHaveCount(0);
  await expect(conditions).toHaveCount(0);
  await expect(reply).toHaveCount(0);
  await expect(regions).toHaveCount(2);
  await shot('readonly');
  await page.locator(`#line-${passage.lines[0].id} .dialogue-input`).click();
  const quick = page.getByRole('region', { name: '本句快捷操作' });
  const events = quick.getByRole('button', { name: '对象事件', exact: true });
  await events.click();
  const fields = quick.getByRole('group', { name: '对象事件设置', exact: true });
  const graph = fields.getByRole('combobox', { name: '执行蓝图', exact: true });
  const graphId = clickGraph.id;
  const row = page.locator(`#line-${passage.lines[0].id}`);
  const chip = row.getByRole('button', { name: /编辑显示文字.*对象事件：记录纸条出现/ });
  const paperOf = (project: Project) => {
    const owner = project.nodes.find(item => item.id === passage.id);
    assert.ok(owner?.kind === 'passage');
    const object = owner.lines[0].actions.find(item => item.kind === 'visual' && item.instanceId === 'clue');
    assert.ok(object?.kind === 'visual');
    return object;
  };
  const command = fields.getByRole('combobox', { name: '本句指令', exact: true }).locator('option:checked');
  const counterChip = row.getByRole('button', { name: /编辑显示文字.*对象事件：累计纸条次数/ });
  await expect(command).toContainText('纸条');
  await exerciseStarter(fields, graph, { kind: 'counter', name: '纸条次数', value: 3 }, async (project, createdGraph) => {
    const object = paperOf(project);
    assert.equal(object.afterBlueprintId, createdGraph.id);
    assert.equal(object.afterBlueprintInputs, undefined);
    await expect(graph).toHaveValue(createdGraph.id);
    await expect(counterChip).toBeVisible();
  });
  await expect(counterChip).toHaveCount(0);
  await expect(command).toContainText('纸条');
  await graph.selectOption(graphId);
  await expect(events).toContainText('· 1');
  await expect(graph).toHaveValue(graphId);
  await expect(chip).toBeVisible();
  await undo();
  await expect(graph).toHaveValue('');
  await expect(chip).toHaveCount(0);
  await redo();
  await expect(graph).toHaveValue(graphId);
  await expect(chip).toContainText('记录纸条出现');
  const inputs = fields.getByRole('group', { name: '本次参数', exact: true });
  const amount = inputs.getByLabel('线索增量', { exact: true });
  const unlock = inputs.getByLabel('解锁图鉴', { exact: true });
  const amountOverride = inputs.getByLabel('单独设置线索增量');
  await expect(amount).toBeDisabled();
  await expect(amount).toHaveValue('11');
  await amountOverride.check();
  await amount.fill('0');
  await amount.press('Tab');
  await expect(amount).toHaveValue('0');
  await inputs.getByLabel('单独设置解锁图鉴').check();
  await unlock.selectOption('false');
  await expect(amount).toHaveValue('0');
  await amountOverride.uncheck();
  await expect(amount).toHaveValue('11');
  await expect(unlock).toHaveValue('false');
  await undo();
  await expect(amount).toHaveValue('0');
  await inputs.getByRole('button', { name: '全部恢复默认' }).click();
  await expect(amount).toBeDisabled();
  await expect(unlock).toHaveValue('true');
  await undo();
  await expect(amount).toHaveValue('0');
  await expect(unlock).toHaveValue('false');
  await redo();
  await expect(unlock).toBeDisabled();
  await undo();
  const requiredId = requiredGraph.id;
  await graph.selectOption(requiredId);
  const confirmBinding = fields.getByRole('button', { name: '确认绑定' });
  await expect(confirmBinding).toBeDisabled();
  await expect(fields.getByRole('alert')).toContainText('线索名称');
  await expect(chip).toContainText('记录纸条出现');
  await fields.getByRole('button', { name: '取消', exact: true }).click();
  await expect(amount).toHaveValue('0');
  await graph.selectOption(requiredId);
  await inputs.getByLabel('单独设置线索名称').check();
  await inputs.getByLabel('线索名称', { exact: true }).fill('失而复得的信');
  await confirmBinding.click();
  await expect(row.getByRole('button', { name: /编辑显示文字.*对象事件：指定线索名称/ })).toBeVisible();
  await undo();
  await expect(graph).toHaveValue(graphId);
  await expect(unlock).toHaveValue('false');
  await chip.click();
  const editor = row.getByRole('region', { name: '编辑显示文字', exact: true });
  await editor.getByText('对象事件 · 记录纸条出现', { exact: true }).click();
  await expect(editor.getByRole('combobox', { name: '执行蓝图', exact: true })).toHaveValue(graphId);
  await expect(editor.getByLabel('线索增量', { exact: true })).toHaveValue('0');
  await editor.getByRole('textbox', { name: '对象文字', exact: true }).fill('窗边有一封信');
  const width = editor.getByLabel('对象宽度 %', { exact: true });
  await width.fill('32');
  await width.press('Tab');
  await expect(chip).toContainText('窗边有一封信');
  await chip.click();
  const note = preview.locator('[data-visual-text]').filter({ hasText: '窗边有一封信' });
  await expect(note).toBeVisible();
  assert.ok(await note.evaluate(element => element.scrollHeight <= element.clientHeight + 1 && element.scrollWidth <= element.clientWidth + 1));
  await fields.scrollIntoViewIfNeeded();
  assert.ok(await fields.evaluate(element => element.scrollWidth <= element.clientWidth + 1));
  assert.ok(await quick.locator('.module-play-passage').evaluate(button => {
    const first = button.parentElement!.querySelector('button')!;
    return Math.abs(button.getBoundingClientRect().top - first.getBoundingClientRect().top) < 10;
  }));
  await shot('automatic');
  const readBinding = async () => {
    const saved = await saveProject();
    interactionOf(saved);
    const object = paperOf(saved);
    assert.ok(saved.blueprints.some(item => item.id === graphId));
    assert.equal(object.text, '窗边有一封信');
    assert.equal(object.width, .32);
    assert.equal(saved.schemaVersion, 52);
    assert.deepEqual(object.afterBlueprintInputs, object.afterBlueprintId === graphId ? { amount: 0, unlock: false } : undefined);
    return object.afterBlueprintId;
  };
  assert.equal(await readBinding(), graphId);
  await chip.click({ modifiers: ['Control'] });
  await expect(page.locator('.generic-blueprint-workspace:visible')).toBeVisible();
  await openStoryMode(page, 'script');
  await row.locator('.dialogue-input').click();
  if (await events.getAttribute('aria-expanded') !== 'true') await events.click();
  await fields.getByRole('button', { name: '解除绑定' }).click();
  await expect(graph).toHaveValue('');
  await expect(chip).toHaveCount(0);
  assert.equal(await readBinding(), undefined);
  await fields.getByRole('button', { name: '新建并绑定蓝图' }).click();
  await expect(page.locator('.generic-blueprint-workspace:visible')).toBeVisible();
  await openStoryMode(page, 'script');
  await page.locator(`#line-${passage.lines[0].id} .dialogue-input`).click();
  if (await events.getAttribute('aria-expanded') !== 'true') await events.click();
  const created = await readBinding();
  assert.ok(created && created !== graphId);
  await expect(graph).toHaveValue(created);
}

async function run(theme: AuthorUiTheme) {
  const fixture = await saveAuthorUiFixture(path.join(scratch, theme), '互动区域', prepare);
  const display = { width: theme === 'codexDark' ? 1440 : 1210, height: 900, theme, scale: 1 };
  const record: AuthorUiProcess = { normalCloseRequested: false, closeObserved: false, fallback: false };
  records.push(record);
  const app = await launchAuthorUiElectron(root, fixture, display, record);
  const errors: string[] = [];
  try {
    app.context().on('weberror', event => errors.push(event.error().message));
    const page = await app.firstWindow();
    await readyAuthorUiWindow(app, page, root, fixture, display, record);
    await exercise(page, fixture, async name => {
      const { png } = await captureAuthorUiPage(app, page, page, root, fixture);
      await fs.writeFile(path.join(output, `${theme}-${name}.png`), png, { flag: 'wx' });
    });
    assert.deepEqual(errors, []);
  } finally {
    await closeAuthorUiElectron(app, record);
  }
}

const environment = new Map<string, string | undefined>();
try {
  for (const key of ['APPDATA', 'LOCALAPPDATA', 'USERPROFILE', 'HOME', 'TEMP', 'TMP', 'TMPDIR']) {
    environment.set(key, process.env[key]);
    const directory = path.join(scratch, key);
    await fs.mkdir(directory, { recursive: true });
    process.env[key] = directory;
  }
  await run('codexDark');
  await run('codexLight');
  console.log('互动舞台验收完成，请检查截图', output);
} finally {
  for (const [key, value] of environment) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  assert.ok(records.every(record => !record.pid || record.closeObserved), '隔离进程尚未退出，保留临时目录。');
  assert.equal(await fs.realpath(output), output);
  const cleanup = await cleanVerificationDirectories(output, ['scratch']);
  assert.deepEqual(cleanup.errors, []);
}
