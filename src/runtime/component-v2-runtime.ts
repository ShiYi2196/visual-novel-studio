import { allUiComponents, type Project } from '../core/model';
import { projectGraphs } from '../core/project-resources';
import { uiEventInActiveInstance, uiGraphOnPage } from '../core/ui-logic';
import { pythonBlockLiteral } from './literals';
import { componentFieldForPin } from '../core/component-v2-contract';
import { componentClosingOperations } from '../core/component-v2-execution';

export const componentV2Defaults = `default vn_component_instances = {}
default vn_component_messages = []
default vn_component_message_serial = 0
default vn_component_timer_queue = []
default vn_component_message_delivery = None
default vn_component_message_budget = 0
default vn_component_dialogue_checkpoint = None
`;

export function createComponentV2Runtime(project: Project): string {
  const definitions = Object.fromEntries(projectGraphs(project).flatMap(graph => graph.componentDefinition?.version === 2 ? [[graph.id, graph.componentDefinition]] : []));
  const inputs = Object.fromEntries(projectGraphs(project).filter(graph => graph.componentDefinition?.version === 2).map(graph => [graph.id, graph.exposedInputs.map(pin => ({ id: pin.id, name: pin.name, required: pin.required, field: componentFieldForPin(graph, pin) }))]));
  const variables = Object.fromEntries(project.variables.map(variable => [variable.id, { type: variable.type, readonly: !!variable.source }]));
  const objects = Object.fromEntries(allUiComponents(project).map(component => [component.id, { kind: component.kind, root: !!component.objectRoot, stageDisplay: !!component.stageDisplay }]));
  const functions = Object.fromEntries(projectGraphs(project).filter(graph => graph.kind === 'function' && !graph.native && graph.componentDefinition?.version !== 2).map(graph => [graph.id, { inputs: graph.exposedInputs.map(pin => ({ id: pin.id, type: pin.dataType })), output: graph.exposedOutputs[0]?.dataType ?? 'void' }]));
  const messages = projectGraphs(project).flatMap(graph => graph.nodes.flatMap(node => String(node.type) === 'eventComponentMessage' && typeof node.properties.pageId === 'string' && uiGraphOnPage(project, graph, node.properties.pageId) && uiEventInActiveInstance(project, node) ? [{ graph: graph.id, entry: node.id, page: node.properties.pageId, message: node.properties.message }] : []));
  return `init python:
    vn_component_definitions = ${pythonBlockLiteral(definitions, 1)}
    vn_component_action_modules = frozenset(${pythonBlockLiteral(projectGraphs(project).filter(graph => graph.actionModule).map(graph => graph.id), 1)})
    vn_component_input_fields = ${pythonBlockLiteral(inputs, 1)}
    vn_component_variables = ${pythonBlockLiteral(variables, 1)}
    vn_component_objects = ${pythonBlockLiteral(objects, 1)}
    vn_component_assets = ${pythonBlockLiteral(Object.fromEntries(project.assets.map(asset => [asset.id, asset.kind])), 1)}
    vn_component_functions = ${pythonBlockLiteral(functions, 1)}
    vn_component_page_messages = ${pythonBlockLiteral(messages, 1)}
    vn_component_closing_operations = frozenset(${pythonBlockLiteral(componentClosingOperations, 1)})
    vn_component_dialogue_variables = ${pythonBlockLiteral(project.variables.filter(variable => !variable.source && !variable.persistent).map(variable => 'vn_var_' + variable.id), 1)}
${componentV2StateRuntime}
${componentV2DialogueRuntime}
    config.after_load_callbacks.append(vn_component_after_load)
    config.all_character_callbacks.append(vn_component_dialogue_event)
`;
}

