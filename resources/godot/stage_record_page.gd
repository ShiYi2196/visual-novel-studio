extends "stage_choice.gd"

signal activated(index: int)
signal delete_requested(index: int)

const HistoryRow = preload("stage_history_row.gd")
const Rail = preload("stage_scrollbar.gd")


class HistoryRail extends Rail:
	func _init(style: StageStyle, assets: Assets, skin: Dictionary) -> void:
		super(style, assets, true, skin)
		_track_height = maxf(1.0, skin.get("trackWidth", 5.0))
		_thumb_height = 0.0

	func _bar_rect(start: float, length: float, thickness: float) -> Rect2:
		if thickness == 0.0:
			return super._bar_rect(start, length, thickness)
		var width := minf(size.x, thickness)
		return Rect2((size.x - width) * 0.5, start, width, length)


var _previous: Button
var _next: Button
var _counter: Label
var _index := 0
var _count := 1
var _collection: Dictionary
var _rail: Rail
var _page_buttons: Array[Button] = []
var _empty: Label


func _init(style: StageStyle, assets: Assets, definition: Dictionary) -> void:
	_collection = definition.row.get("collection", {})
	var data := definition.merged({"list": definition.list.merged({"repeat": definition.row})}, true)
	super(style, assets, data, "", [])
	_setup_panel(definition)
	if not _collection.is_empty():
		_init_collection()
		return
	_previous = Button.new()
	_next = Button.new()
	_counter = Label.new()
	var bar := HBoxContainer.new()
	bar.alignment = BoxContainer.ALIGNMENT_CENTER
	bar.add_theme_constant_override("separation", 18)
	bar.hide()
	_footer = bar
	scroll.get_parent_control().add_child(bar)
	for part in [_previous, _counter, _next]:
		part.add_theme_font_override("font", style.system)
		part.add_theme_font_size_override("font_size", 18)
		bar.add_child(part)
	_previous.text = "上一页"
	_next.text = "下一页"
	_previous.set_meta("action", "previousPage")
	_next.set_meta("action", "nextPage")
	_previous.pressed.connect(_turn.bind(-1))
	_next.pressed.connect(_turn.bind(1))
	_counter.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	_counter.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_counter.add_theme_color_override("font_color", StageStyle.BRIGHT)
	_counter.add_theme_color_override("font_outline_color", Color.BLACK)
	_counter.add_theme_constant_override("outline_size", 4)


func _init_collection() -> void:
	var history: bool = _collection.kind == "historyList"
	if _collection.has("cells"):
		_footer = Control.new()
		_footer.mouse_filter = MOUSE_FILTER_IGNORE
		_content.add_child(_footer)
	if _collection.has("rail"):
		_rail = HistoryRail.new(_style, _assets, _collection.rail)
		_rail.changed.connect(_seek)
		scroll.get_v_scroll_bar().value_changed.connect(_sync_rail)
		_list_item.origin.add_child(_rail)
	if history:
		scroll.follow_focus = true
	if history or _collection.kind == "galleryGrid":
		var appearance: Dictionary = _collection.dialogue if history else _collection.navigation.text
		_empty = _label(_content, "暂无对话记录" if history else "暂无图片", Rect2(), appearance, false)
		_label_style(_empty, appearance, roundi(appearance.fontSize), "idle")
		_empty.hide()


func _seek(value: float) -> void:
	if not _paused and is_visible_in_tree():
		scroll.scroll_vertical = roundi(value)


func _sync_rail(value: float) -> void:
	_rail.set_range(_content.custom_minimum_size.y, scroll.size.y, value)


func _create_row(data: Dictionary, record: Dictionary) -> RecordRow:
	if _collection.get("kind") == "historyList":
		return HistoryRow.new(_style, _assets, data, record)
	return super._create_row(data, record)


func layout(area: Vector2) -> void:
	StageStyle.place_page(self, area)
	_place_rows()


func display(records: Array, page_index: int = 0, page_count: int = 1) -> void:
	_index = page_index
	_count = page_count
	if _collection.is_empty():
		_footer.visible = _count > 1
		_counter.text = "%d / %d" % [_index + 1, _count]
	elif _collection.has("cells"):
		_build_navigation()
	if _empty != null:
		_empty.visible = records.is_empty()
	_placing = true
	for row in _rows:
		_content.remove_child(row)
		row.queue_free()
	_rows.clear()
	for record: Dictionary in records:
		add_record(record)
	_placing = false
	set_reading(_mode, _paused)
	scroll.scroll_vertical = 0
	_place_rows()


