extends RefCounted

const Machine = preload("res://blueprint_vm.gd")
const ComponentScript = preload("res://component_script.gd")
const ComponentValue = preload("res://component_value.gd")
const StoryState = preload("res://story_state.gd")
const MAX_STEPS := 4096
const MAX_CHANGES := 1024
const MAX_DATA_UNITS := 1048576

var _owner: Dictionary
var _state: StoryState
var _private: Dictionary
var _variables := {}
var _changes := {}
var _messages := []
var _budget := 0
var _operations := 0
var _data_bytes := MAX_DATA_UNITS * 2
var changed := false


func _charge(value: Variant) -> String:
	_operations += 1
	if _operations > MAX_CHANGES:
		return "单次组件事务最多 %d 项修改或消息。" % MAX_CHANGES
	if _owner.has("scriptVersion"):
		return ""
	if value is Array or value is Dictionary:
		_data_bytes -= JSON.stringify(value, "", false, true).to_utf16_buffer().size()
	elif value is String:
		_data_bytes -= value.to_utf16_buffer().size()
	else:
		_data_bytes -= 2
	return "达到同步组件数据预算，全部写入已取消。" if _data_bytes < 0 else ""


func _read(key: String) -> Variant:
	if key.begins_with("state:"):
		var identity := key.trim_prefix("state:")
		return _private.get(identity) if _owner.types.has(identity) else null
	if key.begins_with("variable:"):
		var field: Dictionary = _owner.fields.get(key.trim_prefix("variable:"), {})
		if field.get("access") in ["read", "readWrite"]:
			return _variables.get(field.id)
	return null


func _write_field(field: Dictionary, value: Variant) -> String:
	if field.get("access") != "readWrite" or not ComponentValue.matches(value, field.type):
		return "组件变量未授权写入或值类型不符。"
	var problem := _state.check_write(field.id, value)
	if problem.is_empty():
		problem = _charge(value)
	if not problem.is_empty():
		return problem
	_variables[field.id] = value
	_changes[field.id] = value
	return ""


func _write_variable(key: String, value: Variant) -> String:
	for field: Dictionary in _owner.fields.values():
		if field.id == key and field.access == "readWrite":
			return _write_field(field, value)
	return "当前组件无权写入参数「%s」。" % key


func _write(key: String, value: Variant) -> String:
	if key.begins_with("variable:"):
		return _write_field(_owner.fields.get(key.trim_prefix("variable:"), {}), value)
	if key.begins_with("state:"):
		var identity := key.trim_prefix("state:")
		if _private.has(identity):
			var problem := ComponentValue.state_problem(_owner, identity, value)
			if not problem.is_empty():
				return "组件私有状态「%s」%s" % [identity, problem]
			problem = _charge(value)
			if problem.is_empty():
				_private[identity] = value.duplicate(true) if value is Array or value is Dictionary else value
			return problem
	return "组件私有状态已不存在或类型不符。"


func _send(name: String, payload: Variant) -> String:
	if not _owner.emits.has(name):
		return "没有声明消息「%s」的发送能力。" % name
	var problem := ComponentValue.message_problem(payload, _owner.emits[name])
	if not problem.is_empty():
		return "消息「%s」%s" % [name, problem]
	if _messages.size() >= _budget:
		return "组件消息队列已满，请检查是否重复发送。"
	problem = _charge(payload)
	if not problem.is_empty():
		return problem
	var snapshot: Variant = payload.duplicate(true) if payload is Array or payload is Dictionary else payload
	_messages.append({"story": _owner.has("target"), "payload": {"messageName": name, "message": snapshot, "source": _owner.hostId}})
	return ""


func _bound(slot: String, field: Dictionary) -> bool:
	var parts := slot.split(":")
	if _owner.sources.has(parts[0]) or field.get("access") not in ["read", "readWrite"]:
		return false
	var input: Variant = _owner.inputs.get(parts[0])
	if parts.size() == 1:
		return input is String and input == field.get("id")
	if parts.size() != 2 or not input is Array or not parts[1].is_valid_int():
		return false
	var index := parts[1].to_int()
	return index >= 0 and index < input.size() and str(index) == parts[1] and input[index] == field.get("id")


func _execute(host: Dictionary, event: Dictionary, inputs: Dictionary) -> String:
	var scripts: Dictionary = host.get("scripts", {})
	if _owner.has("scriptVersion"):
		if _owner.scriptVersion != 2 or host.programs.has(_owner.graphId):
			return "组件脚本版本或实现类型无效。"
		var interpreter := ComponentScript.new()
		return interpreter.run(scripts.get(_owner.graphId), event, inputs, _read, _write, _send, MAX_STEPS, MAX_DATA_UNITS)
	if scripts.has(_owner.graphId):
		return "受限脚本必须通过第二版组件挂载调用。"
	var machine := Machine.new()
	machine.configure_component(host.programs, _variables, _write_variable, _read, _write, _send)
	var result := machine.start(_owner.graphId, inputs, {}, "entry:" + event.entry, MAX_STEPS)
	if result.status != "completed":
		return result.get("message", "组件事件必须同步完成。")
	return ""


func run(host: Dictionary, state: StoryState, owner: Dictionary, instance: Dictionary,
		event: Dictionary, payload: Dictionary, queue: Array, remaining: int) -> String:
	_owner = owner
	_state = state
	_private = instance.state.duplicate()
	_budget = remaining
	for slot: String in owner.fields:
		var field: Dictionary = owner.fields[slot]
		if not _bound(slot, field):
			return "变量字段「%s」与挂载授权不一致。" % slot
		if not ComponentValue.matches(state.variables.get(field.id), field.type):
			return "组件引用的参数「%s」不存在或值无效。" % field.id
		_variables[field.id] = state.variables[field.id]
	var inputs: Dictionary = owner.inputs.duplicate()
	var data := {"self": owner.hostId, "source": owner.hostId}
	if event.event == "message":
		var name: String = event.message
		if payload.get("messageName") != name or not owner.receives.has(name):
			return "消息「%s」与声明的订阅能力不一致。" % name
		var issue := ComponentValue.message_problem(payload.get("message"), owner.receives[name])
		if not issue.is_empty():
			return "接收消息「%s」%s" % [name, issue]
		data.source = payload.get("source", owner.hostId)
		data.messageName = name
		data.message = payload.get("message")
		data.value = data.message
	else:
		data.merge(payload)
	if not owner.has("scriptVersion"):
		for key: String in data:
			if data[key] != null:
				inputs["event:" + key] = data[key]
				inputs["event:" + event.entry + ":" + key] = data[key]
	for key: String in owner.sources:
		var source: Dictionary = owner.sources[key]
		var rule: Dictionary = owner.inputRules[key]
		if source.has("parameter"):
			inputs[key] = state.variables.get(source.parameter)
		else:
			var value: Variant = data.get(source.key)
			if rule.required or ComponentValue.compatible(value, rule.type):
				inputs[key] = value
	for key: String in owner.inputRules:
		var rule: Dictionary = owner.inputRules[key]
		var issue := ComponentValue.input_problem(inputs.get(key), rule, host.references)
		if not issue.is_empty():
			return "组件字段「%s」%s" % [rule.name, issue]
	var failure := _execute(host, event, inputs)
	if not failure.is_empty():
		return failure
	if not _changes.is_empty():
		var changed_keys: Array[String] = []
		var problem := state.commit_variables(_changes, changed_keys)
		if not problem.is_empty():
			return problem
		changed = not changed_keys.is_empty()
	instance.state = _private
	queue.append_array(_messages)
	return ""
