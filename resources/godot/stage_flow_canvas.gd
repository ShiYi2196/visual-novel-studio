extends Control

const StagePage = preload("stage_page.gd")
const StageStyle = preload("stage_style.gd")
const Assets = preload("stage_assets.gd")
const CaptionShadow = preload("stage_caption_shadow.gd")
const TextEffects = preload("stage_text_effects.gd")

var nodes: Array[Dictionary] = []
var edges: Array[Dictionary] = []
var current := ""
var hovered := ""
var pressed := ""
var visible_area := Rect2()
var _page: StagePage
var _assets: Assets
var _graph: Dictionary
var _progress: Dictionary
var _horizontal: Texture2D
var _vertical: Texture2D
var _marker: Texture2D
var _surfaces := {}
var _fonts := {}
var _metrics := {}


func _init(page: StagePage, assets: Assets, graph: Dictionary, progress: Dictionary) -> void:
	_page = page
	_assets = assets
	_graph = graph
	_progress = progress
	mouse_filter = MOUSE_FILTER_IGNORE
	texture_repeat = TEXTURE_REPEAT_ENABLED
	_horizontal = assets.image(graph.line.get("assetId", ""))
	_vertical = assets.image(graph.line.get("verticalAssetId", ""))
	_marker = assets.image(graph.get("marker", {}).get("assetId", ""))


func _unlocked(edge: Dictionary) -> bool:
	if not _graph.lockUnread or not edge.has("endpoints"):
		return true
	for pair: Dictionary in edge.endpoints:
		if _progress.reached.has(pair.from) and _progress.reached.has(pair.to):
			return true
	return false


func show_view(view: Dictionary) -> void:
	size = Vector2(view.width, view.height)
	for item in nodes:
		_release_shadow(item)
	nodes.clear()
	edges.clear()
	current = ""
	hovered = ""
	pressed = ""
	var locks := {}
	for entry: Dictionary in view.nodes:
		var members: Array = entry.get("memberIds", [entry.id])
		var count := 0
		for identity: String in members:
			if _progress.reached.has(identity):
				count += 1
		var seen: bool = count > 0 and (not entry.has("captionId") or _progress.reached.has(entry.captionId))
		var locked: bool = _graph.lockUnread and not seen
		if locked and _graph.lockedNode == "hide":
			continue
		locks[entry.id] = locked
		if not locked and (entry.id == _progress.active or _progress.current in members):
			current = entry.id
		var rect := Rect2(entry.x, entry.y, entry.width, entry.height)
		nodes.append({"entry": entry, "rect": rect, "locked": locked, "seen": seen, "count": count})
	for edge: Dictionary in view.edges:
		if not locks.has(edge.from) or not locks.has(edge.to):
			continue
		var locked: bool = locks[edge.from] or locks[edge.to] or not _unlocked(edge)
		if locked and (_graph.lockedNode == "hide" or _graph.lockedLine == "hide"):
			continue
		var points := PackedVector2Array()
		for point: Array in edge.points:
			points.append(Vector2(point[0], point[1]))
		if points.size() < 2:
			continue
		var bounds := Rect2(points[0], Vector2.ZERO)
		for point in points:
			bounds = bounds.expand(point)
		edges.append({"points": points, "bounds": bounds.grow(_graph.line.width), "dim": locked and _graph.lockedLine == "dim"})
	queue_redraw()


func node_at(point: Vector2) -> Dictionary:
	for index in range(nodes.size() - 1, -1, -1):
		var item := nodes[index]
		if item.rect.has_point(point):
			return {} if item.locked else item.entry
	return {}


func active_entry(identity: String) -> Dictionary:
	for item in nodes:
		if item.entry.id == identity and not item.locked:
			return item.entry
	return {}


func _release_shadow(item: Dictionary) -> void:
	if item.has("shadow"):
		item.shadow.release()
		item.erase("shadow")


