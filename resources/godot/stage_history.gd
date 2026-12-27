extends Control

signal dismissed
signal requested(action: String)
signal feedback(message: String)

const StageStyle = preload("stage_style.gd")
const Assets = preload("stage_assets.gd")
const RecordPage = preload("stage_record_page.gd")
const HistoryRow = preload("stage_history_row.gd")

var _style: StageStyle
var _assets: Assets
var record_page: RecordPage
var _definition: Dictionary
var _shade: ColorRect
var _card: Panel
var _heading: Label
var _close: Button
var _body: ScrollContainer
var _content: Control
var _empty: Label
var _hint: Label
var _previous_focus: WeakRef
var _paused := false
var page_index := 0
var page_count := 1


func _init(style: StageStyle, assets: Assets = null, definition: Dictionary = {}) -> void:
	_style = style
	_assets = assets if assets != null else Assets.new({})
	_definition = definition
	mouse_filter = MOUSE_FILTER_STOP
	clip_contents = true
	if not _uses_record_page():
		_create_legacy_page()
	hide()


func _uses_record_page() -> bool:
	return not _definition.is_empty()


func _create_legacy_page() -> void:
	_shade = ColorRect.new()
	_shade.color = Color(0.02, 0.04, 0.09, 0.58)
	_shade.mouse_filter = MOUSE_FILTER_IGNORE
	add_child(_shade)
	_card = Panel.new()
	add_child(_card)
	_heading = Label.new()
	_heading.add_theme_font_override("font", _style.system)
	_heading.add_theme_color_override("font_color", StageStyle.BRIGHT)
	_heading.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	_card.add_child(_heading)
	_close = Button.new()
	_close.text = "返回  Esc"
	_close.add_theme_font_override("font", _style.system)
	_close.add_theme_color_override("font_color", StageStyle.BRIGHT)
	_close.mouse_default_cursor_shape = CURSOR_POINTING_HAND
	_close.pressed.connect(dismissed.emit)
	_card.add_child(_close)
	_body = ScrollContainer.new()
	_body.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	_body.vertical_scroll_mode = ScrollContainer.SCROLL_MODE_RESERVE
	_body.follow_focus = true
	_body.mouse_force_pass_scroll_events = false
	_body.add_theme_stylebox_override("panel", StyleBoxEmpty.new())
	_card.add_child(_body)
	_content = Control.new()
	_content.size_flags_horizontal = SIZE_EXPAND_FILL
	_content.mouse_filter = MOUSE_FILTER_IGNORE
	_body.add_child(_content)
	_empty = Label.new()
	_empty.text = "还没有完整显示的对白。"
	_empty.mouse_filter = MOUSE_FILTER_IGNORE
	_empty.add_theme_font_override("font", _style.system)
	_empty.add_theme_color_override("font_color", StageStyle.BRIGHT)
	_card.add_child(_empty)
	_hint = Label.new()
	_hint.text = "滚轮或 PageUp / PageDown 翻页    ·    L 或 Esc 返回剧情"
	_hint.add_theme_font_override("font", _style.system)
	_hint.add_theme_color_override("font_color", StageStyle.MUTED)
	_hint.clip_text = true
	_hint.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	_card.add_child(_hint)


func display(lines: Array) -> void:
	var owner_before := get_viewport().gui_get_focus_owner()
	_previous_focus = weakref(owner_before) if owner_before != null else null
	var limit := int(_definition.limit) if _definition.get("limit") != null else 0
	var records := records_for(lines, limit)
	if _uses_record_page():
		_remove_children()
		record_page = RecordPage.new(_style, _assets, _definition)
		record_page.requested.connect(_page_requested)
		record_page.feedback.connect(feedback.emit)
		add_child(record_page)
		record_page.display(records, page_index, page_count)
		record_page.set_reading("", _paused)
		show()
		record_page.panel_shown()
		layout(_style.view)
		var return_button := record_page.available_button("return")
		if return_button == null:
			_close = Button.new()
			_close.text = "返回  Esc"
			_close.add_theme_font_override("font", _style.system)
			_close.pressed.connect(_page_requested.bind("return"))
			add_child(_close)
			_close.set_anchors_and_offsets_preset(PRESET_TOP_RIGHT)
			_close.offset_left = -132
			_close.offset_right = -12
			_close.offset_top = 12
			_close.offset_bottom = 52
			return_button = _close
		return_button.grab_focus()
		if _definition.get("startsAtEnd", true):
			_scroll_to_latest.call_deferred(record_page.scroll)
		return
	_display_legacy(records)


