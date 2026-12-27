extends Control

signal picked(index: int)
signal requested(action: String)
signal feedback(message: String)

const StageStyle = preload("stage_style.gd")
const Assets = preload("stage_assets.gd")
const Choice = preload("stage_choice.gd")
const UiFrame = preload("stage_ui_frame.gd")

var _style: StageStyle
var _assets: Assets
var _choice_data: Dictionary
var _choice: Choice
var _shade := ColorRect.new()
var _card := Panel.new()
var _scroll := ScrollContainer.new()
var _rows := VBoxContainer.new()
var _heading := Label.new()
var _message := Label.new()
var _actions := HBoxContainer.new()
var _options: Array[Button] = []
var _paused := false
var _failed := false


func _init(style: StageStyle, assets: Assets = null, choice: Dictionary = {}, release: bool = false) -> void:
	_style = style
	_assets = assets
	_choice_data = choice
	mouse_filter = MOUSE_FILTER_STOP
	_shade.color = Color(0.02, 0.04, 0.09, 0.32)
	_shade.mouse_filter = MOUSE_FILTER_IGNORE
	add_child(_shade)
	add_child(_card)
	_card.add_child(_scroll)
	_scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	_scroll.follow_focus = true
	_scroll.add_child(_rows)
	_rows.size_flags_horizontal = SIZE_EXPAND_FILL
	_rows.minimum_size_changed.connect(_place)
	for label: Label in [_heading, _message]:
		label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
		label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
		label.mouse_filter = MOUSE_FILTER_IGNORE
		_rows.add_child(label)
	_rows.add_child(_actions)
	_actions.alignment = BoxContainer.ALIGNMENT_CENTER
	for action in ["restart", "stop" if release else "edit"]:
		var button := _button("回到起点" if action == "restart" else ("退出游戏" if release else "返回编辑"))
		button.pressed.connect(requested.emit.bind(action))
		_actions.add_child(button)
	hide()


func _button(caption: String) -> Button:
	var button := UiFrame.FrameButton.new()
	button.text = caption
	button.mouse_default_cursor_shape = CURSOR_POINTING_HAND
	button.focus_mode = FOCUS_ALL
	button.mouse_force_pass_scroll_events = true
	return button


func offer(prompt: String, labels: Array) -> void:
	if _choice != null or not _options.is_empty():
		clear()
	_failed = false
	var authored := _assets != null and _choice_data.has("list")
	mouse_filter = MOUSE_FILTER_IGNORE if authored else MOUSE_FILTER_STOP
	_shade.visible = not authored
	_card.visible = not authored
	_heading.text = prompt if not prompt.is_empty() else "请选择"
	_message.hide()
	_actions.hide()
	if authored and _choice_data.list.has("repeat"):
		_choice = Choice.new(_style, _assets, _choice_data, prompt, _options)
		_choice.picked.connect(_pick)
		_choice.set_rows(labels, _options)
	else:
		_add_options(labels, authored)
		if authored:
			_choice = Choice.new(_style, _assets, _choice_data, prompt, _options)
	_open()


func replace_options(labels: Array) -> void:
	_choice.clear_options()
	_options.clear()
	if _choice_data.list.has("repeat"):
		_choice.set_rows(labels, _options)
	else:
		_add_options(labels, true)
		_choice.set_options(_options)


func _add_options(labels: Array, authored: bool) -> void:
	for index in labels.size():
		var caption := str(labels[index])
		var option := _button(caption if authored else "%02d     %s" % [index + 1, caption])
		option.disabled = _paused
		option.pressed.connect(_pick.bind(index))
		if authored:
			option.mouse_entered.connect(_hover.bind(option, false))
			option.focus_entered.connect(_hover.bind(option, true))
		else:
			option.alignment = HORIZONTAL_ALIGNMENT_LEFT
			option.clip_text = true
			option.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
			_rows.add_child(option)
		_options.append(option)


func ended(message: String, failed: bool) -> void:
	if _choice != null or not _options.is_empty():
		clear()
	_failed = failed
	_heading.text = "运行出错" if failed else "剧情已结束"
	_message.text = message
	_message.visible = not message.is_empty() and message != _heading.text
	_actions.show()
	_open()


func _open() -> void:
	if _choice != null:
		_choice.set_inputs(_choice_data.get("pageId", ""), {})
		_choice.requested.connect(requested.emit)
		_choice.feedback.connect(feedback.emit)
		add_child(_choice)
		set_paused(_paused)
	show()
	layout()
	_scroll.scroll_vertical = 0


func clear() -> void:
	hide()
	mouse_filter = MOUSE_FILTER_STOP
	if _choice != null:
		remove_child(_choice)
		_choice.queue_free()
		_choice = null
		_shade.show()
		_card.show()
	else:
		for option in _options:
			_rows.remove_child(option)
			option.queue_free()
	_options.clear()


