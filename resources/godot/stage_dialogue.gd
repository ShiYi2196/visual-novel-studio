extends Panel

signal advance_requested
signal requested(action: String)
signal feedback(message: String)
signal typing_requested(asset_id: String, gain: float)
signal typing_stopped

const StageStyle = preload("stage_style.gd")
const Assets = preload("stage_assets.gd")
const RichText = preload("dialogue_rich_text.gd")
const DialoguePage = preload("stage_dialogue_page.gd")
const StoryState = preload("story_state.gd")
const NAME_CONTRAST := 6.0

var _style: StageStyle
var _assets: Assets
var _full_game: bool
var _speaker := Label.new()
var _mark := ColorRect.new()
var _hint := Label.new()
var _body := RichTextLabel.new()
var _rich_text: RichText
var _page: DialoguePage
var _empty_panel := StyleBoxEmpty.new()
var _paper: StyleBoxFlat
var _paper_view := Vector2.ZERO
var _state: StoryState
var _mode := ""
var _has_line := false
var _holding := false
var _prompt := false
var _place: Dictionary = {}
var _scroll_progress := 0.0
var _clean := false
var _duration := 0.0
var _elapsed := 0.0
var _times := PackedFloat64Array()
var _shown := 0
var _typing := false
var _paused := false
var _can_advance := false
var _sound: Dictionary = {}
var _sound_index := 0
var _skipping := false


func _init(style: StageStyle, assets: Assets, page: Dictionary = {}, full_game := false) -> void:
	_style = style
	_assets = assets
	_full_game = full_game
	_rich_text = RichText.new(_body, style, assets)
	mouse_filter = MOUSE_FILTER_IGNORE
	for part in [_mark, _speaker, _hint, _body]:
		part.mouse_filter = MOUSE_FILTER_IGNORE
		add_child(part)
	_speaker.clip_text = true
	_speaker.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	_speaker.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	_hint.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
	_hint.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	_hint.add_theme_font_override("font", _style.system)
	_hint.add_theme_color_override("font_color", Color(_style.ink, 0.72))
	_body.mouse_filter = MOUSE_FILTER_STOP
	_body.focus_mode = FOCUS_NONE
	_body.bbcode_enabled = false
	_body.context_menu_enabled = false
	_body.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_body.visible_characters_behavior = TextServer.VC_CHARS_AFTER_SHAPING
	_body.gui_input.connect(_body_input)
	hide()
	set_page(page)


func set_page(page: Dictionary) -> void:
	var refresh := _has_line and _place.is_empty()
	if refresh:
		_remember_scroll()
	if _page != null:
		_page.body_style_changed.disconnect(_rich_text.set_page_style)
		_page.body.resized.disconnect(_resize_page_body)
		_page.requested.disconnect(requested.emit)
		_page.feedback.disconnect(feedback.emit)
		_page.reset_hover()
		if _body.get_parent() == _page.body:
			_body.reparent(self, false)
		remove_child(_page)
		_page.queue_free()
		_page = null
	if not page.is_empty():
		_page = DialoguePage.new(_style, _assets, page, _full_game)
		_page.visible = _place.is_empty()
		add_child(_page)
		_page.set_reading(_mode, _paused)
		_page.body_style_changed.connect(_rich_text.set_page_style)
		_page.body.resized.connect(_resize_page_body)
		_page.requested.connect(requested.emit)
		_page.feedback.connect(feedback.emit)
		if refresh:
			_page.begin_line(_prompt)
		update_page()
	_rich_text.set_page_style(_page.body_style if _page != null else {})
	if not refresh:
		return
	_place_body()
	_rich_text.restyle(_page != null)
	layout()
	_update_hint()
	_restore_scroll()


func bind_state(state: StoryState) -> void:
	_state = state


func update_page() -> void:
	if _page == null or _state == null:
		return
	_page.update_opacity(_state.variables, _state.preferences.get("dialogueOpacity", 1.0))


func offer(prompt: String) -> void:
	if _page != null and not prompt.is_empty():
		_prompt = true
		say({"text": prompt}, true)


func _ready() -> void:
	set_process(false)


func _body_input(event: InputEvent) -> void:
	if event is InputEventMouseButton and event.pressed and event.button_index == MOUSE_BUTTON_LEFT:
		_body.accept_event()
		advance_requested.emit()


