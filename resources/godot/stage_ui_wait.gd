extends Control

signal requested(action: String)

const StageStyle = preload("stage_style.gd")

var _style: StageStyle
var _panel := PanelContainer.new()
var _row := HBoxContainer.new()
var _label := Label.new()
var _pause: Button
var _fade: Tween


func _init(style: StageStyle, standalone: bool) -> void:
	_style = style
	mouse_filter = MOUSE_FILTER_STOP
	add_child(_panel)
	_panel.add_child(_row)
	_label.text = "等待中…"
	_label.add_theme_color_override("font_color", StageStyle.BRIGHT)
	_row.add_child(_label)
	if standalone:
		_pause = _button("暂停", "pause")
	_button("取消  Esc", "cancelUi")
	hide()


func _button(caption: String, action: String) -> Button:
	var button := Button.new()
	button.text = caption
	button.focus_mode = FOCUS_NONE
	button.mouse_default_cursor_shape = CURSOR_POINTING_HAND
	button.pressed.connect(requested.emit.bind(action))
	_row.add_child(button)
	return button


func layout() -> void:
	size = _style.view
	_panel.add_theme_stylebox_override("panel", _style.box(StageStyle.CHROME, 12, Color(1, 1, 1, 0.2), 10, 6))
	_row.add_theme_constant_override("separation", _style.dp(10))
	for item: Control in _row.get_children():
		item.add_theme_font_override("font", _style.system)
		item.add_theme_font_size_override("font_size", _style.dp(16))
		if item is Button:
			item.add_theme_stylebox_override("normal", _style.box(Color(1, 1, 1, 0.11), 7, Color.TRANSPARENT, 12, 6))
			item.add_theme_stylebox_override("hover", _style.box(Color(1, 1, 1, 0.21), 7, Color.TRANSPARENT, 12, 6))
			item.add_theme_stylebox_override("pressed", _style.box(Color(1, 1, 1, 0.28), 7, Color.TRANSPARENT, 12, 6))
	_panel.set_anchors_and_offsets_preset(PRESET_CENTER_TOP, PRESET_MODE_MINSIZE, _style.dp(18))
	_panel.grow_horizontal = GROW_DIRECTION_BOTH


func set_waiting(active: bool) -> void:
	if _fade != null:
		_fade.kill()
	visible = active
	if active:
		_panel.hide()
		_panel.modulate.a = 0.0
		_fade = create_tween()
		_fade.tween_callback(_panel.show).set_delay(0.18)
		_fade.tween_property(_panel, "modulate:a", 1.0, 0.1)


func set_paused(paused: bool) -> void:
	_label.text = "已暂停" if paused else "等待中…"
	if _pause != null:
		_pause.text = "继续" if paused else "暂停"
