import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { persistentUiFixture } from '../scripts/lib/persistent-ui-fixture';
import { behaviorScriptPins, compileBehaviorScript } from '../src/core/behavior-script';
import { createBlueprintGraph } from '../src/core/blueprint';
import { createProject, type BlueprintGraph, type Project } from '../src/core/model';
import { createComponentV2Runtime } from '../src/runtime/component-v2-runtime';
import { compileProject } from '../src/runtime/compiler';
import { createBehaviorScriptRuntime } from '../src/runtime/behavior-script-runtime';
import { createUiAnimationRuntime } from '../src/runtime/ui-animation-runtime';
import { createBlueprintStateRuntime } from '../src/runtime/blueprint-state-runtime';
import { blueprintTaskRuntime } from '../src/runtime/blueprint-task-runtime';
import { uiPageRuntime } from '../src/runtime/ui-page-runtime';
import { uiNativePageRuntime } from '../src/runtime/ui-native-page-runtime';
import { createUiPageInterfaceRuntime } from '../src/runtime/ui-page-interface-runtime';
import { createUiConfirmationRuntime } from '../src/runtime/ui-confirmation-runtime';
import { createUiPropertyControlRuntime } from '../src/runtime/ui-property-control-runtime';
import { createUiControlRuntime } from '../src/runtime/ui-control-runtime';
import { uiPropertyBatchRuntime } from '../src/runtime/ui-property-batch-runtime';
import { createUiRuntime } from '../src/runtime/ui-runtime';
import { createScreens } from '../src/runtime/screens';
import { systemPresenterScreens } from '../src/runtime/ui-system-presenter-runtime';
import { uiScriptBehaviorProblems } from '../src/core/ui-script-behaviors';
import { createGameRuntimeComponents } from '../src/runtime/game-runtime-components';
import { pythonLiteral } from '../src/runtime/literals';

const python = (source: string) => source.split('\nscreen ')[0].replace(/^default .+\n/gm, '').replace(/^init python:\n/gm, '').replace(/^    /gm, '');
const script = (id: string, source: string, version: 1 | 2 = 2): BlueprintGraph => ({ ...createBlueprintGraph('function', id), id, nodes: [], script: { version, language: 'vns-ts', source }, ...behaviorScriptPins(compileBehaviorScript(source, { version })) });

function fixture() {
  const project = createProject('组件运行时对照');
  const graph = script('counter', 'function entry(target: component, seconds: number, choice: string, color: string, items: list): void {}');
  graph.componentDefinition = {
    version: 2,
    fields: { target: { type: 'component', targetKind: 'text' }, seconds: { type: 'number', min: 0, max: 10, defaultValue: 5 }, choice: { type: 'enum', options: [{ value: 'a', label: '甲' }], defaultValue: 'a' }, color: { type: 'color', defaultValue: '#123456' }, items: { type: 'list', itemType: 'number', maxItems: 3, defaultValue: [] } },
    state: [{ id: 'remaining', name: '剩余', type: 'number', initial: 5 }],
    events: [{ id: 'start', event: 'show', scriptFunction: 'entry' }, { id: 'tick', event: 'timer', intervalSeconds: 1, scriptFunction: 'entry' }, { id: 'receive', event: 'message', message: 'done', scriptFunction: 'entry' }],
    messages: [{ name: 'done', payloadType: 'number' }],
    capabilities: { objects: [{ fieldId: 'target', access: 'read' }], emits: ['done'], receives: ['done'], functions: ['reader', 'writer'] },
  };
  project.blueprints = [graph, script('reader', 'function read(target: component): string { return getText(target); }', 1), script('writer', 'function write(target: component): void { setText(target, "changed"); }', 1)];
  project.ui.components = [];
  project.ui.customPages = [{ id: 'inventory', name: '组件页', modal: true, components: ['left', 'right', 'other'].map(id => ({ id, kind: 'text', page: 'custom', text: id, x: .1, y: .1, width: .2, height: .1, ...(id === 'left' ? { scriptBehaviors: [{ id: 'counter_mount', graphId: graph.id, definition: true, version: 2, event: 'show', inputs: { target: { source: 'self' } } }] } : {}) })) }];
  return { project, graph };
}

function runPython(project: Project, body: string, animation = false) {
  const input = `
from types import SimpleNamespace
import copy
class Action: pass
class DictEquality: pass
class NoRollback: pass
clock = [0.0]
context = SimpleNamespace()
notifications = []
renpy = SimpleNamespace(store=SimpleNamespace(), game=SimpleNamespace(context=lambda: context, contexts=[context], after_rollback=False), display=SimpleNamespace(core=SimpleNamespace(get_time=lambda: clock[0])), retain_after_load=lambda: None, restart_interaction=lambda: None, save_persistent=lambda: None, log=notifications.append, roll_forward_info=lambda: None)
persistent = SimpleNamespace()
config = SimpleNamespace(after_load_callbacks=[], interact_callbacks=[], always_shown_screens=[], all_character_callbacks=[])
vn_component_instances, vn_component_messages, vn_component_message_serial = {}, [], 0
vn_component_timer_queue, vn_component_message_delivery, vn_component_message_budget = [], None, 0
vn_component_dialogue_checkpoint = None
vn_bp_task, vn_bp_async_tasks = None, {}
vn_ui_defaults = {identity: dict(text=identity, numberValue=1, opacity=1.0) for identity in ("left", "right", "other")}
vn_ui_component_pages = {identity: "inventory" for identity in vn_ui_defaults}
vn_ui_overrides, vn_ui_animations, vn_ui_parameter_readers, vn_ui_property_controls = {}, {}, {}, {}
vn_parameter_info = {}
activity = {identity: True for identity in vn_ui_defaults}
def vn_ui_interface_key(task): return ("page", task["page"], task["pageToken"])
def vn_bp_task_alive(task): return task is None or task.get("pageToken") == 1 and (not task.get("componentLease") or vn_component_lease_alive(task["componentLease"]))
def vn_bp_task_create(page): return dict(page=page, pageToken=1)
def vn_ui_component_bind_task(task, *args): return dict(task)
def vn_ui_component_active(identity): return activity.get(identity, True)
def vn_ui_lifecycle_require_operation(*args): pass
def vn_ui_get(identity, property): return vn_ui_overrides.get(identity, {}).get(property, vn_ui_defaults[identity].get(property))
def vn_ui_property_control(identity, property): return vn_ui_property_controls.get(identity, {}).get(property)
def vn_ui_set_many(identity, rows): vn_ui_overrides[identity] = dict(vn_ui_overrides.get(identity, {}), **{property: value for property, value, mode in rows})
def vn_parameter_get(identity): return getattr(persistent if vn_parameter_info[identity]["persistent"] else renpy.store, "vn_var_" + identity)
def vn_parameter_commit_values(values): pass
def vn_parameter_flush_animations():
    if getattr(vn_parameter_commit_values, "pending", set()):
        renpy.save_persistent()
        vn_parameter_commit_values.pending = set()
def vn_ui_property_changes_applied(*args): pass
${python(createBehaviorScriptRuntime(project))}
${python(createComponentV2Runtime(project))}
${animation ? python(createUiAnimationRuntime(project)) : ''}
vn_component_presented = lambda task: True
task = dict(page="inventory", pageToken=1)
record = vn_component_mount(task, "left", "counter_mount", "counter")
vn_bp_task = dict(task, componentInstance=("left", "counter_mount"), componentGraph="counter", componentInputs={"target": "left"}, componentLease=vn_component_lease(record))
${body}
`;
  const executable = process.env.VNS_TEST_PYTHON ?? (process.platform === 'win32' ? path.resolve('resources/runtime/lib/py3-windows-x86_64/python.exe') : 'python3');
  const result = spawnSync(executable, ['-I', '-B', '-'], { input, encoding: 'utf8', windowsHide: true, timeout: 15000 });
  assert.ifError(result.error);
  const failedLine = [...result.stderr.matchAll(/File "<stdin>", line (\d+)/g)].at(-1)?.[1];
  const location = failedLine ? input.split('\n').slice(Math.max(0, Number(failedLine) - 4), Number(failedLine) + 2).join('\n') : '';
  assert.equal(result.status, 0, (result.stderr || result.stdout) + '\n' + location);
}

function lifecycleFixture() {
  const { project, graph } = fixture();
  if (graph.componentDefinition?.version !== 2) throw new Error('测试需要第二版组件');
  graph.componentDefinition.events = [...(graph.componentDefinition.events ?? []), { id: 'cleanup', event: 'hide', scriptFunction: 'entry' }];
  project.ui.customPages[0].opening = { presentation: 'overlay', wait: true, input: 'block' };
  project.ui.pageInterfaces = { inventory: { version: 1, inputs: [], outputs: [{ id: 'total', name: '合计', direction: 'output', dataType: 'number', required: false, defaultValue: -1 }, { id: 'confirmed', name: '是否确认', direction: 'output', dataType: 'boolean', required: false, defaultValue: false }] } };
  return project;
}

function dialogueFixture() {
  const project = lifecycleFixture();
  const graph = script('counter', 'function show(target: component, shown: string, hidden: string, seconds: number, count: number): void { setVariable("shown", getVariableNumber("shown") + 1); setState("remaining", seconds); setText(target, String(seconds)); }\nfunction hide(target: component): void { setVariable("hidden", getVariableNumber("hidden") + 1); setText(target, "closed"); }\nfunction tick(target: component, seconds: number, count: number): void { const remaining = max(0, seconds - count); setState("remaining", remaining); setText(target, String(remaining)); }');
  graph.componentDefinition = {
    version: 2,
    fields: { target: { type: 'component', targetKind: 'text' }, shown: { type: 'variable', variableType: 'number', access: 'readWrite' }, hidden: { type: 'variable', variableType: 'number', access: 'readWrite' }, seconds: { type: 'number', defaultValue: 4 }, count: { type: 'number', defaultValue: 0 } },
    state: [{ id: 'remaining', name: '剩余', type: 'number', initial: 0 }, { id: 'poses', name: '变换', type: 'list', itemType: 'uiTransform', initial: [{ x: .2 }] }],
    events: [{ id: 'start', event: 'show', scriptFunction: 'show' }, { id: 'cleanup', event: 'hide', scriptFunction: 'hide' }, { id: 'tick', event: 'timer', intervalSeconds: 1, scriptFunction: 'tick' }],
    capabilities: { objects: [{ fieldId: 'target', access: 'write' }], variables: [{ fieldId: 'shown', access: 'readWrite' }, { fieldId: 'hidden', access: 'readWrite' }] },
  };
  graph.exposedInputs = graph.exposedInputs.map(pin => pin.id === 'count' ? { ...pin, required: false } : pin);
  project.blueprints = [graph];
  project.variables.push(...['show_count', 'hide_count'].map(id => ({ id, name: id, type: 'number' as const, initial: 0, persistent: false })));
  for (const component of project.ui.customPages[0].components.filter(component => component.id !== 'other')) {
    component.scriptBehaviors = [{ id: component.id + '_mount', graphId: graph.id, definition: true, version: 2, event: 'show', inputs: { target: { source: 'self' }, shown: { source: 'variable', variableId: 'show_count', access: 'readWrite' }, hidden: { source: 'variable', variableId: 'hide_count', access: 'readWrite' }, seconds: { source: 'constant', value: component.id === 'left' ? 4 : 7 }, count: { source: 'count' } } }];
    assert.deepEqual(uiScriptBehaviorProblems(project, component), []);
  }
  return project;
}

