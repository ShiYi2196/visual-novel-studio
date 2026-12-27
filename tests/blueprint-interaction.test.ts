import { validateProject } from '../src/core/validate';
import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintNodeValuePins, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { editBlueprintClickPlanSource } from '../src/core/blueprint-click-plan-source';
import { interactionBlueprintPins } from '../src/core/blueprint-interaction';
import { interactionBlueprintProblems } from '../src/core/blueprint-interaction-validation';
import { unknownBlueprintValue } from '../src/core/blueprint-static-values';
import { blueprintTaskProblems } from '../src/core/blueprint-tasks';
import { componentClosingOperations } from '../src/core/component-v2-execution';
import { createProject, type BlueprintGraph, type BlueprintNode, type Project } from '../src/core/model';
import { previewActionContext, previewActionRunner } from '../src/core/preview-actions';
import { requireProjectFormat, uiInteractionProjectFormat } from '../src/core/project-format';
import { createUiActionModule, uiActionModuleEntry, uiActionModuleResult } from '../src/core/ui-action-module';
import { uiClickStepOutputsBefore } from '../src/core/ui-click-steps';
import { uiClickPlanUsageCount } from '../src/core/ui-click-steps-authoring';
import { uiInteractionNodeTypes } from '../src/core/ui-interaction-stack-schema';
import { uiPageClosedOperationProblem } from '../src/core/ui-page-interface';

function fixture() {
  const project = createProject('弹窗交互测试');
  project.ui.customPages.push({ id: 'request', name: '请求', modal: true, components: [], opening: { presentation: 'overlay', wait: true, input: 'block' } });
  project.ui.pageInterfaces = { request: { version: 1, inputs: [{ id: 'amount', name: '数量', direction: 'input', dataType: 'number', required: true }, { id: 'note', name: '备注', direction: 'input', dataType: 'string', required: false, defaultValue: '沿用页面' }], outputs: [{ id: 'price', name: '最终价格', direction: 'output', dataType: 'number', required: false, defaultValue: 3 }], dialogActions: [{ id: 'exchange', label: '兑换', role: 'accept' }, { id: 'defer', label: '稍后', role: 'other' }] } };
  const graph = createBlueprintGraph('function', '交互入口');
  project.blueprints.push(graph);
  const node = (type: BlueprintNode['type'], properties: BlueprintNode['properties']) => {
    const item = blueprintNodeDefaults(type);
    Object.assign(item.properties, properties); graph.nodes.push(item);
    synchronizeBlueprintNodeValuePins(project, graph, item);
    return item;
  };
  requireProjectFormat(project, uiInteractionProjectFormat);
  return { project, graph, node };
}

function issues(project: Project, graph: BlueprintGraph, node: BlueprintNode) {
  return interactionBlueprintProblems(project, graph, node, { project, graph, inputs: new Map(), results: new Map(), uiValue: () => unknownBlueprintValue, onRead: () => undefined });
}

test('页面关闭后与组件隐藏通知均不能再启动交互或返回弹窗结果', () => {
  for (const type of uiInteractionNodeTypes) {
    assert.ok(componentClosingOperations.includes(type));
    assert.match(uiPageClosedOperationProblem({ type, properties: {} }) ?? '', /同步通知/);
  }
});

