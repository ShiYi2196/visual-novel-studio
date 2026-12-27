extends RefCounted

const ComponentValue = preload("res://component_value.gd")
const Expressions = preload("res://blueprint_expressions.gd")
const Machine = preload("res://blueprint_vm.gd")
const TRANSFORM_FIELDS := ["x", "y", "width", "height", "anchorX", "anchorY", "pivotX", "pivotY", "scaleX", "scaleY", "rotation", "opacity"]
const READS := {
	"getStateNumber": "number", "getStateString": "string", "getStateBoolean": "boolean",
	"getStateList": "list", "getStateTransform": "uiTransform", "getVariableNumber": "number",
	"getVariableString": "string", "getVariableBoolean": "boolean", "getVariableAsset": "asset",
}
const BLUEPRINT_CALLS := {
	"callBlueprint": "void", "callBlueprintNumber": "number", "callBlueprintString": "string",
	"callBlueprintBoolean": "boolean", "callBlueprintAsset": "asset", "callBlueprintComponent": "component",
	"callBlueprintList": "list", "callBlueprintTransform": "uiTransform",
}

var _program: Dictionary
var _read: Callable
var _write: Callable
var _send: Callable
var _scopes: Array[Dictionary] = []
var _steps: int
var _units: int
var _depth := 0
var _returned := false
var _result: Variant
var _problem := ""
var _location := {}


func run(program: Variant, event: Dictionary, inputs: Dictionary, read: Callable, write: Callable,
		send: Callable, steps: int, units: int) -> String:
	if not program is Dictionary or program.get("version") != 2 or not program.get("entries") is Dictionary \
			or not program.get("functions") is Dictionary:
		return "缺少有效的第二版受限组件脚本。"
	var entry: Variant = event.get("entry")
	if not entry is String or program.entries.get(event.id) != entry:
		return "脚本函数与组件事件入口不一致。"
	var handler: Variant = program.functions.get(entry)
	if not handler is Dictionary or not handler.get("inputs") is Array or not handler.get("body") is Array:
		return "脚本事件入口已不存在。"
	_program = program
	_read = read
	_write = write
	_send = send
	_steps = steps
	_units = units
	var parameters := {}
	for pin in handler.inputs:
		if not pin is Dictionary or not pin.get("id") is String or pin.id.contains(":") or not inputs.has(pin.id) or parameters.has(pin.id):
			return "脚本函数「%s」的输入无效。" % entry
		var value: Variant = _checked(inputs[pin.id], pin.get("type"))
		if not _problem.is_empty():
			return "脚本函数「%s」的输入「%s」%s" % [entry, pin.id, _problem]
		parameters[pin.id] = {"value": value, "mutable": false}
	_scopes.append(parameters)
	_block(handler.body)
	if _problem.is_empty():
		_checked(_result, handler.get("output"))
	if not _problem.is_empty():
		return "脚本函数「%s」第 %d 行，第 %d 列，%s" % [entry, _location.get("line", 1), _location.get("column", 1), _problem]
	return ""


func _fail(message: String) -> Variant:
	if _problem.is_empty():
		_problem = message
	return null


func _step(location: Dictionary) -> bool:
	if not _problem.is_empty():
		return false
	_location = location
	_steps -= 1
	if _steps < 0:
		_fail("达到同步组件执行预算，全部写入已取消。")
		return false
	return true


func _charge(value: Variant) -> void:
	if value is Array:
		_units -= value.size()
		for item in value:
			_charge(item)
	elif value is Dictionary:
		_units -= value.size() * 8
	elif value is String:
		_units -= value.to_utf16_buffer().size() >> 1
	else:
		_units -= 1
	if _units < 0:
		_fail("达到同步组件数据预算，全部写入已取消。")


func _checked(value: Variant, expected: Variant) -> Variant:
	if not _problem.is_empty():
		return null
	if not expected is String or not ComponentValue.message_problem(value, expected).is_empty():
		return _fail("需要有效的 %s 值，请检查类型、数值范围或文字长度。" % str(expected))
	_charge(value)
	return value


func _cell(identity: Variant) -> Dictionary:
	for index in range(_scopes.size() - 1, -1, -1):
		if _scopes[index].has(identity):
			return _scopes[index][identity]
	_fail("局部值「%s」未声明。" % str(identity))
	return {}


func _assign(statement: Dictionary) -> void:
	if not _step(statement):
		return
	var cell := _cell(statement.get("name"))
	if not cell.get("mutable", false):
		_fail("只能修改当前作用域的 let 局部值。")
		return
	cell.value = _evaluate(statement.get("expression"))


func _condition(expression: Variant) -> bool:
	var value: Variant = _evaluate(expression)
	if not value is bool:
		_fail("条件需要开关值。")
		return false
	return value