function dialogueRuntime(project: Project) {
  return `
script_execute = vn_component_script_execute
${propertyRuntime(project)}
${pageRuntime(project)}
vn_component_script_execute = script_execute
vn_script_bindings["ui:say"] = vn_script_bindings.pop("inventory")
vn_script_instance_graphs = {("ui:say", host, mount): graph for (page, host, mount), graph in vn_script_instance_graphs.items()}
vn_ui_interfaces["ui:say"] = vn_ui_interfaces["inventory"]
vn_ui_lifecycle_handlers = {"ui:say": {}}
vn_ui_component_pages = {"left": "ui:say", "right": "ui:say", "other": "inventory"}
vn_ui_native_page_screens = {"ui:say": ["say"]}
vn_ui_native_page_components = {"ui:say": ["left", "right"]}
vn_custom_pages = {}
vn_bp_task = None
vn_current_node, vn_current_line = "chapter", "first"
for identity in ("show_count", "hide_count"):
    vn_parameter_info[identity] = dict(type="number", persistent=False)
    setattr(renpy.store, "vn_var_" + identity, 0)
def open_dialogue():
    screens["say"] = SimpleNamespace(screen_name=("say",), layer="screens", scope={}, modal=False)
    vn_ui_native_page_shown("ui:say", [])
    return vn_ui_native_page_scope("ui:say")
def dialogue_values():
    return [record["state"]["remaining"] for record in vn_component_instances.values() if record["task"]["page"] == "ui:say"]
def dialogue_keys():
    return [key for key, record in vn_component_instances.items() if record["task"]["page"] == "ui:say"]
def finish_dialogue(session):
    vn_ui_native_page_removed("ui:say", session)
    screens.clear()
    vn_component_dialogue_event("interact_done", last_segment=True, exception=False)
`;
}

function pageRuntime(project: Project) {
  return `
class ShowMenu(Action):
    def __init__(self, screen=None, *args, **kwargs):
        self.screen, self.args, self.kwargs, self.transition = screen, args, kwargs, None
    def __call__(self): return self.screen
def Return(): return "returned"
def Jump(label): return label
screens, released, closed, hidden, rejected = {}, [], [], [], []
context.info = context
context.scene_lists = SimpleNamespace(get_displayable_by_name=lambda layer, names: screens.get(names[0]))
renpy.context = lambda: context
renpy.get_screen = lambda name, layer=None, tag_only=False: screens.get(name[0] if isinstance(name, tuple) else name)
renpy.current_screen = lambda: next(iter(screens.values()), None)
renpy.display.screen = SimpleNamespace(current_screen=renpy.current_screen)
renpy.run = lambda action: action() if callable(action) else action
renpy.end_interaction = lambda value: None
renpy.hide_screen = lambda name, layer=None: screens.pop(name, None)
renpy.notify = notifications.append
config.layers = ["master", "screens"]
store = renpy.store
vn_ui_interface_records, vn_ui_interface_recovery = {}, {}
vn_ui_lifecycle_context, vn_ui_native_open_request = None, None
vn_ui_lifecycle_failures, vn_ui_last_page_completion = [], {}
vn_ui_page_sessions, vn_ui_page_results, vn_ui_page_completions, vn_ui_open_pages = {}, {}, {}, {}
vn_ui_page_order, vn_ui_page_serial = [], 0
vn_ui_native_page_sessions, vn_ui_native_page_screens = {}, {}
vn_ui_native_page_components = {"inventory": ["left", "right", "other"]}
vn_bp_page_menus = {"inventory": "inventory_menu"}
vn_ui_native_page_close_result, vn_ui_native_page_serial = None, 0
vn_ui_component_epochs, vn_ui_component_observed = {}, {}
vn_minigames, vn_minigame_context, vn_minigame_finished, vn_flow_active_step = {}, {}, None, None
vn_custom_pages = {"inventory": {"componentIds": ["left", "right", "other"]}}
vn_ui_confirmation_default = "ui:messageBox"
vn_ui_confirmation_current = lambda page=None: None
vn_ui_component_task_alive = lambda owner: True
vn_audio_source_prune = lambda: None
vn_ui_cancel_pointer = lambda *args: None
vn_ui_control_reset_options = lambda *args: None
vn_ui_image_release = released.append
vn_ui_video_release = lambda *args: None
vn_ui_spine_release = lambda *args: None
vn_game_flow_source_page_closing = lambda *args: None
vn_game_flow_transition_page_held = lambda *args: False
vn_ui_state_records = {}
vn_input_screens = lambda: list(screens.values())
vn_bp_menu_active, main_menu = False, False
${python(blueprintTaskRuntime)}
${python(createBlueprintStateRuntime(project))}
${python(createUiPageInterfaceRuntime(project))}
${python(uiPageRuntime)}
${python(systemPresenterScreens(project).runtime)}
${python(uiNativePageRuntime)}
vn_bp_prune_task_resources = lambda: None
vn_component_instances, vn_bp_task = {}, None
def callback(graph_id, event_id=None, event_values=None, **values):
    if values.get("lifecycle_context", {}).get("phase") == "closed":
        snapshot = values["lifecycle_context"]["snapshot"]
        closed.append(dict(snapshot["outputs"]))
        assert snapshot["key"] not in vn_ui_interface_records
        return
    assert vn_bp_task_alive(vn_bp_task)
    assert vn_ui_interface_key(vn_bp_task) in vn_ui_interface_records
    assert vn_component_event_value("self") == "left"
    assert vn_component_event_value("source") == "left"
    hidden.append(vn_ui_interface_key(vn_bp_task))
    for operation in ("delay", "showUiPage", "startTask", "finishMinigame"):
        try: vn_ui_lifecycle_require_operation(operation)
        except Exception as error:
            assert "同步工作" in str(error), str(error)
            rejected.append(operation)
        else: raise AssertionError(operation)
    vn_ui_interface_set_output("inventory", "total", 9, "number")
    vn_component_send_message("done", 9)
vn_run_blueprint = callback
vn_component_script_execute = lambda graph_id, arguments, instance: callback(graph_id)
vn_ui_lifecycle_handlers["inventory"] = {"closed": [dict(graphId="closed", nodeId="closed")]}
def open_page(token=1, native=False, confirmation=False):
    global vn_bp_task, task, record
    if native:
        name = "confirm" if confirmation else "inventory_menu"
        screen = SimpleNamespace(tag=name, screen_name=(name,), layer="screens", modal=True, scope={"_vn_native_page_tokens": {"inventory": token}})
        if confirmation: screen.scope["_vn_confirmation_page"] = "inventory"
        screens[name] = screen
        session = dict(page="inventory", token=token, owner=context, screen=(name,), layer="screens", didShow=True, confirmation=confirmation)
        vn_ui_native_page_sessions[token] = session
        if not confirmation:
            vn_custom_pages.pop("inventory", None)
            vn_ui_native_page_screens["inventory"] = [name]
            vn_system_host_roles[name] = "inventory"
            vn_system_page_targets["inventory"] = "inventory"
        task = dict(page="inventory", pageToken=token, native=session, minigame=None)
    else:
        vn_ui_page_sessions["inventory"] = dict(token=token)
        vn_ui_open_pages["inventory"] = "waiting"
        vn_ui_page_order[:] = ["inventory"]
        task = dict(page="inventory", pageToken=token, minigame=None)
    vn_bp_task = task
    page_record = vn_ui_interface_prepare("inventory", {"message": "继续？"} if confirmation else {}, task=task, confirmation=confirmation)
    vn_ui_interface_store(page_record["key"], dict(page_record, created=True, createdDone=True))
    record = vn_component_mount(task, "left", "counter_mount", "counter")
    return page_record
`;
}

function propertyRuntime(project: Project) {
  return `
${python(createUiControlRuntime(project, {}))}
${python(createUiPropertyControlRuntime(project))}
${python(uiPropertyBatchRuntime)}
vn_ui_property_info = {"text": dict(name="文字", type="string", writable=True), "opacity": dict(name="不透明度", type="number", writable=True, min=0, max=1), "stringValue": dict(name="文本值", type="string", writable=True)}
vn_ui_allowed_properties = {identity: tuple(vn_ui_property_info) for identity in vn_ui_defaults}
vn_ui_controller_page_inputs, vn_ui_layout_fields = {}, ()
vn_ui_spine_validate_change = lambda *args: None
vn_ui_property_batch_effects = lambda *args: {}
vn_parameter_validate_values = lambda values: None
vn_ui_property_changes_applied = lambda *args: None
vn_preference_equal = lambda left, right: type(left) is type(right) and left == right
vn_ui_open_pages = {"inventory": "waiting"}
vn_ui_property_control_runtime_get = vn_ui_get
def vn_ui_get(identity, property):
    control = vn_ui_property_control(identity, property)
    return vn_ui_property_control_read(identity, property, control) if control else vn_ui_property_control_runtime_get(identity, property)
def vn_parameter_commit_values(values, animation=False):
    for identity, value in values.items():
        setattr(persistent if vn_parameter_info[identity]["persistent"] else renpy.store, "vn_var_" + identity, value)
vn_parameter_set = lambda identity, value, notify=True: vn_parameter_commit_values({identity: value})
`;
}

test('native component input validation enforces all field metadata before selecting the event function', () => {
  runPython(fixture().project, `
binding = dict(graphId="counter", host="left", inputs=dict(target=dict(source="self"), seconds=dict(source="message")))
empty = dict(name="empty", payload=None, sender=None)
assert "message" not in vn_component_message_payload(empty)
assert "value" not in vn_component_message_payload(empty)
assert vn_component_arguments(binding, vn_component_message_payload(empty), task)["seconds"] == 5
assert vn_component_arguments(binding, dict(message=7), task)["seconds"] == 7
for field, candidate in (("seconds", 11), ("seconds", -1), ("choice", "b"), ("color", "red"), ("items", [1, "two"]), ("items", [1, 2, 3, 4])):
    changed = dict(binding, inputs=dict(binding["inputs"], **{field: dict(source="constant", value=candidate)}))
    try: vn_component_arguments(changed, {}, task)
    except Exception as error: assert "组件字段" in str(error), str(error)
    else: raise AssertionError(field)
assert vn_component_instances[record["key"]]["state"]["remaining"] == 5
`);
});

test('component event payload construction supports the RenPy RevertableDict self signature', () => {
  runPython(fixture().project, `
import builtins
from types import FunctionType
class RevertableDict(builtins.dict):
    def __init__(self, *args, **kwargs):
        builtins.dict.__init__(self, *args, **kwargs)
runtime = globals().copy()
runtime["dict"] = RevertableDict
captured = []
def capture(*args, **kwargs):
    current = runtime["vn_bp_task"]
    assert vn_bp_task_alive(current)
    captured.append(current)
    return "event-result"
runtime["vn_component_script_execute"] = capture
runtime["vn_run_blueprint"] = capture
dispatch = FunctionType(vn_component_dispatch_binding.__code__, runtime, argdefs=vn_component_dispatch_binding.__defaults__)
previous_task = runtime["vn_bp_task"]
for script_path in (True, False):
    runtime["vn_script_programs"] = {"counter": {}} if script_path else {}
    for event, payload in (("show", None), ("timer", {"count": 2, "elapsed": 2.5, "self": "stale", "source": "stale"}), ("message", {"value": 7, "message": 7}), ("hide", {"previous": "old"})):
        before = copy.deepcopy(payload)
        binding = builtins.dict(host="left", id="counter_mount", graphId="counter", event=event, eventId=event, inputs={"target": {"source": "self"}})
        if event == "message": binding["message"] = "done"
        if event == "timer": binding["source"] = "right"
        assert dispatch(task, binding, payload) == "event-result"
        expected = builtins.dict(payload or {})
        expected["self"], expected["source"] = "left", "right" if event == "timer" else "left"
        assert captured[-1]["componentEvent"] == expected
        assert captured[-1]["componentInputs"]["target"] == "left"
        assert payload == before and runtime["vn_bp_task"] is previous_task
assert len(captured) == 8
`);
});