static func records_for(lines: Array, limit: int = 0) -> Array:
	var records: Array = []
	var start := maxi(0, lines.size() - limit) if limit > 0 else 0
	for index in range(start, lines.size()):
		var line: Dictionary = lines[index]
		var speaker := str(line.get("speaker", "")).strip_edges().replace("\n", " ").replace("\r", " ")
		records.append({"values": {"historySpeaker": speaker, "historyHasSpeaker": not speaker.is_empty(), "historyDialogue": str(line.get("text", ""))},
			"enabled": false, "thumbnail": null, "name": "", "voiceId": line.get("voiceId", ""),
			"favoriteId": line.get("favoriteId", ""), "favorite": line.get("favorite", false)})
	return records


func _display_legacy(records: Array) -> void:
	_heading.text = "对白回顾  ·  %d 句" % records.size()
	_clear_rows()
	_empty.visible = records.is_empty()
	var data := {"width": 1, "height": 1, "collection": {
		"name": {"fontSize": 21, "textColor": StageStyle.MUTED}, "dialogue": {"fontSize": 22, "textColor": StageStyle.BRIGHT},
		"columns": false, "nameWidth": 165, "background": Color.TRANSPARENT, "padding": 8, "gap": 12, "voiceSize": 49, "sounds": {}}}
	for record: Dictionary in records:
		if not record.values.historyHasSpeaker:
			record.values.historySpeaker = "旁白"
			record.values.historyHasSpeaker = true
		var row := HistoryRow.new(_style, _assets, data, record)
		row.requested.connect(_page_requested)
		row.set_reading("", _paused)
		_content.add_child(row)
	show()
	layout(_style.view)
	_close.grab_focus()
	_scroll_to_latest.call_deferred(_body)


func _clear_rows() -> void:
	for row in _content.get_children():
		_content.remove_child(row)
		row.queue_free()


func _remove_children() -> void:
	for child in get_children():
		remove_child(child)
		child.queue_free()
	record_page = null
	_close = null


func _page_requested(action: String) -> void:
	if _paused or not visible:
		return
	if action == "return":
		dismissed.emit()
	elif action in ["previousPage", "nextPage"]:
		key_pressed(KEY_PAGEUP if action == "previousPage" else KEY_PAGEDOWN)
	elif action.begins_with("sound:") or action.begins_with("voiceFavorite:") or action.begins_with("voiceReplay:"):
		requested.emit(action)


func _scroll_to_latest(scroll: ScrollContainer) -> void:
	if not visible or not is_instance_valid(scroll) or not is_ancestor_of(scroll):
		return
	var bar := scroll.get_v_scroll_bar()
	bar.value = bar.max_value
	bar.set_deferred("value", 2147483647.0)


func dismiss() -> void:
	if not visible:
		return
	hide()
	if record_page != null:
		_remove_children()
	else:
		_clear_rows()
	if _previous_focus != null:
		_restore_focus.call_deferred(_previous_focus)
	_previous_focus = null


func _restore_focus(previous: WeakRef) -> void:
	var control: Control = previous.get_ref()
	if not visible and is_instance_valid(control) and control.is_visible_in_tree() and control.focus_mode != FOCUS_NONE:
		control.grab_focus()


func set_paused(value: bool) -> void:
	_paused = value
	if _close != null:
		_close.disabled = value
	if record_page != null:
		record_page.set_reading("", value)
	elif _content != null:
		for row: HistoryRow in _content.get_children():
			row.set_reading("", value)


