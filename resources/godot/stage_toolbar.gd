extends Control

signal requested(action: String)

const StageStyle = preload("stage_style.gd")
const TOOLS := [
	["back", "回退", "退格"],
	["history", "回顾", "L"],
	["auto", "自动", "A"],
	["skip", "快进", "S"],
	["save", "快存", "F2"],
	["load", "读快存", "F3"],
	["slots", "存读档", "F4"],
	["pause", "暂停", "F6"],
	["restart", "回到起点", "F5"],
	["clean", "纯净模式", "F8"],
	["edit", "返回编辑", "Esc"],
	["stop", "退出", "Shift+F5"]
]

var _style: StageStyle
var _name: String
var _badge := Panel.new()
var _dot := Panel.new()
var _title := Label.new()
var _strip := Panel.new()
var _notice := Label.new()
var _buttons: Dictionary[String, Button] = {}
var _paused := false
var _detail := ""
var _warning := ""
var _feedback := ""
var _notice_timer := Timer.new()
var _mode := ""
var _waiting := ""
var _embedded := false
var _menu_shortcut := false
var _menu := false
var _pinned := false
var _hovered := false
var _full_game := false
var _reveal := Timer.new()


func _init(style: StageStyle, book_name: String, embedded: bool = false, full_game: bool = false, menu_shortcut := false) -> void:
	_style = style
	_menu_shortcut = menu_shortcut
	_embedded = embedded
	_full_game = full_game
	_name = book_name.replace("\n", " ")
	_badge.hide()
	_strip.hide()
	mouse_filter = MOUSE_FILTER_IGNORE
	add_child(_badge)
	_badge.add_child(_dot)
	_badge.add_child(_title)
	add_child(_strip)
	add_child(_notice)
	add_child(_notice_timer)
	_notice_timer.one_shot = true
	_notice_timer.timeout.connect(clear_notice)
	add_child(_reveal)
	_reveal.one_shot = true
	_reveal.timeout.connect(_show_hovered)
	_dot.mouse_filter = MOUSE_FILTER_IGNORE
	for label: Label in [_title, _notice]:
		label.mouse_filter = MOUSE_FILTER_IGNORE if label == _notice else MOUSE_FILTER_STOP
		label.add_theme_font_override("font", style.system)
		label.clip_text = true
		label.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
		label.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	for tool in TOOLS:
		var button := Button.new()
		button.visible = tool[0] != "slots" or full_game
		button.text = tool[1]
		button.tooltip_text = "%s（%s）" % [tool[1], tool[2]]
		button.focus_mode = FOCUS_NONE
		button.mouse_default_cursor_shape = CURSOR_POINTING_HAND
		button.alignment = HORIZONTAL_ALIGNMENT_LEFT
		button.add_theme_font_override("font", style.system)
		button.add_theme_color_override("font_color", StageStyle.BRIGHT)
		button.add_theme_color_override("font_hover_color", Color.WHITE)
		button.add_theme_color_override("font_pressed_color", Color.WHITE)
		button.add_theme_color_override("font_disabled_color", Color(StageStyle.MUTED, 0.5))
		button.pressed.connect(requested.emit.bind(tool[0]))
		_strip.add_child(button)
		_buttons[tool[0]] = button
		var hint := Label.new()
		hint.mouse_filter = MOUSE_FILTER_IGNORE
		hint.text = tool[2]
		hint.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
		hint.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
		hint.add_theme_font_override("font", style.system)
		button.add_child(hint)


func _ready() -> void:
	if not _embedded:
		get_window().mouse_exited.connect(leave_edge)
		visibility_changed.connect(leave_edge)


func _sync_visibility() -> void:
	_strip.visible = not _embedded and not _menu and (_paused or _hovered or _pinned)
	_badge.visible = _strip.visible
	_layout_notice()


func _show_hovered() -> void:
	if _menu or not is_visible_in_tree():
		return
	_hovered = true
	_sync_visibility()


