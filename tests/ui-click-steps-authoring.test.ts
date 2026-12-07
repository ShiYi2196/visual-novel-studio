import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, blueprintPin, connectBlueprintPins, createBlueprintGraph } from '../src/core/blueprint';
import { evaluateBlueprintChoice } from '../src/core/blueprint-choice';
import { connectPageToButton, createCustomUiPage, createPageCall, pageButtonProject, removeCustomUiPage, uiPageUsages } from '../src/core/game-flow';
import { createProject, projectSchema, type Project, type UiClickPlan, type UiClickStep, type UiComponent, type UiValueStack } from '../src/core/model';
import { mutateProject } from '../src/core/project-mutation';
import { uiInteractionProjectFormat } from '../src/core/project-format';
import { createUiActionModule } from '../src/core/ui-action-module';
import { ensureUiClickPlan, removeUiButtonClickPlan, saveUiClickPlanPreset, setUiButtonClickPlanEnabled, uiClickLiteral, updateUiButtonClickPlan, updateUiClickPlanPreset } from '../src/core/ui-click-steps-authoring';
import { convertUiClickStepsToBlueprint, uiClickStepsBlueprintProblem } from '../src/core/ui-click-steps-blueprint';
import { uiClickPlanComponentProblems, uiClickPlanLibraryProblems, uiClickPlanProblems } from '../src/core/ui-click-steps-validation';
import { findUiClickPlan, uiButtonClickPlan, uiClickStepOutputsBefore } from '../src/core/ui-click-steps';
import { uiClickExecutionSteps } from '../src/core/ui-component-click-order';
import { createUiEventGraph, ensureUiClickEvent, uiPageComponents } from '../src/core/ui-logic';
import { previewUiLogic, type UiPreviewEvent } from '../src/core/ui-logic-preview';
import { uiPageOpeningPresets } from '../src/core/ui-page-opening';
import { setUiFlowTarget, uiPageFlowEvents } from '../src/core/ui-page-flow';
import { evaluateUiValueStack } from '../src/core/ui-value-source';

const main = 'ui:main', buttonId = 'click_button';
const number = (value: number) => uiClickLiteral('number', value);
const prior = (stepId: string, outputId = 'value', type: UiValueStack['type'] = 'number'): UiValueStack => ({ version: 1, type, base: { kind: 'stepOutput', stepId, outputId } });
const write = (id: string, value = number(5), variableId = 'score'): Extract<UiClickStep, { kind: 'setVariable' }> => ({ id, kind: 'setVariable', variableId, value });

function button(id = buttonId, fields: Partial<UiComponent> = {}): UiComponent {
  return { id, kind: 'button', page: 'main', text: '付款', x: .15, y: .25, width: .3, height: .12, ...fields };
}

function fixture() {
  const project = createProject('点击步骤事务');
  project.ui.components = [button(buttonId, { action: 'start' })];
  project.variables.push({ id: 'score', name: '积分', type: 'number', initial: 0, persistent: false }, { id: 'seen', name: '正在快进', type: 'boolean', initial: false, source: 'skipping', persistent: false });
  return project;
}

function dialogPage(project: Project) {
  const page = createCustomUiPage(project, '选择购买方案');
  page.opening = uiPageOpeningPresets.dialog.value;
  (project.ui.pageInterfaces ??= {})[page.id] = { version: 1, inputs: [], outputs: [blueprintPin('price', '价格', 'output', 'number', 0) as NonNullable<Project['ui']['pageInterfaces']>[string]['outputs'][number]],
    dialogActions: [{ id: 'buy', label: '购买', role: 'accept' }, { id: 'later', label: '以后再说' }, { id: 'leave', label: '离开', role: 'cancel' }] };
  return page;
}

const attachment = (project: Project, id = buttonId) => uiButtonClickPlan(project.ui, uiPageComponents(project, main).find(component => component.id === id)!);
const flow = (project: Project) => uiPageFlowEvents(project, main).find(event => event.componentId === buttonId)!;

