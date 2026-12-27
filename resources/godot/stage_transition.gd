extends Control

const StageStyle = preload("stage_style.gd")
const Assets = preload("stage_assets.gd")
const World = preload("stage_world.gd")
const Visuals = preload("visuals.gd")
const Chapter = preload("stage_chapter.gd")
const MAX_PIXELS := 1920.0 * 1080.0

var _style: StageStyle
var _assets: Assets
var _canvas: Vector2
var _tracked: Dictionary
var _surface: SubViewport
var _frame: Dictionary = {}
var _retained: Array[Texture2D] = []
var _fill := Color.BLACK
var _opacity := 0.0
var _dissolve := false


func _init(style: StageStyle, assets: Assets, canvas: Vector2, tracked: Dictionary) -> void:
	_style = style
	_assets = assets
	_canvas = canvas
	_tracked = tracked
	mouse_filter = MOUSE_FILTER_IGNORE
	texture_filter = TEXTURE_FILTER_LINEAR
	hide()


func _ready() -> void:
	set_anchors_and_offsets_preset(PRESET_FULL_RECT)


func play(info: Dictionary) -> void:
	var frame: Dictionary = info.get("frame", {})
	if not is_same(frame, _frame) and not _frame.is_empty():
		_release()
	if info.is_empty():
		hide()
		return
	_dissolve = info.mode == "dissolve"
	if not frame.is_empty() and _frame.is_empty():
		_frame = frame
		if not frame.has("startupPage"):
			_retain_frame(frame)
			_freeze.call_deferred(frame)
	if not _dissolve:
		_fill = Color(StageStyle.paint(info.color, Color.BLACK), 1.0)
	_opacity = clampf(info.opacity, 0.0, 1.0)
	show()
	queue_redraw()


func _retain_image(identity: String) -> void:
	var texture := _assets.resident_image(identity)
	if texture != null:
		_retained.append(texture)


func _retain_frame(frame: Dictionary) -> void:
	var scene: Dictionary = frame.scene
	_retain_image(scene.background)
	_retain_image(scene.get("backdrop", {}).get("from", ""))
	for group: Dictionary in [scene.actors, scene.departing]:
		for actor: Dictionary in group.values():
			_retain_image(actor.assetId)
			_retain_image(actor.get("previous", {}).get("assetId", ""))
	for layer: Dictionary in frame.layers:
		_retain_image(layer.object.get("assetId", ""))
	if frame.has("chapter"):
		_retain_image(frame.chapter.get("backgroundId", ""))
		_retain_image(frame.chapter.get("titleImageId", ""))


func _freeze(frame: Dictionary) -> void:
	if not is_same(frame, _frame) or not is_inside_tree() or _surface != null:
		return
	var ratio := minf(1.0, sqrt(MAX_PIXELS / (_style.view.x * _style.view.y)))
	_surface = _frame_surface(frame, _style.view * ratio)
	_retained.clear()
	queue_redraw()


func thumbnail(frame: Dictionary, edge: int, done: Callable) -> void:
	if not is_inside_tree() or not done.is_valid():
		return
	var ratio := minf(1.0, float(edge) / maxf(_canvas.x, _canvas.y))
	var surface := _frame_surface(frame, _canvas * ratio)
	await RenderingServer.frame_post_draw
	if not is_instance_valid(surface):
		return
	if done.is_valid():
		done.call(surface.get_texture().get_image())
	surface.queue_free()


func _frame_surface(frame: Dictionary, extent: Vector2) -> SubViewport:
	var surface := SubViewport.new()
	surface.disable_3d = true
	surface.gui_disable_input = true
	surface.gui_snap_controls_to_pixels = get_viewport().gui_snap_controls_to_pixels
	surface.render_target_update_mode = SubViewport.UPDATE_ONCE
	surface.size = Vector2i(extent.round()).max(Vector2i(2, 2))
	add_child(surface)
	surface.canvas_transform = Transform2D.IDENTITY.scaled(Vector2(surface.size) / _canvas)
	var base := ColorRect.new()
	base.color = Color.BLACK
	base.size = _canvas
	base.mouse_filter = MOUSE_FILTER_IGNORE
	base.texture_filter = TEXTURE_FILTER_LINEAR
	surface.add_child(base)
	var world := World.new(_canvas, _assets)
	base.add_child(world)
	world.present(frame.scene)
	if not frame.layers.is_empty():
		var visuals := Visuals.new()
		base.add_child(visuals)
		visuals.setup(_canvas, _assets, _tracked)
		visuals.set_camera(world.get_transform())
		visuals.present(frame.layers)
	if frame.has("chapter"):
		var chapter := Chapter.new(_style)
		chapter.theme = _style
		chapter.scale = _canvas / _style.view
		base.add_child(chapter)
		chapter.display(frame.chapter, _assets, true)
	return surface


func _draw() -> void:
	var area := Rect2(Vector2.ZERO, size)
	var texture: Texture2D = _frame.get("startupPage") if _surface == null else _surface.get_texture()
	if texture != null:
		draw_texture_rect(texture, area, false, Color(Color.WHITE, _opacity if _dissolve else 1.0))
	if not _dissolve:
		draw_rect(area, Color(_fill, _opacity))


func _release() -> void:
	_frame = {}
	_retained.clear()
	if _surface != null:
		_surface.queue_free()
		_surface = null
