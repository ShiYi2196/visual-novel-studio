import { systemPresenterScreens } from '../src/runtime/ui-system-presenter-runtime';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { createProject, type Project, type UiComponent } from '../src/core/model';
import { projectUiControllersForPlayback } from '../src/core/ui-controller-project';
import { setStageViewport } from '../src/core/stage-viewport';
import { compileProject } from '../src/runtime/compiler';
import { createScreens } from '../src/runtime/screens';
import { createUiStageDisplayRuntime, uiStageDisplayTargets } from '../src/runtime/ui-stage-display-runtime';
import { createUiLayoutRuntime } from '../src/runtime/ui-layout-runtime';

function parts(page: UiComponent['page'], prefix: string, linked = true) {
  const object: UiComponent = { id: prefix + '_frame', page, kind: 'panel', objectRoot: true, text: '', x: .15, y: .2, width: .55, height: .48 };
  const display: UiComponent = { id: prefix + '_display', page, kind: 'panel', objectId: object.id, text: '', x: 0, y: 0, width: 1, height: 1, stageDisplay: { version: 1, fit: prefix === 'upper' ? 'cover' : 'contain' } };
  const controller: UiComponent = { ...object, id: prefix + '_logic', controller: { version: 1, routes: linked ? [{ kind: 'stageDisplay', targetId: display.id }] : [] } };
  return [object, display, controller];
}

function fixture() {
  const project = createProject('显示接收端'); project.schemaVersion = 16; project.width = 1000; project.height = 600;
  project.ui.components = [...parts('say', 'line'), ...parts('say', 'idle', false), ...parts('main', 'title')];
  project.ui.customPages = [{ id: 'window_page', name: '上层', modal: false, components: parts('custom', 'upper') }];
  return project;
}

function compile(project: Project) {
  const result = compileProject(project);
  assert.deepEqual(result.diagnostics.filter(diagnostic => diagnostic.severity === 'error'), []);
  return result.files;
}

function screen(source: string, name: string) {
  const start = source.indexOf(`\nscreen ${name}(`);
  assert.ok(start >= 0, name);
  return source.slice(start + 1).split(/\n(?=screen |default |init |style |define )/)[0];
}

test('未接线或不使用新组件的作品保留原舞台，空显示件透明而非面板', () => {
  const plain = createProject();
  const legacy = compile(plain);
  for (const contents of Object.values(legacy)) assert.doesNotMatch(contents, /vn_stage_display_/);
  plain.schemaVersion = 16; plain.ui.components = parts('say', 'idle', false);
  const blank = compile(plain);
  assert.equal(blank['game/options.rpy'], legacy['game/options.rpy']);
  assert.doesNotMatch(blank['game/story.rpy'], /vn_stage_display_/);
  assert.doesNotMatch(screen(blank['game/screens.rpy'], 'vn_components_say_component_idle_display'), /add |vn_stage_display_|background vn_ui_box/);
});

