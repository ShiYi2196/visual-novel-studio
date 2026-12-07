import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { blueprintNodeDefaults, createBlueprintGraph } from '../src/core/blueprint';
import { createProject, declaredUiComponents, type Project, type UiComponent } from '../src/core/model';
import { projectUiControllersForPlayback } from '../src/core/ui-controller-project';
import { uiPropertyDefaults } from '../src/core/ui-properties';
import { blueprintTaskRuntime } from '../src/runtime/blueprint-task-runtime';
import { pythonLiteral } from '../src/runtime/literals';
import { createUiComponentStateRuntime } from '../src/runtime/ui-component-state-runtime';
import { createUiRuntime } from '../src/runtime/ui-runtime';

const component = (id: string, kind: UiComponent['kind'], fields: Partial<UiComponent> = {}): UiComponent => ({ id, kind, page: 'main', text: id, x: 0, y: 0, width: .4, height: .2, ...fields });

function runtimeFunction(source: string, name: string) {
  const lines = source.split('\n');
  const start = lines.findIndex(line => line.startsWith('    def ' + name + '('));
  assert.notEqual(start, -1, name);
  let end = start + 1;
  while (end < lines.length && (!lines[end].trim() || lines[end].startsWith('        '))) end++;
  return lines.slice(start, end).map(line => line.slice(4)).join('\n');
}

function exercise(project: Project, body: string) {
  const defaults = uiPropertyDefaults(project, declaredUiComponents(project));
  const code = `
from types import SimpleNamespace
import copy
config = SimpleNamespace(interact_callbacks=[], after_load_callbacks=[])
renpy = SimpleNamespace(retain_after_load=lambda: None, restart_interaction=lambda: None)
vn_ui_component_epochs, vn_ui_component_observed, vn_ui_overrides, sources, vn_ui_animations = {}, {}, {}, {}, {}
vn_ui_images, vn_ui_videos, vn_spine_components, vn_ui_text_bindings = {}, {}, {}, {}
vn_ui_control_value_properties, vn_ui_control_range_fields, vn_ui_controls = (), (), {}
vn_ui_property_info = {"active": {"writable": True}, "visible": {"writable": True}}
vn_ui_defaults = ${pythonLiteral(defaults)}
vn_ui_allowed_properties = {identity: frozenset(fields) for identity, fields in vn_ui_defaults.items()}
stopped, cancels, music = [], [], []
def vn_ui_get(identity, field): return sources.get((identity, field), vn_ui_overrides.get(identity, {}).get(field, vn_ui_defaults[identity][field]))
def vn_ui_default(identity, field): return vn_ui_defaults[identity][field]
def vn_ui_cancel_pointer(identities): cancels.append(set(identities))
def vn_ui_image_invalidate(identity, recover=False): stopped.append(("image", identity))
def vn_ui_video_release(identity): stopped.append(("video", identity))
def vn_ui_spine_release(identity): stopped.append(("spine", identity))
def vn_audio_source_prune(): music.append(True)
def vn_bp_async_prune(): pass
def vn_audio_clip_tick(): pass
def vn_ui_feedback_disable(identities): pass
def vn_ui_layout_changed(): pass
def vn_parameter_flush_animations(): pass
def vn_ui_control_reset_options(identity): pass
def vn_ui_video_reset(identity): pass
def vn_ui_spine_reset(identity): pass
def vn_ui_spine_validate_change(*args): pass
${createUiComponentStateRuntime(project).replace(/^    /gm, '')}
${runtimeFunction(blueprintTaskRuntime, 'vn_bp_task_alive')}
${body}
`;
  const executable = process.env.VNS_TEST_PYTHON ?? (process.platform === 'win32' ? path.resolve('resources/runtime/lib/py3-windows-x86_64/python.exe') : 'python3');
  const result = spawnSync(executable, ['-I', '-B', '-'], { input: code, encoding: 'utf8', timeout: 15_000, windowsHide: true });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr || result.stdout);
}

function hierarchy() {
  const project = createProject('独立组件实例');
  project.ui.components = [component('parent', 'panel', { objectRoot: true }), component('group', 'panel', { objectRoot: true, parentId: 'parent' }),
    component('button', 'button', { objectId: 'group', disabled: true }), component('picture', 'image', { objectId: 'group' }),
    component('film', 'video', { objectId: 'group' }), component('rig', 'spine', { objectId: 'group' }), component('elsewhere', 'panel', { objectRoot: true })];
  return project;
}