test('legacy script calls inside a second-version component retain original object read and write capabilities', () => {
  runPython(fixture().project, `
assert vn_component_guard_function("reader") == "reader"
assert vn_script_execute("reader", dict(target="left")) == "left"
for graph_id, target in (("reader", "other"), ("writer", "left"), ("writer", "other")):
    try: vn_script_execute(graph_id, dict(target=target))
    except Exception as error: assert "能力" in str(error), str(error)
    else: raise AssertionError((graph_id, target))
assert vn_ui_overrides == {}
vn_component_definitions["counter"]["capabilities"]["objects"][0]["access"] = "write"
vn_script_execute("writer", dict(target="left"))
assert vn_ui_get("left", "text") == "changed"
vn_component_set_active(record["key"], False)
try: vn_component_guard_object("other", "write")
except Exception as error: assert "实例" in str(error), str(error)
else: raise AssertionError("stale capability escaped")
`);
});

test('native animation playback and stop validate every declared target before applying any track', () => {
  const { project } = fixture();
  project.ui.animations = [{ id: 'mixed', name: '混合目标', pageId: 'inventory', duration: 1, tracks: ['left', 'other'].map(componentId => ({ id: 'track_' + componentId, componentId, property: 'opacity', keys: [{ id: 'key_' + componentId, time: 1, value: 0, easing: 'linear' }] })) }];
  runPython(project, `
vn_component_definitions["counter"]["capabilities"]["objects"][0]["access"] = "write"
vn_ui_animations[("other", "opacity")] = dict(clip="mixed", target=0.0)
saved = copy.deepcopy(vn_ui_animations)
for invoke in (lambda: vn_ui_play_animation("mixed"), lambda: vn_ui_stop_playback("mixed", True)):
    try: invoke()
    except Exception as error: assert "能力" in str(error), str(error)
    else: raise AssertionError("undeclared track accepted")
    assert vn_ui_animations == saved and vn_ui_overrides == {}
`, true);
});

test('native timer clock merges delayed ticks, allows independent callbacks and reanchors restored state', () => {
  runPython(fixture().project, `
bindings = [dict(version=2, host=identity, id="counter_mount", graphId="counter", event="timer", eventId="tick") for identity in ("left", "right")]
vn_script_bindings = {"inventory": {"timer:": bindings}}
vn_component_mount(task, "right", "counter_mount", "counter")
delivered, nested = [], [False]
def dispatch(owner, binding, payload):
    delivered.append((binding["host"], payload["count"], payload["elapsed"]))
    if binding["host"] == "left" and not nested[0]:
        nested[0] = True
        clock[0] += 2.5
        vn_component_poll()
vn_component_dispatch_binding = dispatch
vn_component_poll()
clock[0] = 1.0
vn_component_poll()
assert [row[0] for row in delivered] == ["left", "right"], delivered
assert delivered[1][1:] == (3, 3.5), delivered
assert vn_component_instances[record["key"]]["timers"]["tick"]["count"] == 3
clock[0] = 4.0
vn_component_poll()
assert delivered[-2:] == [("left", 4, 4.0), ("right", 4, 4.0)], delivered
saved = copy.deepcopy(vn_component_instances)
clock[0] = 6.0
vn_component_poll()
vn_component_instances = copy.deepcopy(saved)
vn_component_after_load()
clock[0] = 1000.0
vn_component_poll()
assert vn_component_instances[record["key"]]["timers"]["tick"]["elapsed"] == 4.0
activity["left"] = False
clock[0] += 10
vn_component_poll()
assert vn_component_instances[record["key"]]["timers"]["tick"]["elapsed"] == 4.0
activity["left"] = True
vn_component_poll()
clock[0] += 1
vn_component_poll()
assert ("left", 5, 5.0) in delivered
restored = copy.deepcopy(saved)
restored[record["key"]]["timers"]["tick"]["running"] = True
vn_component_instances = restored
vn_component_poll.samples = {}
vn_component_poll()
assert not vn_component_instances[record["key"]]["timers"]["tick"]["running"]
`);
});

test('native component and page subscribers retain deterministic FIFO cursor across reentrant polls and restore', () => {
  runPython(fixture().project, `
vn_script_bindings = {"inventory": {"message:": [dict(version=2, host="left", id="counter_mount", graphId="counter", event="message", eventId="receive", message="done")]}}
vn_component_page_messages = [dict(graph="page_graph", entry="receive", page="inventory", message="done")]
delivered, saved = [], []
def dispatch(owner, binding, payload):
    delivered.append(("component", payload["value"]))
    if payload["value"] == 1:
        saved.append(copy.deepcopy(vn_component_message_delivery))
        vn_component_poll()
def run(graph, **values):
    delivered.append(("page", values["event_values"]["receive"]["value"]))
    assert "component_inputs" not in values
    assert vn_ui_interface_key(values["page_task"]) == vn_ui_interface_key(task)
vn_component_dispatch_binding, vn_run_blueprint = dispatch, run
vn_component_commit_messages(vn_component_prepare_messages(task, [dict(name="done", value=1), dict(name="done", value=2)]))
vn_component_poll()
assert delivered == [("component", 1), ("page", 1), ("component", 2), ("page", 2)], delivered
vn_component_message_delivery = saved[0]
vn_component_after_load()
delivered.clear()
vn_component_poll()
assert delivered == [("page", 1)], delivered
assert vn_component_message_delivery is None and vn_component_message_budget == 0
`);
});

test('native messages complete each timer chain first, with one 256-message budget for the whole batch', () => {
  runPython(fixture().project, `
timers = [dict(version=2, host=identity, id="counter_mount", graphId="counter", event="timer", eventId="tick") for identity in ("left", "right", "other")]
vn_script_bindings = {"inventory": {"timer:": timers}}
for identity in ("right", "other"): vn_component_mount(task, identity, "counter_mount", "counter")
vn_component_page_messages = [dict(graph="page_listener", entry="receive", page="inventory", message=name) for name in ("ping", "pong")]
events, burst = [], [0]
def enqueue(name, count): vn_component_commit_messages(vn_component_prepare_messages(task, [dict(name=name)] * count))
def timer(owner, binding, payload):
    identity = binding["host"]
    events.append(identity)
    if burst[0] and identity != "other": enqueue("bounded", burst[0])
    elif identity == "left": enqueue("ping", 1)
def receive(graph, **values):
    message = values["event_values"]["receive"]["messageName"]
    assert vn_ui_interface_key(values["page_task"]) == vn_ui_interface_key(task)
    events.append(message)
    if message == "ping": enqueue("pong", 1)
vn_component_dispatch_binding, vn_run_blueprint = timer, receive
vn_component_poll()
clock[0] = 1.0
vn_component_poll()
assert events == ["left", "ping", "pong", "right", "other"], events
for count in (128, 129, 128):
    burst[0], events = count, []
    clock[0] += 1
    try: vn_component_poll()
    except Exception as error:
        assert count == 129 and "超过 256" in str(error), str(error)
    else: assert count == 128
    assert events == (["left", "right"] if count == 129 else ["left", "right", "other"]), events
    assert not vn_component_timer_queue and not vn_component_messages and vn_component_message_budget == 0
    assert all(not record["timers"]["tick"]["running"] for record in vn_component_instances.values())
`);
});

test('通用页面清理保留常驻接口和组件实例，返回标题恢复状态并在真正退出时关闭', () => {
  const { project, page, interaction, inactive } = persistentUiFixture();
  const generated = createGameRuntimeComponents(project);
  const start = generated.indexOf('    vn_game_ui_page = ');
  assert.ok(start >= 0);
  runPython(project, `${pageRuntime(project)}
vn_game_host_visual_roots = {}
vn_game_host_running = True
vn_game_ui_started = False
renpy.session = {}
${python(generated.slice(start))}
events = []
def handle_component(graph, arguments, instance):
    events.append((instance, vn_bp_task["componentEventId"]))
vn_component_script_execute = handle_component
vn_ui_component_active = lambda identity: identity != ${pythonLiteral(inactive.id)}
vn_game_ui_start()
key = ("page", ${pythonLiteral(page.id)}, 0)
instance = (${pythonLiteral(interaction.id)}, "counter_mount")
mount_key = key + instance
assert vn_game_ui_key == key and events == [(instance, "start")], events
assert vn_game_ui_alive(vn_game_ui_task()) and not vn_game_ui_alive(dict(page="ordinary_overlay", pageToken=0))
assert not vn_game_ui_alive(dict(vn_game_ui_task(), native={"token": 0}))
record = vn_ui_interface_records[key]
mounted = vn_component_instances[mount_key]
vn_ui_overrides[instance[0]] = {"visible": False}
vn_component_put(mount_key, dict(mounted, state=dict(mounted["state"], clicks=4)))
vn_ui_interface_prepare("ordinary_overlay", task=dict(page="ordinary_overlay", pageToken=1))
for stage in ("before_main_menu", "start", "story_jump"):
    vn_ui_clear_pages()
    assert vn_ui_interface_records == {key: record}, (stage, vn_ui_interface_records)
    assert vn_component_instances[mount_key]["state"]["clicks"] == 4 and events == [(instance, "start")], (stage, events)
    assert vn_ui_overrides[instance[0]] == {"visible": False}
vn_game_ui_restarting()
vn_game_ui_started, vn_ui_interface_records, vn_component_instances, vn_ui_overrides = False, {}, {}, {}
vn_game_ui_resume()
vn_game_ui_start()
vn_ui_clear_pages()
assert vn_ui_interface_records[key] is record and vn_component_instances[mount_key]["state"]["clicks"] == 4
assert vn_ui_overrides[instance[0]] == {"visible": False} and events == [(instance, "start")]
vn_game_ui_quit()
vn_game_ui_quit()
assert not vn_game_ui_started and not vn_ui_interface_records and not vn_component_instances
assert events == [(instance, "start"), (instance, "hide")], events
`);
});

test('page-message tasks identify their real host even when native and overlay tokens have the same number', () => {
  const project = lifecycleFixture();
  runPython(project, `${pageRuntime(project)}
lower = open_page(1)
upper = open_page(1, native=True, confirmation=True)
vn_ui_confirmation_current = lambda page=None: upper["task"]["native"]
assert vn_ui_interface_key(vn_bp_task_create("inventory")) == upper["key"]
def message_graph(graph_id, **values):
    global vn_bp_task
    previous = vn_bp_task
    try:
        owner = values["page_task"]
        vn_bp_task = vn_bp_page_event_task("inventory", dict(owner, componentInstance=("left", "counter_mount"), componentGraph="counter"))
        assert vn_bp_task is not None and "componentInstance" not in vn_bp_task and "componentGraph" not in vn_bp_task
        vn_ui_interface_set_output("inventory", "total", values["event_values"]["receive"]["value"], "number")
    finally: vn_bp_task = previous
vn_run_blueprint = message_graph
for record, value in ((upper, 29), (lower, 13)):
    message = vn_component_prepare_messages(record["task"], [dict(name="done", value=value)])[0]
    vn_component_dispatch_page_message(message, dict(graph="page_graph", entry="receive", page="inventory"), vn_component_message_payload(message))
assert vn_ui_interface_records[lower["key"]]["outputs"]["total"] == 13
assert vn_ui_interface_records[upper["key"]]["outputs"]["total"] == 29
assert vn_bp_page_event_task("another", lower["task"]) is None
vn_ui_page_sessions["inventory"]["token"] = 2
assert vn_bp_page_event_task("inventory", lower["task"]) is None
assert vn_ui_interface_key(vn_bp_page_event_task("inventory", upper["task"])) == upper["key"]
`);
});

