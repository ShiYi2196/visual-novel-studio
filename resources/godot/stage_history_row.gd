extends "stage_record_row.gd"

var _paper := Panel.new()
var _speaker: Label
var _dialogue: Label
var _replay: Button
var _favorite: Button
var _favorite_id := ""
var _favorited := false
var _voice := ""


func _init(style: StageStyle, assets: Assets, data: Dictionary, record: Dictionary) -> void:
	super(style, assets, data, record)
	_paper.mouse_filter = MOUSE_FILTER_IGNORE
	add_child(_paper)
	var values: Dictionary = record.values
	if values.historyHasSpeaker:
		_speaker = _history_label(values.historySpeaker, _collection.name)
	_dialogue = _history_label(values.historyDialogue, _collection.dialogue)
	_voice = record.get("voiceId", "")
	if _voice.is_empty():
		return
	_replay = _voice_button("voiceReplay", _collection.get("voiceSkin", {}))
	_replay.accessibility_name = "重播语音 · " + _dialogue.text
	_replay.tooltip_text = "重播语音"
	if not _collection.get("voiceSkin", {}).get("hideText", false):
		_replay.text = "重播"
	_replay.pressed.connect(_play_voice)
	_favorite_id = record.get("favoriteId", "")
	if not _favorite_id.is_empty():
		_favorite = _voice_button("voiceFavorite", _collection.get("favoriteSkin", {}))
		_favorite.toggle_mode = true
		_favorite.pressed.connect(_toggle_favorite)
		_favorite_changed(_favorite_id, record.get("favorite", false))
		if _context._state != null:
			_context._state.voice_favorite_changed.connect(_favorite_changed)


func _history_label(caption: String, appearance: Dictionary) -> Label:
	var label := _label(self, caption, Rect2(), appearance, false)
	var pixels := roundi(appearance.fontSize)
	_label_style(label, appearance, pixels, "idle")
	var face := _assets.face(appearance.get("fontAssetId", ""), _collection.get("bold", false), false)
	if _collection.get("letterSpacing", 0) != 0:
		var font := FontVariation.new()
		font.base_font = face
		font.spacing_glyph = roundi(_collection.get("letterSpacing", 0))
		face = font
	label.add_theme_font_override("font", face)
	label.add_theme_constant_override("line_spacing", maxi(0, roundi(pixels * 1.5) - label.get_line_height()))
	return label


func _voice_button(action: String, skin: Dictionary) -> Button:
	var control := Button.new()
	control.set_meta("action", action)
	control.mouse_default_cursor_shape = CURSOR_POINTING_HAND
	control.size = Vector2.ONE * float(_collection.voiceSize)
	control.clip_text = true
	control.clip_contents = true
	control.add_theme_font_override("font", _style.system)
	control.add_theme_font_size_override("font_size", clampi(floori(control.size.x * 0.4), 1, 18))
	for state: String in ["idle", "hover", "pressed", "disabled"]:
		var fill := Color.TRANSPARENT if state == "idle" else Color("586157")
		var face := _image_surface({"skin": skin}, {}, state, control.size, fill)
		control.add_theme_stylebox_override("normal" if state == "idle" else state, face)
	control.mouse_entered.connect(_sound.bind("hoverSoundId"))
	add_child(control)
	return control


func _favorite_changed(identity: String, favorite: bool) -> void:
	if identity != _favorite_id:
		return
	_favorited = favorite
	_favorite.set_pressed_no_signal(favorite)
	_favorite.tooltip_text = "取消收藏" if favorite else "收藏语音"
	_favorite.accessibility_name = _favorite.tooltip_text + " · " + _dialogue.text
	var skin: Dictionary = _collection.get("favoriteSkin", {})
	if not skin.get("hideText", false):
		_favorite.text = "已收藏" if favorite else "收藏"
		var ratio := 0.31 if favorite else 0.4
		_favorite.add_theme_font_size_override("font_size", clampi(floori(_favorite.size.x * ratio), 1, 18))
	var state := "selected" if favorite else "pressed"
	var face := _image_surface({"skin": skin}, {}, state, _favorite.size, Color("24675e") if favorite else Color("586157"))
	_favorite.add_theme_stylebox_override("pressed", face)
	_favorite.add_theme_stylebox_override("hover_pressed", face)
	_favorite.self_modulate = Color("85e4cf") if favorite and skin.has("idle") and skin.get("selected") == skin.idle else Color.WHITE


