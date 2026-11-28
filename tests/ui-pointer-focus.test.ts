import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { createProject } from '../src/core/model';
import { createUiRuntime } from '../src/runtime/ui-runtime';
import { uiPointerFocusEarly } from '../src/runtime/ui-pointer-focus-runtime';

test('pointer focus is reconciled before confirmation without replacing keyboard selection or a held gesture', () => {
  const source = `
from types import SimpleNamespace
import textwrap

class IgnoreEvent(Exception):
    pass

class VnSkinButton:
    def __init__(self):
        self.vn_component_id = "button"
        self.vn_held = False
        self.vn_pointer_state = {"pointer": True, "inside": True}
        self.vn_pointer_inside = True
        self.vn_inside = True
        self.events = []
        self.on_leave = None
        self.vn_events = {"unhover": self.leave}
    @property
    def vn_pointer_inside(self):
        return self.vn_pointer_state["pointer"]
    @vn_pointer_inside.setter
    def vn_pointer_inside(self, value):
        self.vn_pointer_state["pointer"] = value
    @property
    def vn_inside(self):
        return self.vn_pointer_state["inside"]
    @vn_inside.setter
    def vn_inside(self, value):
        self.vn_pointer_state["inside"] = value
    def leave(self):
        return self.vn_emit("unhover")
    def vn_emit(self, trigger):
        self.events.append(trigger)
        if self.on_leave:
            return self.on_leave()

state = SimpleNamespace(page=1, focused=None, target=None, grab=None, calls=0, input_value=None, active_input=True, available=True)
focus = SimpleNamespace(pending_focus_type="mouse")
focus.get_focused = lambda: state.focused
focus.get_grab = lambda: state.grab
def handle(event, horizontal, vertical, default=False):
    state.calls += 1
    if state.focused is not state.target and isinstance(state.focused, VnSkinButton):
        vn_ui_pointer_unfocus(state.focused)
    state.focused = state.target
focus.mouse_handler = handle
interface = SimpleNamespace(mouse_focused=True, ignore_touch=False, text_editing=None)
behavior = SimpleNamespace(map_event=lambda event, key: key in event.keys, run=lambda action: action())
renpy = SimpleNamespace(Displayable=object, Render=lambda width, height: (width, height), IgnoreEvent=IgnoreEvent,
    get_editable_input_value=lambda: (state.input_value, state.active_input),
    game=SimpleNamespace(after_rollback=False),
    display=SimpleNamespace(focus=focus, interface=interface, behavior=behavior, core=SimpleNamespace(TIMEEVENT=5),
        render=SimpleNamespace(focus_at_point=lambda horizontal, vertical: SimpleNamespace(widget=state.target)),
        layout=SimpleNamespace(IgnoreLayers=IgnoreEvent)))
vn_ui_pygame = SimpleNamespace(MOUSEBUTTONDOWN=1, MOUSEBUTTONUP=2, MOUSEMOTION=3)
vn_input_page_state = lambda: state.page
vn_ui_component_pages = {"button": "ui:say"}
vn_bp_task_create = lambda page, create_native=False: {"page": page, "token": state.page}
vn_bp_task_alive = lambda task: task["token"] == state.page
vn_ui_component_available = lambda component: state.available
exec(textwrap.dedent(${JSON.stringify(uiPointerFocusEarly)}))
monitor = VnPointerFocusMonitor()
confirm = SimpleNamespace(type=4, keys=["button_select", "dismiss"])
timer = SimpleNamespace(type=5, keys=[])

def reset():
    button = VnSkinButton()
    state.page, state.focused, state.target, state.grab, state.calls, state.input_value, state.active_input, state.available = 1, button, object(), None, 0, None, True, True
    interface.mouse_focused, interface.ignore_touch, interface.text_editing = True, False, None
    focus.pending_focus_type = "mouse"
    VnPointerFocusMonitor.pending = []
    return button

button = reset()
assert monitor.event(confirm, 640, 400, 0) is None
assert state.focused is state.target and state.calls == 1
assert button.events == ["unhover"] and not button.vn_pointer_inside and not button.vn_inside
assert monitor.event(confirm, 640, 400, 0) is None and button.events == ["unhover"]

button = reset()
monitor.event(timer, 640, 400, 0)
assert state.focused is state.target and button.events == ["unhover"]

for keys in (["K_SPACE"], ["dismiss"], ["button_select"]):
    button = reset()
    monitor.event(SimpleNamespace(type=4, keys=keys), 640, 400, 0)
    assert state.focused is state.target and button.events == ["unhover"]

button = reset()
state.target = button
monitor.event(confirm, 640, 400, 0)
assert state.focused is button and button.vn_pointer_inside and not button.events

for reason in ("keyboard", "grab", "held", "input", "ime", "unfocused", "touch"):
    button = reset()
    if reason == "keyboard": focus.pending_focus_type = "keyboard"
    if reason == "grab": state.grab = button
    if reason == "held": button.vn_held = True
    if reason == "input": state.input_value = object()
    if reason == "ime": interface.text_editing = object()
    if reason == "unfocused": interface.mouse_focused = False
    if reason == "touch": interface.ignore_touch = True
    monitor.event(confirm, 640, 400, 0)
    monitor.event(timer, 640, 400, 0)
    assert state.focused is button and state.calls == 0 and not button.events, reason

for event_type in (1, 2, 3):
    button = reset()
    monitor.event(SimpleNamespace(type=event_type, keys=["button_select"]), 640, 400, 0)
    assert state.calls == 0 and state.focused is button

button = reset()
monitor.event(SimpleNamespace(type=4, keys=["focus_right"]), 640, 400, 0)
assert state.calls == 0 and state.focused is button

def navigate():
    state.page = 2
for event in (confirm, timer):
    button = reset()
    button.on_leave = navigate
    try:
        monitor.event(event, 640, 400, 0)
        raise AssertionError("input or automatic advance leaked into a page opened by pointer exit")
    except IgnoreEvent:
        pass
    assert state.page == 2 and button.events == ["unhover"]

button = reset()
vn_ui_pointer_unfocus(button)
state.focused = state.target
assert button.vn_pointer_inside and button.vn_inside and button.events == []
monitor.event(timer, 640, 400, 0)
assert button.events == ["unhover"] and not button.vn_pointer_inside and not button.vn_inside
state.focused = button
if not button.vn_pointer_inside:
    button.vn_pointer_inside = True
    button.vn_emit("hover")
assert button.events == ["unhover", "hover"]

button = reset()
state.target = button
vn_ui_pointer_unfocus(button)
state.focused = None
state.focused = button
monitor.event(timer, 640, 400, 0)
assert button.vn_pointer_inside and button.vn_inside and button.events == []

button = reset()
replacement = VnSkinButton()
replacement.vn_pointer_state = button.vn_pointer_state
vn_ui_pointer_unfocus(button)
vn_ui_pointer_unfocus(replacement)
assert len(VnPointerFocusMonitor.pending) == 1
state.focused = state.target
monitor.event(timer, 640, 400, 0)
assert not replacement.vn_pointer_inside and button.events == ["unhover"] and not replacement.events

button = reset()
button.vn_events = {}
vn_ui_pointer_unfocus(button)
state.focused = state.target
monitor.event(timer, 640, 400, 0)
assert not button.vn_pointer_inside and not button.vn_inside and not button.events

button = reset()
button.on_leave = lambda: setattr(state, "focused", None)
vn_ui_pointer_unfocus(button)
state.focused = state.target
monitor.event(timer, 640, 400, 0)
assert state.focused is state.target and button.events == ["unhover"]

for event in (timer, SimpleNamespace(type=3, keys=[])):
    button = reset()
    button.on_leave = navigate
    vn_ui_pointer_unfocus(button)
    state.focused = state.target
    try:
        monitor.event(event, 640, 400, 0)
        raise AssertionError("a deferred pointer exit leaked its triggering event into the new page")
    except IgnoreEvent:
        pass
    assert state.page == 2 and button.events == ["unhover"] and not VnPointerFocusMonitor.pending

for reason in ("default", "held", "keyboard"):
    button = reset()
    if reason == "held": button.vn_held = True
    if reason == "keyboard": focus.pending_focus_type = "keyboard"
    vn_ui_pointer_unfocus(button, default=reason == "default")
    assert button.vn_pointer_inside and not VnPointerFocusMonitor.pending

for reason in ("closed", "disabled", "rollback"):
    button = reset()
    vn_ui_pointer_unfocus(button)
    state.focused = state.target
    if reason == "closed": state.page = 2
    if reason == "disabled": state.available = False
    if reason == "rollback":
        renpy.game.after_rollback = True
        monitor.per_interact()
        renpy.game.after_rollback = False
    monitor.event(timer, 640, 400, 0)
    assert not button.events and not VnPointerFocusMonitor.pending

button = reset()
button.on_leave = lambda: "returned"
assert monitor.event(timer, 640, 400, 0) == "returned"
print("pointer focus behavior passed")
`;
  const python = process.env.VNS_TEST_PYTHON ?? (process.platform === 'win32' ? path.resolve('resources/runtime/lib/py3-windows-x86_64/python.exe') : 'python3');
  const result = spawnSync(python, ['-I', '-B', '-'], { input: source, encoding: 'utf8', windowsHide: true, timeout: 15_000 });
  assert.equal(result.status, 0, result.stderr || String(result.error));
  assert.match(result.stdout, /pointer focus behavior passed/);
});