test('自定义弹窗不合成 message/confirmed，只传本次显式提供的输入与结果', () => {
  const { project, graph, node } = fixture();
  const open = node('openDataDialog', { pageId: 'request' });
  assert.deepEqual(open.pins.map(pin => pin.id), ['exec_in', 'arg_amount', 'arg_note', 'exec_out', 'actionId', 'reason', 'out_price']);
  assert.deepEqual(issues(project, graph, open), ['缺少必填输入「数量」。']);
  open.properties.arg_amount = 0;
  assert.deepEqual(issues(project, graph, open), []);
  open.properties.arg_note = '';
  const finish = node('finishDataDialog', { pageId: 'request', actionId: 'defer' });
  assert.deepEqual(finish.pins.map(pin => pin.id), ['exec_in', 'out_price', 'exec_out']);
  const literal = node('literal', { value: 0 });
  graph.links.push({ id: 'price_link', fromNodeId: literal.id, fromPinId: 'value', toNodeId: finish.id, toPinId: 'out_price' });
  assert.deepEqual(issues(project, graph, finish), []);
  literal.properties.value = false;
  assert.match(issues(project, graph, finish).join(), /最终价格.*类型/);
  finish.properties.actionId = 'removed'; graph.uiPageId = 'ui:main';
  assert.match(issues(project, graph, finish).join(), /当前页面实例.*不属于目标弹窗/);
  open.pins.push({ ...open.pins[1], id: 'arg_old' });
  assert.match(issues(project, graph, open).join(), /不同步/);
  open.properties.pageId = 'gone';
  assert.match(issues(project, graph, open).join(), /叠加弹窗/);
});

test('公开计划保留列表类型与专用默认值，引用和颜色按真实端口类型校验', () => {
  const { project, graph, node } = fixture();
  project.ui.clickPlans = [{ version: 1, id: 'reward', name: '奖励', reusable: true, steps: [], inputs: [
    { id: 'values', name: '数值列表', type: 'list', itemType: 'number', defaultValue: [0, 7] }, { id: 'tint', name: '颜色', type: 'color', defaultValue: '#12345678' }, { id: 'parameter', name: '目标参数', type: 'variable' },
  ], outputs: [{ id: 'picked', name: '列表结果', type: 'list', itemType: 'number', value: { version: 1, type: 'list', itemType: 'number', base: { kind: 'planInput', inputId: 'values' } } }] }];
  const call = node('runClickPlan', { planId: 'reward' });
  assert.deepEqual(call.pins.map(pin => [pin.id, pin.dataType]), [['exec_in', 'exec'], ['arg_values', 'list'], ['arg_tint', 'string'], ['arg_parameter', 'string'], ['exec_out', 'exec'], ['aborted', 'exec'], ['out_picked', 'list']]);
  assert.equal(Object.hasOwn(call.pins[1], 'defaultValue'), false);
  assert.deepEqual(issues(project, graph, call), ['缺少必填输入「目标参数」。']);
  project.variables.push({ id: 'credits', name: '积分', type: 'number', initial: 0, persistent: false });
  Object.assign(call.properties, { arg_parameter: 'credits' });
  assert.deepEqual(issues(project, graph, call), []);
  Object.assign(call.properties, { arg_parameter: 'removed', arg_values: '[0,7]', arg_tint: 'red' });
  assert.deepEqual(issues(project, graph, call).map(issue => issue.match(/「([^」]+)」/)?.[1]), ['数值列表', '颜色', '目标参数']);
  graph.componentDefinition = { version: 2 };
  assert.match(issues(project, graph, call).join(), /受限组件/);
  project.ui.clickPlans[0].reusable = false;
  assert.equal(interactionBlueprintPins(call, project, graph), undefined);
  assert.match(issues(project, graph, call).join(), /已公开/);
});

test('预设目标及对象参数都按事件图的所属方案校验，与当前桌面方案无关', () => {
  const { project, graph, node } = fixture();
  project.ui.instances = [{ id: 'alternate', name: '分支方案', components: [{ id: 'alternate_panel', name: '分支窗口', page: 'main', kind: 'panel', objectRoot: true, text: '', x: 0, y: 0, width: 1, height: 1 }] }];
  delete project.ui.activeInstanceId;
  graph.uiPageId = 'ui:main'; graph.uiInstanceId = 'alternate';
  project.ui.clickPlans = [{ id: 'reveal', name: '显示窗口', version: 1, reusable: true, inputs: [{ id: 'target', name: '目标', type: 'object' }], steps: [{ id: 'animate', kind: 'animation', targetId: 'alternate_panel', presetId: 'builtin_fade_in' }] }];
  const call = node('runClickPlan', { planId: 'reveal', arg_target: 'alternate_panel' });
  assert.deepEqual(issues(project, graph, call), []);
  assert.equal(project.ui.activeInstanceId, undefined);
  project.ui.activeInstanceId = 'alternate'; graph.uiInstanceId = 'base';
  const rejected = issues(project, graph, call);
  assert.ok(rejected.some(message => message.includes('动画目标')));
  assert.ok(rejected.some(message => message.includes('「目标」')));
  assert.equal(project.ui.activeInstanceId, 'alternate');
});

