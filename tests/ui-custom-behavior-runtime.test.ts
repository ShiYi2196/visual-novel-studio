import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { behaviorScriptPins, compileBehaviorScript } from '../src/core/behavior-script';
import type { UiScriptBehavior } from '../src/core/behavior-script-schema';
import { blueprintNodeDefaults, blueprintPin, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { createProject, type BlueprintGraph, type UiComponent } from '../src/core/model';
import { requireProjectFormat, uiBehaviorProjectFormat } from '../src/core/project-format';
import { uiBehaviorPageDispatch } from '../src/core/ui-behavior-dispatch';
import { previewUiLogic, type UiPreviewEvent } from '../src/core/ui-logic-preview';
import { createBehaviorScriptRuntime } from '../src/runtime/behavior-script-runtime';
import { createUiComponentStateRuntime } from '../src/runtime/ui-component-state-runtime';
import { compileProject } from '../src/runtime/compiler';

const pageId = 'component_page';
const component = (id: string, kind: UiComponent['kind'], patch: Partial<UiComponent> = {}): UiComponent => ({ id, kind, page: 'custom', text: id, x: .1, y: .1, width: .25, height: .1, ...patch });
const click = (componentId: string): UiPreviewEvent => ({ kind: 'click', componentId });
const text = (result: ReturnType<typeof previewUiLogic>, id: string) => result.components.find(row => row.component.id === id)?.component.text;

function fixture(beforeWrite?: 'delay' | 'doOnce') {
  const project = createProject('组件实例分发');
  requireProjectFormat(project, uiBehaviorProjectFormat);
  project.variables.push({ id: 'caption_value', name: '可变标题', type: 'string', initial: '乙', persistent: false });
  const graph = createBlueprintGraph('function', '将文字写给目标'); graph.id = 'write_caption';
  graph.componentDefinition = { version: 1, targets: { target: 'text' } };
  graph.exposedInputs = [blueprintPin('target', '目标文字', 'input', 'component'), blueprintPin('caption', '文字', 'input', 'string', '默认字')];
  const readTarget = blueprintNodeDefaults('getInput'), readCaption = blueprintNodeDefaults('getInput'), write = blueprintNodeDefaults('setUiProperty');
  readTarget.properties.inputId = 'target'; readCaption.properties.inputId = 'caption'; write.properties = { property: 'text', value: '', writeMode: 'override' };
  const first = graph.nodes[0], intermediate = beforeWrite && blueprintNodeDefaults(beforeWrite);
  if (intermediate) { intermediate.properties = beforeWrite === 'delay' ? { seconds: .3 } : { scope: 'page', pageId }; graph.nodes.push(intermediate); }
  graph.nodes.push(readTarget, readCaption, write); project.blueprints = [graph];
  synchronizeBlueprintSignatures(project);
  if (intermediate) connectBlueprintPins(graph, first.id, 'exec', intermediate.id, 'exec_in');
  connectBlueprintPins(graph, intermediate?.id || first.id, intermediate ? 'exec_out' : 'exec', write.id, 'exec_in');
  connectBlueprintPins(graph, readTarget.id, 'value', write.id, 'componentId'); connectBlueprintPins(graph, readCaption.id, 'value', write.id, 'value');
  const sender = component('sender', 'panel', { objectRoot: true, text: '' }), button = component('press', 'button', { objectId: sender.id, x: 0, y: 0, width: 1, height: 1 });
  const left = component('left', 'text'), right = component('right', 'text', { x: .4 }), other = component('other', 'button', { y: .4 });
  const attach = (host: UiComponent, caption: UiScriptBehavior['inputs'][string]): UiScriptBehavior => ({ id: 'mount_' + host.id, graphId: graph.id, definition: true, sourceId: sender.id, event: 'click', inputs: { target: { source: 'self' }, caption } });
  left.scriptBehaviors = [attach(left, { source: 'constant', value: '甲' })];
  right.scriptBehaviors = [attach(right, { source: 'parameter', parameterId: 'caption_value' })];
  const peers = [sender, button, left, right, other]; project.ui.customPages = [{ id: pageId, name: '测试页', modal: true, components: peers }];
  const preview = (events: UiPreviewEvent[] = []) => previewUiLogic(project, peers, pageId, {}, events, { timed: true, trace: true });
  return { project, graph, peers, sender, button, left, right, other, preview };
}

test('two mounts of one graph receive the concrete click and keep self, inputs and page-owned Do Once independent', () => {
  const { project, peers, graph, sender, left, right, preview } = fixture('doOnce');
  const plan = uiBehaviorPageDispatch(project, peers); assert.deepEqual(plan.problems, []);
  assert.deepEqual(plan.entries.get('click:press')?.map(entry => [entry.host.id, entry.behavior.id]), [[left.id, 'mount_left'], [right.id, 'mount_right']]);
  assert.equal(plan.entries.has('click:' + sender.id), false);
  const result = preview([click('other'), click('press'), { kind: 'parameter', id: 'caption_value', value: '不应覆盖' }, click('press')]);
  assert.equal(result.incomplete, false); assert.equal(text(result, left.id), '甲'); assert.equal(text(result, right.id), '乙');
  const compiled = compileProject(project); assert.deepEqual(compiled.diagnostics.filter(issue => issue.severity === 'error'), []);
  assert.match(compiled.files['game/screens.rpy'], /Function\(vn_script_emit, "press", "click"/);
  assert.doesNotMatch(compiled.files['game/screens.rpy'], /Function\(vn_script_emit, "other", "click"/);
  assert.ok(compiled.files['game/story.rpy'].includes('vn_bp_in_' + graph.id + '_target'));
});

test('while a mount waits, a second source runs its own copy; an expired page cannot resume either write', () => {
  const { button, left, right, other, peers, preview } = fixture('delay');
  right.scriptBehaviors![0].sourceId = other.id;
  const start = [click(button.id), click(other.id)];
  const waiting = preview(start); assert.equal(waiting.stageWaiting, 2); assert.equal(text(waiting, left.id), left.id);
  const finished = preview([...start, { kind: 'advance', seconds: .4 }]); assert.equal(finished.incomplete, false);
  assert.equal(text(finished, left.id), '甲'); assert.equal(text(finished, right.id), '乙');
  peers.push(component('close', 'button', { action: 'return', x: .6, y: .6 }));
  const closed = preview([...start, click('close'), { kind: 'advance', seconds: .4 }]); assert.equal(closed.stageWaiting, 0); assert.equal(closed.closed, true);
  const wrongInstance = preview([{ kind: 'click', componentId: button.id, pageInstance: 99 }, { kind: 'advance', seconds: .4 }]);
  assert.equal(text(wrongInstance, left.id), left.id);
});

test('show runs once per mount and does not dispatch subscriptions from another page, a repeated row or a missing definition', () => {
  const { project, graph, left, right, peers, preview } = fixture();
  left.scriptBehaviors![0].event = 'show'; right.scriptBehaviors![0].graphId = 'removed';
  const row = component('record_row', 'panel', { repeat: { source: 'history' } }), child = component('record_text', 'text', { parentId: row.id });
  child.scriptBehaviors = [{ ...left.scriptBehaviors![0], id: 'bad_row' }]; peers.push(row, child);
  const foreign = component('foreign', 'text'); foreign.scriptBehaviors = [{ ...left.scriptBehaviors![0], id: 'foreign_mount' }];
  project.ui.customPages.push({ id: 'other_page', name: '另一页', modal: true, components: [foreign] });
  left.scriptBehaviors!.push({ id: 'bad_target', definition: true, event: 'show', graphId: graph.id, inputs: { target: { source: 'component', componentId: foreign.id } } });
  const before = structuredClone(peers), plan = uiBehaviorPageDispatch(project, peers), result = preview();
  assert.deepEqual(plan.entries.get('show:')?.map(entry => entry.behavior.id), ['mount_left']);
  assert.deepEqual(new Set(plan.problems.map(problem => problem.componentId)), new Set([left.id, right.id, child.id]));
  assert.equal(result.incomplete, true); assert.equal(text(result, left.id), '甲'); assert.equal(text(result, right.id), right.id); assert.deepEqual(peers, before);
  const ordinary = { ...graph, id: 'ordinary', componentDefinition: undefined }; project.blueprints.push(ordinary); right.scriptBehaviors![0].graphId = ordinary.id;
  assert.equal(uiBehaviorPageDispatch(project, peers).entries.get('click:press')?.length ?? 0, 0);
});

function script(id: string, source: string): BlueprintGraph {
  return { ...createBlueprintGraph('function', id), id, nodes: [], script: { language: 'vns-ts', version: 1, source }, ...behaviorScriptPins(compileBehaviorScript(source)), componentDefinition: { version: 1 } };
}

test('a route-only definition compiles without a callable label, and an explicit regular call reports its location', () => {
  const { project, peers, other } = fixture();
  const graph = createBlueprintGraph('function', '显示页面数据'); graph.nodes = []; graph.exposedInputs = [blueprintPin('display', '文本区域', 'input', 'component')];
  graph.componentDefinition = { version: 1, routes: { display: { kind: 'text', binding: 'tooltip' } } }; project.blueprints.push(graph);
  peers.push(component('route_owner', 'panel', { objectRoot: true, text: '', scriptBehaviors: [{ id: 'route', graphId: graph.id, definition: true, event: 'show', inputs: {} }] }));
  const valid = compileProject(project); assert.deepEqual(valid.diagnostics.filter(issue => issue.severity === 'error'), []);
  assert.equal(valid.files['game/story.rpy'].includes('label vn_blueprint_' + graph.id), false);
  assert.deepEqual(uiBehaviorPageDispatch(project, peers).entries.get('show:') ?? [], []);
  other.action = 'blueprint'; other.blueprintId = graph.id;
  const invalid = compileProject(project); assert.ok(invalid.diagnostics.some(issue => issue.code === 'ui.behavior.routeOnlyCall' && issue.ui?.componentId === other.id));
});

test('hard-coded cross-page component operations stop the mounted invocation before later nodes can write', () => {
  const { project, graph, left, right, preview } = fixture();
  const foreign = component('other_target', 'text'); project.ui.customPages.push({ id: 'unrelated_page', name: '不相关页面', modal: true, components: [foreign] });
  const write = graph.nodes.find(node => node.type === 'setUiProperty')!;
  graph.links = graph.links.filter(link => link.toNodeId !== write.id || link.toPinId !== 'componentId');
  write.properties.componentId = foreign.id;
  const next = blueprintNodeDefaults('setUiProperty'); next.properties = { property: 'text', componentId: left.id, value: '不应写入', writeMode: 'override' };
  graph.nodes.push(next); synchronizeBlueprintSignatures(project); connectBlueprintPins(graph, write.id, 'exec_out', next.id, 'exec_in');
  const result = preview([click('press')]); assert.equal(result.incomplete, true); assert.equal(text(result, left.id), left.id); assert.equal(text(result, right.id), right.id);
});

test('remote slider changes deliver both values and text commits preserve empty strings on the mounting text, not the input', () => {
  const { project, left, right, peers, preview } = fixture();
  const change = script('to_numbers', 'function show(target: component, prior: number, current: number): void { setText(target, String(prior) + ":" + String(current)); }');
  const commit = script('to_text', 'function show(target: component, current: string): void { setText(target, "提交:" + current); }');
  project.blueprints.push(change, commit); project.variables.push({ id: 'level', name: '进度', type: 'number', initial: 4, persistent: false, setting: { min: 0, max: 10, step: 1 } });
  peers.push(component('slider', 'preference', { parameterId: 'level' }), component('field', 'preference', { parameterId: 'caption_value' }), component('unobserved', 'preference', { parameterId: 'level' }));
  left.scriptBehaviors = [{ id: 'volume', definition: true, sourceId: 'slider', graphId: change.id, event: 'valueChanged', inputs: { target: { source: 'self' }, prior: { source: 'previous' }, current: { source: 'value' } } }];
  right.scriptBehaviors = [{ id: 'commit', definition: true, sourceId: 'field', graphId: commit.id, event: 'textCommitted', inputs: { target: { source: 'self' }, current: { source: 'value' } } }];
  const result = preview([{ kind: 'control', componentId: 'slider', value: 0 }, { kind: 'control', componentId: 'field', value: '' }, { kind: 'textCommit', componentId: 'field', method: 'enter' }]);
  assert.equal(result.incomplete, false); assert.equal(text(result, left.id), '4:0'); assert.equal(text(result, right.id), '提交:');
  const compiled = compileProject(project); assert.deepEqual(compiled.diagnostics.filter(issue => issue.severity === 'error'), []);
  const inputPages = compiled.files['game/story.rpy'].match(/vn_script_input_pages = (\{[^\n]*\})/);
  assert.ok(inputPages); assert.deepEqual(JSON.parse(inputPages[1]), { slider: pageId, field: pageId });
  const screens = compiled.files['game/screens.rpy'];
  assert.match(screens, /\$ page_key = vn_ui_control_event_key\(component_id\)/);
  assert.match(screens, /if page_key is None:\n\s+value [^\n]*\n\s+else:\n\s+value \(VnParameterValue\([^\n]*page_key=page_key\) if parameter_id else VnPreferenceValue\([^\n]*page_key=page_key\)\)/);
});

test('generated Python dispatches concrete instances, refuses a foreign source and stops after its original page token expires', () => {
  const { project } = fixture();
  const runtime = createBehaviorScriptRuntime(project).replace(/^init python:\n/, '').split('\n').map(line => line.startsWith('    ') ? line.slice(4) : line).join('\n');
  const input = `${runtime}
vn_bp_task = None
vn_ui_component_epochs = {}
${createUiComponentStateRuntime(project).replace(/^    /gm, '')}
vn_ui_component_pages = {"press": "component_page", "foreign": "other_page"}
calls, page_token, close_after = [], 2, False
def vn_bp_task_create(page): return dict(page=page, pageToken=page_token)
def vn_bp_task_alive(task): return task is None or task["pageToken"] == page_token
def vn_parameter_get(parameter): return "乙"
def vn_run_blueprint(graph_id, page_id, component_instance, component_inputs):
    global page_token
    calls.append((graph_id, page_id, component_instance, component_inputs, vn_bp_task["pageToken"]))
    if close_after: page_token += 1
vn_script_emit("foreign", "click", page_id="component_page")
assert calls == []
vn_script_emit("press", "click")
assert calls == [("write_caption", "component_page", ("left", "mount_left"), {"target": "left", "caption": "甲"}, 2), ("write_caption", "component_page", ("right", "mount_right"), {"target": "right", "caption": "乙"}, 2)]
assert vn_bp_task is None
close_after = True
vn_script_emit("press", "click")
assert len(calls) == 3 and calls[-1][2] == ("left", "mount_left") and vn_bp_task is None
`;
  const executable = process.env.VNS_TEST_PYTHON ?? (process.platform === 'win32' ? path.resolve('resources/runtime/lib/py3-windows-x86_64/python.exe') : 'python3');
  const native = spawnSync(executable, ['-I', '-B', '-'], { input, encoding: 'utf8', windowsHide: true, timeout: 15_000 });
  assert.ifError(native.error); assert.equal(native.status, 0, native.stderr || native.stdout);
});