test('a waiting component callback blocks only its own host, including previously saved guard keys', () => {
  const story = compileProject(createProject('同编号等待回调')).files['game/story.rpy'];
  const callback = story.match(/^    def vn_run_blueprint\([^\n]+\):\n(?:^        [^\n]*\n)+/m)?.[0];
  assert.ok(callback?.includes('return vn_ui_native_dispatch_navigation()'));
  const project = lifecycleFixture();
  runPython(project, `${pageRuntime(project)}
${python(callback!)}
lower, upper = open_page(7), open_page(7, native=True, confirmation=True)
context.music = {}
vn_bp_live_frames, vn_running_blueprint_events = {}, {}
vn_ui_component_event_task = lambda task, *args: task
vn_ui_focus_snapshot = vn_ui_native_dispatch_navigation = lambda: None
vn_ui_restore_focus = vn_bp_close_label_frames_since = lambda value: None
vn_ui_blueprint_audio_restore = lambda *args: None
def enter(record):
    global vn_bp_task
    previous = vn_bp_task
    vn_bp_task = record["task"]
    try: vn_run_blueprint("counter", event_id="tick", page_id="inventory", component_instance=("left", "counter_mount"))
    finally: vn_bp_task = previous
observed = []
def dispatch(*args, **values):
    observed.append(vn_ui_interface_key(values["vn_bp_task"]))
    if len(observed) == 1:
        enter(lower)
        enter(upper)
    elif len(observed) == 2: enter(upper)
renpy.call_in_new_context = dispatch
enter(lower)
assert observed == [lower["key"], upper["key"]] and not vn_running_blueprint_events, observed
legacy_key = ("counter__tick", "inventory", 7, None, None, None, None, None, ("left", "counter_mount"))
vn_running_blueprint_events[legacy_key] = dict(lower["task"], componentGraph="counter", componentInstance=("left", "counter_mount"))
observed.clear()
renpy.call_in_new_context = lambda *args, **values: observed.append(vn_ui_interface_key(values["vn_bp_task"]))
enter(lower)
enter(upper)
assert observed == [upper["key"]] and set(vn_running_blueprint_events) == {legacy_key}, observed
`);
});

test('automatic overlay completion preserves a confirmation with the same template and exact numeric token', () => {
  const project = lifecycleFixture();
  runPython(project, `${pageRuntime(project)}
lower, upper = open_page(7), open_page(7, native=True, confirmation=True)
vn_ui_confirmation_current = lambda page=None: upper["task"]["native"]
vn_component_script_execute = lambda *args: None
vn_ui_lifecycle_handlers = {}
vn_ui_interface_store(lower["key"], dict(lower, outputs=dict(total=13)))
vn_ui_interface_store(upper["key"], dict(upper, outputs=dict(total=29)))
vn_ui_page_sessions["inventory"].update(didShow=True, auto=.5)
vn_ui_pages_auto_tick()
clock[0] = 1
vn_ui_pages_auto_tick()
assert ("page", "inventory", 7) not in vn_ui_interface_records and "inventory" not in vn_ui_open_pages
assert vn_ui_page_completions[7]["reason"] == "completed" and vn_ui_page_completions[7]["outputs"]["total"] == 13
assert vn_ui_interface_records[upper["key"]]["outputs"]["total"] == 29 and vn_bp_task_alive(upper["task"])
assert set(vn_component_instances) == {upper["key"] + ("left", "counter_mount")}
next_page = open_page(8)
vn_ui_close_page("inventory", "过期回调", page_task=lower["task"])
assert vn_ui_page_token("inventory") == 8 and next_page["key"] in vn_ui_interface_records and upper["key"] in vn_ui_interface_records
`);
});

test('restored waiting timer and message callbacks keep their saved ownership until the original call finishes', () => {
  runPython(fixture().project, `
lease = vn_component_lease(record)
timer_owner = dict(vn_bp_task, componentEventId="tick")
vn_running_blueprint_events = {("counter__tick",): timer_owner}
vn_component_advance_timers(record["key"], 1.0)
vn_component_after_load()
assert vn_component_instances[record["key"]]["timers"]["tick"]["running"]
seen = []
def dispatch(owner, binding, payload): seen.append(payload)
vn_component_dispatch_binding = dispatch
vn_component_poll()
clock[0] = 3.0
vn_component_poll()
assert not seen
assert vn_component_instances[record["key"]]["timers"]["tick"]["count"] == 4
vn_running_blueprint_events.clear()
vn_component_finish_timer(lease, "tick")
vn_component_poll()
clock[0] = 4.0
vn_component_poll()
assert seen[-1]["count"] == 5
vn_component_messages = []
vn_component_timer_queue = []
vn_component_instances = {}
message = vn_component_prepare_messages(task, [dict(name="done", value=7)])[0]
first = dict(kind="page", binding=dict(graph="page_first", entry="receive", page="inventory", message="done"))
second = dict(kind="page", binding=dict(graph="page_second", entry="receive", page="inventory", message="done"))
vn_component_message_delivery = dict(message=message, recipients=[first, second], cursor=1, active=first)
vn_running_blueprint_events = {("page_first__receive",): task}
def run(graph, **arguments): seen.append(graph)
vn_run_blueprint = run
seen.clear()
vn_component_after_load()
vn_component_poll()
assert not seen and vn_component_message_delivery["cursor"] == 1
vn_running_blueprint_events.clear()
vn_component_poll()
assert seen == ["page_second"] and vn_component_message_delivery is None
`);
});

test('native component transaction rolls back memory failures and keeps complete commits on notification failure', () => {
  runPython(fixture().project, `
class RejectOnce:
    armed = False
    def __setattr__(self, name, value):
        if name == "vn_var_second" and value == 20 and self.armed:
            object.__setattr__(self, "armed", False)
            raise RuntimeError("injected memory failure")
        object.__setattr__(self, name, value)
renpy.store = RejectOnce()
renpy.store.vn_var_first, renpy.store.vn_var_second = 1, 2
persistent.vn_var_kept = 3
vn_parameter_info = {"first": dict(persistent=False), "second": dict(persistent=False), "kept": dict(persistent=True)}
vn_ui_overrides = {"left": dict(text="before")}
vn_ui_animations = {("left", "text"): dict(token=9)}
vn_parameter_commit_values.pending = set()
before_instances, before_messages, before_overrides, before_animations = vn_component_instances, vn_component_messages, vn_ui_overrides, vn_ui_animations
updated = vn_component_state_changes(vn_component_lease(record), dict(remaining=0))
messages = vn_component_prepare_messages(task, [dict(name="done", value=1)], vn_component_lease(record))
batch = ((dict(first=10, second=20, kept=30), {("left", "text"): "after"}, []), [], set(), {})
renpy.store.armed = True
try: vn_component_commit_batch(record, updated, messages, batch)
except RuntimeError as error: assert "injected" in str(error)
else: raise AssertionError("memory failure accepted")
assert vn_component_instances is before_instances and vn_component_messages is before_messages
assert vn_ui_overrides is before_overrides and vn_ui_animations is before_animations
assert (renpy.store.vn_var_first, renpy.store.vn_var_second, persistent.vn_var_kept) == (1, 2, 3)
assert vn_component_message_serial == 0
def fail(): raise RuntimeError("injected persistence failure")
renpy.save_persistent = fail
vn_component_commit_batch(record, updated, messages, batch)
assert vn_component_instances[record["key"]]["state"]["remaining"] == 0
assert vn_component_messages[0]["payload"] == 1 and vn_component_message_serial == 1
assert vn_ui_overrides["left"]["text"] == "after" and vn_ui_animations == {}
assert (renpy.store.vn_var_first, renpy.store.vn_var_second, persistent.vn_var_kept) == (10, 20, 30)
assert "kept" in vn_parameter_commit_values.pending
assert "injected persistence failure" in vn_component_commit_batch.effect_failures[0]
assert before_instances[record["key"]]["state"]["remaining"] == 5 and before_overrides["left"]["text"] == "before"
`);
});

test('component definitions reject ordinary calls and cannot borrow another mount private state', () => {
  runPython(fixture().project, `
vn_component_require_entry("counter")
assert vn_component_guard_function("reader") == "reader"
vn_component_definitions["counter"]["capabilities"]["functions"].append("native_function")
try: vn_component_guard_function("native_function")
except Exception as error: assert "高级原生" in str(error)
else: raise AssertionError("native capability accepted")
try: vn_component_guard_function("counter")
except Exception as error: assert "挂载" in str(error)
else: raise AssertionError("component definition exposed as function")
vn_bp_task = task
try: vn_component_require_entry("counter")
except Exception as error: assert "挂载" in str(error)
else: raise AssertionError("unmounted component accepted")
assert vn_component_instances[record["key"]]["state"]["remaining"] == 5
`);
});

test('runtime references validate asset kinds, page ownership, root kind and declared variable types', () => {
  runPython(fixture().project, `
vn_component_assets = {"portrait": "image", "voice": "audio"}
vn_component_variables = {"score": dict(type="number", readonly=False), "engine": dict(type="number", readonly=True)}
vn_component_objects["root"] = dict(kind="panel", root=True, stageDisplay=False)
vn_ui_component_pages["root"] = "inventory"
vn_component_objects["foreign"] = dict(kind="text", root=False, stageDisplay=False)
vn_ui_component_pages["foreign"] = "another_page"
for field, candidate, expected in (
    (dict(type="asset", assetKind="image"), "portrait", True),
    (dict(type="asset", assetKind="image"), "voice", False),
    (dict(type="asset"), "missing", False),
    (dict(type="component", targetKind="text"), "left", True),
    (dict(type="component", targetKind="image"), "left", False),
    (dict(type="component"), "foreign", False),
    (dict(type="object"), "root", True),
    (dict(type="component"), "root", False),
    (dict(type="variable", variableType="number", access="readWrite"), "score", True),
    (dict(type="variable", variableType="number", access="readWrite"), "engine", False),
    (dict(type="list", itemType="component", targetKind="text"), ["left", "foreign"], False),
):
    vn_component_input_fields["probe"] = [dict(id="target", name="目标", required=True, field=field)]
    try: vn_component_inputs_require("probe", dict(target=candidate), task)
    except Exception as error:
        assert not expected, (field, candidate, str(error))
        assert "资源引用" in str(error)
    else: assert expected, (field, candidate)
`);
});

test('optional event values use defaults only for incompatible payload types', () => {
  runPython(fixture().project, `
fields = vn_component_input_fields["counter"]
next(field for field in fields if field["id"] == "seconds")["required"] = False
binding = dict(graphId="counter", host="left", event="textCommitted", inputs=dict(target=dict(source="self"), seconds=dict(source="value")))
assert vn_component_arguments(binding, dict(value="文字提交"), task)["seconds"] == 5
assert vn_component_arguments(binding, dict(value=7), task)["seconds"] == 7
try: vn_component_arguments(binding, dict(value=11), task)
except Exception as error: assert "组件字段" in str(error)
else: raise AssertionError("range overflow hidden by default")
next(field for field in fields if field["id"] == "seconds")["required"] = True
try: vn_component_arguments(binding, dict(value="文字提交"), task)
except Exception as error: assert "组件字段" in str(error)
else: raise AssertionError("required incompatible payload accepted")
`);
});

