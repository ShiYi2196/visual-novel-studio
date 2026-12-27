extends RefCounted

signal media_commands_ready
signal motion_changed

const Motion = preload("ui_page_motion.gd")

var definitions := {}
var overrides := {}
var media_controls := {}
var media_commands: Array[Dictionary] = []
var hud_commands: Array[Dictionary] = []
var audio_sources := {}
var animation_controls := {}
var motion: Motion
var preview: Motion
var allow_wait := false


static func valid_value(info: Dictionary, value: Variant) -> bool:
	var initial: Variant = info.get("initial")
	if initial is bool:
		return value is bool
	if initial is int or initial is float:
		return (value is int or value is float) and is_finite(value) and value >= info.get("min", -INF) and value <= info.get("max", INF) and (not info.get("integer", false) or value == floor(value))
	if not initial is String or not value is String or value.length() > info.get("max", 32768):
		return false
	if info.has("options") and not info.options.has(value):
		return false
	if info.get("color", false):
		return value.length() in [7, 9] and value.begins_with("#") and value.substr(1).is_valid_html_color()
	return true


static func valid(page: Dictionary, saved: Variant) -> bool:
	if not saved is Dictionary:
		return false
	var slots: Dictionary = page.get("pageProperties", {})
	for key in saved:
		if not key is String or not slots.has(key) or slots[key].has("parameterId") or not valid_value(slots[key], saved[key]):
			return false
	return true


func setup(page: Dictionary, saved: Dictionary = {}) -> void:
	definitions = page.get("pageProperties", {})
	overrides = saved.duplicate()
	media_controls = page.get("videoControls", {}).duplicate()
	media_controls.merge(page.get("spineControls", {}))
	media_controls.merge(page.get("audioControls", {}))
	audio_sources = page.get("audioSources", {})
	animation_controls = page.get("animationControls", {})
	motion = null if animation_controls.is_empty() else Motion.new()
	preview = null
	media_commands.clear()
	hud_commands.clear()


func begin_event(source: RefCounted, waiting: bool) -> void:
	definitions = source.definitions
	media_controls = source.media_controls
	animation_controls = source.animation_controls
	overrides = source.overrides.duplicate()
	allow_wait = waiting
	if source.motion != null:
		motion = Motion.new()
		motion.copy_from(source.motion)


func show_motion(pending: Motion) -> void:
	if preview == pending and pending == null:
		return
	preview = pending
	motion_changed.emit()


func advance_motion(delta: float) -> void:
	if motion != null and motion.advance(delta, overrides):
		motion_changed.emit()


func display(key: String) -> Variant:
	var current := preview if preview != null else motion
	if current == null:
		return overrides.get(key)
	var base: Variant = overrides.get(key)
	if preview != null:
		base = preview.samples.get(key, base)
	if current.relative.has(key):
		return current.present(key, definitions[key].initial if base == null else base)
	return base


func read(key: String, variables: Dictionary) -> Variant:
	if not definitions.has(key):
		return null
	var info: Dictionary = definitions[key]
	if info.has("parameterId"):
		return variables.get(info.parameterId)
	return overrides.get(key, info.initial)


func write(assignment: Variant, write_variable: Callable) -> String:
	if assignment is String:
		if not definitions.has(assignment):
			return "找不到要重置的组件属性。"
		if motion != null:
			motion.replace(assignment)
		overrides.erase(assignment)
		return ""
	if not assignment is Dictionary or assignment.is_empty() or assignment.size() > 64:
		return "设置组件属性需要 1 至 64 项有效值。"
	if motion != null:
		for key in assignment:
			if animation_controls.has(key):
				return motion.execute(animation_controls[key], assignment[key], assignment, definitions, overrides)
	if not media_controls.is_empty():
		for key in assignment:
			if media_controls.has(key):
				return _media_command(media_controls[key], assignment, assignment[key])
	var parameters := {}
	var changes := {}
	var component_id := ""
	for key in assignment:
		if not key is String or not definitions.has(key):
			return "找不到要设置的组件属性。"
		var info: Dictionary = definitions[key]
		if not component_id.is_empty() and component_id != info.componentId:
			return "同一组属性只能修改一个组件。"
		component_id = info.componentId
		var value: Variant = assignment[key]
		if not valid_value(info, value):
			return "「" + info.name + "」的值无效。"
		if info.has("parameterId"):
			if parameters.has(info.parameterId) and parameters[info.parameterId] != value:
				return "同一组属性给同一参数设置了不同值。"
			parameters[info.parameterId] = value
		else:
			changes[key] = value
	for identity: String in parameters:
		var problem: String = write_variable.call(identity, parameters[identity])
		if not problem.is_empty():
			return problem
	if motion != null:
		for key: String in changes:
			motion.replace(key)
	overrides.merge(changes, true)
	return ""


func _media_command(control: Dictionary, fields: Dictionary, value: Variant) -> String:
	var command := {"componentId": control.componentId, "operation": control.operation, "value": value}
	match control.operation:
		"playAudio":
			if fields.size() != 2 or not value is bool or not fields.get("assetId") is String:
				return "播放音频需要音频素材和有效的重播开关。"
			command.assetId = fields.assetId
		"playSpine":
			if fields.size() != 3 or not value is String or not fields.get("loop") is bool or not fields.get("restart") is bool:
				return "请选择骨骼动画，并用开关指定循环播放和重新开始。"
			command.loop = fields.loop
			command.restart = fields.restart
		"setSpineSpeed":
			if fields.size() != 1 or not valid_value({"initial": 1, "min": 0, "max": 32}, value):
				return "骨骼播放速度需要 0～32 之间的有限数值。"
		"play", "pause", "stop", "pauseSpine", "pauseAudio", "stopAudio":
			if fields.size() != 1 or not value is bool:
				return "播放操作需要开关值。"
		_:
			return "无法识别媒体播放操作。"
	if control.get("hud", false):
		hud_commands.append(command)
	else:
		media_commands.append(command)
	return ""


func dispatch(commands: Array[Dictionary]) -> void:
	if not commands.is_empty():
		media_commands.append_array(commands)
		media_commands_ready.emit()
