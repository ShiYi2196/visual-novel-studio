import { disabledGameRuntimeVisualRoots, gameRuntimeSlots, gameRuntimeVisualPage } from '../core/game-runtime';
import { gameRuntimeBehaviorDispatch, gameRuntimeOperations } from '../core/game-runtime-dispatch';
import type { Project } from '../core/model';
import { uiPageShowGraphIds } from '../core/ui-logic';
import { pythonBlockLiteral, pythonLiteral } from './literals';
import { preferenceNativeFields, preferenceNativeMixers } from './preferences-runtime';

export function createGameRuntimeComponents(project: Project): string {
  const visual = gameRuntimeVisualPage(project);
  const slots = gameRuntimeSlots(project).map(({ key, characterId, binding, object }) => [key, key === 'characterVolume' ? characterId ?? '' : null, binding, object.id]);
  const visualRoots = Object.fromEntries((project.gameRuntime?.objects ?? []).flatMap(object => object.uiObjectId ? [[object.id, object.uiObjectId]] : []));
  const bindings = [...gameRuntimeBehaviorDispatch(project).entries.values()].flat().map(({ host, behavior, graph, eventId, entryNodeId, scriptFunction, intervalSeconds, message }) => ({
    host: host.id, source: host.id, id: behavior.id, graphId: graph.id, inputs: behavior.inputs, event: behavior.event, eventId, entryNodeId, scriptFunction, intervalSeconds, message, version: 2,
  }));
  return `init -500 python:
    def vn_game_snapshot_player_settings():
        defaults = persistent._preference_default or {}
        before = {(key, None): getattr(_preferences, field) for key, field in ${pythonBlockLiteral(preferenceNativeFields, 2)}.items() if field in defaults}
        for key, mixer in ${pythonBlockLiteral(preferenceNativeMixers, 2)}.items():
            if mixer in defaults.get('volume', {}): before[key, None] = max(0., min(1., MixerValue(mixer).get_mixer() / (1. if config.quadratic_volumes else config.volume_db_range)))
        if 'physical_size' in defaults and _preferences.physical_size: before['windowSize', None] = '%dx%d' % tuple(_preferences.physical_size)
        if persistent.vn_dialogue_opacity is not None: before['dialogueOpacity', None] = persistent.vn_dialogue_opacity
        for character in ${pythonBlockLiteral(project.characters.map(character => character.id), 2)}:
            tag = 'vn_voice_' + character
            if tag in (persistent._character_volume or {}): before['characterVolume', character] = persistent._character_volume[tag]
        return before
    vn_game_prior_settings = vn_game_snapshot_player_settings()
    vn_game_prior_parameters = set(persistent.__dict__)

default vn_game_host_running = False
default persistent.vn_game_inherited_parameters = set()
${visual ? 'default vn_game_ui_started = False\ndefault vn_game_ui_session = dict(token=0, modal=False, didShow=True, opening=dict(presentation="overlay"), mediaOwner={})\n' : ''}

init 1650 python:
    vn_game_host_bindings = ${pythonBlockLiteral(bindings, 1)}
    vn_game_host_operations = frozenset(${pythonBlockLiteral(gameRuntimeOperations, 1)})
    vn_game_host_timed = any(entry['event'] == 'timer' for entry in vn_game_host_bindings)
    vn_game_host_mounts = {(entry['host'], entry['id']): entry['graphId'] for entry in vn_game_host_bindings}
    vn_game_slot_definitions = ${pythonBlockLiteral(slots, 1)}
    vn_game_settings = {(key, character): binding for key, character, binding, host in vn_game_slot_definitions}
    vn_game_setting_hosts = {(key, character): host for key, character, binding, host in vn_game_slot_definitions}
    vn_game_parameter_slots = {binding['parameterId']: slot for slot, binding in vn_game_settings.items() if binding['source'] == 'parameter'}
    vn_game_host_visual_roots = ${pythonLiteral(visualRoots)}

    def vn_game_host_object_active(host):
        root = vn_game_host_visual_roots.get(host)
        if not root: return True
        if not globals().get('vn_game_host_running', False): return False
        checking = getattr(vn_game_host_object_active, 'checking', ())
        if root in checking: return True
        vn_game_host_object_active.checking = checking + (root,)
        try: return vn_ui_component_active(root)
        finally: vn_game_host_object_active.checking = checking

    def vn_game_host_mount_active(host, mount, graph):
        return vn_game_host_mounts.get((host, mount)) == graph and vn_game_host_object_active(host)

    def vn_game_active_binding(slot):
        return vn_game_settings.get(slot) if vn_game_host_object_active(vn_game_setting_hosts.get(slot)) else None

    def vn_game_slot(key, character=None):
        return (key, (character or '') if key == 'characterVolume' else None)

    def vn_game_setting_value(binding):
        return binding['value'] if binding['source'] == 'constant' else vn_parameter_get(binding['parameterId'])

    def vn_game_control_slot(component_id, info, get=None):
        if not info: return None
        source = vn_ui_property_control(component_id, info['primary'], get) or info
        if source.get('stack'): return None
        slot = vn_game_parameter_slots.get(source['parameterId']) if source.get('parameterId') else vn_game_slot(source.get('preference'), source.get('preferenceCharacterId', source.get('characterId')))
        return slot if vn_game_active_binding(slot) else None

    def vn_game_setting_write_target(slot):
        binding = vn_game_active_binding(slot)
        if binding and binding['source'] == 'constant': raise ValueError('这项系统设置使用固定值。要允许玩家修改，请在游戏运行组件中关联普通参数。')
        return binding and binding['parameterId']

    def vn_game_parameter_effects(values, include_inactive=False):
        return {slot: values[identity] for identity, slot in vn_game_parameter_slots.items() if identity in values and (include_inactive or vn_game_active_binding(slot))}

    def vn_game_valid_size(value):
        import re
        return isinstance(value, str) and re.fullmatch(r'[1-9][0-9]{0,4}x[1-9][0-9]{0,4}', value) is not None and all(int(part) <= 32768 for part in value.split('x'))

    def vn_game_validate_parameters(values):
        for (key, character), value in vn_game_parameter_effects(values, True).items(): vn_preference_validate(key, value, character, require_available=True)

    def vn_game_observe_window():
        fullscreen = bool(_preferences.fullscreen)
        interface = renpy.display.interface
        if fullscreen or renpy.display.draw is None or interface.fullscreen or getattr(interface, 'minimized', False): return fullscreen, ()
        size = renpy.get_physical_size()
        return fullscreen, tuple(size) if size and min(size) > 0 else ()

    def vn_game_apply_settings(effects):
        if not effects: return
        ordered = sorted(effects, key=lambda slot: 0 if slot[0] == 'windowSize' else 2 if slot[0] == 'fullscreen' else 1)
        for key, character in ordered:
            value = effects[key, character]
            if key == 'windowSize':
                requested = tuple(int(part) for part in value.split('x'))
                actual = vn_game_observe_window()[1]
                if requested == actual: continue
                height = round(requested[0] * ${project.height / project.width})
                target = (requested[0], height) if abs(height - requested[1]) <= 1 else vn_window_dimensions(value)
                if not actual:
                    if tuple(_preferences.physical_size or ()) != target: _preferences.physical_size = target
                elif actual != target and not (tuple(_preferences.physical_size or ()) == target and all(abs(measured - wanted) <= 1 for measured, wanted in zip(actual, target))):
                    renpy.set_physical_size(target)
            elif not vn_preference_equal(vn_preference_native_get(key, character), value): vn_preference_commit(vn_preference_validate(key, value, character))

    def vn_game_window_changed():
        if not vn_game_host_running or ('fullscreen', None) not in vn_game_settings and ('windowSize', None) not in vn_game_settings: return
        observed = vn_game_observe_window()
        previous = getattr(vn_game_window_changed, 'previous', None)
        if previous == observed: return
        vn_game_window_changed.previous = observed
        parameters, fixed = {}, {}
        for index, key in enumerate(('fullscreen', 'windowSize')):
            if previous is not None and observed[index] == previous[index] or key == 'windowSize' and not observed[1]: continue
            slot = (key, None)
            binding = vn_game_active_binding(slot)
            if not binding: continue
            value = bool(observed[0]) if key == 'fullscreen' else '%dx%d' % observed[1]
            if vn_preference_equal(value, vn_game_setting_value(binding)): continue
            if binding['source'] == 'parameter': parameters[binding['parameterId']] = value
            else: fixed[slot] = binding['value']
        if parameters:
            try: vn_parameter_set_many(parameters, False)
            except Exception as error:
                renpy.log('外部窗口变化无法写入参数：' + str(error))
                fixed.update({vn_game_parameter_slots[identity]: vn_parameter_get(identity) for identity in parameters})
        vn_game_apply_settings(fixed)

    def vn_game_restore_settings():
        vn_game_apply_settings({slot: vn_game_setting_value(binding) for slot, binding in vn_game_settings.items() if vn_game_active_binding(slot)})
        vn_game_window_changed.previous = None

    def vn_game_host_task():
        return dict(gameRuntime=True, page='@game_runtime', pageToken=1, native=None, minigame=None, flow=None)

    def vn_game_mount_components():
        global vn_game_host_running
        task = vn_game_host_task()
        vn_game_host_running = True
        previous = set(vn_component_instances)
        vn_component_page_mount(task['page'], task)
        for binding in vn_game_host_bindings:
            if binding['event'] == 'show' and vn_component_key(task, binding['host'], binding['id']) not in previous: vn_component_dispatch_binding(task, binding)
        if vn_component_messages: vn_component_drain_messages()

    def vn_game_inherit_parameters(persistent_only=False):
        inherited = set(persistent.vn_game_inherited_parameters or ())
        original = set(inherited)
        for identity, slot in vn_game_parameter_slots.items():
            token = (identity,) + slot
            binding = vn_game_active_binding(slot)
            if not binding or not binding.get('inheritPlayerValue') or token in inherited or persistent_only and not vn_parameter_info[identity]['persistent']: continue
            inherited.add(token)
            key, character = slot
            if slot not in vn_game_prior_settings or vn_parameter_info[identity]['persistent'] and 'vn_var_' + identity in vn_game_prior_parameters: continue
            value = vn_game_prior_settings[slot]
            try: vn_preference_validate(key, value, character)
            except Exception as error:
                renpy.log('旧玩家设置未迁移：' + str(error))
                continue
            owner = persistent if vn_parameter_info[identity]['persistent'] else renpy.store
            setattr(owner, 'vn_var_' + identity, value)
        if inherited != original:
            persistent.vn_game_inherited_parameters = inherited
            if not persistent_only: renpy.save_persistent()

    def vn_game_host_start():
        global vn_component_instances, vn_game_host_running
        vn_game_host_running = True
${visual ? '        vn_game_ui_resume()\n' : ''}        vn_game_inherit_parameters()
        vn_game_restore_settings()
        retained = renpy.session.pop('_vn_game_component_restart', {})
        if retained: vn_component_instances = {**vn_component_instances, **retained}
        vn_game_mount_components()
${visual ? '        vn_game_ui_start()\n' : ''}

    def vn_game_host_loaded():
        global vn_game_host_running
        vn_game_host_running = True
        vn_game_restore_settings()
        vn_game_mount_components()
${visual ? '        vn_game_ui_start()\n' : ''}

    def vn_game_host_restarting():
        if globals().get('vn_game_host_running', False):
            renpy.session['_vn_game_component_restart'] = {key: dict(record, timers={event: dict(timer, running=False) for event, timer in record['timers'].items()}) for key, record in vn_component_instances.items() if record['task'].get('gameRuntime')}
${visual ? '            vn_game_ui_restarting()\n' : ''}

    def vn_game_host_quit():
        global vn_game_host_running
        if not globals().get('vn_game_host_running', False): return
        task = vn_game_host_task()
        try:
${visual ? '            vn_game_ui_quit()\n' : ''}            vn_component_end_page(dict(task=task, key=vn_ui_interface_key(task)))
        finally: vn_game_host_running = False

    def vn_game_interaction():
        if renpy.game.after_rollback:
            vn_game_restore_settings()
        else: vn_game_window_changed()

    vn_game_inherit_parameters(True)
    config.start_callbacks.append(vn_game_host_start)
    config.after_load_callbacks.append(vn_game_host_loaded)
    config.start_interact_callbacks.append(vn_game_interaction)
    config.interact_callbacks.append(vn_game_window_changed)
    config.quit_callbacks.append(vn_game_host_quit)
    config.at_exit_callbacks.append(vn_game_host_restarting)
${visual ? persistentUiRuntime(project, visual) : ''}
`;
}

