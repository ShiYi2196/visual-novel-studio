extends Control

signal picked(port: String, instance: int)
signal refresh_requested

const StageStyle = preload("stage_style.gd")
const NO_TARGET := -1
const CANCEL := -2
const PROMPT_LINES := 3

var _style: StageStyle
var _canvas: Vector2
var _hotspots: Array = []
var _areas: Array[Rect2] = []
var _instance := 0
var _show_hints := true
var _paused := false
var _submitted := false
var _pressed := NO_TARGET
var _hover := NO_TARGET
var _selected := NO_TARGET
var _pointer := Vector2.INF
var _panel := Panel.new()
var _fade_panel := false
var _prompt := Label.new()
var _hint := Label.new()
var _clock := Label.new()
var _cancel := Label.new()
var _cancel_area := Rect2()
var _seconds := 0
var _page := 0
var _pages := 1


func _init(style: StageStyle, canvas: Vector2) -> void:
	_style = style
	_canvas = Vector2(maxf(1.0, canvas.x), maxf(1.0, canvas.y))
	mouse_filter = MOUSE_FILTER_STOP
	mouse_force_pass_scroll_events = false
	clip_contents = true
	mouse_exited.connect(_reset_pointer)
	_panel.mouse_filter = MOUSE_FILTER_IGNORE
	add_child(_panel)
	for label: Label in [_prompt, _hint, _clock, _cancel]:
		label.mouse_filter = MOUSE_FILTER_IGNORE
		label.add_theme_font_override("font", style.system)
		label.add_theme_color_override("font_color", StageStyle.BRIGHT)
		label.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
		label.clip_text = true
		label.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
		_panel.add_child(label)
	_prompt.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_prompt.text_overrun_behavior = TextServer.OVERRUN_NO_TRIMMING
	_prompt.max_lines_visible = PROMPT_LINES
	_hint.add_theme_color_override("font_color", StageStyle.MUTED)
	_clock.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
	_cancel.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	hide()


func display(node: Dictionary, hotspots: Array, remaining: float, instance: int) -> void:
	_instance = instance
	_hotspots = hotspots.duplicate(true)
	_show_hints = bool(node.get("showHints", true))
	_submitted = false
	_selected = NO_TARGET
	_page = 0
	_clock.visible = float(node.get("timeoutSeconds", 0.0)) > 0.0
	_set_prompt(node)
	if _clock.visible:
		_set_seconds(remaining)
	else:
		_clock.text = ""
	show()
	layout()


func _set_prompt(node: Dictionary) -> void:
	_prompt.text = str(node.get("prompt", "")).strip_edges()
	if _prompt.text.is_empty():
		if _hotspots.is_empty():
			_prompt.text = "请稍候或按 Esc 取消" if _clock.visible else "请按 Esc 取消互动"
		else:
			_prompt.text = "请选择互动区域" if _show_hints else "请在画面中探索"


func is_current(instance: int) -> bool:
	return visible and _instance == instance


func _remap(index: int, hotspots: Array) -> int:
	if index < 0:
		return index
	var identifier: String = _hotspots[index].id
	for next in hotspots.size():
		if hotspots[next].id == identifier:
			return next
	return NO_TARGET


func update_areas(node: Dictionary, hotspots: Array) -> void:
	var was_empty := _hotspots.is_empty()
	_pressed = _remap(_pressed, hotspots)
	_selected = _remap(_selected, hotspots)
	_hotspots = hotspots
	_update_areas()
	if was_empty != _hotspots.is_empty():
		_set_prompt(node)
		_layout_panel()
	else:
		_place_panel()
		_update_hint()
	if _pointer.is_finite():
		_update_pointer(_pointer)
	queue_redraw()


func countdown(remaining: float) -> void:
	if visible and _clock.visible and not _paused and not _submitted:
		_set_seconds(remaining)


func _set_seconds(remaining: float) -> void:
	var seconds := ceili(maxf(0.0, remaining))
	if seconds == _seconds and not _clock.text.is_empty():
		return
	_seconds = seconds
	_clock.text = "剩余 %d 秒" % seconds
	_clock.add_theme_color_override("font_color", StageStyle.WARNING if seconds <= 5 else StageStyle.BRIGHT)


func clear() -> void:
	hide()
	_reset_pointer()
	_selected = NO_TARGET
	_hotspots = []
	_areas.clear()
	_cancel_area = Rect2()
	_prompt.text = ""
	_hint.text = ""
	_clock.text = ""