test('主操作显式接管，不改三个原事件、外层确认或点击模式；停用不回退，移除才恢复', () => {
  const project = fixture();
  const before = createBlueprintGraph('ui', '前置'), callback = createBlueprintGraph('ui', '回调');
  project.blueprints.push(before, callback);
  const pageGraph = createUiEventGraph(project, main, '标题'); ensureUiClickEvent(project, pageGraph, buttonId, main);
  const original = project.ui.components[0];
  original.events = { beforeClick: before.id, onClick: callback.id };
  original.confirmBeforeClick = { inputs: { message: '确认吗？' } };
  const snapshot = structuredClone(project);
  const adopted = mutateProject(project, draft => { ensureUiClickPlan(draft, main, buttonId, 'primary'); });
  assert.deepEqual(project, snapshot);
  assert.equal(adopted.schemaVersion, uiInteractionProjectFormat);
  assert.deepEqual(attachment(adopted)?.plan?.steps.map(step => step.kind === 'builtin' && step.action), ['start']);
  assert.deepEqual(adopted.ui.components[0].events, original.events);
  assert.deepEqual(adopted.ui.components[0].confirmBeforeClick, original.confirmBeforeClick);
  assert.deepEqual(uiClickExecutionSteps(adopted, main, buttonId).map(step => step.source), ['beforeClick', 'event', 'callback', 'clickPlan']);
  assert.equal(flow(adopted).editable, false);
  setUiButtonClickPlanEnabled(adopted, main, buttonId, false);
  assert.match(uiClickExecutionSteps(adopted, main, buttonId).at(-1)!.inactive!, /原主操作不会自动恢复/);
  assert.ok(!flow(adopted).routes.some(route => route.target.kind === 'system' && route.target.action === 'start'));
  assert.throws(() => setUiFlowTarget(adopted, main, 'button:' + buttonId, { kind: 'system', action: 'quit' }), /步骤/);
  assert.ok(removeUiButtonClickPlan(adopted, main, buttonId));
  assert.equal(attachment(adopted), undefined);
  assert.deepEqual(adopted.ui.components[0], original);
  assert.equal(adopted.ui.clickPlans, undefined);
  assert.equal(uiClickExecutionSteps(adopted, main, buttonId).at(-1)?.source, 'action');
});

test('受控制器或祖先锁定的按钮以及不能迁移的旧调用均原样保留', () => {
  const project = fixture(), control = button('control', { kind: 'panel', objectRoot: true, editor: { locked: true } });
  project.ui.components.push(control);
  project.ui.components[0].objectId = control.id;
  const locked = structuredClone(project);
  assert.throws(() => ensureUiClickPlan(project, main, buttonId), /锁定/);
  assert.deepEqual(project, locked);
  delete control.editor;
  control.controller = { version: 1, routes: [{ kind: 'action', targetId: buttonId, action: 'quit' }] };
  assert.throws(() => ensureUiClickPlan(project, main, buttonId), /控制器/);
  delete control.controller;
  const page = createCustomUiPage(project, '旧页面');
  const wrapper = createPageCall(project, page.id);
  Object.assign(project.ui.components[0], { action: 'blueprint', blueprintId: wrapper.id });
  const oldCall = structuredClone(project);
  assert.throws(() => ensureUiClickPlan(project, main, buttonId), /无损/);
  assert.deepEqual(project, oldCall);
  assert.deepEqual(ensureUiClickPlan(project, main, buttonId, 'empty').steps, []);
  assert.equal(project.ui.components[0].blueprintId, wrapper.id);
});