func _speaker_color(tint: Color) -> Color:
	var paper := Color(_style.paper, 1.0)
	var background := paper.srgb_to_linear().get_luminance() + 0.05
	var target := Color.WHITE if 1.05 / background >= background / 0.05 else Color.BLACK
	for step in 10:
		var candidate := tint.lerp(target, step * 0.1)
		var foreground := paper.blend(candidate).srgb_to_linear().get_luminance() + 0.05
		if maxf(background, foreground) >= NAME_CONTRAST * minf(background, foreground):
			return candidate
	return target


func _place_body() -> void:
	_speaker.visible = _page == null and _place.is_empty()
	_hint.visible = not _clean and _speaker.visible
	_body.scroll_active = _place.is_empty()
	_body.vertical_alignment = VERTICAL_ALIGNMENT_TOP if _place.is_empty() else VERTICAL_ALIGNMENT_CENTER
	if _page != null:
		_page.visible = _place.is_empty()
		var parent: Control = _page.body if _page.visible else self
		if _body.get_parent() != parent:
			_body.reparent(parent, false)
		if _page.speaker != null:
			_page.speaker.text = _speaker.text
			_page.speaker.get_parent().visible = not _speaker.text.is_empty()


func say(line: Dictionary, instant: bool) -> void:
	_set_holding(false)
	var text := str(line.get("text", ""))
	_place = line.get("place", {})
	_speaker.text = str(line.get("speaker", "")).replace("\n", " ")
	_place_body()
	if _page != null and _page.visible:
		_page.begin_line(_prompt)
	update_page()
	var name_color := StageStyle.paint(line.get("color"), _style.ink.lerp(_style.accent, 0.45))
	_speaker.add_theme_color_override("font_color", _speaker_color(name_color))
	_mark.color = _style.accent
	_rich_text.begin(line, _page != null and _page.visible)
	_has_line = true
	_typing = false
	show()
	layout()
	_prepare_reveal(line, text, instant)
	var motion := _rich_text.motion
	if motion != null:
		motion.revealing = _typing and motion.has_entrance()
	_body.visible_characters = 0 if _typing and (motion == null or not motion.revealing) else -1
	_update_hint()
	_scroll_progress = 0.0
	_body.get_v_scroll_bar().value = 0
	set_process(_typing or _looping())
	if _typing:
		_reveal()


func _prepare_reveal(line: Dictionary, text: String, instant: bool) -> void:
	_times.clear()
	_sound = {}
	_sound_index = 0
	_shown = 0
	_elapsed = 0.0
	_duration = maxf(0.0, float(line.get("duration", 0.0)))
	_typing = false
	if instant or text.is_empty():
		return
	var length := text.length()
	var explicit: Variant = line.get("revealTimes", [])
	if (explicit is Array or explicit is PackedFloat64Array or explicit is PackedFloat32Array) and explicit.size() == length - text.count("\n"):
		var last := 0.0
		var index := 0
		var count_breaks := _body.get_total_character_count() == length
		for character in text:
			if character == "\n":
				if count_breaks:
					_times.append(last)
				continue
			last = maxf(last, float(explicit[index]))
			_times.append(last)
			index += 1
		_duration = maxf(_duration, last)
	elif _duration > 0.0:
		var pauses: Dictionary = {}
		var total_pause := 0.0
		for pause: Dictionary in line.get("textPauses", []):
			var offset := clampi(int(pause.get("at", 0)), 0, length)
			var seconds := maxf(0.0, float(pause.get("seconds", 0.0)))
			pauses[offset] = float(pauses.get(offset, 0.0)) + seconds
			total_pause += seconds
		var interval := maxf(0.0, _duration - total_pause) / length
		var delay := 0.0
		for index in length:
			delay += float(pauses.get(index, 0.0))
			_times.append(minf(_duration, interval * (index + 1) + delay))
	_typing = _duration > 0.0
	if _typing:
		_sound = line.get("typeSound", {})


func has_panel() -> bool:
	return _has_line or _holding


func _set_holding(value: bool) -> void:
	if _holding == value:
		return
	_holding = value
	mouse_behavior_recursive = MOUSE_BEHAVIOR_DISABLED if value else MOUSE_BEHAVIOR_INHERITED
	focus_behavior_recursive = FOCUS_BEHAVIOR_DISABLED if value else FOCUS_BEHAVIOR_INHERITED