func set_paused(paused: bool) -> void:
	if _paused == paused:
		return
	_paused = paused
	_reset_pointer()
	_update_hint()
	queue_redraw()


func _pick(target: int) -> void:
	if not visible or _paused or _submitted or target == NO_TARGET:
		return
	if target >= 0 and (target >= _areas.size() or not _areas[target].has_area()):
		return
	var port := "cancel" if target == CANCEL else str(_hotspots[target].id)
	_submitted = true
	_reset_pointer()
	queue_redraw()
	picked.emit(port, _instance)


func _target(point: Vector2) -> int:
	if not Rect2(Vector2.ZERO, size).has_point(point):
		return NO_TARGET
	for index in range(_areas.size() - 1, -1, -1):
		if _areas[index].has_point(point):
			return index
	return CANCEL if _cancel_area.has_point(point) else NO_TARGET


func _reset_pointer() -> void:
	_pressed = NO_TARGET
	_pointer = Vector2.INF
	_panel.modulate.a = 1.0
	_set_hover(NO_TARGET)


func _set_hover(target: int) -> void:
	if _hover == target:
		return
	_hover = target
	mouse_default_cursor_shape = CURSOR_ARROW if target == NO_TARGET else CURSOR_POINTING_HAND
	queue_redraw()


func _update_pointer(point: Vector2) -> void:
	_pointer = point
	if _show_hints:
		_set_hover(_target(point))
	var over_panel := Rect2(_panel.position, _panel.size * _panel.scale).has_point(point)
	var over_button := _show_hints and _cancel_area.has_point(point)
	_panel.modulate.a = 0.2 if _fade_panel and over_panel and not over_button else 1.0


func _gui_input(event: InputEvent) -> void:
	if not visible or not event is InputEventMouse:
		return
	accept_event()
	if _paused or _submitted:
		return
	refresh_requested.emit()
	if event is InputEventMouseMotion:
		_update_pointer(event.position)
		return
	if not event is InputEventMouseButton:
		return
	if event.button_index == MOUSE_BUTTON_LEFT:
		var target := _target(event.position)
		if event.pressed:
			_pressed = NO_TARGET if event.double_click else target
		else:
			var matched: bool = _pressed == target and not event.canceled
			_pressed = NO_TARGET
			if matched:
				_pick(target)
	elif event.pressed and event.button_index in [MOUSE_BUTTON_WHEEL_UP, MOUSE_BUTTON_WHEEL_DOWN]:
		_turn_page(-1 if event.button_index == MOUSE_BUTTON_WHEEL_UP else 1)


func key_pressed(key: Key) -> bool:
	if not visible:
		return false
	var digit := key >= KEY_1 and key <= KEY_9
	var keypad := key >= KEY_KP_1 and key <= KEY_KP_9
	if not digit and not keypad and key not in [KEY_ESCAPE, KEY_TAB, KEY_LEFT, KEY_RIGHT, KEY_UP, KEY_DOWN,
			KEY_ENTER, KEY_KP_ENTER, KEY_SPACE, KEY_PAGEUP, KEY_PAGEDOWN]:
		return false
	if _paused or _submitted:
		return true
	refresh_requested.emit()
	_reset_pointer()
	if key == KEY_ESCAPE:
		_pick(CANCEL)
	elif key == KEY_PAGEUP or key == KEY_PAGEDOWN:
		_turn_page(-1 if key == KEY_PAGEUP else 1)
	elif digit or keypad:
		var index := key - (KEY_1 if digit else KEY_KP_1)
		if _show_hints and index < _hotspots.size():
			_pick(index)
	elif not _hotspots.is_empty():
		if key in [KEY_ENTER, KEY_KP_ENTER, KEY_SPACE] and _selected != NO_TARGET:
			_pick(_selected)
		else:
			var step := -1 if key in [KEY_LEFT, KEY_UP] else 1
			if _selected == NO_TARGET and step < 0:
				_selected = 0
			_selected = wrapi(_selected + step, 0, _hotspots.size())
			_update_hint()
			queue_redraw()
	return true


func _turn_page(step: int) -> void:
	_panel.modulate.a = 1.0
	_page = clampi(_page + step, 0, _pages - 1)
	_prompt.lines_skipped = _page * PROMPT_LINES
	_update_hint()


