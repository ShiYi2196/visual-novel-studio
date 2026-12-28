extends Control

const StageStyle = preload("stage_style.gd")

var label := Label.new()
var _style: StageStyle
var _timer := Timer.new()
var _waiting := ""


func _init(style: StageStyle) -> void:
	_style = style
	mouse_filter = MOUSE_FILTER_IGNORE
	label.mouse_filter = MOUSE_FILTER_IGNORE
	label.add_theme_font_override("font", style.system)
	label.add_theme_color_override("font_color", StageStyle.WARNING)
	label.clip_text = true
	label.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	label.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	label.hide()
	add_child(label)
	_timer.one_shot = true
	_timer.timeout.connect(clear)
	add_child(_timer)


func set_waiting(waiting: String) -> void:
	if waiting != _waiting:
		_waiting = waiting
		clear()


func present(message: String) -> void:
	label.text = message.replace("\n", " ")
	label.visible = not message.is_empty()
	layout()
	_timer.start(2.0)


func clear() -> void:
	_timer.stop()
	label.hide()


func layout() -> void:
	size = _style.view
	if not label.visible:
		return
	var inset := _style.dp(20)
	var font_size := _style.dp(15)
	var width := ceilf(_style.system.get_string_size(label.text, HORIZONTAL_ALIGNMENT_LEFT, -1, font_size).x)
	label.add_theme_stylebox_override("normal", _style.box(StageStyle.CHROME, 8, Color.TRANSPARENT, 12, 5))
	label.add_theme_font_size_override("font_size", font_size)
	label.position = Vector2.ONE * inset
	label.size = Vector2(minf(size.x - inset * 2, width + _style.dp(27)), _style.dp(34))
