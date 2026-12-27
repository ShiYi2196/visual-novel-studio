extends Control

signal closed

const StageStyle = preload("stage_style.gd")
const StoryState = preload("story_state.gd")
const CANVAS := Vector2(1000, 612)
const COLUMN := 472
const ROW := 64
const WIDTH := 434

var paused := false:
	set(value):
		paused = value
		_refresh()

var _style: StageStyle
var _state: StoryState
var _card := Panel.new()
var _back := Button.new()
var _scroll := ScrollContainer.new()
var _body := Control.new()
var _hint: Label
var _rows := {}
var _controls := {}
var _readouts := {}
var _switches := {}


func _init(style: StageStyle, state: StoryState, book: Dictionary, voices_only := false) -> void:
	_style = style
	_state = state
	process_mode = PROCESS_MODE_ALWAYS
	mouse_filter = MOUSE_FILTER_STOP
	mouse_force_pass_scroll_events = false
	_card.size = CANVAS
	_card.add_theme_stylebox_override("panel", style.surface(Color("131d30"), Color("435069")))
	add_child(_card)
	_label(_card, "角色音量" if voices_only else "玩家设置", Rect2(36, 18, 360, 48), 27, StageStyle.BRIGHT)
	_back.set_meta("action", "closePreferences")
	_back.text = "返回  Esc"
	_button(_card, _back, Rect2(844, 22, 120, 42))
	_back.pressed.connect(_close)
	_scroll.position = Vector2(36, 82)
	_scroll.size = Vector2(934, 464)
	_scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	_scroll.follow_focus = true
	_scroll.mouse_force_pass_scroll_events = false
	_card.add_child(_scroll)
	_scroll.add_child(_body)
	_hint = _label(_card, "", Rect2(36, 558, 924, 34), 16, StageStyle.MUTED)
	var groups := {"reading": [], "audio": [], "characters": []}
	for slot: Dictionary in book.get("menuPreferences", []):
		if voices_only and slot.group != "characters":
			continue
		groups[slot.group].append(slot)
		if slot.has("activeId"):
			_switches[slot.activeId] = true
	var reading := _section("阅读与显示", groups.reading, 0, 0, 1)
	var audio := _section("声音", groups.audio, 0 if reading == 0 else COLUMN, 0, 1)
	var bottom := maxi(reading, audio)
	bottom = _section("角色音量", groups.characters, 0, bottom + (14 if bottom > 0 else 0), 2)
	_body.custom_minimum_size = Vector2(COLUMN + WIDTH, bottom)
	if _rows.is_empty():
		_label(_body, "作品未开放玩家设置。", Rect2(0, 0, WIDTH, 52), 18, StageStyle.MUTED)
	_state.preferences_changed.connect(_refresh.unbind(3))
	_state.variable_changed.connect(_variable_changed)
	visibility_changed.connect(_on_visibility_changed)
	_refresh()
	_message(state.player_notice)


func layout(area: Vector2) -> void:
	size = area
	_card.scale = Vector2.ONE * minf(area.x / (CANVAS.x + 64.0), area.y / (CANVAS.y + 56.0))
	_card.position = ((area - CANVAS * _card.scale) * 0.5).round()


func control_for(identity: String) -> Control:
	return _controls.get(identity)


func _ready() -> void:
	_on_visibility_changed()


func _draw() -> void:
	draw_rect(Rect2(Vector2.ZERO, size), Color("090f1ebd"))


func _on_visibility_changed() -> void:
	if is_visible_in_tree() and _back.is_inside_tree():
		_refresh()
		if not paused:
			_back.grab_focus()


func _label(parent: Control, caption: String, area: Rect2, points: int, color: Color) -> Label:
	var label := Label.new()
	label.text = caption
	label.clip_text = true
	label.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	label.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	label.add_theme_font_override("font", _style.system)
	label.add_theme_font_size_override("font_size", points)
	label.add_theme_color_override("font_color", color)
	label.mouse_filter = MOUSE_FILTER_IGNORE
	label.position = area.position
	label.size = area.size
	parent.add_child(label)
	return label


