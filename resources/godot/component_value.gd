extends RefCounted

const Expressions = preload("res://blueprint_expressions.gd")
const Run = preload("res://blueprint_run.gd")
const MAX_ITEMS := 1024
const MAX_TEXT := 32768
const STATE_ITEMS := ["string", "number", "boolean", "uiTransform"]


static func _reference(value: String) -> bool:
	return value.length() <= 64 and value.is_valid_ascii_identifier() and not value.begins_with("_") and value == value.to_lower()


static func matches(value: Variant, expected: String) -> bool:
	match expected:
		"number": return Expressions.is_number(value)
		"boolean": return value is bool
		"string": return value is String and Run.limited_text(value, MAX_TEXT) == value
		"component", "asset": return value is String and (value.is_empty() or _reference(value))
		"variable": return value is String and _reference(value)
		"uiTransform": return Expressions.is_transform(value)
		"void": return value == null
	return false


static func compatible(value: Variant, expected: String) -> bool:
	match expected:
		"list": return value is Array
		"uiTransform": return value is Dictionary
		"number": return value is int or value is float
		"boolean": return value is bool
	return value is String


static func _item_problem(value: Variant, expected: String, rule: Dictionary, references: Dictionary) -> String:
	if not matches(value, expected):
		return "值类型不符、文字过长或引用无效。"
	match expected:
		"number":
			if rule.has("min") and value < rule.min:
				return "不能小于 %s。" % rule.min
			if rule.has("max") and value > rule.max:
				return "不能大于 %s。" % rule.max
		"asset":
			var kind: Variant = references.get("assets", {}).get(value)
			if kind == null or (rule.has("assetKind") and kind != rule.assetKind):
				return "素材不存在或类型不匹配。"
		"variable":
			var variable: Dictionary = references.get("variables", {}).get(value, {})
			if variable.is_empty() or (rule.has("variableType") and variable.type != rule.variableType):
				return "作品变量不存在或类型不匹配。"
			if rule.get("access") == "readWrite" and not variable.writable:
				return "引擎提供的数据只能读取。"
	return ""


static func _list_problem(value: Variant, rule: Dictionary, references: Dictionary) -> String:
	if not value is Array:
		return "需要列表。"
	var limit := mini(MAX_ITEMS, int(rule.get("maxItems", MAX_ITEMS)))
	if value.size() > limit:
		return "列表最多 %d 项。" % limit
	var item_type: String = rule.get("itemType", "")
	if not rule.is_empty() and item_type not in STATE_ITEMS and item_type not in ["asset", "variable"]:
		return "列表项类型无效。"
	for index in value.size():
		var item: Variant = value[index]
		if rule.is_empty():
			if not (item is bool or Expressions.is_number(item) or matches(item, "string") or Expressions.is_transform(item)):
				return "列表第 %d 项需要有限数值、开关、文字或界面变换。" % (index + 1)
		else:
			var problem := _item_problem(item, item_type, rule, references)
			if not problem.is_empty():
				return "列表第 %d 项%s" % [index + 1, problem]
	return ""


static func message_problem(value: Variant, expected: String) -> String:
	if expected == "list":
		return _list_problem(value, {}, {})
	if matches(value, expected):
		return ""
	if expected == "component":
		return "载荷需要有效的组件标识。"
	return "载荷与声明类型不符。"


static func input_problem(value: Variant, rule: Dictionary, references: Dictionary) -> String:
	match rule.type:
		"list": return _list_problem(value, rule, references)
		"color":
			var valid: bool = value is String and value.length() in [7, 9] and value.begins_with("#") and Color.html_is_valid(value)
			return "" if valid else "需要 #RRGGBB 或 #RRGGBBAA 颜色。"
		"enum": return "" if value in rule.options else "此值不在已声明的选项中。"
		"asset":
			if not rule.required and is_same(value, ""):
				return ""
	return _item_problem(value, rule.type, rule, references)


static func state_problem(owner: Dictionary, key: String, value: Variant) -> String:
	var expected: String = owner.types.get(key, "")
	if expected == "list":
		var item_type: Variant = owner.get("itemTypes", {}).get(key)
		if item_type not in STATE_ITEMS:
			return "缺少有效的列表状态项类型。"
		return _list_problem(value, {"itemType": item_type}, {})
	return "" if expected in STATE_ITEMS and matches(value, expected) else "状态不存在或类型不符。"