func clear(keep_panel: bool = false, next_speaker: String = "") -> void:
	_set_holding(keep_panel and visible and _has_line and _place.is_empty() and not _prompt)
	set_process(false)
	_has_line = false
	_prompt = false
	_typing = false
	_place = {}
	_times.clear()
	_stop_sound()
	_rich_text.clear(_holding)
	if _page != null:
		_page.end_line(_holding)
		_page.reset_hover()
	if _holding:
		if _speaker.text != next_speaker.replace("\n", " "):
			_speaker.text = ""
			_place_body()
			_mark.hide()
		_hint.hide()
	else:
		hide()


func _process(delta: float) -> void:
	if get_tree().paused or _paused:
		return
	if _rich_text.motion != null and (_typing or _looping()):
		_rich_text.motion.elapsed += delta
		_body.queue_redraw()
	if _typing:
		_elapsed += delta
		_reveal()


func _looping() -> bool:
	return _rich_text.motion != null and _rich_text.motion.looping


func motion_clock() -> float:
	return _rich_text.motion.elapsed if _looping() else 0.0


func restore_motion_clock(elapsed: float) -> void:
	if _looping():
		_rich_text.motion.elapsed = elapsed
		_body.queue_redraw()


func text_exit(elapsed: float) -> void:
	if _rich_text.motion == null:
		return
	_rich_text.motion.leaving = elapsed
	_body.queue_redraw()
	_update_hint()


func _reveal() -> void:
	var previous_shown := _shown
	while _shown < _times.size() and _times[_shown] <= _elapsed + 0.000000001:
		_shown += 1
	if _shown != previous_shown:
		if _rich_text.motion == null or not _rich_text.motion.revealing:
			_body.visible_characters = _shown
		_follow_reveal()
	if not _sound.is_empty():
		var previous := _sound_index
		while _sound_index < _sound.times.size() and _sound.times[_sound_index] <= _elapsed + 0.000000001:
			_sound_index += 1
		if _sound_index > previous and not _skipping:
			typing_requested.emit(_sound.assetId, _sound.volume)
	if _elapsed + 0.000000001 >= _duration:
		_complete_reveal()


func _stop_sound() -> void:
	if not _sound.is_empty():
		_sound = {}
		typing_stopped.emit()


func set_reading(mode: String) -> void:
	_mode = mode
	if _page != null:
		_page.set_reading(mode, _paused)
	set_skipping(mode == "skip")


func set_skipping(skipping: bool) -> void:
	if skipping and not _skipping:
		typing_stopped.emit()
	_skipping = skipping


func _follow_reveal() -> void:
	var bar := _body.get_v_scroll_bar()
	if not _typing or _shown == 0 or not bar.visible:
		return
	var line_index := _body.get_character_line(_shown - 1)
	if line_index >= 0:
		var line_bottom := _body.get_line_offset(line_index) + _body.get_line_height(line_index)
		bar.value = maxf(0.0, line_bottom - bar.page)


func complete() -> bool:
	return not _typing


func finish_text() -> bool:
	if not _typing:
		return false
	_stop_sound()
	_complete_reveal()
	return true


func _complete_reveal() -> void:
	_typing = false
	set_process(_looping())
	if _rich_text.motion != null:
		_rich_text.motion.revealing = false
		_body.queue_redraw()
	_body.visible_characters = -1
	_update_hint()


func set_paused(paused: bool) -> void:
	_paused = paused
	if _page != null:
		_page.set_reading(_mode, paused)
		_page.pause_media(paused or _holding)
	_update_hint()


func set_can_advance(value: bool) -> void:
	if value != _can_advance:
		_can_advance = value
		_update_hint()


func _update_hint() -> void:
	if _page != null and _page.visible and _has_line:
		var leaving := _rich_text.motion != null and _rich_text.motion.leaving >= 0.0
		var values: Dictionary = _state.variables if _state != null else {}
		_rich_text.indicate(_page.indicator, values, (_prompt or _can_advance) and not _typing and not leaving)
		return
	if _paused:
		_hint.text = "已暂停，按 F6 继续"
	elif _rich_text.motion != null and _rich_text.motion.leaving >= 0.0:
		_hint.text = "空格跳过退场    H 隐藏"
	elif not _can_advance and not _typing:
		_hint.text = "演出中    H 隐藏"
	else:
		_hint.text = "空格补全    H 隐藏" if _typing else "空格继续    H 隐藏"