func leave_edge() -> void:
	_reveal.stop()
	if _hovered:
		_hovered = false
		_sync_visibility()


func track_pointer(position_in_view: Vector2) -> void:
	if _embedded or _menu or not is_visible_in_tree() or _pinned:
		return
	var point := get_global_transform_with_canvas().affine_inverse() * position_in_view
	if point.x < 0.0 or point.x > size.x or point.y < 0.0:
		leave_edge()
	elif _strip.visible and point.y <= maxf(_badge.position.y + _badge.size.y, _strip.position.y + _strip.size.y * _strip.scale.y) + _style.dp(8):
		_hovered = true
	elif point.y <= _style.dp(9):
		if _reveal.is_stopped():
			_reveal.start(0.22)
	else:
		leave_edge()


func toggle_pin() -> void:
	if _menu or _embedded or not is_visible_in_tree():
		return
	_pinned = not _pinned
	leave_edge()
	_sync_visibility()


func show_menu(open: bool) -> void:
	_menu = open
	leave_edge()
	_sync_visibility()


func set_status(paused: bool, can_back: bool, detail: String) -> void:
	var notice := detail if paused else ""
	if _paused == paused and _buttons.back.disabled == (not can_back) and _detail == notice:
		return
	_buttons.back.disabled = not can_back
	_buttons.history.disabled = paused
	_buttons.pause.text = "继续" if paused else "暂停"
	_buttons.pause.tooltip_text = _buttons.pause.text + "（F6）"
	_paused = paused
	_detail = notice
	_sync_visibility()
	layout()


func warn(message: String) -> void:
	if message != _warning:
		_warning = message
		_layout_notice()


func set_reading(mode: String, waiting: String, can_skip: bool, can_load: bool) -> void:
	if waiting != _waiting and not _feedback.is_empty():
		clear_notice()
	if _mode == mode and _waiting == waiting and _buttons.skip.disabled == (waiting != "line" or not can_skip) and _buttons.load.disabled == (not can_load):
		return
	_mode = mode
	_waiting = waiting
	_buttons.auto.disabled = waiting != "line"
	_buttons.skip.disabled = waiting != "line" or not can_skip
	_buttons.save.disabled = waiting not in ["line", "choice", "interaction", "gamePage", "exploration"]
	_buttons.slots.visible = _full_game or waiting in ["gamePage", "exploration"]
	_buttons.slots.disabled = _buttons.save.disabled
	_buttons.load.disabled = not can_load
	_buttons.auto.tooltip_text = "等待文字和语音结束后自动翻页（A）"
	_buttons.skip.tooltip_text = "快进（S）" if can_skip else "只能快进已读台词（S）"
	_buttons.save.tooltip_text = "用当前进度覆盖快存（F2）" if can_load else "保存当前进度到本机（F2）"
	_buttons.load.tooltip_text = "读取快存，替换当前进度（F3）" if can_load else "此起点没有可读取的快存（F3）"
	_buttons.edit.tooltip_text = "返回编辑（" + _edit_key() + "）"
	layout()


func _edit_key() -> String:
	return "Shift+Esc" if _waiting in ["interaction", "gamePage", "exploration"] or (_menu_shortcut and _waiting in ["line", "choice"]) else "Esc"


func notice(message: String) -> void:
	_feedback = message
	_layout_notice()
	_notice_timer.start(2.0)


func clear_notice() -> void:
	_notice_timer.stop()
	_feedback = ""
	_layout_notice()


func _layout_notice() -> void:
	var message := _warning if _detail.is_empty() else _detail
	if message.is_empty():
		message = _feedback
	_notice.visible = not message.is_empty()
	if not _notice.visible:
		return
	_notice.text = message.replace("\n", " ")
	_notice.tooltip_text = message
	_notice.add_theme_stylebox_override("normal", _style.box(StageStyle.CHROME, 8, Color.TRANSPARENT, 12, 5))
	_notice.add_theme_font_size_override("font_size", _style.dp(15))
	_notice.add_theme_color_override("font_color", StageStyle.WARNING)
	_notice.position = _badge.position + Vector2(0, _badge.size.y + _style.dp(6)) if _badge.visible else Vector2.ONE * _style.dp(20)
	_notice.size = Vector2(minf(size.x - _badge.position.x * 2, _width(_notice.text, 15) + _style.dp(27)), _style.dp(34))


