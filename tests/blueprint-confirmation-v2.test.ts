import assert from 'node:assert/strict';
import test from 'node:test';
import { adaptBlueprintNodeToPin, blueprintInputValue, blueprintNodeDefaults, blueprintPin, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { captureBlueprintFragment, parseBlueprintFragment, pasteBlueprintFragment, serializeBlueprintFragment } from '../src/core/blueprint-clipboard';
import { assertBlueprintFragmentIntact } from '../src/core/blueprint-clipboard-integrity';
import { blueprintFragmentWarnings } from '../src/core/blueprint-clipboard-references';
import { blueprintStaticOutput, unknownBlueprintValue, type StaticValueContext } from '../src/core/blueprint-static-values';
import { blueprintTaskProblems } from '../src/core/blueprint-tasks';
import { setBlueprintTransformField } from '../src/core/blueprint-ui-transform';
import { validateBlueprints } from '../src/core/blueprint-validation';
import { createProject, customUiPageSchema, type BlueprintGraph, type BlueprintNode } from '../src/core/model';
import { previewActionContext, previewActionRunner } from '../src/core/preview-actions';
import { uiConfirmationProjectFormat } from '../src/core/project-format';
import { changeUiPageParameter, uiPageNodePageId } from '../src/core/ui-page-interface';
import { blueprintInvocationDefaults } from '../src/runtime/blueprint-invocation-runtime';
import { compileProject } from '../src/runtime/compiler';

function fixture() {
  const project = createProject('确认框蓝图'), graph = createBlueprintGraph('function', '订单确认');
  const dialog = customUiPageSchema.parse({ id: 'purchase', name: '购买确认', opening: { presentation: 'overlay', wait: true, input: 'block' } });
  project.ui.customPages.push(dialog);
  changeUiPageParameter(project, dialog.id, 'inputs', { id: 'price', name: '价格', direction: 'input', dataType: 'number', required: false, defaultValue: 7 }, true);
  changeUiPageParameter(project, dialog.id, 'inputs', { id: 'placement', name: '窗口变换', direction: 'input', dataType: 'uiTransform', required: false, defaultValue: { width: .4 } }, true);
  changeUiPageParameter(project, dialog.id, 'outputs', { id: 'muted', name: '不再提示', direction: 'output', dataType: 'boolean', required: false, defaultValue: false }, true);
  assert.equal(project.schemaVersion, uiConfirmationProjectFormat);
  const confirm = blueprintNodeDefaults('confirmMessage'), transform = blueprintNodeDefaults('makeUiTransform');
  confirm.id = 'confirm_purchase'; transform.id = 'place_purchase';
  Object.assign(confirm.properties, { pageId: dialog.id, message: '购买[药剂]{吗}？', arg_price: 0 });
  for (const field of ['x', 'width', 'opacity'] as const) setBlueprintTransformField(transform, field, true);
  transform.properties.x = 0; transform.properties.opacity = .75;
  graph.nodes.push(confirm, transform); project.blueprints.push(graph);
  synchronizeBlueprintSignatures(project);
  wire(graph, graph.nodes[0], 'exec', confirm, 'exec_in'); wire(graph, transform, 'result', confirm, 'arg_placement');
  return { project, graph, dialog, confirm, transform };
}

function wire(graph: BlueprintGraph, source: BlueprintNode, output: string, target: BlueprintNode, input: string) {
  assert.equal(connectBlueprintPins(graph, source.id, output, target.id, input), undefined);
}

test('legacy confirmation nodes keep message and both branches; their default is never the event owner', () => {
  const project = createProject(), graph = createBlueprintGraph('ui', '菜单确认'); graph.uiPageId = 'ui:main';
  const confirm = blueprintNodeDefaults('confirmMessage'), message = blueprintNodeDefaults('literal');
  confirm.properties = { message: '已有文案' }; confirm.pins = confirm.pins.filter(pin => ['exec_in', 'message', 'yes', 'no'].includes(pin.id));
  message.properties.value = '已有消息接线'; message.pins[0].dataType = 'string';
  const yes = blueprintNodeDefaults('return'), no = blueprintNodeDefaults('return');
  graph.nodes.push(confirm, message, yes, no); project.blueprints.push(graph);
  wire(graph, message, 'value', confirm, 'message'); wire(graph, confirm, 'yes', yes, 'exec_in'); wire(graph, confirm, 'no', no, 'exec_in');
  const before = structuredClone(graph.links), legacy = captureBlueprintFragment(project, graph, [confirm.id]);
  assert.equal(legacy.version, 1); assert.deepEqual(parseBlueprintFragment(serializeBlueprintFragment(legacy)), legacy);
  synchronizeBlueprintSignatures(project);
  assert.deepEqual(graph.links, before); assert.equal(blueprintInputValue(confirm, 'message'), '已有文案');
  assert.equal(uiPageNodePageId(graph, confirm), 'ui:messageBox');
  assert.ok(confirm.pins.some(pin => pin.id === 'out_confirmed' && pin.dataType === 'boolean'));
});

test('changing confirmation page updates argument/result pins without redirecting the execution wires', () => {
  const { project, graph, dialog, confirm } = fixture();
  assert.equal(confirm.pins.find(pin => pin.id === 'arg_placement')?.dataType, 'uiTransform');
  assert.equal(confirm.pins.find(pin => pin.id === 'out_muted')?.dataType, 'boolean');
  assert.ok(!confirm.pins.some(pin => pin.id === 'arg_message' || pin.id === 'pageId'));
  const result = blueprintNodeDefaults('return'); graph.nodes.push(result); wire(graph, confirm, 'no', result, 'exec_in');
  delete confirm.properties.pageId; synchronizeBlueprintSignatures(project);
  assert.ok(!confirm.pins.some(pin => pin.id === 'arg_placement' || pin.id === 'out_muted'));
  assert.equal(graph.links.some(link => link.toPinId === 'arg_placement'), false);
  assert.ok(graph.links.some(link => link.fromNodeId === confirm.id && link.fromPinId === 'no' && link.toNodeId === result.id));
  confirm.properties.pageId = 'missing';
  assert.ok(validateBlueprints(project).some(issue => issue.nodeId === confirm.id && /确认|页面/.test(issue.message)));
  confirm.properties.pageId = dialog.id; dialog.opening = { presentation: 'page' };
  assert.ok(validateBlueprints(project).some(issue => issue.nodeId === confirm.id && /叠加弹窗/.test(issue.message)));
});

test('makeUiTransform omits unfilled enabled pins, retains zero, limits fractions and nonnegative sizes', () => {
  const { project, graph, transform, confirm } = fixture();
  const context: StaticValueContext = { project, graph, inputs: new Map(), results: new Map(), onRead: () => undefined, uiValue: () => unknownBlueprintValue };
  assert.equal(blueprintInputValue(transform, 'width'), undefined);
  assert.deepEqual(blueprintStaticOutput(context, transform, 'result'), { x: 0, opacity: .75 });
  const value = blueprintNodeDefaults('literal'); value.pins[0].dataType = 'number'; value.properties.value = 0; graph.nodes.push(value);
  wire(graph, value, 'value', transform, 'width');
  assert.deepEqual(blueprintStaticOutput(context, transform, 'result'), { x: 0, width: 0, opacity: .75 });
  value.properties.value = -1; transform.properties.opacity = 1.1;
  const problems = validateBlueprints(project).filter(issue => issue.nodeId === transform.id).map(issue => issue.message);
  assert.ok(problems.some(message => message.includes('宽度'))); assert.ok(problems.some(message => message.includes('不透明度')));
  const select = adaptBlueprintNodeToPin(blueprintNodeDefaults('selectByKey'), confirm.pins.find(pin => pin.id === 'arg_placement'));
  assert.notEqual(select.properties.valueType, 'uiTransform');
});

test('foreground scripts pass raw text and sparse transforms, capture outputs in the calling frame, then choose the branch', () => {
  const { project, graph, confirm } = fixture();
  graph.exposedOutputs = [blueprintPin('flag', '返回标记', 'output', 'boolean', true)];
  const yes = blueprintNodeDefaults('setOutput'), no = blueprintNodeDefaults('setOutput');
  yes.properties.outputId = 'flag'; Object.assign(no.properties, { outputId: 'flag', value: true });
  graph.nodes.push(yes, no); synchronizeBlueprintSignatures(project);
  wire(graph, confirm, 'out_muted', yes, 'value'); wire(graph, confirm, 'yes', yes, 'exec_in'); wire(graph, confirm, 'no', no, 'exec_in');
  const defaults = () => blueprintInvocationDefaults(graph, new Map());
  const first = defaults(), second = defaults(); first.vn_bp_page_out_muted_confirm_purchase = true;
  assert.equal(second.vn_bp_page_out_muted_confirm_purchase, false);
  const built = compileProject(project); assert.deepEqual(built.diagnostics.filter(issue => issue.severity === 'error'), []);
  const story = built.files['game/story.rpy'];
  assert.match(story, /call vn_confirm_prompt\("购买\[药剂\]\{吗\}？", "purchase", \{"price": 0, "placement": vn_bp_make_ui_transform\(\{"x": 0, "opacity": 0\.75\}\)\}\) from vn_bp_confirm_confirm_purchase/);
  assert.match(story, /vn_bp_confirmation_result\(_return\)[\s\S]*?\["outputs"\]\.get\("muted", False\)[\s\S]*?if vn_bp_local\("vn_bp_confirmation_confirm_purchase"\)\["confirmed"\]:/);
  assert.match(story, /vn_bp_local\("vn_bp_page_out_muted_confirm_purchase"\)[\s\S]*?else:[\s\S]*?= True/);
});

test('background module stores confirmation arguments and resumes only its own ticket and frame', () => {
  const { project, graph } = fixture();
  const launcher = createBlueprintGraph('function', '任务发起者'), start = blueprintNodeDefaults('startTask');
  start.properties.graphId = graph.id; launcher.nodes.push(start); project.blueprints.push(launcher);
  synchronizeBlueprintSignatures(project); wire(launcher, launcher.nodes[0], 'exec', start, 'exec_in');
  assert.deepEqual(blueprintTaskProblems(project, graph.id), []);
  const compiled = compileProject(project); assert.deepEqual(compiled.diagnostics.filter(issue => issue.severity === 'error'), []);
  const source = Object.values(compiled.files).join('\n');
  assert.match(source, /return \("confirm", "购买\[药剂\]\{吗\}？", "purchase", \{"price": 0, "placement": vn_bp_make_ui_transform/);
  assert.match(source, /kind="confirm", ticket=[^\n]+inputs=command\[3\]/);
  assert.match(source, /renpy\.call_in_new_context\("vn_bp_async_confirmation",[^\n]+_clear_layers=False\)/);
  assert.match(source, /get\("ticket"\) == wait\["ticket"\] and vn_bp_async_owner_alive\(current\)/);
  assert.match(source, /entry == "__confirm":[\s\S]*?vn_bp_capture_local\("vn_bp_page_out_"[\s\S]*?\["yes" if result\["confirmed"\] else "no"\]/);
});

test('two pending preview calls keep their confirmation arguments, return values and branches independent', () => {
  const { project, graph, confirm } = fixture();
  graph.exposedOutputs = [blueprintPin('answer', '答复', 'output', 'boolean', true)];
  const accepted = blueprintNodeDefaults('setOutput'), cancelled = blueprintNodeDefaults('setOutput');
  accepted.properties.outputId = 'answer'; Object.assign(cancelled.properties, { outputId: 'answer', value: true });
  graph.nodes.push(accepted, cancelled); synchronizeBlueprintSignatures(project);
  wire(graph, confirm, 'out_muted', accepted, 'value'); wire(graph, confirm, 'yes', accepted, 'exec_in'); wire(graph, confirm, 'no', cancelled, 'exec_in');
  const run = () => previewActionRunner(project, [{ kind: 'blueprint', blueprintId: graph.id }], previewActionContext(project));
  const first = run(), second = run();
  const message = '购买[药剂]{吗}？', request = { kind: 'confirm', pageId: 'purchase', message, inputs: { message, price: 0, placement: { x: 0, opacity: .75 } } };
  assert.deepEqual(first.iterator.next(), { done: false, value: request }); assert.deepEqual(second.iterator.next(), { done: false, value: request });
  assert.equal(second.iterator.next({ reason: 'cancelled', result: '取消', outputs: { muted: false } }).done, true);
  assert.deepEqual(second.outputs(graph.id), { answer: true }); assert.deepEqual(first.outputs(graph.id), {});
  assert.equal(first.iterator.next({ reason: 'completed', result: '确定', outputs: { muted: false } }).done, true);
  assert.deepEqual(first.outputs(graph.id), { answer: false }); assert.deepEqual(second.outputs(graph.id), { answer: true });
});

test('shared text preserves sparse transform constants and reports missing or incompatible confirmation interfaces', () => {
  const { project, graph, dialog, confirm, transform } = fixture();
  confirm.properties.arg_placement = { opacity: 0 };
  const fragment = captureBlueprintFragment(project, graph, [confirm.id, transform.id]);
  assert.equal(fragment.version, 4);
  const parsed = parseBlueprintFragment(serializeBlueprintFragment(fragment)); assert.deepEqual(parsed, fragment);
  assert.throws(() => parseBlueprintFragment(JSON.stringify({ ...parsed, version: 3 })), /版本/);
  const destination = createBlueprintGraph('function', '接收蓝图'); project.blueprints.push(destination);
  const before = structuredClone(destination), inserted = pasteBlueprintFragment(destination, parsed, { x: 80, y: 100 });
  synchronizeBlueprintSignatures(project); assertBlueprintFragmentIntact(before, destination, parsed, inserted);
  assert.deepEqual(destination.nodes.find(node => node.type === 'confirmMessage')!.properties.arg_placement, { opacity: 0 });
  const foreign = createProject('缺少确认框'); assert.match(blueprintFragmentWarnings(foreign, destination, parsed).join(' '), /购买确认.*不存在/);
  foreign.ui.customPages.push(structuredClone(dialog));
  assert.match(blueprintFragmentWarnings(foreign, destination, parsed).join(' '), /目标确认框的参数.*不存在或类型不同/);
});
