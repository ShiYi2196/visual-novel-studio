import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { validateBlueprints } from '../src/core/blueprint-validation';
import { createProject } from '../src/core/model';
import { uiAnimationPresetProjectFormat } from '../src/core/project-format';
import { projectGraphs } from '../src/core/project-resources';
import { uiAnimationPresetClosePlan } from '../src/core/ui-animation-preset-close';
import type { UiAnimationPreset, UiAnimationPresetProperty } from '../src/core/ui-animation-presets';
import { createUiEventGraph } from '../src/core/ui-logic';
import { compileProject } from '../src/runtime/compiler';
import { createUiAnimationPresetRuntime } from '../src/runtime/ui-animation-preset-runtime';
import { createUiAnimationRuntime } from '../src/runtime/ui-animation-runtime';
import { createUiLayoutRuntime } from '../src/runtime/ui-layout-runtime';
import { measuredPreset, presetNativeFixture } from '../scripts/lib/ui-preset-native-cases';

test('关闭请求中的函数预设使用可保存的执行栈，导航、任务、原生及时间轴操作提前定位', () => {
  const { project, purchase } = presetNativeFixture();
  const graph = projectGraphs(project).find(item => item.nodes.some(entry => entry.type === 'eventPage' && entry.properties.phase === 'closeRequested'))!;
  const entry = graph.nodes.find(item => item.type === 'eventPage' && item.properties.phase === 'closeRequested')!;
  const close = graph.nodes.find(node => node.type === 'playUiAnimationPreset' && node.properties.presetId === 'builtin_scale_out')!;
  const called = createBlueprintGraph('function', '可复用退场');
  const nested = blueprintNodeDefaults('playUiAnimationPreset', 1); nested.properties = { ...close.properties };
  called.nodes.push(nested); called.links.push({ id: 'nested_preset', fromNodeId: called.nodes[0].id, fromPinId: 'exec', toNodeId: nested.id, toPinId: 'exec_in' });
  project.blueprints.push(called);
  const call = blueprintNodeDefaults('callFunction', 1); call.id = close.id; call.properties.graphId = called.id;
  graph.nodes[graph.nodes.indexOf(close)] = call;
  assert.ok(uiAnimationPresetClosePlan(project).entries.some(([graphId, nodeId]) => graphId === graph.id && nodeId === entry.id));
  for (const type of ['confirmMessage', 'showUiPage', 'startTask', 'waitTask'] as const) {
    const invalid = blueprintNodeDefaults(type, 2); invalid.properties.pageId = purchase.id;
    called.nodes.push(invalid); called.links.push({ id: 'cannot_resume', fromNodeId: nested.id, fromPinId: 'exec_out', toNodeId: invalid.id, toPinId: 'exec_in' });
    const plan = uiAnimationPresetClosePlan(project); assert.equal(plan.entries.length, 0);
    assert.ok(plan.problems.some(issue => issue.nodeId === invalid.id && /保存并续接/.test(issue.message)));
    if (type === 'confirmMessage') assert.ok(validateBlueprints(project).some(issue => issue.nodeId === invalid.id && /保存并续接/.test(issue.message)));
    called.nodes.pop(); called.links.pop();
  }
  const other = createBlueprintGraph('function', '原生或演出入口');
  const unsafe = blueprintNodeDefaults('callFunction', 2); unsafe.properties.graphId = other.id;
  called.nodes.push(unsafe); called.links.push({ id: 'operation', fromNodeId: nested.id, fromPinId: 'exec_out', toNodeId: unsafe.id, toPinId: 'exec_in' });
  for (const variant of [{ native: { extensionId: 'probe' } }, { timeline: { duration: 1 } }]) {
    project.blueprints.push(Object.assign(structuredClone(other), variant));
    assert.ok(uiAnimationPresetClosePlan(project).problems.length); project.blueprints.pop();
  }
  const legacy = createProject('原生旧作品');
  assert.deepEqual(uiAnimationPresetClosePlan(legacy), { entries: [], problems: [] });
  assert.ok(!createUiAnimationRuntime(legacy).includes('default vn_ui_preset_playbacks'));
});

