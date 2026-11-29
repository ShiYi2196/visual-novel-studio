import { behaviorScriptProblem, compileBehaviorScript } from '../core/behavior-script';
import { effectiveUiComponents, type Project, type UiComponent } from '../core/model';
import { projectGraphs } from '../core/project-resources';
import { parameterSuits } from '../core/game-data';
import { uiRepeatRow } from '../core/ui-repeat';
import { uiBehaviorPageDispatch } from '../core/ui-behavior-dispatch';
import { pythonBlockLiteral } from './literals';
import { componentDefinitionV2 } from '../core/component-v2-contract';
import { createBehaviorScriptInterpreter } from './behavior-script-interpreter';

export function createBehaviorScriptRuntime(project: Project): string {
  const scripts = Object.fromEntries(projectGraphs(project).filter(graph => graph.script).map(graph => {
    const problem = behaviorScriptProblem(graph); if (problem) throw new Error('脚本函数“' + graph.name + '”：' + problem);
    return [graph.id, { ...compileBehaviorScript(graph.script!.source, { version: graph.script!.version }), defaults: Object.fromEntries(graph.exposedInputs.map(pin => [pin.id, componentDefinitionV2(graph)?.fields?.[pin.id]?.defaultValue ?? pin.defaultValue])) }];
  }));
  const pages = new Map<string, UiComponent[]>();
  for (const component of effectiveUiComponents(project.ui)) {
    const id = 'ui:' + component.page, peers = pages.get(id);
    if (peers) peers.push(component); else pages.set(id, [component]);
  }
  for (const page of project.ui.customPages) pages.set(page.id, page.components);
  const defaults = new Map<string, Record<string, unknown>>(projectGraphs(project).filter(graph => componentDefinitionV2(graph)).map(graph => [graph.id, Object.fromEntries(graph.exposedInputs.map(pin => [pin.id, componentDefinitionV2(graph)?.fields?.[pin.id]?.defaultValue ?? pin.defaultValue]))]));
  const inputPages = new Map<string, string>();
  const bindings = Object.fromEntries([...pages].flatMap(([pageId, peers]) => {
    const { entries } = uiBehaviorPageDispatch(project, peers);
    return entries.size ? [[pageId, Object.fromEntries([...entries].map(([key, group]) => [key, group.map(({ host, behavior, graph, source, eventId, entryNodeId, scriptFunction, intervalSeconds, message }) => {
      if (!defaults.has(graph.id)) defaults.set(graph.id, Object.fromEntries(graph.exposedInputs.map(pin => [pin.id, componentDefinitionV2(graph)?.fields?.[pin.id]?.defaultValue ?? pin.defaultValue])));
      if (behavior.definition && (behavior.event === 'textCommitted' || behavior.event === 'valueChanged')) inputPages.set(source.id, pageId);
      return { host: host.id, id: behavior.id, graphId: graph.id, inputs: behavior.inputs, ...(componentDefinitionV2(graph) ? { version: 2, source: source.id, event: behavior.event, eventId, entryNodeId, scriptFunction, intervalSeconds, message } : {}), ...(behavior.enabled === false ? { enabled: false } : {}), ...(behavior.definition ? { definition: true } : {}) };
    })]))]] : [];
  }));
  const repeated = [...pages.values()].flatMap(peers => peers.some(component => component.repeat) ? peers.filter(component => uiRepeatRow(peers, component)).map(component => component.id) : []);
  return `init python:
    vn_script_programs = ${pythonBlockLiteral(scripts, 1)}
    vn_script_bindings = ${pythonBlockLiteral(bindings, 1)}
    vn_script_binding_defaults = ${pythonBlockLiteral(Object.fromEntries(defaults), 1)}
    vn_script_input_pages = ${pythonBlockLiteral(Object.fromEntries(inputPages), 1)}
    vn_script_instance_graphs = {(page, entry["host"], entry["id"]): entry["graphId"] for page, groups in vn_script_bindings.items() for entries in groups.values() for entry in entries}
    vn_script_readable_parameters = ${pythonBlockLiteral(project.variables.filter(variable => parameterSuits(variable)).map(variable => variable.id), 1)}
    vn_script_repeated_components = ${pythonBlockLiteral(repeated, 1)}
${createBehaviorScriptInterpreter().split('\n').map(line => line ? '    ' + line : '').join('\n')}

    def vn_bp_execution_step():
        if not vn_bp_task_alive(vn_bp_task):
            raise Exception("组件所属页面实例已关闭或任务已取消。")
        task = vn_bp_task
        if task is None: return
        handle = task.get("async")
        if handle:
            record = dict(vn_bp_async_tasks.get(handle, {}))
            record["steps"] = record.get("steps", 0) + 1
            vn_bp_async_put(handle, record)
            steps = record["steps"]
        else:
            task["steps"] = task.get("steps", 0) + 1
            steps = task["steps"]
        if steps > 100000:
            raise Exception("蓝图和脚本函数累计超过 100000 个执行步骤，已停止。")

    def vn_script_valid(value, kind):
        import math, re
        if kind == "void": return value is None
        if kind == "component": return isinstance(value, str) and re.fullmatch("[a-z][a-z0-9_]{0,63}", value) is not None
        if kind == "number": return not isinstance(value, bool) and isinstance(value, (int, float)) and math.isfinite(value)
        if kind == "boolean": return isinstance(value, bool)
        return isinstance(value, str) and len(value.encode("utf-16-le", "surrogatepass")) <= 65536

    def vn_script_text(value):
        if isinstance(value, bool): return "true" if value else "false"
        if isinstance(value, (int, float)):
            if value == 0: return "0"
            text = repr(float(value)).lower()
            if "e" in text:
                mantissa, exponent = text.split("e")
                power = int(exponent)
                if -6 <= power < 21:
                    import decimal
                    return format(decimal.Decimal(text), "f")
                return mantissa.removesuffix(".0") + "e" + ("+" if power >= 0 else "-") + str(abs(power))
            return text.removesuffix(".0")
        return str(value)

    def vn_script_component(component_id):
        vn_ui_lifecycle_require_operation("setUiProperty")
        if component_id in vn_script_repeated_components:
            raise Exception("脚本函数不能访问按数据重复的记录行；记录内容请使用属性的数据来源。")
        if component_id not in vn_ui_defaults:
            raise Exception("目标组件不存在。")
        page = vn_ui_component_pages.get(component_id)
        owner = (vn_bp_task or {}).get("page")
        if owner and owner != page:
            raise Exception("脚本函数只能访问所属页面的组件。")
        if not vn_bp_task_alive(vn_bp_task):
            raise Exception("组件所属页面实例已关闭。")
        return component_id

    def vn_script_bound_component(component_id):
        return vn_script_component(component_id) if (vn_bp_task or {}).get("componentInstance") else component_id

    def vn_script_execute(graph_id, arguments, component_instance=None):
        import math
        program = vn_script_programs.get(graph_id)
        if program is None: raise Exception("脚本函数不存在。")
        if program.get("version") == 2:
            return vn_component_script_execute(graph_id, arguments, component_instance)
        owner = vn_bp_task
        state = dict(steps=0, writes=[], location=dict(line=1, column=1))
        def fail(message, location):
            instance = (vn_bp_task or {}).get("pageToken")
            raise Exception("函数“" + program["name"] + "” 第 " + str(location["line"]) + " 行，第 " + str(location["column"]) + " 列（实例 " + str(instance) + "）：" + message)
        def step(location):
            state["location"] = location
            state["steps"] += 1
            if state["steps"] > 4096: fail("达到第一版脚本函数同步执行预算；等待请使用蓝图，有限循环可使用第二版脚本实现。", location)
            vn_bp_execution_step()
        def evaluate(expression, scope):
            step(expression)
            kind, result = expression["kind"], None
            if kind == "literal": result = expression["value"]
            elif kind == "name": result = scope.get(expression["name"])
            elif kind == "unary":
                value = evaluate(expression["operand"], scope)
                result = not value if expression["operator"] == "!" else -value if expression["operator"] == "-" else value
            elif kind == "conditional": result = evaluate(expression["yes"] if evaluate(expression["condition"], scope) else expression["no"], scope)
            elif kind == "binary":
                operation = expression["operator"]
                left = evaluate(expression["left"], scope)
                if operation == "&&": result = left and evaluate(expression["right"], scope)
                elif operation == "||": result = left or evaluate(expression["right"], scope)
                else:
                    right = evaluate(expression["right"], scope)
                    if operation in ("/", "%") and right == 0: fail("除数不能为 0。", expression)
                    if operation == "+": result = vn_script_text(left) + vn_script_text(right) if expression["type"] == "string" else left + right
                    elif operation == "-": result = left - right
                    elif operation == "*": result = left * right
                    elif operation == "/": result = left / right
                    elif operation == "%": result = math.fmod(left, right)
                    elif operation in ("===", "!=="):
                        equal = left.encode("utf-16-le", "surrogatepass") == right.encode("utf-16-le", "surrogatepass") if isinstance(left, str) else left == right
                        result = equal if operation == "===" else not equal
                    elif operation == "<": result = left < right
                    elif operation == "<=": result = left <= right
                    elif operation == ">": result = left > right
                    elif operation == ">=": result = left >= right
            else:
                args, name = [evaluate(argument, scope) for argument in expression["args"]], expression["name"]
                if name == "round":
                    lower = math.floor(args[0])
                    result = float(lower + 1 if args[0] - lower >= 0.5 else lower)
                elif name == "abs": result = abs(args[0])
                elif name == "floor": result = float(math.floor(args[0]))
                elif name == "ceil": result = float(math.ceil(args[0]))
                elif name == "min": result = -0.0 if min(args) == 0 and any(value == 0 and math.copysign(1, value) < 0 for value in args) else min(args)
                elif name == "max": result = 0.0 if max(args) == 0 and any(value == 0 and math.copysign(1, value) > 0 for value in args) else max(args)
                elif name == "clamp":
                    if args[1] > args[2]: fail("clamp 下限不能超过上限。", expression)
                    result = max(args[1], min(args[2], args[0]))
                elif name == "String": result = vn_script_text(args[0])
                else:
                    component_id, property = vn_script_component(args[0]), "text" if name.endswith("Text") else "numberValue"
                    if (vn_bp_task or {}).get("componentLease"): vn_component_guard_object(component_id, "write" if name.startswith("set") else "read")
                    if name.startswith("set"): state["writes"].append((component_id, property, args[1]))
                    else:
                        previous = [write[2] for write in state["writes"] if write[:2] == (component_id, property)]
                        result = previous[-1] if previous else vn_ui_get(component_id, property)
            if not vn_script_valid(result, expression["type"]): fail("操作产生了无效值、非有限数值或超长文字。", expression)
            return float(result) if expression["type"] == "number" else result
        def run(body, outer):
            scope = dict(outer)
            for statement in body:
                step(statement)
                kind = statement["kind"]
                if kind == "const": scope[statement["name"]] = evaluate(statement["expression"], scope)
                elif kind == "return": return (True, evaluate(statement["expression"], scope) if "expression" in statement else None)
                elif kind == "expression": evaluate(statement["expression"], scope)
                else:
                    returned = run(statement["yes"] if evaluate(statement["condition"], scope) else statement["no"], scope)
                    if returned[0]: return returned
            return (False, None)
        try:
            scope = {}
            for parameter in program["inputs"]:
                value = arguments.get(parameter["id"])
                if not vn_script_valid(value, parameter["type"]): fail("输入“" + parameter["id"] + "”类型或值无效。", state["location"])
                scope[parameter["id"]] = float(value) if parameter["type"] == "number" else value
            returned, result = run(program["body"], scope)
            if not vn_script_valid(result, program["output"]): fail("函数没有返回声明的结果。", state["location"])
            writes = state["writes"]
            if (vn_bp_task or {}).get("componentLease"):
                for component_id, property, value in writes: vn_component_guard_object(component_id, "write")
            if writes and component_instance is not None:
                public_targets = {scope[parameter["id"]] for parameter in program["inputs"] if parameter["type"] == "component"}
                def require_target(identity):
                    if not owner or owner is not vn_bp_task or not owner.get("page") or vn_script_instance_graphs.get((owner["page"],) + component_instance) != graph_id:
                        raise Exception("脚本所属的组件实例失效，所有写入已取消。")
                    vn_script_component(identity)
                vn_ui_set_script_targets(writes, public_targets, require_target)
            elif writes:
                if len(set(write[0] for write in writes)) > 1: fail("第一版脚本函数单次调用只能修改一个目标组件；可读取多个组件。", state["location"])
                vn_script_component(writes[0][0])
                latest = {property: value for component_id, property, value in writes}
                vn_ui_set_many(writes[0][0], [(property, value, "override") for property, value in latest.items()])
            return result
        except Exception as error:
            if str(error).startswith("函数“"): raise
            fail(str(error), state["location"])

    def vn_script_emit(component_id, event, payload=None, page_id=None):
        global vn_bp_task
        page_id = page_id or vn_ui_component_pages.get(component_id)
        if event != "show" and (component_id is None or vn_ui_component_pages.get(component_id) != page_id): return
        group = vn_script_bindings.get(page_id, {}).get(event + ":" + ("" if event == "show" else component_id), ())
        if not group: return
        previous = vn_bp_task
        event_task = vn_bp_task_create(page_id)
        source_task = vn_ui_component_bind_task(event_task, component_id)
        try:
            payload = payload or {}
            for behavior in group:
                if not vn_bp_task_alive(source_task): return
                if behavior.get("version") == 2:
                    vn_component_dispatch_binding(source_task, behavior, payload)
                    continue
                host, graph_id = behavior["host"], behavior["graphId"]
                if not behavior.get("enabled", True): continue
                vn_bp_task = vn_ui_component_bind_task(source_task, host)
                if not vn_bp_task_alive(vn_bp_task): continue
                arguments = dict(vn_script_binding_defaults[graph_id])
                for parameter, source in behavior["inputs"].items():
                    kind = source.get("source")
                    if kind == "constant": value = source["value"]
                    elif kind == "component": value = source["componentId"]
                    elif kind == "self": value = host
                    elif kind == "parameter":
                        if source["parameterId"] not in vn_script_readable_parameters: raise Exception("脚本函数不能读取记录行变量或已删除的变量。")
                        value = vn_parameter_get(source["parameterId"])
                    elif kind in ("value", "previous"): value = payload.get(kind)
                    else: continue
                    arguments[parameter] = value
                if graph_id in vn_script_programs:
                    vn_script_execute(graph_id, arguments, (host, behavior["id"]) if behavior.get("definition") else None)
                else:
                    vn_run_blueprint(graph_id, page_id=page_id, component_instance=(host, behavior["id"]), component_inputs=arguments)
                source_task["steps"] = event_task["steps"] = vn_bp_task.get("steps", 0)
        finally:
            vn_bp_task = previous

    def vn_script_page_show(page_id):
        if renpy.game.after_rollback: return
        if "vn_component_page_mount" in globals(): vn_component_page_mount(page_id)
        vn_script_emit(None, "show", page_id=page_id)
`;
}