func _button(parent: Control, button: Button, area: Rect2) -> void:
	button.position = area.position
	button.size = area.size
	button.mouse_default_cursor_shape = CURSOR_POINTING_HAND
	button.add_theme_font_override("font", _style.system)
	button.add_theme_font_size_override("font_size", 17)
	button.add_theme_color_override("font_color", StageStyle.BRIGHT)
	button.add_theme_color_override("font_disabled_color", StageStyle.MUTED)
	button.add_theme_stylebox_override("normal", _style.box(Color("293750"), 8))
	button.add_theme_stylebox_override("disabled", _style.box(Color("202c40"), 8))
	button.add_theme_stylebox_override("hover", _style.box(Color("374b69"), 8))
	button.add_theme_stylebox_override("pressed", _style.box(Color("293750").lerp(_style.accent, 0.45), 8))
	button.add_theme_stylebox_override("focus", _style.box(Color.TRANSPARENT, 8, StageStyle.BRIGHT))
	parent.add_child(button)


func _section(caption: String, slots: Array, left: int, top: int, columns: int) -> int:
	if slots.is_empty():
		return top
	_label(_body, caption, Rect2(left, top, WIDTH, 32), 20, _style.accent.lerp(StageStyle.BRIGHT, 0.57))
	top += 42
	for index in slots.size():
		var offset := Vector2(left + (index % columns) * COLUMN, top + floori(float(index) / columns) * ROW)
		_row(slots[index], offset)
	return top + ceili(float(slots.size()) / columns) * ROW


func _row(slot: Dictionary, offset: Vector2) -> void:
	var identity: String = slot.identity
	var row := Control.new()
	row.position = offset
	row.size = Vector2(WIDTH, ROW)
	row.mouse_filter = MOUSE_FILTER_PASS
	_body.add_child(row)
	var numeric: bool = slot.type == "number"
	var caption := _label(row, slot.name, Rect2(0, 0, 282, 26 if numeric else 50), 18, StageStyle.BRIGHT)
	caption.tooltip_text = slot.name
	caption.mouse_filter = MOUSE_FILTER_PASS
	var control: Control
	if numeric:
		var readout := _label(row, "", Rect2(282, 0, WIDTH - 282, 26), 17, StageStyle.MUTED)
		readout.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
		_readouts[identity] = readout
		var slider := HSlider.new()
		slider.position = Vector2(0, 26)
		slider.size = Vector2(WIDTH, 30)
		slider.scrollable = false
		slider.step = 0.0
		slider.max_value = slot.max + (minf(slot.step, slot.max) if _instant(slot) else 0.0)
		slider.min_value = minf(1.0, slot.max) if _instant(slot) else slot.min
		slider.add_theme_stylebox_override("slider", _style.box(Color("374660"), 4, Color.TRANSPARENT, 0, 3))
		slider.add_theme_stylebox_override("grabber_area", _style.box(_style.accent, 4, Color.TRANSPARENT, 0, 3))
		slider.add_theme_stylebox_override("grabber_area_highlight", _style.box(_style.accent.lerp(StageStyle.BRIGHT, 0.35), 4, Color.TRANSPARENT, 0, 3))
		slider.value_changed.connect(_slide.bind(identity))
		row.add_child(slider)
		control = slider
	else:
		var toggle := Button.new()
		toggle.toggle_mode = true
		toggle.toggled.connect(_write.bind(identity))
		_button(row, toggle, Rect2(WIDTH - 136, 4, 136, 42))
		control = toggle
	control.accessibility_name = slot.name
	control.set_meta("preference", identity)
	_rows[identity] = slot
	_controls[identity] = control


func _instant(slot: Dictionary) -> bool:
	return slot.key == "textSpeed" and slot.min == 0.0


func _format(slot: Dictionary, value: float) -> String:
	if slot.key == "textSpeed" and value == 0.0:
		return "立即显示"
	if slot.get("display") == "percent":
		return String.num(value * 100.0, 4) + "%"
	return (String.num(value, 6) + " " + slot.get("unit", "")).strip_edges()


