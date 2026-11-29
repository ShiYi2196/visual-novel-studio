export function createBehaviorScriptInterpreter(): string {
  return `
def vn_script_v2_valid(value, kind):
    import math, re
    if kind == "void": return value is None
    if kind == "number": return not isinstance(value, bool) and isinstance(value, (int, float)) and math.isfinite(value)
    if kind == "boolean": return isinstance(value, bool)
    if kind == "string": return isinstance(value, str) and len(value.encode("utf-16-le", "surrogatepass")) <= 65536
    if kind in ("component", "asset"): return isinstance(value, str) and (value == "" or re.fullmatch("[a-z][a-z0-9_]{0,63}", value) is not None)
    if kind == "list": return isinstance(value, list) and len(value) <= 1024 and all(any(vn_script_v2_valid(item, scalar) for scalar in ("number", "string", "boolean", "uiTransform")) for item in value)
    if kind != "uiTransform" or not isinstance(value, dict): return False
    keys = {"x", "y", "width", "height", "anchorX", "anchorY", "pivotX", "pivotY", "scaleX", "scaleY", "rotation", "opacity"}
    return all(key in keys and vn_script_v2_valid(number, "number") and (key not in ("width", "height") or number >= 0) and (key not in ("anchorX", "anchorY", "pivotX", "pivotY", "opacity") or 0 <= number <= 1) for key, number in value.items())

def vn_script_v2_text(value):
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
    return value

def vn_script_v2_evaluate(program, inputs, host=None):
    import math
    if program.get("version") != 2: raise Exception("事务解释器只接受第二版组件脚本。")
    host = host or {}
    capabilities = host.get("capabilities", {})
    journal = dict(writes=[], variableWrites=[], stateWrites=[], messages=[])
    execution = dict(steps=0, location=dict(line=1, column=1), active=True, failed=False, callDepth=0, journalSize=0, valueUnits=0)
    def copy(value):
        if isinstance(value, list): return [dict(item) if isinstance(item, dict) else item for item in value]
        if isinstance(value, dict): return dict(value)
        return value
    def fail(message):
        execution["failed"] = True
        location = execution["location"]
        instance = "（实例 " + str(host["instance"]) + "）" if host.get("instance") else ""
        raise Exception("脚本函数“" + program["name"] + "” 第 " + str(location["line"]) + " 行，第 " + str(location["column"]) + " 列" + instance + "：" + message)
    def invoke(operation, *arguments):
        try: return operation(*arguments)
        except Exception:
            execution["failed"] = True
            raise
    def step():
        if not execution["active"] or execution["failed"]: fail("事务已结束或失败，不能继续执行。")
        execution["steps"] += 1
        if execution["steps"] > 4096 or host.get("step") and invoke(host["step"]) is not True: fail("达到同步组件执行预算，全部写入已取消。")
    def record():
        execution["journalSize"] += 1
        if execution["journalSize"] > 1024: fail("单次事务最多 1024 项修改或消息。")
    def units(value):
        if isinstance(value, list): return len(value) + sum(units(item) for item in value)
        if isinstance(value, str): return len(value.encode("utf-16-le", "surrogatepass")) // 2
        if isinstance(value, dict): return len(value) * 8
        return 1
    def checked(value, kind):
        if not vn_script_v2_valid(value, kind): fail("操作产生了无效值、非有限数值或超长文字。")
        execution["valueUnits"] += units(value)
        if execution["valueUnits"] > 1048576: fail("达到同步组件数据预算，全部写入已取消。")
        return float(value) if kind == "number" else copy(value)
    def latest(writes, identity):
        for write in reversed(writes):
            if write["id"] == identity: return True, write["value"]
        return False, None
    def require_component(identity, property, access):
        if not identity or not vn_script_v2_valid(identity, "component") or property not in capabilities.get("components", {}).get(identity, {}).get(access, []):
            fail("未声明目标组件“" + str(identity) + "”的" + ("读取" if access == "read" else "写入") + "能力。")
    def variable(field_id, write=False):
        declaration = capabilities.get("variables", {}).get(field_id)
        if declaration is None or write and declaration.get("access") != "readWrite": fail("未声明变量字段“" + str(field_id) + "”的" + ("写入" if write else "读取") + "能力。")
        return declaration
    def state_field(identity):
        declaration = capabilities.get("state", {}).get(identity)
        if declaration is None: fail("实例状态“" + str(identity) + "”未声明。")
        return declaration
    def component_get(identity, property):
        step()
        require_component(identity, property, "read")
        found = next((write for write in reversed(journal["writes"]) if write["componentId"] == identity and write["property"] == property), None)
        value = found["value"] if found is not None else invoke(host["get"], identity, property) if host.get("get") else None
        return checked(value, "string" if property == "text" else "number")
    def component_set(identity, property, value):
        step()
        require_component(identity, property, "write")
        value = checked(value, "string" if property == "text" else "number")
        record()
        journal["writes"].append(dict(componentId=identity, property=property, value=value))
    def variable_get(field_id):
        step()
        declaration = variable(field_id)
        found, value = latest(journal["variableWrites"], declaration["id"])
        if not found: value = invoke(host["getVariable"], declaration["id"]) if host.get("getVariable") else None
        return checked(value, declaration["type"])
    def variable_set(field_id, value):
        step()
        declaration = variable(field_id, True)
        value = checked(value, declaration["type"])
        record()
        journal["variableWrites"].append(dict(id=declaration["id"], value=value))
    def state_get(identity):
        step()
        declaration = state_field(identity)
        found, value = latest(journal["stateWrites"], identity)
        if not found: value = invoke(host["getState"], identity) if host.get("getState") else None
        value = checked(value, declaration["type"])
        if declaration.get("itemType") and isinstance(value, list) and any(not vn_script_v2_valid(item, declaration["itemType"]) for item in value): fail("实例列表状态的项目类型无效。")
        return value
    def state_set(identity, value):
        step()
        declaration = state_field(identity)
        value = checked(value, declaration["type"])
        if declaration.get("itemType") and isinstance(value, list) and any(not vn_script_v2_valid(item, declaration["itemType"]) for item in value): fail("实例列表状态的项目类型无效。")
        record()
        journal["stateWrites"].append(dict(id=identity, value=value))
    def emit_message(name, value=None):
        step()
        declaration = capabilities.get("messages", {}).get(name)
        if declaration is None: fail("未声明消息“" + str(name) + "”的发送能力。")
        value = checked(value, declaration.get("type", "void"))
        record()
        journal["messages"].append(dict(name=name, **({} if value is None else dict(value=value))))
    def call_blueprint(identity, arguments):
        step()
        declaration = capabilities.get("functions", {}).get(identity)
        if declaration is None or not host.get("callBlueprint"): fail("未声明同步蓝图函数“" + str(identity) + "”的调用能力。")
        if execution["callDepth"] >= 16 or len(arguments) != len(declaration["inputs"]): fail("同步蓝图调用超过 16 层或输入数量不正确。")
        named = {parameter["id"]: checked(arguments[index], parameter["type"]) for index, parameter in enumerate(declaration["inputs"])}
        execution["callDepth"] += 1
        try:
            result = host["callBlueprint"](identity, named, transaction)
            if execution["failed"]: fail("蓝图事务已失败，不能提交部分结果。")
            return checked(result, declaration["output"])
        except Exception:
            execution["failed"] = True
            raise
        finally: execution["callDepth"] -= 1
    transaction = dict(step=step, get=component_get, set=component_set, getVariable=variable_get, setVariable=variable_set, getState=state_get, setState=state_set, emitMessage=emit_message, callBlueprint=call_blueprint)
    def lookup(scope, name):
        for block in reversed(scope):
            if name in block: return block[name]
        fail("局部值“" + name + "”未声明。")
    def evaluate(expression, scope):
        execution["location"] = expression
        step()
        kind, result = expression["kind"], None
        if kind == "literal": result = expression["value"]
        elif kind == "name": result = lookup(scope, expression["name"])["value"]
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
                execution["location"] = expression
                if operation in ("/", "%") and right == 0: fail("除数不能为 0。")
                if operation == "+": result = vn_script_v2_text(left) + vn_script_v2_text(right) if expression["type"] == "string" else left + right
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
            arguments = [evaluate(argument, scope) for argument in expression["args"]]
            name = expression["name"]
            key = str(arguments[0]) if arguments else ""
            execution["location"] = expression
            if name == "round":
                lower = math.floor(arguments[0])
                result = lower + 1 if arguments[0] - lower >= .5 else lower
            elif name == "abs": result = abs(arguments[0])
            elif name == "floor": result = math.floor(arguments[0])
            elif name == "ceil": result = math.ceil(arguments[0])
            elif name == "min": result = min(arguments)
            elif name == "max": result = max(arguments)
            elif name == "clamp":
                if arguments[1] > arguments[2]: fail("clamp 下限不能超过上限。")
                result = max(arguments[1], min(arguments[2], arguments[0]))
            elif name == "String": result = vn_script_v2_text(arguments[0])
            elif name in ("getText", "getNumber"): result = component_get(key, "text" if name == "getText" else "numberValue")
            elif name in ("setText", "setNumber"): component_set(key, "text" if name == "setText" else "numberValue", arguments[1])
            elif name.startswith("getVariable"): result = variable_get(key)
            elif name == "setVariable": variable_set(key, arguments[1])
            elif name.startswith("getState"): result = state_get(key)
            elif name == "setState": state_set(key, arguments[1])
            elif name == "emitMessage": emit_message(key, arguments[1] if len(arguments) > 1 else None)
            elif name.startswith("callBlueprint"): result = call_blueprint(key, arguments[1:])
            elif name.startswith("list"):
                values = arguments[0]
                if name == "listLength": result = len(values)
                elif name == "listAppend": result = values + [arguments[1]]
                else:
                    index = arguments[1]
                    if not isinstance(index, (int, float)) or int(index) != index or index < 0 or index >= len(values): fail("列表位置超出范围。")
                    if name == "listWith":
                        result = list(values)
                        result[int(index)] = arguments[2]
                    else: result = values[int(index)]
            elif name in ("transformNumber", "transformWith"):
                field = arguments[1]
                if field not in ("x", "y", "width", "height", "anchorX", "anchorY", "pivotX", "pivotY", "scaleX", "scaleY", "rotation", "opacity"): fail("界面变换字段不存在。")
                if name == "transformWith":
                    result = dict(arguments[0])
                    result[field] = arguments[2]
                else: result = arguments[0].get(field, arguments[2])
            else: fail("不支持此脚本操作。")
        execution["location"] = expression
        return checked(result, expression["type"])
    def assign(statement, scope):
        execution["location"] = statement
        step()
        cell = lookup(scope, statement["name"])
        if not cell["mutable"]: fail("只能修改 let 局部值。")
        cell["value"] = evaluate(statement["expression"], scope)
    def run(body, outer):
        scope = outer + [{}]
        for statement in body:
            execution["location"] = statement
            step()
            kind = statement["kind"]
            if kind in ("const", "let"): scope[-1][statement["name"]] = dict(value=evaluate(statement["expression"], scope), mutable=kind == "let")
            elif kind == "assign": assign(statement, scope)
            elif kind == "return": return dict(value=evaluate(statement["expression"], scope) if "expression" in statement else None)
            elif kind == "expression": evaluate(statement["expression"], scope)
            elif kind == "if":
                result = run(statement["yes"] if evaluate(statement["condition"], scope) else statement["no"], scope)
                if result is not None: return result
            elif kind == "for":
                loop = scope + [{statement["name"]: dict(value=evaluate(statement["initial"], scope), mutable=True)}]
                iterations = 0
                while evaluate(statement["condition"], loop):
                    execution["location"] = statement
                    iterations += 1
                    if iterations > min(256, statement["limit"]): fail("循环超过 256 次上限，全部写入已取消。")
                    result = run(statement["body"], loop)
                    if result is not None: return result
                    assign(statement["update"], loop)
            else: fail("不支持此脚本语句。")
        return None
    def snapshot():
        return dict(writes=[dict(write) for write in journal["writes"]], variableWrites=[dict(write, value=copy(write["value"])) for write in journal["variableWrites"]], stateWrites=[dict(write, value=copy(write["value"])) for write in journal["stateWrites"]], messages=[dict(message, **({} if "value" not in message else dict(value=copy(message["value"])))) for message in journal["messages"]])
    try:
        environment = {}
        for parameter in program["inputs"]:
            value = inputs.get(parameter["id"])
            if not vn_script_v2_valid(value, parameter["type"]): fail("输入“" + parameter["id"] + "”需要有效的 " + parameter["type"] + "。")
            environment[parameter["id"]] = dict(value=checked(value, parameter["type"]), mutable=False)
        returned = run(program["body"], [environment])
        value = checked(returned["value"] if returned else None, program["output"])
        if execution["failed"]: fail("事务已失败，全部写入已取消。")
        execution["active"] = False
        if host.get("validateJournal") and host["validateJournal"](snapshot()) is not None: fail("事务校验必须同步完成且不返回异步任务。")
        if execution["failed"]: fail("事务已失败，全部写入已取消。")
        output = snapshot()
        return dict(journal=output, writes=output["writes"], steps=execution["steps"], **({} if value is None else dict(value=value)))
    except Exception as error:
        if str(error).startswith("脚本函数“"): raise
        fail(str(error))
    finally: execution["active"] = False
`;
}
