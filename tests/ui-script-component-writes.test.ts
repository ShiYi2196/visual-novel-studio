import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { behaviorScriptPins, compileBehaviorScript } from '../src/core/behavior-script';
import type { UiScriptBehavior } from '../src/core/behavior-script-schema';
import { createBlueprintGraph } from '../src/core/blueprint';
import { createProject, type BlueprintGraph, type UiComponent } from '../src/core/model';
import { previewUiLogic, type UiPreviewEvent } from '../src/core/ui-logic-preview';
import { uiScriptComponentWriteGroups } from '../src/core/ui-script-component-writes';
import { createBehaviorScriptRuntime } from '../src/runtime/behavior-script-runtime';
import { createUiComponentStateRuntime } from '../src/runtime/ui-component-state-runtime';
import { createUiControlRuntime } from '../src/runtime/ui-control-runtime';
import { uiPropertyBatchRuntime } from '../src/runtime/ui-property-batch-runtime';
import { createUiPropertyControlRuntime } from '../src/runtime/ui-property-control-runtime';

const pageId = 'reader_page';
const presentation = 'function present(first: component, second: component): void { setText(first, "发言人"); setText(second, getText(first) + "：台词"); }';
const clicked: UiPreviewEvent = { kind: 'click', componentId: 'next_line' };

function fixture(source = presentation, named = true) {
  const project = createProject('具名脚本事务');
  const graph: BlueprintGraph = { ...createBlueprintGraph('function', '呈现对白'), id: 'present', nodes: [], script: { language: 'vns-ts', version: 1, source }, ...behaviorScriptPins(compileBehaviorScript(source)), componentDefinition: { version: 1 } };
  const item = (id: string, kind: UiComponent['kind'], patch: Partial<UiComponent> = {}): UiComponent => ({ id, kind, page: 'custom', text: id, x: .1, y: .1, width: .3, height: .1, ...patch });
  const trigger = item('next_line', 'button'), owner = item('logic', 'panel', { objectRoot: true, text: '' });
  const speaker = item('speaker', 'text', { text: '原发言人' }), dialogue = item('dialogue', 'text', { text: '原台词', y: .3 });
  const level = item('level', 'preference', { parameterId: 'amount', controlRange: { min: 0, max: 10, step: 1 } });
  const mount: UiScriptBehavior = { id: 'display', graphId: graph.id, event: 'click', ...(named ? { definition: true, sourceId: trigger.id } : {}), inputs: { first: { source: 'component', componentId: speaker.id }, second: { source: 'component', componentId: dialogue.id } } };
  (named ? owner : trigger).scriptBehaviors = [mount];
  project.blueprints = [graph]; project.ui.components = [];
  project.variables = [{ id: 'shared', name: '共享文字', type: 'string', initial: '原共享值', persistent: false }, { id: 'amount', name: '数值', type: 'number', initial: 4, persistent: false, setting: { min: 0, max: 10, step: 1 } }];
  const peers = [owner, trigger, speaker, dialogue, level]; project.ui.customPages = [{ id: pageId, name: '阅读页', modal: true, components: peers }];
  const preview = (events: UiPreviewEvent[] = [clicked]) => previewUiLogic(project, peers, pageId, {}, events, { timed: true, trace: true });
  return { project, graph, speaker, dialogue, level, owner, mount, peers, preview };
}

function captions(result: ReturnType<typeof previewUiLogic>) {
  return ['speaker', 'dialogue'].map(id => result.components.find(row => row.component.id === id)?.component.text);
}

test('a mounted script updates two independent receivers in one call; ordinary text functions keep their old limit', () => {
  const named = fixture(); named.graph.componentDefinition!.targets = { first: 'text', second: 'text' };
  const before = structuredClone(named.project), result = named.preview();
  assert.equal(result.incomplete, false); assert.deepEqual(captions(result), ['发言人', '发言人：台词']); assert.deepEqual(named.project, before);
  const expired = named.preview([{ ...clicked, pageInstance: 99 }]); assert.deepEqual(captions(expired), ['原发言人', '原台词']);
  const ordinary = fixture(presentation, false).preview(); assert.equal(ordinary.incomplete, true); assert.deepEqual(captions(ordinary), ['原发言人', '原台词']);
  const aliased = fixture(); aliased.mount.inputs.second = { source: 'component', componentId: 'speaker' };
  const rewritten = aliased.preview(); assert.equal(rewritten.incomplete, false); assert.deepEqual(captions(rewritten), ['发言人：台词', '原台词']);
});

