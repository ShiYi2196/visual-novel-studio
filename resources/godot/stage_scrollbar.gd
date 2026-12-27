extends Control

signal changed(value: float)

const Assets = preload("stage_assets.gd")
const StageStyle = preload("stage_style.gd")
const THUMB_COLORS := {
	"idle": Color("d4cbb5"), "hover": Color("fff5de"),
	"pressed": Color("c9c0aa"), "disabled": Color("626b68")
}

var paused: bool = false:
	set(value):
		if paused != value:
			paused = value
			_update_interaction()

var _axis: int
var _page := 0.0
var _maximum := 0.0
var _offset := 0.0
var _hovered := false
var _grab := -1.0
var _last_point := 0.0
var _travel := 0.0
var _track: Texture2D
var _track_height: float
var _thumb_height: float
var _images: Dictionary[String, Texture2D] = {}
var _surface := StyleBoxTexture.new()
var _brightness: Dictionary
var _fit: String
var _leading := Vector2.ZERO
var _trailing := Vector2.ZERO
var _minimum := 16.0


func _init(style: StageStyle, assets: Assets, vertical: bool, skin: Dictionary = {}) -> void:
	theme = style
	texture_filter = TEXTURE_FILTER_LINEAR
	mouse_force_pass_scroll_events = false
	_axis = Vector2.AXIS_Y if vertical else Vector2.AXIS_X
	_track = assets.image(skin.get("trackId", ""))
	_track_height = skin.get("trackHeight", 16.0 if skin.is_empty() else 5.0)
	_thumb_height = skin.get("thumbHeight", 16.0 if skin.is_empty() else 31.0)
	var thumb: Dictionary = skin.get("thumb", {})
	for state: String in THUMB_COLORS:
		var image := assets.image(thumb.get(state, ""))
		if image != null:
			_images[state] = image
	_brightness = thumb.get("brightness", {})
	_fit = thumb.get("fit", "stretch")
	if _fit == "nineSlice":
		var borders: Dictionary = thumb.get("borders", {})
		_leading = Vector2(borders.get("left", 12), borders.get("top", 12))
		_trailing = Vector2(borders.get("right", 12), borders.get("bottom", 12))
		_minimum = ceilf(_leading[_axis] + _trailing[_axis] + 1.0)


func set_range(content_size: float, viewport_size: float, offset: float) -> void:
	var page := maxf(0.0, viewport_size)
	var maximum := maxf(0.0, content_size - page)
	var next := clampf(offset, 0.0, maximum)
	if page != _page or maximum != _maximum:
		_page = page
		_maximum = maximum
		_update_interaction()
	if next != _offset:
		_offset = next
		queue_redraw()


func _update_interaction() -> void:
	_grab = -1.0
	var enabled := not paused and _maximum > 0.0
	mouse_filter = MOUSE_FILTER_IGNORE if paused else MOUSE_FILTER_STOP
	mouse_default_cursor_shape = CURSOR_POINTING_HAND if enabled else CURSOR_ARROW
	focus_mode = FOCUS_ALL if enabled else FOCUS_NONE
	queue_redraw()


func _notification(what: int) -> void:
	match what:
		NOTIFICATION_MOUSE_ENTER, NOTIFICATION_MOUSE_EXIT:
			_hovered = what == NOTIFICATION_MOUSE_ENTER
			queue_redraw()
		NOTIFICATION_RESIZED, NOTIFICATION_VISIBILITY_CHANGED, NOTIFICATION_FOCUS_EXIT, NOTIFICATION_WM_WINDOW_FOCUS_OUT:
			_cancel_drag()


func _bar_rect(start: float, length: float, thickness: float) -> Rect2:
	if _axis == Vector2.AXIS_Y:
		return Rect2(0.0, start, size.x, length)
	var height := minf(size.y, thickness)
	return Rect2(start, (size.y - height) * 0.5, length, height)


func _thumb_rect() -> Rect2:
	var length: float = size[_axis]
	if _maximum <= 0.0:
		return _bar_rect(0.0, length, _thumb_height)
	var proportional := floorf(length * _page / (_page + _maximum))
	var thumb_size := minf(length, maxf(_minimum, proportional))
	var start := floorf(_offset / _maximum * (length - thumb_size))
	return _bar_rect(start, thumb_size, _thumb_height)


func _state() -> String:
	if paused or _maximum <= 0.0:
		return "disabled"
	if _grab >= 0.0:
		return "pressed"
	return "hover" if _hovered else "idle"