func set_clean(clean: bool) -> void:
	_clean = clean
	_hint.visible = not clean and not _holding and _page == null and _place.is_empty()
	if has_panel():
		layout()


func scroll_page(direction: int) -> void:
	if not _place.is_empty():
		return
	var bar := _body.get_v_scroll_bar()
	bar.value += direction * bar.page * 0.85


func _remember_scroll() -> void:
	var bar := _body.get_v_scroll_bar()
	if bar.visible and bar.max_value > bar.page:
		_scroll_progress = bar.value / (bar.max_value - bar.page)


func _restore_scroll() -> void:
	var bar := _body.get_v_scroll_bar()
	if _body.get_line_count() == 0 or not bar.visible:
		return
	if _typing:
		_follow_reveal()
	else:
		bar.value = _scroll_progress * (bar.max_value - bar.page)


func _resize_page_body() -> void:
	if _body.get_parent() != _page.body or _body.size == _page.body.size:
		return
	_remember_scroll()
	_body.size = _page.body.size
	_update_hint()
	_restore_scroll()


func _panel_style(surface: StyleBox) -> void:
	if get_theme_stylebox("panel") != surface:
		add_theme_stylebox_override("panel", surface)


func _layout_screen() -> void:
	size = _style.view
	position = Vector2.ZERO
	_mark.hide()
	_panel_style(_empty_panel)
	_body.get_v_scroll_bar().hide()
	_body.add_theme_constant_override("line_separation", _style.text_offset(5))
	_body.size = Vector2(maxf(1.0, roundf(_place.width * size.x)), size.y)
	_body.position = (Vector2(_place.x, _place.y) * size - _body.size * 0.5).round()
	_rich_text.layout(_style.screen_text_size(_rich_text.font_pixels))


func layout() -> void:
	if not _place.is_empty():
		_layout_screen()
		return
	if _page != null:
		position = Vector2.ZERO
		size = _style.view
		_mark.hide()
		_panel_style(_empty_panel)
		StageStyle.place_page(_page, size)
		_body.position = Vector2.ZERO
		_body.size = _page.body.size
		_body.add_theme_constant_override("line_separation", 0)
		_rich_text.layout(clampi(roundi(_rich_text.font_pixels), 1, 2048))
		_follow_reveal()
		return
	var view := _style.view
	var padding := _style.dp(32)
	var bottom := _style.dp(25)
	var font_size := _style.reading_size(_rich_text.font_pixels)
	var header := _style.dp(51 if _hint.visible or not _speaker.text.is_empty() else 20)
	var min_height := header + _rich_text.layout(font_size) + _style.dp(19)
	var height := clampf(view.y * _style.height_ratio, min_height, view.y - bottom - _style.dp(100))
	size = Vector2(roundf(view.x * 0.9), roundf(height))
	position = Vector2((view.x - size.x) * 0.5, view.y - bottom - size.y).round()
	var fill := Color(_style.paper, _style.opacity)
	if _paper == null or _paper.bg_color != fill or _paper_view != view:
		_paper = _style.surface(fill, Color(_style.ink, 0.16 * fill.a))
		_paper_view = view
	_panel_style(_paper)
	var name_size := clampi(font_size, _style.dp(19), _style.dp(24))
	var row := Rect2(padding, _style.dp(10), size.x - padding * 2, _style.dp(34))
	_mark.position = Vector2(row.position.x, row.get_center().y - _style.dp(9))
	_mark.size = Vector2(_style.dp(4), _style.dp(18))
	_mark.visible = not _speaker.text.is_empty()
	_hint.add_theme_font_size_override("font_size", _style.dp(14))
	_hint.position = row.position
	_hint.size = row.size
	_speaker.add_theme_font_size_override("font_size", name_size)
	_speaker.position = row.position + Vector2(_style.dp(15), 0)
	_speaker.size = row.size - Vector2(_style.dp(201 if _hint.visible else 15), 0)
	_body.position = Vector2(padding, header)
	_body.size = size - Vector2(padding * 2, header + _style.dp(16))
	_body.add_theme_constant_override("line_separation", _style.dp(4))
	for text_part: Control in [_speaker, _hint]:
		text_part.add_theme_constant_override("outline_size", _style.dp(3) if fill.a < 0.55 else 0)
		text_part.add_theme_color_override("font_outline_color", Color(_style.paper, 0.85))
	_body.get_v_scroll_bar().visible = _body.get_content_height() > _body.size.y
	_follow_reveal()