func _toggle_favorite() -> void:
	_favorite.set_pressed_no_signal(_favorited)
	if not _paused and is_visible_in_tree() and not _favorite.disabled:
		_sound("clickSoundId")
		requested.emit("voiceFavorite:" + _favorite_id)


func _sound(key: String) -> void:
	if not _paused and is_visible_in_tree() and _collection.sounds.has(key):
		requested.emit("sound:" + _collection.sounds[key])


func _play_voice() -> void:
	if not _paused and is_visible_in_tree() and not _replay.disabled:
		_sound("clickSoundId")
		requested.emit("voiceReplay:" + _favorite_id)


func set_reading(mode: String, paused: bool) -> void:
	super.set_reading(mode, paused)
	if _replay != null:
		_replay.disabled = paused
	if _favorite != null:
		_favorite.disabled = paused


static func _place_text(label: Label, offset: Vector2, width: float) -> float:
	if label == null:
		return 0.0
	label.position = offset
	label.size.x = maxf(1.0, width)
	var lines := label.get_line_count()
	var height := maxi(0, lines - 1) * label.get_theme_constant("line_spacing")
	for index in lines:
		height += label.get_line_height(index)
	label.size.y = maxf(height, label.get_theme_font_size("font_size") * 1.5)
	return label.size.y


func fit(area: Vector2) -> void:
	if _design == area:
		return
	_design = area
	var padding := float(_collection.padding)
	var gap := float(_collection.gap)
	var inset := minf(18.0, area.x * 0.1)
	var width := maxf(1.0, area.x - inset * 2.0)
	var column_width := minf(_collection.nameWidth, maxf(40, floorf(area.x * 0.25)))
	var voice_width := float(_collection.voiceSize)
	var columns: bool = _collection.columns and column_width + voice_width * 2 + gap * 3 + _collection.dialogue.fontSize * 3 < width
	var origin := Vector2(inset, padding)
	var speaker_height := _place_text(_speaker, origin, column_width if columns else width)
	var text_offset := Vector2(column_width + voice_width * 2 + gap * 3, 0.0) if columns else Vector2(0, speaker_height)
	var content_height := _place_text(_dialogue, origin + text_offset, width - text_offset.x) + text_offset.y
	if columns:
		content_height = maxf(content_height, maxf(speaker_height, _collection.minHeight))
	if _replay != null:
		var scale_factor := minf(1.0, width / voice_width)
		_replay.scale = Vector2.ONE * scale_factor
		var extent := voice_width * scale_factor
		if columns:
			_replay.position = origin + Vector2(column_width + gap, 0)
			content_height = maxf(content_height, extent)
		else:
			_replay.position = origin + Vector2(0, content_height + 6.0)
			content_height += extent + 6.0
		if _favorite != null:
			_favorite.scale = _replay.scale
			if extent * 2.0 + gap <= width:
				_favorite.position = _replay.position + Vector2(extent + gap, 0)
			else:
				_favorite.position = _replay.position + Vector2(0, extent + 6.0)
				content_height += extent + 6.0
	size = Vector2(area.x, content_height + padding * 2.0)
	_paper.size = size
	var fill := StageStyle.paint(_collection.get("background"), Color.TRANSPARENT if _collection.columns else Color("283133"))
	_paper.add_theme_stylebox_override("panel", _image_surface(_collection, {}, "idle", size, fill))
