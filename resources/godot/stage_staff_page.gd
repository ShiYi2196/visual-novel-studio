extends "stage_panel_page.gd"

var scroll: ScrollContainer
var _roll: Dictionary


func _init(style: StageStyle, assets: Assets, definition: Dictionary) -> void:
	super(style, assets, definition)
	for layer: Dictionary in definition.layers:
		var item := add_layer(layer, "", layer.kind == "button")
		if layer.kind == "staffRoll":
			_add_roll(item)


func _add_roll(item: Dictionary) -> void:
	_roll = item
	var layer: Dictionary = item.layer
	scroll = ScrollContainer.new()
	scroll.set_meta("component_id", layer.id)
	scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	scroll.add_theme_stylebox_override("panel", StyleBoxEmpty.new())
	item.node.add_child(scroll)
	scroll.set_anchors_and_offsets_preset(PRESET_FULL_RECT)
	var label := _label(scroll, layer.get("text", ""), Rect2(Vector2.ZERO, scroll.size), layer.style, false)
	label.auto_translate_mode = Node.AUTO_TRANSLATE_MODE_DISABLED
	label.clip_text = false
	label.autowrap_trim_flags = 0
	label.size_flags_horizontal = SIZE_EXPAND_FILL
	item.label = label


func set_reading(mode: String, locked: bool) -> void:
	super(mode, locked)
	if scroll != null:
		scroll.mouse_behavior_recursive = MOUSE_BEHAVIOR_DISABLED if locked else MOUSE_BEHAVIOR_INHERITED
		scroll.focus_behavior_recursive = FOCUS_BEHAVIOR_DISABLED if locked else FOCUS_BEHAVIOR_INHERITED


func _dispatch(action: String) -> void:
	if not paused and is_visible_in_tree() and action in ["return", "close"]:
		closed.emit()


func key_pressed(key: Key, page_key := Callable()) -> bool:
	if super(key, page_key):
		return true
	if scroll == null or not scroll.is_visible_in_tree():
		return false
	var bar := scroll.get_v_scroll_bar()
	match key:
		KEY_PAGEUP, KEY_PAGEDOWN: bar.value += bar.page * (-0.85 if key == KEY_PAGEUP else 0.85)
		KEY_UP, KEY_DOWN: bar.value += -40.0 if key == KEY_UP else 40.0
		KEY_HOME: bar.value = bar.min_value
		KEY_END: bar.value = bar.max_value
		_: return false
	return true


func scroll_at(event: InputEventMouseButton) -> bool:
	if paused or not is_visible_in_tree():
		return false
	if scroll != null and scroll.is_visible_in_tree() and not event.shift_pressed and event.button_index in [MOUSE_BUTTON_WHEEL_UP, MOUSE_BUTTON_WHEEL_DOWN]:
		var point := get_canvas_transform().affine_inverse() * event.position
		var distance := -40.0 if event.button_index == MOUSE_BUTTON_WHEEL_UP else 40.0
		var bar := scroll.get_v_scroll_bar()
		if _roll.origin.contains(point) and _can_scroll(bar, distance):
			bar.value += distance * (event.factor if event.factor > 0.0 else 1.0)
			return true
	return super.scroll_at(event)
