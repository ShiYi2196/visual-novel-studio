extends Control

const Assets = preload("stage_assets.gd")

var bounds := Rect2()
var _data: Dictionary
var _icon: Texture2D
var _font: FontVariation


func _init(data: Dictionary, assets: Assets) -> void:
	_data = data
	mouse_filter = MOUSE_FILTER_IGNORE
	set_meta("badge_id", data.mountId)
	if data.has("assetId"):
		_icon = assets.image(data.assetId)
	if not data.label.is_empty():
		_font = FontVariation.new()
		_font.base_font = assets.system_font
		_font.variation_embolden = 0.5
	resized.connect(queue_redraw)


func _draw() -> void:
	bounds = Rect2()
	if size.x < 1.0 or size.y < 1.0 or (_icon == null and _font == null):
		return
	var look: Dictionary = _data.style
	var extent := maxf(1.0, minf(size.x, size.y) * _data.ratio)
	var padding := Vector2(look.paddingX, look.paddingY) if _font != null else Vector2.ZERO
	padding = padding.min(size * 0.5)
	var available := size - 2.0 * padding
	var icon_size := minf(extent, minf(available.x, available.y)) if _icon != null else 0.0
	var gap := minf(look.gap, available.x - icon_size) if _font != null and _icon != null else 0.0
	var width := icon_size + gap
	var height := icon_size
	var line := TextLine.new()
	if _font != null:
		var pixels := maxi(look.minimumFontSize, roundi(extent * look.labelRatio))
		line.add_string(_data.label, _font, pixels)
		line.width = maxf(0.0, minf(line.get_size().x, available.x - width))
		line.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
		width += line.width
		height = maxf(height, pixels)
	bounds.size = (Vector2(width, height) + 2.0 * padding).min(size)
	bounds.position = Vector2(size.x - bounds.size.x if _data.right else 0.0, 0.0 if _data.top else size.y - bounds.size.y)
	if _font != null:
		draw_rect(bounds, Color(look.background))
	var center := bounds.get_center().y
	var left := bounds.position.x + padding.x
	if icon_size > 0.0:
		var dimensions := _icon.get_size()
		var fit := dimensions * (icon_size / maxf(dimensions.x, dimensions.y))
		draw_texture_rect(_icon, Rect2(Vector2(left + 0.5 * (icon_size - fit.x), center - 0.5 * fit.y), fit), false)
	if _font != null and line.width > 0.0:
		line.draw(get_canvas_item(), Vector2(left + icon_size + gap, center - 0.5 * line.get_size().y), Color(look.color))
