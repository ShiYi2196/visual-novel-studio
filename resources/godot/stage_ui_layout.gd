extends RefCounted

const UiContext = preload("stage_ui_context.gd")
const DEFAULTS := {
	"anchorX": 0.0, "anchorY": 0.0, "pivotX": 0.0, "pivotY": 0.0, "rotation": 0.0,
	"scaleX": 1.0, "scaleY": 1.0, "flow": "absolute", "order": 0.0, "gap": 0.0,
	"paddingLeft": 0.0, "paddingRight": 0.0, "paddingTop": 0.0, "paddingBottom": 0.0,
	"clip": false, "scroll": "none", "scrollX": 0.0, "scrollY": 0.0,
	"visible": true, "visibleWhen": true, "active": true,
}

var nodes := {}
var _roots: Array[String] = []
var _viewport: Rect2
var _dirty := true


func _init(plan: Dictionary, viewport: Vector2) -> void:
	_viewport = Rect2(Vector2.ZERO, viewport)
	for entry: Dictionary in plan.nodes:
		nodes[entry.id] = {"parent": entry.get("parent", ""), "background": entry.get("background", false),
			"rank": entry.rank, "index": nodes.size(), "children": [], "bindings": entry.get("bindings", {}),
			"values": DEFAULTS.merged(entry.values, true), "shown": false, "polygon": PackedVector2Array()}
	for identity: String in nodes:
		var parent: String = nodes[identity].parent
		if parent.is_empty():
			_roots.append(identity)
		elif nodes.has(parent):
			nodes[parent].children.append(identity)


static func _value(field: String, value: Variant, fallback: Variant) -> Variant:
	if value is float or value is int:
		if not is_finite(value):
			return fallback
		if field in ["anchorX", "anchorY", "pivotX", "pivotY"]:
			return clampf(value, 0.0, 1.0)
		if field.begins_with("padding") or field in ["gap", "width", "height"]:
			return maxf(0.0, value)
	if field == "flow" and value not in ["absolute", "horizontal", "vertical"]:
		return fallback
	if field == "scroll" and value not in ["none", "horizontal", "vertical", "both"]:
		return fallback
	return value


func resize_canvas(area: Vector2) -> void:
	if area != _viewport.size:
		_viewport.size = area
		_dirty = true


func update(context: UiContext, local: Dictionary = {}) -> void:
	for node: Dictionary in nodes.values():
		for field: String in node.bindings:
			var source: Dictionary = node.bindings[field]
			var next: Variant = _value(field, context.read(source, "", local), source.initial)
			if node.values[field] != next:
				node.values[field] = next
				_dirty = true
	if not _dirty:
		return
	_dirty = false
	var screen := _corners(_viewport)
	for identity in _roots:
		var node: Dictionary = nodes[identity]
		_measure(node, _viewport, Vector2.ZERO, true, true)
		_place(node, Transform2D.IDENTITY, screen)


static func _content(area: Vector2, values: Dictionary) -> Rect2:
	var start := Vector2(values.paddingLeft, values.paddingTop)
	var total := start + Vector2(values.paddingRight, values.paddingBottom)
	var fit := Vector2(minf(1.0, area.x / total.x) if total.x > 0 else 1.0, minf(1.0, area.y / total.y) if total.y > 0 else 1.0)
	return Rect2(start * fit, (area - total * fit).max(Vector2.ZERO))


static func _identity(values: Dictionary) -> bool:
	for field: String in DEFAULTS:
		if field not in ["order", "visible", "visibleWhen", "active"] and values[field] != DEFAULTS[field]:
			return false
	return true


func _ordered(first: String, second: String) -> bool:
	var left: Dictionary = nodes[first]
	var right: Dictionary = nodes[second]
	return left.index < right.index if left.values.order == right.values.order else left.values.order < right.values.order