test('普通变量可写、游戏数据只读；前序类型、分支与端口不存在时定位到具体路径', () => {
  const project = fixture(), page = dialogPage(project);
  const branch: UiClickStep = { id: 'choose', kind: 'dialog', pageId: page.id, branches: [
    { value: 'buy', steps: [write('inner', prior('choose', 'price')), write('inner_next', prior('inner'))] },
    { value: 'leave', steps: [{ id: 'abort', kind: 'stop' }] },
  ] };
  const plan: UiClickPlan = { version: 1, id: 'shop', name: '商店', steps: [write('first'), branch, write('last', prior('first'))] };
  assert.deepEqual(uiClickPlanProblems(project, plan, { pageId: main }), []);
  assert.deepEqual(uiClickStepOutputsBefore(project, plan, 'inner_next').map(port => `${port.stepId}/${port.output.id}`), ['first/value', 'choose/actionId', 'choose/reason', 'choose/price', 'inner/value']);
  assert.ok(!uiClickStepOutputsBefore(project, plan, 'last').some(port => port.stepId === 'inner'));
  const invalid = { ...plan, steps: [...plan.steps, write('bad_port', prior('choose', 'unknown')), write('write_game', uiClickLiteral('boolean', false), 'seen'), write('wrong_type', uiClickLiteral('string', '5'))] };
  const problems = uiClickPlanProblems(project, invalid, { pageId: main });
  assert.deepEqual(problems.map(problem => [problem.stepId, problem.path]), [
    ['bad_port', ['steps', 3, 'value']], ['write_game', ['steps', 4, 'variableId']], ['wrong_type', ['steps', 5, 'value']],
  ]);
  assert.match(problems[1].message, /只能读取/);
  const privatePlan = updateUiButtonClickPlan(project, main, buttonId, draft => { draft.steps = invalid.steps; });
  assert.equal(uiClickPlanComponentProblems(project, main, project.ui.components[0])[0].planId, privatePlan.id);
  assert.equal(uiClickPlanLibraryProblems(project)[0].planId, privatePlan.id);
});

test('点击步骤模板的静态和运行时校验都拒绝结构化插值', () => {
  const project = fixture();
  const value: UiValueStack = { version: 1, type: 'string', base: { kind: 'template', parts: ['数量：', { kind: 'planInput', inputId: 'count' }] } };
  const plan: UiClickPlan = { version: 1, id: 'text', name: '生成说明', inputs: [{ id: 'count', name: '数量', type: 'list' }],
    steps: [], outputs: [{ id: 'caption', name: '说明', type: 'string', value }] };
  for (const [type, input] of [['list', [1]], ['uiTransform', { x: .1 }]] as const) {
    plan.inputs![0].type = type;
    assert.deepEqual(uiClickPlanProblems(project, plan).map(issue => issue.path), [['outputs', 0, 'value']]);
    assert.match(uiClickPlanProblems(project, plan)[0].message, /文字模板/);
    assert.throws(() => evaluateUiValueStack(project, value, { planInputs: { count: structuredClone(input) } }), /文字模板/);
  }
  plan.inputs![0].type = 'number';
  assert.deepEqual(uiClickPlanProblems(project, plan), []);
  assert.equal(evaluateUiValueStack(project, value, { planInputs: { count: 1 } }), '数量：1');
});

test('继承方案编辑生成私有副本；预设更新显式影响调用者且拒绝破坏端口', () => {
  const project = fixture(), adopted = updateUiButtonClickPlan(project, main, buttonId, plan => { plan.steps.push(write('first')); });
  const preset = saveUiClickPlanPreset(project, adopted, '付款预设');
  assert.ok(preset.reusable);
  assert.notEqual(preset.id, adopted.id);
  adopted.steps.push({ id: 'run', kind: 'plan', planId: preset.id });
  project.ui.instances = [{ id: 'night', name: '夜间方案', components: [] }];
  project.ui.activeInstanceId = 'night';
  const night = updateUiButtonClickPlan(project, main, buttonId, plan => { plan.steps.push(write('at_night')); }, adopted.id);
  assert.notEqual(night.id, adopted.id);
  assert.equal(attachment(project)?.planId, night.id);
  assert.equal(attachment({ ...project, ui: { ...project.ui, activeInstanceId: undefined } })?.planId, adopted.id);
  const before = structuredClone(project);
  assert.throws(() => updateUiClickPlanPreset(project, preset.id, plan => { plan.name = '全部改名'; }), /确认更新/);
  assert.throws(() => updateUiClickPlanPreset(project, preset.id, plan => { plan.inputs = [{ id: 'price', name: '必填价格', type: 'number' }]; }, true), /缺少必填/);
  assert.deepEqual(project, before);
  assert.equal(updateUiClickPlanPreset(project, preset.id, plan => { plan.name = '全部改名'; }, true).name, '全部改名');
  assert.equal(findUiClickPlan(project.ui, preset.id)?.steps[0].id, 'first');
});

