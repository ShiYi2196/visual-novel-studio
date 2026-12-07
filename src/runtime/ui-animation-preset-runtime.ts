import type { BlueprintNode, BlueprintValue, Project } from '../core/model';
import { projectGraphs } from '../core/project-resources';
import { uiAnimationPresetProperties, uiAnimationPresets } from '../core/ui-animation-presets';
import { presetGeometryProblem, uiAnimationPresetProbeTimes } from '../core/ui-animation-preset-geometry';
import { pythonBlockLiteral, pythonLiteral } from './literals';
import { uiClickPlanRows } from '../core/ui-click-plan-structure';

export function usesUiAnimationPresets(project: Project) {
  return !!project.ui.animationPresets?.length || projectGraphs(project).some(graph => graph.nodes.some(node => node.type === 'playUiAnimationPreset')) || (project.ui.clickPlans ?? []).some(plan => [...uiClickPlanRows(plan)].some(step => step.kind === 'animation'));
}

export function uiPresetCall(node: BlueprintNode, value: (pin: string, fallback?: BlueprintValue) => string) {
  return `vn_ui_play_animation_preset(${value('componentId')}, ${pythonLiteral(node.properties.presetId)}, ${value('duration', -1)}, ${value('speed', 1)})`;
}

export function createUiAnimationPresetRuntime(project: Project) {
  const library = uiAnimationPresets(project.ui);
  const geometryProbes = Object.fromEntries(library.filter(preset => preset.tracks.some(track => track.property !== 'opacity')).map(preset => {
    try { return [preset.id, uiAnimationPresetProbeTimes(preset)]; } catch { return [preset.id, null]; }
  }));
  return `default vn_ui_preset_playbacks = {}

init python:
    vn_ui_preset_library = ${pythonBlockLiteral(Object.fromEntries(library.map(preset => [preset.id, preset])), 1)}
    vn_ui_preset_properties = frozenset(${pythonLiteral(uiAnimationPresetProperties)})
    vn_ui_preset_probes = ${pythonBlockLiteral(geometryProbes, 1)}
    vn_ui_preset_geometry_problem = ${pythonLiteral(presetGeometryProblem)}

    def vn_ui_preset_apply(base, prop, relative):
        try:
            value = base * relative if prop in ("opacity", "scaleX", "scaleY") else base + relative
            if vn_ui_interface_finite(value): return value
        except OverflowError: pass
        raise ValueError(vn_ui_preset_geometry_problem)

    def vn_ui_preset_finite_geometry(value):
        import builtins, math
        def finite(item):
            if isinstance(item, builtins.dict): return all(finite(entry) for entry in item.values())
            if isinstance(item, (builtins.list, builtins.tuple)): return all(finite(entry) for entry in item)
            return not isinstance(item, (int, float)) or math.isfinite(item)
        return finite(value)

    def vn_ui_preset_measure(identities, samples, base):
        def get(identity, prop, fallback=None, raw_layout=False):
            original = base(identity, prop, fallback, raw_layout)
            sample = samples.get(identity)
            relative = sample.get(prop) if sample else None
            return vn_ui_preset_apply(original, prop, relative) if relative is not None else original
        try:
            for identity, sample in samples.items():
                for prop in sample: get(identity, prop)
            rows = vn_ui_layout_measure(identities, get)
            if vn_ui_preset_finite_geometry(rows): return rows
        except (ArithmeticError, ValueError): pass
        raise ValueError(vn_ui_preset_geometry_problem)

    def vn_ui_preset_validate(owner, component_id, preset):
        if preset["id"] not in vn_ui_preset_probes: return
        times = vn_ui_preset_probes[preset["id"]]
        if times is None: raise ValueError(vn_ui_preset_geometry_problem)
        samples = {identity: state["values"] for (key, identity), state in vn_ui_preset_playbacks.items() if key == owner}
        base = __import__("functools").partial(vn_ui_get, owner=owner)
        for position in times:
            samples[component_id] = vn_ui_preset_sample(preset, position)
            vn_ui_preset_measure(vn_ui_layout_pages.get(owner[1], ()), samples, base)

    def vn_ui_preset_reject_later(key, state):
        if renpy.display.predict.predicting: return
        pending = getattr(vn_ui_preset_prune, "invalid", None)
        if pending is None: pending = vn_ui_preset_prune.invalid = {}
        pending[key] = state

    def vn_ui_preset_render_layout(identities, display):
        if not vn_ui_preset_playbacks or display and display is not vn_ui_preset_display and getattr(display, "func", None) is not vn_ui_preset_display:
            return vn_ui_layout_measure(identities, display)
        items = list(identities) if identities is not None else [identity for page in vn_ui_layout_pages.values() for identity in page]
        ids = set(items)
        pinned = (getattr(display, "keywords", None) or {}).get("owner")
        owners, states = {}, {}
        for key, state in vn_ui_preset_playbacks.items():
            owner, identity = key
            if identity not in ids: continue
            page = owner[1]
            if page not in owners: owners[page] = pinned if pinned is not None and (not pinned or pinned[1] == page) else vn_ui_controller_page_key(page)
            if owners[page] == owner: states[identity] = (key, state)
        if not any(state["preset"] in vn_ui_preset_probes for key, state in states.values()): return vn_ui_layout_measure(items, display)
        def base(identity, prop, fallback=None, raw_layout=False):
            page = vn_ui_component_pages.get(identity)
            owner = pinned if pinned is not None and (not pinned or pinned[1] == page) else owners.get(page)
            return vn_ui_get(identity, prop, fallback, raw_layout, owner)
        try: return vn_ui_preset_measure(items, {identity: state["values"] for identity, (key, state) in states.items()}, base)
        except ValueError:
            accepted, rows = {}, None
            for identity, (key, state) in states.items():
                accepted[identity] = state["values"]
                try: rows = vn_ui_preset_measure(items, accepted, base)
                except ValueError:
                    del accepted[identity]
                    vn_ui_preset_reject_later(key, state)
            return rows if rows is not None else vn_ui_preset_measure(items, {}, base)

    def vn_ui_preset_validate_base_writes(pages, parameters, candidates, preference_values=None):
        owners = {owner for (owner, identity), state in vn_ui_preset_playbacks.items() if owner[1] in pages and state["preset"] in vn_ui_preset_probes}
        for owner in owners:
            samples = {identity: state["values"] for (key, identity), state in vn_ui_preset_playbacks.items() if key == owner}
            getter = vn_ui_property_batch_getter(parameters, candidates, owner, preference_values) if preference_values else vn_ui_property_batch_getter(parameters, candidates, owner)
            vn_ui_preset_measure(vn_ui_layout_pages.get(owner[1], ()), samples, getter)

    def vn_ui_preset_page_key(page_id, session=None):
        if session and session.get("token") is not None:
            return ("native" if session.get("confirmation") or session.get("systemRole") else "page", page_id, session["token"])
        return vn_ui_controller_page_key(page_id)

    def vn_ui_preset_display(component_id, property, fallback=None, raw_layout=False, owner=None):
        if owner and vn_ui_component_pages.get(component_id) != owner[1]: owner = None
        if owner and not raw_layout and property in vn_ui_layout_observations:
            row = vn_ui_layout_row(component_id, __import__("functools").partial(vn_ui_preset_display, owner=owner))
            return vn_ui_layout_observe(component_id, property, {component_id: row})
        base = vn_ui_get(component_id, property, fallback, raw_layout, owner)
        if not vn_ui_preset_playbacks or property not in vn_ui_preset_properties: return base
        key = vn_ui_controller_page_key(vn_ui_component_pages[component_id]) if owner is None else owner
        state = vn_ui_preset_playbacks.get((key, component_id))
        if not state: return base
        relative = state["values"].get(property)
        if relative is None: return base
        if getattr(vn_ui_preset_prune, "invalid", {}).get((key, component_id)) is state: return base
        try: return vn_ui_preset_apply(base, property, relative)
        except ValueError:
            vn_ui_preset_reject_later((key, component_id), state)
            return base

    def vn_ui_preset_screen_get(page_id, session):
        owner = vn_ui_value_stack_owner(page_id, False) if not session and "vn_ui_value_stack_owner" in globals() else vn_ui_preset_page_key(page_id, session)
        return __import__("functools").partial(vn_ui_preset_display, owner=owner)

    def vn_ui_preset_sample(preset, position):
        return {track["property"]: vn_ui_track_value(track["keys"], position, 1.0 if track["property"] in ("opacity", "scaleX", "scaleY") else 0.0) for track in preset["tracks"]}

    def vn_ui_preset_running(token=None):
        return any(not state["done"] and (token is None or state["token"] == token) for state in vn_ui_preset_playbacks.values())

    def vn_ui_preset_visible(identity, owner):
        return vn_ui_component_visual(identity, lambda component, prop: vn_ui_get(component, prop, owner=owner))

    def vn_ui_preset_remove(key):
        old = vn_ui_preset_playbacks.pop(key, None)
        getattr(vn_ui_preset_prune, "invalid", {}).pop(key, None)
        if old: getattr(vn_ui_preset_tick, "samples", {}).pop(old["token"], None)

    def vn_ui_preset_release(owner, request=None):
        for key, state in list(vn_ui_preset_playbacks.items()):
            if (key[0] == owner if request is None else state.get("closeRequest") == (owner, request)):
                vn_ui_preset_remove(key)

    def vn_ui_preset_prune():
        pending = getattr(vn_ui_preset_prune, "invalid", None)
        if pending:
            removed = False
            for key, invalid in list(pending.items()):
                if vn_ui_preset_playbacks.get(key) is invalid:
                    vn_ui_preset_remove(key)
                    removed = True
                    renpy.log(vn_ui_preset_geometry_problem + " " + str(key))
            pending.clear()
            if removed:
                vn_ui_layout_changed()
                renpy.retain_after_load()
                renpy.restart_interaction()
        for key, state in list(vn_ui_preset_playbacks.items()):
            if key[0] not in vn_ui_interface_records or not vn_bp_task_alive(state["owner"]) or not vn_bp_task_alive(state["task"]) or not vn_ui_preset_visible(key[1], key[0]):
                vn_ui_preset_remove(key)

    def vn_ui_preset_task_end(handle, completed, owner):
        for key, state in list(vn_ui_preset_playbacks.items()):
            if (state.get("task") or {}).get("async") == handle:
                if completed:
                    current = dict(state, task=owner)
                    sample = getattr(vn_ui_preset_tick, "samples", {}).get(state["token"])
                    vn_ui_preset_playbacks[key] = current
                    if sample and sample[0] is state: vn_ui_preset_tick.samples[state["token"]] = (current, sample[1])
                else: vn_ui_preset_remove(key)

    def vn_ui_preset_tick(finish=None):
        if not vn_ui_preset_playbacks: return False
        vn_ui_preset_prune()
        now = renpy.display.core.get_time()
        before = getattr(vn_ui_preset_tick, "samples", {})
        samples, changed = {}, False
        for key, state in list(vn_ui_preset_playbacks.items()):
            if state["done"]: continue
            sample = before.get(state["token"])
            delta = max(0.0, now - sample[1]) if sample and sample[0] is state else 0.0
            elapsed = state["duration"] if finish == state["token"] else min(state["duration"], state["elapsed"] + delta)
            preset = vn_ui_preset_library[state["preset"]]
            values = vn_ui_preset_sample(preset, preset["duration"] * (elapsed / state["duration"]))
            current = dict(state, elapsed=elapsed, done=elapsed >= state["duration"], values=values)
            vn_ui_preset_playbacks[key] = current
            if not current["done"]: samples[state["token"]] = (current, now)
            changed = changed or values != state["values"] or current["done"]
        vn_ui_preset_tick.samples = samples
        if changed:
            vn_ui_layout_changed()
            renpy.retain_after_load()
        return changed

    def vn_ui_play_animation_preset(component_id, preset_id, duration=-1, speed=1):
        global vn_ui_animation_serial
        preset = vn_ui_preset_library.get(preset_id)
        if preset is None: raise Exception("界面动画预设已不存在，请重新选择。")
        if not vn_ui_interface_finite(duration) or duration < 0 and duration != -1: raise Exception("预设时长须为非负数，或 -1 沿用预设。")
        if not vn_ui_interface_finite(speed) or speed <= 0: raise Exception("预设倍速须为有限的正数。")
        seconds = (preset["duration"] if duration == -1 else duration) / speed
        if not vn_ui_interface_finite(seconds): raise Exception("预设播放时长超出有效范围。")
        if (vn_bp_task or {}).get("componentLease"): vn_component_guard_object(component_id, "write")
        elif (vn_bp_task or {}).get("componentInstance"): vn_script_bound_component(component_id)
        page = vn_ui_component_pages.get(component_id)
        if not page or any(track["property"] not in vn_ui_allowed_properties[component_id] for track in preset["tracks"]):
            raise Exception("此对象不支持所选界面动画预设。")
        owner = vn_ui_controller_page_task(page)
        if not owner or not vn_bp_task_alive(vn_bp_task): return 0
        owner_key = vn_ui_interface_key(owner)
        if owner_key not in vn_ui_interface_records or not vn_ui_preset_visible(component_id, owner_key): return 0
        vn_ui_preset_validate(owner_key, component_id, preset)
        vn_ui_animation_serial += 1
        token = vn_ui_animation_serial
        key = (owner_key, component_id)
        context = vn_ui_lifecycle_context or {}
        request = (context["key"], context["requestId"]) if context.get("phase") == "closeRequested" else None
        state = dict(token=token, preset=preset_id, duration=seconds, elapsed=0.0, owner=vn_ui_interface_records[owner_key]["task"], task=vn_bp_task, done=seconds == 0,
            values=vn_ui_preset_sample(preset, preset["duration"] if not seconds else 0.0), closeRequest=request)
        vn_ui_preset_remove(key)
        vn_ui_preset_playbacks[key] = state
        if seconds:
            samples = getattr(vn_ui_preset_tick, "samples", {})
            samples[token] = (state, renpy.display.core.get_time())
            vn_ui_preset_tick.samples = samples
        vn_ui_layout_changed()
        renpy.retain_after_load()
        renpy.restart_interaction()
        return token

    def vn_ui_wait_animation_preset(token):
        vn_flow_transition_flush()
        while vn_bp_task_alive(vn_bp_task) and vn_ui_preset_running(token):
            if renpy.is_skipping(): vn_ui_preset_tick(finish=token)
            else:
                renpy.pause(.016, hard=True, modal=False)
                vn_ui_animation_tick(False)

    def vn_ui_preset_close_blocked(key):
        record = vn_ui_interface_records.get(key) or {}
        return bool(record.get("presetClose") and getattr(vn_ui_preset_close_poll, "resuming", None) != (key, record["requestSerial"]))

    def vn_ui_preset_close_begin(record, result, reason, supplied):
        events = globals().get("vn_ui_preset_close_events", ())
        handlers = vn_ui_lifecycle_handlers.get(record["page"], {}).get("closeRequested", ())
        if not any((item["graphId"], item["nodeId"]) in events for item in handlers): return False
        serial = record.get("requestSerial", 0) + 1
        completion = vn_ui_interface_completion(record["page"], result, reason, supplied, record)
        state = dict(handlers=list(handlers), index=0, handle=None, completion=completion, supplied=dict(supplied or {}))
        vn_ui_interface_store(record["key"], dict(record, presetClose=state, requestSerial=serial, closeRequest=dict(id=serial, prevented=False)))
        vn_ui_cancel_pointer()
        renpy.restart_interaction()
        return True

    def vn_ui_preset_close_start(record, handler, context):
        global vn_bp_async_serial
        graph, entry = handler["graphId"], handler["nodeId"]
        task = vn_ui_component_event_task(record["task"], graph, entry, None)
        if not vn_bp_task_alive(task): return None
        if sum(1 for item in vn_bp_async_tasks.values() if vn_bp_async_active(item)) >= 256:
            raise Exception("后台任务已达上限，页面仍保持打开。")
        vn_bp_async_serial += 1
        handle = "task:" + str(vn_bp_async_serial) + ":" + __import__("uuid").uuid4().hex
        definition = vn_bp_async_graphs[graph]
        frame = dict(vn_bp_enter_frame(graph, definition["defaults"], async_handle=handle), arguments={identity: pin.get("default") for identity, pin in definition["inputs"].items()}, todo=[(entry, "exec_in")], returnNode=None)
        vn_bp_async_put(handle, dict(version=1, handle=handle, serial=vn_bp_async_serial, graph=graph, arguments={}, task=task, ownerFrame=None, status="running", reason="", due=0.0, stack=[frame], steps=0, lifecycle=context))
        return handle

    def vn_ui_preset_close_abort(record):
        vn_ui_preset_release(record["key"], record["requestSerial"])
        vn_ui_interface_store(record["key"], dict(record, presetClose=None, closeRequest=None))
        renpy.restart_interaction()

    def vn_ui_preset_close_poll():
        if getattr(vn_ui_preset_close_poll, "busy", False): return
        vn_ui_preset_close_poll.busy = True
        try:
            for key, record in list(vn_ui_interface_records.items()):
                state = record.get("presetClose")
                if not state or not vn_bp_task_alive(record["task"]): continue
                native = record["task"].get("native")
                owner = native or vn_ui_page_sessions.get(record["page"], {})
                if owner.get("owner") is not renpy.context() and (native or any(context.info is owner.get("owner") for context in renpy.game.contexts)): continue
                handle = state["handle"]
                if handle:
                    outcome = vn_bp_async_result(handle)
                    if outcome["status"] in ("queued", "running", "waiting"): continue
                    if outcome["status"] != "completed":
                        vn_ui_preset_close_abort(record)
                        if outcome["status"] == "failed": raise Exception(outcome["reason"])
                        continue
                if state["index"] < len(state["handlers"]):
                    handler = state["handlers"][state["index"]]
                    completion = state["completion"]
                    values = {"result": completion["result"], "reason": completion["reason"]}
                    values.update({"out_" + name: value for name, value in completion["outputs"].items()})
                    snapshot = dict(record, presetClose=None, inputs=vn_ui_interface_copy_values(record["inputs"]), outputs=vn_ui_interface_copy_values(completion["outputs"]))
                    context = dict(page=record["page"], phase="closeRequested", key=key, requestId=record["requestSerial"], snapshot=snapshot, eventValues={handler["nodeId"]: values})
                    try:
                        if (handler["graphId"], handler["nodeId"]) not in vn_ui_preset_close_events: raise Exception("关闭请求中的蓝图已更改，不能安全恢复退场。")
                        handle = vn_ui_preset_close_start(record, handler, context)
                    except Exception:
                        if key in vn_ui_interface_records: vn_ui_preset_close_abort(vn_ui_interface_records[key])
                        raise
                    current = vn_ui_interface_records.get(key)
                    if current and current.get("presetClose"):
                        vn_ui_interface_store(key, dict(current, presetClose=dict(state, index=state["index"] + 1, handle=handle)))
                    continue
                if (record.get("closeRequest") or {}).get("prevented"):
                    vn_ui_preset_close_abort(record)
                    continue
                completion = state["completion"]
                vn_ui_preset_close_poll.resuming = (key, record["requestSerial"])
                try:
                    answer = vn_ui_close_page(record["page"], completion["result"], completion["reason"], outputs=state["supplied"], page_task=record["task"])
                    if answer is not None: renpy.end_interaction(answer)
                finally:
                    vn_ui_preset_close_poll.resuming = None
        finally:
            vn_ui_preset_close_poll.busy = False

    def vn_ui_preset_restore_confirmation():
        if not renpy.game.after_rollback or renpy.get_screen("confirm") is not None: return
        for key, record in vn_ui_interface_records.items():
            native = record["task"].get("native")
            if not record.get("presetClose") or not native or not native.get("confirmation") or native.get("closed") or native.get("owner") is not renpy.context(): continue
            renpy.show_screen("confirm", message=native["message"], yes_action=native["yes"], no_action=native["no"], page_id=native["page"], inputs=record["inputs"] if native.get("literal") else None, _layer=native["layer"])
            screen = renpy.get_screen("confirm", layer=native["layer"])
            screen.scope["_vn_confirmation_page"] = native["page"]
            screen.scope["_vn_native_page_tokens"] = {native["page"]: native["token"]}
            return

    config.start_interact_callbacks.append(vn_ui_preset_restore_confirmation)
`;
}
