import type { Project } from '../core/model';
import { pythonBlockLiteral } from './literals';
import { usesAuthoredDialogInterface } from '../core/ui-dialog-contract';

export function createUiDataDialogRuntime(project: Project): string {
  const actions = Object.fromEntries(Object.entries(project.ui.pageInterfaces ?? {}).filter(([, page]) => page.dialogActions?.length).map(([id, page]) => [id, page.dialogActions]));
  const authored = Object.values(project.ui.pageInterfaces ?? {}).some(usesAuthoredDialogInterface);
  return `default vn_ui_dialog_requests = {}
default vn_ui_click_runs = {}

init python:
    vn_ui_dialog_actions = ${pythonBlockLiteral(actions, 1)}

    def vn_ui_interaction_copy(value, depth=0):
        import builtins, math
        if depth > 12: raise ValueError("交互数据嵌套过深。")
        if value is None or isinstance(value, (str, bool)): return value
        if isinstance(value, (int, float)) and math.isfinite(value): return value
        if isinstance(value, (builtins.list, builtins.tuple)) and len(value) <= 1024: return [vn_ui_interaction_copy(item, depth + 1) for item in value]
        if isinstance(value, builtins.dict) and len(value) <= 512 and all(isinstance(key, str) and key not in ("constructor", "prototype", "__proto__") for key in value):
            return {key: vn_ui_interaction_copy(item, depth + 1) for key, item in value.items()}
        raise ValueError("交互输入或结果必须是可保存的纯数据。")

    def vn_ui_interaction_context_id(context=None):
        context = renpy.context() if context is None else context
        identity = getattr(context, "vn_interaction_owner", None)
        if identity is None:
            identity = __import__("uuid").uuid4().hex
            context.vn_interaction_owner = identity
        return identity

    def vn_ui_interaction_key_tuple(value):
        import builtins
        return tuple(vn_ui_interaction_key_tuple(item) for item in value) if isinstance(value, (builtins.list, builtins.tuple)) else value

    def vn_ui_interaction_lease(task, depth=0):
        if depth > 12: raise ValueError("交互调用来源过深。")
        task = task or {}
        lease = {key: vn_ui_interaction_copy(task[key]) for key in ("componentLeases", "componentInstance", "componentGraph", "componentLease", "buttonId", "buttonEvent", "stageObject", "async", "componentInputs", "componentEvent", "componentEventId", "componentFunction") if task.get(key) is not None}
        if task.get("page"): lease["key"] = list(vn_ui_interface_key(task))
        if task.get("flow"): lease["flowToken"] = task["flow"].get("token")
        if task.get("componentParent"): lease["parent"] = vn_ui_interaction_lease(task["componentParent"], depth + 1)
        return lease

    def vn_ui_interaction_task(lease):
        lease = lease or {}
        base = {}
        if "key" in lease:
            record = vn_ui_interface_records.get(vn_ui_interaction_key_tuple(lease["key"]))
            if not record or record.get("closing"): return None
            base = dict(record["task"])
        if "flowToken" in lease:
            flow = base.get("flow") or vn_flow_active_step
            if not flow or flow.get("token") != lease["flowToken"] or flow.get("cancelled"): return None
            base["flow"] = flow
        for key in ("componentLeases", "componentInstance", "componentGraph", "componentLease", "buttonId", "buttonEvent", "stageObject", "async", "componentInputs", "componentEvent", "componentEventId", "componentFunction"):
            if key in lease: base[key] = vn_ui_interaction_key_tuple(lease[key]) if key in ("componentLeases", "componentLease", "componentInstance", "buttonEvent") else lease[key]
        if "parent" in lease:
            base["componentParent"] = vn_ui_interaction_task(lease["parent"])
            if base["componentParent"] is None: return None
        return base if vn_bp_task_alive(base) else None

    def vn_ui_interaction_owner(record):
        return next((context.info for context in renpy.game.contexts if getattr(context.info, "vn_interaction_owner", None) == record["owner"]), None)

    def vn_ui_dialog_role(page_id, role):
        actions = vn_ui_dialog_actions.get(page_id, ())
        return next((entry["id"] for entry in actions if entry.get("role") == role), "confirm" if role == "accept" else "cancel")

    def vn_ui_dialog_declared(page_id, action_id):
        actions = vn_ui_dialog_actions.get(page_id, ())
        return any(entry["id"] == action_id for entry in actions) if actions else action_id in ("confirm", "cancel")

    def vn_ui_dialog_screen(record):
        context = vn_ui_interaction_owner(record)
        if context is not renpy.context(): return None
        return renpy.get_screen(record["handle"], layer="screens", tag_only=True)

    def vn_ui_dialog_show(record):
${authored ? `        message_input = vn_ui_confirmation_message_input(record["page"])
        port = vn_ui_interface_definition(record["page"])["inputs"].get(message_input, {})
        message = record["inputs"].get(message_input, "") if port.get("type") == "string" else record.get("prompt", "")` : `        port = vn_ui_interface_definition(record["page"])["inputs"].get("message", {})
        message = record["inputs"].get("message", "") if port.get("type") == "string" else record.get("prompt", "")`}
        renpy.show_screen("confirm", message=message, yes_action=None, no_action=None,
            page_id=record["page"], inputs=record["inputs"], _tag=record["handle"], _layer="screens", _zorder=201 + record["depth"])
        if record.get("token") is not None:
            screen = vn_ui_dialog_screen(record)
            screen.scope["_vn_confirmation_page"] = record["page"]
            screen.scope["_vn_native_page_tokens"] = {record["page"]: record["token"]}

    def vn_ui_dialog_begin(page_id, inputs, task=None, prompt="", confirmation=False):
        global vn_ui_dialog_requests
        page = vn_ui_confirmation_target(page_id)
        task = vn_bp_task if task is None else task
        supplied = vn_ui_interaction_copy(inputs or {})
        definition = vn_ui_interface_definition(page, confirmation)
        if any(name not in definition["inputs"] for name in supplied): raise ValueError("弹窗参数未在目标页声明。")
        supplied = vn_ui_interface_inputs(page, supplied, confirmation=confirmation)
        owner = vn_ui_interaction_context_id()
        opened = [item for item in vn_ui_dialog_requests.values() if item.get("owner") == owner and item.get("completion") is None]
        if len(opened) >= 16: raise ValueError("同一上下文最多嵌套 16 个弹窗。")
        handle = "vn_data_dialog_" + __import__("uuid").uuid4().hex
        item = dict(version=1, handle=handle, owner=owner, depth=max([entry["depth"] for entry in opened] + [-1]) + 1, page=page, inputs=supplied, lease=vn_ui_interaction_lease(task), token=None)
        if confirmation: item["confirmation"] = True
        if prompt: item["prompt"] = prompt
        if not vn_bp_task_alive(task) or vn_ui_interaction_task(item["lease"]) is None: item["completion"] = dict(actionId="", reason="parentClosed", outputs={})
        vn_ui_dialog_requests = dict(vn_ui_dialog_requests, **{handle: item})
        if "completion" not in item: vn_ui_dialog_show(item)
        renpy.retain_after_load()
        renpy.restart_interaction()
        return handle

    def vn_ui_dialog_attached(handle, token):
        global vn_ui_dialog_requests
        record = vn_ui_dialog_requests[handle]
        vn_ui_dialog_requests = dict(vn_ui_dialog_requests, **{handle: dict(record, token=token)})
        renpy.retain_after_load()

    def vn_ui_dialog_source_alive(handle):
        record = vn_ui_dialog_requests.get(handle)
        return bool(record and not record.get("abandoned") and vn_ui_interaction_task(record["lease"]) is not None)

    def vn_ui_dialog_abandon(handle):
        global vn_ui_dialog_requests
        item = vn_ui_dialog_requests.get(handle)
        if not item: return
        owner = vn_ui_interaction_owner(item)
        if "completion" not in item and (item.get("token") in vn_ui_native_page_sessions or owner is not None and owner is not renpy.context()):
            vn_ui_dialog_requests = dict(vn_ui_dialog_requests, **{handle: dict(item, abandoned=True)})
        else:
            if vn_ui_interaction_owner(item) is renpy.context() and vn_ui_dialog_screen(item): renpy.hide_screen(handle)
            vn_ui_dialog_requests = {key: value for key, value in vn_ui_dialog_requests.items() if key != handle}
        renpy.retain_after_load()

    def vn_ui_dialog_completed(session, completion):
        global vn_ui_dialog_requests
        handle = session.get("dialogTicket")
        record = vn_ui_dialog_requests.get(handle)
        if not record or "completion" in record or record.get("token") != session["token"]: return
        reason = completion.get("reason", "navigated")
        result = dict(reason=reason, actionId=completion.get("actionId", "") if reason in ("completed", "cancelled") else "", outputs=vn_ui_interaction_copy(completion.get("outputs", {})))
        if record.get("confirmation"):
            result["confirmed"] = bool(completion.get("confirmed", reason == "completed" and result["actionId"] == vn_ui_dialog_role(record["page"], "accept")))
            if "confirmationOutput" in completion: result["confirmationOutput"] = completion["confirmationOutput"]
        if record.get("abandoned"): vn_ui_dialog_requests = {key: entry for key, entry in vn_ui_dialog_requests.items() if key != handle}
        else: vn_ui_dialog_requests = dict(vn_ui_dialog_requests, **{handle: dict(record, completion=result)})
        renpy.retain_after_load()

    def vn_ui_dialog_result(handle, consume=False):
        global vn_ui_dialog_requests
        record = vn_ui_dialog_requests.get(handle)
        if not record: return dict(actionId="", reason="navigated", outputs={})
        if record.get("version") != 1 or vn_ui_interaction_task(record.get("lease")) is None or vn_ui_interaction_owner(record) is None:
            result = dict(actionId="", reason="parentClosed", outputs={})
        else: result = record.get("completion")
        if result is None: return None
        if consume and record.get("completion") is None:
            vn_ui_dialog_abandon(handle)
        elif consume:
            vn_ui_dialog_requests = {key: entry for key, entry in vn_ui_dialog_requests.items() if key != handle}
            renpy.retain_after_load()
        return vn_ui_interaction_copy(result)

    def vn_ui_dialog_finish(page_id, action_id, outputs=None, task=None):
        vn_ui_confirmation_target(page_id)
        task = vn_bp_task if task is None else task
        if not task or task.get("page") != page_id or not vn_bp_task_alive(task): return False
        record = vn_ui_interface_records.get(vn_ui_interface_key(task))
        if not record or record.get("closing") or record.get("closeRequest") or record.get("dialogProposed"): return False
        if not vn_ui_dialog_declared(page_id, action_id): raise ValueError("弹窗结果未声明：" + str(action_id))
        reason = "cancelled" if action_id == vn_ui_dialog_role(page_id, "cancel") else "completed"
        supplied = vn_ui_interaction_copy(outputs or {})
        definition = vn_ui_interface_definition(page_id, record.get("confirmation", False) and not record.get("dataDialog"))
        if any(name not in definition["outputs"] or not vn_ui_interface_valid(definition["outputs"][name]["type"], value) for name, value in supplied.items()): raise ValueError("弹窗返回值未声明或类型不匹配。")
        vn_ui_interface_store(record["key"], dict(record, dialogProposed=dict(actionId=action_id)))
        try:
            return vn_ui_close_page(page_id, "", reason, outputs=supplied, page_task=task)
        finally:
            current = vn_ui_interface_records.get(record["key"])
            if current and current.get("dialogProposed"): vn_ui_interface_store(record["key"], dict(current, dialogProposed=None))

    def vn_ui_interaction_wait(kind, handle):
        get = vn_ui_dialog_result if kind == "dialog" else vn_ui_click_plan_result
        while True:
            result = get(handle, True)
            if result is not None: return result
            renpy.pause(.02, hard=True, modal=False)

    def vn_ui_dialog_restore():
        if not renpy.game.after_rollback: return
        for item in sorted(vn_ui_dialog_requests.values(), key=lambda row: row.get("depth", 0)):
            if item.get("version") == 1 and "completion" not in item and not item.get("abandoned") and vn_ui_interaction_owner(item) is renpy.context() and not vn_ui_dialog_screen(item) and vn_ui_interaction_task(item["lease"]) is not None:
                vn_ui_dialog_show(item)

    config.start_interact_callbacks.insert(0, vn_ui_dialog_restore)

    def vn_ui_interaction_prune_contexts():
        global vn_ui_dialog_requests, vn_ui_click_runs
        if not vn_ui_dialog_requests and not vn_ui_click_runs: return
        owners = {getattr(context.info, "vn_interaction_owner", None) for context in renpy.game.contexts}
        expired = [handle for handle, item in vn_ui_click_runs.items() if item.get("owner") not in owners]
        for handle in expired:
            run = vn_ui_click_runs.get(handle)
            if run and run.get("version") == 1 and "result" not in run: vn_ui_click_end(handle, run, "aborted", "ownerClosed")
        if expired: vn_ui_click_runs = {key: item for key, item in vn_ui_click_runs.items() if key not in expired}
        stale = [handle for handle, item in vn_ui_dialog_requests.items() if item.get("owner") not in owners]
        if stale: vn_ui_dialog_requests = {key: item for key, item in vn_ui_dialog_requests.items() if key not in stale}
        if not renpy.game.after_rollback:
            for handle, item in list(vn_ui_dialog_requests.items()):
                if item.get("version") != 1 or "completion" in item or vn_ui_interaction_owner(item) is not renpy.context() or vn_ui_dialog_screen(item): continue
                if item.get("abandoned"): vn_ui_dialog_requests.pop(handle, None)
                else: vn_ui_dialog_requests[handle] = dict(item, completion=dict(actionId="", reason="navigated", outputs={}))
                renpy.retain_after_load()
        if expired or stale: renpy.retain_after_load()

    config.interact_callbacks.append(vn_ui_interaction_prune_contexts)

    def vn_ui_system_slot_context(key, message, yes):
        context = dict(operation=key, message=renpy.translation.translate_string(message))
        if key not in ("overwriteSave", "loadSave", "deleteSave"): return context
        name, page, raw = yes.name, str(yes.page if yes.page is not None else FileCurrentPage()), bool(yes.slot)
        display = str(name)
        try: actual_page = str(int(page) + persistent._file_folder * config.file_pages_per_folder)
        except (ValueError, TypeError): actual_page = page
        physical = display if raw else None
        if physical is None and config.linear_saves_page_size is not None:
            try: physical = str((int(actual_page) - 1) * config.linear_saves_page_size + int(name))
            except (ValueError, TypeError): pass
        if physical is None: physical = config.file_slotname_callback(actual_page, display) if config.file_slotname_callback is not None else actual_page + "-" + display
        slot_page, separator, index = display.rpartition("-") if raw else (page, "-", display)
        context.update(slot=physical, slotName=display, slotPage=slot_page if separator else page,
            slotOccupied=bool(FileLoadable(name, page=page, slot=raw)), slotTime=FileTime(name, format="%Y-%m-%d %H:%M", empty="", page=page, slot=raw), slotTitle=FileSaveName(name, empty="", page=page, slot=raw))
        if index.isascii() and index.isdecimal(): context["slotIndex"] = int(index)
        return context

    def vn_ui_system_dialog_request(key, route, message, yes, task):
        if route.get("enabled") is False: return None
        page = vn_ui_confirmation_target(route.get("pageId"))
        system = vn_ui_system_slot_context(key, message, yes)
        ctx = dict(system=system)
        if route.get("when"):
            ask = vn_ui_value_stack(route["when"], ctx)
            if not isinstance(ask, bool): raise ValueError("系统询问条件必须是开关。")
            if not ask: return None
        supplied = vn_ui_value_stack_inputs(route["inputs"], ctx) if route.get("inputs") else {}
        prompt = route.get("message") or ""
        prompt = prompt if prompt.strip() else system["message"]
${authored ? `        message_input = vn_ui_confirmation_message_input(page)
        if message_input and vn_ui_interface_definition(page)["inputs"].get(message_input, {}).get("type") == "string":
            supplied.setdefault(message_input, prompt)` : `        if vn_ui_interface_definition(page)["inputs"].get("message", {}).get("type") == "string":
            supplied.setdefault("message", prompt)`}
        accepted = route.get("acceptActionId") or vn_ui_dialog_role(page, "accept")
        if not vn_ui_dialog_declared(page, accepted) or accepted == vn_ui_dialog_role(page, "cancel"): raise ValueError("系统操作指定的放行结果无效。")
        return dict(handle=vn_ui_dialog_begin(page, supplied, task, prompt), accepted=accepted)

    def vn_ui_system_dialog(key, route, message, yes, no):
        try:
            task = vn_bp_task
            menu = vn_ui_native_current_menu()
            if menu: task = (vn_ui_interface_records.get(("native", menu["page"], menu["token"])) or {}).get("task")
            if not task or not task.get("page"): task = (vn_ui_interface_records.get(vn_ui_lifecycle_focus_key()) or {}).get("task") or task
            request = vn_ui_system_dialog_request(key, route, message, yes, task)
            if request is None: return renpy.run(yes)
            handle, accepted = request["handle"], request["accepted"]
            renpy.show_screen("vn_ui_system_resume", handle, accepted, yes, no, _tag="vn_system_" + handle)
            renpy.restart_interaction()
        except Exception as error:
            renpy.log("VNS 系统操作没有执行：" + str(error))
            renpy.notify("系统操作没有执行：" + str(error))

    def vn_ui_system_complete(handle, accepted, yes, no):
        result = vn_ui_dialog_result(handle, True)
        if result is None: return
        renpy.hide_screen("vn_system_" + handle)
        renpy.restart_interaction()
        if result["reason"] not in ("completed", "cancelled"): return
        return renpy.run(yes if result["reason"] == "completed" and result["actionId"] == accepted else no)

screen vn_ui_system_resume(handle, accepted, yes, no):
    zorder 199
    timer .02 repeat True action Function(vn_ui_system_complete, handle, accepted, yes, no, _update_screens=False)
`;
}
