extends RefCounted

const Run = preload("res://blueprint_run.gd")
const Numeric = preload("res://blueprint_numeric.gd")
const MAX_NESTING := 96
const TEXT_TYPES := ["string", "asset", "scene", "character", "story", "ui", "uiObject", "component", "stageObject"]

var _run: Run
var _support: Dictionary
var _read_preference: Callable
var _read_component: Callable
var _depth := 0


func _init(current_run: Run, support: Dictionary, read_preference: Callable = Callable(), read_component: Callable = Callable()) -> void:
	_run = current_run
	_support = support
	_read_preference = read_preference
	_read_component = read_component


static func is_number(value: Variant) -> bool:
	return value is int or (value is float and is_finite(value))


func copy_value(value: Variant, depth: int = 0) -> Variant:
	if _run.status == "failed":
		return null
	if depth > MAX_NESTING:
		return _run.fail("蓝图数据嵌套过深或包含循环引用。")
	match typeof(value):
		TYPE_NIL, TYPE_BOOL, TYPE_STRING:
			return value
		TYPE_INT, TYPE_FLOAT:
			if is_number(value):
				return 0.0 if value == 0 else float(value)
		TYPE_ARRAY:
			var items: Array = []
			for item in value:
				items.append(copy_value(item, depth + 1))
				if _run.status == "failed":
					return null
			return items
		TYPE_DICTIONARY:
			var record: Dictionary = {}
			for key in value:
				if not (key is String):
					return _run.fail("纯 JSON 对象需要文字键。")
				record[key] = copy_value(value[key], depth + 1)
				if _run.status == "failed":
					return null
			return record
	return _run.fail("值必须是有限数值与纯 JSON 数据，不能包含 undefined 或宿主引用。")


static func is_transform(value: Variant) -> bool:
	if not (value is Dictionary):
		return false
	for field in value:
		var number: Variant = value[field]
		if not is_number(number):
			return false
		match field:
			"x", "y", "scaleX", "scaleY", "rotation":
				continue
			"width", "height":
				if number < 0:
					return false
			"anchorX", "anchorY", "pivotX", "pivotY", "opacity":
				if number < 0 or number > 1:
					return false
			_:
				return false
	return true


func check_type(value: Variant, data_type: Variant) -> bool:
	if _run.status == "failed":
		return false
	match data_type:
		null, "any", "exec":
			return true
		"number":
			if not is_number(value):
				_run.fail("需要有限数值。")
		"boolean":
			if not (value is bool):
				_run.fail("需要开关值。")
		"tableRow":
			if not value is Dictionary or not value.get("tableId") is String or not value.get("rowId") is String:
				_run.fail("需要数据行引用。")
		"list":
			if not (value is Array):
				_run.fail("需要列表值。")
		"uiTransform":
			if not is_transform(value):
				_run.fail("界面变换字段超出有效范围。")
		_:
			if data_type not in TEXT_TYPES:
				_run.fail("未知 IR 数据类型：" + str(data_type))
			elif not (value is String):
				_run.fail("需要文字值。")
	return _run.status != "failed"


func fields(expressions: Variant, types: Dictionary = {}) -> Dictionary:
	var result: Dictionary = {}
	if not (expressions is Dictionary):
		_run.fail("表达式字段表无效。")
		return {}
	for key in expressions:
		if not (key is String):
			_run.fail("表达式字段标识无效。")
			return {}
		var value: Variant = evaluate(expressions[key])
		if not check_type(value, types.get(key)):
			return {}
		result[key] = value
	return result


func evaluate(expression: Variant) -> Variant:
	if not _run.charge():
		return null
	if not (expression is Dictionary) or not (expression.get("kind") is String):
		return _run.fail("未知 IR 表达式。")
	if _depth >= MAX_NESTING:
		return _run.fail("蓝图表达式嵌套过深。")
	_depth += 1
	var value: Variant = _evaluate(expression)
	_depth -= 1
	if _run.status == "failed":
		return null
	if value is float:
		if not is_finite(value):
			return _run.fail("计算结果超出有限数值范围。")
		if value == 0.0:
			value = 0.0
	if not check_type(value, expression.get("expectedType", expression.get("dataType"))):
		return null
	if expression.has("dataOrigin"):
		if not (expression.dataOrigin is Dictionary):
			return _run.fail("数据连线缺少来源映射。")
		_run.record_edge(expression.dataOrigin, value)
	return value