test('a missing receiver, wrong capability or read-only receiver rejects the complete script', () => {
  for (const target of ['missing', 'logic', 'follow']) {
    const setup = fixture();
    if (target === 'follow') setup.dialogue.propertyControls = { text: { mode: 'follow', parameterId: 'shared' } };
    else setup.mount.inputs.second = { source: 'component', componentId: target };
    const before = setup.preview([]), failed = setup.preview();
    assert.equal(failed.incomplete, true, target); assert.deepEqual(captions(failed), captions(before), target); assert.equal(failed.variables.shared, '原共享值');
  }
  assert.throws(() => uiScriptComponentWriteGroups([{ componentId: 'another', property: 'text', value: '未公开' }], new Set(['speaker'])), /公开/);
});

test('all writers to one synchronized parameter must agree; numeric targets enforce their live range', () => {
  for (const agree of [false, true]) {
    const setup = fixture('function present(first: component, second: component): void { setText(first, "甲"); setText(second, "' + (agree ? '甲' : '乙') + '"); }');
    for (const target of [setup.speaker, setup.dialogue]) target.propertyControls = { text: { mode: 'sync', parameterId: 'shared' } };
    const result = setup.preview(), expected = agree ? '甲' : '原共享值';
    assert.equal(result.incomplete, !agree); assert.equal(result.variables.shared, expected); assert.deepEqual(captions(result), [expected, expected]);
  }
  for (const value of [9, 11]) {
    const setup = fixture('function present(first: component, second: component): void { setText(first, "已赋值"); setNumber(second, ' + value + '); }');
    setup.mount.inputs.second = { source: 'component', componentId: setup.level.id };
    setup.level.propertyControls = { numberValue: { mode: 'sync', parameterId: 'amount' } };
    const result = setup.preview(), accepted = value <= 10;
    assert.equal(result.incomplete, !accepted); assert.equal(captions(result)[0], accepted ? '已赋值' : '原发言人');
    assert.equal(result.controlValues.level, accepted ? value : 4); assert.equal(result.variables.amount, accepted ? value : 4);
  }
});