test('明确更换接口时只移除不兼容的固定值和连线，未知目标保留可修复的引脚', () => {
  const { project, graph, node } = fixture();
  project.ui.customPages.push({ ...project.ui.customPages.find(page => page.id === 'request')!, id: 'alternative', name: '另一个表单' });
  const definition = project.ui.pageInterfaces!.request;
  project.ui.pageInterfaces!.alternative = { ...definition, inputs: [{ ...definition.inputs[0], dataType: 'string' }, definition.inputs[1]] };
  const open = node('openDataDialog', { pageId: 'request', arg_amount: 2, arg_note: '保留' });
  const literal = node('literal', { value: 4 });
  graph.links.push({ id: 'amount_link', fromNodeId: literal.id, fromPinId: 'value', toNodeId: open.id, toPinId: 'arg_amount' });
  const before = structuredClone(project);
  open.properties.pageId = 'alternative'; synchronizeBlueprintSignatures(project, before);
  assert.equal(open.properties.arg_amount, undefined); assert.equal(open.properties.arg_note, '保留'); assert.equal(graph.links.length, 0);
  const pins = structuredClone(open.pins);
  open.properties.pageId = 'gone'; synchronizeBlueprintNodeValuePins(project, graph, open);
  assert.deepEqual(open.pins, pins);
  project.ui.clickPlans = [{ version: 1, id: 'numbers', name: '数值', reusable: true, steps: [], inputs: [{ id: 'items', name: '列表', type: 'list', itemType: 'number' }, { id: 'source', name: '颜色', type: 'color' }] }, { version: 1, id: 'words', name: '文字', reusable: true, steps: [], inputs: [{ id: 'items', name: '列表', type: 'list', itemType: 'string' }, { id: 'source', name: '参数', type: 'variable' }] }];
  const call = node('runClickPlan', { planId: 'numbers', arg_source: '#112233' });
  graph.exposedInputs.push({ id: 'items', name: '列表输入', dataType: 'list', direction: 'input', required: true });
  const list = node('getInput', { inputId: 'items' });
  graph.links.push({ id: 'items_link', fromNodeId: list.id, fromPinId: 'value', toNodeId: call.id, toPinId: 'arg_items' });
  const snapshot = structuredClone(project);
  call.properties.planId = 'words'; synchronizeBlueprintSignatures(project, snapshot);
  assert.equal(call.properties.arg_source, undefined);
  assert.ok(!graph.links.some(link => link.id === 'items_link'));
});