export const componentV2DialogueRuntime = `
    class VnComponentDialogueCheckpoint(NoRollback):
        def __init__(self, owner, line):
            self.owner, self.line, self.snapshot, self.pending = owner, line, None, None

    def vn_component_dialogue_prepare():
        global vn_component_dialogue_checkpoint
        if not vn_component_page_bindings(vn_system_page_target("say")):
            vn_component_dialogue_checkpoint = None
            return
        owner = renpy.context()
        line = (globals().get("vn_current_node"), globals().get("vn_current_line"))
        current = vn_component_dialogue_checkpoint
        if renpy.game.after_rollback and current and current.owner is owner and current.line == line: return
        vn_component_dialogue_checkpoint = VnComponentDialogueCheckpoint(owner, line)

    def vn_component_dialogue_copy(value):
        import copy
        memo = {id(context.info): context.info for context in renpy.game.contexts}
        flow = globals().get("vn_flow_active_step")
        if flow is not None: memo[id(flow)] = flow
        return copy.deepcopy(value, memo)

    def vn_component_dialogue_variable_names(page_key):
        names = {"vn_var_" + identity for key, record in vn_component_instances.items() if key[:-2] == page_key for identity in record.get("writableVariables", ()) if "vn_var_" + identity in vn_component_dialogue_variables}
        for binding in vn_component_page_bindings(page_key[1]):
            record = vn_component_instances.get(page_key + (binding["host"], binding["id"]))
            if not record: continue
            arguments = dict(vn_script_binding_defaults.get(binding["graphId"], {}))
            for capability in vn_component_definitions[binding["graphId"]].get("capabilities", {}).get("variables", ()):
                field = capability["fieldId"]
                source = binding.get("inputs", {}).get(field, {})
                kind = source.get("source")
                if kind == "constant": arguments[field] = source["value"]
                elif kind == "variable": arguments[field] = source["variableId"]
                elif kind == "list": arguments[field] = source["values"]
                elif kind == "parameter": arguments[field] = vn_parameter_get(source["parameterId"])
                elif kind == "pageInput": arguments[field] = vn_ui_interface_records.get(page_key, {}).get("inputs", {}).get(source["parameterId"])
            for capability in vn_component_variable_capabilities(binding["graphId"], arguments).values():
                name = "vn_var_" + capability["id"]
                if capability["access"] == "readWrite" and name in vn_component_dialogue_variables: names.add(name)
        return names

    def vn_component_dialogue_capture(session):
        checkpoint = globals().get("vn_component_dialogue_checkpoint")
        if not checkpoint or session.get("page") != vn_system_page_target("say") or session.get("owner") is not checkpoint.owner or checkpoint.owner is not renpy.context() or renpy.game.after_rollback or __import__("sys").exc_info()[0] is not None: return
        if checkpoint.line != (globals().get("vn_current_node"), globals().get("vn_current_line")): return
        page_key = ("native", session["page"], session["token"])
        instances = {key: record for key, record in vn_component_instances.items() if key[:-2] == page_key}
        if not instances: return
        def owned(task):
            return bool(task and task.get("native") and task["native"].get("owner") is session["owner"] and vn_ui_interface_key(task) == page_key)
        tasks = {handle: record for handle, record in globals().get("vn_bp_async_tasks", {}).items() if owned(record.get("task"))}
        interface = vn_ui_interface_records.get(page_key, {})
        page_state = globals().get("vn_ui_state_records", {}).get(page_key, {})
        pending = [record.get("state") for record in instances.values()] + [page_state.get("values"), interface.get("inputs"), interface.get("outputs")]
        pending += [dict(arguments=record.get("arguments"), wait=record.get("wait"), stack=record.get("stack"), inputs=(record.get("task") or {}).get("componentInputs"), event=(record.get("task") or {}).get("componentEvent")) for record in tasks.values()]
        visited, scanned = set(), 0
        while pending:
            value = pending.pop()
            scanned += 1
            if scanned > 65536: raise Exception("对白组件回退快照的任务引用超过扫描预算。")
            if isinstance(value, str):
                dependency = globals().get("vn_bp_async_tasks", {}).get(value)
                if value not in tasks and dependency and dependency.get("status") not in ("queued", "running", "waiting"):
                    tasks[value] = dependency
                    pending.append(dependency.get("outputs"))
            elif isinstance(value, (dict, list, tuple)) and id(value) not in visited:
                visited.add(id(value))
                children = value.values() if isinstance(value, dict) else value
                if scanned + len(pending) + len(children) > 65536: raise Exception("对白组件回退快照的任务引用超过扫描预算。")
                pending.extend(children)
        frame_ids = {str(frame["id"]) for record in tasks.values() for frame in record.get("stack", ())}
        frame_ids.update(str(record["ownerFrame"]) for record in tasks.values() if record.get("ownerFrame") is not None)
        tables = dict(vn_component_instances=instances,
            vn_ui_interface_records={key: record for key, record in vn_ui_interface_records.items() if key == page_key},
            vn_ui_state_records={key: record for key, record in globals().get("vn_ui_state_records", {}).items() if key == page_key},
            vn_ui_animations={key: record for key, record in vn_ui_animations.items() if owned(record.get("task"))},
            vn_bp_async_tasks=tasks,
            vn_bp_live_frames={key: record for key, record in globals().get("vn_bp_live_frames", {}).items() if key in frame_ids})
        identities = {identity for identity, page in vn_ui_component_pages.items() if page == session["page"]}
        for name in ("vn_ui_overrides", "vn_ui_control_option_overrides", "vn_ui_control_option_recovery", "vn_ui_component_epochs", "vn_ui_component_observed"):
            if name in globals(): tables[name] = {identity: value for identity, value in globals()[name].items() if identity in identities}
        delivery = vn_component_message_delivery if vn_component_message_delivery and vn_component_message_delivery["message"]["pageKey"] == page_key else None
        checkpoint.pending = vn_component_dialogue_copy(dict(session=session, key=page_key, tables=tables, identities=identities,
            variables={name: getattr(renpy.store, name) for name in vn_component_dialogue_variable_names(page_key) if hasattr(renpy.store, name)},
            messages=[record for record in vn_component_messages if record["pageKey"] == page_key],
            timers=[record for record in vn_component_timer_queue if record["lease"][0][:-2] == page_key],
            delivery=delivery, budget=vn_component_message_budget,
            clock=globals().get("vn_bp_temporal_clock", {}).get("elapsed", 0.0),
            serials={name: globals()[name] for name in ("vn_component_message_serial", "vn_ui_animation_serial", "vn_bp_async_serial", "vn_bp_async_finished_serial", "vn_bp_frame_serial") if name in globals()}))

    def vn_component_dialogue_restore(page_id, screen=None):
        global vn_ui_native_page_sessions, vn_ui_native_page_serial, vn_component_messages, vn_component_timer_queue, vn_component_message_delivery, vn_component_message_budget
        checkpoint = globals().get("vn_component_dialogue_checkpoint")
        if page_id != vn_system_page_target("say") or not renpy.game.after_rollback or renpy.roll_forward_info() is not True or not checkpoint or not checkpoint.snapshot or checkpoint.owner is not renpy.context(): return None
        if checkpoint.line != (globals().get("vn_current_node"), globals().get("vn_current_line")): return None
        saved = checkpoint.snapshot
        page_key = saved["key"]
        if page_key[1] != page_id: return None
        if screen is not None and (tuple(saved["session"]["screen"]) != tuple(screen.screen_name) or saved["session"]["layer"] != screen.layer): return None
        if any(key[:-2] == page_key for key in vn_component_instances): return None
        if any(record.get("page") == page_id and record.get("owner") is checkpoint.owner and token != page_key[2] and any(key[:-2] == ("native", page_id, token) for key in vn_component_instances) for token, record in vn_ui_native_page_sessions.items()): return None
        saved = vn_component_dialogue_copy(saved)
        offset = globals().get("vn_bp_temporal_clock", {}).get("elapsed", 0.0) - saved["clock"]
        for record in saved["tables"]["vn_bp_async_tasks"].values():
            if "due" in record: record["due"] += offset
            if (record.get("wait") or {}).get("kind") == "time": record["wait"]["until"] += offset
            for frame in record.get("stack", ()):
                if "temporal" in frame: frame["temporal"] = {key: value + offset for key, value in frame["temporal"].items()}
        for record in saved["tables"]["vn_bp_live_frames"].values():
            if "until" in record: record["until"] += offset
        for record in saved["tables"]["vn_ui_state_records"].values():
            if "temporal" in record: record["temporal"] = {key: value + offset for key, value in record["temporal"].items()}
        updates = {}
        for name, values in saved["tables"].items():
            updates[name] = dict(globals().get(name, {}))
            if name in ("vn_ui_overrides", "vn_ui_control_option_overrides", "vn_ui_control_option_recovery", "vn_ui_component_epochs", "vn_ui_component_observed"):
                updates[name] = {identity: value for identity, value in updates[name].items() if identity not in saved["identities"]}
            updates[name].update(values)
        for name, value in saved["serials"].items(): updates[name] = max(globals().get(name, 0), value)
        session = saved["session"]
        session.pop("closed", None)
        session.pop("navigation", None)
        session["owner"], session["didShow"] = checkpoint.owner, True
        updates["vn_ui_native_page_sessions"] = dict(vn_ui_native_page_sessions)
        updates["vn_ui_native_page_sessions"][session["token"]] = session
        updates["vn_ui_native_page_serial"] = max(vn_ui_native_page_serial, session["token"])
        updates["vn_component_messages"] = [record for record in vn_component_messages if record["pageKey"] != page_key] + saved["messages"]
        updates["vn_component_messages"].sort(key=lambda record: record["sequence"])
        updates["vn_component_timer_queue"] = [record for record in vn_component_timer_queue if record["lease"][0][:-2] != page_key] + saved["timers"]
        if saved["delivery"] is not None:
            updates["vn_component_message_delivery"] = saved["delivery"]
            updates["vn_component_message_budget"] = saved["budget"]
        globals().update(updates)
        for name, value in saved["variables"].items(): setattr(renpy.store, name, value)
        if screen is not None:
            screen.scope["_vn_native_page_tokens"] = dict(screen.scope.get("_vn_native_page_tokens", {}), **{page_id: session["token"]})
            screen.scope["_vn_native_page_ended"] = {key: value for key, value in screen.scope.get("_vn_native_page_ended", {}).items() if key != page_id}
        vn_component_after_load()
        renpy.retain_after_load()
        return session

    def vn_component_dialogue_event(event, interact=True, **kwargs):
        checkpoint = globals().get("vn_component_dialogue_checkpoint")
        if not interact or not checkpoint or checkpoint.owner is not renpy.context(): return
        if event == "begin":
            checkpoint.pending = None
            vn_component_dialogue_restore(vn_system_page_target("say"))
        elif event == "interact_done":
            if not kwargs.get("exception", False) and __import__("sys").exc_info()[0] is None and kwargs.get("last_segment", True) and checkpoint.pending is not None:
                checkpoint.snapshot = checkpoint.pending
            checkpoint.pending = None
`;