test('转图产生真实执行线、参数读取和弹窗结果分支，保留原点击入口与撤销快照', () => {
  const project = fixture(), page = dialogPage(project);
  const callback = createBlueprintGraph('ui', '原点击回调'); project.blueprints.push(callback);
  project.variables.push({ id: 'ready', name: '允许购买', type: 'boolean', initial: true, persistent: false });
  project.ui.components[0].events = { onClick: callback.id };
  updateUiButtonClickPlan(project, main, buttonId, plan => { plan.steps = [
    { id: 'source', kind: 'condition', condition: { version: 1, type: 'boolean', base: { kind: 'variable', variableId: 'ready' } } },
    { id: 'choose', kind: 'dialog', pageId: page.id, branches: [{ value: 'buy', steps: [write('purchase', prior('choose', 'price'))] }, { value: 'leave', steps: [{ id: 'stop', kind: 'stop' }] }] },
    write('done', number(42)),
  ]; });
  assert.equal(uiClickStepsBlueprintProblem(project, main, buttonId), undefined);
  const original = structuredClone(project);
  let graphId = '';
  const next = mutateProject(project, draft => { graphId = convertUiClickStepsToBlueprint(draft, main, buttonId).graphId; });
  assert.deepEqual(project, original);
  assert.equal(attachment(next), undefined);
  assert.deepEqual(next.ui.components[0].events, { onClick: callback.id });
  assert.equal(next.ui.components[0].blueprintId, graphId);
  const graph = next.blueprints.find(graph => graph.id === graphId)!;
  assert.deepEqual(graph.nodes.map(node => node.type), ['event', 'getVariable', 'branch', 'openDataDialog', 'selectByKey', 'branch', 'switchValue', 'setVariable', 'return', 'setVariable']);
  assert.ok(graph.links.some(link => graph.nodes.find(node => node.id === link.fromNodeId)?.type === 'openDataDialog' && link.fromPinId === 'out_price' && link.toPinId === 'value'));
  const [dialog, check, gate, choose] = graph.nodes.slice(3, 7);
  assert.ok(graph.links.some(link => link.fromNodeId === dialog.id && link.fromPinId === 'reason' && link.toNodeId === check.id && link.toPinId === 'key'));
  assert.ok(graph.links.some(link => link.fromNodeId === check.id && link.fromPinId === 'result' && link.toNodeId === gate.id && link.toPinId === 'condition'));
  assert.ok(graph.links.some(link => link.fromNodeId === gate.id && link.fromPinId === 'true' && link.toNodeId === choose.id && link.toPinId === 'exec_in'));
  for (const [reason, expected] of [['completed', true], ['cancelled', true], ['parentClosed', false], ['navigated', false]] as const) {
    const result = evaluateBlueprintChoice(check, pin => pin === 'key' ? reason : check.properties[pin]);
    assert.equal(result.ok && result.value, expected);
  }
  assert.equal(next.ui.clickPlans, undefined);
  assert.equal(projectSchema.safeParse(next).success, true);
});

test('转图保留前序动态结果的取值时点，不会在变量改变后重新读取来源', () => {
  const project = fixture();
  project.ui.pages = { ...project.ui.pages, main: { layout: 'custom' } };
  project.variables.push({ id: 'ready', name: '允许记录', type: 'boolean', initial: true, persistent: false },
    { id: 'record', name: '记录的条件', type: 'boolean', initial: false, persistent: false },
    { id: 'stored', name: '记录的数值', type: 'number', initial: 0, persistent: false });
  updateUiButtonClickPlan(project, main, buttonId, plan => { plan.steps = [
    { id: 'ready_check', kind: 'condition', condition: { version: 1, type: 'boolean', base: { kind: 'variable', variableId: 'ready' } } },
    write('capture_score', { version: 1, type: 'number', base: { kind: 'select', condition: { kind: 'variable', variableId: 'ready' },
      whenTrue: { kind: 'variable', variableId: 'score' }, whenFalse: { kind: 'literal', value: -1 } } }, 'stored'),
    write('clear_ready', uiClickLiteral('boolean', false), 'ready'), write('change_score', number(99)),
    write('record_ready', prior('ready_check', 'value', 'boolean'), 'record'), write('record_score', prior('capture_score'), 'stored'),
  ]; });
  const converted = mutateProject(project, draft => { convertUiClickStepsToBlueprint(draft, main, buttonId); });
  assert.deepEqual(converted.blueprints[0].localVariables?.map(variable => variable.type), ['boolean', 'number']);
  assert.ok(converted.blueprints[0].nodes.some(node => node.type === 'select'));
  assert.equal(converted.ui.clickPlans, undefined);
  for (const source of [project, converted]) {
    const result = previewUiLogic(source, source.ui.components, main, { score: 12 }, [{ kind: 'click', componentId: buttonId }], { host: 'title', timed: true });
    assert.deepEqual([result.variables.ready, result.variables.record, result.variables.score, result.variables.stored], [false, true, 99, 12]);
    assert.equal(result.incomplete, false);
  }
});