test('generated UI keeps the pointer monitor above buttons without making it modal', () => {
  const source = createUiRuntime(createProject());
  assert.ok(source.includes(uiPointerFocusEarly));
  assert.match(source, /def unfocus\(self, default=False\):\n            vn_ui_pointer_unfocus\(self, default\)/);
  assert.match(source, /config\.always_shown_screens\.append\("vn_pointer_focus_events"\)/);
  assert.match(source, /screen vn_pointer_focus_events\(\):\n    zorder 11001\n    default monitor = VnPointerFocusMonitor\(\)\n    add monitor/);
});

test('native button focus reconstruction preserves held skins and inherited child state', () => {
  const runtime = createUiRuntime(createProject());
  const styleSource = runtime.match(/    def vn_ui_skin_style\(displayable, prefix\):[\s\S]*?(?=\n    class VnSkinButton)/);
  const buttonSource = runtime.match(/    class VnSkinButton\(renpy\.display\.behavior\.Button\):[\s\S]*?(?=\n    renpy\.register_sl_displayable\("vn_skin_button")/);
  assert.ok(styleSource);
  assert.ok(buttonSource);
  const source = `
from types import SimpleNamespace
import textwrap

state = SimpleNamespace(grab=None)
class Style:
    prefix = "idle_"
    parent = None
    properties = []
    def copy(self):
        return Style()
    def add_properties(self, values):
        pass
    def set_prefix(self, prefix):
        self.prefix = prefix
class Button:
    def __init__(self, **properties):
        self.action = properties.get("action")
        self.role = properties.get("role", "")
        self.sensitive = properties.get("sensitive", True)
        self.locked = False
        self.style = Style()
        self.child = SimpleNamespace(prefix="idle_")
        self.focus_calls = []
    def is_sensitive(self):
        return self.sensitive
    def set_style_prefix(self, prefix, root):
        self.style.prefix = self.child.prefix = prefix
    def per_interact(self):
        self.set_style_prefix(self.role + ("idle_" if self.sensitive else "insensitive_"), True)
    def focus(self, default=False):
        self.focus_calls.append(default)
        self.set_style_prefix(self.role + "hover_", True)
        return "native focus result"
    def _get_tooltip(self):
        return None

focus = SimpleNamespace(get_grab=lambda: state.grab, set_grab=lambda button: setattr(state, "grab", button))
renpy = SimpleNamespace(display=SimpleNamespace(behavior=SimpleNamespace(Button=Button), focus=focus), game=SimpleNamespace(after_rollback=False), style=SimpleNamespace(styles={}, all_properties={}), redraw=lambda displayable, delay: None)
vn_bp_task_alive = lambda task: True
exec(textwrap.dedent(${JSON.stringify(styleSource[0])}))
exec(textwrap.dedent(${JSON.stringify(buttonSource[0])}))

for role in ("", "selected_"):
    action = object()
    button = VnSkinButton(action=action, role=role)
    button.vn_held = button.vn_inside = button.vn_pointer_inside = True
    state.grab = button
    for inside in (True, False):
        button.vn_inside = inside
        replacement = VnSkinButton(replaces=button, action=action, role=role)
        assert state.grab is replacement and replacement.vn_held
        assert replacement.vn_pointer_state is button.vn_pointer_state
        replacement.per_interact()
        result = replacement.focus(default=True)
        expected = role + ("activate_" if inside else "idle_")
        assert result == "native focus result"
        assert replacement.style.prefix == replacement.child.prefix == expected, (inside, role, replacement.style.prefix)
        assert replacement.focus_calls == [True]
        assert state.grab is replacement and replacement.vn_held
        button = replacement
    button.vn_release(False)
    button.per_interact()
    assert button.focus() == "native focus result"
    assert button.style.prefix == button.child.prefix == role + "hover_"
    assert state.grab is None and not button.vn_held
    assert button.focus_calls == [True, False]
    button.vn_held = button.vn_inside = True
    button.sensitive = False
    assert button.focus() is None
    assert button.style.prefix == button.child.prefix == role + "insensitive_"
    assert button.focus_calls == [True, False]
print("held button skins passed")
`;
  const python = process.env.VNS_TEST_PYTHON ?? (process.platform === 'win32' ? path.resolve('resources/runtime/lib/py3-windows-x86_64/python.exe') : 'python3');
  const result = spawnSync(python, ['-I', '-B', '-'], { input: source, encoding: 'utf8', windowsHide: true, timeout: 15_000 });
  assert.equal(result.status, 0, result.stderr || String(result.error));
  assert.match(result.stdout, /held button skins passed/);
});