func _variable_changed(identity: String) -> void:
	if identity.is_empty() or _switches.has(identity):
		_refresh()


func _refresh() -> void:
	_back.disabled = paused
	for identity in _controls:
		var slot: Dictionary = _rows[identity]
		var control: Control = _controls[identity]
		var value: Variant = _state.read_menu_preference(identity)
		var fixed := not _state.menu_preference_writable(identity)
		var enabled := not paused and not fixed
		var suffix := " · 固定" if fixed else ""
		control.focus_mode = FOCUS_ALL if enabled else FOCUS_NONE
		control.mouse_default_cursor_shape = CURSOR_POINTING_HAND if enabled else CURSOR_ARROW
		control.tooltip_text = slot.name + ("由作品固定" if fixed else "")
		if control is HSlider:
			control.editable = enabled
			control.modulate.a = 1.0 if enabled else 0.48
			control.set_value_no_signal(control.max_value if _instant(slot) and value == 0.0 else value)
			_readouts[identity].text = _format(slot, value) + suffix
		elif control is Button:
			control.disabled = not enabled
			control.set_pressed_no_signal(value)
			control.text = ("开启" if value else "关闭") + suffix


func _message(problem: String) -> void:
	_hint.text = problem if not problem.is_empty() else "↑ ↓ 选择    ← → 调整    ·    文字速度从下一句开始生效"
	_hint.add_theme_color_override("font_color", StageStyle.WARNING if not problem.is_empty() else StageStyle.MUTED)


func _slide(value: float, identity: String) -> void:
	var slider: HSlider = _controls[identity]
	var slot: Dictionary = _rows[identity]
	if value >= slider.max_value:
		value = 0.0 if _instant(slot) else slot.max
	else:
		value = clampf(slider.min_value + snappedf(value - slider.min_value, slot.step), slider.min_value, slot.max)
	_write(value, identity)


func _write(value: Variant, identity: String) -> void:
	if not paused and is_visible_in_tree():
		var problem := _state.write_menu_preference(identity, value)
		_message(problem if not problem.is_empty() else _state.player_notice)
	_refresh()


func _close() -> void:
	if paused or not is_visible_in_tree():
		return
	_state.flush_player()
	hide()
	closed.emit()


func _move_focus(current: Control, step: int) -> void:
	var order: Array[Control] = [_back]
	for control: Control in _controls.values():
		if control.focus_mode != FOCUS_NONE:
			order.append(control)
	var target := order[posmod(maxi(0, order.find(current)) + step, order.size())]
	target.grab_focus()
	if target != _back:
		_scroll.ensure_control_visible(target.get_parent_control())


func key_pressed(key: Key, _page_key := Callable()) -> bool:
	if not is_visible_in_tree():
		return false
	if paused:
		return true
	var current := get_viewport().gui_get_focus_owner()
	match key:
		KEY_ESCAPE: _close()
		KEY_TAB, KEY_UP, KEY_DOWN: _move_focus(current, -1 if key == KEY_UP else 1)
		KEY_PAGEUP, KEY_PAGEDOWN: _scroll.scroll_vertical += (-1 if key == KEY_PAGEUP else 1) * ROW * 5
		KEY_ENTER, KEY_KP_ENTER, KEY_SPACE:
			if current == _back:
				_close()
			elif current is Button and current in _controls.values():
				current.button_pressed = not current.button_pressed
		KEY_LEFT, KEY_RIGHT, KEY_HOME, KEY_END:
			if current is HSlider and current in _controls.values():
				var slot: Dictionary = _rows[current.get_meta("preference")]
				if key == KEY_HOME or key == KEY_END:
					current.value = current.min_value if key == KEY_HOME else current.max_value
				else:
					current.value += slot.step * (-1 if key == KEY_LEFT else 1)
			elif current is Button and current in _controls.values():
				current.button_pressed = key == KEY_RIGHT or key == KEY_END
		_: return false
	return true
