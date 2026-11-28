import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { createProject, type UiComponent } from '../src/core/model';
import { uiPropertyControlDesignSnapshot, uiPropertyControlSnapshot } from '../src/core/ui-property-control-snapshot';
import { uiProperties, uiPropertyApplies, uiPropertyDefault, uiPropertyDefaults } from '../src/core/ui-properties';
import { uiTransformPropertyFields } from '../src/core/ui-transform-properties';
import { pythonLiteral } from '../src/runtime/literals';
import { createUiAnimationRuntime } from '../src/runtime/ui-animation-runtime';
import { createUiComponentStateRuntime } from '../src/runtime/ui-component-state-runtime';
import { createUiLayoutRuntime } from '../src/runtime/ui-layout-runtime';
import { createUiPageInterfaceRuntime } from '../src/runtime/ui-page-interface-runtime';
import { createUiRuntime } from '../src/runtime/ui-runtime';

function fixture() {
  const project = createProject('确认框的局部变换');
  project.width = 1000; project.height = 500;
  const window: UiComponent = { id: 'window', kind: 'panel', page: 'custom', objectRoot: true, text: '', x: .1, y: .2, width: .4, height: .3,
    layout: { version: 1, anchorX: .5, anchorY: .5, pivotX: .5, pivotY: .5 }, style: { opacity: .6 }, transformInput: { pageId: 'dialog', parameterId: 'placement' } };
  const caption: UiComponent = { id: 'caption', kind: 'text', page: 'custom', text: '是否继续？', x: 0, y: 0, width: .5, height: .5, parentId: window.id };
  const button: UiComponent = { id: 'answer', kind: 'button', page: 'custom', text: '确定', x: .5, y: .5, width: .5, height: .5, parentId: window.id };
  const components = [window, caption, button];
  project.ui.components = []; project.ui.instances = [];
  project.ui.customPages = [{ id: 'dialog', name: '确认框', modal: true, opening: { presentation: 'overlay', wait: true, input: 'block' }, components }];
  project.ui.pageInterfaces = { dialog: { version: 1, inputs: [{ id: 'placement', name: '窗口变换', direction: 'input', dataType: 'uiTransform', required: false, defaultValue: { x: .3, rotation: -15, opacity: 0 } }], outputs: [
    { id: 'result', name: '结果变换', direction: 'output', dataType: 'uiTransform', required: false, defaultValue: { y: 0 } },
  ] } };
  return { project, components, window, button };
}

test('整卡绑定保留未填的设计值，单字段控制优先；当前状态快照不会修改设计', () => {
  const { project, window, button } = fixture();
  project.variables = [{ id: 'position', name: '位置', type: 'number', initial: .7, persistent: false }, { id: 'switch', name: '组件开关', type: 'boolean', initial: true, persistent: false }];
  window.propertyControls = { x: { mode: 'follow', parameterId: 'position' }, active: { mode: 'follow', parameterId: 'switch' } };
  const before = structuredClone(project), design = uiPropertyControlDesignSnapshot(project, window);
  assert.equal(design.component.x, .7); assert.equal(design.component.height, .3); assert.equal(design.component.style?.opacity, 0);
  assert.deepEqual(design.component.layout, { ...window.layout, rotation: -15 });
  const live = uiPropertyControlSnapshot(project, window, { position: 0, switch: false });
  assert.equal(live.component.x, 0); assert.equal(live.component.active, false); assert.equal(live.component.style?.opacity, 0);
  assert.equal(uiPropertyDefault(project, window, 'active'), true); assert.equal(uiPropertyDefault(project, window, 'visible'), true);
  assert.equal(uiPropertyDefault(project, button, 'enabled'), true); assert.equal(uiPropertyApplies(window, 'enabled'), false);
  const wrongPage = { ...window, transformInput: { pageId: 'other', parameterId: 'placement' } };
  assert.equal(uiPropertyControlDesignSnapshot(project, wrongPage).component.style?.opacity, .6);
  assert.deepEqual(project, before);
});

const dedent = (source: string) => source.split('\n').map(line => line.startsWith('    ') ? line.slice(4) : line).join('\n');
function pythonFunction(source: string, name: string) {
  const lines = source.split('\n'), start = lines.findIndex(line => line.startsWith('    def ' + name + '('));
  assert.notEqual(start, -1, name);
  let end = start + 1;
  while (end < lines.length && (!lines[end].trim() || lines[end].startsWith('        '))) end++;
  return dedent(lines.slice(start, end).join('\n'));
}