test('直线弹窗转图只在正常完成且匹配所选动作时放行', () => {
  const project = fixture(), page = dialogPage(project);
  updateUiButtonClickPlan(project, main, buttonId, plan => { plan.steps = [{ id: 'choose', kind: 'dialog', pageId: page.id, passActionId: 'later' }, write('done')]; });
  const converted = convertUiClickStepsToBlueprint(project, main, buttonId);
  const graph = project.blueprints.find(graph => graph.id === converted.graphId)!;
  const check = graph.nodes.find(node => node.type === 'selectByKey')!, choose = graph.nodes.find(node => node.type === 'switchValue')!;
  for (const [reason, expected] of [['completed', true], ['cancelled', false], ['parentClosed', false]] as const) {
    const result = evaluateBlueprintChoice(check, pin => pin === 'key' ? reason : check.properties[pin]);
    assert.equal(result.ok && result.value, expected);
  }
  assert.deepEqual(JSON.parse(String(choose.properties.cases)).map((choice: { key: string }) => choice.key), ['later']);
  assert.ok(!graph.links.some(link => link.fromNodeId === choose.id && link.fromPinId === 'default'));
});

test('转图前后的弹窗完成、取消和过期按钮实例在预演中行为一致', () => {
  const project = fixture(), page = dialogPage(project);
  project.ui.pages = { ...project.ui.pages, main: { layout: 'custom' } };
  project.variables.push({ id: 'ready', name: '允许点击', type: 'boolean', initial: true, persistent: false });
  project.ui.components[0].enabledWhen = { kind: 'compare', variableId: 'ready', operator: 'eq', value: true };
  const acceptId = 'accept_choice', cancelId = 'cancel_choice';
  page.components.push(button(acceptId, { page: 'custom', action: 'confirmYes' }), button(cancelId, { page: 'custom', y: .6, action: 'confirmNo' }));
  project.ui.pageInterfaces![page.id].outputs[0].defaultValue = -1;
  updateUiButtonClickPlan(project, page.id, acceptId, plan => {
    plan.steps.push({ id: 'finish', kind: 'finishDialog', actionId: 'buy', outputs: { price: number(19) } });
  });
  updateUiButtonClickPlan(project, main, buttonId, plan => {
    plan.steps = [{ id: 'ask', kind: 'dialog', pageId: page.id, branches: [
      { value: 'buy', steps: [write('report_price', prior('ask', 'price'))] },
      { value: 'leave', steps: [write('report_cancel', prior('ask', 'price'))] },
    ] }];
  });
  const converted = mutateProject(project, draft => { convertUiClickStepsToBlueprint(draft, main, buttonId); });
  for (const source of [project, converted]) {
    const open: UiPreviewEvent = { kind: 'click', componentId: buttonId };
    const view = (...events: UiPreviewEvent[]) => previewUiLogic(source, source.ui.components, main, {}, [open, ...events], { host: 'title', timed: true });
    const top = view().layers.at(-1)!;
    assert.equal(top.pageId, page.id);
    const accept: UiPreviewEvent = { kind: 'click', componentId: acceptId, pageInstance: top.instance };
    const cancel: UiPreviewEvent = { kind: 'click', componentId: cancelId, pageInstance: top.instance };
    const accepted = view(accept, accept);
    assert.equal(accepted.variables.score, 19);
    assert.deepEqual(accepted.pageResults.map(result => [result.actionId, result.reason]), [['buy', 'completed']]);
    assert.equal(accepted.incomplete, false);
    const cancelled = view(cancel);
    assert.equal(cancelled.variables.score, -1);
    assert.deepEqual(cancelled.pageResults.map(result => [result.actionId, result.reason]), [['leave', 'cancelled']]);
    assert.equal(cancelled.incomplete, false);
    const stale = view({ kind: 'parameter', id: 'ready', value: false }, { kind: 'parameter', id: 'ready', value: true }, accept);
    assert.equal(stale.variables.score, 0);
    assert.deepEqual(stale.pageResults.map(result => result.reason), ['parentClosed']);
  }
});