func set_paused(paused: bool) -> void:
	_paused = paused
	if _choice != null:
		_choice.set_reading("", paused)
		_choice.pause_media(paused)
		if _choice_data.list.has("repeat"):
			return
	for option in _options:
		option.disabled = paused


func _hover(option: Button, from_focus: bool) -> void:
	if _paused or not option.is_visible_in_tree() or (from_focus and option.is_hovered()):
		return
	if _choice_data.has("hoverSoundId"):
		requested.emit("sound:" + _choice_data.hoverSoundId)


func _available(index: int) -> bool:
	return not _paused and index >= 0 and index < _options.size() and not _options[index].disabled and _options[index].is_visible_in_tree()


func _pick(index: int) -> void:
	if _available(index):
		if _choice != null and not _choice_data.list.has("repeat") and _choice_data.has("clickSoundId"):
			requested.emit("sound:" + _choice_data.clickSoundId)
		picked.emit(index)


func _activate(index: int) -> void:
	if _available(index):
		_options[index].pressed.emit()


func _move_focus(index: int, step: int) -> void:
	if index == -1 and step < 0:
		index = _options.size()
	index += step
	while index >= 0 and index < _options.size():
		if _available(index):
			_options[index].grab_focus()
			return
		index += step


func key_pressed(key: Key, page_key := Callable()) -> bool:
	if _paused or (_choice != null and not _choice.scroll.is_visible_in_tree()):
		return false
	if _choice != null and _choice.shortcut(key):
		return true
	if page_key.is_valid() and page_key.call(key):
		return true
	if key == KEY_PAGEUP or key == KEY_PAGEDOWN:
		var bar := (_choice.scroll if _choice != null else _scroll).get_v_scroll_bar()
		bar.value += bar.page * (-0.85 if key == KEY_PAGEUP else 0.85)
		return true
	if _options.is_empty():
		return false
	if key >= KEY_1 and key <= KEY_9:
		_activate(key - KEY_1)
		return true
	var index := _options.find(get_viewport().gui_get_focus_owner() as Button)
	match key:
		KEY_UP, KEY_DOWN:
			_move_focus(index, 1 if key == KEY_DOWN else -1)
		KEY_ENTER, KEY_KP_ENTER, KEY_SPACE:
			if index >= 0:
				_activate(index)
			else:
				_move_focus(-1, 1)
		_:
			return false
	return true


func _place() -> void:
	if not visible or size.x <= 0.0 or _choice != null:
		return
	var edge := _style.dp(26)
	var width := roundf(size.x * (0.58 if _actions.visible else 0.62))
	var height := minf(_rows.get_combined_minimum_size().y, roundf(size.y * 0.64))
	_scroll.position = Vector2(edge, edge)
	_scroll.size = Vector2(width, height)
	_card.size = _scroll.size + Vector2.ONE * edge * 2
	_card.position = ((size - _card.size) * 0.5).round()


func layout() -> void:
	size = _style.view
	if _choice != null:
		StageStyle.place_page(_choice, size)
		return
	_shade.size = size
	_card.add_theme_stylebox_override("panel", _style.surface(Color(_style.paper, 0.94), Color(_style.ink, 0.18)))
	_rows.add_theme_constant_override("separation", _style.dp(12))
	_actions.add_theme_constant_override("separation", _style.dp(16))
	_heading.add_theme_font_size_override("font_size", _style.dp(27))
	_heading.add_theme_color_override("font_color", StageStyle.WARNING if _failed else _style.ink)
	_message.add_theme_font_size_override("font_size", _style.dp(20))
	_message.add_theme_color_override("font_color", _style.ink)
	var normal := _style.box(Color(_style.ink, 0.075), 9, Color(_style.ink, 0.16), 22, 11)
	var hover := _style.box(Color(_style.accent, 0.27), 9, _style.accent, 22, 11)
	var pressed := _style.box(Color(_style.accent, 0.42), 9, _style.accent, 22, 11)
	var focus := _style.box(Color.TRANSPARENT, 9, _style.accent, 22, 11)
	focus.set_border_width_all(_style.dp(2))
	var font_size := clampi(_style.reading_size(_style.font_size), _style.dp(18), _style.dp(24))
	var buttons: Array = _actions.get_children() if _actions.visible else _options
	for button: Button in buttons:
		button.custom_minimum_size.y = _style.dp(54)
		button.add_theme_font_size_override("font_size", font_size)
		for color in ["font_color", "font_hover_color", "font_pressed_color", "font_focus_color"]:
			button.add_theme_color_override(color, _style.ink)
		button.add_theme_color_override("font_disabled_color", Color(_style.ink, 0.55))
		button.add_theme_stylebox_override("normal", normal)
		button.add_theme_stylebox_override("disabled", normal)
		button.add_theme_stylebox_override("focus", focus)
		button.add_theme_stylebox_override("hover", hover)
		button.add_theme_stylebox_override("pressed", pressed)
	_place()