test('生成的运行时按确认框实例隔离变换、命中及返回字典，并可分别播放和停止缩放旋转', () => {
  const { project, components } = fixture(), runtime = createUiRuntime(project), animation = createUiAnimationRuntime(project);
  const methods = (source: string, names: string[]) => names.map(name => pythonFunction(source, name)).join('\n');
  const script = `
from types import SimpleNamespace as NS
import math
config = NS(after_load_callbacks=[])
now = [0.0]
renpy = NS(display=NS(core=NS(get_time=lambda: now[0])), retain_after_load=lambda: None, restart_interaction=lambda: None)
${dedent(createUiPageInterfaceRuntime(project).split('init python:\n')[1])}
${dedent(createUiLayoutRuntime(project))}
${dedent(createUiComponentStateRuntime(project))}
${methods(runtime, ['vn_ui_get', 'vn_ui_transform_property', 'vn_ui_component_available'])}
${methods(animation, ['vn_ui_animation_tick', 'vn_ui_animation_value', 'vn_ui_track_value', 'vn_ui_clip_time', 'vn_ui_animate', 'vn_ui_stop_animation', 'vn_ui_animation_active', 'vn_ui_play_animation'])}
vn_ui_defaults = ${pythonLiteral(uiPropertyDefaults(project, components))}
vn_ui_allowed_properties = {identity: set(props) for identity, props in vn_ui_defaults.items()}
vn_ui_property_types = ${pythonLiteral(Object.fromEntries(Object.entries(uiProperties).map(([key, value]) => [key, value.type])))}
vn_ui_transform_inputs = {'window': {'pageId': 'dialog', 'parameterId': 'placement'}}
vn_ui_transform_properties = ${pythonLiteral(uiTransformPropertyFields)}
vn_ui_component_pages = {identity: 'dialog' for identity in vn_ui_defaults}
vn_ui_interface_records, vn_ui_interface_recovery, vn_ui_overrides = {}, {}, {}
vn_ui_asset_bindings, vn_ui_text_bindings, vn_ui_property_fallbacks, vn_ui_controls = {}, {}, {}, {}
vn_ui_conditions = {identity: {} for identity in vn_ui_defaults}
vn_ui_lifecycle_context, vn_bp_task = None, None
task = dict(page='dialog', native=dict(token=11, confirmation=True))
vn_ui_controller_page_key = lambda page: vn_ui_interface_key(task)
vn_ui_state_owner = lambda page: (task, vn_ui_interface_key(task))
vn_ui_controller_page_display = lambda *args: None
controlled = {}
vn_ui_property_control = lambda identity, field: controlled.get((identity, field))
vn_ui_property_control_read = lambda identity, field, control: control
assert vn_ui_get('window', 'opacity') == 0 and vn_ui_get('window', 'layoutRotation') == -15
given = dict(x=0, rotation=30, scaleX=-1, width=.6)
first = vn_ui_interface_prepare('dialog', dict(message='继续？', placement=given), task=task, confirmation=True)
given['width'] = .05
assert vn_ui_interface_get('dialog', 'inputs', 'message') == '继续？'
assert vn_ui_get('window', 'width') == .6 and vn_ui_get('window', 'height') == .3
assert vn_ui_get('window', 'opacity') == .6 and vn_ui_get('window', 'x') == 0
controlled['window', 'x'] = .25
vn_ui_overrides['window'] = dict(x=.125, scaleX=2)
assert vn_ui_get('window', 'x') == .25 and vn_ui_get('window', 'scaleX') == 2
rows = vn_ui_layout_resolve()
assert rows['window']['width'] == 600 and rows['answer']['width'] == 300
center = vn_ui_matrix_point(rows['answer']['renderMatrix'], (150, 37.5))
inside = vn_ui_matrix_point(rows['answer']['inverse'], center)
assert math.isclose(inside[0], 150) and math.isclose(inside[1], 37.5)
session = dict(page='dialog')
vn_ui_confirmation_current = lambda: session
vn_ui_confirmation_interactive = lambda current: not current.get('locked')
assert vn_ui_component_available('answer', rows)
session['locked'] = True
assert not vn_ui_component_available('answer', rows)
session['locked'] = False
vn_ui_overrides['window']['scaleX'] = 0
assert not vn_ui_component_available('answer', vn_ui_layout_resolve())
del vn_ui_overrides['window']['scaleX']
vn_ui_overrides['window']['visible'] = False
assert vn_ui_active('answer') and not vn_ui_component_available('answer', vn_ui_layout_resolve())
del vn_ui_overrides['window']['visible']
vn_ui_overrides['window']['active'] = False
assert not vn_ui_active('answer') and not vn_ui_layout_paintable('answer', vn_ui_layout_resolve())
assert not vn_ui_layout_paintable('answer', vn_ui_layout_resolve(['answer']))
del vn_ui_overrides['window']['active']
result_value = {'rotation': 12}
readback = vn_ui_interface_set_output('dialog', 'result', result_value, 'uiTransform')
result_value['rotation'] = 24; readback['rotation'] = 48
record = vn_ui_interface_records[first['key']]
result = vn_ui_interface_completion('dialog', record=record)
assert result['outputs']['result'] == {'rotation': 12}
result['outputs']['result']['rotation'] = 90
assert vn_ui_interface_get('dialog', 'outputs', 'result') == {'rotation': 12}
task = dict(page='dialog', native=dict(token=22, confirmation=True))
vn_ui_interface_prepare('dialog', task=task, confirmation=True)
assert vn_ui_get('window', 'opacity') == 0 and vn_ui_get('window', 'layoutRotation') == -15
assert vn_ui_interface_get('dialog', 'outputs', 'result') == {'y': 0}
for invalid in ({'scaleX': True}, {'radius': 9}, {'y': float('nan')}, {'width': -1}, {'opacity': 1.1}, ['x']):
    assert not vn_ui_interface_valid('uiTransform', invalid)
vn_ui_animations, vn_ui_animation_serial = {}, 0
vn_bp_task_alive = lambda task: True
vn_ui_property_prepare = lambda targets: None
vn_ui_property_animation_claim = lambda identity, field: vn_ui_animations.pop((identity, field), None)
vn_parameter_flush_animations = lambda: None
vn_ui_property_changes_applied = lambda changes: None
def vn_ui_property_apply(assignments, **options):
    for identity, field, value in assignments: vn_ui_overrides.setdefault(identity, {})[field] = value
    return []
for field, target in [('scaleX', 2), ('scaleY', -1), ('layoutRotation', 75)]:
    assert vn_ui_animation_active(vn_ui_animate('window', field, target, 2, 'linear'))
now[0] = 1; vn_ui_animation_tick()
assert vn_ui_get('window', 'scaleX') == 1.5 and vn_ui_get('window', 'scaleY') == 0 and vn_ui_get('window', 'layoutRotation') == 30
vn_ui_stop_animation('window', 'layoutRotation', True)
vn_ui_stop_animation('window', 'scaleY')
now[0] = 2; vn_ui_animation_tick()
assert vn_ui_get('window', 'scaleX') == 2 and vn_ui_get('window', 'scaleY') == 0 and vn_ui_get('window', 'layoutRotation') == 75
def track(identity, field, middle, end):
    return dict(componentId=identity, property=field, keys=[dict(time=1, value=middle, easing='linear'), dict(time=2, value=end, easing='linear')])
vn_ui_overrides['caption'] = dict(active=False)
vn_ui_animation_clips = {'pose': dict(duration=2, tracks=[track('window', 'scaleX', .5, 1), track('window', 'scaleY', 1, -1), track('window', 'layoutRotation', 0, -90), track('caption', 'opacity', 0, .5)])}
token = vn_ui_play_animation('pose')
assert vn_ui_animation_active(token) and len(vn_ui_animations) == 3
now[0] = 2.5; vn_ui_animation_tick()
assert vn_ui_get('window', 'scaleX') == 1.25 and vn_ui_get('window', 'scaleY') == .5 and vn_ui_get('window', 'layoutRotation') == 37.5
vn_ui_overrides['window']['visible'] = False
now[0] = 3; vn_ui_animation_tick()
assert vn_ui_get('window', 'scaleX') == .5 and vn_ui_get('window', 'scaleY') == 1 and vn_ui_get('window', 'layoutRotation') == 0
vn_ui_overrides['window']['active'] = False
now[0] = 4; vn_ui_animation_tick()
assert not vn_ui_animation_active(token) and vn_ui_get('window', 'layoutRotation') == 0
assert not vn_ui_animation_active(vn_ui_animate('window', 'layoutRotation', -90, 1, 'linear'))
`;
  const python = process.env.VNS_TEST_PYTHON ?? (process.platform === 'win32' ? path.resolve('resources/runtime/lib/py3-windows-x86_64/python.exe') : 'python3');
  const result = spawnSync(python, ['-I', '-B', '-'], { input: script, encoding: 'utf8', windowsHide: true, timeout: 15_000 });
  assert.equal(result.error, undefined); assert.equal(result.status, 0, result.stderr + result.stdout);
});