test('未声明取消角色时，兼容取消标识也只能用于分支，不能作为直线放行', () => {
  const project = fixture(), page = dialogPage(project);
  project.ui.pageInterfaces![page.id].dialogActions = [{ id: 'buy', label: '购买', role: 'accept' }, { id: 'cancel', label: '返回' }];
  const plan = updateUiButtonClickPlan(project, main, buttonId, draft => { draft.steps = [{ id: 'choose', kind: 'dialog', pageId: page.id, passActionId: 'cancel' }, { id: 'quit', kind: 'builtin', action: 'quit' }]; });
  assert.deepEqual(uiClickPlanProblems(project, plan).map(issue => issue.path), [['steps', 0, 'passActionId']]);
  assert.ok(!flow(project).routes.some(route => route.target.kind === 'system'));
  updateUiButtonClickPlan(project, main, buttonId, draft => {
    draft.steps[0] = { id: 'choose', kind: 'dialog', pageId: page.id, branches: [{ value: 'cancel', steps: [] }] };
  });
  assert.deepEqual(uiClickPlanComponentProblems(project, main, project.ui.components[0]), []);
  assert.ok(flow(project).routes.some(route => route.target.kind === 'system' && route.target.action === 'quit'));
});

test('动作模块的放行协议不能无损展开，转图不会生成隐藏步骤预设', () => {
  const project = fixture(), graphId = createUiActionModule(project, 'blueprint');
  const module = project.blueprints.find(graph => graph.id === graphId)!;
  module.exposedOutputs.push(blueprintPin('price', '价格', 'output', 'number'));
  updateUiButtonClickPlan(project, main, buttonId, plan => { plan.steps = [{ id: 'module', kind: 'module', graphId }, write('record', prior('module', 'price'))]; });
  const snapshot = structuredClone(project);
  assert.match(uiClickStepsBlueprintProblem(project, main, buttonId)!, /调用动作模块.*中止协议/);
  assert.throws(() => convertUiClickStepsToBlueprint(project, main, buttonId), /调用动作模块.*中止协议/);
  assert.deepEqual(project, snapshot);
  updateUiButtonClickPlan(project, main, buttonId, plan => { plan.steps.pop(); });
  const unused = structuredClone(project);
  assert.throws(() => convertUiClickStepsToBlueprint(project, main, buttonId), /调用动作模块.*中止协议/);
  assert.deepEqual(project, unused);
});

test('没有可等价展开的动态来源时，转图保留原值规则和步骤', () => {
  const project = fixture();
  updateUiButtonClickPlan(project, main, buttonId, draft => { draft.steps = [write('calculate', {
    version: 1, type: 'number', base: { kind: 'literal', value: 5 }, modifiers: [{ id: 'add', kind: 'number', operation: 'add', value: 2 }],
  })]; });
  assert.deepEqual(uiClickPlanComponentProblems(project, main, project.ui.components[0]), []);
  const snapshot = structuredClone(project);
  assert.match(uiClickStepsBlueprintProblem(project, main, buttonId)!, /动态来源或叠加无损展开/);
  assert.throws(() => convertUiClickStepsToBlueprint(project, main, buttonId), /动态来源或叠加无损展开/);
  assert.deepEqual(project, snapshot);
});

