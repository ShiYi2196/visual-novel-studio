extends TextureRect

signal surface_changed

const Curves = preload("visual_curves.gd")
const Effects = preload("visual_effects.gd")
const Particles = preload("visual_particles.gd")
const Text = preload("visual_text.gd")
const Video = preload("visual_video.gd")
const TextSurface = preload("text_surface.gd")

var object: Dictionary
var surface: SubViewport
var surface_pixels := 0.0
var node_count := 0
var particle_count := 0
var missing: Array[String] = []
var start_at := 0.0
var _lifetime := INF
var _canvas: Vector2
var _curves: Dictionary
var _effects: Effects
var _particles: Particles
var _text: Text
var _video: Video
var _mix := -1.0
var _layers := []
var _pixels: Vector2
var _resolution := 0.0
var _elapsed := -1.0
var _skip_enter := false
var _opacity := 1.0
var _offset_x := 0.0


func _image(assets: RefCounted, asset_id: String) -> Texture2D:
	if asset_id.is_empty():
		return null
	var image: Texture2D = assets.call("image", asset_id)
	if image == null:
		missing.append(asset_id)
	return image


func setup(data: Dictionary, canvas: Vector2, extent: Vector2, assets: RefCounted) -> void:
	object = data
	_canvas = canvas
	_curves = Curves.prepare(object.get("curves", {}))
	start_at = float(object.get("startAt", 0.0))
	if not object.get("persistent", false):
		_lifetime = float(object.get("duration", INF))
	mouse_filter = MOUSE_FILTER_IGNORE
	expand_mode = EXPAND_IGNORE_SIZE
	stretch_mode = STRETCH_SCALE
	texture_filter = TEXTURE_FILTER_LINEAR
	texture_repeat = TEXTURE_REPEAT_DISABLED
	size = extent
	pivot_offset = extent * 0.5
	hide()
	match object.get("content"):
		"solid":
			texture = Effects.white()
			self_modulate = Color.from_string(object.get("color", "#ffffff"), Color.WHITE)
		"image":
			texture = _image(assets, object.get("assetId", ""))
		"video":
			var identifier: String = object.get("assetId", "")
			var source: Video.Source = assets.video(identifier)
			_video = Video.new()
			if source == null or not _video.setup(object, source):
				missing.append(identifier)
				return
			texture = _video.texture
		"group", "text", "particles":
			surface = TextSurface.new_surface(self)
			_pixels = extent * minf(1.0, 2048.0 / maxf(extent.x, extent.y))
			surface_pixels = _pixels.x * _pixels.y
			texture = surface.get_texture()
			if object.content == "text":
				_text = Text.paint(surface, extent, object, assets)
			elif object.content == "particles":
				var glyph: Dictionary = object.get("glyphParticles", {})
				var source: Texture2D
				if glyph.get("source") != "text":
					source = _image(assets, glyph.get("assetId", ""))
				_particles = Particles.new()
				surface.add_child(_particles)
				_particles.glyph_ready.connect(_refresh)
				_particles.setup(object, extent, assets, source)
	var mask := _image(assets, object.get("maskAssetId", ""))
	if texture == null or not missing.is_empty():
		return
	_effects = Effects.new()
	_effects.setup(object, _curves, mask, extent, texture)
	material = _effects


func add_layer(layer) -> void:
	_layers.append(layer)
	surface_pixels += layer.surface_pixels
	missing.append_array(layer.missing)
	layer.surface_changed.connect(_refresh)


func _refresh() -> void:
	surface.render_target_update_mode = SubViewport.UPDATE_ONCE
	surface_changed.emit()


func silence() -> void:
	if _video != null:
		_video.silence()
	for layer in _layers:
		layer.silence()


func present(elapsed: float, resolution: float, skip_enter: bool = false, opacity: float = 1.0, offset_x: float = 0.0, mix: float = -1.0) -> void:
	if _effects == null or elapsed < 0.0 or elapsed >= _lifetime or not is_finite(elapsed):
		if visible:
			silence()
		hide()
		return
	var refresh := _elapsed != elapsed or _resolution != resolution or _mix != mix or not visible
	if visible and not refresh and _skip_enter == skip_enter and _opacity == opacity and _offset_x == offset_x:
		return
	var pose := Curves.pose(object, _curves, elapsed, _lifetime, skip_enter)
	var stretch := Vector2(pose.scaleX, pose.scaleY) * float(pose.scale)
	position = Vector2(pose.x + offset_x, pose.y) * _canvas - pivot_offset
	modulate.a = pose.opacity * opacity
	_mix = mix
	if _video != null:
		modulate.a *= _video.sample(self, elapsed, mix)
		if _video.failed and missing.is_empty():
			missing.append(object.assetId)
	if modulate.a <= 0.0 or absf(stretch.x) < 1e-9 or absf(stretch.y) < 1e-9:
		if not _layers.is_empty():
			silence()
		hide()
		return
	scale = stretch
	rotation_degrees = pose.rotation
	_skip_enter = skip_enter
	_opacity = opacity
	_offset_x = offset_x
	if refresh:
		_sample_content(elapsed, resolution)
	show()


func _sample_content(elapsed: float, resolution: float) -> void:
	_effects.sample(object, _curves, elapsed)
	if surface != null:
		var update_text := _text != null and _text.seek(elapsed)
		if _resolution != resolution:
			TextSurface.resize(surface, size, _pixels * resolution)
		elif object.content != "text" or update_text:
			surface.render_target_update_mode = SubViewport.UPDATE_ONCE
		for layer in _layers:
			layer.present(elapsed - layer.start_at, resolution, false, 1.0, 0.0, _mix)
		if _particles != null:
			_particles.seek(elapsed)
	_elapsed = elapsed
	_resolution = resolution