func _width(caption: String, points: int) -> float:
	return ceilf(_style.system.get_string_size(caption, HORIZONTAL_ALIGNMENT_LEFT, -1, _style.dp(points)).x)


func layout() -> void:
	size = _style.view
	var inset := _style.dp(20)
	var margin := _style.dp(5)
	var height := _style.dp(34)
	var padding := _style.dp(11)
	var frame := _style.box(StageStyle.CHROME, 12, Color(1, 1, 1, 0.13))
	_strip.add_theme_stylebox_override("panel", frame)
	_badge.add_theme_stylebox_override("panel", frame)
	var idle := _style.box(Color.TRANSPARENT, 8, Color.TRANSPARENT, 11)
	var hover := _style.box(Color(1, 1, 1, 0.13), 8, Color.TRANSPARENT, 11)
	var pressed := _style.box(Color(_style.accent, 0.43), 8, Color.TRANSPARENT, 11)
	var cursor := margin
	for action in _buttons:
		var button: Button = _buttons[action]
		if not button.visible:
			continue
		var hint: Label = button.get_child(0)
		if action == "edit":
			hint.text = _edit_key()
		hint.visible = action in ["pause", "edit"] or (size.x >= _style.dp(1210) and action in ["slots", "save", "load", "clean"])
		if action in ["save", "pause", "edit"]:
			cursor += _style.dp(10)
		hint.add_theme_font_size_override("font_size", _style.dp(12))
		hint.add_theme_color_override("font_color", Color(StageStyle.MUTED, 0.5 if button.disabled else 1.0))
		button.add_theme_font_size_override("font_size", _style.dp(15))
		button.add_theme_stylebox_override("normal", pressed if (action == "pause" and _paused) or action == _mode else idle)
		button.add_theme_stylebox_override("disabled", idle)
		button.add_theme_stylebox_override("hover", hover)
		button.add_theme_stylebox_override("pressed", pressed)
		var width := padding * 2 + _width(button.text, 15)
		if hint.visible:
			width += _width(hint.text, 12) + _style.dp(8)
		button.position = Vector2(cursor, margin)
		button.size = Vector2(width, height)
		hint.size = button.size - Vector2(padding, 0)
		cursor += ceili(button.size.x) + _style.dp(2)
	_strip.size = Vector2(cursor + margin - _style.dp(2), height + margin * 2)
	var available := size.x - inset * 2
	var strip_scale := minf(1.0, available / _strip.size.x)
	_strip.scale = Vector2.ONE * strip_scale
	_strip.position = Vector2(size.x - inset - _strip.size.x * strip_scale, inset)
	_title.text = "已暂停  ·  " + _name if _paused else _name
	_title.tooltip_text = _title.text
	_title.add_theme_font_size_override("font_size", _style.dp(16))
	_title.add_theme_color_override("font_color", StageStyle.BRIGHT)
	var limit := _strip.position.x - inset * 2
	var stacked := limit < _style.dp(134)
	_badge.size = Vector2(minf(available if stacked else limit, _width(_title.text, 16) + _style.dp(50)), _strip.size.y)
	_badge.position = Vector2(inset, inset + (_strip.size.y * strip_scale + margin if stacked else 0.0))
	_dot.add_theme_stylebox_override("panel", _style.box(StageStyle.WARNING if _paused else _style.accent, 6))
	_dot.size = Vector2.ONE * _style.dp(9)
	_dot.position = Vector2(_style.dp(15), roundf((_badge.size.y - _dot.size.y) * 0.5))
	_title.position = Vector2(_style.dp(34), 0)
	_title.size = _badge.size - Vector2(_style.dp(48), 0)
	_layout_notice()
