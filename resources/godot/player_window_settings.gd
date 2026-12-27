extends RefCounted

const StoryState = preload("res://story_state.gd")

var _state: StoryState
var _settings: Dictionary
var _watched := {}
var _window: Window
var _embedded: bool
var _notice: Callable
var _fullscreen: Variant
var _size := Vector2i.ZERO
var _windowed_size := Vector2i.ZERO
var _resolution := RegEx.create_from_string("^[1-9][0-9]{0,4}x[1-9][0-9]{0,4}\\z")


func _init(book: Dictionary, state: StoryState, window: Window, embedded: bool, notice: Callable) -> void:
	_state = state
	_settings = book.windowSettings
	_window = window
	_embedded = embedded or window.is_embedded()
	_notice = notice
	for slot: Dictionary in _settings.values():
		for field in ["parameterId", "activeId"]:
			if slot.has(field):
				_watched[slot[field]] = true
	var initial: Dictionary = book.variables if book.get("release", false) else state.variables
	_fullscreen = _value("fullscreen", initial)
	_size = _window_size(initial)
	_state.variable_changed.connect(_on_variable_changed)
	_state.preferences_changed.connect(_on_preferences_changed)
	if book.get("release", false):
		_on_variable_changed("")


func close() -> void:
	_state.variable_changed.disconnect(_on_variable_changed)
	_state.preferences_changed.disconnect(_on_preferences_changed)


func _on_preferences_changed(_audio: bool, _reading: bool, _opacity: bool) -> void:
	_on_variable_changed("")


func _value(key: String, variables: Dictionary) -> Variant:
	var slot: Dictionary = _settings.get(key, {})
	if slot.has("activeId") and not is_same(variables.get(slot.activeId), true):
		return null
	if slot.has("preference"):
		return _state.read_menu_preference(slot.preference)
	return variables.get(slot.parameterId) if slot.has("parameterId") else slot.get("constant")


func _window_size(variables: Dictionary) -> Vector2i:
	var value: Variant = _value("windowSize", variables)
	if not value is String or _resolution.search(value) == null:
		return Vector2i.ZERO
	var dimensions: PackedStringArray = value.split("x")
	var requested := Vector2i(dimensions[0].to_int(), dimensions[1].to_int())
	if requested.x > 32768 or requested.y > 32768:
		return Vector2i.ZERO
	return requested


func _on_variable_changed(identity: String) -> void:
	if not identity.is_empty() and not _watched.has(identity):
		return
	var fullscreen: Variant = _value("fullscreen", _state.variables)
	var requested := _window_size(_state.variables)
	var mode_changed := fullscreen is bool and not is_same(fullscreen, _fullscreen)
	var size_changed := requested != Vector2i.ZERO and requested != _size
	_fullscreen = fullscreen
	_size = requested
	if not mode_changed and not size_changed:
		return
	if _embedded:
		_notice.call("窗口设置请在独立窗口或成品中查看")
		return
	if not _window.visible or _window.mode == Window.MODE_MINIMIZED:
		return
	var in_fullscreen := _window.mode in [Window.MODE_FULLSCREEN, Window.MODE_EXCLUSIVE_FULLSCREEN]
	if is_same(fullscreen, true):
		if mode_changed and not in_fullscreen:
			_windowed_size = _window.size
			_window.mode = Window.MODE_FULLSCREEN
		return
	if in_fullscreen and not mode_changed:
		return
	if _window.mode != Window.MODE_WINDOWED:
		_window.mode = Window.MODE_WINDOWED
	_resize_window(requested if requested != Vector2i.ZERO else _windowed_size)


func _resize_window(requested: Vector2i) -> void:
	if requested == Vector2i.ZERO or _window.mode != Window.MODE_WINDOWED:
		return
	var work := DisplayServer.screen_get_usable_rect(_window.current_screen)
	var decorations := (_window.get_size_with_decorations() - _window.size).max(Vector2i.ZERO)
	var available := work.size - decorations
	if available.x <= 0 or available.y <= 0:
		return
	var scale := minf(1.0, minf(float(available.x) / requested.x, float(available.y) / requested.y))
	_window.size = Vector2i(Vector2(requested) * scale).max(Vector2i.ONE)
	var offset := _window.position - _window.get_position_with_decorations()
	_window.position = work.position + (work.size - _window.get_size_with_decorations()) / 2 + offset