export const componentV2StateRuntime = `
    def vn_component_value_valid(value, depth=0):
        import math, re
        if depth > 8: return False
        if value is None or isinstance(value, bool): return True
        if isinstance(value, str): return len(value.encode("utf-16-le", "surrogatepass")) <= 65536
        if isinstance(value, (int, float)): return math.isfinite(value)
        if isinstance(value, (list, tuple)): return len(value) <= 1024 and all(vn_component_value_valid(item, depth + 1) for item in value)
        if isinstance(value, dict):
            return len(value) <= 128 and all(isinstance(key, str) and re.fullmatch("[a-zA-Z][a-zA-Z0-9_]{0,63}", key) and key not in ("constructor", "prototype", "__proto__") and vn_component_value_valid(item, depth + 1) for key, item in value.items())
        return False

    def vn_component_copy(value):
        if not vn_component_value_valid(value): raise Exception("组件状态或消息包含不可保存的值。")
        if isinstance(value, dict): return {key: vn_component_copy(item) for key, item in value.items()}
        if isinstance(value, (list, tuple)): return [vn_component_copy(item) for item in value]
        return value

    def vn_component_base_task(task):
        return {name: task.get(name) for name in ("page", "pageToken", "native", "minigame", "flow", "stageObject") + (("gameRuntime",) if task.get("gameRuntime") else ())}

    def vn_component_key(task, host_id, mount_id):
        if not task or not task.get("page"): raise Exception("组件实例需要有效的页面宿主。")
        return vn_ui_interface_key(task) + (host_id, mount_id)

    def vn_component_put(key, record):
        global vn_component_instances
        if vn_component_instances.get(key) is record: return record
        vn_component_instances = dict(vn_component_instances)
        vn_component_instances[key] = record
        renpy.retain_after_load()
        return record

    def vn_component_mount(task, host_id, mount_id, graph_id, active=True):
        key = vn_component_key(task, host_id, mount_id)
        previous = vn_component_instances.get(key)
        if previous and previous.get("graph") == graph_id: return previous
        definition = vn_component_definitions.get(graph_id)
        if not definition: return None
        timers = {event["id"]: dict(elapsed=0.0, count=0, interval=event["intervalSeconds"], running=False) for event in definition.get("events", ()) if event["event"] == "timer"}
        record = dict(key=key, task=vn_component_base_task(task), host=host_id, mount=mount_id, graph=graph_id, state={field["id"]: vn_component_copy(field["initial"]) for field in definition.get("state", ())}, timers=timers, active=active, epoch=(previous or {}).get("epoch", 0) + 1)
        return vn_component_put(key, record)

    def vn_component_set_active(key, active):
        record = vn_component_instances.get(key)
        if not record or record["active"] == active: return record
        return vn_component_put(key, dict(record, active=active, epoch=record["epoch"] + 1, timers={event: dict(timer, running=False) for event, timer in record["timers"].items()}))

    def vn_component_lease(record):
        return (record["key"], record["epoch"]) if record and record.get("active") else None

    def vn_component_lease_alive(lease):
        if not lease: return False
        record = vn_component_instances.get(lease[0])
        return bool(record and record.get("active") and record["epoch"] == lease[1] and vn_bp_task_alive(record["task"]) and (not record["task"].get("gameRuntime") or vn_game_host_mount_active(record["host"], record["mount"], record["graph"])))

    def vn_component_state_definition(record, name):
        return next((field for field in vn_component_definitions.get(record["graph"], {}).get("state", ()) if field["id"] == name), None)

    def vn_component_typed_value(kind, value, item_type=None):
        if not vn_component_value_valid(value): return False
        if kind == "list": return isinstance(value, (list, tuple)) and all(vn_component_typed_value(item_type, item) if item_type else isinstance(item, (str, bool, int, float)) or isinstance(item, dict) and vn_component_typed_value("uiTransform", item) for item in value)
        if kind == "uiTransform": return vn_ui_interface_valid("uiTransform", value)
        if kind == "boolean": return isinstance(value, bool)
        if kind == "number": return not isinstance(value, bool) and isinstance(value, (int, float))
        return isinstance(value, str)

    def vn_component_field_valid(field, value):
        import re
        if not vn_component_value_valid(value) or value is None: return False
        kind = field["type"]
        if kind == "list":
            item_type = field.get("itemType")
            return bool(item_type and isinstance(value, (list, tuple)) and len(value) <= field.get("maxItems", 1024) and all(vn_component_field_valid(dict(field, type=item_type), item) for item in value))
        if not vn_component_typed_value(kind, value): return False
        if kind == "number": return (field.get("min") is None or value >= field["min"]) and (field.get("max") is None or value <= field["max"])
        if kind == "color": return re.fullmatch(r"#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?", value) is not None
        if kind == "enum": return any(option["value"] == value for option in field.get("options", ()))
        return True

    def vn_component_reference_valid(field, value, task):
        kind = field["type"]
        if kind == "list": return all(vn_component_reference_valid(dict(field, type=field["itemType"]), item, task) for item in value)
        if kind == "asset": return value in vn_component_assets and (not field.get("assetKind") or vn_component_assets[value] == field["assetKind"])
        if kind == "variable":
            variable = vn_component_variables.get(value)
            return bool(variable and (not field.get("variableType") or variable["type"] == field["variableType"]) and (field.get("access") != "readWrite" or not variable["readonly"]))
        if kind in ("object", "component"):
            target = vn_component_objects.get(value)
            if not target or value in vn_script_repeated_components or vn_ui_component_pages.get(value) != (task or {}).get("page"): return False
            if target["root"] != (kind == "object"): return False
            expected = field.get("targetKind")
            if expected and (not target["stageDisplay"] if expected == "stageDisplay" else target["stageDisplay"] or target["kind"] != expected): return False
        return True

    def vn_component_inputs_require(graph_id, arguments, task=None):
        task = vn_bp_task if task is None else task
        for parameter in vn_component_input_fields.get(graph_id, ()):
            field = parameter.get("field")
            if not field: continue
            value = arguments.get(parameter["id"])
            if value is None or value == "" and field["type"] in ("asset", "component", "object", "variable"):
                if value == "" and not parameter.get("required", False): continue
                raise Exception("组件字段“" + parameter["name"] + "”：" + ("缺少必填值。" if parameter.get("required", False) else "没有可用的字段值。"))
            if not vn_component_field_valid(field, value): raise Exception("组件字段“" + parameter["name"] + "”的类型、范围或格式无效。")
            if not vn_component_reference_valid(field, value, task): raise Exception("组件字段“" + parameter["name"] + "”的资源引用、目标类型或所属页面无效。")
        return arguments

    def vn_component_state_changes(lease, changes):
        if not vn_component_lease_alive(lease): raise Exception("组件实例已停用或关闭，状态写入已取消。")
        record = vn_component_instances[lease[0]]
        values = dict(record["state"])
        for name, value in changes.items():
            definition = vn_component_state_definition(record, name)
            if definition is None or not vn_component_typed_value(definition["type"], value, definition.get("itemType")):
                raise Exception("组件私有状态不存在或值无效：" + str(name))
            values[name] = vn_component_copy(value)
        return dict(record, state=values)

    def vn_component_current(required=True):
        task = vn_bp_task or {}
        instance = task.get("componentInstance")
        record = vn_component_instances.get(vn_component_key(task, instance[0], instance[1])) if instance and task.get("page") else None
        lease = task.get("componentLease") or vn_component_lease(record)
        if not record or not vn_component_lease_alive(lease):
            if required or task.get("componentLease"): raise Exception("当前调用没有可用的组件实例。")
            return None
        return record

    def vn_component_state_get(name):
        record = vn_component_current()
        definition = vn_component_state_definition(record, name)
        if definition is None: raise Exception("组件私有状态已不存在：" + str(name))
        value = record["state"].get(name, definition["initial"])
        if not vn_component_typed_value(definition["type"], value, definition.get("itemType")):
            raise Exception("存档中的组件状态与当前定义不兼容：" + str(name))
        return vn_component_copy(value)

    def vn_component_state_set(name, value):
        record = vn_component_current()
        updated = vn_component_state_changes(vn_component_lease(record), {name: value})
        vn_component_put(record["key"], updated)
        renpy.restart_interaction()
        return vn_component_copy(value)

    def vn_component_close_page(page_key):
        global vn_component_instances, vn_component_messages, vn_component_timer_queue, vn_component_message_delivery
        if not any(key[:-2] == page_key for key in vn_component_instances) and not any(message["pageKey"] == page_key for message in vn_component_messages) and not any(delivery["lease"][0][:-2] == page_key for delivery in vn_component_timer_queue) and not (vn_component_message_delivery and vn_component_message_delivery["message"]["pageKey"] == page_key): return
        vn_component_instances = {key: record for key, record in vn_component_instances.items() if key[:-2] != page_key}
        vn_component_messages = [message for message in vn_component_messages if message["pageKey"] != page_key]
        vn_component_timer_queue = [delivery for delivery in vn_component_timer_queue if delivery["lease"][0][:-2] != page_key]
        if vn_component_message_delivery and vn_component_message_delivery["message"]["pageKey"] == page_key: vn_component_message_delivery = None
        renpy.retain_after_load()

    def vn_component_message_name(name):
        import unicodedata
        return isinstance(name, str) and 0 < len(name.encode("utf-16-le", "surrogatepass")) <= 240 and all(character in "_:.-" or unicodedata.category(character)[0] in ("L", "N") for character in name)

    def vn_component_prepare_messages(task, messages, sender=None):
        if sender and not vn_component_lease_alive(sender): raise Exception("消息发送组件已停用或关闭。")
        if not task or not task.get("page") or not vn_bp_task_alive(task): raise Exception("消息所属页面已关闭。")
        if len(vn_component_messages) + len(messages) > 256: raise Exception("组件消息队列超过 256 条，本次发布已取消。")
        page_key = vn_ui_interface_key(task)
        prepared = []
        for offset, message in enumerate(messages):
            if not vn_component_message_name(message["name"]): raise Exception("组件消息名称无效。")
            prepared.append(dict(sequence=vn_component_message_serial + offset + 1, pageKey=page_key, task=vn_component_base_task(task), name=message["name"], payload=vn_component_copy(message.get("value")), sender=sender[0][-2:] if sender else None))
        return prepared

    def vn_component_commit_messages(messages):
        global vn_component_messages, vn_component_message_serial
        if not messages: return
        vn_component_messages = list(vn_component_messages) + messages
        vn_component_message_serial = messages[-1]["sequence"]
        renpy.retain_after_load()

    def vn_component_send_message(name, value=None):
        record = vn_component_current(False)
        if record:
            definition = vn_component_definitions[record["graph"]]
            declaration = next((message for message in definition.get("messages", ()) if message["name"] == name), None)
            if name not in definition.get("capabilities", {}).get("emits", ()) or not declaration:
                raise Exception("组件没有声明消息发送能力：" + str(name))
            if declaration.get("payloadType") and not vn_component_typed_value(declaration["payloadType"], value) or not declaration.get("payloadType") and value is not None:
                raise Exception("组件消息载荷与声明不一致。")
        vn_component_commit_messages(vn_component_prepare_messages(vn_bp_task, [dict(name=name, value=value)], vn_component_lease(record)))

    def vn_component_shift_message():
        global vn_component_messages
        if not vn_component_messages: return None
        message = vn_component_messages[0]
        vn_component_messages = list(vn_component_messages[1:])
        renpy.retain_after_load()
        return message

    def vn_component_advance_timers(key, seconds, presented=True):
        import math
        if not isinstance(seconds, (int, float)) or isinstance(seconds, bool) or not math.isfinite(seconds) or seconds < 0: raise Exception("组件计时增量必须为非负有限秒数。")
        record = vn_component_instances.get(key)
        if not record or not record["active"] or not presented or seconds == 0 or not record["timers"]: return []
        timers, deliveries = {}, []
        for event_id, timer in record["timers"].items():
            elapsed = timer["elapsed"] + seconds
            count = max(timer["count"], math.floor((elapsed + 1e-9) / timer["interval"]))
            fire = not timer["running"] and count > timer["count"]
            timers[event_id] = dict(timer, elapsed=elapsed, count=count, running=timer["running"] or fire)
            if fire: deliveries.append(dict(eventId=event_id, count=count, elapsed=elapsed))
        vn_component_put(key, dict(record, timers=timers))
        return deliveries

    def vn_component_finish_timer(lease, event_id):
        if not vn_component_lease_alive(lease): return
        record = vn_component_instances[lease[0]]
        timer = record["timers"].get(event_id)
        if not timer or not timer["running"]: return
        timers = dict(record["timers"])
        timers[event_id] = dict(timer, running=False)
        vn_component_put(record["key"], dict(record, timers=timers))

    def vn_component_task_alive(task):
        return not task or not task.get("componentLease") or vn_component_lease_alive(task["componentLease"])

    def vn_component_event_value(name, fallback=None):
        return vn_component_copy((vn_bp_task or {}).get("componentEvent", {}).get(name, fallback))

    def vn_component_guard_object(identity, access="read"):
        if (vn_bp_task or {}).get("gameRuntime"): raise ValueError("常驻游戏组件无法访问页面对象。")
        record = vn_component_current(False)
        if not record: return vn_script_bound_component(identity)
        arguments = (vn_bp_task or {}).get("componentInputs", {})
        declarations = vn_component_definitions[record["graph"]].get("capabilities", {}).get("objects", ())
        for declaration in declarations:
            value = arguments.get(declaration["fieldId"])
            if identity and (access == "read" or declaration["access"] == "write") and identity in (value if isinstance(value, list) else [value]):
                return vn_script_component(identity)
        raise Exception("组件未声明对象的" + ("写入" if access == "write" else "读取") + "能力：" + str(identity))

    def vn_component_guard_variable(identity, access="read"):
        record = vn_component_current(False)
        if not record: return identity
        capabilities = vn_component_variable_capabilities(record["graph"], (vn_bp_task or {}).get("componentInputs", {}))
        if any(value["id"] == identity and (access == "read" or value["access"] == "readWrite") for value in capabilities.values()): return identity
        raise Exception("组件未声明作品变量的" + ("写入" if access == "write" else "读取") + "能力：" + str(identity))

    def vn_component_require_property_write(identity, property):
        if not (vn_bp_task or {}).get("componentLease"): return
        vn_component_guard_object(identity, "write")
        control = vn_ui_property_control(identity, property)
        if control and control.get("mode") == "sync": vn_component_guard_variable(control["parameterId"], "write")

    def vn_component_object_access(component_id, write=False):
        return vn_component_guard_object(component_id, "write" if write else "read")

    def vn_component_variable_access(variable_id, write=False):
        return vn_component_guard_variable(variable_id, "write" if write else "read")

    def vn_component_guard_function(graph_id):
        if graph_id in vn_component_definitions: raise Exception("第二版组件只能由挂载实例触发；可复用函数请使用独立函数定义。")
        record = vn_component_current(False)
        if not record: return graph_id
        if graph_id not in vn_component_functions: raise Exception("组件只能调用已声明的普通函数，不能进入高级原生代码。")
        if graph_id not in vn_component_definitions[record["graph"]].get("capabilities", {}).get("functions", ()):
            raise Exception("组件未声明函数调用能力：" + str(graph_id))
        return graph_id

    def vn_component_require_entry(graph_id):
        if graph_id not in vn_component_definitions: return
        record = vn_component_current(False)
        if not record or record["graph"] != graph_id: raise Exception("第二版组件只能由挂载实例触发；不能借用其他组件的状态。")
        if graph_id in globals().get("vn_component_action_modules", ()):
            if not record.get("clickInvocation"): raise ValueError("动作模块不能用作常驻组件或旧版脚本挂载。")
            vn_ui_click_require_module(record)

    def vn_component_require_operation(node_type):
        task = vn_bp_task or {}
        if task.get("gameRuntime") and node_type not in vn_game_host_operations: raise ValueError("常驻游戏组件不能执行依赖页面或演出的操作：" + str(node_type))
        if task.get("componentLease") and vn_ui_interface_key(task) in getattr(vn_component_end_page, "closing", ()) and node_type in vn_component_closing_operations:
            raise Exception("组件的页面关闭事件只允许同步工作；等待、导航和新异步任务已停止。")

    def vn_component_variable_binding(field_id, access="read"):
        record = vn_component_current()
        capabilities = vn_component_variable_capabilities(record["graph"], (vn_bp_task or {}).get("componentInputs", {}))
        variable = capabilities.get(field_id)
        if not variable or access == "write" and variable["access"] != "readWrite": raise Exception("组件变量字段不可读写：" + str(field_id))
        return variable

    def vn_component_variable_get(field_id):
        variable = vn_component_variable_binding(field_id)
        return vn_parameter_get(variable["id"])

    def vn_component_variable_set(field_id, value):
        variable = vn_component_variable_binding(field_id, "write")
        if not vn_component_typed_value(variable["type"], value): raise Exception("组件变量值与声明类型不一致。")
        batch = vn_ui_property_groups_prepare([], {variable["id"]: value})
        vn_ui_property_apply_batch(batch)
        return value

    def vn_component_page_bindings(page_id):
        return [binding for group in vn_script_bindings.get(page_id, {}).values() for binding in group if binding.get("version") == 2 and binding["graphId"] not in globals().get("vn_component_action_modules", ())]

    def vn_component_stage_bindings(task):
        if not task or not task.get("minigame") or "vn_stage_object_context" not in globals(): return []
        scope = vn_stage_object_context(task)
        if not scope: return []
        bindings = []
        for item in vn_minigame_stage_object_mounts.get(scope[1], ()):
            for mount in item.get("components", ()):
                definition = vn_component_definitions.get(mount["graphId"])
                if not definition or mount["graphId"] in globals().get("vn_component_action_modules", ()): continue
                for event in definition.get("events", ()):
                    bindings.append(dict(host=item["id"], source=item["id"], stageObject=item["id"], id=mount["id"], graphId=mount["graphId"], version=2, enabled=mount.get("enabled", True), inputs=mount.get("inputs", {}), event=event["event"], eventId=event["id"], entryNodeId=event.get("entryNodeId"), scriptFunction=event.get("scriptFunction"), intervalSeconds=event.get("intervalSeconds"), message=event.get("message")))
        return bindings

    def vn_component_bindings(task):
        if task.get("gameRuntime"): return vn_game_host_bindings
        return vn_component_page_bindings(task["page"]) + vn_component_stage_bindings(task)

    def vn_component_binding_active(binding, task):
        if not binding.get("enabled", True): return False
        if task.get("gameRuntime"): return vn_game_host_mount_active(binding["host"], binding["id"], binding["graphId"])
        if binding.get("stageObject"):
            item = vn_stage_object_definition(binding["stageObject"], task)
            return bool(item and vn_stage_object_present(item))
        return vn_ui_component_active(binding["host"]) and vn_ui_component_active(binding.get("source", binding["host"]))

    def vn_component_stage_instance_alive(task):
        instance = (task or {}).get("componentInstance")
        return bool(instance and task.get("stageObject") == instance[0] and any(binding["host"] == instance[0] and binding["id"] == instance[1] and binding["graphId"] == task.get("componentGraph") and vn_component_binding_active(binding, task) for binding in vn_component_stage_bindings(task)))

    def vn_component_page_mount(page_id, task=None):
        task = task or vn_bp_task_create(page_id)
        if not task or not vn_bp_task_alive(task) or (task.get("native") or {}).get("retained"): return
        for binding in vn_component_bindings(task):
            owner = dict(task, stageObject=binding.get("stageObject"))
            vn_component_mount(owner, binding["host"], binding["id"], binding["graphId"], vn_component_binding_active(binding, task))

    def vn_component_stage_event(task, host_id, event, payload=None):
        if not task or not vn_bp_task_alive(task): return
        for binding in vn_component_stage_bindings(task):
            if binding["host"] != host_id: continue
            vn_component_mount(dict(task, stageObject=host_id), host_id, binding["id"], binding["graphId"], vn_component_binding_active(binding, task))
            if binding["event"] == event: vn_component_dispatch_binding(task, binding, payload)

    def vn_component_arguments(binding, payload, task):
        arguments = {name: value for name, value in vn_script_binding_defaults.get(binding["graphId"], {}).items() if value is not None}
        fields = {parameter["id"]: parameter for parameter in vn_component_input_fields.get(binding["graphId"], ())}
        for parameter, source in binding["inputs"].items():
            kind = source.get("source")
            if kind == "constant": value = source["value"]
            elif kind == "component": value = source["componentId"]
            elif kind == "object": value = source["objectId"]
            elif kind == "asset": value = source["assetId"]
            elif kind == "variable": value = source["variableId"]
            elif kind == "list": value = source["values"]
            elif kind == "self": value = binding["host"]
            elif kind == "parameter": value = vn_parameter_get(source["parameterId"])
            elif kind == "pageInput":
                if source["pageId"] != task["page"]: raise Exception("组件页面输入必须来自当前页面。")
                record = vn_ui_interface_records.get(vn_ui_interface_key(task), {})
                value = record.get("inputs", {}).get(source["parameterId"], arguments.get(parameter))
            elif kind in ("value", "previous", "message", "count", "elapsed", "source", "messageName"):
                value = payload.get(kind)
                metadata = fields.get(parameter, {})
                field = metadata.get("field")
                expected = field and ("string" if field["type"] in ("enum", "color", "variable", "object") else field["type"])
                compatible = isinstance(value, bool) if expected == "boolean" else isinstance(value, (int, float)) and not isinstance(value, bool) if expected == "number" else isinstance(value, (list, tuple)) if expected == "list" else isinstance(value, dict) if expected == "uiTransform" else isinstance(value, str)
                if value is None or not metadata.get("required", False) and expected and not compatible: value = arguments.get(parameter)
            else: continue
            if value is not None: arguments[parameter] = vn_component_copy(value)
            else: arguments.pop(parameter, None)
        return vn_component_inputs_require(binding["graphId"], arguments, task)

    def vn_component_dispatch_binding(task, binding, payload=None):
        global vn_bp_task
        if binding["graphId"] in globals().get("vn_component_action_modules", ()): return
        if not vn_bp_task_alive(task) or not binding.get("enabled", True) or ((task or {}).get("native") or {}).get("retained"): return
        if vn_ui_interface_key(task) in getattr(vn_component_end_page, "closing", ()) and binding.get("event") != "hide": return
        host, mount = binding["host"], binding["id"]
        if not vn_component_binding_active(binding, task): return
        task = dict(task, stageObject=binding.get("stageObject"))
        record = vn_component_mount(task, host, mount, binding["graphId"])
        record = vn_component_set_active(record["key"], True)
        lease = vn_component_lease(record)
        if not vn_component_lease_alive(lease): return
        payload = dict(payload or {})
        payload["self"] = host
        payload["source"] = binding.get("source", host)
        if binding.get("stageObject"): payload["stageObject"] = binding["stageObject"]
        definition = vn_component_definitions[binding["graphId"]]
        if binding.get("event") == "message" and binding.get("message") not in definition.get("capabilities", {}).get("receives", ()):
            raise Exception("组件未声明收到消息的能力。")
        owner = task if binding.get("stageObject") or task.get("gameRuntime") else vn_ui_component_bind_task(task, host, binding.get("source"))
        current = dict(owner, componentInstance=(host, mount), componentGraph=binding["graphId"], componentLease=lease, componentEvent=vn_component_copy(payload), componentEventId=binding.get("eventId"), componentFunction=binding.get("scriptFunction"))
        previous = vn_bp_task
        vn_bp_task = current
        try:
            arguments = vn_component_arguments(binding, payload, current)
            current["componentInputs"] = arguments
            vn_component_track_variables(record, vn_component_variable_capabilities(binding["graphId"], arguments))
            if binding["graphId"] in vn_script_programs:
                return vn_component_script_execute(binding["graphId"], arguments, (host, mount))
            return vn_run_blueprint(binding["graphId"], event_id=binding.get("entryNodeId"), page_id=task["page"], component_instance=(host, mount), component_inputs=arguments)
        finally:
            vn_bp_task = previous

    def vn_component_variable_capabilities(graph_id, arguments):
        result = {}
        for capability in vn_component_definitions.get(graph_id, {}).get("capabilities", {}).get("variables", ()):
            field, access = capability["fieldId"], capability["access"]
            value = arguments.get(field)
            if value is None or value == "": continue
            values = value if isinstance(value, list) else [value]
            for index, identity in enumerate(values):
                variable = vn_component_variables.get(identity)
                if not variable or variable["type"] not in ("string", "number", "boolean", "asset") or access == "readWrite" and variable["readonly"]:
                    raise Exception("组件变量能力引用了不可读写的变量。")
                result[field + ":" + str(index) if isinstance(value, list) else field] = dict(id=identity, type=variable["type"], access=access)
        return result

    def vn_component_track_variables(record, capabilities):
        current = vn_component_instances.get(record["key"])
        if not current or current["epoch"] != record["epoch"]: return
        previous = set(current.get("writableVariables", ()))
        resolved = {value["id"] for value in capabilities.values() if value["access"] == "readWrite" and "vn_var_" + value["id"] in vn_component_dialogue_variables}
        if not resolved.issubset(previous): vn_component_put(current["key"], dict(current, writableVariables=sorted(previous | resolved)))

    def vn_component_capabilities(graph_id, arguments):
        definition = vn_component_definitions.get(graph_id, {})
        declared = definition.get("capabilities", {})
        result = dict(variables=vn_component_variable_capabilities(graph_id, arguments), state={field["id"]: dict(type=field["type"], itemType=field.get("itemType")) for field in definition.get("state", ())}, components={}, messages={}, functions={})
        for capability in declared.get("objects", ()):
            value = arguments.get(capability["fieldId"])
            if value is None or value == "": continue
            values = value if isinstance(value, list) else [value]
            for identity in values:
                vn_script_component(identity)
                access = dict(result["components"].get(identity, {}), read=["text", "numberValue"])
                if capability["access"] == "write": access["write"] = ["text", "numberValue"]
                result["components"][identity] = access
        for name in declared.get("emits", ()):
            message = next((message for message in definition.get("messages", ()) if message["name"] == name), None)
            if message is None: raise Exception("组件消息能力缺少声明。")
            result["messages"][name] = dict(type=message.get("payloadType", "void"))
        for identity in declared.get("functions", ()):
            function = vn_component_functions.get(identity)
            if function is None: raise Exception("组件同步函数能力引用已不存在。")
            result["functions"][identity] = function
        return result

    def vn_component_script_execute(graph_id, arguments, component_instance=None):
        vn_component_require_entry(graph_id)
        program = vn_script_programs.get(graph_id)
        function_name = (vn_bp_task or {}).get("componentFunction") if (vn_bp_task or {}).get("componentGraph") == graph_id else None
        if function_name and program:
            program = program.get("functions", {}).get(function_name)
        if not program: raise Exception("组件脚本事件函数已不存在。")
        record = vn_component_current(False)
        if record and record["graph"] != graph_id: record = None
        capabilities = vn_component_capabilities(graph_id, arguments) if record else dict(variables={}, state={}, components={}, messages={}, functions={})
        host = dict(capabilities=capabilities, get=lambda identity, property: vn_ui_get(vn_script_component(identity), property), getVariable=vn_parameter_get, getState=vn_component_state_get, step=lambda: (vn_bp_execution_step(), True)[1], instance=str((vn_bp_task or {}).get("componentLease")))
        if "vn_component_call_transaction" in globals(): host["callBlueprint"] = vn_component_call_transaction
        result = vn_script_v2_evaluate(program, arguments, host)
        journal = result["journal"]
        if record and record.get("clickInvocation"):
            output = vn_ui_click_modules[graph_id].get("scriptOutput")
            vn_ui_click_module_outputs(graph_id, {output: result.get("value")} if program["output"] != "void" else {})
        if not record and (journal["stateWrites"] or journal["messages"] or journal["variableWrites"] or journal["writes"]):
            raise Exception("普通脚本调用没有组件能力宿主，写入已取消。")
        if record: vn_component_apply_journal(record, capabilities, journal)
        return result.get("value")

    def vn_component_apply_journal(record, capabilities, journal):
        lease = vn_component_lease(record)
        updated = vn_component_state_changes(lease, {write["id"]: write["value"] for write in journal["stateWrites"]})
        parameters = {}
        writable = {capability["id"]: capability for capability in capabilities["variables"].values() if capability["access"] == "readWrite"}
        for write in journal["variableWrites"]:
            declaration = writable.get(write["id"])
            if not declaration or not vn_component_typed_value(declaration["type"], write["value"]): raise Exception("事务包含未声明或无效的变量写入。")
            parameters[write["id"]] = write["value"]
        grouped = {}
        for write in journal["writes"]:
            identity, property = write["componentId"], write["property"]
            if property not in capabilities["components"].get(identity, {}).get("write", ()): raise Exception("事务包含未声明的对象写入。")
            vn_script_component(identity)
            grouped.setdefault(identity, {})[property] = write["value"]
        messages = vn_component_prepare_messages(record["task"], journal["messages"], lease)
        for message in journal["messages"]:
            declaration = capabilities["messages"].get(message["name"])
            if declaration is None or declaration.get("type", "void") == "void" and message.get("value") is not None or declaration.get("type", "void") != "void" and not vn_component_typed_value(declaration["type"], message.get("value")):
                raise Exception("事务包含未声明或不匹配的消息。")
        batch = vn_ui_property_groups_prepare([(identity, [(property, value, "override") for property, value in values.items()]) for identity, values in grouped.items()], parameters)
        for identity in batch[0][0]: vn_component_guard_variable(identity, "write")
        if not vn_component_lease_alive(lease): raise Exception("组件实例失效，全部写入已取消。")
        if record.get("clickInvocation"): vn_ui_click_require_module(record)
        vn_component_commit_batch(record, updated, messages, batch)

    def vn_component_commit_batch(record, updated, messages, batch):
        global vn_component_instances, vn_component_messages, vn_component_message_serial, vn_ui_overrides, vn_ui_animations
        prepared, preferences, clear_overrides, effects = batch
        parameters, local_values, changes = prepared
        if preferences: raise Exception("组件事务不能直接修改玩家设置。")
        overrides = dict(vn_ui_overrides)
        for (identity, property), value in local_values.items(): overrides[identity] = dict(overrides.get(identity, {}), **{property: value})
        for parameter_id in parameters:
            for identity, property in vn_ui_parameter_readers.get(parameter_id, ()):
                candidate = dict(overrides.get(identity, {}))
                candidate.pop(property, None)
                overrides[identity] = candidate
        for identity, property in clear_overrides:
            candidate = dict(overrides.get(identity, {}))
            candidate.pop(property, None)
            overrides[identity] = candidate
        replaced = set(local_values) | set(clear_overrides)
        animations = {}
        for key, value in vn_ui_animations.items():
            control = vn_ui_property_controls.get(key[0], {}).get(key[1])
            if key not in replaced and not (control and control.get("mode") == "sync" and control.get("parameterId") in parameters): animations[key] = value
        owners = [(persistent if vn_parameter_info[identity]["persistent"] else renpy.store, "vn_var_" + identity, value) for identity, value in parameters.items()]
        absent = object()
        previous_values = [(owner, name, getattr(owner, name, absent)) for owner, name, value in owners]
        previous = (vn_component_instances, vn_component_messages, vn_component_message_serial, vn_ui_overrides, vn_ui_animations, getattr(vn_parameter_commit_values, "pending", set()))
        pending = set(previous[-1]) | {identity for identity in parameters if vn_parameter_info[identity]["persistent"]}
        instances = dict(vn_component_instances)
        instances[record["key"]] = updated
        try:
            for owner, name, value in owners: setattr(owner, name, value)
            if "vn_game_parameter_slots" in globals(): vn_game_apply_settings(vn_game_parameter_effects(parameters))
            vn_component_instances = instances
            vn_component_messages = list(vn_component_messages) + messages
            if messages: vn_component_message_serial = messages[-1]["sequence"]
            vn_ui_overrides, vn_ui_animations = overrides, animations
            vn_parameter_commit_values.pending = pending
        except BaseException:
            vn_component_instances, vn_component_messages, vn_component_message_serial, vn_ui_overrides, vn_ui_animations, vn_parameter_commit_values.pending = previous
            for owner, name, value in previous_values:
                if value is absent:
                    if hasattr(owner, name): delattr(owner, name)
                else: setattr(owner, name, value)
            raise
        failures = []
        for label, effect in (("刷新界面", lambda: vn_ui_property_changes_applied(changes, effects)), ("保存跨周目变量", vn_parameter_flush_animations), ("保留存档状态", renpy.retain_after_load), ("重绘界面", renpy.restart_interaction)):
            try: effect()
            except Exception as error:
                failures.append(label + "：" + str(error))
        vn_component_commit_batch.effect_failures = tuple(failures)
        if failures and hasattr(renpy, "log"):
            try: renpy.log("组件事务已提交，后续操作失败：" + "；".join(failures))
            except Exception: pass

    def vn_component_presented(task):
        if not vn_bp_task_alive(task): return False
        if task.get("gameRuntime"): return True
        if task.get("page") and task["page"] == globals().get("vn_game_ui_page"): return True
        native = task.get("native")
        if native:
            screen = vn_ui_native_page_screen(native)
            menu = vn_ui_native_current_menu()
            if menu and menu.get("token") != native.get("token") and not native.get("confirmation"): return False
            return bool(screen is not None and renpy.get_screen(tuple(native["screen"]), layer=native["layer"]) is screen and not vn_game_flow_transition_page_held(native))
        if task.get("minigame"): return renpy.get_screen("vn_minigame_custom") is not None
        return task.get("page") in vn_ui_visible_page_order() and not vn_game_flow_transition_page_held(vn_ui_page_sessions.get(task.get("page")))

    def vn_component_end_page(page_record, completion=None):
        task, page_key = page_record["task"], page_record["key"]
        closing = getattr(vn_component_end_page, "closing", set())
        if page_key in closing: return completion
        vn_component_end_page.closing = closing | {page_key}
        before_outputs = dict(vn_ui_interface_records.get(page_key, page_record).get("outputs", {})) if "vn_ui_interface_records" in globals() else {}
        failures = []
        try:
            if page_key not in globals().get("vn_ui_interface_recovery", {}) and vn_bp_task_alive(task):
                for binding in vn_component_bindings(task):
                    if binding["event"] != "hide" or vn_component_key(task, binding["host"], binding["id"]) not in vn_component_instances: continue
                    try: vn_component_dispatch_binding(task, binding)
                    except Exception as error: failures.append(dict(graph=binding["graphId"], event=binding.get("eventId"), message=str(error)))
        finally:
            vn_component_close_page(page_key)
            vn_component_end_page.closing = getattr(vn_component_end_page, "closing", set()) - {page_key}
        vn_component_end_page.failures = tuple(failures)
        if failures:
            try:
                renpy.log("组件页面关闭事件失败：" + str(failures))
                renpy.notify("页面已关闭，但组件关闭事件失败。请查看运行日志。")
            except Exception: pass
        if completion is not None and "vn_ui_interface_records" in globals():
            current = vn_ui_interface_records.get(page_key, page_record)
            outputs = dict(completion.get("outputs", {}))
            outputs.update({key: value for key, value in current.get("outputs", {}).items() if key not in before_outputs or before_outputs[key] != value})
            return dict(completion, **vn_ui_interface_completion(task["page"], completion.get("result", ""), completion.get("reason", "completed"), outputs, current))
        return completion

    def vn_component_dispatch_page_message(message, binding, payload):
        vn_run_blueprint(binding["graph"], event_id=binding["entry"], event_values={binding["entry"]: payload}, page_id=binding["page"], page_task=message["task"])

    def vn_component_message_payload(message):
        payload = dict(sender=(message.get("sender") or ("", ""))[0], messageName=message["name"])
        if message["payload"] is not None: payload.update(value=message["payload"], message=message["payload"])
        return payload

    def vn_component_running_timers():
        return {(task["componentLease"][0], task["componentEventId"]) for task in globals().get("vn_running_blueprint_events", {}).values() if task.get("componentLease") and task.get("componentEventId") and vn_bp_task_alive(task)}

    def vn_component_delivery_busy(delivery):
        recipient = (delivery or {}).get("active")
        if not recipient: return False
        binding = recipient["binding"]
        graph = binding["graphId"] if recipient["kind"] == "component" else binding["graph"]
        entry = binding.get("entryNodeId") if recipient["kind"] == "component" else binding.get("entry")
        label = graph + ("__" + entry if entry else "")
        instance = (binding["host"], binding["id"]) if recipient["kind"] == "component" else None
        return any(key[0] == label and (instance is None or tuple(task.get("componentInstance") or ()) == instance) and task.get("page") and vn_ui_interface_key(task) == delivery["message"]["pageKey"] and vn_bp_task_alive(task) for key, task in globals().get("vn_running_blueprint_events", {}).items())

    def vn_component_poll():
        global vn_component_messages, vn_component_timer_queue, vn_component_message_delivery, vn_component_message_budget
        if getattr(vn_component_poll, "running", False): return
        vn_component_poll.running = True
        pending = []
        try:
            now, context = renpy.display.core.get_time(), renpy.game.context()
            previous, samples = getattr(vn_component_poll, "samples", {}), {}
            callbacks = {key: owner for key, owner in getattr(vn_component_poll, "callbacks", {}).items() if any(owner is current for current in renpy.game.contexts)}
            vn_component_poll.callbacks = callbacks
            queued = {(item["lease"][0], item["delivery"]["eventId"]) for item in vn_component_timer_queue if item.get("lease")}
            executing = vn_component_running_timers()
            for key, record in list(vn_component_instances.items()):
                native = record["task"].get("native") or {}
                if native.get("navigation") is not None and not native.get("closed") or key[:-2] in getattr(vn_component_end_page, "closing", ()):
                    continue
                if not vn_bp_task_alive(record["task"]):
                    if native and "vn_ui_native_pages_prune" in globals():
                        vn_ui_native_pages_prune()
                        if native.get("navigation") is not None and not native.get("closed"): continue
                    page_record = globals().get("vn_ui_interface_records", {}).get(key[:-2])
                    if page_record and "vn_ui_interface_end" in globals():
                        vn_ui_interface_end(page_record, vn_ui_interface_completion(page_record["page"], "", "navigated", record=page_record))
                    else:
                        vn_component_close_page(key[:-2])
                    continue
                if record.get("clickInvocation"):
                    run = globals().get("vn_ui_click_runs", {}).get(record["clickInvocation"])
                    vn_component_set_active(key, bool(run and "result" not in run and vn_ui_interaction_task(run["lease"]) is not None))
                    continue
                bindings = vn_component_bindings(record["task"])
                active = any(binding["host"] == record["host"] and binding["id"] == record["mount"] and vn_component_binding_active(binding, record["task"]) for binding in bindings)
                record = vn_component_set_active(key, active)
                if not record["timers"]: continue
                if any(timer["running"] and (key, event_id) not in queued and (key, event_id) not in callbacks and (key, event_id) not in executing for event_id, timer in record["timers"].items()):
                    record = vn_component_put(key, dict(record, timers={event_id: dict(timer, running=timer["running"] and ((key, event_id) in queued or (key, event_id) in callbacks or (key, event_id) in executing)) for event_id, timer in record["timers"].items()}))
                presented = active and vn_component_presented(record["task"])
                prior = previous.get(key)
                seconds = max(0.0, now - prior[1]) if presented and prior and prior[0] is record["timers"] and (prior[2] is context or record["task"].get("gameRuntime") or record["task"].get("page") == globals().get("vn_game_ui_page")) else 0.0
                deliveries = vn_component_advance_timers(key, seconds, presented)
                record = vn_component_instances.get(key)
                if not record: continue
                if presented: samples[key] = (record["timers"], now, context)
                for delivery in deliveries:
                    lease = vn_component_lease(record)
                    binding = next((binding for binding in bindings if binding["host"] == record["host"] and binding["id"] == record["mount"] and binding.get("eventId") == delivery["eventId"]), None)
                    pending.append(dict(task=record["task"], binding=binding, lease=lease, delivery=delivery))
                    if len(pending) > 4096: raise Exception("组件定时事件超过本次执行预算。")
            vn_component_poll.samples = samples
            if pending: vn_component_timer_queue = list(vn_component_timer_queue) + pending
        finally:
            vn_component_poll.running = False
        owners = tuple(owner for owner in getattr(vn_component_poll, "dispatch_contexts", ()) if any(owner is current for current in renpy.game.contexts))
        if any(owner is context for owner in owners): return
        vn_component_poll.dispatch_contexts = owners + (context,)
        try:
            vn_component_dispatch_batch()
            if not owners and not vn_component_messages and vn_component_message_delivery is None: vn_component_message_budget = 0
        finally:
            vn_component_poll.dispatch_contexts = owners

    def vn_component_dispatch_batch():
        global vn_component_timer_queue
        delivered = 0
        while True:
            if vn_component_messages or vn_component_message_delivery: vn_component_drain_messages()
            if not vn_component_timer_queue: return
            if delivered >= 4096: raise Exception("组件定时回调超过本次执行预算。")
            item, vn_component_timer_queue = vn_component_timer_queue[0], list(vn_component_timer_queue[1:])
            task, binding, lease, delivery = item["task"], item["binding"], item["lease"], item["delivery"]
            delivered += 1
            callback_key = (lease[0], delivery["eventId"]) if lease else None
            if callback_key: vn_component_poll.callbacks[callback_key] = renpy.game.context()
            try:
                if binding and vn_component_lease_alive(lease):
                    timer = vn_component_instances[lease[0]]["timers"].get(delivery["eventId"], delivery)
                    vn_component_dispatch_binding(task, binding, dict(count=timer["count"], elapsed=timer["elapsed"]))
            finally:
                if callback_key: vn_component_poll.callbacks.pop(callback_key, None)
                vn_component_finish_delivery(lease, delivery["eventId"])

    def vn_component_finish_delivery(lease, event_id):
        vn_component_finish_timer(lease, event_id)
        current = vn_component_instances.get(lease[0]) if lease else None
        sample = getattr(vn_component_poll, "samples", {}).get(lease[0]) if lease else None
        if current and sample: vn_component_poll.samples[lease[0]] = (current["timers"], sample[1], sample[2])

    def vn_component_drain_messages():
        global vn_component_messages, vn_component_message_delivery, vn_component_message_budget, vn_component_timer_queue
        if vn_component_delivery_busy(vn_component_message_delivery): return
        if getattr(vn_component_poll, "messages_running", False) and any(getattr(vn_component_poll, "messages_context", None) is current for current in renpy.game.contexts): return
        vn_component_poll.messages_running = True
        vn_component_poll.messages_context = renpy.game.context()
        try:
            while vn_component_messages or vn_component_message_delivery:
                if vn_component_message_delivery is None:
                    if vn_component_message_budget >= 256:
                        vn_component_messages = []
                        pending, vn_component_timer_queue = vn_component_timer_queue, []
                        for item in pending: vn_component_finish_delivery(item["lease"], item["delivery"]["eventId"])
                        vn_component_message_budget = 0
                        renpy.retain_after_load()
                        raise Exception("组件消息连锁超过 256 条，已停止，避免无限循环。")
                    message = vn_component_shift_message()
                    vn_component_message_budget += 1
                    if not vn_bp_task_alive(message["task"]) or message["pageKey"] in getattr(vn_component_end_page, "closing", ()): continue
                    recipients = [dict(kind="component", binding=binding) for binding in vn_component_bindings(message["task"]) if binding["event"] == "message" and binding.get("message") == message["name"]]
                    recipients += [dict(kind="page", binding=binding) for binding in vn_component_page_messages if binding["page"] == message["task"]["page"] and binding["message"] == message["name"]]
                    vn_component_message_delivery = dict(message=message, recipients=recipients, cursor=0)
                delivery = vn_component_message_delivery
                message = delivery["message"]
                if not vn_bp_task_alive(message["task"]) or message["pageKey"] in getattr(vn_component_end_page, "closing", ()) or delivery["cursor"] >= len(delivery["recipients"]):
                    vn_component_message_delivery = None
                    continue
                recipient = delivery["recipients"][delivery["cursor"]]
                vn_component_message_delivery = dict(delivery, cursor=delivery["cursor"] + 1, active=recipient)
                renpy.retain_after_load()
                payload = vn_component_message_payload(message)
                binding = recipient["binding"]
                try:
                    if recipient["kind"] == "component": vn_component_dispatch_binding(message["task"], binding, payload)
                    else: vn_component_dispatch_page_message(message, binding, payload)
                finally:
                    if vn_component_message_delivery and vn_component_message_delivery["message"]["sequence"] == message["sequence"]:
                        vn_component_message_delivery = {key: value for key, value in vn_component_message_delivery.items() if key != "active"}
        finally:
            vn_component_poll.messages_running = False
            vn_component_poll.messages_context = None

    def vn_component_after_load():
        global vn_component_instances
        vn_component_poll.samples = {}
        vn_component_poll.running = False
        vn_component_poll.callbacks = {}
        vn_component_poll.dispatch_contexts = ()
        vn_component_poll.messages_running = False
        vn_component_poll.messages_context = None
        vn_component_end_page.closing = set()
        queued = {(item["lease"][0], item["delivery"]["eventId"]) for item in vn_component_timer_queue} | vn_component_running_timers()
        vn_component_instances = {key: dict(record, timers={event_id: dict(timer, running=(key, event_id) in queued) for event_id, timer in record["timers"].items()}) for key, record in vn_component_instances.items()}
`;
