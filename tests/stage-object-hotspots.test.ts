import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { createProject, type Project } from '../src/core/model';
import { setStageViewport } from '../src/core/stage-viewport';
import { createStageObjectRuntime } from '../src/runtime/minigame-runtime';
import { createUiLayoutRuntime } from '../src/runtime/ui-layout-runtime';
import { createUiStageDisplayRuntime } from '../src/runtime/ui-stage-display-runtime';
import { systemPresenterScreens } from '../src/runtime/ui-system-presenter-runtime';

function fixture() {
  const project = createProject('舞台热区坐标');
  project.width = 1000;
  project.height = 600;
  project.ui.components = [];
  project.ui.customPages = [];
  return project;
}

function runGeometry(project: Project, body: string, outlet = false) {
  const layout = createUiLayoutRuntime(project);
  const geometry = layout.slice(layout.indexOf('    def vn_ui_matrix_multiply'), layout.indexOf('    def vn_ui_layout_values'));
  const runtime = createStageObjectRuntime(project).split('init python:\n')[1];
  const display = outlet ? createUiStageDisplayRuntime(project, new Map([['stage_page', { id: 'outlet', fit: 'contain' }]]), true).split('init python:\n')[1].split('\ndefault ')[0] : '';
  const input = `
import math, textwrap
from types import SimpleNamespace

def raw(value, extent):
    return value * extent if isinstance(value, float) else value

def place(width, height, render_width, render_height, placement):
    position_x, position_y, anchor_x, anchor_y, offset_x, offset_y, subpixel = placement
    return (raw(position_x or 0, width) + (offset_x or 0) - raw(anchor_x or 0, render_width), raw(position_y or 0, height) + (offset_y or 0) - raw(anchor_y or 0, render_height))

class LinearMatrix:
    def __init__(self, values): self.values = values
    def transform(self, horizontal, vertical):
        first, second, third, fourth = self.values
        return first * horizontal + third * vertical, second * horizontal + fourth * vertical

class Transform:
    def __init__(self, placement=(0, 0, 0, 0, 0, 0, True), reverse=None, offsets=(), size=(0, 0), child=None, **state):
        self.placement, self.reverse, self.offsets, self.render_size, self.child = placement, reverse, offsets, size, child
        self.state = SimpleNamespace(**dict(dict(alpha=1.0, events=True, available_width=1000, available_height=600, zoom=1.0, xzoom=1.0, yzoom=1.0, rotate=0.0), **state))
    def get_placement(self): return self.placement

scene = SimpleNamespace(layer_transform={}, camera_transform={})
context = SimpleNamespace(scene_lists=scene)
info = SimpleNamespace()
store = SimpleNamespace(vn_current_node='line', main_menu=False, vn_flow_phase=None)
host = SimpleNamespace(screen_name=['vn_minigame_custom'], scope={'_kwargs': {'minigame_id': 'pilot'}})
current = host
renpy = SimpleNamespace(Displayable=object, store=store, context=lambda: info, current_screen=lambda: current, game=SimpleNamespace(context=lambda: context), display=SimpleNamespace(transform=SimpleNamespace(Transform=Transform), displayable=SimpleNamespace(place=place), core=SimpleNamespace(absolute=SimpleNamespace(compute_raw=raw))))
config = SimpleNamespace(after_load_callbacks=[], interact_callbacks=[], layers=['master', 'screens'], detached_layers=[], always_shown_screens=[])
vn_minigame_context = dict(minigameId='pilot', runKey='run', token=3, stageObjects={})
vn_minigames = {'pilot': dict(uiPageId='stage_page')}
vn_minigame_finished, vn_bp_task = None, None
vn_current_node, vn_flow_phase, vn_interface_visible, vn_performance_active = 'line', None, True, False
vn_ui_native_page_screens, vn_ui_page_sessions = {}, {}
vn_input_screens, vn_ui_visible_page_order = lambda: [host], lambda: []
exec(textwrap.dedent(${JSON.stringify(systemPresenterScreens(project).runtime.split('init python:\n')[1].split('\nscreen ')[0])}))
exec(textwrap.dedent(${JSON.stringify(geometry)}))
exec(textwrap.dedent(${JSON.stringify(runtime)}))
${outlet ? `exec(textwrap.dedent(${JSON.stringify(display)}))` : ''}
item = dict(id='stage:visual:marker', name='路标', target=dict(kind='visual', instanceId='marker'), hotspot=dict(x=-.05, y=-.1, width=.1, height=.2), components=[])
vn_minigame_stage_object_mounts = {'pilot': [item]}
pose = dict(x=.5, y=.5, scale=1.0, rotation=0.0, opacity=1.0, visible=True)
vn_stage_object_present = lambda target: True
vn_stage_object_live_values = lambda target: dict(pose)
def polygon(row): return [(horizontal + row['x'], vertical + row['y']) for horizontal, vertical in row['polygon']]
def bounds(rows):
    assert len(rows) == 1, rows
    return vn_ui_polygon_bounds(polygon(rows[0]))
def near(actual, expected):
    assert len(actual) == len(expected), (actual, expected)
    assert all(abs(first - second) < 1e-7 for first, second in zip(actual, expected)), (actual, expected)
${body}
`;
  const executable = process.env.VNS_TEST_PYTHON ?? (process.platform === 'win32' ? path.resolve('resources/runtime/lib/py3-windows-x86_64/python.exe') : 'python3');
  const result = spawnSync(executable, ['-I', '-B', '-'], { input, encoding: 'utf8', windowsHide: true, timeout: 15000 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr || result.stdout);
}

test('stage hotspots apply the global viewport once and clip the same source and destination bounds', () => {
  const project = fixture();
  setStageViewport(project, { x: .1, y: .2, width: .6, height: .5, fit: 'contain' });
  runGeometry(project, `
near(bounds(vn_stage_object_hotspots('pilot')), (375, 240, 50, 60))
space = vn_stage_object_hotspot_space()
mapped = vn_stage_object_project_hotspot([(-100, 200), (100, 200), (100, 400), (-100, 400)], space)
near(vn_ui_polygon_bounds(mapped), (150, 220, 50, 100))
store.vn_flow_phase = 'afterTitle'
near(bounds(vn_stage_object_hotspots('pilot')), (450, 240, 100, 120))
store.vn_flow_phase, store.main_menu = None, True
near(bounds(vn_stage_object_hotspots('pilot')), (450, 240, 100, 120))
`);
});

test('stage hotspots compose rendered camera zoom rotation translation and layer shake', () => {
  runGeometry(fixture(), `
scene.layer_transform['master'] = Transform(placement=(0, 0, 0, 0, 10, 20, True), reverse=LinearMatrix((1, 0, 0, 1)), offsets=[(0, 0)], size=(1000, 600))
scene.camera_transform['master'] = Transform(placement=(.5, .5, .5, .5, 40, -20, True), reverse=LinearMatrix((0, 1.5, -1.5, 0)), offsets=[(900, 0)], size=(900, 1500), zoom=1.5, rotate=90.0)
near(bounds(vn_stage_object_hotspots('pilot')), (420, 220, 180, 150))
scene.camera_transform['master'].state.alpha = 0.0
assert not vn_stage_object_hotspots('pilot')
`);
});

test('new interaction transforms use copied two dimensional camera state before their first render', () => {
  runGeometry(fixture(), `
scene.layer_transform['master'] = Transform(placement=(0, 0, 0, 0, 10, 20, True))
scene.camera_transform['master'] = Transform(placement=(.5, .5, .5, .5, 40, -20, True), zoom=1.5, rotate=90.0)
near(bounds(vn_stage_object_hotspots('pilot')), (420, 220, 180, 150))
scene.camera_transform['master'].state.events = False
assert not vn_stage_object_hotspots('pilot')
scene.camera_transform['master'].state.events = True
scene.camera_transform['master'].state.perspective = True
assert not vn_stage_object_hotspots('pilot')
`);
});

test('the active stage outlet replaces the global viewport and follows contain cover rotation and parent clips', () => {
  const project = fixture();
  setStageViewport(project, { x: .1, y: .2, width: .6, height: .5, fit: 'contain' });
  runGeometry(project, `
row = dict(visible=True, clippedOut=False, width=400, height=300, renderMatrix=(0, 1, -1, 0, 800, 100), visiblePolygon=vn_ui_rect_polygon((500, 100, 300, 400)))
vn_ui_layout_for_components = lambda identities: {'outlet': row}
vn_ui_layout_size = lambda identity, axis, rows: rows[identity][axis]
vn_ui_get, vn_ui_parents = lambda identity, property: 1.0, {'outlet': 'frame'}
near(bounds(vn_stage_object_hotspots('pilot')), (626, 280, 48, 40))
vn_stage_display_targets['stage_page']['fit'] = 'cover'
near(bounds(vn_stage_object_hotspots('pilot')), (620, 275, 60, 50))
row['visiblePolygon'] = vn_ui_rect_polygon((630, 290, 40, 20))
near(bounds(vn_stage_object_hotspots('pilot')), (630, 290, 40, 20))
scene.camera_transform['master'] = Transform(placement=(.5, .5, .5, .5, 0, 0, True), zoom=1.5, rotate=90.0)
row['visiblePolygon'] = vn_ui_rect_polygon((500, 100, 300, 400))
near(bounds(vn_stage_object_hotspots('pilot')), (612.5, 255, 75, 90))
`, true);
});

test('hidden outlets ancestors absent sources and another host never leave fallback clickable rectangles', () => {
  runGeometry(fixture(), `
row = dict(visible=True, clippedOut=False, width=400, height=300, renderMatrix=(1, 0, 0, 1, 100, 100), visiblePolygon=vn_ui_rect_polygon((100, 100, 400, 300)))
vn_ui_layout_for_components = lambda identities: {'outlet': row}
vn_ui_layout_size = lambda identity, axis, rows: rows[identity][axis]
vn_ui_get, vn_ui_parents = lambda identity, property: 1.0, {'outlet': 'frame'}
assert vn_stage_object_hotspots('pilot')
row['visible'] = False
assert not vn_stage_object_hotspots('pilot')
row['visible'], row['clippedOut'] = True, True
assert not vn_stage_object_hotspots('pilot')
row['clippedOut'] = False
vn_ui_get = lambda identity, property: 0.0 if identity == 'frame' else 1.0
assert not vn_stage_object_hotspots('pilot')
vn_ui_get = lambda identity, property: 1.0
current = SimpleNamespace()
assert not vn_stage_object_hotspots('pilot')
current, vn_current_node = host, None
assert not vn_stage_object_hotspots('pilot')
info.vn_stage_display_lease = ('stage_page', 3)
assert vn_stage_object_hotspots('pilot')
vn_stage_display_targets.clear()
assert not vn_stage_object_hotspots('pilot')
`, true);
});

test('stored stage outlet contents use the captured camera instead of an unrelated current master camera', () => {
  runGeometry(fixture(), `
row = dict(visible=True, clippedOut=False, width=400, height=300, renderMatrix=(1, 0, 0, 1, 100, 100), visiblePolygon=vn_ui_rect_polygon((100, 100, 400, 300)))
vn_ui_layout_for_components = lambda identities: {'outlet': row}
vn_ui_layout_size = lambda identity, axis, rows: rows[identity][axis]
vn_ui_get, vn_ui_parents = lambda identity, property: 1.0, {}
vn_current_node = None
saved_camera = Transform(placement=(.5, .5, .5, .5, 80, 0, True))
vn_minigame_context['stageDisplayContents'] = dict(view=object(), fields={'camera_transform': saved_camera})
scene.camera_transform['master'] = Transform(placement=(.5, .5, .5, .5, 200, 0, True))
near(bounds(vn_stage_object_hotspots('pilot')), (312, 226, 40, 48))
info.vn_stage_display_lease = ('stage_page', 3)
near(bounds(vn_stage_object_hotspots('pilot')), (360, 226, 40, 48))
`, true);
});

test('fractional hotspot mask coordinates retain the same integer origin as their button bounds', () => {
  runGeometry(fixture(), `
pose['x'], pose['y'] = .50025, .5005
rows = vn_stage_object_hotspots('pilot')
near(bounds(rows), (450.25, 240.3, 100, 120))
assert (rows[0]['x'], rows[0]['y'], rows[0]['width'], rows[0]['height']) == (450, 240, 101, 121)
near(rows[0]['polygon'][0], (.25, .3))
vn_minigame_finished = 'success'
assert not vn_stage_object_hotspots('pilot')
`);
});