func _draw() -> void:
	if size.x <= 0.0 or size.y <= 0.0:
		return
	var track := _bar_rect(0.0, size[_axis], _track_height)
	if _track != null:
		draw_texture_rect(_track, track, false)
	else:
		draw_rect(track, Color("282e2c"))
	var state := _state()
	var area := _thumb_rect()
	var image: Texture2D = _images.get(state)
	if image == null and state == "pressed":
		image = _images.get("hover")
	if image == null:
		image = _images.get("idle")
	if image == null:
		draw_rect(area, THUMB_COLORS[state])
		return
	var opacity := 0.45 if state == "disabled" and not _images.has(state) else 1.0
	var brightness: float = _brightness.get(state, 1.0)
	_surface.texture = image
	_surface.modulate_color = Color(brightness, brightness, brightness, opacity)
	var source := image.get_size()
	var ratio := area.size / source
	match _fit:
		"contain":
			var fitted := source * minf(ratio.x, ratio.y)
			area = Rect2(area.get_center() - fitted * 0.5, fitted)
		"cover":
			var crop := area.size / maxf(ratio.x, ratio.y)
			_surface.region_rect = Rect2((source - crop) * 0.5, crop)
		"nineSlice":
			var leading := _leading.min(source - Vector2.ONE)
			var trailing := _trailing.min(source - Vector2.ONE - leading)
			var shrink := (area.size / (leading + trailing).max(Vector2.ONE)).min(Vector2.ONE)
			_surface.texture_margin_left = floorf(leading.x * shrink.x)
			_surface.texture_margin_top = floorf(leading.y * shrink.y)
			_surface.texture_margin_right = floorf(trailing.x * shrink.x)
			_surface.texture_margin_bottom = floorf(trailing.y * shrink.y)
	draw_style_box(_surface, area)


func _change(value: float) -> void:
	var next := clampf(value, 0.0, _maximum)
	if next == _offset:
		return
	_offset = next
	queue_redraw()
	changed.emit(_offset)


func _begin_drag(point: float) -> void:
	var thumb := _thumb_rect()
	var length: float = thumb.size[_axis]
	_travel = size[_axis] - length
	if _travel <= 0.0:
		return
	var distance: float = point - thumb.position[_axis]
	var on_thumb := distance >= 0.0 and distance <= length
	_grab = distance if on_thumb else length * 0.5
	_last_point = point
	queue_redraw()
	if not on_thumb:
		_drag_to(point)


func _drag_to(point: float) -> void:
	_last_point = point
	_change((point - _grab) / _travel * _maximum)


func _cancel_drag() -> void:
	if _grab >= 0.0:
		_grab = -1.0
		queue_redraw()


func _mouse_button(event: InputEventMouseButton) -> void:
	if event.canceled:
		_cancel_drag()
	elif event.button_index == MOUSE_BUTTON_LEFT:
		var point: float = event.position[_axis]
		if event.pressed:
			_begin_drag(point)
		elif _grab >= 0.0:
			if point != _last_point:
				_drag_to(point)
			_cancel_drag()
	elif not event.pressed:
		return
	elif _grab >= 0.0:
		_cancel_drag()
	elif event.ctrl_pressed:
		return
	else:
		var step := 16.0 * (event.factor if event.factor > 0.0 else 1.0)
		match event.button_index:
			MOUSE_BUTTON_WHEEL_UP, MOUSE_BUTTON_WHEEL_LEFT: _change(_offset - step)
			MOUSE_BUTTON_WHEEL_DOWN, MOUSE_BUTTON_WHEEL_RIGHT: _change(_offset + step)
			_: return
	accept_event()


func _gui_input(event: InputEvent) -> void:
	if paused or _maximum <= 0.0:
		return
	if event is InputEventMouseButton:
		_mouse_button(event)
	elif event is InputEventMouseMotion and _grab >= 0.0:
		if event.button_mask != MOUSE_BUTTON_MASK_LEFT:
			_cancel_drag()
		elif event.position[_axis] != _last_point:
			_drag_to(event.position[_axis])
		accept_event()
	elif event is InputEventKey and event.pressed:
		var vertical := _axis == Vector2.AXIS_Y
		match event.keycode:
			KEY_HOME: _change(0.0)
			KEY_END: _change(_maximum)
			KEY_PAGEUP: _change(_offset - _page)
			KEY_PAGEDOWN: _change(_offset + _page)
			KEY_ESCAPE when _grab >= 0.0: _cancel_drag()
			_ when event.keycode == (KEY_UP if vertical else KEY_LEFT): _change(_offset - 40.0)
			_ when event.keycode == (KEY_DOWN if vertical else KEY_RIGHT): _change(_offset + 40.0)
			_: return
		accept_event()
