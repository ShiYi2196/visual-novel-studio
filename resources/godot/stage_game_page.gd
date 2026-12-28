extends "stage_page.gd"

const TableList = preload("stage_table_list.gd")

var _table_lists: Dictionary[String, TableList] = {}
var _color := Color.TRANSPARENT
var _background: StyleBox
var _cancel: Callable
var _allow_escape := true
var _interactive := true
var _confirm: Button
var _input_mode := "block"
var _page_key: Callable


func _init(style: StageStyle, assets: Assets, canvas: Vector2, page: Dictionary, cancel: Callable, confirm := false, panel: Variant = null, page_key := Callable()) -> void:
	super(style, assets, {"width": canvas.x, "height": canvas.y, "layout": page.get("layout", {})})
	mouse_force_pass_scroll_events = false
	_cancel = cancel
	var opening: Dictionary = page.get("opening", {})
	_input_mode = opening.get("input", "block")
	mouse_filter = MOUSE_FILTER_STOP if panel != null and _input_mode == "block" else MOUSE_FILTER_IGNORE
	_allow_escape = opening.get("closeOnEscape", true)
	_interactive = opening.get("input") != "none"
	_page_key = page_key
	if panel != null:
		_local.panel = panel
		_panel_show = page.get("onShow", [])
		if not panel.changed.is_connected(_update_bindings):
			panel.changed.connect(_update_bindings)
	set_inputs(page.pageId, page.inputs)
	if opening.get("presentation") != "overlay":
		_color = StageStyle.paint(page.get("backgroundColor"), Color.TRANSPARENT)
		var image: String = page.get("background", "")
		if not image.is_empty():
			_background = _surface(image, Color.TRANSPARENT, size, "cover", {})
	var controls: Array[Dictionary] = []
	for layer: Dictionary in page.layers:
		if layer.has("tableRepeat"):
			_add_table_layer(layer)
		else:
			var item := add_layer(layer, "", _interactive)
			if layer.has("tableControl"):
				controls.append(item)
	for item: Dictionary in controls:
		var list: TableList = _table_lists.get(item.layer.tableControl.ownerId)
		if list != null:
			list.controls.append(item)
		else:
			item.table_hidden = true
	for list: TableList in _table_lists.values():
		list.update_controls()
	if confirm:
		_add_confirm()
	if not _interactive:
		set_reading("", false)


func _add_table_layer(layer: Dictionary) -> void:
	var source: Dictionary = layer.tableRepeat
	var table: Dictionary = _context._state.tables.definitions[source.tableId]
	var count: int = table.order.size()
	var list: TableList
	if source.has("list"):
		list = _table_lists.get(source.list.ownerId)
		if list == null:
			list = TableList.new(source, _context._state.tables)
			_table_lists[list.owner_id] = list
		count = mini(count, list.page_size)
	for index in count:
		var copy := layer.duplicate(true)
		copy.templateId = layer.id
		copy.frame.matrix[5] += source.stride * index
		copy.frame.erase("layoutId")
		if list == null and copy.frame.matrix[5] >= size.y:
			break
		TableList.bind_row(copy, layer, index, table.order[index])
		var item := add_layer(copy, "", _interactive)
		if list != null:
			item.template = layer
			item.slot = index
			list.slots.append(item)


func _refresh_list(list: TableList) -> void:
	var hovered: Dictionary = _inputs.get(_hovered, {})
	list.rebind(_inputs, _faces)
	if not hovered.is_empty():
		_hovered = hovered.layer.id
	_update_bindings()


func _after_events(id: String, local: Dictionary) -> void:
	if not _inputs.has(id):
		return
	var layer: Dictionary = _inputs[id].layer
	if layer.button.action != "tableControl":
		super._after_events(id, local)
		return
	var control: Dictionary = layer.tableControl
	var list: TableList = _table_lists.get(control.ownerId)
	if list != null and list.navigate(control.role):
		_refresh_list(list)