func key_pressed(key: Key, page_key := Callable()) -> bool:
	if _paused or not visible:
		return true
	if key in [KEY_TAB, KEY_ENTER, KEY_KP_ENTER, KEY_SPACE]:
		var focused := get_viewport().gui_get_focus_owner()
		if focused != null and is_ancestor_of(focused):
			if key == KEY_TAB:
				var next := focused.find_next_valid_focus()
				if next == null or not is_ancestor_of(next):
					next = record_page.available_button("return") if _close == null else _close
				if next != null:
					next.grab_focus()
				return true
			if record_page == null and focused == _close and key == KEY_SPACE:
				return true
			if focused is Button and not focused.disabled:
				focused.pressed.emit()
				return true
	if key in [KEY_ESCAPE, KEY_L, KEY_F6, KEY_ENTER, KEY_KP_ENTER]:
		dismissed.emit()
		return true
	if record_page != null and key not in [KEY_PAGEUP, KEY_PAGEDOWN] and record_page.key_pressed(key, page_key):
		return true
	var scroll := record_page.scroll if record_page != null else _body
	var bar := scroll.get_v_scroll_bar()
	match key:
		KEY_PAGEUP, KEY_PAGEDOWN: bar.value += bar.page * (-0.85 if key == KEY_PAGEUP else 0.85)
		KEY_UP, KEY_DOWN: bar.value += _style.dp(-48 if key == KEY_UP else 48)
		KEY_HOME: bar.value = 0.0
		KEY_END: bar.value = bar.max_value
		_: return false
	return true


func scroll_at(event: InputEventMouseButton) -> bool:
	if _paused or not visible:
		return false
	if record_page != null:
		return record_page.scroll_at(event)
	return false


func _gui_input(event: InputEvent) -> void:
	if record_page != null and event is InputEventMouseButton and event.pressed and event.button_index == MOUSE_BUTTON_RIGHT:
		accept_event()
		_page_requested("return")


func layout(area: Vector2 = Vector2.ZERO) -> void:
	if area == Vector2.ZERO:
		area = _style.view
	size = area
	if record_page != null:
		record_page.layout(area)
		return
	if _shade == null:
		return
	_shade.size = size
	var edge := _style.dp(30)
	var header := _style.dp(46)
	_card.size = Vector2(minf(size.x - edge * 2, _style.dp(930)), size.y - edge * 2)
	_card.position = ((size - _card.size) * 0.5).round()
	_card.add_theme_stylebox_override("panel", _style.surface(StageStyle.CHROME, Color(StageStyle.BRIGHT, 0.16)))
	_close.add_theme_font_size_override("font_size", _style.dp(17))
	_close.add_theme_stylebox_override("normal", _style.box(Color(StageStyle.BRIGHT, 0.08), 8))
	_close.add_theme_stylebox_override("hover", _style.box(Color(StageStyle.BRIGHT, 0.18), 8))
	_close.add_theme_stylebox_override("focus", _style.box(Color.TRANSPARENT, 8, Color(StageStyle.BRIGHT, 0.42)))
	_close.size = Vector2(_style.dp(120), header)
	_close.position = Vector2(_card.size.x - edge - _close.size.x, edge)
	_heading.add_theme_font_size_override("font_size", _style.dp(26))
	_heading.position = Vector2(edge, edge)
	_heading.size = Vector2(_close.position.x - edge * 2, header)
	_hint.add_theme_font_size_override("font_size", _style.dp(15))
	_hint.position = Vector2(edge, _card.size.y - edge - _style.dp(20))
	_hint.size = Vector2(_card.size.x - edge * 2, _style.dp(23))
	_body.position = Vector2(edge, edge * 2 + header)
	_body.scale = Vector2.ONE * (_style.dp(22) / 22.0)
	_body.size = Vector2(_card.size.x - edge * 2, _hint.position.y - _body.position.y - edge) / _body.scale
	_empty.position = _body.position
	_empty.add_theme_font_size_override("font_size", _style.dp(22))
	var width := maxf(1.0, _body.size.x - 20.0)
	var top := 0.0
	for row: HistoryRow in _content.get_children():
		row.fit(Vector2(width, 1.0))
		row.position = Vector2(0, top)
		top += row.size.y
	_content.custom_minimum_size.y = top