const dedent = (source: string) => source.split('\n').map(line => line.replace(/^    /, '')).join('\n');
function functionBody(source: string, name: string) {
  const start = source.indexOf(`    def ${name}(`), end = source.indexOf('\n    def ', start + 1);
  assert.notEqual(start, -1); assert.notEqual(end, -1);
  return dedent(source.slice(start, end));
}

test('仅添加未调用的预设不会把蓝图属性读取从底值切换为显示修饰值', () => {
  const project = createProject('观察有效底值'); project.schemaVersion = uiAnimationPresetProjectFormat;
  project.ui.components.push({ id: 'observed_panel', page: 'say', kind: 'panel', text: '', x: 0, y: 0, width: .4, height: .3, style: { opacity: .7 } });
  project.variables.push({ id: 'observed_value', name: '记录透明度', type: 'number', initial: 0, persistent: false });
  const graph = createUiEventGraph(project, 'ui:say', '记录属性');
  const read = blueprintNodeDefaults('getUiProperty', 1), write = blueprintNodeDefaults('setVariable', 2);
  Object.assign(read.properties, { componentId: 'observed_panel', property: 'opacity' }); write.properties.variableId = 'observed_value';
  graph.nodes.push(read, write); synchronizeBlueprintSignatures(project);
  assert.equal(connectBlueprintPins(graph, graph.nodes[0].id, 'exec', write.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(graph, read.id, 'value', write.id, 'value'), undefined);
  for (const library of [undefined, [measuredPreset]]) {
    project.ui.animationPresets = library;
    const compiled = compileProject(project);
    assert.deepEqual(compiled.diagnostics.filter(issue => issue.severity === 'error'), []);
    assert.match(compiled.files['game/story.rpy'], /vn_ui_get\("observed_panel", "opacity"\)/);
    assert.doesNotMatch(compiled.files['game/story.rpy'], /vn_ui_preset_display\("observed_panel", "opacity"\)/);
  }
});

test('原生相对显示层按宿主和目标分离，替换/失活/撤销释放准确，存读档不会累计离线时间', () => {
  const project = createProject('独立动画宿主');
  const curve = (id: string, property: UiAnimationPresetProperty, values: number[]): UiAnimationPreset => ({
    id, name: id, duration: 1, tracks: [{ property, keys: values.map((value, index) => ({ time: index / Math.max(1, values.length - 1), value, easing: 'linear' })) }],
  });
  project.ui.animationPresets = [measuredPreset, curve('bad_scale', 'scaleX', [1, 1e308, 1]), curve('bad_position', 'x', [1, 1e308, 1]), curve('bad_interpolation', 'x', [-1e308, 1e308]), curve('expand', 'scaleX', [20])];
  project.ui.customPages.push({ id: 'dialog', name: '弹窗', modal: true, components: [
    { id: 'window', page: 'custom', kind: 'panel', objectRoot: true, text: '', x: .27, y: 0, width: .4, height: .3 },
    { id: 'caption', page: 'custom', kind: 'text', parentId: 'window', text: '标题', x: 0, y: 0, width: .3, height: .2 },
  ] });
  const source = createUiAnimationRuntime(project);
  const script = `
import copy, math
from types import SimpleNamespace as Namespace
now = 0.0
config = Namespace(start_interact_callbacks=[])
messages = []
renpy = Namespace(display=Namespace(core=Namespace(get_time=lambda: now), predict=Namespace(predicting=False)), log=messages.append, retain_after_load=lambda: None, restart_interaction=lambda: None)
${functionBody(source, 'vn_ui_animation_value')}
${functionBody(source, 'vn_ui_track_value')}
${dedent(createUiLayoutRuntime(project))}
${dedent(createUiAnimationPresetRuntime(project).split('init python:\n')[1])}
ordinary = ('page', 'dialog', 1)
modal = ('native', 'dialog', 1)
current = ordinary
vn_ui_preset_playbacks, vn_ui_animation_serial, vn_bp_task, vn_ui_lifecycle_context = {}, 0, None, None
vn_ui_interface_records = {owner: {'task': {'identity': owner}} for owner in (ordinary, modal)}
vn_ui_component_pages = {'window': 'dialog', 'caption': 'dialog'}
vn_ui_allowed_properties = {target: set(vn_ui_preset_properties) for target in vn_ui_component_pages}
vn_ui_interface_key = lambda task: task['identity']
vn_ui_controller_page_task = lambda page: {'identity': current}
vn_ui_controller_page_key = lambda page: current
vn_bp_task_alive = lambda task: not (task or {}).get('dead')
vn_ui_interface_finite = lambda value: type(value) in (float, int) and math.isfinite(value)
vn_ui_layout_changed = lambda: None
base = {(ordinary, 'opacity'): .6, (modal, 'opacity'): .8, (ordinary, 'scaleX'): -2, (ordinary, 'x'): .27}
blocked = set()
def vn_ui_get(target, prop, fallback=None, raw_layout=False, owner=None):
    if prop in ('visible','active'): return (target, prop) not in blocked
    if target == 'window' and ((owner or current), prop) in base: return base[owner or current, prop]
    if prop in vn_ui_layout_fields: return vn_ui_layout_defaults[vn_ui_layout_fields[prop]]
    return {'x': .27 if target == 'window' else 0, 'y': 0, 'width': .4 if target == 'window' else .3, 'height': .3 if target == 'window' else .2, 'opacity': 1}[prop]
vn_ui_component_visual = lambda target, read: read(target,'visible') and read(target,'active')
token = vn_ui_play_animation_preset('window', 'harbour_arrival', 1.8, 1.5)
assert vn_ui_preset_running(token) and math.isclose(vn_ui_preset_playbacks[ordinary, 'window']['duration'], 1.2)
assert math.isclose(vn_ui_preset_display('window','opacity'), .6 * .08) and math.isclose(vn_ui_preset_display('window','scaleX'), -2 * .72)
assert vn_ui_preset_display('window','x') == .27
now = .6; vn_ui_preset_tick()
old = vn_ui_preset_playbacks[ordinary,'window']
for bad in ('bad_scale','bad_position','bad_interpolation'):
    try: vn_ui_play_animation_preset('window', bad, 1)
    except ValueError as error: assert str(error) == vn_ui_preset_geometry_problem
    else: raise AssertionError(bad)
    assert vn_ui_preset_playbacks[ordinary,'window'] is old and vn_ui_animation_serial == token and vn_ui_preset_running(token)
rows = vn_ui_layout_resolve(vn_ui_layout_pages['dialog'])
assert set(rows) == {'window', 'caption'} and vn_ui_preset_finite_geometry(rows)
assert math.isclose(rows['window']['layout']['scaleX'], vn_ui_preset_display('window', 'scaleX')) and rows['caption']['matrix'] == rows['window']['matrix']
before = copy.deepcopy(vn_ui_preset_playbacks)
now = 40.0; vn_ui_preset_playbacks = copy.deepcopy(before); vn_ui_preset_tick()
assert vn_ui_preset_playbacks == before and not math.isclose(vn_ui_preset_display('window','opacity'), .6)
now += .6; vn_ui_preset_tick(finish=token)
assert not vn_ui_preset_running(token) and math.isclose(vn_ui_preset_display('window','opacity'), .6)
base[ordinary, 'opacity'] = .4
assert vn_ui_preset_display('window','opacity') == .4
current = modal
vn_ui_play_animation_preset('window', 'builtin_fade_out', 0)
assert vn_ui_preset_display('window','opacity') == 0 and vn_ui_preset_display('window','opacity',owner=ordinary) == .4
fade = vn_ui_play_animation_preset('window', 'builtin_fade_in', 1)
assert vn_ui_preset_running(fade) and vn_ui_preset_display('window','opacity') == 0
newer = vn_ui_play_animation_preset('window', 'builtin_fade_in', 0)
assert not vn_ui_preset_running(fade) and vn_ui_preset_display('window','opacity') == .8 and not vn_ui_preset_tick.samples
def denied(identity, access): raise ValueError(identity + ':' + access)
vn_component_guard_object = denied
vn_bp_task = {'componentLease': 'lease'}
try: vn_ui_play_animation_preset('window', 'builtin_fade_out', 0)
except ValueError as error: assert str(error) == 'window:write'
else: raise AssertionError('missing capability check')
vn_bp_task = None
for duration, speed in [(-2, 1), (True, 1), (1, False), (1, 0), (float('nan'), 1), (1, float('inf')), (1, 5e-324)]:
    try: vn_ui_play_animation_preset('window', 'builtin_fade_out', duration, speed)
    except Exception: pass
    else: raise AssertionError((duration, speed))
assert newer == vn_ui_animation_serial and vn_ui_preset_playbacks[modal,'window']['token'] == newer
vn_ui_lifecycle_context = {'key': modal, 'requestId': 6, 'phase': 'closeRequested'}
vn_ui_play_animation_preset('window', 'builtin_fade_out', 2); vn_ui_play_animation_preset('caption','builtin_fade_out',2)
vn_ui_lifecycle_context = None
independent = vn_ui_play_animation_preset('window', 'builtin_shake', 1)
vn_ui_preset_release(modal, 6)
assert (modal,'caption') not in vn_ui_preset_playbacks and vn_ui_preset_running(independent) and (ordinary,'window') in vn_ui_preset_playbacks
for prop in ('visible', 'active'):
    token = vn_ui_play_animation_preset('window','builtin_fade_in',1)
    blocked.add(('window',prop)); vn_ui_preset_prune(); blocked.clear()
    assert not vn_ui_preset_running(token) and token not in vn_ui_preset_tick.samples
vn_bp_task = {'async': 'pending'}
token = vn_ui_play_animation_preset('caption','builtin_shake',3)
vn_ui_preset_task_end('pending', False, None)
assert not vn_ui_preset_running(token) and token not in vn_ui_preset_tick.samples
vn_ui_preset_release(ordinary); assert not vn_ui_preset_playbacks
key = (modal, 'window')
held = vn_ui_play_animation_preset('window', 'expand', 4)
other = vn_ui_play_animation_preset('caption', 'builtin_fade_in', 4)
base[modal,'scaleX'] = 1e305
rows = vn_ui_layout_resolve(vn_ui_layout_pages['dialog'])
assert vn_ui_preset_finite_geometry(rows) and rows['window']['matrix'][0] == 1e305 and vn_ui_preset_prune.invalid[key] is vn_ui_preset_playbacks[key]
del base[modal,'scaleX']
latest = vn_ui_play_animation_preset('window', 'expand', 4)
vn_ui_preset_prune()
assert not vn_ui_preset_running(held) and vn_ui_preset_running(latest) and vn_ui_preset_running(other) and not messages
base[modal,'scaleX'] = 1e305
vn_ui_layout_resolve(vn_ui_layout_pages['dialog']); vn_ui_preset_prune()
assert not vn_ui_preset_running(latest) and vn_ui_preset_running(other) and vn_ui_preset_geometry_problem in messages[-1]
`;
  const python = process.env.VNS_TEST_PYTHON ?? (process.platform === 'win32' ? path.resolve('resources/runtime/lib/py3-windows-x86_64/python.exe') : 'python3');
  const result = spawnSync(python, ['-I', '-B', '-'], { input: script, encoding: 'utf8', windowsHide: true, timeout: 15_000 });
  assert.equal(result.error, undefined); assert.equal(result.status, 0, result.stderr + result.stdout);
});
