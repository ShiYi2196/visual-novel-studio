/** Serializable cooperative tasks. No Python generators, OS threads or nested interactions. */
export const blueprintAsyncRuntime = `default vn_bp_temporal_clock = {"elapsed": 0.0}
default vn_bp_live_frames = {}
default vn_bp_async_tasks = {}
default vn_bp_async_serial = 0
default vn_bp_async_finished_serial = 0
default vn_bp_async_cursor = 0

init python:
    def vn_bp_time_now():
        global vn_bp_temporal_clock
        now = renpy.display.core.get_time()
        sample = getattr(vn_bp_time_now, "sample", None)
        delta = max(0.0, now - sample[1]) if sample and sample[0] is vn_bp_temporal_clock else 0.0
        vn_bp_temporal_clock = dict(elapsed=vn_bp_temporal_clock.get("elapsed", 0.0) + delta)
        vn_bp_time_now.sample = (vn_bp_temporal_clock, now)
        renpy.retain_after_load()
        return vn_bp_temporal_clock["elapsed"]

    def vn_bp_track_frame(frame, async_handle=None):
        global vn_bp_live_frames
        vn_bp_live_frames = dict(vn_bp_live_frames, **{str(frame["id"]): dict(kind="async" if async_handle else "label", depth=len(renpy.game.contexts), until=0.0)})
        return frame

    def vn_bp_release_frame(frame):
        global vn_bp_live_frames
        if frame and str(frame.get("id")) in vn_bp_live_frames:
            vn_bp_live_frames = {key: value for key, value in vn_bp_live_frames.items() if key != str(frame["id"])}
            for handle, record in list(vn_bp_async_tasks.items()):
                if record.get("ownerFrame") == frame["id"] and vn_bp_async_active(record):
                    vn_bp_async_finish(handle, "cancelled", "callEnded")

    def vn_bp_require_frame(graph_id):
        global vn_bp_frame
        if vn_bp_frame is None or vn_bp_frame.get("graph") != graph_id:
            raise Exception("调用内任务需要本图的有效调用帧。")
        if str(vn_bp_frame.get("id")) not in vn_bp_live_frames:
            # Pre-task saves can contain a valid invocation but no lease table.
            # Adopt it copy-on-write; do not discard its locals/controls/results.
            previous = vn_bp_frame
            defaults = dict(vn_bp_async_graphs.get(graph_id, {}).get("defaults", {}))
            defaults.update(previous.get("values", {}))
            fresh = vn_bp_enter_frame(graph_id, defaults)
            vn_bp_frame = dict(previous, id=fresh["id"], graph=graph_id, values=defaults, locals=dict(previous.get("locals", {})), legacyValues=previous.get("legacyValues", "values" not in previous))
        return vn_bp_frame

    def vn_bp_leave_frame():
        vn_bp_release_frame(vn_bp_frame)

    def vn_bp_close_label_frames_since(before):
        for key, record in list(vn_bp_live_frames.items()):
            if key not in before and record.get("kind") == "label":
                vn_bp_release_frame(dict(id=int(key)))

    def vn_bp_async_after_load():
        global vn_bp_async_finished_serial
        vn_bp_async_finished_serial = max([vn_bp_async_finished_serial] + [record.get("completedOrder", record.get("serial", 0)) for record in vn_bp_async_tasks.values() if not vn_bp_async_active(record)])
        # Ren'Py restores the base script stack, not transient UI callback
        # contexts. Page tasks have their own serialized stack and survive.
        for key, record in list(vn_bp_live_frames.items()):
            if record.get("kind") == "label" and record.get("depth", 1) > len(renpy.game.contexts):
                vn_bp_release_frame(dict(id=int(key)))
        vn_bp_async_prune()

    def vn_bp_async_clear():
        global vn_bp_async_tasks, vn_bp_live_frames, vn_bp_temporal_clock, vn_bp_async_cursor
        for handle in list(vn_bp_async_tasks):
            vn_bp_async_finish(handle, "cancelled", "navigated")
        vn_bp_async_tasks = {}
        vn_bp_live_frames = {}
        vn_bp_temporal_clock = dict(elapsed=0.0)
        vn_bp_async_cursor = 0
        if "vn_ui_blueprint_clear" in globals(): vn_ui_blueprint_clear()

    config.after_load_callbacks.append(vn_bp_async_after_load)

    def vn_bp_throttle(scope, page_id, graph_id, node_id, entry, seconds):
        global vn_bp_frame, vn_ui_state_records, vn_bp_live_frames
        seconds = vn_bp_number(seconds, 0, None, "节流冷却秒数")
        if scope not in ("call", "page") or entry not in ("exec_in", "reset"):
            raise Exception("节流节点的作用域或入口无效。")
        now = vn_bp_time_now()
        if scope == "call":
            vn_bp_require_frame(graph_id)
            record = vn_bp_frame
            key = node_id
        else:
            if (vn_bp_task or {}).get("componentInstance") and vn_bp_task.get("page") != page_id:
                raise Exception("自定义组件的冷却时间只能属于挂载页面。")
            task, owner = vn_ui_state_owner(page_id)
            record = vn_ui_state_records.get(owner, {})
            key = (graph_id, node_id) + tuple(task.get("componentInstance") or ())
        values = dict(record.get("temporal", {}))
        until = values.get(key)
        output = "updated" if entry == "reset" else "blocked" if until is not None and now < until else "exec_out"
        if entry == "reset":
            values.pop(key, None)
        elif output == "exec_out":
            values[key] = now + seconds
        if scope == "call":
            vn_bp_frame = dict(vn_bp_frame, temporal=values)
            tracked = dict(vn_bp_live_frames.get(str(vn_bp_frame.get("id")), {}), until=max(list(values.values()) + [0.0]))
            vn_bp_live_frames = dict(vn_bp_live_frames, **{str(vn_bp_frame.get("id")): tracked})
        else:
            records = dict(vn_ui_state_records)
            records[owner] = dict(record, task=task, page=page_id, temporal=values)
            vn_ui_state_records = records
        renpy.retain_after_load()
        return output

    def vn_bp_async_active(record):
        return record.get("status") in ("queued", "running", "waiting")

    def vn_bp_async_owner_alive(record):
        return (not record.get("uiOwner") or vn_ui_interaction_owner(dict(owner=record["uiOwner"])) is not None) and (record.get("ownerFrame") is None or str(record["ownerFrame"]) in vn_bp_live_frames) and vn_bp_task_alive(record.get("task"))

    def vn_bp_async_put(handle, record):
        global vn_bp_async_tasks
        records = dict(vn_bp_async_tasks)
        records[handle] = dict(record, stack=list(record["stack"])) if "stack" in record else dict(record)
        vn_bp_async_tasks = records
        renpy.retain_after_load()

    def vn_bp_async_finish(handle, status, reason, outputs=None):
        global vn_ui_animations, vn_bp_async_finished_serial
        record = vn_bp_async_tasks.get(handle)
        if not record or not vn_bp_async_active(record):
            return False
        if status != "completed":
            # Sample before invalidating the owner so cancellation freezes the
            # current pose and removes only this task's still-owned resources.
            vn_ui_animation_tick(False)
        # Successful detached animations keep the same behavior as ordinary
        # non-waited animations. Cancellation keeps the task token and prunes them.
        if status == "completed":
            vn_ui_animations = {key: dict(value, task=record.get("task")) if (value.get("task") or {}).get("async") == handle else value for key, value in vn_ui_animations.items()}
        else:
            vn_ui_animations = {key: value for key, value in vn_ui_animations.items() if (value.get("task") or {}).get("async") != handle}
            vn_parameter_flush_animations()
        if "vn_ui_preset_task_end" in globals(): vn_ui_preset_task_end(handle, status == "completed", record.get("task"))
        # Mark terminal before cancelling owned children to break dependency cycles.
        vn_bp_async_finished_serial += 1
        vn_bp_async_put(handle, dict(version=1, completedOrder=vn_bp_async_finished_serial, handle=handle, serial=record["serial"], graph=record["graph"], status=status, reason=reason, outputs=dict(outputs or {}), **({"recovery": dict(record)} if reason == "unsupportedTaskVersion" else {})))
        wait = record.get("wait") or {}
        if status != "completed" and wait.get("kind") == "interaction" and record.get("version") == 1:
            child = wait.get("handle")
            if wait.get("type") in ("dialog", "confirmation") and "vn_ui_dialog_abandon" in globals(): vn_ui_dialog_abandon(child)
            elif wait.get("type") == "plan" and child in globals().get("vn_ui_click_runs", {}):
                pending = vn_ui_click_runs[child]
                if "result" not in pending: vn_ui_click_end(child, pending, "aborted", "callerClosed")
                vn_ui_click_plan_result(child, True)
        for frame in record.get("stack", []):
            vn_bp_release_frame(frame)
        vn_bp_async_trim_results()
        return True

    def vn_bp_async_cancel(handle):
        if not isinstance(handle, str):
            raise Exception("取消任务需要文字任务标识。")
        return vn_bp_async_finish(handle, "cancelled", "cancelled")

    def vn_bp_async_prune():
        global vn_bp_async_tasks
        for handle, record in list(vn_bp_async_tasks.items()):
            if vn_bp_async_active(record) and not vn_bp_async_owner_alive(record):
                vn_bp_async_finish(handle, "cancelled", "ownerClosed")
        vn_bp_async_trim_results()

    def vn_bp_async_trim_results():
        global vn_bp_async_tasks
        finished = sorted((record.get("completedOrder", record["serial"]), handle) for handle, record in vn_bp_async_tasks.items() if not vn_bp_async_active(record))
        removed = set(handle for serial, handle in finished[:-512])
        if removed:
            vn_bp_async_tasks = {key: record for key, record in vn_bp_async_tasks.items() if key not in removed}

    def vn_bp_async_result(handle, expected_graph=None):
        if not isinstance(handle, str):
            raise Exception("任务标识必须为文字。")
        record = vn_bp_async_tasks.get(handle)
        if record and vn_bp_async_active(record) and not vn_bp_async_owner_alive(record):
            vn_bp_async_finish(handle, "cancelled", "ownerClosed")
            record = vn_bp_async_tasks.get(handle)
        if not record:
            return dict(status="missing", reason="missing", outputs={})
        if expected_graph and record.get("graph") != expected_graph:
            return dict(status="failed", reason="moduleMismatch", outputs={})
        return dict(status=record["status"], reason=record.get("reason", ""), graph=record["graph"], outputs=dict(record.get("outputs", {})))

    def vn_bp_async_wait(handle, expected_graph=None):
        # Stay in one script statement. A script-level polling loop creates
        # hundreds of rollback records and evicts the preceding dialogue.
        # Task state lives in the store, so loading re-enters this function
        # with the saved handle and remaining time, without saving a stack.
        renpy.stop_skipping()
        while vn_bp_task_alive(vn_bp_task) and vn_bp_async_result(handle, expected_graph)["status"] in ("queued", "running", "waiting"):
            renpy.pause(0.02, hard=True, modal=False)

    def vn_bp_async_valid_value(kind, value):
        if kind == "uiObject" or "VnBlueprintUiTarget" in globals() and isinstance(value, VnBlueprintUiTarget):
            return "VnBlueprintUiTarget" in globals() and isinstance(value, VnBlueprintUiTarget) and (kind == "component" or kind == "uiObject" and value.kind is None)
        if kind == "boolean":
            return isinstance(value, bool)
        if kind == "number":
            return not isinstance(value, bool) and isinstance(value, (int, float)) and __import__("math").isfinite(value)
        if kind == "uiTransform" or kind == "any" and isinstance(value, dict):
            return vn_ui_interface_valid("uiTransform", value)
        if kind == "list":
            return isinstance(value, (list, tuple)) and len(value) <= 1024 and all(vn_component_typed_value("uiTransform", item) if isinstance(item, dict) else vn_bp_async_valid_value("any", item) for item in value)
        if kind == "any":
            return isinstance(value, (str, bool)) or isinstance(value, (int, float)) and __import__("math").isfinite(value)
        return kind in ("string", "asset", "scene", "character", "ui", "component", "stageObject") and isinstance(value, str)

    def vn_bp_async_inputs(graph, arguments):
        definitions = vn_bp_async_graphs[graph]["inputs"]
        result = {}
        for key, definition in definitions.items():
            value = arguments.get(key, definition.get("default"))
            kind = definition["type"]
            valid = vn_bp_async_valid_value(kind, value) or value is None and definition.get("default") is None and not definition.get("required")
            if not valid or definition.get("required") and kind in ("asset", "character", "scene", "ui", "component") and not value:
                raise Exception("任务参数类型不匹配：" + definition["name"])
            result[key] = value
        return result

    def vn_bp_async_start(scope, page_id, source_graph, node_id, graph_id, arguments, seconds=0.0, conflict="parallel", ui_callback=None):
        global vn_bp_async_serial
        if scope not in ("call", "page") or conflict not in ("parallel", "replace", "ignore"):
            raise Exception("任务生命周期或重复策略无效。")
        definition = vn_bp_async_graphs.get(graph_id)
        if not definition or (ui_callback is None and definition.get("problem")):
            raise Exception((definition or {}).get("problem") or "任务模块不存在。")
        if ui_callback is not None and ui_callback.get("entry") not in definition.get("uiEntries", ()):
            raise Exception("此按钮入口未通过可保存执行路线检查。")
        seconds = vn_bp_number(seconds, 0, None, "任务延后秒数")
        inputs = vn_bp_async_inputs(graph_id, arguments)
        if ui_callback is not None:
            task, owner_frame = dict(ui_callback["task"]), None
            owner = ("ui", ui_callback["owner"], vn_ui_interface_key(task))
        elif scope == "page":
            if (vn_bp_task or {}).get("componentInstance") and vn_bp_task.get("page") != page_id:
                raise Exception("自定义组件的后台任务不能脱离挂载页面的生命周期。")
            task, owner = vn_ui_state_owner(page_id)
            owner_frame = None
            if (vn_bp_task or {}).get("componentLeases") and task is not vn_bp_task:
                task = dict(task, componentParent={key: value for key, value in vn_bp_task.items() if key != "async"}, componentLeases=vn_bp_task["componentLeases"])
            if (vn_bp_task or {}).get("componentInstance"):
                task = dict(task, **{key: vn_bp_task[key] for key in ("componentInstance", "componentGraph", "componentLease", "componentEvent", "componentEventId", "componentFunction", "componentInputs", "stageObject") if key in vn_bp_task})
        else:
            vn_bp_require_frame(source_graph)
            task, owner_frame = vn_bp_task or vn_bp_task_create(), vn_bp_frame["id"]
            owner = ("call", owner_frame)
        # Page scope explicitly detaches from a launching task, never its page.
        task = {key: value for key, value in task.items() if key != "async"}
        group = (owner, source_graph, node_id) + tuple(task.get("componentInstance") or ())
        vn_bp_async_prune()
        previous = [(handle, record) for handle, record in vn_bp_async_tasks.items() if record.get("group") == group and vn_bp_async_active(record)]
        if previous and conflict == "ignore":
            return dict(handle=previous[-1][0], output="blocked")
        if conflict == "replace":
            for handle, record in previous:
                vn_bp_async_finish(handle, "cancelled", "replaced")
        if sum(1 for record in vn_bp_async_tasks.values() if vn_bp_async_active(record)) >= 256:
            return dict(handle="", output="blocked")
        vn_bp_async_serial += 1
        handle = "task:" + str(vn_bp_async_serial) + ":" + __import__("uuid").uuid4().hex
        record = dict(version=1, handle=handle, serial=vn_bp_async_serial, graph=graph_id, arguments=inputs, task=task, ownerFrame=owner_frame, group=group, status="queued", reason="", due=vn_bp_time_now() + seconds, stack=[], steps=0)
        if ui_callback is not None: record.update(entry=ui_callback["entry"], uiOwner=ui_callback["owner"], eventValues=dict(ui_callback.get("values") or {}))
        vn_bp_async_put(handle, record)
        renpy.restart_interaction()
        return dict(handle=handle, output="exec_out")

    def vn_bp_async_new_frame(graph_id, arguments, handle, return_node=None, entry_node=None, event_values=None):
        definition = vn_bp_async_graphs[graph_id]
        frame = vn_bp_enter_frame(graph_id, definition["defaults"], async_handle=handle)
        return dict(frame, arguments=vn_bp_async_inputs(graph_id, arguments), todo=[(entry_node or definition["entry"], "exec_in")], returnNode=return_node, **({"eventValues": dict(event_values)} if event_values is not None else {}))

    def vn_bp_async_successors(graph_id, node_id, pins):
        links = vn_bp_async_graphs[graph_id]["links"]
        return [links[node_id][pin] for pin in pins if pin in links.get(node_id, {})]

    def vn_bp_async_deadlock(handle, target):
        seen = {handle}
        while target:
            if target in seen:
                return True
            seen.add(target)
            target = (vn_bp_async_tasks.get(target, {}).get("wait") or {}).get("handle")
        return False

    def vn_bp_async_return_frames(handle, record):
        while record["stack"] and not record["stack"][-1].get("todo"):
            finished = record["stack"].pop()
            outputs = {key: finished["values"].get("vn_bp_out_" + finished["graph"] + "_" + key, definition.get("default")) for key, definition in vn_bp_async_graphs[finished["graph"]]["outputs"].items()}
            for key, value in outputs.items():
                definition = vn_bp_async_graphs[finished["graph"]]["outputs"][key]
                if not vn_bp_async_valid_value(definition["type"], value) and not (value is None and definition.get("default") is None):
                    raise Exception("任务输出类型不匹配：" + definition["name"])
            vn_bp_release_frame(finished)
            if not record["stack"]:
                vn_bp_async_put(handle, record)
                vn_bp_async_finish(handle, "completed", "completed", outputs)
                return True
            parent = record["stack"][-1]
            values = dict(parent["values"])
            for key, value in outputs.items():
                values["vn_bp_result_" + finished["returnNode"] + "_" + key] = value
            record["stack"][-1] = dict(parent, values=values)
        return False

    def vn_bp_async_step(handle, now):
        global vn_bp_frame, vn_bp_task, vn_ui_lifecycle_context
        record = vn_bp_async_tasks.get(handle)
        if not record or not vn_bp_async_active(record):
            return False
        if type(record.get("version", 1)) is not int or record.get("version", 1) != 1:
            vn_bp_async_finish(handle, "failed", "unsupportedTaskVersion")
            return True
        if record.get("uiOwner") and record["uiOwner"] != vn_ui_interaction_context_id():
            return False
        if record.get("due", 0.0) > now:
            return False
        wait = record.get("wait") or {}
        if wait.get("kind") == "time" and wait["until"] > now:
            return False
        if wait.get("kind") == "animation" and vn_ui_animation_active(wait["token"]):
            return False
        if wait.get("kind") == "story" and (globals().get("vn_story_jobs", {}).get(wait["handle"]) or {}).get("status") != "returned":
            if wait["handle"] in globals().get("vn_story_jobs", {}): return False
            vn_bp_async_finish(handle, "cancelled", "storyEnded")
            return True
        if wait.get("kind") == "story": vn_story_take(wait["handle"])
        if wait.get("kind") == "task" and vn_bp_async_result(wait["handle"], wait.get("graph"))["status"] in ("queued", "running", "waiting"):
            return False
        if wait.get("kind") == "confirm" and "completion" not in wait:
            return False
        if wait.get("kind") == "interaction":
            if not vn_bp_async_owner_alive(record):
                vn_bp_async_finish(handle, "cancelled", "ownerClosed")
                return True
            result_for = vn_ui_dialog_result if wait["type"] in ("dialog", "confirmation") else vn_ui_click_plan_result
            if result_for(wait["handle"]) is None: return False
        record = dict(record, status="running", wait=None, stack=list(record["stack"]), steps=record["steps"] + 1)
        if record["steps"] > 100000:
            vn_bp_async_finish(handle, "failed", "stepLimit")
            return True
        previous_frame, previous_task = vn_bp_frame, vn_bp_task
        previous_lifecycle = globals().get("vn_ui_lifecycle_context")
        try:
            vn_ui_lifecycle_context = record.get("lifecycle")
            if not record["stack"]:
                record["stack"].append(vn_bp_async_new_frame(record["graph"], record["arguments"], handle, entry_node=record.get("entry"), event_values=record.get("eventValues")))
            vn_bp_async_put(handle, record)
            if vn_bp_async_return_frames(handle, record):
                return True
            frame = dict(record["stack"][-1])
            todo = list(frame.get("todo", []))
            node_id, entry = todo.pop(0)
            vn_bp_frame = dict(frame, todo=todo)
            vn_bp_task = dict(record["task"], **{"async": handle})
            # Publish before helpers create/cancel children. The frame itself is
            # then copied back; callbacks never retain an unserializable generator.
            vn_bp_async_put(handle, record)
            if wait.get("kind") == "interaction" and entry == "__interaction":
                result = result_for(wait["handle"], consume=True)
                if wait["type"] in ("dialog", "confirmation") and result["reason"] not in ("completed", "cancelled"):
                    vn_bp_async_finish(handle, "cancelled", result["reason"])
                    return True
                if wait["type"] == "confirmation":
                    result = vn_bp_confirmation_result(result)
                    for key, default in wait["defaults"].items():
                        vn_bp_capture_local("vn_bp_page_out_" + key + "_" + node_id, result["outputs"].get(key, default))
                    command = ("next", ["yes" if result["confirmed"] else "no"])
                else:
                    for key in wait["outputs"]:
                        vn_bp_capture_local("vn_bp_interaction_out_" + key + "_" + node_id, result["outputs"].get(key))
                if wait["type"] == "dialog":
                    vn_bp_capture_local("vn_bp_interaction_actionId_" + node_id, result.get("actionId") or "")
                    vn_bp_capture_local("vn_bp_interaction_reason_" + node_id, result["reason"])
                    command = ("next", ["exec_out"])
                elif wait["type"] == "plan":
                    command = ("next", ["exec_out" if result["status"] == "completed" else "aborted"])
            elif wait.get("kind") == "confirm" and entry == "__confirm":
                result = wait["completion"]
                for key, default in wait["defaults"].items():
                    vn_bp_capture_local("vn_bp_page_out_" + key + "_" + node_id, result["outputs"].get(key, default))
                command = ("next", ["yes" if result["confirmed"] else "no"])
            else:
                command = vn_bp_async_steps[(frame["graph"], node_id)](entry)
            record["steps"] = max(record["steps"], vn_bp_async_tasks.get(handle, {}).get("steps", 0))
            frame = dict(vn_bp_frame)
            if not vn_bp_async_active(vn_bp_async_tasks.get(handle, {})):
                return True
            op = command[0]
            todo = list(frame.get("todo", []))
            if op == "return":
                todo = []
            elif op == "walk":
                todo = list(command[1]) + todo
            elif op in ("next", "time", "animation", "call", "story"):
                todo = vn_bp_async_successors(frame["graph"], node_id, command[1]) + todo
            elif op == "interaction":
                todo = [(node_id, "__interaction")] + todo
                record = dict(record, status="waiting", wait=dict(kind="interaction", type=command[1], handle=command[2], outputs=command[3]))
            elif op == "confirm":
                if record.get("uiOwner"):
                    page = vn_ui_confirmation_target(command[2])
                    inputs = vn_ui_confirmation_supplied(page, command[1], command[3]) if "vn_ui_confirmation_supplied" in globals() else dict(dict(message=str(command[1])), **command[3])
                    child = vn_ui_dialog_begin(page, inputs, vn_bp_task, command[1], confirmation=True)
                    todo = [(node_id, "__interaction")] + todo
                    record = dict(record, status="waiting", wait=dict(kind="interaction", type="confirmation", handle=child, defaults=command[4]))
                else:
                    todo = [(node_id, "__confirm")] + todo
                    record = dict(record, status="waiting", wait=dict(kind="confirm", ticket=__import__("uuid").uuid4().hex, message=command[1], page=command[2], inputs=command[3], defaults=command[4]))
            elif op == "await":
                result = vn_bp_async_result(command[1], command[2])
                if result["status"] in ("queued", "running", "waiting"):
                    if vn_bp_async_deadlock(handle, command[1]):
                        vn_bp_async_finish(handle, "failed", "dependencyCycle")
                        return True
                    todo = [(node_id, "__resume")] + todo
                    record = dict(record, status="waiting", wait=dict(kind="task", handle=command[1], graph=command[2]))
                else:
                    values = dict(frame["values"])
                    values["vn_bp_task_reason_" + node_id] = result["reason"]
                    for key, definition in vn_bp_async_graphs.get(command[2], {}).get("outputs", {}).items():
                        values["vn_bp_result_" + node_id + "_" + key] = result["outputs"].get(key, definition.get("default")) if result["status"] == "completed" else definition.get("default")
                    frame = dict(frame, values=values)
                    todo = vn_bp_async_successors(frame["graph"], node_id, [result["status"]]) + todo
            else:
                raise Exception("任务操作无法识别。")
            frame = dict(frame, todo=todo)
            record["stack"][-1] = frame
            if op == "time":
                record = dict(record, status="waiting", wait=dict(kind="time", until=now + vn_bp_number(command[2], 0, None, "任务等待秒数")))
            elif op == "story":
                record = dict(record, status="waiting", wait=dict(kind="story", handle=command[2]))
            elif op == "animation":
                record = dict(record, status="waiting", wait=dict(kind="animation", token=command[2]))
            elif op == "call":
                if len(record["stack"]) >= 16:
                    raise Exception("任务调用超过 16 层。")
                record["stack"].append(vn_bp_async_new_frame(command[2], command[3], handle, node_id))
            # A wait at the end of a module must finish only after its deadline.
            if record["status"] != "waiting":
                if vn_bp_async_return_frames(handle, record):
                    return True
            vn_bp_async_put(handle, record)
            return True
        except renpy.game.FullRestartException:
            raise
        except Exception as error:
            vn_bp_async_finish(handle, "failed", str(error)[:1000])
            return True
        finally:
            vn_bp_frame, vn_bp_task = previous_frame, previous_task
            vn_ui_lifecycle_context = previous_lifecycle

    def vn_bp_async_needs_tick():
        now = vn_bp_temporal_clock.get("elapsed", 0.0)
        return bool(globals().get("vn_ui_blueprint_callbacks")) or any(vn_bp_async_active(record) for record in vn_bp_async_tasks.values()) or any(record.get("until", 0.0) > now for record in vn_bp_live_frames.values()) or any(until > now for record in vn_ui_state_records.values() for until in record.get("temporal", {}).values())

    def vn_bp_async_confirm_pending():
        if getattr(vn_bp_async_confirm_pending, "presenting", False) or renpy.get_screen("confirm"):
            return
        for handle, record in sorted(vn_bp_async_tasks.items(), key=lambda item: item[1]["serial"]):
            wait = record.get("wait") or {}
            if wait.get("kind") != "confirm" or "completion" in wait or not vn_bp_async_owner_alive(record):
                continue
            vn_bp_async_confirm_pending.presenting = True
            try:
                result = renpy.call_in_new_context("vn_bp_async_confirmation", wait["message"], wait["page"], wait["inputs"], dict(record["task"], **{"async": handle}), _clear_layers=False)
                current = vn_bp_async_tasks.get(handle, {})
                if (current.get("wait") or {}).get("ticket") == wait["ticket"] and vn_bp_async_owner_alive(current):
                    vn_bp_async_put(handle, dict(current, wait=dict(wait, completion=vn_bp_confirmation_result(result))))
                    renpy.restart_interaction()
            except renpy.game.FullRestartException:
                raise
            except Exception as error:
                vn_bp_async_finish(handle, "failed", str(error)[:1000])
            finally:
                vn_bp_async_confirm_pending.presenting = False
            return

    def vn_bp_async_tick():
        global vn_bp_async_cursor
        if getattr(vn_bp_async_tick, "busy", False):
            return
        vn_bp_async_tick.busy = True
        try:
            before = vn_bp_async_tasks
            now = vn_bp_time_now()
            vn_bp_async_prune()
            budget = 64
            while budget:
                records = sorted((record["serial"], handle) for handle, record in vn_bp_async_tasks.items() if vn_bp_async_active(record))
                records = [item for item in records if item[0] > vn_bp_async_cursor] + [item for item in records if item[0] <= vn_bp_async_cursor]
                progressed = False
                for serial, handle in records:
                    if vn_bp_async_step(handle, now):
                        vn_bp_async_cursor = serial
                        progressed = True
                        budget -= 1
                        if not budget:
                            break
                if not progressed:
                    break
            vn_bp_async_prune()
            if vn_bp_async_tasks is not before:
                renpy.restart_interaction()
        finally:
            vn_bp_async_tick.busy = False
        vn_bp_async_confirm_pending()

label vn_bp_async_confirmation(_vn_confirm_message, _vn_confirm_page, _vn_confirm_inputs, vn_bp_task, vn_bp_wait=None):
    call vn_confirm_prompt(_vn_confirm_message, _vn_confirm_page, _vn_confirm_inputs) from vn_bp_async_confirmation_result
    return _return
`;