func _update_hint() -> void:
	_cancel.modulate.a = 0.5 if _paused else 1.0
	if _paused:
		_hint.text = "已暂停    F6 继续"
		return
	var prefix := "%d/%d  PgUp/Dn    " % [_page + 1, _pages] if _pages > 1 else ""
	if _hotspots.is_empty():
		_hint.text = prefix + "当前没有可互动的区域"
	elif _selected != NO_TARGET:
		var caption := "探索 %02d" % (_selected + 1)
		if _show_hints:
			caption = "%02d  %s" % [_selected + 1, str(_hotspots[_selected].name).replace("\n", " ")]
		_hint.text = prefix + "回车确认    " + caption
	elif _show_hints:
		_hint.text = prefix + "Tab 切换    回车确认    数字键选择"
	else:
		_hint.text = prefix + "点击画面探索    Tab 切换    回车确认"


func layout() -> void:
	_reset_pointer()
	size = _style.view
	_areas.clear()
	_cancel_area = Rect2()
	if not visible or size.x <= 0.0 or size.y <= 0.0:
		return
	_update_areas()
	_layout_panel()
	queue_redraw()


func _update_areas() -> void:
	_areas.clear()
	var pixel := size / _canvas
	for hotspot: Dictionary in _hotspots:
		if hotspot.has("objectTarget"):
			_areas.append(hotspot.get("objectArea", Rect2()))
			continue
		var origin := Vector2(float(hotspot.x), float(hotspot.y)) * size
		var extent := Vector2(float(hotspot.width), float(hotspot.height)) * size
		origin = origin.clamp(Vector2.ZERO, size - pixel)
		_areas.append(Rect2(origin, extent.clamp(pixel, size - origin)))


func _layout_panel() -> void:
	var inset := minf(_style.dp(22), minf(size.x, size.y) * 0.05)
	var padding := _style.dp(16)
	var gap := _style.dp(14)
	var cancel_width := maxi(96, _style.dp(106))
	var clock_width := maxi(100, _style.dp(106)) if _clock.visible else 0
	var reserved := padding * 2 + cancel_width + gap + clock_width
	var prompt_size := maxi(19, _style.dp(20))
	var natural := _style.system.get_string_size(_prompt.text, HORIZONTAL_ALIGNMENT_LEFT, -1, prompt_size).x
	var available := size - Vector2.ONE * inset * 2
	var text_width := maxf(maxi(322, _style.dp(336)), minf(ceilf(natural), minf(available.x, _style.dp(884)) - reserved))
	_prompt.position = Vector2(padding, _style.dp(11))
	_prompt.lines_skipped = 0
	_prompt.size.x = text_width
	_prompt.add_theme_font_size_override("font_size", prompt_size)
	if _prompt.get_line_count() > PROMPT_LINES:
		_prompt.add_theme_font_size_override("font_size", maxi(16, _style.dp(17)))
	var lines := maxi(1, _prompt.get_line_count())
	_pages = ceili(float(lines) / PROMPT_LINES)
	var line_height := _prompt.get_line_height() + _prompt.get_theme_constant("line_spacing")
	_prompt.size.y = minf(lines, PROMPT_LINES) * line_height
	_hint.add_theme_font_size_override("font_size", maxi(14, _style.dp(14)))
	_hint.position = _prompt.position + Vector2(0, _prompt.size.y + _style.dp(3))
	_hint.size = Vector2(text_width, maxi(_hint.get_line_height(), _style.dp(22)))
	_panel.size = Vector2(text_width + reserved, _hint.position.y + _hint.size.y + _style.dp(10))
	_panel.scale = Vector2.ONE * minf(1.0, minf(available.x / _panel.size.x, available.y / _panel.size.y))
	_clock.add_theme_font_size_override("font_size", maxi(16, _style.dp(16)))
	_clock.position = Vector2(padding + text_width, 0)
	_clock.size = Vector2(clock_width, _panel.size.y)
	_cancel.add_theme_font_size_override("font_size", maxi(16, _style.dp(16)))
	_cancel.size = Vector2(cancel_width, _style.dp(40))
	_cancel.position = Vector2(_panel.size.x - padding - cancel_width, (_panel.size.y - _cancel.size.y) * 0.5)
	_place_panel(true)
	_turn_page(0)