function persistentUiRuntime(project: Project, page: NonNullable<ReturnType<typeof gameRuntimeVisualPage>>) {
  return `
    vn_game_ui_page = ${pythonLiteral(page.id)}
    vn_game_ui_component_ids = frozenset(${pythonLiteral(page.components.map(component => component.id))})
    vn_game_ui_disabled_roots = frozenset(${pythonLiteral([...disabledGameRuntimeVisualRoots(project)])})
    vn_game_ui_root_hosts = {root: host for host, root in vn_game_host_visual_roots.items()}
    vn_game_ui_key = ("page", vn_game_ui_page, 0)

    def vn_game_ui_task():
        return dict(page=vn_game_ui_page, pageToken=0, native=None, minigame=None, flow=None)

    def vn_game_ui_alive(task):
        return bool(vn_game_host_running and task.get("page") == vn_game_ui_page and task.get("pageToken") == 0 and not task.get("native") and task.get("minigame") is None)

    def vn_game_ui_root_activity_changed(root):
        host = vn_game_ui_root_hosts.get(root)
        if not host or not vn_game_host_running: return
        active = vn_game_host_object_active(host)
        for key, record in list(vn_component_instances.items()):
            if record["host"] == host and record["task"].get("gameRuntime"):
                vn_component_set_active(key, active and vn_game_host_mount_active(host, record["mount"], record["graph"]))
        slots = [slot for slot, owner in vn_game_setting_hosts.items() if owner == host]
        if active: vn_game_apply_settings({slot: vn_game_setting_value(vn_game_settings[slot]) for slot in slots})
        if any(slot[0] in ('fullscreen', 'windowSize') for slot in slots): vn_game_window_changed.previous = vn_game_observe_window()

    def vn_game_ui_interactive():
        screen = renpy.get_screen("vn_game_ui")
        if not vn_game_host_running or vn_ui_confirmation_current(): return False
        if any(vn_ui_page_modal(page) and vn_ui_page_sessions.get(page, {}).get("opening", {}).get("presentation") == "overlay" for page in vn_ui_visible_page_order()): return False
        return screen is None or not any(other.modal and other.zorder > screen.zorder for other in vn_input_screens())

    def vn_game_ui_start():
        global vn_game_ui_started
        task = vn_game_ui_task()
        if vn_game_ui_started:
            if vn_game_ui_key not in vn_ui_interface_records:
                raise Exception("常驻对象缺少接口状态，请重新开始游戏。")
            vn_component_page_mount(vn_game_ui_page, task)
            return
        vn_ui_interface_prepare(vn_game_ui_page, system=True, task=task)
        vn_game_ui_started = True
        vn_ui_interface_created(vn_game_ui_page, task=task)
        vn_component_page_mount(vn_game_ui_page, task)
        vn_script_emit(None, "show", page_id=vn_game_ui_page, page_task=task)
        for graph in ${pythonLiteral(uiPageShowGraphIds(project, page.id))}:
            vn_run_blueprint(graph, page_id=vn_game_ui_page, page_task=task, show=True)
        if vn_component_messages: vn_component_drain_messages()

    def vn_game_ui_restarting():
        if not vn_game_ui_started: return
        renpy.session['_vn_game_ui_restart'] = dict(
            interface=vn_ui_interface_records.get(vn_game_ui_key),
            state=vn_ui_state_records.get(vn_game_ui_key),
            overrides={identity: values for identity, values in vn_ui_overrides.items() if identity in vn_game_ui_component_ids},
            instances={key: dict(record, timers={event: dict(timer, running=False) for event, timer in record["timers"].items()}) for key, record in vn_component_instances.items() if key[:3] == vn_game_ui_key})

    def vn_game_ui_resume():
        global vn_game_ui_started, vn_ui_state_records, vn_component_instances, vn_ui_overrides
        retained = renpy.session.pop('_vn_game_ui_restart', None)
        if not retained or not retained.get("interface"): return
        vn_game_ui_started = True
        vn_ui_interface_store(vn_game_ui_key, retained["interface"])
        if retained["state"] is not None: vn_ui_state_records = {**vn_ui_state_records, vn_game_ui_key: retained["state"]}
        vn_ui_overrides = {**vn_ui_overrides, **retained["overrides"]}
        vn_component_instances = {**vn_component_instances, **retained["instances"]}

    def vn_game_ui_quit():
        global vn_game_ui_started
        record = vn_ui_interface_records.get(vn_game_ui_key)
        if record:
            vn_ui_interface_end(record, vn_ui_interface_completion(vn_game_ui_page, "", "navigated", record=record))
        vn_game_ui_started = False

    config.always_shown_screens.append("vn_game_ui")

screen vn_game_ui():
    zorder 120
    modal False
    if vn_game_host_running and vn_game_ui_started:
        use vn_custom_page_body_${page.id}(_vn_session=vn_game_ui_session, _vn_interactive=vn_game_ui_interactive())`;
}
