extends "stage_record_page.gd"

signal favorite_requested(index: int)

const AudioRow = preload("stage_audio_row.gd")

var _filter: Button
var _stop: Button
var _controls: Control


func _init(style: StageStyle, assets: Assets, definition: Dictionary) -> void:
	super(style, assets, definition)


func _init_collection() -> void:
	_footer = Control.new()
	_footer.mouse_filter = MOUSE_FILTER_IGNORE
	_content.add_child(_footer)
	var row: Dictionary = _list_item.layer.repeat
	if not row.scrollbar:
		scroll.mouse_filter = MOUSE_FILTER_IGNORE
	_content.size_flags_vertical = SIZE_EXPAND_FILL
	scroll.follow_focus = true
	_empty = _label(_content, "", Rect2(), _collection.caption, true)
	_label_style(_empty, _collection.caption, clampi(roundi(_collection.caption.fontSize), 12, 34), "idle")
	_empty.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_empty.add_theme_color_override("font_color", StageStyle.BRIGHT)
	_empty.add_theme_color_override("font_outline_color", Color.BLACK)
	_empty.add_theme_constant_override("outline_size", 5)
	_empty.hide()
	if _collection.get("controlsHeight", 0) > 0:
		_controls = Control.new()
		_controls.mouse_filter = MOUSE_FILTER_IGNORE
		_list_item.origin.add_child(_controls)
		_filter = _control("voiceFilter", 0)
		_stop = _control("voiceStop", 1)
		_stop.text = "停止试听"


func _control(action: String, index: int) -> Button:
	var control := Button.new()
	control.set_meta("action", action)
	control.size = Vector2(_collection.controlsWidth, _collection.controlsHeight)
	control.position.x = _list_item.layer.repeat.frame.width - (2 - index) * control.size.x - (1 - index) * 20
	control.clip_text = true
	control.mouse_default_cursor_shape = CURSOR_POINTING_HAND
	control.add_theme_font_override("font", _style.system)
	control.add_theme_font_size_override("font_size", clampi(floori(control.size.y * 0.56), 1, 24))
	control.pressed.connect(_dispatch.bind(action))
	_controls.add_child(control)
	return control


func _create_row(data: Dictionary, record: Dictionary) -> RecordRow:
	return AudioRow.new(_style, _assets, data, record)


func show_entries(records: Array, index: int, count: int, favorites_only: bool) -> void:
	_empty.text = "暂无音乐"
	if _collection.kind == "voiceCollection":
		_empty.text = "尚未收藏语音，可在对白回顾中点击收藏" if favorites_only else "暂无语音"
	if _filter != null:
		_filter.text = "仅收藏" if favorites_only else "全部语音"
	_footer.visible = count > 1 and not _collection.get("managed", false)
	if _collection.has("pageLabel"):
		for item: Dictionary in _items:
			if item.layer.id == _collection.pageLabel and item.has("label"):
				item.label.text = "%d / %d" % [index + 1, count]
	if _footer.visible:
		_index = index
		_count = count
		_build_navigation()
	super.display(records, index, count)


func _place_rows() -> void:
	if _placing or not _content.is_node_ready():
		return
	_placing = true
	var spec: Dictionary = _list_item.layer.repeat
	var ratio := scroll.size / Vector2(spec.frame.width, spec.frame.height)
	var inactive: bool = _paused or not _list_item.bound.get("enabled", true)
	var columns := int(_collection.columns)
	var step := Vector2(spec.width + _collection.gapX, spec.height + _collection.gapY)
	var first := float(_collection.top)
	var bottom := 0.0
	for index in _rows.size():
		var row: RecordRow = _rows[index]
		row.set_reading(_mode, inactive)
		row.scale = ratio
		row.position = Vector2(index % columns * step.x, first + floorf(float(index) / columns) * step.y) * ratio
		bottom = row.position.y + row.size.y * ratio.y
	if spec.scrollbar:
		_update_scroll(bottom)
	_empty.position = Vector2(0, first * ratio.y)
	_empty.size = Vector2(scroll.size.x, _collection.viewHeight * ratio.y)
	if _controls != null:
		_controls.scale = ratio
		_controls.modulate.a = scroll.modulate.a
		_filter.disabled = inactive
		_stop.disabled = inactive
	var rect: Dictionary = _collection.navigation.rect
	_footer.position = Vector2(rect.x, rect.y) * ratio
	_footer.scale = ratio
	for control in _page_buttons:
		control.disabled = inactive or control.get_meta("unavailable")
	_placing = false


func _row_requested(action: String, index: int) -> void:
	if action == "voiceFavorite":
		if not _paused and is_visible_in_tree() and index >= 0 and index < _rows.size() and _list_item.bound.get("enabled", true):
			favorite_requested.emit(index)
		return
	super._row_requested(action, index)


func update_playback(identity: String, stopped: bool, loop: bool, shuffle: bool) -> void:
	for row: AudioRow in _rows:
		row.select_playing(row.identity == identity)
	var states := {"musicPlayPause": not identity.is_empty() and not stopped, "musicLoop": loop, "musicShuffle": shuffle}
	for key: String in _inputs:
		var item: Dictionary = _inputs[key]
		var action: String = item.layer.button.action
		if states.has(action):
			item.bound.selected = states[action]
			_refresh(key)


func scroll_at(event: InputEventMouseButton) -> bool:
	if _paused or not is_visible_in_tree() or not _list_item.origin.is_visible_in_tree():
		return false
	var point := get_canvas_transform().affine_inverse() * event.position
	if _count > 1 and _list_item.origin.contains(point):
		_turn(-1 if event.button_index in [MOUSE_BUTTON_WHEEL_LEFT, MOUSE_BUTTON_WHEEL_UP] else 1)
		return true
	return super.scroll_at(event)
