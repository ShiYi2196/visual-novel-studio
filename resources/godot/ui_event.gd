extends RefCounted

const Machine = preload("res://blueprint_vm.gd")
const StoryState = preload("res://story_state.gd")

var _state: StoryState
var _tables: StoryState.DataTables
var _initial: Dictionary
var _changes := {}
var _values: Dictionary
var _owner: StoryState.PageInstance
var _panel: StoryState.PageInstance
var _page_values: Dictionary
var _properties: StoryState.PageProperties
var _channel: StoryState.PageProperties
var _page_id := ""
var _on_hud := false
var _detached := false
var _call: StoryState.PageCall
var page_call: StoryState.PageCall
var question := {}
var _remaining := 4096
var _library: Dictionary
var _events: Array
var _cursor := 0
var _machine: Machine
var _delay := 0.0
var _allow_wait := false
var playback := -1
var suspended := {}
var _returning := {}


func _init(panel: StoryState.PageInstance = null, on_hud := false, detached_call: StoryState.PageCall = null) -> void:
	_panel = panel
	_on_hud = on_hud
	_detached = detached_call != null
	_call = detached_call
	page_call = detached_call


func _write(identity: String, value: Variant) -> String:
	var problem := _state.check_write(identity, value)
	if problem.is_empty():
		_values[identity] = value
		_changes[identity] = value
	return problem


func execute(state: StoryState, library: Dictionary, events: Array, changed: Array[String], allow_wait := false, returning: Dictionary = {}) -> String:
	if events.is_empty() or events.size() > 32:
		return "界面事件数量无效。"
	_state = state
	_tables = state.tables.fork()
	_initial = state.variables.duplicate()
	_values = _initial.duplicate()
	_owner = state.current_page
	var page := _owner if _panel == null else _panel
	_page_id = state.hud_id if _on_hud else page.id
	_channel = state.hud_properties if _on_hud else page.properties
	_page_values = {} if _on_hud else page.values.duplicate()
	if _call == null and state.is_game_page and not _on_hud and _panel == null:
		_call = StoryState.PageCall.new(state.page_inputs, state.page_outputs)
		page_call = _call
	_properties = null
	if not _channel.definitions.is_empty() or not _channel.media_controls.is_empty() or _channel.motion != null:
		_properties = StoryState.PageProperties.new()
		_properties.begin_event(_channel, allow_wait)
	_library = library
	_events = events
	_allow_wait = allow_wait
	_returning = returning
	if not returning.is_empty():
		_cursor = returning.cursor
		_remaining = returning.remaining
	return advance(0.0, changed)


func waiting() -> bool:
	return _machine != null


func cancel() -> void:
	if _properties != null and _channel.preview == _properties.motion:
		_channel.show_motion(null)
	_machine = null
	_changes.clear()
	_values.clear()
	_page_values.clear()
	_properties = null
	_cursor = _events.size()
	_call = null
	question = {}


func advance(delta: float, changed: Array[String], answer: Variant = null) -> String:
	if not _detached and _owner != _state.current_page:
		cancel()
		return "原页面已关闭。"
	if not question.is_empty():
		if not answer is bool:
			return ""
		question = {}
	var entries: Array = _library.get("entries", [])
	var outputs := {}
	while _cursor < _events.size():
		var result: Dictionary
		if _machine != null:
			if _properties != null and _properties.motion != null:
				_properties.motion.advance(minf(delta, _delay), _properties.overrides)
			if delta + 1.0e-9 < _delay:
				_delay -= delta
				if _properties != null and _properties.motion != null:
					_channel.show_motion(_properties.motion)
				return ""
			delta = maxf(0.0, delta - _delay)
			result = _machine.resume(answer)
			answer = null
		else:
			result = _start_entry(entries, _events[_cursor])
		if result.status == "waiting" and _allow_wait:
			if result.has("playback"):
				if _call == null or not _call.port.is_empty() or _remaining <= _machine.steps_used():
					cancel()
					return "页面已请求关闭或事件执行步数超限，无法进入剧情。"
				playback = result.playback
				suspended = {"cursor": _cursor, "frame": _machine.story_checkpoint(), "remaining": _remaining - _machine.steps_used()}
				_machine = null
				break
			if result.has("question"):
				question = result.question
				_delay = 0.0
				if _properties != null and _properties.motion != null:
					_channel.show_motion(_properties.motion)
				return ""
			_delay = result.seconds
			if _properties != null and _properties.motion != null:
				_properties.motion.wait_seconds = 0.0
			continue
		if result.status != "completed":
			cancel()
			return result.get("message", "页面显示事件不能等待。")
		outputs = result.outputs
		_remaining -= _machine.steps_used()
		_machine = null
		_cursor += 1
		if _call != null and not _call.port.is_empty():
			break
	if _call != null:
		var problem := _call.collect([] if _detached else _state.page_bindings, _changes)
		if not problem.is_empty():
			cancel()
			return problem
	for key in _tables.balances:
		if _initial[key] != _state.variables[key]:
			cancel()
			return "余额已更新，请重新操作。"
	var problem := _state.commit_variables(_changes, changed, _page_values, null if _on_hud else _properties, _panel, _tables)
	if _properties != null and _properties.motion != null:
		if problem.is_empty():
			_channel.motion = _properties.motion
			_channel.motion.samples.clear()
			if _on_hud:
				_channel.overrides = _properties.overrides
		_channel.preview = null
		_channel.motion_changed.emit()
	if problem.is_empty() and _call != null and not _detached:
		_state.page_outputs = _call.outputs
		_state.page_result = _call.port
		if not _call.port.is_empty():
			_state.page_completion = {"result": _call.result, "reason": _call.reason}
	if problem.is_empty() and playback < 0 and (_call == null or _call.port.is_empty()) and (_detached or _owner == _state.current_page):
		if _properties != null:
			_channel.dispatch(_properties.media_commands)
			_state.hud_properties.dispatch(_properties.hud_commands)
		if _events.size() != 1:
			return problem
		var entry: Variant = _events[0]
		if entry is Dictionary and entry.get("capture") is Dictionary:
			entry.capture.outputs = outputs
	return problem


func _start_entry(entries: Array, event: Variant) -> Dictionary:
	var identity: Variant = event.get("entry") if event is Dictionary else event
	var inputs: Variant = event.get("inputs", {}) if event is Dictionary else {}
	if not inputs is Dictionary:
		return {"status": "failed", "message": "界面事件输入无效。"}
	if not (identity is float or identity is int) or identity != int(identity) or identity < 0 or identity >= entries.size():
		return {"status": "failed", "message": "界面事件入口已失效。"}
	var program: Dictionary = entries[int(identity)]
	var programs: Dictionary = _library.helpers.duplicate()
	programs[program.graphId] = program
	_machine = Machine.new()
	_machine.configure_ui(programs, _values, _write, _page_id, _page_values, _properties, _call)
	_tables.current = event.get("tableRow", {}) if event is Dictionary else {}
	_machine.tables = _tables
	var saved := _returning
	_returning = {}
	return _machine.start(program.graphId, saved.frame.args if not saved.is_empty() else inputs, {}, "", _remaining, saved)
