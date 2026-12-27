extends Node2D


class Mask extends Control:
	var polygon := PackedVector2Array()

	func _init() -> void:
		mouse_filter = MOUSE_FILTER_IGNORE
		clip_contents = true

	func _has_point(point: Vector2) -> bool:
		return Rect2(Vector2.ZERO, size).has_point(point) and (polygon.is_empty() or Geometry2D.is_point_in_polygon(point, polygon))

	func _draw() -> void:
		if not polygon.is_empty():
			draw_colored_polygon(polygon, Color.WHITE)


class FrameButton extends Button:
	func _has_point(point: Vector2) -> bool:
		var current: Control = self
		while current != null:
			if current is Mask:
				return current._has_point(point)
			if (current == self or current.clip_contents) and not Rect2(Vector2.ZERO, current.size).has_point(point):
				return false
			point = current.get_transform() * point
			current = current.get_parent_control()
		return true


var _mask := Mask.new()
var _content: Control
var _content_position := Vector2.ZERO
var _fit_clip: bool
var _last_polygon := PackedVector2Array()
var _last_size := Vector2.ZERO
var _in_view := true
var moved := false


static func _points(data: Array) -> PackedVector2Array:
	var points := PackedVector2Array()
	for point: Dictionary in data:
		points.append(Vector2(point.x, point.y))
	return points


static func _rect_points(rect: Rect2) -> PackedVector2Array:
	return PackedVector2Array([rect.position, Vector2(rect.end.x, rect.position.y), rect.end, Vector2(rect.position.x, rect.end.y)])


static func _is_rect(points: PackedVector2Array, bounds: Rect2) -> bool:
	if points.size() != 4:
		return false
	for point in points:
		if not (is_equal_approx(point.x, bounds.position.x) or is_equal_approx(point.x, bounds.end.x)):
			return false
		if not (is_equal_approx(point.y, bounds.position.y) or is_equal_approx(point.y, bounds.end.y)):
			return false
	return true


func _init(frame: Dictionary, content: Control, fit_clip := false) -> void:
	var matrix: Array = frame.matrix
	transform = Transform2D(Vector2(matrix[0], matrix[1]), Vector2(matrix[2], matrix[3]), Vector2(matrix[4], matrix[5]))
	var clip: Dictionary = frame.clip
	var bounds := Rect2(clip.x, clip.y, clip.width, clip.height)
	_content = content
	_fit_clip = fit_clip
	_content_position = bounds.position if fit_clip else Vector2.ZERO
	_content.size = bounds.size if fit_clip else Vector2(frame.width, frame.height)
	add_child(_mask)
	_mask.add_child(content)
	_crop(bounds, _points(frame.get("polygon", [])))


func _crop(bounds: Rect2, points: PackedVector2Array) -> void:
	_mask.position = bounds.position
	_mask.size = bounds.size
	_content.position = _content_position - bounds.position
	if points.is_empty() and (not is_zero_approx(transform.x.y) or not is_zero_approx(transform.y.x)):
		points = _rect_points(bounds)
	_mask.polygon = Transform2D(0, -bounds.position) * points
	_mask.clip_children = CLIP_CHILDREN_DISABLED if points.is_empty() else CLIP_CHILDREN_ONLY
	_mask.queue_redraw()


func contains(point: Vector2) -> bool:
	return _in_view and _mask._has_point(_mask.get_global_transform().affine_inverse() * point)


func place(geometry: Dictionary) -> bool:
	moved = false
	if geometry.is_empty() or geometry.polygon.is_empty():
		moved = _in_view
		_in_view = false
		return false
	var area: Vector2 = geometry.outer.size
	if _in_view and _last_polygon == geometry.polygon and transform == geometry.matrix and _last_size == area:
		return true
	moved = true
	_in_view = false
	transform = geometry.matrix
	_last_polygon = geometry.polygon
	_last_size = area
	var local := transform.affine_inverse() * _last_polygon
	var bounds := Rect2(local[0], Vector2.ZERO)
	for corner in local:
		bounds = bounds.expand(corner)
	bounds = bounds.intersection(geometry.outer)
	if bounds.size.x < 0.5 or bounds.size.y < 0.5:
		return false
	if _is_rect(local, bounds):
		local = PackedVector2Array()
	_content_position = bounds.position if _fit_clip else Vector2.ZERO
	_content.size = bounds.size if _fit_clip else area
	_crop(bounds, local)
	_in_view = true
	return true