test('节点编辑单表达式预设可以独立另存，也能更新原共享调用；复核期间变化不落盘', () => {
  const { project, graph, node } = fixture();
  project.ui.clickPlans = [{ version: 1, id: 'expression', name: '计算数量', reusable: true, steps: [], outputs: [{ id: 'quantity', name: '数量', type: 'number', value: { version: 1, type: 'number', base: { kind: 'literal', value: 4 } } }] }];
  const first = node('runClickPlan', { planId: 'expression' }), second = node('runClickPlan', { planId: 'expression' });
  const before = structuredClone(project.ui.clickPlans[0]), edited = structuredClone(before);
  edited.outputs![0].value.base = { kind: 'literal', value: 0 };
  const review = { usages: uiClickPlanUsageCount(project, before.id) };
  assert.equal(review.usages, 2);
  const copy = editBlueprintClickPlanSource(project, graph.id, first.id, before, edited, 'node', review);
  const current = () => project.blueprints.find(item => item.id === graph.id)!;
  assert.equal(current().nodes.find(item => item.id === first.id)!.properties.planId, copy);
  assert.equal(current().nodes.find(item => item.id === second.id)!.properties.planId, before.id);
  assert.deepEqual(project.ui.clickPlans.find(plan => plan.id === before.id), before);
  const unchanged = structuredClone(project);
  assert.throws(() => editBlueprintClickPlanSource(project, graph.id, second.id, before, edited, 'shared', review), /使用位置已变化/);
  assert.throws(() => editBlueprintClickPlanSource(project, graph.id, first.id, before, edited, 'node', review), /重新打开/);
  assert.deepEqual(project, unchanged);
  const updated = editBlueprintClickPlanSource(project, graph.id, second.id, before, edited, 'shared', { usages: 1 });
  assert.equal(updated, before.id);
  assert.deepEqual(project.ui.clickPlans.find(plan => plan.id === before.id)!.outputs, edited.outputs);
  assert.deepEqual(current().nodes.find(item => item.id === second.id)!.pins, second.pins);
});

test('共享更新复核包含间接调用和事件图所属方案，拒绝时保留全部预设与连线', () => {
  const { project, graph, node } = fixture();
  const targetId = 'other_root';
  project.ui.instances = [{ id: 'other', name: '其它方案', components: [{ id: targetId, name: '独立窗口', page: 'main', kind: 'panel', objectRoot: true, text: '', x: 0, y: 0, width: 20, height: 20 }] }];
  project.ui.activeInstanceId = 'other';
  graph.kind = 'ui'; graph.uiPageId = 'ui:main'; graph.uiInstanceId = 'other';
  project.ui.clickPlans = [{ version: 1, id: 'leaf', name: '操作', reusable: true, steps: [] }, { version: 1, id: 'owner', name: '组合', reusable: true, steps: [{ id: 'substep', kind: 'plan', planId: 'leaf' }] }];
  const leaf = node('runClickPlan', { planId: 'leaf' }), base = createBlueprintGraph('ui', '基础方案事件');
  base.uiPageId = 'ui:main'; base.uiInstanceId = 'base'; project.blueprints.push(base);
  const owner = blueprintNodeDefaults('runClickPlan'); owner.properties.planId = 'owner'; base.nodes.push(owner); synchronizeBlueprintNodeValuePins(project, base, owner);
  graph.links.push({ id: 'leaf_link', fromNodeId: graph.nodes[0].id, fromPinId: 'exec', toNodeId: leaf.id, toPinId: 'exec_in' });
  base.links.push({ id: 'owner_link', fromNodeId: base.nodes[0].id, fromPinId: 'exec', toNodeId: owner.id, toPinId: 'exec_in' });
  const original = structuredClone(project.ui.clickPlans[0]), edited = structuredClone(original);
  edited.steps.push({ id: 'play', kind: 'animation', targetId, presetId: 'builtin_fade_in' });
  const before = structuredClone(project), usages = uiClickPlanUsageCount(project, original.id);
  assert.throws(() => editBlueprintClickPlanSource(project, graph.id, leaf.id, original, edited, 'shared', { usages }), { message: '蓝图「基础方案事件」：动画目标需要位于原按钮所在页面的普通对象。' });
  assert.deepEqual(project, before);
  const compatible = structuredClone(project);
  compatible.blueprints.find(item => item.id === base.id)!.uiInstanceId = 'other';
  assert.equal(editBlueprintClickPlanSource(compatible, graph.id, leaf.id, original, edited, 'shared', { usages }), original.id);
  assert.deepEqual(compatible.ui.clickPlans!.find(plan => plan.id === original.id)!.steps, edited.steps);
});

