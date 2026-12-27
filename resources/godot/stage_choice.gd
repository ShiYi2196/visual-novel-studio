extends "stage_page.gd"

signal picked(index: int)

const RecordRow = preload("stage_record_row.gd")

var scroll := ScrollContainer.new()
var _content := Control.new()
var _list_item: Dictionary
var _layout: Dictionary
var _list_resized := false
var _option_style: Dictionary
var _option_faces: Dictionary[String, StyleBox] = {}
var _captions: Dictionary[Button, Label] = {}
var _rows: Array[RecordRow] = []
var _footer: Control
var _placing := false


func _init(style: StageStyle, assets: Assets, data: Dictionary, prompt: String, options: Array[Button]) -> void:
	super(style, assets, data)
	if not prompt.is_empty():
		register_layout(data.get("narrationLayout", {}))
		for layer: Dictionary in data.narration:
			add_layer(layer, prompt)
	for layer: Dictionary in data.before:
		add_layer(layer, "", data.has("row") and layer.has("button"))
	_list(data.list, options)
	for layer: Dictionary in data.after:
		add_layer(layer, "", data.has("row") and layer.has("button"))


func _list(list: Dictionary, options: Array[Button]) -> void:
	scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	scroll.add_theme_stylebox_override("panel", StyleBoxEmpty.new())
	var collection: Dictionary = list.get("repeat", {}).get("collection", {})
	_list_item = _track(list, scroll, _frame(list.frame, scroll, collection.is_empty()))
	if collection.has("cells"):
		scroll.mouse_filter = MOUSE_FILTER_IGNORE
		_content.size_flags_vertical = SIZE_EXPAND_FILL
	if not collection.is_empty():
		_content.size_flags_horizontal = SIZE_EXPAND_FILL
	_content.mouse_filter = MOUSE_FILTER_IGNORE
	scroll.add_child(_content)
	if list.has("repeat"):
		scroll.vertical_scroll_mode = ScrollContainer.SCROLL_MODE_RESERVE if list.repeat.scrollbar else ScrollContainer.SCROLL_MODE_SHOW_NEVER
		return
	set_options(options)


func clear_options() -> void:
	for child in _content.get_children():
		_content.remove_child(child)
		child.queue_free()
	_rows.clear()
	_captions.clear()


func set_options(options: Array[Button]) -> void:
	var list: Dictionary = _list_item.layer
	_layout = list.layouts.back()
	for candidate: Dictionary in list.layouts:
		if options.size() <= candidate.capacity:
			_layout = candidate
			break
	var focus := StyleBoxFlat.new()
	focus.draw_center = false
	focus.set_border_width_all(2)
	focus.border_color = _style.accent
	for button: Button in options:
		button.clip_text = true
		button.clip_contents = true
		button.accessibility_name = button.text
		button.add_theme_font_size_override("font_size", 1)
		for color in ["font_color", "font_hover_color", "font_pressed_color", "font_hover_pressed_color", "font_focus_color", "font_disabled_color"]:
			button.add_theme_color_override(color, Color.TRANSPARENT)
		button.add_theme_stylebox_override("focus", focus)
		_content.add_child(button)
		var label := _label(button, button.text, Rect2(), list.style, true)
		_captions[button] = label
		label.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
		label.ready.connect(_caption_ready.bind(label, button))
		button.focus_entered.connect(_focus.bind(button))
		button.focus_exited.connect(_option_state.bind(button))
		button.mouse_entered.connect(_option_state.bind(button))
		button.mouse_exited.connect(_option_state.bind(button))
	_place_options()
	if is_inside_tree():
		_list_resized = true
		_update_bindings()


func set_rows(labels: Array, options: Array[Button]) -> void:
	for caption in labels:
		var row := add_record({"values": {"choiceText": str(caption), "choiceEnabled": true, "choiceSelected": false}})
		options.append(row.button)
	if is_node_ready():
		_place_rows()