test('page close runs remaining synchronous handlers after failure, returns updated outputs and clears leases', () => {
  runPython(fixture().project, `
vn_script_bindings = {"inventory": {"hide:": [dict(version=2, host="left", id="counter_mount", graphId="counter", event="hide", eventId=identity) for identity in ("failed", "success")]}}
page_key = vn_ui_interface_key(task)
page_record = dict(task=task, key=page_key, page="inventory", outputs=dict(total=1))
vn_ui_interface_records = {page_key: page_record}
def completion(page, result, reason, outputs, record): return dict(result=result, reason=reason, outputs=outputs)
vn_ui_interface_completion = completion
called = []
def dispatch(owner, binding):
    called.append(binding["eventId"])
    if binding["eventId"] == "failed": vn_component_require_operation("delay")
    vn_ui_interface_records[page_key] = dict(page_record, outputs=dict(total=9))
vn_component_dispatch_binding = dispatch
result = vn_component_end_page(page_record, dict(result="完成", reason="completed", outputs=dict(total=4)))
assert called == ["failed", "success"] and result["outputs"] == {"total": 9}
assert len(vn_component_end_page.failures) == 1
assert not vn_component_instances and not vn_component_messages and not vn_component_timer_queue
assert not vn_component_task_alive(vn_bp_task)
`);
});

test('stage mounts share state, timer, message ordering and preserve their stage context', () => {
  runPython(fixture().project, `
${python(blueprintTaskRuntime)}
stage_id = "stage:visual:item"
stage_task = dict(task, minigame=("inventory_game", "run", 1))
vn_minigame_context = dict(minigameId="inventory_game", runKey="run", token=1)
vn_minigame_finished, vn_ui_native_page_screens = None, {}
vn_ui_component_task_alive = lambda owner: not owner.get("componentInstance")
vn_component_instances = {}
mount = dict(id="stage_mount", graphId="counter", enabled=True, inputs=dict(target=dict(source="component", componentId="left")))
item = dict(id=stage_id, components=[mount])
vn_minigame_stage_object_mounts = {"inventory_game": [item]}
def vn_stage_object_context(owner): return ({}, "inventory_game", owner) if owner.get("minigame") == stage_task["minigame"] else None
def vn_stage_object_definition(identity, owner): return item if identity == stage_id and vn_stage_object_context(owner) else None
def vn_stage_object_present(item): return True
bindings = vn_component_stage_bindings(stage_task)
assert [binding["event"] for binding in bindings] == ["show", "timer", "message"]
seen = []
def execute(graph, inputs, instance): seen.append((graph, instance, dict(vn_bp_task)))
vn_component_script_execute = execute
vn_component_stage_event(stage_task, stage_id, "show")
owner = seen[0][2]
assert owner["stageObject"] == stage_id and owner["componentEvent"]["self"] == stage_id
assert owner["componentEvent"]["source"] == stage_id and vn_component_stage_instance_alive(owner)
assert vn_bp_task_alive(owner)
assert not vn_bp_task_alive(dict(owner, stageObject="stage:visual:other"))
assert not vn_bp_task_alive(dict(owner, minigame=("inventory_game", "run", 0)))
stage_record = vn_component_instances[vn_component_key(stage_task, stage_id, "stage_mount")]
assert stage_record["task"]["stageObject"] == stage_id
vn_component_instances = {stage_record["key"]: stage_record}
vn_component_poll()
clock[0] = 2.5
vn_component_poll()
assert seen[-1][2]["componentEvent"]["count"] == 2
vn_component_commit_messages(vn_component_prepare_messages(stage_task, [dict(name="done", value=7)]))
vn_component_poll()
assert seen[-1][2]["componentEvent"]["value"] == 7
assert seen[-1][2]["stageObject"] == stage_id
mount["enabled"] = False
vn_component_poll()
assert not vn_component_stage_instance_alive(owner) and not vn_component_task_alive(owner) and not vn_bp_task_alive(owner)
`);
});

test('component contexts cannot read shared page state even through an approved ordinary function', () => {
  const { project } = fixture();
  project.ui.pageVariables = { inventory: [{ id: 'shared', name: '共享', type: 'number', initial: 3 }] };
  runPython(project, `
vn_ui_lifecycle_context = None
vn_ui_state_records = {}
${python(createBlueprintStateRuntime(project))}
saved_task = vn_bp_task
for stale in (False, True):
    if stale: vn_component_set_active(record["key"], False)
    for invoke in (lambda: vn_ui_state_get("inventory", "shared"), lambda: vn_ui_state_set("inventory", "shared", 7)):
        try: invoke()
        except Exception as error: assert "共享页面变量" in str(error)
        else: raise AssertionError("page state capability bypass")
    assert vn_ui_state_records == {}
vn_bp_task = task
assert vn_ui_state_get("inventory", "shared") == 3
assert vn_ui_state_set("inventory", "shared", 7) == 7
assert vn_ui_state_get("inventory", "shared") == 7
`);
});

test('custom page close commits synchronous component outputs before releasing the real page lease', () => {
  const project = lifecycleFixture();
  runPython(project, `${pageRuntime(project)}
page_record = open_page()
lease = vn_component_lease(record)
vn_ui_overrides["left"] = dict(text="temporary")
vn_ui_close_page("inventory", "完成", outputs=dict(total=4))
completion = vn_ui_page_completion(1)
assert completion["outputs"]["total"] == 9 and completion["reason"] == "completed", completion
assert hidden == [page_record["key"]] and closed == [completion["outputs"]]
assert set(rejected) == {"delay", "showUiPage", "startTask", "finishMinigame"}
assert not vn_component_instances and not vn_component_messages and not vn_ui_interface_records
assert not vn_component_lease_alive(lease) and "left" not in vn_ui_overrides
vn_ui_close_page("inventory", "再次关闭")
vn_ui_page_cleanup("inventory", 1)
assert len(hidden) == 1 and len(closed) == 1
`);
});

test('interface teardown is reentrant and old waiting callers cannot close a reopened token', () => {
  const project = lifecycleFixture();
  runPython(project, `${pageRuntime(project)}
original_callback = callback
def reentrant(graph_id, event_id=None, event_values=None, **values):
    original_callback(graph_id, event_id, event_values, **values)
    if not values.get("lifecycle_context"):
        current = vn_ui_interface_records[vn_ui_interface_key(vn_bp_task)]
        vn_ui_interface_end(current, vn_ui_interface_completion("inventory", "", "navigated", record=current))
vn_component_script_execute = lambda graph_id, arguments, instance: reentrant(graph_id)
first = open_page()
vn_ui_close_page("inventory", "完成")
second = open_page(2)
vn_ui_page_cleanup("inventory", 1)
assert vn_ui_page_token("inventory") == 2 and second["key"] in vn_ui_interface_records
assert len(hidden) == 1 and len(closed) == 1
vn_ui_page_cleanup("inventory", 2)
assert len(hidden) == 2 and len(closed) == 2
assert closed[-1]["total"] == -1
assert not vn_ui_open_pages and not vn_component_instances
third = open_page(3)
vn_ui_interface_recovery[third["key"]] = dict(reason="unsupportedInterfaceVersion")
vn_ui_interface_end(third, vn_ui_interface_completion("inventory", "", "navigated", record=third))
assert len(hidden) == 2 and len(closed) == 2
assert not vn_component_instances
fourth = open_page(4)
vn_ui_page_sessions["inventory"]["depth"] = 2
vn_ui_pages_after_load()
assert len(hidden) == 2 and len(closed) == 2
assert not vn_component_instances and fourth["key"] not in vn_ui_interface_records
`);
});

test('native queued closes retain component leases until navigation dispatch and return final outputs', () => {
  const project = lifecycleFixture();
  runPython(project, `${pageRuntime(project)}
for token, direct in ((1, False), (2, True)):
    page_record = open_page(token, native=True)
    native = task["native"]
    renpy.context = lambda: object()
    vn_ui_close_native_page("inventory", "完成", "completed", dict(total=4))
    action = native["navigation"]
    vn_ui_native_pages_prune()
    vn_component_poll()
    assert record["key"] in vn_component_instances and not released
    assert not vn_bp_task_alive(task)
    renpy.context = lambda: context
    if direct: action.vn_perform()
    else: vn_ui_native_dispatch_navigation()
    assert native["closed"] and "navigation" not in native
    assert vn_ui_native_page_close_result["outputs"]["total"] == 9
    assert len(hidden) == token and len(closed) == token
    assert not vn_component_instances and not vn_ui_interface_records
vn_ui_native_pages_prune()
assert set(released) == {"left", "right", "other"}
`);
});

test('native parent teardown, context return and clear run hide while the native screen still exists', () => {
  const project = lifecycleFixture();
  runPython(project, `${pageRuntime(project)}
page_record = open_page(native=True)
task["native"]["parentTask"] = dict(page="missing", pageToken=1)
vn_ui_native_pages_prune()
assert task["native"].get("navigation") is not None and record["key"] in vn_component_instances
vn_ui_native_dispatch_navigation()
assert hidden == [page_record["key"]] and vn_ui_native_page_close_result["reason"] == "parentClosed"
assert vn_ui_native_page_close_result["outputs"]["total"] == -1
for token, operation in ((2, "navigate"), (3, "context"), (4, "clear")):
    page_record = open_page(token, native=True)
    screens["menu"] = screens["inventory_menu"]
    if operation == "navigate": vn_ui_native_navigation_exit()
    elif operation == "context":
        vn_ui_native_page_close_result = None
        completion = vn_ui_native_finish_context("inventory")
        assert completion["reason"] == "cancelled" and completion["outputs"]["total"] == -1
    else: vn_ui_native_pages_clear()
    assert len(hidden) == token and len(closed) == token
    assert not vn_component_instances
page_record = open_page(5, native=True)
screens.clear()
vn_ui_native_pages_prune()
assert len(hidden) == 4 and len(closed) == 5
assert not vn_ui_interface_records and not vn_component_instances
`);
});

test('native screens capture their exact removal session including a hidden dialogue layout', () => {
  const screens = createScreens(fixture().project);
  const removal = screens.slice(screens.indexOf('screen vn_native_page_removal('), screens.indexOf('screen say('));
  assert.match(removal, /_vn_native_page_session = vn_ui_native_page_event_session\(page_id\)/);
  for (const event of ['hide', 'replaced']) assert.ok(removal.includes(`on "${event}" action Function(vn_ui_native_page_removed, page_id, _vn_native_page_session, _update_screens=False)`));
  const say = screens.slice(screens.indexOf('screen say('), screens.indexOf('screen choice('));
  assert.ok(say.indexOf('use vn_native_page_removal("ui:say")') < say.indexOf('if vn_interface_visible'));
  assert.match(screens, /use vn_native_page_removal\("ui:save"\)/);
});

