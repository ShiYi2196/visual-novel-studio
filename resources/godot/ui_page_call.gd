extends RefCounted

const Expressions = preload("res://blueprint_expressions.gd")

var inputs: Dictionary
var outputs: Dictionary
var port := ""
var result := ""
var reason := ""
var close_requested := false
var prevented := false


func _init(page_inputs: Dictionary, page_outputs: Dictionary) -> void:
	inputs = page_inputs
	outputs = page_outputs.duplicate(true)


static func resolve(variants: Array, supplied: Dictionary) -> Dictionary:
	for variant: Dictionary in variants:
		if not valid(variant.page.inputs, supplied):
			continue
		var selected := true
		for key in variant.fixed:
			if supplied.get(key) != variant.fixed[key]:
				selected = false
				break
		if selected:
			return variant.page.merged({"inputs": supplied}, true)
	return {}


static func valid(defaults: Dictionary, values: Variant, complete := true) -> bool:
	if not values is Dictionary or (complete and defaults.size() != values.size()):
		return false
	for key in values:
		if not key is String or not defaults.has(key):
			return false
		var initial: Variant = defaults[key]
		var value: Variant = values[key]
		if initial is Dictionary:
			if not Expressions.is_transform(value):
				return false
		elif Expressions.is_number(initial):
			if not Expressions.is_number(value):
				return false
		elif not ((initial is String and value is String) or (initial is bool and value is bool)):
			return false
	return true


func write(arguments: Array) -> String:
	if not port.is_empty():
		return "本次页面已请求关闭，不能重复提交结果。"
	if not valid(outputs, arguments[1], false):
		return "页面结果未声明或类型不匹配。"
	if arguments.size() == 4:
		if not arguments[2] is String or arguments[3] not in ["completed", "cancelled", "parentClosed", "navigated"]:
			return "关闭页面需要有效的结果和关闭原因。"
		result = arguments[2]
		reason = arguments[3]
		port = "cancel"
		if arguments[3] == "completed":
			port = arguments[2] if arguments[2] in ["success", "failure", "cancel"] else "success"
	outputs.merge(arguments[1], true)
	return ""


func collect(bindings: Array, changes: Dictionary) -> String:
	if port.is_empty() or port == "cancel":
		return ""
	for binding: Dictionary in bindings:
		if not outputs.has(binding.id):
			return "页面要交回的结果已不存在。"
		changes[binding.variableId] = outputs[binding.id]
	return ""
