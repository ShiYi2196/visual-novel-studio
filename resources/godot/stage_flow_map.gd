extends Control

signal requested(action: String)
signal selected(entry: Dictionary, calls: Array)

const Assets = preload("stage_assets.gd")
const StageStyle = preload("stage_style.gd")
const StagePage = preload("stage_page.gd")
const FlowCanvas = preload("stage_flow_canvas.gd")
const Rail = preload("stage_scrollbar.gd")

var _viewport := Control.new()
var _canvas: FlowCanvas
var _main: Rail
var _side: Rail
var _axis: int
var _views := {}
var _view_id := ""
var _parents: Array[Dictionary] = []
var _scroll := Vector2.ZERO
var _scroll_target := Vector2.ZERO
var _zoom := 1.0
var _drag := MOUSE_BUTTON_NONE
var _origin := Vector2.ZERO
var _initial := Vector2.ZERO
var _dragged := false
var _row: HBoxContainer
var _zoom_label: Label
var _progress_label: Label
var _back: Button
var _buttons: Array[Button] = []
var _layer: Dictionary
var _style: StageStyle
var paused := false:
	set(value):
		paused = value
		_main.paused = value
		if _side != null:
			_side.paused = value
		for button in _buttons:
			button.disabled = value
		if value:
			_cancel()


func _init(style: StageStyle, assets: Assets, page: StagePage, layer: Dictionary, progress: Dictionary) -> void:
	_layer = layer
	_style = style
	var graph: Dictionary = layer.graph
	for view: Dictionary in graph.views:
		_views[view.id] = view
	mouse_filter = MOUSE_FILTER_IGNORE
	_viewport.clip_contents = true
	_viewport.mouse_force_pass_scroll_events = false
	_viewport.gui_input.connect(_pointer)
	_viewport.mouse_exited.connect(_hover.bind({}))
	add_child(_viewport)
	_canvas = FlowCanvas.new(page, assets, graph, progress)
	_viewport.add_child(_canvas)
	_axis = Vector2.AXIS_Y if graph.vertical else Vector2.AXIS_X
	_main = Rail.new(style, assets, false, graph.get("scrollStyle", {}))
	_main.changed.connect(_from_rail.bind(_axis))
	add_child(_main)
	if graph.verticalBar:
		_side = Rail.new(style, assets, true)
		_side.changed.connect(_from_rail.bind(Vector2.AXIS_Y))
		add_child(_side)
	if graph.controls:
		_controls(graph)
	if _views.size() > 1:
		_back = _button("返回上一级", _back_view)
		_back.size = Vector2(140, 36)
		add_child(_back)


func _ready() -> void:
	_layout_map()
	_show_view("")
	resized.connect(_resize_map)


func _resize_map() -> void:
	_layout_map()
	_update_scroll(_scroll_target)


func _relative_rect(rect: Dictionary) -> Rect2:
	return Rect2(size * Vector2(rect.x, rect.y), size * Vector2(rect.width, rect.height))


func _layout_map() -> void:
	var graph: Dictionary = _layer.graph
	var view := Rect2(Vector2.ZERO, size)
	var inset := float(graph.viewport.x)
	if graph.has("relativeViewport"):
		view = _relative_rect(graph.relativeViewport)
		inset = 0.0
	var content := view.size
	if _row != null:
		content.y = maxf(1.0, content.y - 44.0)
		_row.position = view.position + Vector2(24, content.y)
		_row.size = Vector2(maxf(1.0, view.size.x - 24.0), graph.controlsRect.height)
	content.x -= inset * 2.0
	if _side != null:
		content.x -= 24.0
	var rail: Dictionary = graph.get("scrollStyle", {}).get("rect", {})
	if rail.is_empty():
		content.y -= graph.scrollbar.height + 8.0
	_viewport.position = view.position + Vector2(inset, 0)
	_viewport.size = content.max(Vector2.ONE)
	if rail.is_empty():
		_main.position = _viewport.position + Vector2(0, _viewport.size.y + 8)
		_main.size = Vector2(_viewport.size.x, graph.scrollbar.height)
	else:
		var custom := _relative_rect(rail)
		_main.position = custom.position
		_main.size = custom.size
	if _side != null:
		_side.position = _viewport.position + Vector2(_viewport.size.x + 8, 0)
		_side.size = Vector2(16, _viewport.size.y)
	if _back != null:
		_back.position = _viewport.position + Vector2(8, 4)