test('native screen removal runs synchronous hide once before invalidation and cannot resurrect during redraw', () => {
  const project = lifecycleFixture();
  runPython(project, `${pageRuntime(project)}
first = open_page(native=True)
old_task, old_record = task, record
native = task["native"]
screen = screens["inventory_menu"]
assert vn_ui_native_page_event_session("inventory") is native
original_callback = callback
observed = []
page_messages = []
vn_component_page_messages = [dict(page="inventory", message="done", graph="listener", entry="message")]
def routed(graph_id, *args, **kwargs):
    if graph_id == "listener": page_messages.append(graph_id)
    else: return original_callback(graph_id, *args, **kwargs)
vn_run_blueprint = routed
def removing(graph_id):
    original_callback(graph_id)
    observed.append(vn_component_state_get("remaining"))
    vn_component_state_set("remaining", 2)
    vn_ui_native_page_removed("inventory", native)
    vn_ui_lifecycle_tick()
    vn_component_poll()
    assert vn_bp_task_alive(old_task)
    assert old_record["key"] in vn_component_instances
    assert vn_ui_native_page_scope("inventory") is None
vn_component_script_execute = lambda graph_id, arguments, instance: removing(graph_id)
assert vn_ui_native_page_removed("inventory", native) is None
assert hidden == [first["key"]] and len(closed) == 1 and observed == [5] and not page_messages
assert native["closed"] and not vn_bp_task_alive(old_task)
assert not vn_component_instances and not vn_component_messages and not vn_ui_interface_records
assert not vn_ui_native_page_sessions and released == ["left", "right", "other"]
vn_ui_native_page_removed("inventory", native)
vn_ui_native_pages_prune()
vn_ui_lifecycle_tick()
assert len(hidden) == 1 and len(released) == 3
second = open_page(2, native=True)
vn_ui_overrides["left"] = dict(text="new instance")
vn_ui_native_page_removed("inventory", native)
assert vn_bp_task_alive(task) and record["state"]["remaining"] == 5
assert second["key"] in vn_ui_interface_records and vn_ui_get("left", "text") == "new instance"
assert not vn_bp_task_alive(old_task) and len(hidden) == 1 and len(released) == 3
`);
});

test('native cleanup polling first preserves pending parent navigation and never adopts a replacement instance', () => {
  const project = lifecycleFixture();
  runPython(project, `${pageRuntime(project)}
for token, operation in ((1, vn_component_poll), (2, vn_ui_lifecycle_tick)):
    page_record = open_page(token, native=True)
    native = task["native"]
    native["parentTask"] = dict(page="missing", pageToken=1)
    operation()
    assert native.get("navigation") is not None
    assert record["key"] in vn_component_instances and page_record["key"] in vn_ui_interface_records
    assert len(hidden) == token - 1
    vn_ui_native_dispatch_navigation()
    assert len(hidden) == token and len(closed) == token
    vn_ui_native_pages_prune()
old = open_page(3, native=True)
old_task, old_session = task, task["native"]
new = open_page(4, native=True)
vn_ui_overrides["left"] = dict(text="replacement")
release_count = len(released)
vn_component_poll()
vn_ui_lifecycle_tick()
assert old["key"] not in vn_ui_interface_records and new["key"] in vn_ui_interface_records
assert len(hidden) == 2 and len(closed) == 3 and not vn_bp_task_alive(old_task)
assert vn_ui_get("left", "text") == "replacement" and len(released) == release_count
assert record["key"] in vn_component_instances
vn_ui_native_page_removed("inventory", old_session)
assert len(hidden) == 2 and vn_bp_task_alive(task)
context.scene_lists = SimpleNamespace(get_displayable_by_name=lambda layer, names: None)
renpy.game.contexts = []
vn_ui_lifecycle_tick()
assert len(hidden) == 2 and len(closed) == 4 and not vn_component_instances
assert not vn_ui_interface_records and not vn_ui_native_page_sessions
`);
});

test('native removal rejects reconstructed or copied-context events and stale pre-load sessions', () => {
  const project = lifecycleFixture();
  runPython(project, `${pageRuntime(project)}
page_record = open_page(native=True)
native = task["native"]
renpy.game.after_rollback = True
vn_ui_native_page_removed("inventory", native)
assert not hidden and not native.get("closed")
renpy.game.after_rollback = False
renpy.context = lambda: object()
vn_ui_native_page_removed("inventory", native)
assert not hidden and record["key"] in vn_component_instances
renpy.context = lambda: context
restored = dict(native)
vn_ui_native_page_sessions[1] = restored
task["native"] = restored
vn_ui_interface_records[page_record["key"]]["task"]["native"] = restored
vn_component_instances[record["key"]]["task"]["native"] = restored
vn_ui_native_page_removed("inventory", native)
assert not hidden and not restored.get("closed")
vn_ui_native_page_removed("inventory", restored)
assert hidden == [page_record["key"]] and len(closed) == 1
assert restored["closed"] and not native.get("closed")
`);
});

test('native show and hide keep separate counters with real restricted transactions and rollback snapshots', () => {
  const project = lifecycleFixture();
  const graph = script('counter', 'function show(target: component, shown: string, hidden: string): void { setVariable("shown", getVariableNumber("shown") + 1); setState("remaining", 5); setText(target, "shown"); }\nfunction hide(target: component): void { setVariable("hidden", getVariableNumber("hidden") + 1); setState("remaining", 0); setText(target, getText(target) + " closed"); }');
  graph.componentDefinition = { version: 2, fields: { target: { type: 'component', targetKind: 'text' }, shown: { type: 'variable', variableType: 'number', access: 'readWrite' }, hidden: { type: 'variable', variableType: 'number', access: 'readWrite' } }, state: [{ id: 'remaining', name: '剩余', type: 'number', initial: 5 }], events: [{ id: 'start', event: 'show', scriptFunction: 'show' }, { id: 'cleanup', event: 'hide', scriptFunction: 'hide' }], capabilities: { objects: [{ fieldId: 'target', access: 'write' }], variables: [{ fieldId: 'shown', access: 'readWrite' }, { fieldId: 'hidden', access: 'readWrite' }] } };
  project.blueprints = [graph];
  project.variables.push(...['show_count', 'hide_count'].map(id => ({ id, name: id, type: 'number' as const, initial: 0, persistent: false })));
  Object.assign(project.ui.customPages[0].components[0].scriptBehaviors![0].inputs, {
    shown: { source: 'variable', variableId: 'show_count', access: 'readWrite' }, hidden: { source: 'variable', variableId: 'hide_count', access: 'readWrite' },
  });
  assert.deepEqual(uiScriptBehaviorProblems(project, project.ui.customPages[0].components[0]), []);
  runPython(project, `
script_execute = vn_component_script_execute
${propertyRuntime(project)}
${pageRuntime(project)}
vn_component_script_execute = script_execute
for identity in ("show_count", "hide_count"):
    vn_parameter_info[identity] = dict(type="number", persistent=False)
    setattr(renpy.store, "vn_var_" + identity, 0)
first = open_page(native=True)
task["native"]["didShow"] = False
vn_ui_native_page_shown("inventory", [])
assert renpy.store.vn_var_show_count == 1 and renpy.store.vn_var_hide_count == 0, (renpy.store.vn_var_show_count, renpy.store.vn_var_hide_count, vn_script_bindings, task, notifications)
assert vn_ui_get("left", "text") == "shown"
saved = copy.deepcopy((vn_ui_native_page_sessions, vn_ui_interface_records, vn_component_instances, screens["inventory_menu"].scope, vn_ui_overrides))
old_session = task["native"]
commits = []
original_effects = vn_ui_property_changes_applied
def effects(*args):
    commits.append((renpy.store.vn_var_hide_count, vn_ui_get("left", "text")))
    original_effects(*args)
vn_ui_property_changes_applied = effects
vn_ui_native_page_removed("inventory", old_session)
assert renpy.store.vn_var_show_count == 1 and renpy.store.vn_var_hide_count == 1
assert commits == [(1, "shown closed")] and not vn_component_instances
assert saved[0][1].get("closed") is None and saved[2][record["key"]]["state"]["remaining"] == 5
assert "_vn_native_page_ended" not in saved[3]
vn_ui_native_page_sessions, vn_ui_interface_records, vn_component_instances, restored_scope, vn_ui_overrides = saved
native = vn_ui_native_page_sessions[1]
native["owner"] = context
screen = SimpleNamespace(screen_name=("inventory_menu",), layer="screens", modal=True, scope=restored_scope)
screens["inventory_menu"] = screen
task = vn_ui_interface_records[first["key"]]["task"]
vn_bp_task = task
renpy.store.vn_var_show_count, renpy.store.vn_var_hide_count = 1, 0
renpy.game.after_rollback = True
vn_component_after_load()
vn_ui_native_page_removed("inventory", native)
vn_ui_native_page_shown("inventory", [])
assert renpy.store.vn_var_show_count == 1 and renpy.store.vn_var_hide_count == 0
renpy.game.after_rollback = False
vn_ui_native_page_removed("inventory", old_session)
assert renpy.store.vn_var_hide_count == 0
vn_ui_native_page_removed("inventory", native)
assert renpy.store.vn_var_show_count == 1 and renpy.store.vn_var_hide_count == 1
second = open_page(2, native=True)
task["native"]["didShow"] = False
vn_ui_native_page_shown("inventory", [])
assert renpy.store.vn_var_show_count == 2 and renpy.store.vn_var_hide_count == 1
vn_ui_native_page_removed("inventory", task["native"])
assert renpy.store.vn_var_show_count == 2 and renpy.store.vn_var_hide_count == 2
assert not vn_component_instances and not vn_ui_interface_records and not vn_component_messages
`);
});

test('retained dialogue redraw does not restart instances while the next real line initializes new ones', () => {
  const project = dialogueFixture();
  runPython(project, `${dialogueRuntime(project)}
vn_component_dialogue_prepare()
session = open_dialogue()
assert len(dialogue_keys()) == 2
finish_dialogue(session)
assert not dialogue_keys() and renpy.store.vn_var_hide_count == 2
vn_showing_retained = True
retained = open_dialogue()
assert retained["retained"] and not dialogue_keys()
assert renpy.store.vn_var_show_count == 2 and renpy.store.vn_var_hide_count == 2
vn_showing_retained = False
retained_task = vn_bp_task_create("ui:say")
vn_component_page_mount("ui:say", retained_task)
for binding in vn_component_page_bindings("ui:say"):
    vn_component_dispatch_binding(retained_task, binding)
assert not dialogue_keys() and renpy.store.vn_var_show_count == 2 and renpy.store.vn_var_hide_count == 2
finish_dialogue(retained)
vn_current_line = "second"
vn_component_dialogue_prepare()
next_session = open_dialogue()
assert not next_session["retained"] and next_session["token"] != retained["token"]
assert dialogue_values() == [4, 7]
assert renpy.store.vn_var_show_count == 4 and renpy.store.vn_var_hide_count == 2
`);
});

