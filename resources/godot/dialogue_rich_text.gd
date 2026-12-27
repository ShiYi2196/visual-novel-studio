extends RefCounted

const Assets = preload("stage_assets.gd")
const StageStyle = preload("stage_style.gd")
const Motion = preload("dialogue_motion.gd")
const TextEffects = preload("stage_text_effects.gd")

var motion: Motion
var font_pixels := 0.0
var _assets: Assets
var _style: StageStyle
var _body: RichTextLabel
var _line: Dictionary = {}
var _font_id := ""
var _font: Font
var _size := 0
var _maximum := 0.0
var _authored := false
var _page_style: Dictionary = {}
var _indicator_id := ""
var _cached_indicator_id := ""
var _indicator_texture: Texture2D
var _indicator_size := Vector2i.ZERO


func _init(body: RichTextLabel, style: StageStyle, assets: Assets) -> void:
	_body = body
	_assets = assets
	_style = style


func clear(keep_panel: bool = false) -> void:
	motion = null
	_line = {}
	_size = 0
	_indicator_id = ""
	if not keep_panel:
		_cached_indicator_id = ""
		_indicator_texture = null
	TextEffects.clear_shadow(_body, keep_panel)
	_body.text = ""
	_body.clear()


func begin(line: Dictionary, authored := false) -> void:
	_line = line
	motion = Motion.new(line) if line.has("textMotion") else null
	restyle(authored)


func restyle(authored: bool) -> void:
	_indicator_id = ""
	_authored = authored
	_size = 0
	var defaults := _page_style if authored else {}
	font_pixels = float(_line.get("fontSize", defaults.get("fontSize", _style.font_size)))
	_font_id = _line.get("fontAssetId", defaults.get("fontAssetId", _style.default_font_id))
	_font = _assets.face(_font_id, _line.get("bold", false), _line.get("italic", false))
	_body.add_theme_font_override("normal_font", _font)
	_body.add_theme_color_override("default_color", StageStyle.paint(_line.get("textColor", defaults.get("textColor")), _style.ink))
	_body.horizontal_alignment = TextEffects.alignment(_line.get("align", defaults.get("align", "left")))


func indicate(indicator: Dictionary, values: Dictionary, ready: bool) -> void:
	if indicator.is_empty() or _size == 0:
		return
	var target: String = values.get(indicator.get("parameterId", ""), indicator.assetId) if ready else ""
	if _indicator_id == target:
		return
	_indicator_id = target
	if not target.is_empty():
		if target != _cached_indicator_id or _indicator_texture == null:
			_indicator_texture = _assets.image(target)
			_cached_indicator_id = target
		if _indicator_texture != null:
			var width := clampi(roundi(indicator.get("width", _indicator_texture.get_width())), 1, 2048)
			var height := maxi(1, roundi(width * _indicator_texture.get_height() / float(_indicator_texture.get_width())))
			_indicator_size = Vector2i(width, height)
	_content(_body)
	_appearance()


func set_page_style(style: Dictionary) -> void:
	_page_style = style
	if _authored and _size > 0:
		_appearance()


func _appearance() -> void:
	var effects: Dictionary = _line.get("textEffects", {})
	if _authored:
		effects = _page_style.merged(effects, true)
	var look := TextEffects.new(effects, 1.0 if _authored else _style.text_ratio())
	if not _authored and not _line.has("place") and not effects.has("outlineWidth") and _style.opacity < 0.55:
		look.outline = Color(_style.paper, 0.85)
		look.width = _style.dp(3)
	if _line.has("place") and effects.is_empty():
		look.shift.y = _style.dp(2)
		look.blur = _style.dp(2)
	look.apply_to(_body, _content)


func _append_run(target: RichTextLabel, text: String, run: Dictionary) -> void:
	var face := _assets.face(run.get("fontAssetId", _font_id), _line.get("bold", false) or run.get("bold", false),
		_line.get("italic", false) or run.get("italic", false))
	var pixels := roundi(clampf(_size * float(run.get("sizeScale", 1.0)), 1.0, _maximum))
	target.push_font(face, pixels)
	if run.has("color"):
		var ink := StageStyle.paint(run.color, _style.ink)
		target.push_color(ink if target == _body else Color(Color.WHITE, ink.a))
	target.add_text(text)
	if run.has("color"):
		target.pop()
	target.pop()


func layout(font_size: int) -> float:
	if _line.is_empty():
		return _font.get_height(font_size) if _font != null else 0.0
	_appearance()
	var maximum := minf(2048.0, _style.view.y) if _line.has("place") else roundf(_style.view.y * 0.3)
	if _authored:
		maximum = 2048.0
	if _size == font_size and _maximum == maximum:
		return _font.get_height(_size)
	_size = font_size
	_maximum = maximum
	_body.add_theme_font_size_override("normal_font_size", font_size)
	if motion != null:
		motion.layout(_size, _maximum, _line.get("textRuns", []), 1.0 if _authored else _style.text_ratio())
	_content(_body)
	return _font.get_height(_size)


func _content(target: RichTextLabel) -> void:
	var text: String = _line.get("text", "")
	var runs: Array = _line.get("textRuns", [])
	var shown := target.visible_characters
	target.text = ""
	if runs.is_empty() and motion == null:
		target.text = text
	else:
		_write_runs(target, text, runs)
	if not _indicator_id.is_empty() and _indicator_texture != null:
		target.add_image(_indicator_texture, _indicator_size.x, _indicator_size.y, Color.WHITE if target == _body else Color.TRANSPARENT, INLINE_ALIGNMENT_CENTER)
	target.visible_characters = shown


func _write_runs(target: RichTextLabel, text: String, runs: Array) -> void:
	target.clear()
	if motion != null:
		target.push_customfx(motion, {})
		target.set_process_internal(false)
	var offset := 0
	for run: Dictionary in runs:
		var start := int(run.start)
		var end := int(run.end)
		if start > offset:
			target.add_text(text.substr(offset, start - offset))
		_append_run(target, text.substr(start, end - start), run)
		offset = end
	if offset < text.length():
		target.add_text(text.substr(offset))
	if motion != null:
		target.pop()