func _evaluate(expression: Dictionary) -> Variant:
	var frame: Dictionary = _run.frames.back()
	match expression.kind:
		"const":
			if not expression.has("value"):
				return _run.fail("固定值未配置。")
			return copy_value(expression.value)
		"readLocal":
			if expression.has("fallback") and expression.get("slot") is String and not frame.locals.has(expression.slot):
				return copy_value(expression.fallback)
			return _read(frame.locals, expression.get("slot"))
		"readArg":
			return _read(frame.args, expression.get("inputId"))
		"readState":
			var scope: Variant = expression.get("scope")
			if scope == "table":
				var request: Variant = evaluate(expression.get("memberExpr"))
				if _run.tables == null or not request is Dictionary or request.get("tableId") != expression.key or _run.status == "failed":
					return _run.fail("数据表读取请求无效。")
				return _run.tables.read(request, _run)
			if scope in ["pageInput", "pageOutput"]:
				if _run.page_call == null or not expression.has("pageExpr") or not _run.has_page(evaluate(expression.pageExpr)):
					return _run.fail("只能读取本次调用的页面接口。")
				var values: Dictionary = _run.page_call.inputs if scope == "pageInput" else _run.page_call.outputs
				return copy_value(_read(values, expression.get("key")))
			if scope == "uiProperty":
				if _run.page_properties == null or not expression.get("key") is String or not expression.has("pageExpr") or not _run.has_page(evaluate(expression.pageExpr)):
					return _run.fail("只能在当前页面的事件中读取组件属性。")
				var property: Variant = _run.page_properties.read(expression.key, _run.variables)
				return property if property != null else _run.fail("找不到要读取的组件属性。")
			if scope == "page":
				if expression.has("memberExpr") or not expression.has("pageExpr") or not _run.has_page(evaluate(expression.pageExpr)):
					return _run.fail("无法读取其他页面的变量作用域。")
				return _read(_run.page_values, expression.get("key"))
			if scope not in _support.stateScopes or expression.has("pageExpr") or (expression.has("memberExpr") and scope != "preference"):
				return _run.fail("不支持的变量作用域：" + str(scope))
			if scope == "call":
				return _read(frame.state, expression.get("key"))
			if scope == "component":
				if not _read_component.is_valid() or not Run.valid_id(expression.get("key")):
					return _run.fail("未挂载组件，无法读取组件状态。")
				var value: Variant = _read_component.call(expression.key)
				if value == null:
					return _run.fail("当前组件没有声明该状态或变量。")
				return copy_value(value)
			if scope == "preference":
				if not _read_preference.is_valid() or not Run.valid_id(expression.get("key")):
					return _run.fail("当前播放器无法读取此玩家选项。")
				var identity: String = expression.key
				if expression.has("memberExpr"):
					var member: Variant = evaluate(expression.memberExpr)
					if not check_type(member, "character"):
						return null
					identity += ":" + member
				var result: Variant = _read_preference.call(identity)
				if result == null:
					return _run.fail("此玩家选项未注册。")
				return copy_value(result)
			return copy_value(_read(_run.variables, expression.get("key")))
		"unary":
			return _unary(expression)
		"binary":
			return _binary(expression)
		"callPureOp":
			return _pure(expression)
		"lazyBranch":
			var decision: Variant = evaluate(expression.get("condExpr"))
			if not check_type(decision, "boolean"):
				return null
			return evaluate(expression.get("thenExpr" if decision else "elseExpr"))
		"selectByKey":
			var key: Variant = evaluate(expression.get("keyExpr"))
			if not check_type(key, expression.get("keyType")):
				return null
			if not (expression.get("cases") is Dictionary):
				return _run.fail("多路选择表无效。")
			var selected: Variant = case_id(expression.cases, key)
			var value: Variant = evaluate(expression.cases[selected] if selected != null else expression.get("defaultExpr"))
			return value if check_type(value, expression.get("valueType")) else null
		"formatText":
			var template: Variant = evaluate(expression.get("format"))
			if not check_type(template, "string"):
				return null
			var value: Variant = evaluate(expression.get("value"))
			if _run.status == "failed":
				return null
			var replacement := _as_text(value)
			if value is bool:
				replacement = "True" if value else "False"
			return template.replace("{value}", replacement)
		"makeRecord":
			var record := fields(expression.get("fields"))
			if expression.get("schemaId") == "uiTransform" and not check_type(record, "uiTransform"):
				return null
			return record
		"getField":
			var record: Variant = evaluate(expression.get("record"))
			if not (record is Dictionary) or not (expression.get("field") is String) or not record.has(expression.field):
				return _run.fail("记录字段不存在。")
			return record[expression.field]
	return _run.fail("未知 IR 表达式。")


func _read(values: Dictionary, key: Variant) -> Variant:
	if not (key is String) or not values.has(key):
		return _run.fail("值尚未产生：" + str(key))
	return values[key]


static func case_id(table: Dictionary, key: Variant) -> Variant:
	if is_number(key):
		for candidate in table:
			if candidate is String and candidate.is_valid_float() and candidate.to_float() == key:
				return candidate
		return null
	var encoded := JSON.stringify(key, "", false)
	return encoded if table.has(encoded) else null