func add_record(record: Dictionary) -> RecordRow:
	var row := _create_row(_list_item.layer.repeat, record)
	row.requested.connect(_row_requested.bind(_rows.size()))
	row.height_changed.connect(_place_rows)
	if row.button != null:
		row.button.focus_entered.connect(_scroll_to.bind(row))
	_rows.append(row)
	_content.add_child(row)
	return row


func _create_row(data: Dictionary, record: Dictionary) -> RecordRow:
	return RecordRow.new(_style, _assets, data, record)


func _row_requested(action: String, index: int) -> void:
	if _paused or not is_visible_in_tree():
		return
	if action == "choiceRow":
		picked.emit(index)
	elif action.begins_with("sound:"):
		requested.emit(action)


func _ready() -> void:
	super._ready()
	if not _rows.is_empty():
		_place_rows()


func _place_rows() -> void:
	if _placing or not _content.is_node_ready():
		return
	_placing = true
	var spec: Dictionary = _list_item.layer.repeat
	var region: Dictionary = _geometry[_list_item.layout_id]
	var line: Dictionary = _geometry[spec.frame.layoutId]
	var bounds := scroll.get_parent_control().get_rect()
	var viewport: Rect2 = region.content.intersection(bounds)
	scroll.position = viewport.position - bounds.position
	if _footer != null and _footer.visible:
		var footer_height := minf(40.0, viewport.size.y * 0.25)
		viewport.size.y -= footer_height
		_footer.position = scroll.position + Vector2(0, viewport.size.y)
		_footer.size = Vector2(viewport.size.x, footer_height)
	scroll.size = viewport.size
	var start: Vector2 = line.local.origin - viewport.position
	var gutter := 18.0 if spec.scrollbar else 0.0
	var width := maxf(1.0, region.content.size.x - gutter)
	var area: Vector2 = line.outer.size
	scroll.visible = line.shown and viewport.has_area() and area.x > 0.0 and area.y > 0.0
	area.x = clampf(area.x * width / maxf(1.0, region.content.size.x), 1.0, width)
	area.y = maxf(1.0, area.y)
	var top := maxf(0.0, start.y)
	var height := 0.0
	for row in _rows:
		row.set_reading(_mode, _paused)
		row.fit(area)
		if row.visible:
			row.position = Vector2(start.x, top)
			height = top + row.size.y
			top = height + spec.gap
	_placing = false
	_update_scroll(height)


static func _caption_box(rules: Dictionary, width: float, height: int) -> Dictionary:
	if not rules.has("caption"):
		return {"x": 12, "y": 6, "width": maxf(1.0, width - 24), "height": maxi(1, height - 12)}
	var rect: Dictionary = rules.caption
	var left := int(rect.x * width + 0.5)
	var top := int(rect.y * height + 0.5)
	return {"x": left, "y": top,
		"width": maxf(1.0, minf(int(rect.width * width + 0.5), width - left)),
		"height": maxi(1, mini(int(rect.height * height + 0.5), height - top))}


func _measure_options(rules: Dictionary) -> Dictionary:
	var area := scroll.size
	var count := _captions.size()
	var gap := maxi(0, int(rules.get("gapY", 10)))
	var requested := roundi(_list_item.bound.get("fontSize", rules.fontSize))
	var font_size := maxi(12, mini(requested, floori(maxi(1, roundi(area.y)) * 0.7)))
	var fitted := (area.y - gap * maxi(0, count - 1)) / maxi(1, count)
	var item_height := maxi(32, int(rules.get("itemHeight", maxf(font_size + 24, minf(80, fitted)))))
	var stride := item_height + gap
	var overflow := count * stride - gap > area.y
	var item_width := maxf(1.0, area.x - (18.0 if overflow else 0.0))
	return {"capacity": maxi(1, floori((area.y + gap) / stride)), "overflow": overflow,
		"itemWidth": item_width, "itemHeight": item_height, "gap": gap, "fontSize": mini(font_size, item_height - 12),
		"caption": _caption_box(rules, item_width, item_height)}