test('转图拒绝等待动画或直接写入原按钮的启用条件，不丢失任何步骤', () => {
  const project = fixture();
  const plan = updateUiButtonClickPlan(project, main, buttonId, draft => { draft.steps = [
    { id: 'animate', kind: 'animation', presetId: 'builtin_fade_in', wait: true }, write('done'),
  ]; });
  let snapshot = structuredClone(project);
  assert.throws(() => convertUiClickStepsToBlueprint(project, main, buttonId), /等待动画.*存活检查/);
  assert.deepEqual(project, snapshot);

  project.ui.components[0].enabledWhen = { kind: 'compare', variableId: 'score', operator: 'eq', value: 0 };
  updateUiButtonClickPlan(project, main, buttonId, draft => { draft.steps.shift(); }, plan.id);
  snapshot = structuredClone(project);
  assert.throws(() => convertUiClickStepsToBlueprint(project, main, buttonId), /可用状态.*存活检查/);
  assert.deepEqual(project, snapshot);
});

test('流程只读投影保留前置页面、已声明的弹窗分支和可复用预设；中止后无出口', () => {
  const project = fixture(), popup = dialogPage(project), before = createCustomUiPage(project, '原页面接入');
  project.ui.components[0].events = { beforeClick: createPageCall(project, before.id).id };
  const child = saveUiClickPlanPreset(project, { version: 1, id: 'child', name: '读取存档', steps: [{ id: 'load', kind: 'builtin', action: 'load' }] }, '打开读取页');
  const existing = ensureUiClickPlan(project, main, buttonId, 'empty');
  existing.steps = [{ id: 'pick', kind: 'dialog', pageId: popup.id, branches: [
    { value: 'buy', steps: [{ id: 'invoke', kind: 'plan', planId: child.id }] }, { value: 'leave', steps: [{ id: 'halt', kind: 'stop' }, { id: 'unreachable', kind: 'builtin', action: 'quit' }] },
  ] }];
  const original = structuredClone(project), event = flow(project);
  assert.equal(event.editable, false);
  assert.deepEqual(event.routes.map(route => route.target), [
    { kind: 'page', pageId: before.id, saveMode: 'load' }, { kind: 'page', pageId: popup.id }, { kind: 'page', pageId: 'ui:save', saveMode: 'load' },
  ]);
  assert.match(event.routes.at(-1)?.paths?.[0].steps.map(step => step.label).join(' ') ?? '', /购买/);
  assert.deepEqual(project, original);
});

test('派生方案继承点击步骤时，主操作不可替换，前置接入只修改选中方案', () => {
  const project = fixture(), page = createCustomUiPage(project, '新前置入口');
  const plan = updateUiButtonClickPlan(project, main, buttonId, draft => { draft.steps = [write('first')]; });
  setUiButtonClickPlanEnabled(project, main, buttonId, false);
  project.ui.instances = [{ id: 'night', name: '夜间方案', baseUiId: 'base', components: [] }];
  const original = structuredClone(project);
  assert.throws(() => connectPageToButton(project, page.id, main, buttonId, 'replace', true, undefined, 'night'), /主操作由点击步骤管理/);
  assert.deepEqual(project, original);

  const graph = connectPageToButton(project, page.id, main, buttonId, 'append', true, undefined, 'night');
  assert.deepEqual(project.ui.components, original.ui.components);
  assert.deepEqual(project.ui.clickPlans, original.ui.clickPlans);
  assert.equal(project.ui.activeInstanceId, original.ui.activeInstanceId);
  const night = pageButtonProject(project, 'night');
  assert.equal(uiPageComponents(night, main).find(component => component.id === buttonId)?.events?.beforeClick, graph.id);
  assert.equal(attachment(night)?.planId, plan.id);
  assert.equal(attachment(night)?.mount.enabled, false);
  assert.deepEqual(uiPageUsages(project, page.id).filter(use => use.componentId === buttonId).map(use => [use.instanceId, use.graphId, use.inactive]), [['night', graph.id, true]]);
  assert.throws(() => connectPageToButton(project, page.id, main, buttonId, 'append', true, undefined, 'night'), /已经接入/);
});