func _draw() -> void:
	for edge: Dictionary in edges:
		if visible_area.intersects(edge.bounds):
			_draw_edge(edge.points, 0.35 if edge.dim else 1.0)
	for item: Dictionary in nodes:
		var entry: Dictionary = item.entry
		var active: bool = current == entry.id
		if not active and not visible_area.intersects(item.rect):
			_release_shadow(item)
			continue
		var state := "idle"
		if item.locked:
			state = "disabled"
		elif active:
			state = "selected"
		elif entry.id == pressed:
			state = "pressed"
		elif entry.id == hovered:
			state = "hover"
		_draw_node(item, state)


func _draw_edge(points: PackedVector2Array, alpha: float) -> void:
	var width: float = _graph.line.width
	if _horizontal == null and _vertical == null:
		var color := StageStyle.paint(_graph.line.color, Color.WHITE)
		color.a *= alpha
		draw_polyline(points, color, width, true)
		return
	var distance := 0.0
	for index in range(1, points.size()):
		var start := points[index - 1]
		var direction := points[index] - start
		var length := direction.length()
		if length <= 0.00001:
			continue
		var upright := _vertical != null and (_horizontal == null or is_zero_approx(direction.x))
		var image := _vertical if upright else _horizontal
		var ratio := (image.get_width() if upright else image.get_height()) / width
		var overlap := minf(0.5, width * 0.25)
		var rect := Rect2(-overlap * 0.5, -width * 0.5, length + overlap, width)
		var source := Rect2(distance * ratio, 0, rect.size.x * ratio, image.get_height())
		if upright:
			rect = Rect2(-width * 0.5, -overlap * 0.5, width, length + overlap)
			source = Rect2(0, distance * ratio, image.get_width(), rect.size.y * ratio)
		draw_set_transform(start, direction.angle() - (PI * 0.5 if upright else 0.0))
		draw_texture_rect_region(image, rect, source, Color(1, 1, 1, alpha), false, false)
		distance += length
	draw_set_transform(Vector2.ZERO)


func _draw_node(item: Dictionary, state: String) -> void:
	var entry: Dictionary = item.entry
	var rect: Rect2 = item.rect
	var look: Dictionary = _graph.appearances[int(entry.appearance)]
	var opacity: float = look.style.get("opacity", 1.0)
	if opacity <= 0.0:
		return
	if state == "selected" and _marker != null:
		var relative: Dictionary = _graph.marker.rect
		var marker := Rect2(rect.position + rect.size * Vector2(relative.x, relative.y), rect.size * Vector2(relative.width, relative.height))
		draw_texture_rect(_marker, marker, false, Color(1, 1, 1, opacity))
	var key := str(entry.appearance) + ":" + state
	if not _surfaces.has(key):
		var fill := StageStyle.paint(look.fills[state], Color.TRANSPARENT)
		var surface := _page._image_surface(look, {}, state, rect.size, fill)
		if surface is StyleBoxTexture:
			surface.modulate_color.a *= opacity
		elif surface is StyleBoxFlat:
			surface.bg_color.a *= opacity
			surface.set_corner_radius_all(roundi(look.style.get("radius", 0)))
			surface.set_border_width_all(roundi(look.style.get("borderWidth", 0)))
			surface.border_color = StageStyle.paint(look.style.get("borderColor"), Color.TRANSPARENT)
			surface.border_color.a *= opacity
		_surfaces[key] = surface
	draw_style_box(_surfaces[key], rect)
	if look.skin.get("hideText", false) or item.locked and look.skin.has("disabled"):
		return
	var parts: Array = [_graph.lockedCaption] if item.locked else entry.get("parts", [entry.name]).duplicate()
	if _graph.showProgress and not item.locked and not parts.is_empty():
		if state == "selected":
			parts[-1] += " · 当前"
		elif entry.has("memberIds") and not entry.has("captionId"):
			parts[-1] += " · 已读 %d/%d" % [item.count, entry.memberIds.size()]
		elif item.seen:
			parts[-1] += " · 已读"
	_draw_caption(item, look.style, parts, StageStyle.paint(look.colors[state], Color.WHITE), opacity)


func _font(identity: String, spacing: int) -> Font:
	var key := identity + ":" + str(spacing)
	if not _fonts.has(key):
		var font := _assets.font(identity)
		if spacing != 0:
			var spaced := FontVariation.new()
			spaced.base_font = font
			spaced.spacing_glyph = spacing
			font = spaced
		_fonts[key] = font
	return _fonts[key]


