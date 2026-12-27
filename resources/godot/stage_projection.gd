extends RefCounted


static func image_rect(sprite: TextureRect, bounds: Dictionary) -> Rect2:
	var image := Rect2(Vector2.ZERO, sprite.size)
	if bounds.is_empty():
		return image
	var origin := Vector2(bounds.x, bounds.y)
	var extent := Vector2(bounds.width, bounds.height)
	return image.intersection(Rect2(origin, extent)) if extent.x > 0.0 and extent.y > 0.0 else Rect2()


static func clipped_bounds(projection: Transform2D, local: Rect2, view: Vector2) -> Rect2:
	var screen := Rect2(Vector2.ZERO, view)
	var bounds := projection * local
	if screen.encloses(bounds) or not screen.intersects(bounds) or projection.x.y == 0.0 and projection.y.x == 0.0:
		return screen.intersection(bounds)
	var corners := PackedVector2Array([local.position, Vector2(local.end.x, local.position.y), local.end, Vector2(local.position.x, local.end.y)])
	var frame := PackedVector2Array([Vector2.ZERO, Vector2(view.x, 0), view, Vector2(0, view.y)])
	var polygons := Geometry2D.intersect_polygons(projection * corners, frame)
	if polygons.is_empty() or polygons[0].size() < 3:
		return Rect2()
	var clipped := Rect2(polygons[0][0], Vector2.ZERO)
	for point in polygons[0]:
		clipped = clipped.expand(point)
	return clipped.intersection(screen)


static func project(sprite: TextureRect, local: Rect2, to_view: Transform2D, view: Vector2) -> Rect2:
	if sprite == null or sprite.texture == null or not local.has_area() or not sprite.is_visible_in_tree():
		return Rect2()
	if sprite.modulate.a <= 0.0 or sprite.self_modulate.a <= 0.0:
		return Rect2()
	var projection := to_view * sprite.get_global_transform()
	if not projection.is_finite() or projection.determinant() == 0.0:
		return Rect2()
	return clipped_bounds(projection, local, view)