test('直接弹窗与步骤预设分别定位到两个按钮，转图仍保留定位且不计入旧主操作', () => {
  const project = fixture(), popup = dialogPage(project), oldTarget = createCustomUiPage(project, '被接管的旧页面');
  const before = createCustomUiPage(project, '保留的前置页面'), second = 'second_button';
  project.ui.components[0].action = 'load';
  project.ui.components[0].events = { beforeClick: createPageCall(project, before.id).id };
  project.ui.components.push(button(second, { action: 'blueprint', blueprintId: createPageCall(project, oldTarget.id).id }));
  const open: Extract<UiClickStep, { kind: 'dialog' }> = { id: 'pick', kind: 'dialog', pageId: popup.id };
  const preset = saveUiClickPlanPreset(project, { version: 1, id: 'shared', name: '选择方案', steps: [open] }, '共享弹窗步骤');
  updateUiButtonClickPlan(project, main, buttonId, plan => { plan.steps = [open]; });
  ensureUiClickPlan(project, main, second, 'empty').steps = [{ id: 'shared', kind: 'plan', planId: preset.id }];
  project.ui.instances = [{ id: 'night', name: '夜间方案', baseUiId: 'base', components: [] }];
  const positions = () => uiPageUsages(project, popup.id).filter(use => use.componentId && !use.reference);
  const expected = [['base', buttonId, false], ['base', second, false], ['night', buttonId, true], ['night', second, true]];
  assert.deepEqual(positions().map(use => [use.instanceId, use.componentId, use.inactive]), expected);
  assert.ok(!uiPageUsages(project, 'ui:save').some(use => use.componentId === buttonId));
  assert.ok(!uiPageUsages(project, oldTarget.id).some(use => use.componentId === second));
  assert.ok(uiPageUsages(project, before.id).some(use => use.componentId === buttonId && !use.reference));
  assert.throws(() => connectPageToButton(project, popup.id, main, second, 'append'), /已经接入/);

  const direct = convertUiClickStepsToBlueprint(project, main, buttonId), shared = convertUiClickStepsToBlueprint(project, main, second);
  assert.deepEqual(positions().map(use => [use.instanceId, use.componentId, use.inactive]), expected);
  assert.deepEqual(positions().map(use => use.graphId), [direct.graphId, shared.graphId, direct.graphId, shared.graphId]);
  assert.deepEqual(project.ui.clickPlans, [preset]);
  assert.ok(project.blueprints.find(graph => graph.id === shared.graphId)?.nodes.some(node => node.type === 'openDataDialog'));
  assert.ok(!project.blueprints.find(graph => graph.id === shared.graphId)?.nodes.some(node => node.type === 'runClickPlan'));
  assert.ok(uiPageUsages(project, popup.id).some(use => use.reference && use.graphId === direct.graphId && use.nodeId));
});

test('停用、不可达和孤立的弹窗仅为引用，保留删除保护但不阻止追加接入', () => {
  const project = fixture(), disabled = dialogPage(project), unreachable = dialogPage(project), detached = dialogPage(project);
  updateUiButtonClickPlan(project, main, buttonId, plan => { plan.steps = [
    { id: 'disabled', kind: 'dialog', pageId: disabled.id, enabled: false },
    { id: 'stop', kind: 'stop' },
    { id: 'unreachable', kind: 'dialog', pageId: unreachable.id },
  ]; });
  const graph = createBlueprintGraph('function', '未连接的弹窗');
  const orphan = blueprintNodeDefaults('openDataDialog'); orphan.properties.pageId = detached.id; graph.nodes.push(orphan); project.blueprints.push(graph);
  const original = structuredClone(project);
  for (const page of [disabled, unreachable, detached]) {
    const uses = uiPageUsages(project, page.id);
    assert.equal(uses.length, 1);
    assert.ok(uses.every(use => use.reference && !use.componentId));
    assert.throws(() => removeCustomUiPage(project, page.id), page === detached ? /打开数据弹窗/ : /点击步骤/);
    assert.deepEqual(project, original);
  }
  const gate = connectPageToButton(project, unreachable.id, main, buttonId, 'append');
  assert.ok(uiPageUsages(project, unreachable.id).some(use => use.componentId === buttonId && use.graphId === gate.id && !use.reference));
});