test('点击事件记录实际来源及父级代次，调用动作模块前后保留同一来源', () => {
  const project = hierarchy(), graph = createBlueprintGraph('ui', '点击来源');
  const event = blueprintNodeDefaults('eventClick');
  event.properties.componentId = 'button';
  graph.nodes.push(event); project.blueprints.push(graph);
  exercise(project, `
task = vn_ui_component_event_task({}, ${pythonLiteral(graph.id)}, ${pythonLiteral(event.id)})
assert dict(task["componentLeases"]) == {"button": 0, "group": 0, "parent": 0}
assert vn_bp_task_alive(task)
vn_ui_overrides["group"] = {"active": False}
vn_ui_component_state_change("group")
assert not vn_bp_task_alive(task)
vn_ui_overrides["group"].clear()
vn_ui_component_state_change("group")
assert not vn_bp_task_alive(task)
assert vn_bp_task_alive(vn_ui_component_event_task({}, ${pythonLiteral(graph.id)}, ${pythonLiteral(event.id)}))
`);
});

test('纯音频没有显示属性，内部可见性查询沿用父级，隐藏不停止音频', () => {
  const project = hierarchy();
  project.ui.components.push(component('sound', 'panel', { objectId: 'group', audioSource: { version: 1, mixer: 'sound', autoplay: false, loop: false, volume: 1, fadeIn: 0, fadeOut: 0 } }),
    component('music', 'panel', { objectId: 'group', audioSource: { version: 1, mixer: 'music', autoplay: false, loop: true, volume: 1, fadeIn: 0, fadeOut: 0 } }));
  exercise(project, `
for identity in ("music", "sound"):
    assert "visible" not in vn_ui_allowed_properties[identity] and vn_ui_component_visual(identity)
vn_ui_overrides["group"] = {"visible": False}
for identity in ("music", "sound"):
    assert not vn_ui_component_visual(identity) and vn_ui_component_active(identity)
vn_ui_overrides["group"].clear()
vn_ui_overrides["sound"] = {"active": False}
assert vn_ui_component_visual("music") and not vn_ui_component_visual("sound") and not vn_ui_component_active("sound")
`);
});

test('隐藏只影响显示；按钮不管同对象图像，源和远端宿主的旧代次不会被重新绑定', () => {
  exercise(hierarchy(), `
vn_ui_images = {"picture": {}}
vn_ui_videos = {"film": {}}
vn_spine_components = {"rig": {}}
child = vn_ui_component_bind_task({}, "button")
shared = vn_ui_component_bind_task(child, "elsewhere")
sibling = vn_ui_component_bind_task({}, "picture")
outside = vn_ui_component_bind_task({}, "elsewhere")
assert vn_bp_task_alive(shared) and not vn_ui_get("button", "enabled")
vn_ui_overrides["group"] = {"visible": False}
assert vn_ui_component_active("button") and not vn_ui_component_visual("picture") and vn_bp_task_alive(shared) and not stopped
vn_ui_overrides["button"] = {"active": False}
vn_ui_component_state_change("button")
assert not vn_bp_task_alive(shared) and vn_bp_task_alive(sibling) and not stopped and cancels == [{"button"}]
vn_ui_overrides["button"].clear()
vn_ui_component_state_change("button")
assert not vn_bp_task_alive(vn_ui_component_bind_task(shared, "button")) and not vn_bp_task_alive(dict(buttonId="button"))
assert vn_bp_task_alive(vn_ui_component_bind_task({}, "button"))
vn_ui_animations.update({("elsewhere", "opacity"): dict(task=shared), ("elsewhere", "x"): dict(task=outside), ("picture", "x"): dict(task=None)})
vn_ui_overrides["parent"] = {"active": False}
vn_ui_component_state_change("parent")
assert not vn_bp_task_alive(sibling) and vn_bp_task_alive(outside)
assert set(stopped) == {("image", "picture"), ("video", "film"), ("spine", "rig")}
assert set(vn_ui_animations) == {("elsewhere", "x")} and "elsewhere" not in cancels[-1]
vn_ui_overrides["parent"].clear()
vn_ui_component_state_change("parent")
assert not vn_bp_task_alive(copy.deepcopy(sibling)) and not vn_bp_task_alive(dict(componentParent=sibling))
`);
});

