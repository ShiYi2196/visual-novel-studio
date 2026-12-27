extends RefCounted

const Curves = preload("res://visual_curves.gd")
const TIME_EPSILON := 1.0e-9

var tracks := {}
var presets := {}
var samples := {}
var relative := {}
var wait_seconds := 0.0
var _clock := 0.0
var _playing_presets := 0


func copy_from(source: RefCounted) -> void:
	_clock = source._clock
	_playing_presets = source._playing_presets
	tracks = source.tracks.duplicate()
	presets = source.presets.duplicate()
	relative = source.relative.duplicate()


static func _number(value: Variant) -> bool:
	return (value is float or value is int) and is_finite(value)


static func _factor(key: String) -> bool:
	return key.get_slice(":", 0) in ["opacity", "scaleX", "scaleY"]


static func _sample(keys: Array, position: float, initial: float) -> float:
	var previous := initial
	var start := 0.0
	for frame: Dictionary in keys:
		if position < frame.time:
			var amount := Curves.progress(frame.easing, (position - start) / (frame.time - start))
			return lerpf(previous, frame.value, amount)
		previous = frame.value
		start = frame.time
	return previous


func _time(player: Dictionary) -> float:
	if _clock + TIME_EPSILON >= player.end:
		return player.duration if player.mode == "forward" else 0.0
	var distance: float = player.offset + (_clock - player.start) * player.speed
	var position := fposmod(distance, player.cycle)
	if player.mode == "reverse":
		return player.duration - position
	return player.cycle - position if position > player.duration else position


func _continuing(control: Dictionary) -> Dictionary:
	var previous := {}
	for curve: Dictionary in control.tracks:
		var current: Dictionary = tracks.get(curve.key, {}).get("player", {})
		if current.get("id", "") != control.animationId or not previous.is_empty() and not is_same(previous, current):
			return {}
		previous = current
	return previous


func _play(control: Dictionary, loops: Variant, fields: Dictionary, definitions: Dictionary, values: Dictionary) -> String:
	if fields.size() != 4 or not _number(loops) or loops < 0 or loops != floor(loops) or not _number(fields.get("speed")) or fields.speed < 0.01 or not fields.get("fromCurrent") is bool:
		return "动画需要非负整数循环次数、至少 0.01 倍的播放速度和有效的进度开关。"
	if control.tracks.is_empty():
		return ""
	var previous := _continuing(control) if fields.fromCurrent else {}
	var offset := 0.0
	if not previous.is_empty():
		offset = _time(previous)
		if control.mode == "reverse":
			offset = control.duration - offset
	var cycle: float = control.duration * (2.0 if control.mode == "pingpong" else 1.0)
	var endless: bool = loops == 0 and cycle > 0.0
	var length := INF if endless else maxf(0.0, (cycle * loops - offset) / fields.speed)
	if not is_finite(cycle) or not endless and not is_finite(_clock + length):
		return "动画播放时长超出有效范围。"
	var player := {"id": control.animationId, "mode": control.mode, "duration": control.duration, "cycle": cycle,
		"speed": fields.speed, "offset": offset, "start": _clock, "end": _clock + length}
	for curve: Dictionary in control.tracks:
		var key: String = curve.key
		var initial: float = values.get(key, definitions[key].initial) if previous.is_empty() else tracks[key].initial
		tracks[key] = {"player": player, "initial": initial, "keys": curve.keys}
	wait_seconds = length if fields.wait else 0.0
	return ""


func _tween(control: Dictionary, value: Variant, fields: Dictionary, definitions: Dictionary, values: Dictionary) -> String:
	var key: String = control.property + ":" + control.componentId
	if fields.size() != 3 or not _number(fields.get("duration")) or fields.duration < 0 or not is_finite(_clock + fields.duration) or not _number(value):
		return "属性动画需要有效的目标值和非负时长。"
	var info: Dictionary = definitions[key]
	if value < info.get("min", -INF) or value > info.get("max", INF):
		return "属性动画的目标值超出范围。"
	var player := {"id": "", "mode": "forward", "duration": fields.duration, "cycle": fields.duration,
		"speed": 1.0, "offset": 0.0, "start": _clock, "end": _clock + fields.duration}
	tracks[key] = {"player": player, "initial": values.get(key, info.initial),
		"keys": [{"time": fields.duration, "value": value, "easing": control.easing}]}
	wait_seconds = fields.duration if fields.wait else 0.0
	return ""