func set_reading(mode: String, paused: bool) -> void:
	super.set_reading(mode, paused)
	if _collection.is_empty():
		_previous.disabled = paused or _index == 0
		_next.disabled = paused or _index + 1 >= _count


func _place_rows() -> void:
	if _collection.is_empty():
		super._place_rows()
		return
	if _placing or not _content.is_node_ready():
		return
	_placing = true
	var inactive: bool = _paused or not _list_item.bound.get("enabled", true)
	if _empty != null:
		_empty.size = scroll.size
	if _collection.has("cells"):
		_place_grid(inactive)
	else:
		_place_history(inactive)
	_placing = false


func _place_history(inactive: bool) -> void:
	var spec: Dictionary = _list_item.layer.repeat
	var width := maxf(1.0, scroll.size.x - (20.0 if spec.scrollbar else 0.0))
	var top := 0.0
	for row in _rows:
		row.set_reading(_mode, inactive)
		row.fit(Vector2(width, spec.height))
		row.position = Vector2(0, top)
		top += row.size.y + spec.gap
	_update_scroll(maxf(0.0, top - spec.gap))
	if _rail != null:
		var rect: Dictionary = _collection.rail.rect
		var ratio := scroll.size / Vector2(spec.frame.width, spec.frame.height)
		_rail.position = Vector2(rect.x, rect.y) * ratio
		_rail.size = Vector2(rect.width, rect.height) * ratio
		_rail.modulate.a = scroll.modulate.a
		_rail.paused = inactive
		_sync_rail(scroll.scroll_vertical)


func _place_grid(inactive: bool) -> void:
	var spec: Dictionary = _list_item.layer.repeat
	var ratio := scroll.size / Vector2(spec.frame.width, spec.frame.height)
	var cells: Array = _collection.cells
	for index in _rows.size():
		var row: RecordRow = _rows[index]
		row.visible = index < cells.size()
		if not row.visible:
			continue
		var cell: Dictionary = cells[index]
		row.set_reading(_mode, inactive)
		row.scale = ratio
		row.position = Vector2(cell.x, cell.y) * ratio
	var rect: Dictionary = _collection.navigation.rect
	_footer.position = Vector2(rect.x, rect.y) * ratio
	_footer.scale = ratio
	for button in _page_buttons:
		button.disabled = inactive or button.get_meta("unavailable")


func _scroll_to(control: Control) -> void:
	if not _collection.has("cells"):
		super._scroll_to(control)


func _build_navigation() -> void:
	for button in _page_buttons:
		_footer.remove_child(button)
		button.queue_free()
	_page_buttons.clear()
	var navigation: Dictionary = _collection.navigation
	var bounds: Dictionary = navigation.rect
	_footer.size = Vector2(bounds.width, bounds.height)
	var gap := float(navigation.gap)
	var limit := maxi(1, mini(_count, int(navigation.limit)))
	var arrows: bool = navigation.arrows or _count > limit
	var capacity := maxi(1, floori((bounds.width + gap) / (maxf(20.0, navigation.text.fontSize) + gap)))
	if limit + (2 if arrows else 0) > capacity:
		arrows = true
		limit = maxi(1, capacity - 2)
	var first := clampi(_index - floori(limit * 0.5), 0, _count - limit)
	var total := limit + (2 if arrows else 0)
	gap = minf(gap, bounds.width / (total * 2.0))
	var requested_width := float(navigation.get("width", 64.0))
	if limit < _count and _collection.kind == "saveSlots":
		requested_width = maxf(64.0, requested_width)
	var width := minf(requested_width, (bounds.width - gap * (total - 1)) / total)
	var height := minf(bounds.height, navigation.get("height", 57.0))
	var offset := Vector2((bounds.width - total * width - (total - 1) * gap) * 0.5, (bounds.height - height) * 0.5)
	for index in total:
		var target := first + index - (1 if arrows else 0)
		var arrow := arrows and (index == 0 or index == total - 1)
		if arrow:
			target = _index + (-1 if index == 0 else 1)
		var button := _page_button(target, arrow, Vector2(width, height))
		button.position = offset
		offset.x += width + gap
		_footer.add_child(button)
		_page_buttons.append(button)