test('实际单项与整对象重置恢复设计启用值，读档只取消已改变的持久来源，重开页有新令牌', () => {
  const project = hierarchy();
  project.variables.push({ id: 'flag', name: '运行', type: 'boolean', initial: true, persistent: true });
  project.ui.components.find(item => item.id === 'group')!.propertyControls = { active: { mode: 'follow', parameterId: 'flag' } };
  const runtime = createUiRuntime(project);
  exercise(project, `
${runtimeFunction(runtime, 'vn_ui_reset')}
${runtimeFunction(runtime, 'vn_ui_reset_property')}
${runtimeFunction(blueprintTaskRuntime, 'vn_bp_task_create')}
vn_custom_pages, vn_ui_native_page_screens, vn_flow_active_step = {"dialog"}, {}, None
current = dict(page="dialog", token=31)
def vn_ui_confirmation_current(page): return current if page == "dialog" else None
def vn_ui_native_page_alive(native): return native is current
old_page = vn_ui_component_bind_task(vn_bp_task_create("dialog"), "picture")
assert vn_bp_task_alive(old_page) and old_page["pageToken"] == 31
current = dict(page="dialog", token=32)
assert not vn_bp_task_alive(old_page) and vn_bp_task_create("dialog")["pageToken"] == 32
def check_reset(reset):
    before = vn_ui_component_bind_task({}, "picture")
    vn_ui_overrides["parent"] = {"active": False}
    vn_ui_component_state_change("parent")
    reset()
    assert vn_ui_component_active("picture") and not vn_bp_task_alive(before)
    epoch = vn_ui_component_epochs["parent"]
    reset()
    assert vn_ui_component_epochs["parent"] == epoch
check_reset(lambda: vn_ui_reset_property("parent", "active"))
check_reset(lambda: vn_ui_reset("parent"))
vn_ui_component_observe()
saved = copy.deepcopy((vn_ui_component_epochs, vn_ui_component_observed, vn_ui_component_bind_task({}, "film")))
vn_ui_component_epochs, vn_ui_component_observed, task = copy.deepcopy(saved)
vn_ui_component_observe(after_load=True)
assert vn_bp_task_alive(task) and vn_ui_component_epochs == saved[0]
sources["group", "active"] = False
vn_ui_component_observe(after_load=True)
assert not vn_bp_task_alive(task) and not vn_ui_component_active("film")
sources["group", "active"] = True
vn_ui_component_observe()
assert not vn_bp_task_alive(task) and vn_bp_task_alive(vn_ui_component_bind_task({}, "film"))
`);
});

test('派生方案的真实父级、隐藏控制器和被替代的文字宿主按当前路由分别判定', () => {
  const project = hierarchy();
  project.ui.instances = [{ id: 'variation', name: '派生', components: [component('film', 'video', { objectId: 'elsewhere' })] }];
  project.ui.activeInstanceId = 'variation';
  project.ui.components.push(component('label', 'text'), component('original', 'text', { binding: 'title' }), component('logic', 'panel', {
    objectRoot: true, parentId: 'parent', visible: false, controller: { version: 1, routes: [{ kind: 'text', targetId: 'label', binding: 'title' }, { kind: 'action', targetId: 'button', action: 'quit' }] },
  }));
  exercise(projectUiControllersForPlayback(project), `
assert vn_ui_component_lineages["film"] == ["film", "elsewhere"]
assert vn_ui_component_lineages["picture"] == ["picture", "group", "parent"]
assert vn_ui_route_owner("button", "action") == "logic" and vn_ui_route_active("button", "action")
assert not vn_ui_component_visual("logic") and vn_ui_route_text("label") == "title" and vn_ui_route_text("original") is None
vn_ui_overrides["logic"] = {"active": False}
vn_ui_component_state_change("logic")
assert vn_ui_route_text("original") == "title" and vn_ui_route_text("label") is None and not vn_ui_route_active("button", "action")
assert "button" in cancels[-1] and "picture" not in cancels[-1]
vn_ui_overrides["logic"].clear()
vn_ui_component_state_change("logic")
assert vn_ui_route_text("label") == "title" and vn_ui_route_text("original") is None
vn_ui_overrides["parent"] = {"active": False}
assert vn_ui_component_active("film") and not vn_ui_component_active("picture")
`);
});
