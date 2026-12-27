extends "stage_page.gd"

signal closed

var paused: bool:
	get: return _paused
	set(value): set_reading("", value)


func _init(style: StageStyle, assets: Assets, definition: Dictionary) -> void:
	super(style, assets, definition)
	mouse_filter = MOUSE_FILTER_STOP
	mouse_force_pass_scroll_events = false
	_setup_panel(definition)


func layout(area: Vector2) -> void:
	StageStyle.place_page(self, area)


func key_pressed(key: Key, page_key := Callable()) -> bool:
	if paused or not is_visible_in_tree():
		return true
	if shortcut(key) or page_key.is_valid() and page_key.call(key):
		return true
	if key == KEY_ESCAPE:
		closed.emit()
		return true
	return false