func _place_options() -> void:
	var area := Vector2(_layout.itemWidth, _layout.itemHeight)
	var stride := area.y + float(_layout.gap)
	var box: Dictionary = _layout.caption
	var caption := Rect2(box.x, box.y, box.width, box.height)
	_update_scroll(maxf(0.0, _captions.size() * stride - float(_layout.gap)))
	for button: Button in _captions:
		button.position = Vector2(0, button.get_index() * stride)
		button.size = area
		var label := _captions[button]
		label.position = caption.position
		label.size = caption.size
		if label.is_node_ready():
			_caption_ready(label, button)


func _update_scroll(height: float) -> void:
	_content.custom_minimum_size.y = height
	_content.size.y = height
	scroll.update_minimum_size()
	if scroll.is_inside_tree() and not scroll.sort_children.is_connected(_restore_scroll):
		scroll.sort_children.connect(_restore_scroll, CONNECT_ONE_SHOT | CONNECT_DEFERRED)
		scroll.queue_sort()


func _restore_scroll() -> void:
	if not scroll.is_inside_tree():
		return
	var limit := maxi(0, ceili(_content.custom_minimum_size.y - scroll.size.y))
	if scroll.scroll_vertical > limit:
		scroll.scroll_vertical = limit
	var focused := scroll.get_viewport().gui_get_focus_owner() as Button
	if focused != null and _captions.has(focused):
		_scroll_to(focused)
	elif focused != null:
		for row in _rows:
			if row.button == focused:
				_scroll_to(row)
				break


func _resized_item(item: Dictionary) -> void:
	super._resized_item(item)
	if item.node == scroll:
		_list_resized = true


func _update_bindings() -> void:
	super._update_bindings()
	if _list_item.layer.has("repeat"):
		_place_rows()
		return
	if not _list_resized and _list_item.state == "ready":
		return
	_list_item.state = "ready"
	var list: Dictionary = _list_item.layer
	var style: Dictionary = list.style.merged(_list_item.bound, true)
	var reflow: bool = list.has("reflow") and (_list_resized or _option_style.get("fontSize") != style.get("fontSize"))
	_list_resized = false
	_option_style = style
	if reflow:
		_layout = _measure_options(list.reflow)
	var area := Vector2(_layout.itemWidth, _layout.itemHeight)
	var fill := StageStyle.paint(_option_style.get("background"), _style.paper)
	var colors := {"idle": fill, "hover": StageStyle.paint(_option_style.get("hoverBackground"), Color("586157")),
		"pressed": StageStyle.paint(_option_style.get("pressedBackground"), Color("344638")),
		"disabled": StageStyle.paint(_option_style.get("disabledBackground"), fill)}
	for state: String in colors:
		_option_faces[state] = _image_surface(list, _option_style, state, area, colors[state])
	for button: Button in _captions:
		button.add_theme_stylebox_override("hover", _option_faces.hover)
		button.add_theme_stylebox_override("pressed", _option_faces.pressed)
		button.add_theme_stylebox_override("hover_pressed", _option_faces.pressed)
		button.add_theme_stylebox_override("disabled", _option_faces.disabled)
		_option_state(button)
	if reflow:
		_place_options()


func _option_state(button: Button) -> void:
	var focused := button.is_inside_tree() and button.has_focus()
	button.add_theme_stylebox_override("normal", _option_faces.hover if focused else _option_faces.idle)
	var state := "hover" if focused or button.is_hovered() else "idle"
	_label_style(_captions[button], _option_style, roundi(_layout.fontSize), "disabled" if button.disabled else state)
	_fit_first_line(_captions[button], _option_style, _layout.caption.height)


func _caption_ready(label: Label, button: Button) -> void:
	button.tooltip_text = button.text if label.get_line_count() > label.get_visible_line_count() else ""


func _focus(button: Button) -> void:
	_option_state(button)
	_scroll_to(button)


func _scroll_to(button: Control) -> void:
	var top := button.position.y
	var bottom := top + button.size.y
	if top < scroll.scroll_vertical or button.size.y > scroll.size.y:
		scroll.scroll_vertical = roundi(top)
	elif bottom > scroll.scroll_vertical + scroll.size.y:
		scroll.scroll_vertical = roundi(bottom - scroll.size.y)
