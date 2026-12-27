extends Theme

const Assets = preload("stage_assets.gd")
const CHROME := Color("101725ed")
const BRIGHT := Color("f2f6ff")
const MUTED := Color("b5c2d6")
const WARNING := Color("ffb092")

var system: Font
var default_font_id: String
var paper: Color
var ink: Color
var accent: Color
var font_size: float
var height_ratio: float
var opacity: float
var view: Vector2
var _unit: float
var _pixel_ratio: float


func _init(settings: Dictionary, assets: Assets) -> void:
	system = assets.system_font
	default_font_id = str(settings.get("fontAssetId", ""))
	default_font = assets.font(default_font_id)
	set_font("font", "TooltipLabel", system)
	paper = paint(settings.get("background"), Color("11192a"))
	ink = paint(settings.get("textColor"), BRIGHT)
	accent = paint(settings.get("accent"), Color("83dacd"))
	font_size = float(settings.get("fontSize", 28))
	height_ratio = float(settings.get("dialogueHeight", 0.27))
	opacity = clampf(float(settings.get("dialogueOpacity", 0.9)), 0.0, 1.0)
	set_stylebox("normal", "RichTextLabel", StyleBoxEmpty.new())
	set_stylebox("focus", "RichTextLabel", StyleBoxEmpty.new())


static func fit_ratio(area: Vector2, design: Vector2) -> float:
	return minf(area.x / design.x, area.y / design.y)


static func place_page(page: Control, area: Vector2) -> void:
	page.scale = Vector2.ONE * fit_ratio(area, page.size)
	page.position = (area - page.size * page.scale) * 0.5


static func paint(value: Variant, fallback: Color) -> Color:
	if value is Color:
		return value
	if value is String and not value.is_empty():
		return Color.from_string(value, fallback)
	return fallback


func resize(area: Vector2, pixel_ratio: float) -> void:
	view = area
	_pixel_ratio = pixel_ratio
	_unit = maxf(0.8, minf(area.x / 1280.0, area.y / 720.0))
	set_stylebox("scroll", "VScrollBar", box(Color(ink, 0.08), 5, Color.TRANSPARENT, 5))
	set_stylebox("grabber", "VScrollBar", box(ink.lerp(accent, 0.45), 5, Color.TRANSPARENT, 5, 9))
	set_stylebox("grabber_highlight", "VScrollBar", box(ink, 5, Color.TRANSPARENT, 5, 9))
	set_stylebox("grabber_pressed", "VScrollBar", box(accent, 5, Color.TRANSPARENT, 5, 9))


func dp(points: float) -> int:
	return roundi(points * _unit)


func reading_size(pixels: float) -> int:
	return roundi(clampf(pixels * _pixel_ratio, maxi(16, dp(16)), view.y * 0.18))


func screen_text_size(pixels: float) -> int:
	return roundi(clampf(pixels * _pixel_ratio, 1.0, minf(2048.0, view.y)))


func text_offset(pixels: float) -> int:
	return roundi(clampf(pixels * _pixel_ratio, -128.0, 128.0))


func text_ratio() -> float:
	return _pixel_ratio


func box(fill: Color, radius: int, edge := Color.TRANSPARENT, horizontal := 0, vertical := 0) -> StyleBoxFlat:
	var style := StyleBoxFlat.new()
	style.bg_color = fill
	style.set_corner_radius_all(dp(radius))
	if edge.a > 0.0:
		style.set_border_width_all(maxi(1, dp(1)))
		style.border_color = edge
	style.content_margin_left = dp(horizontal)
	style.content_margin_right = dp(horizontal)
	style.content_margin_top = dp(vertical)
	style.content_margin_bottom = dp(vertical)
	return style


func surface(fill: Color, edge: Color) -> StyleBoxFlat:
	var style := box(fill, 14, edge)
	style.shadow_color = Color(0, 0, 0, 0.17 * fill.a)
	style.shadow_size = dp(14)
	style.shadow_offset = Vector2(0, dp(5))
	return style