func _caption_bounds(font: Font, pixels: int, text: String) -> Rect2:
	var key := "%d:%d:%s" % [font.get_instance_id(), pixels, text]
	if _metrics.has(key):
		return _metrics[key]
	var line := TextLine.new()
	line.add_string(text, font, pixels)
	var server := TextServerManager.get_primary_interface()
	var pen := 0.0
	var ink := Rect2()
	for glyph: Dictionary in server.shaped_text_get_glyphs(line.get_rid()):
		var face: RID = glyph.font_rid
		var size_key := Vector2i(glyph.font_size, 0)
		if face.is_valid():
			var extent := server.font_get_glyph_size(face, size_key, glyph.index)
			if extent.x > 0 and extent.y > 0:
				var offset := server.font_get_glyph_offset(face, size_key, glyph.index)
				var box := Rect2(Vector2(pen, 0) + glyph.offset + offset, extent)
				box.size.x += glyph.advance * (glyph.repeat - 1)
				ink = box if not ink.has_area() else ink.merge(box)
		pen += glyph.advance * glyph.repeat
	if not ink.has_area():
		ink = Rect2(Vector2(0, -font.get_ascent(pixels)), line.get_size())
	_metrics[key] = ink
	return ink


func _draw_caption(item: Dictionary, style: Dictionary, parts: Array, ink: Color, opacity: float) -> void:
	var rect: Rect2 = item.rect
	var runs: Array[Dictionary] = []
	var extent := Vector2.ZERO
	var slots: Array = style.get("captionParts", [])
	for index in parts.size():
		var slot: Dictionary = {} if slots.is_empty() else slots[maxi(0, slots.size() - parts.size() + index)]
		var font := _font(slot.get("fontAssetId", style.get("fontAssetId", "")), roundi(slot.get("letterSpacing", style.get("letterSpacing", 0))))
		var pixels := clampi(roundi(slot.get("fontSize", style.fontSize)), 1, 2048)
		var text := str(parts[index]).replace("\n", " ").replace("\r", " ")
		var bounds := _caption_bounds(font, pixels, text)
		var color := StageStyle.paint(slot.get("color"), ink)
		color.a *= opacity
		runs.append({"font": font, "text": text, "pixels": pixels, "color": color, "offset": Vector2(extent.x - bounds.position.x, -bounds.get_center().y)})
		extent.x += bounds.size.x + (slot.get("gap", 16.0) if index + 1 < parts.size() else 0.0)
		extent.y = maxf(extent.y, bounds.size.y)
	var available := (rect.size - Vector2(72, 16)).max(Vector2.ONE)
	var fit := minf(1.0, minf(available.x / maxf(1, extent.x), available.y / maxf(1, extent.y)))
	var start := rect.get_center() - Vector2(extent.x * fit * 0.5, 0)
	if style.align == "left":
		start.x = rect.get_center().x - available.x * 0.5
	elif style.align == "right":
		start.x = rect.get_center().x + available.x * 0.5 - extent.x * fit
	var effects := TextEffects.new(style, 1.0, opacity)
	var stroke := TextEffects.stroke(effects.width, fit)
	if effects.casts_shadow() and extent.x > 0 and extent.y > 0:
		if not item.has("shadow"):
			item.shadow = CaptionShadow.new(self, extent * fit, effects.spread, effects.blur)
			item.shadow.set_runs(runs, fit, TextEffects.stroke(effects.spread, fit))
		item.shadow.paint(self, start + effects.shift, effects.shadow)
	draw_set_transform(start, 0.0, Vector2.ONE * fit)
	for run: Dictionary in runs:
		if stroke > 0 and effects.outline.a > 0:
			draw_string_outline(run.font, run.offset, run.text, HORIZONTAL_ALIGNMENT_LEFT, -1, run.pixels, stroke, effects.outline)
		draw_string(run.font, run.offset, run.text, HORIZONTAL_ALIGNMENT_LEFT, -1, run.pixels, run.color)
	draw_set_transform(Vector2.ZERO)