test('已接线的实际组件承载演出，使用本地布局，不从组件执行剧情或重播音频', () => {
  const authored = fixture(), before = structuredClone(authored), files = compile(authored);
  const options = files['game/options.rpy'], screens = files['game/screens.rpy'];
  assert.match(options, /config\.layers\[config\.layers\.index\("master"\)\] = "vn_stage_backdrop"/);
  assert.match(options, /config\.detached_layers\.append\("master"\)/);
  assert.match(options, /source = Fixed\(vn_stage_display_source\(identity\), xysize=\(1000, 600\), clipping=True\)/);
  assert.match(options, /if vn_stage_display_story\(\): return Layer\("master"\)/);
  const routing = options.slice(options.indexOf('    config.layers[config.layers.index("master")]'));
  assert.doesNotMatch(routing, /screenshot\(|renpy\.music\.|jump vn_|Start\(/);
  for (const [name, id, fit] of [['vn_components_say', 'line_display', 'contain'], ['vn_components_custom_window_page', 'upper_display', 'cover']]) {
    const receiver = screen(screens, `${name}_component_${id}`);
    assert.match(receiver, new RegExp(`if vn_stage_display_receiving\\("${id}"\\):`));
    assert.match(receiver, new RegExp(`vn_stage_display_surface\\("${id}", vn_ui_layout_size\\("${id}", "width", _vn_layout\\), vn_ui_layout_size\\("${id}", "height", _vn_layout\\), "${fit}"\\)`));
    assert.doesNotMatch(receiver, /vn_ui_box\(|renpy\.show\(|Function\(|vn_run_blueprint\(/);
  }
  assert.match(screen(screens, 'vn_interaction'), /for hotspot, _vn_x, _vn_y, _vn_w, _vn_h, _vn_polygon in vn_stage_display_hotspots/);
  assert.deepEqual(authored, before);
  assert.equal(createScreens(projectUiControllersForPlayback(authored)), screens);
});

test('独立页面接管期间不二次裁剪旧舞台，关闭时旧数值区域仍作为后备', () => {
  const project = fixture(); project.ui.components = project.ui.components.filter(component => component.page !== 'say');
  setStageViewport(project, { x: .1, y: .1, width: .7, height: .6, fit: 'cover' });
  const files = compile(project), options = files['game/options.rpy'];
  assert.match(options, /add vn_stage_viewport_master\(Layer\("master"\)\)/);
  assert.doesNotMatch(options, /config\.layer_transforms\["master"\] =/);
  assert.doesNotMatch(files['game/story.rpy'], /transition = vn_stage_viewport_transition\(transition\)/);
  assert.match(files['game/00-vn-ui.rpy'], /config\.layers \+ \["master"\]/);
});

test('实际生成的路由、页面实例租约、适配与可点区域使用相同的实时变换', () => {
  const project = projectUiControllersForPlayback(fixture());
  const source = createUiStageDisplayRuntime(project, uiStageDisplayTargets(project), false).split('init python:\n')[1].split('\ndefault ')[0];
  const layout = createUiLayoutRuntime(project);
  const matrices = layout.slice(layout.indexOf('    def vn_ui_matrix_multiply'), layout.indexOf('    def vn_ui_layout_values'));
  const script = `
import textwrap
from types import SimpleNamespace
config = SimpleNamespace(layers=['master','screens'], detached_layers=[], always_shown_screens=[])
info = SimpleNamespace()
store = SimpleNamespace(main_menu=False)
renpy = SimpleNamespace(Displayable=object, current_screen=lambda: current, context=lambda: info)
vn_ui_native_page_screens = {'ui:main': ['main_menu'], 'ui:say': ['say']}
sessions = {'ui:main': {'token': 2}}
vn_ui_native_page_scope = lambda page, create=False: sessions.get(page)
vn_ui_page_sessions = {'window_page': {'token': 3}}
vn_minigame_context, vn_minigames, vn_minigame_finished = {}, {}, None
vn_current_node, vn_flow_phase, vn_interface_visible, vn_performance_active = 'line', None, True, False
vn_line_text_place = lambda what: what == 'placed'
def host(name, **fields): return SimpleNamespace(screen_name=[name], scope={'_kwargs': fields})
say, upper, wait, title = host('say', what='dialogue'), host('vn_blueprint_pages'), host('vn_custom_page_window_page', _vn_waiting=True), host('main_menu')
pages, screens, current = ['window_page'], [say, upper, wait], upper
vn_input_screens, vn_ui_visible_page_order = lambda: screens, lambda: pages
exec(textwrap.dedent(${JSON.stringify(systemPresenterScreens(project).runtime.split('init python:\n')[1].split('\nscreen ')[0])}))
exec(textwrap.dedent(${JSON.stringify(matrices)}))
exec(textwrap.dedent(${JSON.stringify(source)}))
assert vn_stage_display_target() == 'upper_display' and vn_stage_display_receiving('upper_display')
current = say
assert not vn_stage_display_receiving('line_display') and not vn_stage_display_receiving('upper_display')
pages.clear()
assert vn_stage_display_receiving('line_display')
say.scope['_kwargs']['what'] = 'placed'
assert vn_stage_display_target() is None
screens[:], current, vn_current_node, store.main_menu = [title], title, None, True
assert vn_stage_display_target() == 'title_display' and not vn_stage_display_receiving('title_display')
info.vn_stage_display_lease = ('ui:main', 2)
assert vn_stage_display_receiving('title_display')
sessions['ui:main']['token'] = 7
assert not vn_stage_display_receiving('title_display')
cleared = []
renpy.scene = lambda layer: cleared.append(layer)
renpy.show_layer_at = lambda *args, **kwargs: None
vn_bp_task, vn_stage_display_changes = {'page':'ui:main'}, {}
vn_bp_task_alive = lambda task: True
vn_stage_display_page_continue()
assert not cleared and not vn_stage_display_changes
vn_stage_display_page_write()
assert cleared == ['master'] and vn_stage_display_changes == {'lease':('ui:main',7)}
view = object()
changed = dict(vn_stage_display_changes, entries=[], view=view)
vn_stage_display_restore(changed, vn_bp_task)
info.vn_stage_display_lease = None
assert vn_stage_display_receiving('title_display') and vn_stage_display_source('title_display') is view
sessions['ui:main'] = {'token': 8}
vn_stage_display_restore(changed, vn_bp_task)
assert not vn_stage_display_receiving('title_display') and sessions['ui:main'] == {'token':8}
assert vn_stage_display_fit(400, 300, 'contain') == (0.4, 0.0, 30.0)
assert vn_stage_display_fit(400, 300, 'cover') == (0.5, -50.0, 0.0)
screens[:], pages[:], current, vn_current_node, store.main_menu = [upper], ['window_page'], upper, 'line', False
row = dict(visible=True, clippedOut=False, width=400, height=300, renderMatrix=(0,1,-1,0,600,60), visiblePolygon=[(600,60),(600,300),(300,300),(300,60)])
vn_ui_layout_for_components = lambda ids: {'upper_display':row}
vn_ui_get = lambda component, prop: 1
vn_ui_parents = {'upper_display':'parent'}
vn_ui_layout_size = lambda component, axis, rows: rows[component][axis]
hotspots = [dict(id='scene', x=0,y=0,width=1,height=1), dict(id='outside', x=.9,y=.1,width=.05,height=.05)]
found = vn_stage_display_hotspots('upper_display', hotspots)
assert len(found) == 1 and found[0][1:5] == (300,60,300,240), found
row['visible'] = False
assert vn_stage_display_target() == 'upper_display' and not vn_stage_display_hotspots('upper_display', hotspots)
`;
  const python = process.env.VNS_TEST_PYTHON ?? (process.platform === 'win32' ? path.resolve('resources/runtime/lib/py3-windows-x86_64/python.exe') : 'python3');
  const result = spawnSync(python, ['-I', '-B', '-'], { input: script, encoding: 'utf8', windowsHide: true, timeout: 15_000 });
  assert.equal(result.status, 0, result.stderr || String(result.error));
});
