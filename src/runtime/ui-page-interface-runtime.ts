import type { Project } from '../core/model';
import { uiPages } from '../core/ui-pages';
import { uiPageLifecycleHandlers } from '../core/ui-logic';
import { uiPageLifecyclePhases, uiPageInterface, uiPageParameterDefault, uiPageClosedOperations } from '../core/ui-page-interface';
import { confirmationPageInterface, isConfirmationPage } from '../core/ui-confirmation';
import { uiTransformFields } from '../core/ui-transform-value';
import type { UiPageInterface } from '../core/model';
import { pythonBlockLiteral, pythonLiteral } from './literals';
import { usesUiAnimationPresets } from './ui-animation-preset-runtime';
import { pageSupportsSystemRole } from '../core/ui-system-presenters';
import { usesAuthoredDialogInterface } from '../core/ui-dialog-contract';

/** Saved records share the existing page-token owner; callbacks are not a second state scope. */
export function createUiPageInterfaceRuntime(project: Project): string {
  const presets = usesUiAnimationPresets(project);
  const authored = Object.values(project.ui.pageInterfaces ?? {}).some(usesAuthoredDialogInterface);
  const pages = uiPages(project);
  const metadata = (definition: UiPageInterface | undefined) => {
    const parameters = (direction: 'inputs' | 'outputs') => Object.fromEntries((definition?.[direction] ?? []).map(parameter => [parameter.id, { type: parameter.dataType, name: parameter.name, required: parameter.required, hasDefault: parameter.defaultValue !== undefined, initial: uiPageParameterDefault(parameter) }]));
    return { version: definition?.version ?? 1, declared: !!definition, inputs: parameters('inputs'), outputs: parameters('outputs') };
  };
  const definitions = Object.fromEntries(pages.map(page => [page.id, metadata(uiPageInterface(project, page.id))]));
  const confirmations = Object.fromEntries(pages.filter(page => isConfirmationPage(project, page.id) || pageSupportsSystemRole(project, page.id, 'messageBox')).map(page => [page.id, metadata(confirmationPageInterface(project, page.id))]));
  const handlers = Object.fromEntries(pages.map(page => [page.id, Object.fromEntries(Object.keys(uiPageLifecyclePhases).map(phase => [phase, uiPageLifecycleHandlers(project, page.id, phase)]))]));
  return `default vn_ui_interface_records = {}
default vn_ui_interface_recovery = {}
default vn_ui_lifecycle_failures = []
default vn_ui_lifecycle_context = None
default vn_ui_native_open_request = None
default vn_ui_last_page_completion = {}

init python:
    vn_ui_interfaces = ${pythonBlockLiteral(definitions, 1)}
    vn_ui_confirmation_interfaces = ${pythonBlockLiteral(confirmations, 1)}
    vn_ui_lifecycle_handlers = ${pythonLiteral(handlers)}
    vn_ui_transform_fields = frozenset(${pythonLiteral(uiTransformFields)})
    vn_ui_interface_story_ids = frozenset(${pythonLiteral(project.nodes.filter(node => node.kind === 'passage').map(node => node.id))})

    def vn_ui_interface_definition(page_id, confirmation=False):
        definition = (vn_ui_confirmation_interfaces if confirmation else vn_ui_interfaces).get(page_id)
        if definition is None or definition.get("version") != 1:
            raise Exception("页面接口不存在或版本不受支持，请在编辑器中修复。")
        return definition

    def vn_ui_interface_finite(value):
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            return False
        try:
            return __import__("math").isfinite(value)
        except OverflowError:
            return False

    def vn_ui_transform_valid(value):
        import builtins
        if not isinstance(value, builtins.dict) or not vn_ui_transform_fields.issuperset(value):
            return False
        for field, number in value.items():
            if not vn_ui_interface_finite(number):
                return False
            if field in ("width", "height") and number < 0 or field in ("anchorX", "anchorY", "pivotX", "pivotY", "opacity") and not 0 <= number <= 1:
                return False
        return True

    def vn_ui_interface_valid(kind, value):
        if kind == "uiTransform":
            return vn_ui_transform_valid(value)
        if kind == "story":
            return isinstance(value, str) and (value == "" or value in vn_ui_interface_story_ids)
        return isinstance(value, bool) if kind == "boolean" else vn_ui_interface_finite(value) if kind == "number" else isinstance(value, str)

    def vn_ui_interface_copy(value):
        import builtins
        return dict(value) if isinstance(value, builtins.dict) else value

    def vn_ui_interface_copy_values(values):
        return {name: vn_ui_interface_copy(value) for name, value in values.items()}

    def vn_ui_interface_check(page_id, contract_id):
        actual = vn_ui_interface_definition(page_id)
        expected = vn_ui_interface_definition(contract_id or page_id)
        for direction in ("inputs", "outputs"):
            for name, parameter in expected[direction].items():
                if actual[direction].get(name, {}).get("type") != parameter["type"]:
                    raise Exception("实际页面的输入或结果与蓝图声明接口不兼容：" + parameter["name"])
        return page_id

    def vn_ui_interface_inputs(page_id, supplied=None, system=False, confirmation=False):
        definition = vn_ui_interface_definition(page_id, confirmation)
        supplied = dict(supplied or {})
        if not definition.get("declared"):
            return vn_ui_interface_copy_values(supplied)
        values = {}
        for name, parameter in definition["inputs"].items():
            if name not in supplied and parameter["required"] and not parameter["hasDefault"]:
                raise Exception("缺少页面输入：" + parameter["name"] + ("；系统打开需要接口默认值。" if system else ""))
            value = supplied.get(name, parameter["initial"])
            if not vn_ui_interface_valid(parameter["type"], value):
                raise Exception("页面输入类型不匹配：" + parameter["name"])
            values[name] = vn_ui_interface_copy(value)
        if any(name not in definition["inputs"] for name in supplied):
            raise Exception("页面输入定义已不存在。")
        return values

    def vn_ui_interface_key(task):
        if task.get("gameRuntime"): return ("game", task["page"], task["pageToken"])
        if task.get("native"):
            return ("native", task["page"], task["native"]["token"])
        if task.get("minigame") is not None:
            return ("legacy", task["page"]) + tuple(task["minigame"])
        return ("page", task["page"], task.get("pageToken"))

    def vn_ui_interface_store(key, record):
        global vn_ui_interface_records
        vn_ui_interface_records = dict(vn_ui_interface_records)
        vn_ui_interface_records[key] = record
        renpy.retain_after_load()
        return record

    def vn_ui_interface_prepare(page_id, inputs=None, system=False, task=None, confirmation=False, data_dialog=False):
        task = task or vn_bp_task_create(page_id)
        key = vn_ui_interface_key(task)
        confirmation = confirmation or bool((task.get("native") or {}).get("confirmation"))
        definition = vn_ui_interface_definition(page_id, confirmation and not data_dialog)
        record = dict(version=1, page=page_id, key=key, task=task, inputs=vn_ui_interface_inputs(page_id, inputs, system, confirmation and not data_dialog), outputs={name: vn_ui_interface_copy(parameter["initial"]) for name, parameter in definition["outputs"].items()}, created=False, createdDone=False, focused=False, requestSerial=0)
        if confirmation: record["confirmation"] = True
        if data_dialog: record["dataDialog"] = True
        return vn_ui_interface_store(key, record)

    def vn_ui_interface_record(page_id, readonly=False, task=None):
        context = vn_ui_lifecycle_context or {}
        if context.get("phase") == "closed" and context.get("page") == page_id:
            if not readonly:
                raise Exception("关闭完成通知中的页面已经释放；不能写入或取得重新打开的同名实例。")
            return context["snapshot"]
        if task is None:
            task, key = vn_ui_state_owner(page_id)
        else:
            if task.get("page") != page_id or not vn_bp_task_alive(task): raise Exception("页面实例已关闭。")
            key = vn_ui_interface_key(task)
        record = vn_ui_interface_records.get(key)
        if key in vn_ui_interface_recovery:
            raise Exception("存档中的页面接口记录版本不受支持；原记录已隔离保留，请退出页面后重新打开。")
        if record is None:
            raise Exception("页面实例缺少接口状态，请重新开始游戏。")
        if record.get("version") != 1:
            raise Exception("存档中的页面接口记录版本不受支持。")
        return record

    def vn_ui_interface_parameter(page_id, direction, name, expected_type=None, confirmation=False):
        parameter = vn_ui_interface_definition(page_id, confirmation)[direction].get(name)
        if parameter is None or expected_type is not None and parameter["type"] != expected_type:
            raise Exception("页面参数已删除或类型与蓝图声明不兼容。")
        return parameter

    def vn_ui_interface_get(page_id, direction, name, expected_type=None):
        record = vn_ui_interface_record(page_id, True)
        parameter = vn_ui_interface_parameter(page_id, direction, name, expected_type, record.get("confirmation", False) and not record.get("dataDialog"))
        value = record[direction].get(name, parameter["initial"])
        # Older saved values of a changed type use the newly declared default.
        return vn_ui_interface_copy(value if vn_ui_interface_valid(parameter["type"], value) else parameter["initial"])

    def vn_ui_interface_live_transform(page_id, name, owner=None):
        definition = vn_ui_interfaces.get(page_id, {})
        parameter = definition.get("inputs", {}).get(name, {})
        if definition.get("version") != 1 or parameter.get("type") != "uiTransform":
            return None
        key = vn_ui_controller_page_key(page_id) if owner is None else owner
        record = vn_ui_interface_records.get(key) if key and key[1] == page_id else None
        value = record.get("inputs", {}).get(name) if record and record.get("version") == 1 and key not in vn_ui_interface_recovery else None
        return value if vn_ui_transform_valid(value) else parameter["initial"]

    def vn_ui_interface_set_output(page_id, name, value, expected_type=None):
        record = vn_ui_interface_record(page_id)
        parameter = vn_ui_interface_parameter(page_id, "outputs", name, expected_type, record.get("confirmation", False) and not record.get("dataDialog"))
        if not vn_ui_interface_valid(parameter["type"], value):
            raise Exception("页面结果与声明类型不匹配。")
        outputs = dict(record["outputs"])
        outputs[name] = vn_ui_interface_copy(value)
        vn_ui_interface_store(record["key"], dict(record, outputs=outputs))
        renpy.restart_interaction()
        return vn_ui_interface_copy(value)

    def vn_ui_interface_completion(page_id, result="", reason="completed", supplied=None, record=None, confirmation=False):
        confirmation = confirmation or bool((record or {}).get("confirmation"))
        definition = vn_ui_interface_definition(page_id, confirmation and not (record or {}).get("dataDialog"))
        outputs = {name: vn_ui_interface_copy(parameter["initial"]) for name, parameter in definition["outputs"].items()}
        if reason == "completed":
            values = dict((record or {}).get("outputs", {}))
            values.update(supplied or {})
            for name, value in values.items():
                parameter = definition["outputs"].get(name)
                if parameter is None:
                    if name in (supplied or {}):
                        raise Exception("页面返回参数已不存在。")
                    continue
                if not vn_ui_interface_valid(parameter["type"], value):
                    if name in (supplied or {}):
                        raise Exception("页面返回参数类型不匹配。")
                    continue
                outputs[name] = vn_ui_interface_copy(value)
        completion = dict(page=page_id, instanceKey=(record or {}).get("key"), result=str(result), reason=reason, outputs=outputs)
        if record and (record.get("dataDialog") or record.get("dialogProposed") or page_id in globals().get("vn_ui_dialog_actions", {})${authored ? ' or confirmation and page_id in globals().get("vn_ui_confirmation_contracts", {})' : ''}):
            proposal = record.get("dialogProposed") or (record.get("presetClose") or {}).get("completion") or {"actionId":record.get("closingActionId")}
            completion["actionId"] = (proposal.get("actionId") or vn_ui_dialog_role(page_id, "accept" if reason == "completed" else "cancel")) if reason in ("completed", "cancelled") else ""
${authored ? `        if confirmation and page_id in globals().get("vn_ui_confirmation_contracts", {}):
            identity = vn_ui_confirmation_result_output(page_id, (record or {}).get("dataDialog", False))
            completion["confirmationOutput"] = identity
            if identity and definition["outputs"].get(identity, {}).get("type") == "boolean":
                outputs[identity] = reason == "completed" and completion.get("actionId", vn_ui_dialog_role(page_id, "accept")) == vn_ui_dialog_role(page_id, "accept")
` : ''}        return completion

    def vn_ui_interface_result(page_id, completion, expected_key=None):
        completion = completion or {}
        if completion.get("page", page_id) != page_id or expected_key is not None and completion.get("instanceKey") != expected_key:
            return vn_ui_interface_completion(page_id, "", "navigated")
        result = vn_ui_interface_completion(page_id, completion.get("result", ""), completion.get("reason", "navigated"), completion.get("outputs", {}))
        result["instanceKey"] = completion.get("instanceKey")
        if "actionId" in completion: result["actionId"] = completion["actionId"]
        return result

    def vn_ui_lifecycle_dispatch(record, phase, completion=None, request_id=None):
        if record["key"] in vn_ui_interface_recovery:
            return
        completion = completion or {}
        snapshot = dict(record, inputs=vn_ui_interface_copy_values(record.get("inputs", {})), outputs=vn_ui_interface_copy_values(completion.get("outputs", record.get("outputs", {}))))
        context = dict(page=record["page"], phase=phase, snapshot=snapshot, requestId=request_id, key=record["key"])
        for handler in vn_ui_lifecycle_handlers.get(record["page"], {}).get(phase, []):
            if phase != "closed" and not vn_bp_task_alive(record["task"]):
                break
            event_values = dict(result=completion.get("result", ""), reason=completion.get("reason", ""))
            if "actionId" in completion: event_values["actionId"] = completion["actionId"]
            event_values.update({"out_" + name: vn_ui_interface_copy(value) for name, value in snapshot["outputs"].items()})
            try:
                vn_run_blueprint(handler["graphId"], handler["nodeId"], {handler["nodeId"]: event_values}, page_id=record["page"], lifecycle_context=context)
            except Exception as error:
                if phase != "closed":
                    raise
                # A notification cannot prevent teardown, strand callers, or
                # suppress later Closed handlers. Keep visible diagnostics.
                vn_ui_lifecycle_failure(record, phase, handler, error)

    def vn_ui_lifecycle_failure(record, phase, handler, error):
        global vn_ui_lifecycle_failures
        failure = dict(page=record["page"], key=record["key"], phase=phase, graph=handler["graphId"], node=handler["nodeId"], message=str(error))
        vn_ui_lifecycle_failures = (list(vn_ui_lifecycle_failures) + [failure])[-64:]
        renpy.log("VNS 页面生命周期失败：" + str(failure))
        renpy.notify("页面已关闭，但关闭完成事件失败。请查看运行日志。")

    def vn_ui_interface_created(page_id, task=None):
        record = vn_ui_interface_record(page_id, task=task)
        if record.get("created"):
            return
        record = vn_ui_interface_store(record["key"], dict(record, created=True))
        vn_ui_lifecycle_dispatch(record, "created")
        current = vn_ui_interface_records.get(record["key"])
        if current:
            vn_ui_interface_store(record["key"], dict(current, createdDone=True))

    def vn_ui_interface_for_close(page_id, task=None):
        if task is None: task = vn_bp_task if vn_bp_task and vn_bp_task.get("page") == page_id else vn_bp_task_create(page_id)
        key = vn_ui_interface_key(task)
        record = vn_ui_interface_records.get(key)
        if record is None:
            raise Exception("页面实例缺少接口状态，不能执行关闭回调。")
        return record

    def vn_ui_interface_request_close(page_id, result, reason, supplied=None, force=False, record=None):
        if record is None: record = vn_ui_interface_for_close(page_id)
        key = record["key"]
        if key in vn_ui_interface_recovery:
            # Do not interpret unknown state or execute its callbacks.
            force, result, reason, supplied = True, "", "navigated", None
${presets ? `        deferred = record.get("presetClose")
        if deferred and force and deferred.get("handle"): vn_bp_async_finish(deferred["handle"], "cancelled", "ownerClosed")
        if deferred and not force and vn_ui_preset_close_blocked(key): return None
        if not deferred and not force and reason in ("completed", "cancelled") and not record.get("closeRequest") and not record.get("closing") and vn_ui_preset_close_begin(record, result, reason, supplied): return None
` : ''}        if (record.get("closeRequest")${presets ? ' and not deferred' : ''} or record.get("closing")) and not force:
            return None
        if not force and reason in ("completed", "cancelled")${presets ? ' and not deferred' : ''}:
            request_id = record.get("requestSerial", 0) + 1
            record = vn_ui_interface_store(key, dict(record, requestSerial=request_id, closeRequest=dict(id=request_id, prevented=False)))
            try:
                vn_ui_lifecycle_dispatch(record, "closeRequested", vn_ui_interface_completion(page_id, result, reason, supplied, record), request_id)
                current = vn_ui_interface_records.get(key)
                if current is None or not vn_bp_task_alive(record["task"]) or (current.get("closeRequest") or {}).get("prevented"):
                    return None
${presets ? `            except BaseException:
                vn_ui_preset_release(key, request_id)
                raise
` : ''}            finally:
                current = vn_ui_interface_records.get(key)
                if current and (current.get("closeRequest") or {}).get("id") == request_id:
${presets ? `                    if current["closeRequest"].get("prevented"): vn_ui_preset_release(key, request_id)
` : ''}                    vn_ui_interface_store(key, dict(current, closeRequest=None))
        record = vn_ui_interface_records.get(key)
        if record is None or not force and not vn_bp_task_alive(record["task"]):
            return None
        completion = vn_ui_interface_completion(page_id, result, reason, supplied, record)
        closing = dict(record, closing=True, ${presets ? 'presetClose=None, closeRequest=None, ' : ''}focused=False if force else record.get("focused", False))
        if "actionId" in completion: closing["closingActionId"] = completion["actionId"]
        vn_ui_interface_store(key, closing)
        return completion

    def vn_ui_prevent_page_close(page_id):
        context = vn_ui_lifecycle_context or {}
        if context.get("phase") != "closeRequested" or context.get("page") != page_id:
            return False
        record = vn_ui_interface_records.get(context.get("key"))
        if not record or (record.get("closeRequest") or {}).get("id") != context.get("requestId"):
            return False
        vn_ui_interface_store(record["key"], dict(record, closeRequest=dict(record["closeRequest"], prevented=True)))
        return True

    def vn_ui_interface_end(record, completion, notify=True):
        global vn_ui_interface_records
        key = record["key"]
        record = vn_ui_interface_records.get(key)
        if record is None:
            return completion
        component_end = globals().get("vn_component_end_page")
        if component_end and notify:
            if key in getattr(component_end, "closing", ()):
                return completion
            updated = component_end(record, completion)
            if "actionId" in completion: updated["actionId"] = completion["actionId"]
            completion = updated
            record = vn_ui_interface_records.get(key)
            if record is None:
                return completion
        elif "vn_component_close_page" in globals():
            vn_component_close_page(key)
        # Remove before notifying, so a nested prune cannot notify a second time.
${presets ? '        vn_ui_preset_release(key)\n' : ''}        vn_ui_interface_records = {old_key: value for old_key, value in vn_ui_interface_records.items() if old_key != key}
        renpy.retain_after_load()
        if notify:
            vn_ui_lifecycle_dispatch(record, "closed", completion)
        native = (record.get("task") or {}).get("native")
        if native and native.get("dialogTicket") and "vn_ui_dialog_completed" in globals(): vn_ui_dialog_completed(native, completion)
        return completion

    def vn_ui_interface_blur(record):
        current = vn_ui_interface_records.get(record["key"])
        if current and current.get("focused"):
            current = vn_ui_interface_store(record["key"], dict(current, focused=False))
            vn_ui_lifecycle_dispatch(current, "focusLost")

    def vn_ui_interface_blur_for_close(record):
        try:
            vn_ui_interface_blur(record)
        except BaseException:
            # A failed/aborted ordinary close is retryable. Engine control-flow
            # exceptions are re-raised; a forced teardown may already have ended it.
            current = vn_ui_interface_records.get(record["key"])
            if current:
                vn_ui_interface_store(record["key"], dict(current, closing=False))
            raise

    def vn_ui_lifecycle_focus_key():
        screens = vn_input_screens()
        ranked = []
        visible = vn_ui_visible_page_order()
        for key, record in vn_ui_interface_records.items():
            if not record["task"].get("native") and vn_ui_page_sessions.get(record["page"], {}).get("opening", {}).get("input") == "none":
                continue
            if record.get("closing") or not record.get("createdDone", record.get("created")) or key in vn_ui_interface_recovery or not vn_bp_task_alive(record["task"]):
                continue
            native = record["task"].get("native")
            screen = vn_ui_native_page_screen(native) if native else renpy.get_screen("vn_blueprint_pages") if record["page"] in visible else renpy.get_screen("vn_minigame_custom") if record["task"].get("minigame") else None
            if screen is None or screen not in screens:
                continue
            index = screens.index(screen)
            if any(other.modal for other in screens[index + 1:]):
                continue
            ranked.append(((index, visible.index(record["page"]) if record["page"] in visible else -1), key))
        return max(ranked, key=lambda item: item[0])[1] if ranked else None

    def vn_ui_lifecycle_tick():
        if getattr(vn_ui_lifecycle_tick, "running", False):
            return
        vn_ui_lifecycle_tick.running = True
        try:
            for key, record in list(vn_ui_interface_records.items()):
                if key in getattr(globals().get("vn_component_end_page"), "closing", ()):
                    continue
                native = record["task"].get("native")
                if native and native.get("navigation") is not None:
                    continue
                if not vn_bp_task_alive(record["task"]):
                    if native and "vn_ui_native_pages_prune" in globals():
                        vn_ui_native_pages_prune()
                        if native.get("navigation") is not None and not native.get("closed"): continue
                    current = vn_ui_interface_records.get(key)
                    if current:
                        vn_ui_interface_end(current, vn_ui_interface_completion(current["page"], "", "navigated", record=current))
            focused = vn_ui_lifecycle_focus_key()
            for key, record in list(vn_ui_interface_records.items()):
                if record.get("focused") and key != focused:
                    vn_ui_interface_blur(record)
            record = vn_ui_interface_records.get(focused)
            if record and not record.get("focused") and record.get("created") and vn_bp_task_alive(record["task"]):
                record = vn_ui_interface_store(focused, dict(record, focused=True))
                vn_ui_lifecycle_dispatch(record, "focusGained")
        finally:
            vn_ui_lifecycle_tick.running = False

    def vn_ui_lifecycle_require_operation(node_type, scope=None):
        if "vn_component_require_operation" in globals():
            vn_component_require_operation(node_type)
        if (vn_ui_lifecycle_context or {}).get("phase") != "closed":
            return
        if node_type in ${pythonLiteral(uiPageClosedOperations)} or scope == "page" and node_type in ("getVariable", "setVariable", "doOnce", "gate", "throttle"):
            raise Exception("页面关闭完成事件只允许同步通知与结果快照读取；等待、导航或页面资源操作请放在打开页面的完成路线。")

    def vn_ui_interfaces_after_load():
        global vn_ui_interface_records, vn_ui_interface_recovery
        records, recovery = {}, dict(vn_ui_interface_recovery)
        for key, record in vn_ui_interface_records.items():
            if not isinstance(record, dict) or record.get("version") != 1:
                recovery[key] = dict(reason="unsupportedInterfaceVersion", record=record)
                continue
            if record.get("page") not in vn_ui_interfaces:
                recovery[key] = dict(reason="missingPage", record=record)
                continue
            task = record.get("task", {})
            native = task.get("native")
            if native and vn_ui_native_page_context(native) is None:
                continue
            if not native and not vn_bp_task_alive(task):
                continue
            # UI callback contexts are not serialized. A pending request cannot
            # trap the restored page in a permanently requesting state.
            records[key] = dict(record, closeRequest=${presets ? 'record.get("closeRequest") if record.get("presetClose") else None' : 'None'}, closing=False, createdDone=bool(record.get("created")))
        vn_ui_interface_records = records
        vn_ui_interface_recovery = recovery

    config.after_load_callbacks.append(vn_ui_interfaces_after_load)
`;
}
