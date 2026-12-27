extends RefCounted

const StageStyle = preload("stage_style.gd")
const CaptionShadow = preload("stage_caption_shadow.gd")
const OUTLINE_UNITS_PER_PIXEL := 4.0

var outline: Color
var width: float
var shadow: Color
var spread: float
var blur: float
var shift: Vector2


func _init(style: Dictionary, ratio := 1.0, opacity := 1.0) -> void:
	outline = StageStyle.paint(style.get("outlineColor"), Color.BLACK)
	outline.a *= opacity * clampf(style.get("outlineOpacity", 1.0), 0.0, 1.0)
	width = clampf(float(style.get("outlineWidth", 0)) * ratio, 0.0, 64.0)
	shadow = StageStyle.paint(style.get("shadowColor"), Color.BLACK)
	shadow.a *= opacity * clampf(style.get("shadowOpacity", 0.7), 0.0, 1.0)
	spread = clampf(float(style.get("shadowSpread", 0)) * ratio, 0.0, 64.0)
	blur = clampf(float(style.get("shadowBlur", 0)) * ratio, 0.0, 64.0)
	shift = Vector2(style.get("shadowX", 0), style.get("shadowY", 0)) * ratio


static func stroke(pixels: float, fit := 1.0) -> int:
	return roundi(clampf(pixels * OUTLINE_UNITS_PER_PIXEL / fit, 0, 256))


static func alignment(value: String) -> HorizontalAlignment:
	match value:
		"center": return HORIZONTAL_ALIGNMENT_CENTER
		"right": return HORIZONTAL_ALIGNMENT_RIGHT
		_: return HORIZONTAL_ALIGNMENT_LEFT


static func clear_shadow(target: Control, retain: bool = false) -> void:
	var layer := target.get_node_or_null(^"TextShadow") as Backing
	if layer != null:
		if retain:
			layer.suspend()
		else:
			layer.detach(target)


func casts_shadow() -> bool:
	return shadow.a > 0 and (spread > 0 or blur > 0 or shift != Vector2.ZERO)


func apply_to(target: Control, rich_content := Callable()) -> void:
	target.add_theme_color_override("font_outline_color", outline)
	target.add_theme_constant_override("outline_size", stroke(width) if outline.a > 0 else 0)
	var native := blur == 0.0 and spread == 0.0 and shift == shift.round() and casts_shadow()
	target.add_theme_color_override("font_shadow_color", shadow if native else Color.TRANSPARENT)
	if native:
		target.add_theme_constant_override("shadow_offset_x", roundi(clampf(shift.x, -32768.0, 32768.0)))
		target.add_theme_constant_override("shadow_offset_y", roundi(clampf(shift.y, -32768.0, 32768.0)))
		target.add_theme_constant_override("shadow_outline_size", 0)
	if native or not casts_shadow():
		clear_shadow(target)
		return
	var layer := target.get_node_or_null(^"TextShadow") as Backing
	if layer == null:
		layer = Backing.new()
		layer.name = "TextShadow"
		layer.show_behind_parent = true
		layer.texture_filter = CanvasItem.TEXTURE_FILTER_LINEAR
		target.add_child(layer)
		target.draw.connect(layer.sync)
	layer.position = shift
	layer.self_modulate = shadow
	layer.configure(spread, blur, stroke(spread), rich_content)
	target.queue_redraw()


class Backing extends Node2D:
	var _mask: Control
	var _shadow: CaptionShadow
	var _extent := Vector2.ZERO
	var _spread := 0.0
	var _blur := 0.0
	var _stroke := 0
	var _rich_content: Callable
	var _dirty := true

	func configure(spread: float, blur: float, stroke: int, rich_content: Callable) -> void:
		if _spread != spread or _blur != blur:
			_release()
		_spread = spread
		_blur = blur
		_stroke = stroke
		_rich_content = rich_content
		_dirty = true
		show()

	func suspend() -> void:
		hide()
		if _mask is RichTextLabel:
			_mask.text = ""
			_mask.clear()

	func _release() -> void:
		if _shadow != null:
			_shadow.release()
			_shadow = null
			_mask = null
			queue_redraw()

	func detach(target: Control) -> void:
		target.draw.disconnect(sync)
		target.remove_child(self)
		queue_free()

	func _draw() -> void:
		if _shadow != null:
			_shadow.paint(self, Vector2.ZERO, Color.WHITE)

	func _prepare(target: Control) -> void:
		_release()
		_extent = target.size
		_shadow = CaptionShadow.new(self, _extent, _spread, _blur)
		_mask = RichTextLabel.new() if target is RichTextLabel else Label.new()
		_mask.mouse_filter = Control.MOUSE_FILTER_IGNORE
		_mask.auto_translate_mode = Node.AUTO_TRANSLATE_MODE_DISABLED
		_mask.position = -_shadow.area.position
		_mask.size = _extent
		_mask.add_theme_constant_override("outline_size", _stroke)
		_mask.add_theme_color_override("font_outline_color", Color.WHITE)
		_mask.add_theme_color_override("font_shadow_color", Color.TRANSPARENT)
		_shadow.source.add_child(_mask)
		_dirty = true
		queue_redraw()

	func _label(target: Label, mask: Label) -> void:
		mask.add_theme_font_override("font", target.get_theme_font("font"))
		mask.add_theme_font_size_override("font_size", target.get_theme_font_size("font_size"))
		mask.add_theme_constant_override("line_spacing", target.get_theme_constant("line_spacing"))
		mask.add_theme_color_override("font_color", Color.WHITE)
		mask.horizontal_alignment = target.horizontal_alignment
		mask.vertical_alignment = target.vertical_alignment
		mask.grow_vertical = target.grow_vertical
		mask.autowrap_mode = target.autowrap_mode
		mask.clip_text = target.clip_text
		mask.text_overrun_behavior = target.text_overrun_behavior
		mask.text = target.text

	func _rich(target: RichTextLabel, mask: RichTextLabel) -> void:
		if _dirty:
			mask.theme = target.theme
			mask.add_theme_stylebox_override("normal", target.get_theme_stylebox("normal"))
			mask.add_theme_constant_override("line_separation", target.get_theme_constant("line_separation"))
			mask.add_theme_font_override("normal_font", target.get_theme_font("normal_font"))
			mask.add_theme_font_size_override("normal_font_size", target.get_theme_font_size("normal_font_size"))
			mask.add_theme_color_override("default_color", Color.WHITE)
			mask.horizontal_alignment = target.horizontal_alignment
			mask.vertical_alignment = target.vertical_alignment
			mask.grow_vertical = target.grow_vertical
			mask.scroll_active = target.scroll_active
			mask.get_v_scroll_bar().self_modulate = Color.TRANSPARENT
			mask.autowrap_mode = target.autowrap_mode
			mask.visible_characters_behavior = target.visible_characters_behavior
			_rich_content.call(mask)
		mask.visible_characters = target.visible_characters
		mask.get_v_scroll_bar().value = target.get_v_scroll_bar().value
		mask.queue_redraw()

	func sync() -> void:
		if not visible:
			return
		var target := get_parent() as Control
		if target.size.x <= 0 or target.size.y <= 0 or (target is Label and target.text.is_empty()):
			_release()
			return
		if _shadow == null or _extent != target.size:
			_prepare(target)
		if target is Label:
			_label(target, _mask)
		else:
			_rich(target, _mask)
		_dirty = false
		_shadow.refresh()
