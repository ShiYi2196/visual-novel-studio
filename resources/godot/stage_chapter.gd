extends Control

const Assets = preload("stage_assets.gd")
const StageStyle = preload("stage_style.gd")

var _style: StageStyle
var _background := TextureRect.new()
var _veil := ColorRect.new()
var _brush := Control.new()
var _art := TextureRect.new()
var _title := Label.new()
var _subtitle := Label.new()
var _motion: Tween
var _spread := 0.0
var _entrance := 0.0
var parallel := false


func _init(style: StageStyle) -> void:
	_style = style
	mouse_filter = MOUSE_FILTER_IGNORE
	for part in [_background, _veil, _brush, _art, _title, _subtitle]:
		part.mouse_filter = MOUSE_FILTER_IGNORE
		add_child(part)
	_background.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	_background.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_COVERED
	_art.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	_art.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
	_brush.draw.connect(_paint_ink)
	for caption: Label in [_title, _subtitle]:
		caption.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
		caption.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
		caption.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
		caption.clip_text = true
		caption.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
		caption.add_theme_color_override("font_shadow_color", Color(0, 0, 0, 0.65))
		caption.add_theme_color_override("font_color", StageStyle.BRIGHT)
	_subtitle.add_theme_color_override("font_color", StageStyle.BRIGHT.lerp(style.accent, 0.24))
	hide()


func display(info: Dictionary, assets: Assets, frozen: bool = false) -> Array[String]:
	clear()
	parallel = not info.get("wait", true)
	var missing: Array[String] = []
	var background_id := str(info.get("backgroundId", ""))
	var title_id := str(info.get("titleImageId", ""))
	_background.texture = assets.image(background_id)
	_art.texture = assets.image(title_id)
	if _background.texture == null and not background_id.is_empty():
		missing.append(background_id)
	if _art.texture == null and not title_id.is_empty():
		missing.append(title_id)
	_veil.color = Color("0a1120ce") if _background.texture == null else Color("090f2054")
	_title.text = str(info.get("title", ""))
	_title.visible = _art.texture == null
	_subtitle.text = str(info.get("subtitle", ""))
	_subtitle.visible = not _subtitle.text.is_empty()
	var effect := str(info.get("effect", "none"))
	_brush.visible = effect == "ink"
	show()
	layout()
	var duration := float(info.get("duration", 0.0))
	_entrance = 0.0 if frozen or effect == "none" else minf(duration * 0.45, 0.85 if _brush.visible else 0.4)
	if _entrance <= 0.0:
		_enter(1.0)
	elif parallel:
		_enter(0.0)
	else:
		_enter(0.0)
		_motion = create_tween().set_pause_mode(Tween.TWEEN_PAUSE_STOP)
		_motion.tween_method(_enter, 0.0, 1.0, _entrance).set_trans(Tween.TRANS_SINE).set_ease(Tween.EASE_OUT)
	return missing


func seek(elapsed: float) -> void:
	if _motion != null:
		_motion.kill()
		_motion = null
	if _entrance > 0.0:
		_enter(sin(clampf(elapsed / _entrance, 0.0, 1.0) * PI * 0.5))


func _enter(progress: float) -> void:
	modulate.a = progress
	if _brush.visible:
		_spread = progress
		_brush.queue_redraw()


func _paint_ink() -> void:
	var center := _art.position + _art.size * 0.5
	for stroke: int in 9:
		var level := stroke - 4.0
		var radius := size.x * (0.37 - 0.011 * level * level) * _spread
		var origin := center + Vector2(0, size.y * 0.031 * level)
		var start := origin - Vector2(radius * (1.0 + 0.08 * sin(stroke * 3.4)), -size.y * 0.019)
		var end := origin + Vector2(radius * (1.0 + 0.09 * cos(stroke * 4.3)), -size.y * 0.025)
		_brush.draw_line(start, end, Color(0.02, 0.04, 0.09, 0.18), size.y * 0.05, true)


func layout() -> void:
	size = _style.view
	_background.size = size
	_veil.size = size
	_brush.size = size
	var middle := 0.43 if _subtitle.visible else 0.5
	_art.position = Vector2(size.x * 0.15, size.y * (middle - 0.19))
	_art.size = size * Vector2(0.7, 0.38)
	var title_height := 0.30 if _subtitle.visible else 0.44
	var heading := Vector2(0.08, middle - title_height * 0.5)
	_fit(_title, Rect2(size * heading, size * Vector2(0.84, title_height)), 52)
	var subheading := Vector2(0.1, 0.64 if _art.texture != null else 0.59)
	_fit(_subtitle, Rect2(size * subheading, size * Vector2(0.8, 0.19)), 24)
	_brush.queue_redraw()


func _fit(caption: Label, area: Rect2, points: int) -> void:
	if not caption.visible:
		return
	caption.position = area.position
	caption.size = area.size
	caption.max_lines_visible = -1
	for font_size in range(points, 15, -4):
		caption.add_theme_font_size_override("font_size", _style.dp(font_size))
		var line_height := caption.get_line_height() + caption.get_theme_constant("line_spacing")
		var lines := maxi(1, floori(area.size.y / maxf(1.0, line_height)))
		if caption.get_line_count() <= lines or font_size == 16:
			caption.max_lines_visible = lines
			break
	caption.size = area.size


func clear() -> void:
	parallel = false
	if _motion != null:
		_motion.kill()
		_motion = null
	_background.texture = null
	_art.texture = null
	hide()