func _measure(node: Dictionary, basis: Rect2, slot: Vector2, parent_visible: bool, snap: bool) -> void:
	var values: Dictionary = node.values
	var area := basis.size * Vector2(values.width, values.height)
	var pivot := area * Vector2(values.pivotX, values.pivotY)
	var offset := basis.position + slot + basis.size * Vector2(values.x + values.anchorX, values.y + values.anchorY)
	var local := Transform2D(deg_to_rad(values.rotation), Vector2(values.scaleX, values.scaleY), 0.0, offset)
	local.origin -= local.basis_xform(pivot)
	var valid := local.is_finite() and area.is_finite() and area.x <= 8388608.0 and area.y <= 8388608.0
	node.shown = valid and parent_visible and values.visible and values.visibleWhen and values.active
	node.snap = snap and _identity(values)
	node.local = local if valid else Transform2D.IDENTITY
	node.outer = Rect2(Vector2.ZERO, area if valid else Vector2.ZERO)
	node.overflow = node.outer
	node.content = _content(node.outer.size, values)
	node.clipping = values.clip or values.scroll != "none"
	var extent: Rect2 = node.content
	var cursor := Vector2.ZERO
	node.children.sort_custom(_ordered)
	for identity: String in node.children:
		var child: Dictionary = nodes[identity]
		_measure(child, node.outer if child.background else node.content, Vector2.ZERO if child.background else cursor, node.shown, node.snap)
		if child.shown and not child.background:
			if values.flow == "horizontal":
				cursor.x += child.outer.size.x + values.gap
			elif values.flow == "vertical":
				cursor.y += child.outer.size.y + values.gap
			extent = extent.merge(child.local * child.overflow)
	node.minimum = (extent.position - node.content.position).min(Vector2.ZERO)
	node.maximum = (extent.end - node.content.end).max(Vector2.ZERO)
	var scroll := Vector2(values.scrollX if values.scroll in ["horizontal", "both"] else 0.0,
		values.scrollY if values.scroll in ["vertical", "both"] else 0.0).clamp(node.minimum, node.maximum)
	node.scroll = scroll
	for identity: String in node.children:
		var child: Dictionary = nodes[identity]
		if not child.shown:
			continue
		if not child.background:
			child.local.origin -= scroll
		var overflow: Rect2 = child.local * child.overflow
		if node.clipping:
			overflow = overflow.intersection(node.outer if child.background else node.content)
		if overflow.has_area():
			node.overflow = node.overflow.merge(overflow)


static func _corners(rect: Rect2) -> PackedVector2Array:
	return PackedVector2Array([rect.position, Vector2(rect.end.x, rect.position.y), rect.end, Vector2(rect.position.x, rect.end.y)])


static func _clip(rect: Rect2, matrix: Transform2D, boundary: PackedVector2Array) -> PackedVector2Array:
	if not rect.has_area() or boundary.is_empty():
		return PackedVector2Array()
	var points := matrix * _corners(rect)
	for point in points:
		if not point.is_finite() or absf(point.x) > 1.0e12 or absf(point.y) > 1.0e12:
			return PackedVector2Array()
	var intersection := Geometry2D.intersect_polygons(points, boundary)
	return intersection[0] if not intersection.is_empty() else PackedVector2Array()


func _place(node: Dictionary, parent: Transform2D, boundary: PackedVector2Array) -> void:
	var world: Transform2D = parent * node.local
	var matrix := world
	if node.snap:
		matrix.origin = (world.origin + Vector2.ONE * 0.5).floor()
	node.matrix = matrix
	if not node.shown or not matrix.is_finite() or absf(matrix.determinant()) < 1.0e-12:
		boundary = PackedVector2Array()
	node.polygon = _clip(node.outer, matrix, boundary)
	var inside := boundary
	if node.clipping:
		inside = node.polygon if node.content == node.outer else _clip(node.content, matrix, boundary)
	for identity: String in node.children:
		var child: Dictionary = nodes[identity]
		_place(child, world, node.polygon if child.background and node.clipping else inside)


func scroll_at(point: Vector2, delta: Vector2) -> bool:
	var target := ""
	var rank := -1
	for identity: String in nodes:
		var node: Dictionary = nodes[identity]
		if node.rank > rank and not node.polygon.is_empty() and Geometry2D.is_point_in_polygon(point, node.polygon):
			target = identity
			rank = node.rank
	while nodes.has(target):
		var node: Dictionary = nodes[target]
		var mode: String = node.values.scroll
		var change := delta
		if mode == "horizontal":
			change = Vector2(delta.x if delta.x else delta.y, 0.0)
		elif mode == "vertical":
			change.x = 0.0
		if node.bindings.has("scrollX"):
			change.x = 0.0
		if node.bindings.has("scrollY"):
			change.y = 0.0
		var next: Vector2 = (node.scroll + change).clamp(node.minimum, node.maximum)
		if mode != "none" and next != node.scroll and not node.polygon.is_empty() and Geometry2D.is_point_in_polygon(point, node.polygon):
			if next.x != node.scroll.x:
				node.values.scrollX = next.x
			if next.y != node.scroll.y:
				node.values.scrollY = next.y
			_dirty = true
			return true
		target = node.parent
	return false
