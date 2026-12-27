extends RefCounted


const TextEffects = preload("stage_text_effects.gd")
const Motion = preload("dialogue_motion.gd")

var _body: RichTextLabel
var _motion: Motion
var _enter_end := 0.0
var _exit_at := INF


static func paint(parent: Node, extent: Vector2, object: Dictionary, assets: RefCounted, glyph := false) -> RefCounted:
	var clip := Rect2(Vector2.ZERO, extent)
	if object.has("textClip"):
		var bounds: Dictionary = object.textClip
		clip = clip.intersection(Rect2(extent * Vector2(bounds.x, bounds.y), extent * Vector2(bounds.width, bounds.height)))
	if not clip.has_area():
		return null
	var crop := Control.new()
	crop.mouse_filter = Control.MOUSE_FILTER_IGNORE
	crop.clip_contents = true
	crop.position = clip.position
	crop.size = clip.size
	parent.add_child(crop)
	var font: Font = assets.face(str(object.get("fontAssetId", "")), false, object.get("textItalic", false))
	var pixels := clampi(int(object.get("fontSize", 60)), 1, 2048)
	var ink := Color.WHITE if glyph else Color.from_string(object.get("color", "#ffffff"), Color.WHITE)
	var effects := TextEffects.new(object.get("textEffects", {}))
	var horizontal := TextEffects.alignment(object.get("textAlign", "center"))
	var vertical := VERTICAL_ALIGNMENT_CENTER
	match object.get("textVerticalAlign"):
		"top": vertical = VERTICAL_ALIGNMENT_TOP
		"bottom": vertical = VERTICAL_ALIGNMENT_BOTTOM
	if not glyph and object.has("textPlanId"):
		var plan: Dictionary = assets.text_plan(object.textPlanId, object.textSpeed)
		var animated := new()
		animated._setup(crop, extent, object, plan, font, pixels, ink, effects, horizontal, vertical)
		return animated
	var caption := Label.new()
	caption.mouse_filter = Control.MOUSE_FILTER_IGNORE
	caption.auto_translate_mode = Node.AUTO_TRANSLATE_MODE_DISABLED
	caption.add_theme_font_override("font", font)
	caption.add_theme_font_size_override("font_size", pixels)
	caption.add_theme_color_override("font_color", ink)
	caption.add_theme_constant_override("line_spacing", 0)
	effects.apply_to(caption)
	caption.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	caption.horizontal_alignment = horizontal
	caption.vertical_alignment = vertical
	var text := str(object.get("text", ""))
	caption.size = _layout_size(extent, text, font, pixels)
	caption.text = text
	crop.add_child(caption)
	_place(caption, crop, extent, horizontal, vertical)
	return null


static func _layout_size(extent: Vector2, text: String, font: Font, pixels: int) -> Vector2:
	# 单字比框宽时 Godot 会在末尾多排一个空行，底对齐时可能只剩空行。
	if extent.x < pixels:
		for character in text:
			extent.x = maxf(extent.x, font.get_char_size(character.unicode_at(0), pixels).x)
	return extent


static func _place(label: Control, crop: Control, extent: Vector2, horizontal: HorizontalAlignment, vertical: VerticalAlignment) -> void:
	# 先定换行宽度，再以实际行高排版。由外层裁切像素，避免按整行裁掉文字和字形粒子。
	label.size.y = maxf(extent.y, label.get_combined_minimum_size().y)
	var extra := label.size - extent
	var offset := Vector2.ZERO
	match horizontal:
		HORIZONTAL_ALIGNMENT_CENTER: offset.x = ceilf(extra.x * 0.5)
		HORIZONTAL_ALIGNMENT_RIGHT: offset.x = extra.x
	match vertical:
		VERTICAL_ALIGNMENT_CENTER: offset.y = ceilf(extra.y * 0.5)
		VERTICAL_ALIGNMENT_BOTTOM: offset.y = extra.y
	label.position = -crop.position - offset


static func _write(target: RichTextLabel, motion: Motion, text: String) -> void:
	target.clear()
	target.push_customfx(motion, {})
	target.add_text(text)
	target.pop()
	target.set_process_internal(false)


func _setup(crop: Control, extent: Vector2, object: Dictionary, plan: Dictionary, font: Font, pixels: int, ink: Color, effects: TextEffects, horizontal: HorizontalAlignment, vertical: VerticalAlignment) -> void:
	_motion = Motion.new(plan)
	_motion.layout(pixels, pixels, [], 1.0)
	_enter_end = plan.duration
	if not object.get("persistent", false) and plan.textMotion.has("exit"):
		_exit_at = object.duration - plan.textMotion.exit.total
	_body = RichTextLabel.new()
	_body.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_body.auto_translate_mode = Node.AUTO_TRANSLATE_MODE_DISABLED
	_body.focus_mode = Control.FOCUS_NONE
	_body.scroll_active = false
	_body.fit_content = true
	_body.bbcode_enabled = false
	_body.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_body.visible_characters_behavior = TextServer.VC_CHARS_AFTER_SHAPING
	_body.horizontal_alignment = horizontal
	_body.vertical_alignment = vertical
	_body.add_theme_stylebox_override("normal", StyleBoxEmpty.new())
	_body.add_theme_constant_override("line_separation", 0)
	_body.add_theme_font_override("normal_font", font)
	_body.add_theme_font_size_override("normal_font_size", pixels)
	_body.add_theme_color_override("default_color", ink)
	_body.size = _layout_size(extent, plan.text, font, pixels)
	crop.add_child(_body)
	_write(_body, _motion, plan.text)
	_place(_body, crop, extent, horizontal, vertical)
	effects.apply_to(_body, _write.bind(_motion, plan.text))


func seek(elapsed: float) -> bool:
	var revealing := _motion.has_entrance() and elapsed < _enter_end
	var leaving := elapsed - _exit_at if elapsed >= _exit_at else -1.0
	var redraw := _motion.looping or revealing or _motion.revealing or leaving >= 0.0 or _motion.leaving >= 0.0
	_motion.revealing = revealing
	_motion.elapsed = elapsed
	_motion.leaving = leaving
	if redraw:
		_body.queue_redraw()
	return redraw