func _place_panel(restyle: bool = false) -> void:
	var inset := minf(_style.dp(22), minf(size.x, size.y) * 0.05)
	var panel_size := _panel.size * _panel.scale
	_panel.position = _panel_position(inset, panel_size)
	var fade := not _hotspots.is_empty() and (not _show_hints or _overlap(Rect2(_panel.position, panel_size)) > 0.0)
	if restyle or fade != _fade_panel:
		_fade_panel = fade
		var fill := Color(StageStyle.CHROME, 0.64) if _fade_panel else StageStyle.CHROME
		_panel.add_theme_stylebox_override("panel", _style.surface(fill, Color(1, 1, 1, 0.15)))
	var had_cancel := _cancel_area.has_area()
	_cancel_area = Rect2(_panel.position + _cancel.position * _panel.scale, _cancel.size * _panel.scale)
	if _overlap(_cancel_area) > 0.0:
		_cancel_area = Rect2()
	if not restyle and had_cancel == _cancel_area.has_area():
		return
	if (_show_hints or _hotspots.is_empty()) and _cancel_area.has_area():
		_cancel.text = "取消   Esc"
		_cancel.add_theme_stylebox_override("normal", _style.box(Color(1, 1, 1, 0.1), 8, Color(1, 1, 1, 0.18)))
	else:
		_cancel.text = "Esc 取消"
		_cancel.add_theme_stylebox_override("normal", StyleBoxEmpty.new())


func _panel_position(inset: float, panel_size: Vector2) -> Vector2:
	var bottom := size.y - inset - panel_size.y
	var center := (size.x - panel_size.x) * 0.5
	if not _show_hints:
		return Vector2(center, bottom).round()
	var rows: Array[float] = [bottom]
	for area in _areas:
		var above := area.position.y - panel_size.y - _style.dp(8)
		if above >= _style.dp(150) and above < bottom:
			rows.append(above)
	rows.sort()
	rows.reverse()
	var best := Vector2(center, bottom)
	var least := INF
	for top in rows:
		for left: float in [center, inset, size.x - inset - panel_size.x]:
			var candidate := Rect2(Vector2(left, top).round(), panel_size)
			var overlap := _overlap(candidate)
			if overlap == 0.0:
				return candidate.position
			if overlap < least:
				least = overlap
				best = candidate.position
	return best


func _overlap(rect: Rect2) -> float:
	var total := 0.0
	for area in _areas:
		total += rect.intersection(area).get_area()
	return total


func _draw() -> void:
	if not _show_hints or _areas.is_empty():
		return
	var normal := _style.box(Color(1, 1, 1, 0.08), 9, Color(StageStyle.BRIGHT, 0.72))
	var active := _style.box(Color(_style.accent, 0.24), 9, _style.accent)
	active.set_border_width_all(maxi(2, _style.dp(2)))
	var badge := _style.box(StageStyle.CHROME, 7)
	var focused := _hover if _hover >= 0 else _selected
	var font_size := maxi(16, _style.dp(16))
	var padding := _style.dp(9)
	var height := ceilf(_style.system.get_height(font_size)) + _style.dp(8)
	for index in _areas.size():
		var area := _areas[index]
		var highlighted := not _paused and not _submitted and index == focused
		draw_style_box(active if highlighted else normal, area)
		if area.size.y < height + _style.dp(4) or area.size.x < _style.dp(48):
			continue
		var caption := "%02d  %s" % [index + 1, str(_hotspots[index].name).replace("\n", " ")]
		var natural := _style.system.get_string_size(caption, HORIZONTAL_ALIGNMENT_LEFT, -1, font_size).x
		var width := minf(area.size.x - _style.dp(6), ceilf(natural) + padding * 2)
		var bounds := Rect2((area.get_center() - Vector2(width, height) * 0.5).round(), Vector2(width, height))
		if _hotspots[index].has("objectTarget"):
			var gap := _style.dp(5)
			var above := area.position.y - height - gap
			var below := area.end.y + gap
			if above >= _style.dp(70):
				bounds.position.y = above
			elif below + height <= size.y and not _panel.get_rect().intersects(Rect2(Vector2(bounds.position.x, below), bounds.size)):
				bounds.position.y = below
			else:
				bounds.position.y = area.end.y - height - gap
		draw_style_box(badge, bounds)
		var baseline := bounds.position + Vector2(padding, _style.dp(4) + _style.system.get_ascent(font_size))
		var tint := StageStyle.BRIGHT.lerp(_style.accent, 0.45) if highlighted else StageStyle.BRIGHT
		draw_string(_style.system, baseline, caption, HORIZONTAL_ALIGNMENT_CENTER, width - padding * 2, font_size, tint)