test('dialogue rollback restores the completed interaction with original keys, private containers, timers and owned continuations', () => {
  const project = dialogueFixture();
  runPython(project, `${dialogueRuntime(project)}
vn_component_dialogue_prepare()
checkpoint = vn_component_dialogue_checkpoint
session = open_dialogue()
assert dialogue_values() == [4, 7] and renpy.store.vn_var_show_count == 2
vn_component_poll()
clock[0] = 1.0
vn_component_poll()
assert dialogue_values() == [3, 6]
keys = dialogue_keys()
owner = vn_component_instances[keys[0]]["task"]
vn_bp_temporal_clock = dict(elapsed=20.0)
vn_bp_async_tasks = {"own": dict(task=owner, status="waiting", due=22.0, wait=dict(kind="time", until=23.0), stack=[dict(id=7, temporal={"cooldown": 24.0})], ownerFrame=None)}
vn_bp_live_frames = {"7": dict(kind="async", depth=1, until=24.0)}
vn_bp_frame_serial, vn_bp_async_serial = 7, 1
vn_ui_animations[("left", "opacity")] = dict(task=owner, elapsed=.25, duration=1.0, token=2)
vn_ui_state_records[("native", "ui:say", session["token"])] = dict(task=owner, page="ui:say", values=dict(saved=5), temporal={"cooldown": 25.0})
vn_component_commit_messages(vn_component_prepare_messages(owner, [dict(name="pending", value=[1, 2])]))
vn_ui_overrides["other"] = dict(text="unrelated before")
finish_dialogue(session)
assert checkpoint.snapshot is not None and checkpoint.pending is None
assert renpy.store.vn_var_hide_count == 2 and not vn_component_instances
vn_ui_native_page_sessions, vn_ui_interface_records, vn_component_instances, vn_ui_state_records = {}, {}, {}, {}
vn_ui_native_page_serial = 0
vn_ui_overrides = {"other": dict(text="unrelated restored"), "left": dict(text="stale"), "right": dict(text="stale")}
unrelated_task = dict(page=None, pageToken=None)
unrelated_async = dict(task=unrelated_task, status="waiting", wait=dict(kind="time", until=50.0), stack=[])
unrelated_animation = dict(task=unrelated_task, elapsed=.6)
vn_bp_async_tasks, vn_bp_live_frames = {"other": unrelated_async}, {"9": dict(kind="label", depth=1, until=0.0)}
vn_ui_animations = {("other", "opacity"): unrelated_animation}
vn_bp_temporal_clock = dict(elapsed=5.0)
vn_component_messages, vn_component_timer_queue = [], []
renpy.store.vn_var_show_count, renpy.store.vn_var_hide_count = 0, 0
renpy.game.after_rollback = True
renpy.roll_forward_info = lambda: True
vn_component_dialogue_event("begin")
assert dialogue_values() == [3, 6] and dialogue_keys() == keys
restored = vn_ui_native_page_sessions[session["token"]]
assert restored is not session and restored["owner"] is context and not restored.get("closed")
assert all(record["task"]["native"] is restored for record in vn_component_instances.values())
assert renpy.store.vn_var_show_count == 2 and renpy.store.vn_var_hide_count == 0
assert [vn_ui_get(identity, "text") for identity in ("left", "right")] == ["3", "6"]
assert vn_ui_get("other", "text") == "unrelated restored"
assert vn_bp_async_tasks["other"] is unrelated_async and vn_ui_animations[("other", "opacity")] is unrelated_animation
assert vn_bp_async_tasks["own"]["task"]["native"] is restored
assert vn_bp_async_tasks["own"]["wait"]["until"] == 8.0 and vn_bp_async_tasks["own"]["due"] == 7.0
assert vn_bp_live_frames["7"]["until"] == 9.0 and "9" in vn_bp_live_frames
assert vn_ui_state_records[("native", "ui:say", session["token"])]["temporal"]["cooldown"] == 10.0
assert vn_component_messages[0]["payload"] == [1, 2]
screens["say"] = SimpleNamespace(screen_name=("say",), layer="screens", scope={}, modal=False)
assert vn_ui_native_page_scope("ui:say") is restored
vn_ui_native_page_shown("ui:say", [])
assert renpy.store.vn_var_show_count == 2 and renpy.store.vn_var_hide_count == 0
vn_component_instances[keys[0]]["state"]["poses"][0]["x"] = .9
assert checkpoint.snapshot["tables"]["vn_component_instances"][keys[0]]["state"]["poses"] == [dict(x=.2)]
vn_ui_native_page_removed("ui:say", session)
assert not restored.get("closed")
renpy.game.after_rollback = False
clock[0] = 100.0
vn_component_poll()
assert dialogue_values() == [3, 6]
clock[0] = 101.0
vn_component_poll()
assert dialogue_values() == [2, 5]
assert [vn_ui_get(identity, "text") for identity in ("left", "right")] == ["2", "5"]
assert renpy.store.vn_var_show_count == 2 and renpy.store.vn_var_hide_count == 0
`);
});

test('dialogue checkpoint keeps distinct visits and never replaces a loaded live instance or another page', () => {
  const project = dialogueFixture();
  runPython(project, `${dialogueRuntime(project)}
vn_component_dialogue_prepare()
first_checkpoint = vn_component_dialogue_checkpoint
first = open_dialogue()
finish_dialogue(first)
first_snapshot = first_checkpoint.snapshot
vn_component_dialogue_prepare()
second_checkpoint = vn_component_dialogue_checkpoint
assert second_checkpoint is not first_checkpoint and second_checkpoint.snapshot is None
second = open_dialogue()
assert second["token"] != first["token"]
vn_component_dialogue_checkpoint = first_checkpoint
renpy.game.after_rollback = True
renpy.roll_forward_info = lambda: None
before = vn_component_instances
vn_component_dialogue_event("begin")
assert vn_component_instances is before and vn_ui_native_page_scope("ui:say") is second
renpy.roll_forward_info = lambda: True
vn_component_dialogue_event("begin")
assert vn_component_instances is before and first_checkpoint.snapshot is first_snapshot
vn_component_dialogue_checkpoint = second_checkpoint
renpy.game.after_rollback = False
finish_dialogue(second)
assert second_checkpoint.snapshot["key"] != first_snapshot["key"]
vn_component_dialogue_checkpoint = first_checkpoint
vn_ui_native_page_sessions, vn_ui_interface_records, vn_component_instances = {}, {}, {}
renpy.game.after_rollback = True
renpy.roll_forward_info = lambda: None
vn_component_dialogue_event("begin")
assert not vn_component_instances
renpy.roll_forward_info = lambda: True
vn_current_line = "another"
vn_component_dialogue_event("begin")
assert not vn_component_instances
vn_current_line = "first"
vn_component_dialogue_event("begin")
assert dialogue_keys() == list(first_snapshot["tables"]["vn_component_instances"])
assert renpy.store.vn_var_show_count == 2 and renpy.store.vn_var_hide_count == 0
renpy.game.after_rollback = False
vn_script_bindings.pop("ui:say")
vn_component_dialogue_prepare()
assert vn_component_dialogue_checkpoint is None
`);
});

test('dialogue rollback and exception unwinding neither captures a new checkpoint nor runs hide', () => {
  const project = dialogueFixture();
  runPython(project, `${dialogueRuntime(project)}
vn_component_dialogue_prepare()
checkpoint = vn_component_dialogue_checkpoint
session = open_dialogue()
vn_component_dialogue_capture(session)
vn_component_dialogue_event("interact_done", last_segment=False, exception=False)
assert checkpoint.pending is None and checkpoint.snapshot is None
class RollbackException(BaseException): pass
before = vn_component_instances
try:
    raise RollbackException()
except BaseException:
    vn_ui_native_page_removed("ui:say", session)
    vn_component_dialogue_capture(session)
    vn_component_dialogue_event("interact_done", last_segment=True, exception=False)
assert checkpoint.snapshot is None and checkpoint.pending is None
assert vn_component_instances is before and not session.get("closed")
assert renpy.store.vn_var_hide_count == 0
vn_component_dialogue_capture(session)
vn_component_dialogue_event("interact_done", last_segment=True, exception=True)
assert checkpoint.snapshot is None and checkpoint.pending is None
finish_dialogue(session)
assert checkpoint.snapshot is not None and renpy.store.vn_var_hide_count == 2
`);
});

test('dialogue rollback retains completed task results reachable from page values and task arguments only', () => {
  const project = dialogueFixture();
  const definition = project.blueprints[0].componentDefinition;
  if (definition?.version !== 2) throw new Error('测试需要第二版组件');
  definition.state = [...(definition.state ?? []), { id: 'result', name: '任务结果', type: 'string', initial: '' }];
  runPython(project, `${dialogueRuntime(project)}
vn_component_dialogue_prepare()
checkpoint = vn_component_dialogue_checkpoint
session = open_dialogue()
keys = dialogue_keys()
record = vn_component_instances[keys[0]]
vn_component_put(record["key"], dict(record, state=dict(record["state"], result="private")))
page_key = ("native", "ui:say", session["token"])
vn_ui_state_records[page_key] = dict(task=record["task"], page="ui:say", values={"result": ["page"]})
interface = vn_ui_interface_records[page_key]
vn_ui_interface_store(page_key, dict(interface, inputs=dict(result="input"), outputs=dict(result="output")))
vn_bp_async_tasks = {handle: dict(version=1, handle=handle, serial=index, graph="worker", status="completed", reason="", completedOrder=index, outputs=dict(value=index)) for index, handle in enumerate(("private", "page", "input", "output", "argument", "frame", "wait", "nested", "unreferenced"), 1)}
vn_bp_async_tasks["private"]["outputs"]["next"] = "nested"
vn_bp_async_tasks["nested"]["outputs"]["next"] = "private"
vn_bp_async_tasks["own"] = dict(task=record["task"], status="waiting", arguments=dict(result="argument"), wait=dict(kind="task", handle="wait"), stack=[dict(id=7, arguments=dict(result="frame"))])
vn_bp_live_frames = {"7": dict(kind="async", depth=1)}
finish_dialogue(session)
expected = {"private", "page", "input", "output", "argument", "frame", "wait", "nested", "own"}
assert set(checkpoint.snapshot["tables"]["vn_bp_async_tasks"]) == expected
assert "task" not in checkpoint.snapshot["tables"]["vn_bp_async_tasks"]["private"]
vn_ui_native_page_sessions, vn_ui_interface_records, vn_component_instances, vn_ui_state_records = {}, {}, {}, {}
vn_bp_async_tasks, vn_bp_live_frames = {}, {}
renpy.game.after_rollback = True
renpy.roll_forward_info = lambda: True
vn_component_dialogue_event("begin")
assert set(vn_bp_async_tasks) == expected
assert vn_component_instances[keys[0]]["state"]["result"] == "private"
assert vn_bp_async_tasks["private"]["status"] == "completed" and vn_bp_async_tasks["private"]["outputs"] == dict(value=1, next="nested")
assert vn_bp_async_tasks["nested"]["outputs"]["next"] == "private"
assert vn_ui_state_records[page_key]["values"] == dict(result=["page"])
assert vn_ui_interface_records[page_key]["inputs"] == dict(result="input")
assert vn_ui_interface_records[page_key]["outputs"] == dict(result="output")
assert vn_bp_async_tasks["own"]["arguments"] == dict(result="argument")
assert vn_bp_async_tasks["own"]["task"]["native"] is vn_ui_native_page_sessions[session["token"]]
`);
});

