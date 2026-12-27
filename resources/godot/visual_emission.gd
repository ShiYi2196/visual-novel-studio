extends RefCounted

const MAX_SIDE := 1024.0

var _state := 73129


static func raster_size(extent: Vector2) -> Vector2:
	var factor := minf(1.0, MAX_SIDE / maxf(extent.x, extent.y))
	return (extent * factor).floor().max(Vector2.ONE)


static func raster_points(image: Image) -> PackedVector2Array:
	var points := PackedVector2Array()
	if image == null or image.is_empty():
		return points
	var extent := raster_size(Vector2(image.get_size()))
	if Vector2i(extent) != image.get_size():
		image.resize(int(extent.x), int(extent.y), Image.INTERPOLATE_BILINEAR)
	var stride := maxi(1, floori(minf(extent.x, extent.y) / 80.0))
	for row in range(0, image.get_height(), stride):
		for column in range(0, image.get_width(), stride):
			if image.get_pixel(column, row).a8 > 80:
				points.append(Vector2(column + 0.5, row + 0.5) / extent)
	return points


func _random() -> float:
	_state = (_state * 1664525 + 1013904223) & 0xffffffff
	return _state / 4294967296.0


func mesh_points(mesh: Dictionary) -> PackedVector2Array:
	var points := PackedVector2Array()
	var vertices := PackedVector2Array()
	var triangles: Array = mesh.get("triangles", [])
	var areas := PackedFloat64Array()
	var total := 0.0
	for vertex: Array in mesh.get("vertices", []):
		if vertex.size() != 2:
			return points
		vertices.append(Vector2(vertex[0], vertex[1]))
	for triangle: Array in triangles:
		if triangle.size() != 3:
			return points
		for index in triangle:
			if index < 0 or index >= vertices.size():
				return points
		var first := vertices[int(triangle[0])]
		var second := vertices[int(triangle[1])]
		var third := vertices[int(triangle[2])]
		total += absf((second - first).cross(third - first)) * 0.5
		areas.append(total)
	if total <= 0.0 or not is_finite(total):
		return points
	for _sample_index in 2048:
		var triangle: Array = triangles[areas.bsearch(_random() * total, false)]
		var first := vertices[int(triangle[0])]
		var second := vertices[int(triangle[1])]
		var third := vertices[int(triangle[2])]
		var amount := sqrt(_random())
		points.append(first.lerp(second.lerp(third, _random()), amount))
	return points
