extends Control

signal moved(direction: Vector2)
signal menu_requested

const IDLE := -2
const MOUSE := -1
const TRAVEL := 0.64
const DEAD_ZONE := 0.1

var _pointer := IDLE
var _direction := Vector2.ZERO
var _menu: Button


func _init() -> void:
	mouse_filter = MOUSE_FILTER_STOP
	focus_mode = FOCUS_NONE
	hide()


func place(view: Vector2, dialogue_top: float, exploring := false) -> void:
	var edge := minf(view.x, view.y)
	var bottom := view.y - edge * 0.06 if exploring else view.y * 0.65
	if dialogue_top > 0.0:
		bottom = minf(bottom, dialogue_top * 0.94)
	var diameter := minf(edge * 0.23, bottom * 0.8)
	size = Vector2.ONE * diameter
	position = Vector2(edge * 0.04, bottom - diameter)
	if exploring and _menu == null:
		_menu = Button.new()
		_menu.text = "≡"
		_menu.tooltip_text = "打开游戏菜单"
		_menu.focus_mode = FOCUS_NONE
		_menu.pressed.connect(menu_requested.emit)
		_menu.modulate = Color(1.0, 1.0, 1.0, 0.78)
		add_child(_menu)
	if _menu != null:
		_menu.visible = exploring
		if exploring:
			var span := maxf(36.0, edge * 0.072)
			_menu.add_theme_font_size_override("font_size", roundi(span * 0.62))
			_menu.size = Vector2.ONE * span
			_menu.position = Vector2(view.x - edge * 0.035 - span, edge * 0.035) - position
	show()


func _has_point(point: Vector2) -> bool:
	return point.distance_to(size * 0.5) <= size.x * 0.5


func _notification(what: int) -> void:
	if what == NOTIFICATION_EXIT_TREE or (what == NOTIFICATION_VISIBILITY_CHANGED and not is_visible_in_tree()):
		_release()


func _release() -> void:
	if _pointer == IDLE:
		return
	_pointer = IDLE
	_direction = Vector2.ZERO
	moved.emit(_direction)
	queue_redraw()


func _drag(point: Vector2) -> void:
	var offset := (point - size * 0.5) / (size.x * 0.5 * TRAVEL)
	_direction = Vector2.ZERO if offset.length() < DEAD_ZONE else offset.limit_length()
	moved.emit(_direction)
	queue_redraw()


func _press(pointer: int, pressed: bool, point: Vector2) -> void:
	if pressed and _pointer == IDLE and _has_point(point):
		_pointer = pointer
		_drag(point)
	elif not pressed and _pointer == pointer:
		_release()


func _gui_input(event: InputEvent) -> void:
	if event.device == InputEvent.DEVICE_ID_EMULATION:
		accept_event()
		return
	if event is InputEventMouseButton and event.button_index == MOUSE_BUTTON_LEFT:
		_press(MOUSE, event.pressed and not event.canceled, event.position)
	elif event is InputEventScreenTouch:
		_press(event.index, event.pressed and not event.canceled, event.position)
	elif event is InputEventMouseMotion and _pointer == MOUSE:
		_drag(event.position)
	elif event is InputEventScreenDrag and _pointer == event.index:
		_drag(event.position)
	else:
		return
	accept_event()


func _draw() -> void:
	var center := size * 0.5
	var radius := center.x
	var stroke := maxf(1.0, radius * 0.028)
	var rim := Color(Color.WHITE, 0.48)
	draw_circle(center, radius, Color(0.04, 0.08, 0.14, 0.38), true, -1.0, true)
	draw_circle(center, radius - stroke * 0.5, rim, false, stroke, true)
	for axis: Vector2 in [Vector2.LEFT, Vector2.RIGHT, Vector2.UP, Vector2.DOWN]:
		draw_line(center + axis * radius * 0.76, center + axis * radius * 0.88, rim, stroke, true)
	var thumb := center + _direction * radius * TRAVEL
	draw_circle(thumb, radius * 0.31, Color(Color.WHITE, 0.65 if _pointer == IDLE else 0.9), true, -1.0, true)