static func _as_text(value: Variant) -> String:
	if value is String:
		return value
	if value is Dictionary:
		return "[object Object]"
	if value is Array:
		var parts := PackedStringArray()
		for item in value:
			parts.append("" if item == null else _as_text(item))
		return ",".join(parts)
	if is_number(value) and absf(value) <= 9007199254740991.0 and floorf(value) == value:
		return str(int(value))
	return JSON.stringify(value).trim_suffix(".0")


static func _comparison_number(value: Variant) -> float:
	if is_number(value):
		return float(value)
	if value == null:
		return 0.0
	if value is bool:
		return 1.0 if value else 0.0
	var text := _as_text(value).strip_edges()
	if text.is_empty():
		return 0.0
	if text in ["Infinity", "+Infinity", "-Infinity"]:
		return -INF if text == "-Infinity" else INF
	var prefix := text.left(2).to_lower()
	if prefix in ["0x", "0o", "0b"] and text.length() > 2:
		var base := 16 if prefix == "0x" else (8 if prefix == "0o" else 2)
		var converted := 0.0
		for digit in text.substr(2).to_lower():
			var index := "0123456789abcdef".find(digit)
			if index < 0 or index >= base:
				return NAN
			converted = converted * base + index
		return converted
	return text.to_float() if text.is_valid_float() else NAN


func _unary(expression: Dictionary) -> Variant:
	var operand: Variant = evaluate(expression.get("operand"))
	var operation: Variant = expression.get("op")
	match operation:
		"not":
			if check_type(operand, "boolean"):
				return not operand
			return null
		"negate", "integer":
			if not check_type(operand, "number"):
				return null
			if operation == "negate":
				return -operand
			if floorf(operand) != operand or absf(operand) > 100000.0:
				return _run.fail("循环边界需要范围内的整数。")
			return operand
	return _run.fail("未知一元操作：" + str(operation))


func _binary(expression: Dictionary) -> Variant:
	var left: Variant = evaluate(expression.get("left"))
	if _run.status == "failed":
		return null
	var right: Variant = evaluate(expression.get("right"))
	if _run.status == "failed":
		return null
	var operation: Variant = expression.get("op")
	match operation:
		"eq", "ne", "neq":
			var equal: bool = typeof(left) == typeof(right) and not (left is Dictionary or left is Array) and left == right
			return equal if operation == "eq" else not equal
		"gt":
			return _comparison_number(left) > _comparison_number(right)
		"gte":
			return _comparison_number(left) >= _comparison_number(right)
		"lt":
			return _comparison_number(left) < _comparison_number(right)
		"lte":
			return _comparison_number(left) <= _comparison_number(right)
		"xor":
			if not check_type(left, "boolean") or not check_type(right, "boolean"):
				return null
			return left != right
	if not check_type(left, "number") or not check_type(right, "number"):
		return null
	var first := float(left)
	var second := float(right)
	match operation:
		"add", "+":
			return first + second
		"subtract", "sub", "-":
			return first - second
		"multiply", "mul", "*":
			return first * second
		"divide", "div", "/":
			if second == 0.0:
				return _run.fail("除数不能为零。")
			return first / second
		"modulo", "mod", "%":
			if second == 0.0:
				return _run.fail("除数不能为零。")
			return fmod(first, second)
		"min":
			return minf(first, second)
		"max":
			return maxf(first, second)
	return _run.fail("未知二元操作：" + str(operation))


func _pure(expression: Dictionary) -> Variant:
	var version: Variant = expression.get("semanticVersion")
	var expected: Dictionary = _support.numericSemanticVersion
	if not (version is Dictionary) or version.size() != 2 or not is_same(version.get("id"), expected.id) or not is_number(version.get("version")) or version.version != expected.version:
		return _run.fail("数值语义版本不匹配。")
	var operation: Variant = expression.get("opId")
	if operation not in _support.pureOps or not Numeric.INPUTS.has(operation):
		return _run.fail("未知数值操作：" + str(operation))
	var pins: Array = Numeric.INPUTS[operation]
	var arguments: Variant = expression.get("args")
	if not (arguments is Array) or arguments.size() != pins.size():
		return _run.fail("数值操作参数数量不符。")
	var values: Array = []
	for index in pins.size():
		var value: Variant = evaluate(arguments[index])
		if _run.status == "failed":
			return null
		if Numeric.boolean_pin(operation, index):
			if not (value is bool):
				return _run.fail("“%s”需要有效的开关值（是或否）。" % pins[index])
		elif not is_number(value):
			return _run.fail("“%s”需要有效的有限数值。" % pins[index])
		values.append(value)
	var config: Variant = expression.get("config")
	var mode: Variant = config.get("mode", "nearest") if config is Dictionary else "nearest"
	return Numeric.calculate(operation, values, mode, _run)