func _button(caption: String, callback: Callable) -> Button:
	var button := Button.new()
	button.text = caption
	button.custom_minimum_size = Vector2(38, 36)
	button.mouse_default_cursor_shape = CURSOR_POINTING_HAND
	button.add_theme_font_override("font", _style.system)
	button.add_theme_font_size_override("font_size", 20)
	button.add_theme_color_override("font_color", StageStyle.BRIGHT)
	button.add_theme_stylebox_override("normal", _style.box(Color("1b242fd9"), 4, Color.TRANSPARENT, 8))
	button.add_theme_stylebox_override("hover", _style.box(Color("354152"), 4, _style.accent, 8))
	if caption in ["−", "+"]:
		button.tooltip_text = "缩小流程图" if caption == "−" else "放大流程图"
		button.accessibility_name = button.tooltip_text
	button.pressed.connect(callback)
	_buttons.append(button)
	return button


func _label() -> Label:
	var label := Label.new()
	label.add_theme_font_override("font", _style.system)
	label.add_theme_font_size_override("font_size", 20)
	label.add_theme_color_override("font_color", StageStyle.BRIGHT)
	label.add_theme_stylebox_override("normal", _style.box(Color("1b242fd9"), 4, Color.TRANSPARENT, 8))
	label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	label.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	return label


func _controls(graph: Dictionary) -> void:
	_row = HBoxContainer.new()
	_row.add_theme_constant_override("separation", 6)
	if graph.showProgress:
		_progress_label = _label()
		_row.add_child(_progress_label)
	_row.add_child(_button("−", _zoom_by.bind(-0.1)))
	_zoom_label = _label()
	_zoom_label.custom_minimum_size.x = 62
	_row.add_child(_zoom_label)
	_row.add_child(_button("+", _zoom_by.bind(0.1)))
	_row.add_child(_button("定位当前位置", _locate))
	add_child(_row)


func _show_view(identity: String) -> void:
	_cancel()
	_view_id = identity
	_zoom = 1.0
	_canvas.show_view(_views[identity])
	if _back != null:
		_back.visible = not _parents.is_empty()
	if _progress_label != null:
		var seen := 0
		for item in _canvas.nodes:
			if item.seen:
				seen += 1
		_progress_label.text = "已读 %d / %d" % [seen, _views[identity].nodes.size()]
	_locate()


func _locate() -> void:
	for item in _canvas.nodes:
		if item.entry.id == _canvas.current:
			var center: Vector2 = item.rect.get_center()
			_move_to(center * _zoom - _viewport.size * 0.5)
			return
	_move_to(Vector2.ZERO)


func can_select(identity: String) -> bool:
	return not paused and is_visible_in_tree() and not _canvas.active_entry(identity).is_empty()


func _enter(entry: Dictionary) -> void:
	if paused or entry.is_empty() or _canvas.active_entry(entry.id) != entry:
		return
	var target: String = entry.get("viewId", "")
	if target.is_empty():
		_sound("clickSoundId")
		var calls := []
		for step in _parents:
			if step.has("callId"):
				calls.append(step.callId)
		selected.emit(entry, calls)
		return
	if target == _view_id or not _views.has(target):
		return
	_sound("clickSoundId")
	for index in _parents.size():
		if _parents[index].id == target:
			_parents.resize(index + 1)
			_back_view()
			return
	var parent := {"id": _view_id, "scroll": _scroll_target, "zoom": _zoom}
	if entry.has("callId"):
		parent.callId = entry.callId
	_parents.append(parent)
	_show_view(target)


func _back_view() -> void:
	if _parents.is_empty() or paused:
		return
	var previous: Dictionary = _parents.pop_back()
	_show_view(previous.id)
	_zoom = previous.zoom
	_scroll_target = previous.scroll
	_update_scroll(_scroll_target)


func _from_rail(value: float, axis: int) -> void:
	var next := _scroll
	next[axis] = value
	_move_to(next)


func _move_to(next: Vector2) -> void:
	_update_scroll(next)
	_scroll_target = _scroll


func _update_scroll(next: Vector2) -> void:
	var extent := _canvas.size * _zoom
	_scroll = next.clamp(Vector2.ZERO, (extent - _viewport.size).max(Vector2.ZERO))
	_canvas.position = -_scroll
	_canvas.scale = Vector2.ONE * _zoom
	_canvas.visible_area = Rect2(_scroll / _zoom, _viewport.size / _zoom)
	_canvas.queue_redraw()
	_main.set_range(extent[_axis], _viewport.size[_axis], _scroll[_axis])
	if _side != null:
		_side.set_range(extent.y, _viewport.size.y, _scroll.y)
	if _zoom_label != null:
		_zoom_label.text = "%d%%" % roundi(_zoom * 100)


func _zoom_by(delta: float, anchor := Vector2.INF) -> void:
	if anchor == Vector2.INF:
		anchor = _viewport.size * 0.5
	var before := (_scroll + anchor) / _zoom
	_zoom = clampf(snappedf(_zoom + delta, 0.1), 0.5, 1.5)
	_move_to(before * _zoom - anchor)


