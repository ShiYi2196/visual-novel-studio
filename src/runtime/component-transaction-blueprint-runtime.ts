import type { Project } from '../core/model';
import { projectGraphs } from '../core/project-resources';
import { blueprintNumericInputs } from '../core/blueprint-numeric';
import { componentBlueprintTransactionAnyNodes, componentBlueprintTransactionNodes } from '../core/component-transaction-blueprint';
import { uiTransformFields } from '../core/ui-transform-value';
import { pythonBlockLiteral } from './literals';

export function createComponentTransactionBlueprintRuntime(project: Project): string {
  const graphs = projectGraphs(project).filter(graph => graph.kind === 'function');
  const serialized = pythonBlockLiteral(graphs, 1);
  return `init python:
    import math
    import re
    import json

    vn_component_blueprint_graphs = {graph["id"]: graph for graph in ${serialized}}
    vn_component_blueprint_active_calls = {}
    vn_component_blueprint_supported_nodes = set(${pythonBlockLiteral(componentBlueprintTransactionNodes, 1)})
    vn_component_blueprint_any_nodes = set(${pythonBlockLiteral(componentBlueprintTransactionAnyNodes, 1)})
    vn_component_blueprint_transform_fields = ${pythonBlockLiteral(uiTransformFields, 1)}
    vn_component_blueprint_numeric_inputs = ${pythonBlockLiteral(blueprintNumericInputs, 1)}

    def vn_component_blueprint_fail(graph, message, node=None):
        label = graph.get("name", graph.get("id", "?"))
        if node is not None:
            message = "节点“" + str(node.get("name", node.get("id", "?"))) + "”（" + str(node.get("id", "?")) + "）：" + message
        raise Exception("组件同步蓝图“" + str(label) + "”：" + message + " 全部组件写入已取消。")

    def vn_component_blueprint_type(value):
        if isinstance(value, bool): return "boolean"
        if isinstance(value, (int, float)): return "number"
        if isinstance(value, str): return "string"
        if isinstance(value, list): return "list"
        if isinstance(value, dict) and set(value).issubset(vn_component_blueprint_transform_fields): return "uiTransform"
        return "void"

    def vn_component_blueprint_utf16_length(value):
        return len(value.encode("utf-16-le", "surrogatepass")) // 2

    def vn_component_blueprint_list_item_valid(value):
        if isinstance(value, bool): return True
        if isinstance(value, (int, float)): return math.isfinite(value)
        if isinstance(value, str): return vn_component_blueprint_utf16_length(value) <= 32768
        return vn_component_blueprint_valid(value, "uiTransform")

    def vn_component_blueprint_valid(value, data_type):
        actual = vn_component_blueprint_type(value)
        if data_type == "any": return actual in ("number", "string", "boolean", "uiTransform", "list") and vn_component_blueprint_valid(value, actual)
        if data_type == "component": return isinstance(value, str) and re.fullmatch(r"[a-z][a-z0-9_]{0,63}", value) is not None
        if data_type == "asset": return isinstance(value, str) and (value == "" or re.fullmatch(r"[a-z][a-z0-9_]{0,63}", value) is not None)
        if data_type == "list": return isinstance(value, list) and len(value) <= 1024 and all(vn_component_blueprint_list_item_valid(item) for item in value)
        if data_type == "uiTransform": return isinstance(value, dict) and set(value).issubset(vn_component_blueprint_transform_fields) and all(isinstance(item, (int, float)) and not isinstance(item, bool) and math.isfinite(item) for item in value.values()) and all(value.get(key, 0) >= 0 for key in ("width", "height")) and all(0 <= value[key] <= 1 for key in ("anchorX", "anchorY", "pivotX", "pivotY", "opacity") if key in value)
        if data_type == "number": return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)
        if data_type == "boolean": return isinstance(value, bool)
        if data_type == "string": return isinstance(value, str) and vn_component_blueprint_utf16_length(value) <= 32768
        return False

    def vn_component_blueprint_text(value):
        if isinstance(value, bool): return "True" if value else "False"
        if isinstance(value, (int, float)):
            value = float(value)
            if value == 0: return "0"
            text = repr(value).lower()
            if "e" in text:
                mantissa, exponent = text.split("e")
                power = int(exponent)
                if -6 <= power < 21:
                    import decimal
                    return format(decimal.Decimal(text), "f")
                return mantissa.removesuffix(".0") + "e" + ("+" if power >= 0 else "-") + str(abs(power))
            return text.removesuffix(".0")
        if isinstance(value, str): return value
        raise Exception("格式化文字目前只支持数值、文字和开关输入。")

    def vn_component_blueprint_node_map(graph):
        return {node.get("id"): node for node in graph.get("nodes", [])}

    def vn_component_blueprint_property_rows(node):
        props = node.get("properties", {})
        if "propertyBatchVersion" not in props and "propertyWrites" not in props:
            rows = [dict(id="value", property=props.get("property", "visible"), writeMode=props.get("writeMode", "override"))]
        else:
            if props.get("propertyBatchVersion") != 1 or isinstance(props.get("propertyBatchVersion"), bool): raise Exception("此组件属性节点的数据版本尚不支持。")
            try: rows = json.loads(str(props.get("propertyWrites")))
            except Exception: raise Exception("组件属性列表无法读取。")
        if not isinstance(rows, list) or not 1 <= len(rows) <= 64: raise Exception("组件属性列表需要 1～64 项。")
        seen_ids, seen_properties = set(), set()
        result = []
        for row in rows:
            if not isinstance(row, dict) or not isinstance(row.get("id"), str) or re.fullmatch(r"value(?:_[a-z][a-zA-Z0-9_]{0,47})?", row["id"]) is None or not isinstance(row.get("property"), str) or not row["property"] or not isinstance(row.get("writeMode"), str):
                raise Exception("组件属性列表需要稳定标识、属性和赋值方式。")
            identity, property_id, mode = row["id"], row["property"], row["writeMode"]
            if identity in seen_ids: raise Exception("组件属性项的标识重复。")
            if property_id in seen_properties: raise Exception("组件属性不能重复。")
            if property_id not in ("text", "numberValue"): raise Exception("界面属性节点目前只支持“文字”和“当前数值”，不能设置“" + property_id + "”。")
            if mode != "override": raise Exception("同步组件蓝图只支持临时覆盖文字／当前数值，不支持修改绑定源。")
            expected = "string" if property_id == "text" else "number"
            if not any(pin.get("id") == identity and pin.get("direction") == "input" and pin.get("dataType") == expected for pin in node.get("pins", [])):
                raise Exception("属性“" + property_id + "”的赋值引脚缺失或类型不符，请同步节点引脚。")
            seen_ids.add(identity)
            seen_properties.add(property_id)
            result.append(dict(id=identity, property=property_id, writeMode=mode))
        if not any(pin.get("id") == "componentId" and pin.get("direction") == "input" and pin.get("dataType") == "component" for pin in node.get("pins", [])):
            raise Exception("缺少界面组件目标引脚。")
        return result

    def vn_component_blueprint_validate(graph_id, stack=None, done=None):
        stack = list(stack or [])
        if done is None: done = {}
        graph = vn_component_blueprint_graphs.get(graph_id)
        if graph is None: raise Exception("嵌套同步蓝图“" + str(graph_id) + "”不存在。")
        if graph_id in stack: vn_component_blueprint_fail(graph, "同步函数存在递归调用。")
        completed_height = done.get(graph_id)
        if len(stack) + (completed_height if completed_height is not None else 1) > 16: vn_component_blueprint_fail(graph, "同步函数嵌套不能超过 16 层。")
        if completed_height is not None: return done
        if len(done) + len(stack) >= 128: vn_component_blueprint_fail(graph, "同步调用涉及过多函数。")
        if graph.get("kind") != "function" or graph.get("native") or graph.get("script") or graph.get("componentDefinition") or graph.get("timeline") or graph.get("timelineComponent") or graph.get("performanceKind"):
            vn_component_blueprint_fail(graph, "只支持不含组件定义、脚本、原生代码或时间轴的普通同步辅助函数。")
        nodes = graph.get("nodes", [])
        if len(nodes) > 512 or len(graph.get("links", [])) > 2048: vn_component_blueprint_fail(graph, "蓝图节点或连线数量超出同步执行上限。")
        node_ids = [node.get("id") for node in nodes]
        if len(set(node_ids)) != len(node_ids): vn_component_blueprint_fail(graph, "蓝图节点标识重复。")
        events = [node for node in nodes if node.get("type") == "event"]
        if len(events) != 1: vn_component_blueprint_fail(graph, "同步蓝图必须且只能有一个“事件”开始节点。", events[1] if len(events) > 1 else None)
        if len(graph.get("exposedOutputs", [])) > 1: vn_component_blueprint_fail(graph, "同步蓝图最多只能有一个返回值。")
        for pins in (graph.get("exposedInputs", []), graph.get("exposedOutputs", [])):
            input_ids = set()
            for pin in pins:
                if pin.get("id") in input_ids: vn_component_blueprint_fail(graph, "蓝图参数标识重复。")
                input_ids.add(pin.get("id"))
                if pin.get("dataType") not in ("string", "number", "boolean", "component", "asset", "list", "uiTransform"): vn_component_blueprint_fail(graph, "参数“" + str(pin.get("name", "")) + "”使用了不受支持的类型。")
        node_map = vn_component_blueprint_node_map(graph)
        call_height = 1
        for node in nodes:
            kind = node.get("type")
            if kind in ("getComponentState", "setComponentState", "sendComponentMessage", "getComponentVariable", "setComponentVariable"):
                vn_component_blueprint_fail(graph, "组件状态、变量与消息只在组件定义事件中可用；同步辅助函数请由调用脚本处理。", node)
            if kind in ("getVariable", "setVariable"): vn_component_blueprint_fail(graph, "普通作品变量节点不能直接用于组件能力；请在调用脚本中使用声明的变量字段。", node)
            if kind not in vn_component_blueprint_supported_nodes: vn_component_blueprint_fail(graph, "节点“" + str(node.get("name", "")) + "”（" + str(kind) + "）不在同步组件蓝图支持范围内。", node)
            props = node.get("properties", {})
            if kind == "event" and any(pin.get("dataType") == "exec" and pin.get("direction") != "output" for pin in node.get("pins", [])):
                vn_component_blueprint_fail(graph, "开始节点执行引脚方向无效。", node)
            if kind == "getUiProperty" and props.get("property") not in ("text", "numberValue"): vn_component_blueprint_fail(graph, "界面属性节点目前只支持“文字”和“当前数值”。", node)
            if kind == "setUiProperty":
                try: vn_component_blueprint_property_rows(node)
                except Exception as error: vn_component_blueprint_fail(graph, str(error), node)
            if kind == "math" and props.get("operation", props.get("operator", "add")) not in ("add", "+", "subtract", "sub", "-", "multiply", "mul", "*", "divide", "div", "/", "modulo", "mod", "%", "min", "max"): vn_component_blueprint_fail(graph, "数学运算方式无效。", node)
            if kind == "compare" and props.get("operator", "eq") not in ("eq", "ne", "gt", "gte", "lt", "lte"): vn_component_blueprint_fail(graph, "比较方式无效。", node)
            if kind == "makeUiTransform" and "fields" in props:
                fields = [field for field in props["fields"].split(",") if field] if isinstance(props["fields"], str) else None
                if fields is None or len(fields) != len(set(fields).intersection(vn_component_blueprint_transform_fields)):
                    vn_component_blueprint_fail(graph, "界面变换字段列表无效。", node)
            if kind == "setOutput" and not any(pin.get("id") == props.get("outputId") for pin in graph.get("exposedOutputs", [])): vn_component_blueprint_fail(graph, "写入输出节点指向已删除的输出参数。", node)
            if kind == "getInput" and not any(pin.get("id") == props.get("inputId") for pin in graph.get("exposedInputs", [])): vn_component_blueprint_fail(graph, "读取输入节点指向已删除的输入参数。", node)
            if kind == "callFunction":
                if props.get("wait") is False or props.get("actorTransitions"): vn_component_blueprint_fail(graph, "嵌套函数必须同步执行，不能启动后台任务或修改演出过渡。", node)
                called = vn_component_blueprint_graphs.get(props.get("graphId"))
                if called is None: vn_component_blueprint_fail(graph, "嵌套函数引用已失效。", node)
                try: vn_component_blueprint_validate(called["id"], stack + [graph_id], done)
                except Exception as error: vn_component_blueprint_fail(graph, "嵌套函数“" + str(called.get("name", called["id"])) + "”：" + str(error), node)
                for index, parameter in enumerate(called.get("exposedInputs", [])):
                    expected_id = "arg_" + parameter["id"]
                    pin = next((item for item in node.get("pins", []) if item.get("id") == expected_id), None)
                    if pin is None: pin = next((item for item in node.get("pins", []) if item.get("id") == "arg_" + str(index)), None)
                    if pin is None or pin.get("direction") != "input" or pin.get("dataType") != parameter.get("dataType"):
                        vn_component_blueprint_fail(graph, "嵌套函数“" + str(called.get("name", called["id"])) + "”的输入“" + str(parameter.get("name", "")) + "”连接点缺失或类型已过期，请同步调用节点。", node)
                for parameter in called.get("exposedOutputs", []):
                    pin = next((item for item in node.get("pins", []) if item.get("id") == "out_" + parameter["id"]), None)
                    if pin is None or pin.get("direction") != "output" or pin.get("dataType") != parameter.get("dataType"):
                        vn_component_blueprint_fail(graph, "嵌套函数“" + str(called.get("name", called["id"])) + "”的输出“" + str(parameter.get("name", "")) + "”连接点缺失或类型已过期，请同步调用节点。", node)
                call_height = max(call_height, 1 + done[called["id"]])
            pin_ids = [pin.get("id") for pin in node.get("pins", [])]
            if len(set(pin_ids)) != len(pin_ids): vn_component_blueprint_fail(graph, "连接点标识重复。", node)
            for pin in node.get("pins", []):
                data_type = pin.get("dataType")
                if data_type not in ("exec", "any", "string", "number", "boolean", "component", "asset", "list", "uiTransform"): vn_component_blueprint_fail(graph, "连接点“" + str(pin.get("name", "")) + "”使用了不受支持的类型。", node)
                if data_type == "any" and kind not in vn_component_blueprint_any_nodes: vn_component_blueprint_fail(graph, "any 类型连接点不属于该节点的安全值子集。", node)
        edge_sets = [{}, {}]
        used_links = set()
        for link in graph.get("links", []):
            source = node_map.get(link.get("fromNodeId"))
            target = node_map.get(link.get("toNodeId"))
            from_pin = next((pin for pin in source.get("pins", []) if pin.get("id") == link.get("fromPinId")), None) if source else None
            to_pin = next((pin for pin in target.get("pins", []) if pin.get("id") == link.get("toPinId")), None) if target else None
            if not source or not target or not from_pin or not to_pin or from_pin.get("direction") != "output" or to_pin.get("direction") != "input": vn_component_blueprint_fail(graph, "蓝图中存在失效的同步执行或数据连线。", target or source)
            from_type, to_type = from_pin.get("dataType"), to_pin.get("dataType")
            execution = from_type == "exec"
            if from_type != to_type and ("exec" in (from_type, to_type) or "any" not in (from_type, to_type)): vn_component_blueprint_fail(graph, "同步连线两端的连接点类型不匹配。", target)
            link_key = (source.get("id"), from_pin.get("id")) if execution else (target.get("id"), to_pin.get("id"))
            if link_key in used_links: vn_component_blueprint_fail(graph, "同一输入或执行出口存在多条连线。", target if not execution else source)
            used_links.add(link_key)
            edges = edge_sets[0] if execution else edge_sets[1]
            edges.setdefault(source.get("id"), []).append(target.get("id"))
        for edges, message in zip(edge_sets, ("执行连线存在循环；同步组件蓝图不支持循环。", "数据连线存在递归；同步组件蓝图不支持递归求值。")):
            active, visited = set(), set()
            def visit(identity):
                if identity in active: return identity
                if identity in visited: return None
                active.add(identity)
                for target in edges.get(identity, []):
                    cycle = visit(target)
                    if cycle is not None: return cycle
                active.remove(identity)
                visited.add(identity)
                return None
            for identity in node_ids:
                cycle = visit(identity)
                if cycle is not None: vn_component_blueprint_fail(graph, message, node_map.get(cycle))
        done[graph_id] = call_height
        return done

    def vn_component_blueprint_input(graph, node, pin_id, arguments, transaction, outputs, stack):
        pin = next((item for item in node.get("pins", []) if item.get("id") == pin_id and item.get("direction") == "input"), None)
        if pin is None: vn_component_blueprint_fail(graph, "缺少输入引脚“" + str(pin_id) + "”。", node)
        links = [link for link in graph.get("links", []) if link.get("toNodeId") == node["id"] and link.get("toPinId") == pin_id]
        if len(links) > 1: vn_component_blueprint_fail(graph, "输入引脚“" + str(pin.get("name", pin_id)) + "”有多条连线。", node)
        if links:
            link = links[0]
            source = vn_component_blueprint_node_map(graph).get(link["fromNodeId"])
            if source is None: vn_component_blueprint_fail(graph, "输入连线来源已删除。", node)
            value = vn_component_blueprint_output(graph, source, link["fromPinId"], arguments, transaction, outputs, stack)
        else:
            props = node.get("properties", {})
            alias = "firstIndex" if pin_id == "first_index" else "lastIndex" if pin_id == "last_index" else pin_id
            value = props.get(alias, pin.get("defaultValue"))
        if value is None and not pin.get("required"): return None
        if not vn_component_blueprint_valid(value, pin.get("dataType")): vn_component_blueprint_fail(graph, "输入“" + str(pin.get("name", pin_id)) + "”类型无效或缺少必要值。", node)
        return value

    def vn_component_blueprint_output(graph, node, pin_id, arguments, transaction, outputs, stack):
        key = (node["id"], pin_id)
        if key in stack: vn_component_blueprint_fail(graph, "数据节点存在递归连线。", node)
        if len(stack) >= 64: vn_component_blueprint_fail(graph, "数据节点求值深度超过 64 层。", node)
        transaction["step"]()
        pin = next((item for item in node.get("pins", []) if item.get("id") == pin_id and item.get("direction") == "output"), None)
        if pin is None: vn_component_blueprint_fail(graph, "缺少输出引脚“" + str(pin_id) + "”。", node)
        stack = set(stack)
        stack.add(key)
        read = lambda identity: vn_component_blueprint_input(graph, node, identity, arguments, transaction, outputs, stack)
        kind, props = node["type"], node.get("properties", {})
        value = None
        if kind == "literal": value = props.get("value", props.get("text", pin.get("defaultValue")))
        elif kind == "getInput": value = arguments.get(props.get("inputId"), next((item.get("defaultValue") for item in graph.get("exposedInputs", []) if item.get("id") == props.get("inputId")), None))
        elif kind == "getUiProperty":
            component_id, property_id = read("componentId"), props.get("property")
            if not vn_component_blueprint_valid(component_id, "component") or property_id not in ("text", "numberValue"): vn_component_blueprint_fail(graph, "读取界面属性需要有效的组件目标和文字／当前数值属性。", node)
            value = transaction["get"](component_id, property_id)
        elif kind == "makeUiTransform":
            fields = str(props.get("fields", "")).split(",")
            value = {}
            for field in vn_component_blueprint_transform_fields:
                if field in fields:
                    field_value = read(field)
                    if field_value is not None:
                        if not vn_component_blueprint_valid(field_value, "number"): vn_component_blueprint_fail(graph, "界面变换字段需要数值。", node)
                        value[field] = field_value
        elif kind in vn_component_blueprint_numeric_inputs:
            values = {}
            for item in vn_component_blueprint_numeric_inputs[kind]:
                value = read(item["id"])
                if not vn_component_blueprint_valid(value, item["dataType"]): vn_component_blueprint_fail(graph, "数值节点输入类型无效。", node)
                values[item["id"]] = value
            value = vn_component_blueprint_numeric(kind, values, props.get("mode", "nearest"))
        elif kind == "math":
            a, b = read("a"), read("b")
            if not vn_component_blueprint_valid(a, "number") or not vn_component_blueprint_valid(b, "number"): vn_component_blueprint_fail(graph, "数学节点需要有限数值输入。", node)
            operation = props.get("operation", props.get("operator", "add"))
            if operation in ("divide", "div", "/", "modulo", "mod", "%") and b == 0: vn_component_blueprint_fail(graph, "除数不能为 0。", node)
            a, b = float(a), float(b)
            value = a - b if operation in ("subtract", "sub", "-") else a * b if operation in ("multiply", "mul", "*") else a / b if operation in ("divide", "div", "/") else a % b if operation in ("modulo", "mod", "%") else min(a, b) if operation == "min" else max(a, b) if operation == "max" else a + b
        elif kind == "compare":
            a, b, operation = read("a"), read("b"), props.get("operator", "eq")
            if a is None or b is None or isinstance(a, (dict, list)) or isinstance(b, (dict, list)): vn_component_blueprint_fail(graph, "比较节点只接受有值的标量。", node)
            type_a, type_b = vn_component_blueprint_type(a), vn_component_blueprint_type(b)
            if type_a == type_b == "number": a, b = float(a), float(b)
            if operation in ("eq", "ne"):
                equal = type_a == type_b and a == b
                value = equal if operation == "eq" else not equal
            elif isinstance(a, (int, float)) and not isinstance(a, bool) and isinstance(b, (int, float)) and not isinstance(b, bool): value = a > b if operation == "gt" else a >= b if operation == "gte" else a < b if operation == "lt" else a <= b
            else: vn_component_blueprint_fail(graph, "只有数值可以使用大于／小于比较。", node)
        elif kind in ("not", "and", "or", "xor"):
            a = read("a")
            if not isinstance(a, bool): vn_component_blueprint_fail(graph, "逻辑节点需要开关输入。", node)
            if kind == "not": value = not a
            elif kind == "and" and not a or kind == "or" and a: value = a
            else:
                b = read("b")
                if not isinstance(b, bool): vn_component_blueprint_fail(graph, "逻辑节点需要开关输入。", node)
                value = a != b if kind == "xor" else b
        elif kind == "select":
            condition = read("condition")
            if not isinstance(condition, bool): vn_component_blueprint_fail(graph, "选择节点的条件需要开关值。", node)
            value = read("true_value" if condition else "false_value")
        elif kind == "formatText":
            template, item = read("format"), read("value")
            if template is None: template = "{value}"
            if not isinstance(template, str) or isinstance(item, (dict, list)): vn_component_blueprint_fail(graph, "格式化文字目前只支持文字格式和标量输入。", node)
            text = vn_component_blueprint_text(item if item is not None else "")
            if vn_component_blueprint_utf16_length(template) + template.count("{value}") * (vn_component_blueprint_utf16_length(text) - len("{value}")) > 32768: vn_component_blueprint_fail(graph, "格式化文字超过 32768 个字符。", node)
            value = template.replace("{value}", text)
        elif kind == "callFunction":
            called = vn_component_blueprint_graphs.get(props.get("graphId"))
            if called is None: vn_component_blueprint_fail(graph, "嵌套函数引用已失效。", node)
            output_id = pin_id[4:] if pin_id.startswith("out_") else ""
            output_pin = next((item for item in called.get("exposedOutputs", []) if item.get("id") == output_id), None)
            if output_pin is None: vn_component_blueprint_fail(graph, "嵌套函数没有该返回值。", node)
            value = outputs.get((node["id"], output_id), output_pin.get("defaultValue"))
        else: vn_component_blueprint_fail(graph, "节点“" + str(node.get("name", "")) + "”（" + str(kind) + "）不能作为数据来源执行。", node)
        if not vn_component_blueprint_valid(value, pin.get("dataType")): vn_component_blueprint_fail(graph, "输出“" + str(pin.get("name", pin_id)) + "”类型无效。", node)
        return value

    def vn_component_blueprint_numeric(kind, values, mode):
        n = lambda key: float(values[key])
        if kind in ("clamp", "inRange") and n("min") > n("max"): raise Exception("最小值不能大于最大值。")
        if kind == "clamp": result = max(n("min"), min(n("max"), n("value")))
        elif kind == "abs": result = abs(n("value"))
        elif kind == "round":
            value = n("value")
            if mode == "nearest": result = math.copysign(math.floor(abs(value)) + (1 if abs(value) - math.floor(abs(value)) >= .5 else 0), value)
            elif mode == "floor": result = float(math.floor(value))
            elif mode == "ceil": result = float(math.ceil(value))
            elif mode == "truncate": result = float(math.trunc(value))
            else: raise Exception("请选择有效的取整方式。")
        elif kind == "inRange": result = (n("value") >= n("min") if values["includeMin"] else n("value") > n("min")) and (n("value") <= n("max") if values["includeMax"] else n("value") < n("max"))
        elif kind == "nearlyEqual":
            if n("tolerance") < 0: raise Exception("允许误差不能是负数。")
            result = abs(n("a") - n("b")) <= n("tolerance")
        elif kind == "mapRange":
            span = n("inputMax") - n("inputMin")
            if span == 0: raise Exception("输入起点和终点不能相等。")
            offset = n("value") - n("inputMin")
            if not math.isfinite(span) or not math.isfinite(offset): raise Exception("映射区间计算超出有限数值范围。")
            alpha = offset / span
            if values["clamp"]: alpha = max(0, min(1, alpha))
            result = n("outputMin") * (1 - alpha) + n("outputMax") * alpha
        else:
            alpha = max(0, min(1, n("alpha"))) if values["clampAlpha"] else n("alpha")
            result = n("a") * (1 - alpha) + n("b") * alpha
        if isinstance(result, float) and not math.isfinite(result): raise Exception("计算结果超出有限数值范围。")
        return 0 if not isinstance(result, bool) and result == 0 else result

    def vn_component_blueprint_next(graph, node, pin_id):
        links = [link for link in graph.get("links", []) if link.get("fromNodeId") == node.get("id") and link.get("fromPinId") == pin_id]
        if len(links) > 1: vn_component_blueprint_fail(graph, "执行出口连接了多个目标。", node)
        if not links: return None
        target = vn_component_blueprint_node_map(graph).get(links[0].get("toNodeId"))
        if target is None or not any(pin.get("id") == links[0].get("toPinId") and pin.get("direction") == "input" and pin.get("dataType") == "exec" for pin in target.get("pins", [])): vn_component_blueprint_fail(graph, "执行连线目标无效。", node)
        return target

    def vn_component_blueprint_execute(graph, node, arguments, transaction, outputs, visits, returned):
        if node.get("id") in visits: vn_component_blueprint_fail(graph, "执行路线重复访问节点；同步蓝图不支持循环或重复汇合。", node)
        if len(visits) >= 4096: vn_component_blueprint_fail(graph, "同步蓝图超过 4096 个节点步骤。", node)
        visits.add(node.get("id"))
        transaction["step"]()
        kind, props = node.get("type"), node.get("properties", {})
        if kind == "comment": return returned
        if kind == "return": return True
        if kind == "branch":
            condition = vn_component_blueprint_input(graph, node, "condition", arguments, transaction, outputs, set())
            if not isinstance(condition, bool): vn_component_blueprint_fail(graph, "分支条件不是开关值。", node)
            target = vn_component_blueprint_next(graph, node, "true" if condition else "false")
            return vn_component_blueprint_execute(graph, target, arguments, transaction, outputs, visits, returned) if target else False
        if kind == "sequence":
            pins = [pin for pin in node.get("pins", []) if pin.get("direction") == "output" and pin.get("dataType") == "exec"]
            if not pins: vn_component_blueprint_fail(graph, "顺序节点没有执行出口。", node)
            for pin in pins:
                target = vn_component_blueprint_next(graph, node, pin.get("id"))
                if target and not returned: returned = vn_component_blueprint_execute(graph, target, arguments, transaction, outputs, visits, returned)
            return returned
        if kind == "setUiProperty":
            component_id = vn_component_blueprint_input(graph, node, "componentId", arguments, transaction, outputs, set())
            if not vn_component_blueprint_valid(component_id, "component"): vn_component_blueprint_fail(graph, "界面属性写入需要有效的目标组件。", node)
            try: rows = vn_component_blueprint_property_rows(node)
            except Exception as error: vn_component_blueprint_fail(graph, str(error), node)
            batch = []
            for row in rows:
                value = vn_component_blueprint_input(graph, node, row["id"], arguments, transaction, outputs, set())
                expected = "string" if row["property"] == "text" else "number"
                if not vn_component_blueprint_valid(value, expected): vn_component_blueprint_fail(graph, "界面属性“" + row["property"] + "”缺少有效的写入值。", node)
                batch.append((row["property"], value))
            for property_id, value in batch: transaction["set"](component_id, property_id, value)
        elif kind == "setOutput":
            output_id = props.get("outputId")
            value = vn_component_blueprint_input(graph, node, "value", arguments, transaction, outputs, set())
            if value is None: vn_component_blueprint_fail(graph, "输出值缺失。", node)
            outputs[output_id] = value
        elif kind == "callFunction":
            called = vn_component_blueprint_graphs.get(props.get("graphId"))
            if called is None: vn_component_blueprint_fail(graph, "嵌套函数引用已失效。", node)
            args = []
            for index, pin in enumerate(called.get("exposedInputs", [])):
                candidate = "arg_" + pin["id"] if any(item.get("id") == "arg_" + pin["id"] for item in node.get("pins", [])) else "arg_" + str(index)
                value = vn_component_blueprint_input(graph, node, candidate, arguments, transaction, outputs, set())
                if value is None: value = pin.get("defaultValue")
                if value is None: vn_component_blueprint_fail(graph, "嵌套函数输入缺失。", node)
                args.append(value)
            value = transaction["callBlueprint"](called["id"], args)
            if called.get("exposedOutputs") and value is not None: outputs[(node["id"], called["exposedOutputs"][0]["id"])] = value
        else: vn_component_blueprint_fail(graph, "节点不能作为执行节点。", node)
        if returned: return True
        target = vn_component_blueprint_next(graph, node, "exec_out")
        return vn_component_blueprint_execute(graph, target, arguments, transaction, outputs, visits, returned) if target else False

    def vn_component_call_transaction(graph_id, arguments, transaction):
        if not isinstance(arguments, dict) or not isinstance(transaction, dict): raise Exception("组件同步蓝图需要具名输入与事务接口。")
        graph = vn_component_blueprint_graphs.get(graph_id)
        if graph is None: raise Exception("组件同步蓝图“" + str(graph_id) + "”不存在。")
        active = vn_component_blueprint_active_calls.setdefault(id(transaction), [])
        if graph_id in active or len(active) >= 16: raise Exception("同步蓝图调用超过 16 层或发生递归，全部写入已取消。")
        active.append(graph_id)
        try:
            vn_component_blueprint_validate(graph_id)
            declared = {pin["id"]: pin for pin in graph.get("exposedInputs", [])}
            if any(identity not in declared for identity in arguments): vn_component_blueprint_fail(graph, "调用输入包含未声明字段。")
            resolved = {}
            for identity, pin in declared.items():
                value = arguments[identity] if identity in arguments else pin.get("defaultValue")
                if value is None and not pin.get("required"): continue
                if value is None or not vn_component_blueprint_valid(value, pin.get("dataType")): vn_component_blueprint_fail(graph, "缺少有效输入“" + str(pin.get("name", identity)) + "”。")
                resolved[identity] = value
            entry = next(node for node in graph.get("nodes", []) if node.get("type") == "event")
            outputs = {}
            target = vn_component_blueprint_next(graph, entry, "exec")
            if target: vn_component_blueprint_execute(graph, target, resolved, transaction, outputs, set(), False)
            result_pins = graph.get("exposedOutputs", [])
            if not result_pins: return None
            pin = result_pins[0]
            result = outputs.get(pin["id"], pin.get("defaultValue"))
            if (result is not None or pin.get("required")) and not vn_component_blueprint_valid(result, pin.get("dataType")):
                vn_component_blueprint_fail(graph, "返回值“" + str(pin.get("name", pin["id"])) + "”类型无效或未设置。")
            return result
        except Exception as error:
            raise Exception("组件同步蓝图“" + str(graph.get("name", graph_id)) + "”：" + str(error) + " 全部组件写入已取消。")
        finally:
            active.pop()
            if not active: vn_component_blueprint_active_calls.pop(id(transaction), None)
`;
}
