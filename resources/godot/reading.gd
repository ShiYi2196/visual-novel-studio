extends RefCounted

const SKIP_INTERVAL := 0.1

var mode := ""
var can_skip := false
var sustain := false
var _skip_all := false
var _interval := 0.0
var _elapsed := 0.0
var _read := {}


func setup(preferences: Dictionary) -> void:
	_read.clear()
	stop()
	apply_preferences(preferences)


func apply_preferences(preferences: Dictionary) -> void:
	_interval = maxf(0.0, preferences.get("autoForwardTime", 15.0))
	_skip_all = preferences.get("skipAll", false)
	sustain = preferences.get("voiceSustain", false)


func stop() -> void:
	mode = ""
	_elapsed = 0.0


func open_line(node_id: String, line_id: String) -> void:
	_elapsed = 0.0
	refresh_skip(node_id, line_id)


func refresh_skip(node_id: String, line_id: String) -> void:
	can_skip = is_read(node_id, line_id)
	if mode == "skip" and not can_skip:
		stop()


func is_read(node_id: String, line_id: String) -> bool:
	return _skip_all or _read.get(node_id, {}).has(line_id)


func mark_read(node_id: String, line_id: String) -> void:
	_read.get_or_add(node_id, {})[line_id] = true


func toggle(action: String) -> void:
	if action == "skip" and not can_skip:
		return
	mode = "" if mode == action else action
	_elapsed = 0.0


func advance(delta: float, stage: Control, audio: Node) -> bool:
	if mode.is_empty() or delta <= 0.0 or not stage.dialogue_visible():
		return false
	if mode == "auto" and (not stage.text_complete() or audio.is_playing_voice()):
		return false
	_elapsed += delta
	return _elapsed + 0.000001 >= (SKIP_INTERVAL if mode == "skip" else _interval)