func _sound(key: String) -> void:
	if _layer.has(key):
		requested.emit("sound:" + str(_layer[key]))


func _hover(entry: Dictionary) -> void:
	var identity: String = entry.get("id", "")
	if _canvas.hovered == identity:
		return
	_canvas.hovered = identity
	_viewport.mouse_default_cursor_shape = CURSOR_ARROW if entry.is_empty() else CURSOR_POINTING_HAND
	if not identity.is_empty():
		_sound("hoverSoundId")
	_canvas.queue_redraw()


func _cancel() -> void:
	_drag = MOUSE_BUTTON_NONE
	_dragged = false
	_canvas.pressed = ""
	_hover({})
	_canvas.queue_redraw()


func _wheel_axis(event: InputEventMouseButton) -> int:
	if event.button_index in [MOUSE_BUTTON_WHEEL_LEFT, MOUSE_BUTTON_WHEEL_RIGHT]:
		return Vector2.AXIS_X
	var axis := 1 - _axis if event.shift_pressed else _axis
	return 1 - axis if _canvas.size[axis] * _zoom <= _viewport.size[axis] else axis


func can_scroll(event: InputEventMouseButton) -> bool:
	if not is_visible_in_tree() or not Rect2(Vector2.ZERO, _viewport.size).has_point(_viewport.get_global_transform_with_canvas().affine_inverse() * event.position):
		return false
	var axis := _wheel_axis(event)
	if event.button_index in [MOUSE_BUTTON_WHEEL_UP, MOUSE_BUTTON_WHEEL_LEFT]:
		return _scroll[axis] > 0
	return _scroll[axis] < _canvas.size[axis] * _zoom - _viewport.size[axis]


func _pointer(event: InputEvent) -> void:
	if paused or not event is InputEventMouse:
		return
	var point: Vector2 = event.position
	var entry := _canvas.node_at((point + _scroll) / _zoom)
	if event is InputEventMouseMotion:
		if _drag != MOUSE_BUTTON_NONE:
			if not event.button_mask & (1 << (_drag - 1)):
				_cancel()
				return
			if _dragged or point.distance_to(_origin) >= 4:
				_dragged = true
				_canvas.pressed = ""
				_hover({})
				_move_to(_initial + _origin - point)
		else:
			_hover(entry)
	elif event is InputEventMouseButton:
		if event.canceled:
			_cancel()
		elif event.button_index in [MOUSE_BUTTON_LEFT, MOUSE_BUTTON_MIDDLE]:
			if event.pressed:
				_drag = event.button_index
				_origin = point
				_initial = _scroll
				_dragged = false
				_canvas.pressed = entry.get("id", "")
				_canvas.queue_redraw()
			elif _drag == event.button_index:
				var click: bool = _drag == MOUSE_BUTTON_LEFT and not _dragged and entry.get("id") == _canvas.pressed
				_cancel()
				if click:
					_enter(entry)
		elif event.pressed and event.button_index in [MOUSE_BUTTON_WHEEL_UP, MOUSE_BUTTON_WHEEL_DOWN, MOUSE_BUTTON_WHEEL_LEFT, MOUSE_BUTTON_WHEEL_RIGHT]:
			var direction := -1.0 if event.button_index in [MOUSE_BUTTON_WHEEL_UP, MOUSE_BUTTON_WHEEL_LEFT] else 1.0
			if event.ctrl_pressed:
				_zoom_by(-direction * 0.1, point)
			else:
				var axis := _wheel_axis(event)
				_from_rail(_scroll[axis] + direction * 96.0 * maxf(event.factor, 1.0), axis)
			_hover(_canvas.node_at((point + _scroll) / _zoom))


func key_pressed(key: Key) -> bool:
	match key:
		KEY_ESCAPE:
			if _drag != MOUSE_BUTTON_NONE:
				_cancel()
			elif _parents.is_empty():
				return false
			else:
				_back_view()
		KEY_LEFT: _move_to(_scroll + Vector2.LEFT * 64)
		KEY_RIGHT: _move_to(_scroll + Vector2.RIGHT * 64)
		KEY_UP: _move_to(_scroll + Vector2.UP * 64)
		KEY_DOWN: _move_to(_scroll + Vector2.DOWN * 64)
		KEY_PAGEUP, KEY_PAGEDOWN: _from_rail(_scroll[_axis] + _viewport.size[_axis] * (-0.85 if key == KEY_PAGEUP else 0.85), _axis)
		KEY_HOME: _from_rail(0, _axis)
		KEY_END: _from_rail(_canvas.size[_axis] * _zoom, _axis)
		KEY_MINUS, KEY_KP_SUBTRACT: _zoom_by(-0.1)
		KEY_EQUAL, KEY_KP_ADD: _zoom_by(0.1)
		_: return false
	return true
