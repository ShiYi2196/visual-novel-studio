import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { createProject } from '../src/core/model';
import { createUiConfirmationRuntime } from '../src/runtime/ui-confirmation-runtime';
import { uiSaveMigrationRuntime } from '../src/runtime/ui-save-migration-runtime';
import { uiNativePageRuntime } from '../src/runtime/ui-native-page-runtime';

test('legacy native overrides wait for restored hosts and expire for closed or mismatched pages', () => {
  const migration = uiSaveMigrationRuntime.split('init python:\n')[1];
  const native = uiNativePageRuntime.slice(uiNativePageRuntime.indexOf('    def vn_ui_native_page_context'), uiNativePageRuntime.indexOf('    def vn_ui_native_page_shown'));
  const confirmation = createUiConfirmationRuntime(createProject(), []).split('init python:\n')[1].split('    def vn_ui_confirmation_display(')[0];
  const source = `
from types import SimpleNamespace
import copy, textwrap

class Context:
    def __init__(self):
        self.info = SimpleNamespace()
        self.screens = {}
        self.scene_lists = SimpleNamespace(get_displayable_by_name=self.get_displayable)
    def get_displayable(self, layer, name):
        return self.screens.get((layer, name[0]))

def make_screen(name, tag=None, layer="screens"):
    screen = SimpleNamespace(screen_name=(name,), layer=layer, scope={})
    owner_context.screens[(layer, tag or name)] = screen
    return screen

def get_screen(name, layer="screens"):
    return owner_context.screens.get((layer, name))

def retain():
    retained.append(True)

def vn_ui_interface_inputs(page_id, supplied, **options):
    checked.append((page_id, options))
    return dict(supplied)

def vn_ui_interface_prepare(page_id, supplied, **options):
    prepared.append((page_id, options))

def vn_bp_task_alive(task):
    return bool(task.get("alive", True))

config = SimpleNamespace(layers=["master", "screens"], start_callbacks=[], after_load_callbacks=[], interact_callbacks=[])
state = SimpleNamespace()
renpy = SimpleNamespace(store=state, game=SimpleNamespace(after_rollback=True, contexts=[]), context=lambda: owner_context.info, get_screen=get_screen, retain_after_load=retain)
exec(textwrap.dedent(${JSON.stringify(confirmation)}))
exec(textwrap.dedent(${JSON.stringify(native)}))
exec(textwrap.dedent(${JSON.stringify(migration)}))

def reset():
    global owner_context, vn_ui_page_schema, vn_ui_page_migration_source, vn_ui_page_migration_recovery, vn_ui_page_migration_log, vn_ui_page_migration_pending
    global vn_ui_page_serial, vn_ui_page_sessions, vn_ui_page_order, vn_ui_overrides, vn_ui_open_pages, vn_ui_page_results
    global vn_custom_pages, vn_ui_native_page_screens, vn_ui_component_pages, vn_ui_native_page_serial, vn_ui_native_page_sessions, vn_ui_native_open_request, vn_flow_active_step
    global vn_ui_disabled_pages, vn_ui_layout_pages, vn_interface_visible, vn_performance_active, vn_line_text_place
    global prepared, checked, retained
    owner_context = Context()
    renpy.game.contexts = [owner_context]
    renpy.game.after_rollback = True
    state.vn_ui_page_schema = vn_ui_page_schema = 0
    vn_ui_page_migration_source = None
    vn_ui_page_migration_recovery, vn_ui_page_migration_log, vn_ui_page_migration_pending = {}, [], None
    vn_ui_page_serial, vn_ui_page_sessions, vn_ui_page_order = 0, {}, []
    vn_ui_open_pages, vn_ui_page_results = {}, {}
    vn_ui_overrides = {"dialogue_value": {"text": "saved dialogue"}, "menu_value": {"text": "closed menu"}, "deleted_value": {"text": "obsolete"}}
    vn_custom_pages = {"overlay": {"modal": False}, "waiting": {"modal": True}}
    vn_ui_native_page_screens = {"ui:say": ["say"], "ui:save": ["save", "load"], "ui:choice": ["choice"]}
    vn_ui_component_pages = {"dialogue_value": "ui:say", "menu_value": "ui:save", "overlay_value": "overlay", "waiting_value": "waiting"}
    vn_ui_disabled_pages = []
    vn_ui_layout_pages = {"ui:say": ["dialogue_value"], "ui:save": ["menu_value"], "overlay": ["overlay_value"], "waiting": ["waiting_value"]}
    vn_interface_visible, vn_performance_active, vn_line_text_place = True, False, lambda text: None
    vn_ui_native_page_serial, vn_ui_native_page_sessions = 0, {}
    vn_ui_native_open_request, vn_flow_active_step = None, None
    prepared, checked, retained = [], [], []

def after_load():
    config.after_load_callbacks[0]()
    state.vn_ui_page_schema = vn_ui_page_schema
    state.vn_ui_page_migration_source = vn_ui_page_migration_source

def interact():
    config.interact_callbacks[0]()
    state.vn_ui_page_schema = vn_ui_page_schema
    state.vn_ui_page_migration_source = vn_ui_page_migration_source

reset()
original = copy.deepcopy(vn_ui_overrides)
after_load()
assert vn_ui_overrides == original and vn_ui_page_migration_pending is not None
assert not vn_ui_native_page_sessions and not vn_ui_page_migration_log
assert vn_ui_page_migration_recovery["legacy0"]["overrides"] == original
screen = make_screen("say")
interact()
assert vn_ui_overrides == {"dialogue_value": {"text": "saved dialogue"}}
assert vn_ui_page_schema == 1 and vn_ui_page_migration_source == 0
assert vn_ui_page_migration_pending is None and len(vn_ui_page_migration_log) == 1
assert vn_ui_page_migration_log[0]["nativePages"] == ["ui:say"]
assert set(vn_ui_page_migration_log[0]["releasedOverrides"]) == {"menu_value", "deleted_value"}
session = vn_ui_native_page_scope("ui:say", create=False)
assert session["didShow"] and vn_ui_native_page_alive(session)
assert prepared == [("ui:say", {"system": True, "task": dict(page="ui:say", pageToken=session["token"], native=session, minigame=None, flow=None), "migrated": True})]
checkpoint = copy.deepcopy(vn_ui_overrides), len(prepared), vn_ui_native_page_serial, len(vn_ui_page_migration_log)
interact()
after_load()
interact()
assert (vn_ui_overrides, len(prepared), vn_ui_native_page_serial, len(vn_ui_page_migration_log)) == checkpoint

reset()
make_screen("say")
interact()
assert vn_ui_overrides == {"dialogue_value": {"text": "saved dialogue"}}
assert vn_ui_page_migration_log[0]["rollback"] is True

for restored_before_interact in ("after_load", "rollback"):
    reset()
    if restored_before_interact == "after_load": after_load()
    make_screen("say")
    session = vn_ui_native_page_scope("ui:say")
    assert prepared[-1][1]["migrated"] is True, restored_before_interact
    interact()
    assert vn_ui_overrides == {"dialogue_value": {"text": "saved dialogue"}}
    assert vn_ui_native_page_scope("ui:say", create=False) is session
    assert session["didShow"] and len(prepared) == 1

for invalid in ("hidden", "tag_reused", "closed", "navigating", "parent_closed", "owner_replaced", "component_deleted", "component_moved", "inactive_component", "page_disabled", "interface_hidden", "performance", "placed_text"):
    reset()
    after_load()
    if invalid == "tag_reused":
        make_screen("unrelated_screen", tag="say")
    elif invalid != "hidden":
        make_screen("say")
    if invalid in ("closed", "navigating", "parent_closed"):
        session = vn_ui_native_page_scope("ui:say", migrating=True)
        if invalid == "closed": session["closed"] = True
        if invalid == "navigating": session["navigation"] = object()
        if invalid == "parent_closed": session["parentTask"] = {"alive": False}
    if invalid == "owner_replaced":
        owner_context = Context()
        renpy.game.contexts = [owner_context]
        make_screen("say")
    if invalid == "component_deleted":
        vn_ui_component_pages.pop("dialogue_value")
    if invalid == "component_moved":
        vn_ui_component_pages["dialogue_value"] = "ui:choice"
    if invalid == "inactive_component": vn_ui_layout_pages["ui:say"] = []
    if invalid == "page_disabled": vn_ui_disabled_pages = ["ui:say"]
    if invalid == "interface_hidden": vn_interface_visible = False
    if invalid == "performance": vn_performance_active = True
    if invalid == "placed_text": vn_line_text_place = lambda text: {"x": 0.5}
    interact()
    assert "dialogue_value" not in vn_ui_overrides, invalid
    assert vn_ui_page_migration_pending is None, invalid

for restored_page in (vn_ui_confirmation_default, "overlay"):
    reset()
    vn_ui_native_page_screens[vn_ui_confirmation_default] = ["confirm"]
    vn_ui_layout_pages[vn_ui_confirmation_default] = ["prompt"]
    vn_ui_component_pages["prompt"] = vn_ui_confirmation_default
    vn_ui_overrides = {"prompt": {"text": "saved prompt"}}
    after_load()
    host = make_screen("confirm")
    host.scope.update(_vn_confirmation_page=restored_page, _vn_native_page_tokens={restored_page: 1})
    vn_ui_native_page_sessions[1] = dict(token=1, page=restored_page, confirmation=True, owner=owner_context.info, screen=host.screen_name, layer=host.layer, didShow=True)
    interact()
    assert ("prompt" in vn_ui_overrides) == (restored_page == vn_ui_confirmation_default), restored_page
    assert vn_ui_page_migration_recovery["legacy0"]["overrides"]["prompt"] == {"text": "saved prompt"}

reset()
vn_ui_open_pages = {"overlay": "shown", "waiting": "waiting"}
vn_ui_overrides.update(overlay_value={"text": "overlay kept"}, waiting_value={"text": "waiting kept"})
after_load()
assert set(vn_ui_page_sessions) == {"overlay", "waiting"}
assert all(session["didShow"] and session["migratedFrom"] == 0 for session in vn_ui_page_sessions.values())
assert {page for page, _ in prepared} == {"overlay", "waiting"}
vn_ui_open_pages.pop("overlay")
vn_ui_overrides.pop("overlay_value")
interact()
assert vn_ui_overrides == {"waiting_value": {"text": "waiting kept"}}
assert "overlay_value" in vn_ui_page_migration_recovery["legacy0"]["overrides"]
make_screen("say")
interact()
assert "dialogue_value" not in vn_ui_overrides

reset()
vn_ui_overrides = {}
after_load()
make_screen("say")
interact()
assert vn_ui_overrides == {}

reset()
vn_ui_overrides = {"dialogue_value": {"text": "saved dialogue", "visible": False}}
after_load()
make_screen("say")
interact()
assert vn_ui_overrides["dialogue_value"]["visible"] is False

reset()
renpy.game.after_rollback = False
after_load()
make_screen("say")
interact()
assert vn_ui_overrides == {"dialogue_value": {"text": "saved dialogue"}}

reset()
after_load()
config.start_callbacks[0]()
assert vn_ui_page_migration_pending is None and vn_ui_page_migration_log == [] and vn_ui_page_migration_recovery == {}
print("legacy host reconstruction and release checks passed")
`;
  const python = process.env.VNS_TEST_PYTHON ?? (process.platform === 'win32' ? path.resolve('resources/runtime/lib/py3-windows-x86_64/python.exe') : 'python3');
  const result = spawnSync(python, ['-I', '-B', '-'], { input: source, encoding: 'utf8', windowsHide: true, timeout: 15_000 });
  assert.equal(result.status, 0, result.stderr || String(result.error));
  assert.match(result.stdout, /legacy host reconstruction and release checks passed/);
});