func _preset(control: Dictionary, duration: Variant, fields: Dictionary) -> String:
	if fields.size() != 3 or not _number(duration) or duration < 0 and duration != -1 or not _number(fields.get("speed")) or fields.speed <= 0:
		return "预设时长应为非负数或 -1，播放倍速必须为正数。"
	var length: float = (control.duration if duration == -1 else duration) / fields.speed
	if not is_finite(_clock + length):
		return "预设播放时长超出有效范围。"
	var previous: Dictionary = presets.get(control.componentId, {})
	if previous.is_empty() or previous.get("done", false):
		_playing_presets += 1
	for curve: Dictionary in previous.get("tracks", []):
		relative.erase(curve.key)
	presets[control.componentId] = {"tracks": control.tracks, "duration": control.duration, "start": _clock, "length": length}
	wait_seconds = length if fields.wait else 0.0
	return ""


func _stop(control: Dictionary, finish: Variant, fields: Dictionary, values: Dictionary) -> String:
	if fields.size() != 1 or not finish is bool:
		return "停止动画需要有效的终点开关。"
	for key: String in tracks.keys():
		var track: Dictionary = tracks[key]
		var player: Dictionary = track.player
		if control.operation == "stopUiAnimationPlayback":
			if player.id != control.animationId:
				continue
		elif key.substr(key.find(":") + 1) != control.componentId or control.property != "all" and control.property != key.get_slice(":", 0):
			continue
		if finish:
			values[key] = _sample(track.keys, player.duration if player.mode == "forward" else 0.0, track.initial)
		samples[key] = values[key]
		tracks.erase(key)
	return ""


func execute(control: Dictionary, value: Variant, fields: Dictionary, definitions: Dictionary, values: Dictionary) -> String:
	wait_seconds = 0.0
	if control.operation in ["stopUiAnimationPlayback", "stopUiAnimation"]:
		return _stop(control, value, fields, values)
	if not fields.get("wait") is bool:
		return "动画等待需要开关值。"
	var problem: String
	match control.operation:
		"playUiAnimation": problem = _play(control, value, fields, definitions, values)
		"playUiAnimationPreset": problem = _preset(control, value, fields)
		"animateUiProperty": problem = _tween(control, value, fields, definitions, values)
		_: return "无法识别界面动画操作。"
	if problem.is_empty():
		advance(0.0, values)
	return problem


func replace(key: String) -> void:
	tracks.erase(key)
	samples.erase(key)


func advance(delta: float, values: Dictionary) -> bool:
	if tracks.is_empty() and _playing_presets == 0:
		return false
	var changed := false
	_clock += delta
	for key: String in tracks.keys():
		var track: Dictionary = tracks[key]
		var position := _time(track.player)
		var current := _sample(track.keys, position, track.initial)
		changed = changed or values.get(key) != current
		values[key] = current
		samples[key] = current
		if _clock + TIME_EPSILON >= track.player.end:
			tracks.erase(key)
	for identity: String in presets:
		var preset: Dictionary = presets[identity]
		if preset.get("done", false):
			continue
		var elapsed: float = _clock - preset.start
		var finished: bool = elapsed + TIME_EPSILON >= preset.length
		var position: float = preset.duration if finished else preset.duration * (elapsed / preset.length)
		for curve: Dictionary in preset.tracks:
			var current := _sample(curve.keys, position, 1.0 if _factor(curve.key) else 0.0)
			changed = changed or relative.get(curve.key) != current
			relative[curve.key] = current
		if finished:
			presets[identity] = preset.merged({"done": true})
			_playing_presets -= 1
	return changed


func present(key: String, base: float) -> float:
	if not relative.has(key):
		return base
	var result: float = base * relative[key] if _factor(key) else base + relative[key]
	return result if is_finite(result) else base
