extends RefCounted


static func new_surface(parent: Node) -> SubViewport:
	var surface := SubViewport.new()
	surface.disable_3d = true
	surface.transparent_bg = true
	surface.gui_disable_input = true
	surface.gui_snap_controls_to_pixels = false
	surface.render_target_update_mode = SubViewport.UPDATE_DISABLED
	surface.size = Vector2i(2, 2)
	parent.add_child(surface)
	return surface


static func resize(surface: SubViewport, extent: Vector2, pixels: Vector2) -> void:
	surface.size = Vector2i(pixels.round()).max(Vector2i(2, 2))
	surface.canvas_transform = Transform2D.IDENTITY.scaled(Vector2(surface.size) / extent)
	surface.render_target_update_mode = SubViewport.UPDATE_ONCE