test('generated script and property runtimes publish once, reject stale instances at commit, and retain overrides, variables and animation ownership on failure', () => {
  const { project } = fixture();
  const block = (text: string) => text.replace(/^init python:\n/, '').replace(/^    /gm, '');
  const input = `
import copy
from types import SimpleNamespace
class Action: pass
class DictEquality: pass
vn_ui_component_epochs = {}
${block(createUiComponentStateRuntime(project))}
${block(createBehaviorScriptRuntime(project))}
${block(createUiControlRuntime(project, {}))}
${block(createUiPropertyControlRuntime(project))}
${block(uiPropertyBatchRuntime)}
page, token, expire = 'reader_page', 1, False
vn_bp_task = None
vn_bp_async_tasks = {}
vn_ui_defaults = {'speaker': {'text': '原发言人'}, 'dialogue': {'text': '原台词'}, 'level': {'numberValue': 4}, 'logic': {}, 'next_line': {}}
vn_ui_component_pages = {key: page for key in vn_ui_defaults}
vn_ui_property_info = {'text': {'name': '文字', 'type': 'string', 'writable': True}, 'numberValue': {'name': '数值', 'type': 'number', 'writable': True}}
vn_ui_allowed_properties = {key: tuple(value) for key, value in vn_ui_defaults.items()}
vn_ui_controller_page_inputs, vn_ui_layout_fields = {}, frozenset()
vn_ui_layout_pages, vn_ui_open_pages = {page: []}, {page: 'shown'}
vn_parameter_info = {'shared': {'type': 'string'}, 'amount': {'type': 'number'}}
vn_preference_info = {}
mutations, parameters, vn_ui_overrides, vn_ui_animations = [], {}, {}, {}
def reset():
    global expire
    expire = False
    mutations.clear(); parameters.update(shared='原共享值', amount=4); vn_ui_overrides.clear(); vn_ui_animations.clear()
    vn_ui_animations['speaker', 'text'] = 'original-driver'
    vn_ui_property_controls.clear(); vn_ui_parameter_readers.clear()
def bind(identity, prop, parameter, mode):
    vn_ui_property_controls.setdefault(identity, {})[prop] = dict(property=prop, parameterId=parameter, mode=mode)
    vn_ui_parameter_readers.setdefault(parameter, []).append((identity, prop))
def state(): return copy.deepcopy((parameters, vn_ui_overrides, vn_ui_animations, mutations))
def rejected(call, message):
    before = state()
    try: call()
    except Exception as error: assert message in str(error), str(error)
    else: raise AssertionError('accepted: ' + message)
    assert state() == before and vn_bp_task is None
def stage_layout(rows, get):
    global token
    if expire: token += 1
    return rows
def written(values, animation):
    parameters.update(values)
    mutations.append(('written', copy.deepcopy(vn_ui_overrides), dict(parameters)))
vn_bp_task_create = lambda page: dict(page=page, pageToken=token)
vn_bp_task_alive = lambda task: task is None or task['pageToken'] == token
vn_ui_lifecycle_require_operation = lambda operation: None
vn_parameter_validate_values = lambda values: None
vn_parameter_get = lambda key: parameters[key]
vn_parameter_commit_values = written
vn_ui_spine_validate_change = lambda *args: None
vn_ui_layout_resolve = lambda *args: {}
vn_ui_layout_prepare_change = stage_layout
vn_ui_layout_changed = lambda prepared: mutations.append('layout')
vn_parameter_flush_animations = lambda: mutations.append('flush')
renpy = SimpleNamespace(retain_after_load=lambda: mutations.append('retain'), restart_interaction=lambda: mutations.append('restart'))
vn_ui_get = lambda identity, prop, *args: vn_ui_overrides.get(identity, {}).get(prop, vn_ui_defaults[identity].get(prop))
emit = lambda: vn_script_emit('next_line', 'click')
reset(); emit()
assert vn_bp_task is None and mutations == [('written', {'speaker': {'text': '发言人'}, 'dialogue': {'text': '发言人：台词'}}, parameters), 'layout', 'flush', 'retain', 'restart']
assert vn_ui_animations == {}
reset(); rejected(lambda: vn_script_execute('present', {'first': 'speaker', 'second': 'dialogue'}), '一个目标')
reset(); expire = True; rejected(emit, '已关闭')
reset(); bind('dialogue', 'text', 'shared', 'follow'); rejected(emit, '单向跟随')
reset(); bind('speaker', 'text', 'shared', 'sync'); bind('dialogue', 'text', 'shared', 'sync'); rejected(emit, '同一参数')
reset(); vn_ui_component_pages['dialogue'] = 'another_page'; rejected(emit, '所属页面'); vn_ui_component_pages['dialogue'] = page
reset(); removed = vn_ui_defaults.pop('dialogue'); rejected(emit, '不存在'); vn_ui_defaults['dialogue'] = removed
reset(); vn_ui_allowed_properties['dialogue'] = (); rejected(emit, '不支持'); vn_ui_allowed_properties['dialogue'] = ('text',)
reset(); bind('level', 'numberValue', 'amount', 'sync')
mixed = lambda value: vn_ui_set_script_targets([('speaker', 'text', '已赋值'), ('level', 'numberValue', value)], {'speaker', 'level'}, lambda identity: None)
rejected(lambda: mixed(11), '范围'); mixed(9)
assert parameters['amount'] == 9 and vn_ui_overrides['speaker']['text'] == '已赋值' and mutations.count('restart') == 1
reset(); bind('speaker', 'text', 'shared', 'sync'); bind('dialogue', 'text', 'shared', 'sync')
vn_ui_set_script_targets([('speaker', 'text', '甲'), ('dialogue', 'text', '甲')], {'speaker', 'dialogue'}, lambda identity: None)
assert parameters['shared'] == '甲' and mutations.count('restart') == 1
reset(); vn_script_bindings[page]['click:next_line'][0]['inputs']['second']['componentId'] = 'speaker'; emit()
assert vn_ui_overrides == {'speaker': {'text': '发言人：台词'}} and mutations.count('restart') == 1
`;
  const executable = process.env.VNS_TEST_PYTHON ?? (process.platform === 'win32' ? path.resolve('resources/runtime/lib/py3-windows-x86_64/python.exe') : 'python3');
  const native = spawnSync(executable, ['-I', '-B', '-'], { input, encoding: 'utf8', windowsHide: true, timeout: 15_000 });
  assert.ifError(native.error); assert.equal(native.status, 0, native.stderr || native.stdout);
});