test('预演等待数据弹窗返回后写入价格，父页关闭或导航中断时不发布结果', () => {
  const { project, graph, node } = fixture(), open = node('openDataDialog', { pageId: 'request', arg_amount: 0 });
  project.variables.push({ id: 'paid', name: '支付金额', type: 'number', initial: -1, persistent: false });
  const write = node('setVariable', { variableId: 'paid' });
  assert.equal(connectBlueprintPins(graph, graph.nodes[0].id, 'exec', open.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(graph, open.id, 'exec_out', write.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(graph, open.id, 'out_price', write.id, 'value'), undefined);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  for (const reason of ['completed', 'parentClosed', 'navigated'] as const) {
    const context = previewActionContext(project);
    const { iterator } = previewActionRunner(project, [{ kind: 'blueprint', blueprintId: graph.id }], context);
    assert.deepEqual(iterator.next(), { done: false, value: { kind: 'dataDialog', pageId: 'request', inputs: { amount: 0 } } });
    assert.equal(context.variables.paid, -1);
    assert.equal(iterator.next({ reason, result: '', actionId: 'exchange', outputs: { price: 17 } }).done, true);
    assert.equal(context.incomplete, false);
    assert.equal(context.variables.paid, reason === 'completed' ? 17 : -1);
  }
});

test('按动作模块指定的入口审计后台任务，蓝图和脚本输出仅在所属分支内可见', () => {
  const { project } = fixture();
  const moduleId = createUiActionModule(project, 'blueprint'), scriptId = createUiActionModule(project, 'script');
  const graph = project.blueprints.find(item => item.id === moduleId)!, script = project.blueprints.find(item => item.id === scriptId)!;
  const second = blueprintNodeDefaults('event'), unsafe = blueprintNodeDefaults('startDialogue');
  graph.nodes.push(second, unsafe);
  assert.ok(graph.componentDefinition?.version === 2);
  graph.componentDefinition.events!.push({ id: 'alternate', event: 'show', entryNodeId: second.id });
  graph.actionModule!.eventId = 'alternate'; graph.links.push({ id: 'unsafe_path', fromNodeId: second.id, fromPinId: 'exec', toNodeId: unsafe.id, toPinId: 'exec_in' });
  assert.deepEqual(blueprintTaskProblems(project, graph.id), []);
  const entry = uiActionModuleEntry(graph);
  assert.equal(entry?.entryNodeId, second.id);
  assert.ok(blueprintTaskProblems(project, graph.id, entry?.entryNodeId).some(problem => problem.nodeId === unsafe.id));
  assert.equal(uiActionModuleEntry(script)?.scriptFunction, 'on_click');
  project.ui.clickPlans = [{ id: 'nested', version: 1, name: '分支调用', steps: [
    { id: 'test', kind: 'condition', condition: { version: 1, type: 'boolean', base: { kind: 'literal', value: true } }, branches: [{ value: true, steps: [
      { id: 'typed', kind: 'module', graphId: moduleId }, { id: 'restricted', kind: 'module', graphId: scriptId }, { id: 'inside', kind: 'noop' },
    ] }] },
    { id: 'outside', kind: 'noop' },
  ] }];
  const plan = project.ui.clickPlans[0];
  const ports = (stepId: string) => uiClickStepOutputsBefore(project, plan, stepId).map(port => [port.stepId, port.output.id]);
  assert.deepEqual(ports('inside'), [['test', 'value'], ['typed', 'allow'], ['restricted', 'result']]);
  assert.deepEqual(ports('outside'), [['test', 'value']]);
  assert.deepEqual(uiActionModuleResult(graph, { allow: true }), { allow: true, outputs: { allow: true } });
  assert.deepEqual(uiActionModuleResult(script, { result: false }), { allow: false, outputs: { result: false } });
  assert.throws(() => uiActionModuleResult(script, { allow: true }), /未声明/);
});