func scroll_at(event: InputEventMouseButton) -> bool:
	if _paused or not is_visible_in_tree():
		return false
	if _table_lists.is_empty() or event.shift_pressed or event.button_index not in [MOUSE_BUTTON_WHEEL_UP, MOUSE_BUTTON_WHEEL_DOWN]:
		return super.scroll_at(event)
	var point := get_global_transform_with_canvas().affine_inverse() * event.position
	var lists := _table_lists.values()
	lists.reverse()
	for list: TableList in lists:
		if not list.area.has_point(point) or not list.slots.any(func(item: Dictionary) -> bool: return item.origin.visible):
			continue
		if not _pressed.is_empty():
			_cancelled_press = _pressed
			return true
		if list.navigate("previous" if event.button_index == MOUSE_BUTTON_WHEEL_UP else "next", true):
			_refresh_list(list)
		return true
	return super.scroll_at(event)


func _add_confirm() -> void:
	_confirm = Button.new()
	_confirm.name = "StartupConfirm"
	_confirm.text = "继续"
	_confirm.mouse_default_cursor_shape = CURSOR_POINTING_HAND
	var unit := StageStyle.fit_ratio(size, Vector2(1280, 720))
	_confirm.size = Vector2(124, 46) * unit
	_confirm.position = size - _confirm.size - Vector2(32, 28) * unit
	_confirm.add_theme_font_override("font", _style.system)
	_confirm.add_theme_font_size_override("font_size", maxi(1, roundi(20.0 * unit)))
	_confirm.add_theme_color_override("font_color", StageStyle.BRIGHT)
	_confirm.add_theme_stylebox_override("normal", _style.box(StageStyle.CHROME, 8, Color(StageStyle.BRIGHT, 0.45)))
	_confirm.add_theme_stylebox_override("hover", _style.box(StageStyle.CHROME, 8, _style.accent))
	_confirm.pressed.connect(_cancel.bind(false))
	add_child(_confirm)


func set_reading(mode: String, paused: bool) -> void:
	pause_media(paused)
	if _confirm != null:
		_confirm.disabled = paused
	super(mode, paused or not _interactive)


func input_mode() -> String:
	return _input_mode


func _draw() -> void:
	var area := Rect2(Vector2.ZERO, size)
	if _color.a > 0.0:
		draw_rect(area, _color)
	if _background != null:
		draw_style_box(_background, area)


func _dispatch(action: String) -> void:
	if _paused or not is_visible_in_tree():
		return
	if action in ["return", "close"]:
		if _cancel.is_valid():
			_cancel.call(false)
	else:
		requested.emit("back" if action == "rollback" else action)


func _origin(id: String, local: Dictionary, phase: String, step: String = "") -> Dictionary:
	var layer: Dictionary = _inputs[id].layer
	var origin := {"button": layer.get("templateId", id), "phase": phase, "tooltip": local.get("tooltip", "")}
	if layer.has("tableRow"):
		origin.tableRow = layer.tableRow
	if phase == "steps":
		origin.step = step
		origin.choices = local.choices.duplicate()
	return origin


func story_return(origin: Dictionary, route: Dictionary) -> Callable:
	var id: String = origin.get("button", "")
	if origin.has("tableRow"):
		id += ":" + origin.tableRow.rowId
		if not _inputs.has(id):
			# 从剧情或存档回到新建页面时，原来的行可能在另一屏。
			for list: TableList in _table_lists.values():
				if list.slots.any(func(item: Dictionary) -> bool: return item.template.id == origin.button) and list.reveal(origin.tableRow.rowId):
					_refresh_list(list)
					break
	if not _inputs.has(id):
		return Callable()
	var local := _local.duplicate(true)
	local.tooltip = origin.get("tooltip", "")
	local.choices = origin.get("choices", []).duplicate()
	match origin.phase:
		"beforeConfirmation": return _after_prefix.bind(id, local)
		"events": return _after_events.bind(id, local)
		"steps": return _run_steps.bind(id, local, route.frames)
	return Callable()


func cancel_page() -> bool:
	if _allow_escape and _interactive and not _paused and _cancel.is_valid():
		_cancel.call(true)
		return true
	return false


func key_pressed(key: Key, page_key: Callable) -> bool:
	if not is_visible_in_tree() or _paused and _interactive:
		return true
	var dispatch := _page_key if _page_key.is_valid() else page_key
	if _interactive and (shortcut(key) or dispatch.call(key)):
		return true
	if key in [KEY_ENTER, KEY_KP_ENTER] and _confirm != null and not _confirm.disabled:
		_cancel.call(false)
		return true
	if key == KEY_ESCAPE:
		return cancel_page()
	return false