func _loop(statement: Dictionary) -> void:
	var update: Variant = statement.get("update")
	if not statement.get("name") is String or statement.get("limit") != 256 or not update is Dictionary \
			or update.get("kind") != "assign" or update.get("name") != statement.name:
		_fail("循环需要受限的计数变量和更新操作。")
		return
	var initial: Variant = _evaluate(statement.get("initial"))
	if not Expressions.is_number(initial):
		_fail("计数变量需要数值。")
		return
	var counter := {}
	counter[statement.name] = {"value": initial, "mutable": true}
	_scopes.append(counter)
	var iterations := 0
	while not _returned and _problem.is_empty() and _condition(statement.get("condition")):
		iterations += 1
		if iterations > 256:
			_location = statement
			_fail("循环超过 256 次上限，全部写入已取消。")
			break
		_block(statement.get("body"))
		if not _returned:
			_assign(update)
	_scopes.pop_back()


func _block(body: Variant) -> void:
	if not body is Array or _scopes.size() >= 32:
		_fail("脚本语句块无效或嵌套过深。")
		return
	var locals := {}
	_scopes.append(locals)
	for statement in body:
		if _returned or not _problem.is_empty():
			break
		if not statement is Dictionary or not _step(statement):
			_fail("脚本语句无效。")
			break
		match statement.get("kind"):
			"const", "let":
				if not statement.get("name") is String or locals.has(statement.name):
					_fail("局部值名称无效或重复。")
					break
				var value: Variant = _evaluate(statement.get("expression"))
				locals[statement.name] = {"value": value, "mutable": statement.kind == "let"}
			"assign": _assign(statement)
			"return":
				if statement.has("expression"):
					_result = _evaluate(statement.expression)
				_returned = true
			"expression": _evaluate(statement.get("expression"))
			"if":
				var decision := _condition(statement.get("condition"))
				if _problem.is_empty():
					_block(statement.get("yes" if decision else "no"))
			"for": _loop(statement)
			_: _fail("不支持此脚本语句。")
	_scopes.pop_back()


func _evaluate(expression: Variant) -> Variant:
	if not expression is Dictionary or _depth >= 64:
		return _fail("脚本表达式无效或嵌套过深。")
	if not _step(expression):
		return null
	_depth += 1
	var value: Variant = _value(expression)
	_depth -= 1
	if not _problem.is_empty():
		return null
	_location = expression
	return _checked(value, expression.get("type"))


func _value(expression: Dictionary) -> Variant:
	match expression.get("kind"):
		"literal":
			var value: Variant = expression.get("value")
			if value is String or value is bool or Expressions.is_number(value):
				return value
			return _fail("固定值无效。")
		"name": return _cell(expression.get("name")).get("value")
		"unary":
			var value: Variant = _evaluate(expression.get("operand"))
			match expression.get("operator"):
				"!" when value is bool: return not value
				"-" when Expressions.is_number(value): return -float(value)
				"+" when Expressions.is_number(value): return float(value)
			return _fail("一元操作或参数无效。")
		"conditional":
			var decision := _condition(expression.get("condition"))
			return _evaluate(expression.get("yes" if decision else "no"))
		"binary": return _binary(expression)
		"call": return _call_function(expression)
	return _fail("不支持此脚本表达式。")


func _binary(expression: Dictionary) -> Variant:
	var left: Variant = _evaluate(expression.get("left"))
	var operation: Variant = expression.get("operator")
	if operation in ["&&", "||"]:
		if not left is bool:
			return _fail("逻辑运算需要开关值。")
		if operation == "&&":
			return left and _condition(expression.get("right"))
		return left or _condition(expression.get("right"))
	var right: Variant = _evaluate(expression.get("right"))
	if not _problem.is_empty():
		return null
	_location = expression
	if operation in ["===", "!=="]:
		var numbers := Expressions.is_number(left) and Expressions.is_number(right)
		var equal: bool = (numbers or typeof(left) == typeof(right)) and left == right
		return equal if operation == "===" else not equal
	if operation == "+" and (left is String or right is String):
		if not _scalar(left) or not _scalar(right):
			return _fail("只能拼接文字、开关和数值。")
		return Expressions._as_text(left) + Expressions._as_text(right)
	if not Expressions.is_number(left) or not Expressions.is_number(right):
		return _fail("算术或比较运算需要数值。")
	var first := float(left)
	var second := float(right)
	if operation in ["/", "%"] and second == 0:
		return _fail("除数不能为 0。")
	match operation:
		"+": return first + second
		"-": return first - second
		"*": return first * second
		"/": return first / second
		"%": return fmod(first, second)
		"<": return first < second
		"<=": return first <= second
		">": return first > second
		">=": return first >= second
	return _fail("不支持此二元运算。")


func _scalar(value: Variant) -> bool:
	return value is String or value is bool or Expressions.is_number(value)