test('dialogue rollback accumulates resolved writable variable fields across event payload sources', () => {
  const project = dialogueFixture();
  const graph = script('counter', 'function show(target: component, chosen: string, reference: string): void {}\nfunction receive(): void { setVariable("chosen", getVariableNumber("chosen") + 1); }');
  graph.exposedInputs = graph.exposedInputs.map(pin => pin.id === 'chosen' ? { ...pin, required: false } : pin);
  graph.componentDefinition = {
    version: 2,
    fields: { target: { type: 'component', targetKind: 'text' }, chosen: { type: 'variable', variableType: 'number', access: 'readWrite' }, reference: { type: 'variable', variableType: 'number', access: 'read' } },
    events: [{ id: 'show', event: 'show', scriptFunction: 'show' }, { id: 'receive', event: 'message', message: 'select', scriptFunction: 'receive' }],
    messages: [{ name: 'select', payloadType: 'string' }],
    capabilities: { variables: [{ fieldId: 'chosen', access: 'readWrite' }, { fieldId: 'reference', access: 'read' }], receives: ['select'] },
  };
  project.blueprints = [graph];
  project.variables.push(...['dynamic_one', 'dynamic_two', 'dynamic_three', 'persistent_value', 'read_only', 'unrelated'].map(id => ({ id, name: id, type: 'number' as const, initial: 0, persistent: id === 'persistent_value' })));
  for (const component of project.ui.customPages[0].components.filter(component => component.id !== 'other')) {
    component.scriptBehaviors = [{ id: component.id + '_mount', graphId: graph.id, definition: true, version: 2, event: 'show', inputs: { target: { source: 'self' }, chosen: { source: 'message' }, reference: { source: 'variable', variableId: 'read_only', access: 'read' } } }];
    assert.deepEqual(uiScriptBehaviorProblems(project, component), []);
  }
  runPython(project, `${dialogueRuntime(project)}
for identity in ("dynamic_one", "dynamic_two", "dynamic_three", "persistent_value", "read_only", "unrelated"):
    vn_parameter_info[identity] = dict(type="number", persistent=identity == "persistent_value")
    setattr(persistent if identity == "persistent_value" else renpy.store, "vn_var_" + identity, 0)
vn_component_dialogue_prepare()
checkpoint = vn_component_dialogue_checkpoint
session = open_dialogue()
keys = dialogue_keys()
owner = vn_component_instances[keys[0]]["task"]
binding = next(binding for binding in vn_component_page_bindings("ui:say") if binding["host"] == "left" and binding["event"] == "message")
for source, identity in (("message", "dynamic_one"), ("value", "dynamic_two"), ("previous", "dynamic_three"), ("message", "persistent_value")):
    selected = dict(binding, inputs=dict(binding["inputs"], chosen=dict(source=source)))
    vn_component_dispatch_binding(owner, selected, {source: identity})
assert vn_component_instances[keys[0]]["writableVariables"] == ["dynamic_one", "dynamic_three", "dynamic_two"]
assert all(getattr(renpy.store, "vn_var_" + identity) == 1 for identity in ("dynamic_one", "dynamic_two", "dynamic_three"))
assert persistent.vn_var_persistent_value == 1
finish_dialogue(session)
assert checkpoint.snapshot["variables"] == dict(vn_var_dynamic_one=1, vn_var_dynamic_two=1, vn_var_dynamic_three=1)
vn_ui_native_page_sessions, vn_ui_interface_records, vn_component_instances = {}, {}, {}
renpy.store.vn_var_dynamic_one, renpy.store.vn_var_dynamic_two, renpy.store.vn_var_dynamic_three = 0, 0, 0
renpy.store.vn_var_read_only, renpy.store.vn_var_unrelated, persistent.vn_var_persistent_value = 7, 8, 9
renpy.game.after_rollback = True
renpy.roll_forward_info = lambda: True
vn_component_dialogue_event("begin")
assert all(getattr(renpy.store, "vn_var_" + identity) == 1 for identity in ("dynamic_one", "dynamic_two", "dynamic_three"))
assert renpy.store.vn_var_read_only == 7 and renpy.store.vn_var_unrelated == 8 and persistent.vn_var_persistent_value == 9
assert dialogue_keys() == keys
`);
});

test('confirmation exit defers component hide and preserves confirmed while returning extra outputs', () => {
  const project = lifecycleFixture();
  runPython(project, `${pageRuntime(project)}
renpy.Displayable = Action
FileLoad = type("FileLoad", (Action,), {})
layout = SimpleNamespace(yesno_screen=lambda *args, **kwargs: None)
${python(createUiConfirmationRuntime(project, project.ui.components).split('init 1 python:')[0])}
page_record = open_page(native=True, confirmation=True)
native = task["native"]
native.update(yes="accepted", no="cancelled")
vn_ui_interface_set_output("inventory", "confirmed", True, "boolean")
completion = vn_ui_interface_completion("inventory", "完成", "completed", dict(total=4, confirmed=True), vn_ui_interface_records[page_record["key"]])
completion["confirmed"] = True
native["confirmationPending"] = dict(completion=completion, deadline=1.0)
original_callback = callback
def confirm_callback(graph_id):
    original_callback(graph_id)
    vn_ui_interface_set_output("inventory", "confirmed", False, "boolean")
vn_component_script_execute = lambda graph_id, arguments, instance: confirm_callback(graph_id)
assert vn_ui_confirmation_finish(native) is None
assert not hidden and not native.get("closed") and vn_component_instances
clock[0] = 1.0
assert vn_ui_confirmation_finish(native) == "accepted"
assert native["closed"] and len(hidden) == 1 and len(closed) == 1
assert store.vn_ui_last_page_completion["confirmed"] is True
assert store.vn_ui_last_page_completion["outputs"] == dict(total=9, confirmed=True)
assert not vn_component_instances and not vn_ui_interface_records
vn_ui_confirmation_finish(native)
assert len(hidden) == 1
`);
});

test('minigame completion and interrupted teardown release components before the legacy run token expires', () => {
  const project = lifecycleFixture(), generated = createUiRuntime(project);
  const closeRuntime = generated.slice(generated.indexOf('    def vn_finish_minigame('), generated.indexOf('    def vn_ui_save_metadata('));
  assert.ok(closeRuntime.includes('    def vn_minigame_close():'));
  runPython(project, `${pageRuntime(project)}
${python(closeRuntime)}
vn_minigames["inventory_game"] = dict(uiPageId="inventory")
def open_game(token):
    global vn_minigame_context, vn_bp_task, task, record
    vn_minigame_context = dict(minigameId="inventory_game", runKey="run", token=token)
    task = dict(page="inventory", pageToken=None, minigame=("inventory_game", "run", token))
    vn_bp_task = task
    page_record = vn_ui_interface_prepare("inventory", task=task)
    record = vn_component_mount(task, "left", "counter_mount", "counter")
    return page_record
page_record = open_game(1)
assert vn_finish_minigame("success") == "success"
assert hidden == [page_record["key"]] and closed[0]["total"] == 9
assert vn_minigame_finished == "success" and not vn_component_instances
assert vn_finish_minigame("cancel") == "success" and len(hidden) == 1
vn_minigame_close()
page_record = open_game(2)
vn_minigame_close()
assert hidden[-1] == page_record["key"] and len(hidden) == 2
assert closed[-1]["total"] == -1 and not vn_ui_interface_records and not vn_component_instances
`);
});

test('single and grouped property writers reject undeclared objects and synchronized variables atomically', () => {
  const { project } = fixture();
  runPython(project, `${propertyRuntime(project)}
vn_component_definitions["counter"]["capabilities"]["objects"][0]["access"] = "write"
vn_ui_overrides["left"] = dict(text="kept")
before = copy.deepcopy(vn_ui_overrides)
for invoke in (
    lambda: vn_ui_property_apply([("left", "text", "changed"), ("other", "text", "forbidden")]),
    lambda: vn_ui_property_groups_prepare([("left", [("text", "changed", "override")]), ("other", [("text", "forbidden", "override")])]),
):
    try: invoke()
    except Exception as error: assert "能力" in str(error), str(error)
    else: raise AssertionError("undeclared property target accepted")
    assert vn_ui_overrides == before
vn_parameter_info["caption"] = dict(type="string", persistent=False)
vn_component_variables["caption"] = dict(type="string", readonly=False)
renpy.store.vn_var_caption = "original"
vn_ui_property_controls["left"] = {"text": dict(property="text", mode="sync", parameterId="caption")}
vn_ui_parameter_readers["caption"] = [("left", "text")]
for invoke in (
    lambda: vn_ui_property_apply([("left", "text", "changed")]),
    lambda: vn_ui_property_groups_prepare([("left", [("text", "changed", "override")])]),
):
    try: invoke()
    except Exception as error: assert "变量" in str(error) and "能力" in str(error), str(error)
    else: raise AssertionError("undeclared synchronized variable accepted")
    assert renpy.store.vn_var_caption == "original" and vn_ui_overrides == before
vn_component_definitions["counter"]["capabilities"]["variables"] = [dict(fieldId="caption", access="readWrite")]
vn_bp_task["componentInputs"]["caption"] = "caption"
vn_ui_property_apply([("left", "text", "permitted")])
assert renpy.store.vn_var_caption == "permitted" and "text" not in vn_ui_overrides["left"]
`);
});

test('animation sampling uses its saved owner and never inherits another component callback capability', () => {
  const { project } = fixture();
  runPython(project, `${propertyRuntime(project)}
vn_ui_active = lambda identity: True
vn_ui_animations[("other", "opacity")] = dict(token=1, task=task, elapsed=0.0, duration=1.0, easing="linear", target=0.0, **{"from": 1.0})
vn_ui_animation_tick()
clock[0] = 1.0
vn_ui_animation_tick()
assert vn_ui_get("other", "opacity") == 0.0 and not vn_ui_animations
try: vn_ui_property_apply([("other", "opacity", 1.0)])
except Exception as error: assert "能力" in str(error), str(error)
else: raise AssertionError("sampling exemption leaked to explicit property write")
vn_ui_animations[("left", "opacity")] = dict(token=2, task=vn_bp_task, elapsed=0.0, duration=1.0, easing="linear", target=0.0, **{"from": 1.0})
vn_component_set_active(record["key"], False)
clock[0] = 2.0
vn_ui_animation_tick()
assert vn_ui_get("left", "opacity") == 1.0 and not vn_ui_animations
`, true);
});

test('control source writes enforce variable capabilities while real player input gets its own page context', () => {
  const { project } = fixture();
  runPython(project, `${propertyRuntime(project)}
vn_component_definitions["counter"]["capabilities"]["objects"][0]["access"] = "write"
vn_parameter_info["caption"] = dict(type="string", persistent=False)
renpy.store.vn_var_caption = "original"
vn_ui_controls["left"] = dict(primary="stringValue", type="string", parameterId="caption", textInput=False, pageId="inventory", handlers=[("events", "changed")])
vn_ui_overrides["left"] = dict(stringValue="kept")
before = copy.deepcopy(vn_ui_overrides)
try: vn_ui_control_assign("left", "stringValue", "forbidden", "source")
except Exception as error: assert "变量" in str(error) and "能力" in str(error), str(error)
else: raise AssertionError("undeclared input source accepted")
assert renpy.store.vn_var_caption == "original" and vn_ui_overrides == before
owner = vn_bp_task
events, handlers = [], []
vn_ui_focus_snapshot = lambda: None
def vn_script_emit(identity, event, payload, page, page_task=None):
    events.append((identity, event, payload, page, page_task, vn_bp_task))
def vn_run_blueprint(graph, node, values, page_id=None, page_task=None):
    handlers.append((graph, node, values, page_id, page_task))
_vn_ui_control_set_checked("left", "player")
assert renpy.store.vn_var_caption == "player" and "stringValue" not in vn_ui_overrides["left"]
assert vn_bp_task is owner
payload = dict(previous="kept", value="player")
player_task = dict(page="inventory", pageToken=1)
assert events == [("left", "valueChanged", payload, "inventory", player_task, player_task)]
assert handlers == [("events", "changed", {"changed": payload}, "inventory", player_task)]
vn_component_set_active(record["key"], False)
try: vn_ui_control_assign("left", "stringValue", "stale", "override")
except Exception as error: assert "实例" in str(error), str(error)
else: raise AssertionError("stale component wrote control")
assert renpy.store.vn_var_caption == "player"
`);
});