func _page_button(target: int, arrow: bool, area: Vector2) -> Button:
	var navigation: Dictionary = _collection.navigation
	var skin: Dictionary = navigation.get("skin", {})
	var appearance: Dictionary = navigation.text
	var selected := not arrow and target == _index
	var label := str(target + 1)
	var action := "recordPage:%d" % target
	if arrow:
		label = "上一页" if target < _index else "下一页"
		action = "previousPage" if target < _index else "nextPage"
	var button := Button.new()
	button.set_meta("action", action)
	button.set_meta("unavailable", target < 0 or target >= _count)
	button.accessibility_name = label if arrow else "第 %d 页" % (target + 1)
	button.mouse_default_cursor_shape = CURSOR_POINTING_HAND
	button.clip_text = true
	button.clip_contents = true
	button.size = area
	var normal := StageStyle.paint(navigation.get("background"), Color("283133"))
	var ink := StageStyle.paint(appearance.textColor, _style.ink)
	if selected:
		ink = StageStyle.paint(navigation.get("selectedColor"), ink)
	for state: String in ["idle", "hover", "pressed", "disabled"]:
		var visual := "selected" if selected and state == "idle" else state
		var face := _image_surface({"skin": skin}, {}, visual, area, normal if visual in ["idle", "disabled"] else _style.accent)
		button.add_theme_stylebox_override("normal" if state == "idle" else state, face)
	button.add_theme_stylebox_override("hover_pressed", button.get_theme_stylebox("pressed"))
	if arrow or not skin.get("hideText", false):
		var caption := _label(button, label, Rect2(Vector2.ZERO, area), appearance, true)
		caption.add_theme_font_override("font", _assets.face(appearance.get("fontAssetId", ""), navigation.get("bold", false), false))
		caption.add_theme_color_override("font_color", ink)
		caption.horizontal_alignment = TextEffects.alignment(appearance.align)
		caption.autowrap_mode = TextServer.AUTOWRAP_OFF
		var text_width := float(label.length()) if arrow else label.length() * 0.65
		var font_size := mini(roundi(appearance.fontSize), floori(minf(area.y * 0.8, area.x / text_width)))
		caption.add_theme_font_size_override("font_size", maxi(1, font_size))
	button.pressed.connect(_jump.bind(target, action))
	return button


func _jump(target: int, action: String) -> void:
	if _paused or not is_visible_in_tree() or not _list_item.bound.get("enabled", true):
		return
	if target >= 0 and target < _count and target != _index:
		requested.emit(action)


func _turn(direction: int) -> void:
	_jump(_index + direction, "nextPage" if direction > 0 else "previousPage")


func _row_requested(action: String, index: int) -> void:
	if _paused or not is_visible_in_tree() or index < 0 or index >= _rows.size():
		return
	var current := _rows[index]
	if action == "recordRow" and current.button != null and not current.button.disabled and current.is_visible_in_tree():
		activated.emit(index)
	elif action == "recordDelete" and _list_item.bound.get("enabled", true) and current.available_button(action) != null:
		delete_requested.emit(index)
	elif action.begins_with("sound:") or (current is HistoryRow and (action.begins_with("voiceFavorite:") or action.begins_with("voiceReplay:"))):
		requested.emit(action)


func key_pressed(key: Key, page_key := Callable()) -> bool:
	if _paused or not is_visible_in_tree():
		return true
	if key in [KEY_PAGEUP, KEY_PAGEDOWN]:
		var direction := -1 if key == KEY_PAGEUP else 1
		if _count > 1:
			_turn(direction)
		else:
			scroll.scroll_vertical += roundi(direction * scroll.size.y * 0.85)
		return true
	return shortcut(key) or page_key.is_valid() and page_key.call(key)


func _dispatch(action: String) -> void:
	if action == "close":
		requested.emit("return")
	elif action in ["previousPage", "nextPage"] and _collection.has("cells"):
		_turn(-1 if action == "previousPage" else 1)
	else:
		super._dispatch(action)


func scroll_at(event: InputEventMouseButton) -> bool:
	if not _collection.has("cells") or _paused or not is_visible_in_tree():
		return super.scroll_at(event)
	var point := get_canvas_transform().affine_inverse() * event.position
	if _count > 1 and _list_item.origin.is_visible_in_tree() and _list_item.origin.contains(point):
		_turn(-1 if event.button_index in [MOUSE_BUTTON_WHEEL_LEFT, MOUSE_BUTTON_WHEEL_UP] else 1)
		return true
	return super.scroll_at(event)