func _call_function(expression: Dictionary) -> Variant:
	if not expression.get("name") is String or not expression.get("args") is Array:
		return _fail("脚本调用缺少名称或参数。")
	var name: String = expression.name
	var args := []
	for argument in expression.args:
		args.append(_evaluate(argument))
		if not _problem.is_empty():
			return null
	_location = expression
	match name:
		"String":
			if args.size() == 1 and _scalar(args[0]):
				return Expressions._as_text(args[0])
			return _fail("String 需要一个文字、数值或开关。")
		"round", "floor", "ceil", "abs", "min", "max", "clamp": return _numeric(name, args)
		"listLength", "listNumber", "listString", "listBoolean", "listAsset", "listComponent", "listTransform", "listWith", "listAppend":
			return _list_operation(name, args)
		"transformNumber", "transformWith":
			if args.size() != 3 or not args[0] is Dictionary or args[1] not in TRANSFORM_FIELDS or not Expressions.is_number(args[2]):
				return _fail("界面变换字段不存在或值无效。")
			if name == "transformNumber":
				return args[0].get(args[1], args[2])
			var transform: Dictionary = args[0].duplicate()
			transform[args[1]] = args[2]
			return transform
	if args.is_empty() or not args[0] is String or expression.args[0].get("kind") != "literal":
		return _fail("组件操作需要固定的声明名称。")
	if not _step(expression):
		return null
	var key: String = args[0]
	if READS.has(name) and args.size() == 1:
		var slot := "state:" if name.begins_with("getState") else "variable:"
		var result: Variant = _read.call(slot + key)
		if result == null:
			return _fail("组件没有「%s」的读取能力。" % key)
		return _checked(result, READS[name])
	if BLUEPRINT_CALLS.has(name):
		return _blueprint(key, args, BLUEPRINT_CALLS[name])
	if name not in ["setState", "setVariable", "emitMessage"] or (args.size() != 2 and not (name == "emitMessage" and args.size() == 1)):
		return _fail("不支持脚本操作「%s」或实参数量不符。" % name)
	var payload: Variant = args[1] if args.size() == 2 else null
	_charge(payload)
	if not _problem.is_empty():
		return null
	var issue: String
	if name == "emitMessage":
		issue = _send.call(key, payload)
	else:
		issue = _write.call(("state:" if name == "setState" else "variable:") + key, payload)
	if not issue.is_empty():
		return _fail(issue)
	return null


func _numeric(name: String, args: Array) -> Variant:
	for value in args:
		if not Expressions.is_number(value):
			return _fail("数学函数需要有限数值。")
	if args.size() == 1:
		match name:
			"abs": return absf(args[0])
			"floor": return floorf(args[0])
			"ceil": return ceilf(args[0])
			"round":
				var lower := floorf(args[0])
				return lower + 1.0 if args[0] - lower >= .5 else lower
	if args.size() == 2:
		match name:
			"min": return minf(args[0], args[1])
			"max": return maxf(args[0], args[1])
	if args.size() == 3 and name == "clamp":
		if args[1] > args[2]:
			return _fail("clamp 下限不能超过上限。")
		return clampf(args[0], args[1], args[2])
	return _fail("数学函数的参数数量不正确。")


func _list_operation(name: String, args: Array) -> Variant:
	if args.is_empty() or not args[0] is Array:
		return _fail("此操作需要列表。")
	var items: Array = args[0]
	if name == "listLength":
		return items.size() if args.size() == 1 else _fail("读取列表长度只接受一个列表。")
	if name == "listAppend":
		return items + [args[1]] if args.size() == 2 else _fail("追加列表项需要一个列表和一项值。")
	if args.size() != (3 if name == "listWith" else 2) or not Expressions.is_number(args[1]) \
			or args[1] < 0 or args[1] >= items.size() or floorf(args[1]) != args[1]:
		return _fail("列表位置超出范围。")
	var index := int(args[1])
	if name == "listWith":
		var updated := items.duplicate()
		updated[index] = args[2]
		return updated
	return items[index]


func _blueprint(identity: String, args: Array, output: String) -> Variant:
	if not _program.get("contracts") is Dictionary or not _program.get("programs") is Dictionary:
		return _fail("同步函数能力表无效。")
	var contract: Variant = _program.contracts.get(identity)
	if not contract is Dictionary or not contract.get("inputs") is Array or not _program.programs.has(identity) \
			or contract.get("output") != output or args.size() != contract.inputs.size() + 1:
		return _fail("同步蓝图函数「%s」没有获得授权或接口不符。" % identity)
	var inputs := {}
	for index in contract.inputs.size():
		var pin: Variant = contract.inputs[index]
		if not pin is Dictionary or not pin.get("id") is String or not pin.get("type") is String or inputs.has(pin.id):
			return _fail("同步蓝图函数「%s」的输入声明无效。" % identity)
		if pin.type == "component" and is_same(args[index + 1], ""):
			return _fail("同步蓝图函数需要有效的组件标识。")
		inputs[pin.id] = _checked(args[index + 1], pin.type)
		if not _problem.is_empty():
			return null
	var machine := Machine.new()
	machine.configure(_program.programs, {}, [])
	var result := machine.start(identity, inputs, {}, "", _steps)
	_steps -= machine.steps_used()
	if result.status != "completed":
		return _fail(result.get("message", "组件辅助函数必须同步完成。"))
	var value: Variant = null if output == "void" else result.outputs.get(contract.get("outputId"))
	if output == "component" and is_same(value, ""):
		return _fail("同步蓝图函数返回了空组件标识。")
	return _checked(value, output)
