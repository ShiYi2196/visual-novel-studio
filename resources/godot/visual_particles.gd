extends Node2D

signal glyph_ready

const Curves = preload("visual_curves.gd")
const Emission = preload("visual_emission.gd")
const Glyph = preload("visual_glyph.gd")
const Integral = preload("visual_integral.gd")
const Text = preload("visual_text.gd")
const TextSurface = preload("text_surface.gd")

var _extent: Vector2
var _region := Rect2(Vector2.ZERO, Vector2.ONE)
var _config: Dictionary
var _color: Color
var _curves: Dictionary
var _elapsed := -1.0
var _glyph := false
var _glyphs: Array[Glyph] = []
var _stamp: Texture2D
var _origins := PackedVector2Array()
var _directions := PackedVector2Array()
var _offsets := PackedFloat64Array()
var _force_x: Integral
var _force_y: Integral
var _speed: Integral


func setup(object: Dictionary, extent: Vector2, assets: RefCounted, source: Texture2D) -> void:
	_extent = extent
	_glyph = object.has("glyphParticles")
	_config = object.glyphParticles if _glyph else object.particles
	_color = Color.from_string(object.get("color", "#ffffff"), Color.WHITE)
	_curves = Curves.prepare(_config.get("lifeCurves", {}))
	if _config.has("rect"):
		var bounds: Dictionary = _config.rect
		_region = Rect2(bounds.x, bounds.y, bounds.width, bounds.height)
	if _curves.has("forceX"):
		_force_x = Integral.new(_curves.forceX)
	if _curves.has("forceY"):
		_force_y = Integral.new(_curves.forceY)
	if not _glyph:
		_prepare_squares()
	elif _config.get("source") == "text":
		_prepare_text(object, assets)
	elif source != null:
		var mesh: Dictionary = _config.get("emissionMesh", {})
		if mesh.is_empty() and assets.has_method("emission_mesh"):
			var geometry: Variant = assets.call("emission_mesh", str(_config.get("assetId", "")))
			if geometry is Dictionary:
				mesh = geometry
		var points := Emission.new().mesh_points(mesh) if not mesh.is_empty() else Emission.raster_points(source.get_image())
		_prepare_glyphs(points, source.get_size())


func _prepare_text(object: Dictionary, assets: RefCounted) -> void:
	if str(object.get("text", "")).is_empty() or DisplayServer.get_name() == "headless":
		return
	var extent := (_extent * _region.size).floor().max(Vector2.ONE)
	var raster := TextSurface.new_surface(self)
	TextSurface.resize(raster, extent, Emission.raster_size(extent))
	Text.paint(raster, extent, object, assets, true)
	RenderingServer.frame_post_draw.connect(_read_text.bind(raster, extent), CONNECT_ONE_SHOT)


func _read_text(raster: SubViewport, extent: Vector2) -> void:
	if not is_inside_tree() or not is_instance_valid(raster):
		return
	var pixels := raster.get_texture().get_image()
	raster.queue_free()
	_prepare_glyphs(Emission.raster_points(pixels), extent)
	queue_redraw()
	glyph_ready.emit()


func _prepare_glyphs(points: PackedVector2Array, source_size: Vector2) -> void:
	if points.is_empty() or source_size.x <= 0.0 or source_size.y <= 0.0:
		return
	_stamp = Glyph.stamp()
	var user_seed := int(_config.get("seed", 0))
	var box := _region.size * _extent
	var factor := minf(box.x / source_size.x, box.y / source_size.y)
	var fitted := source_size * factor
	var corner := _region.position * _extent + (box - fitted) * 0.5
	var start := float(_config.get("emissionStart", 0)) * float(_config.get("timeScale", 1))
	var size_factor := factor * float(_config.get("sizeScale", 1))
	for index in int(_config.count):
		var point := points[(index * 7919 + user_seed * 104729) % points.size()]
		_glyphs.append(Glyph.new(index, user_seed, start, corner + point * fitted, size_factor))


static func _random(user_seed: int, index: int, channel: int) -> float:
	var value := (user_seed ^ ((index + 1) * 374761393) ^ ((channel + 1) * 668265263)) & 0xffffffff
	value = ((value ^ (value >> 13)) * 1274126177) & 0xffffffff
	return (value ^ (value >> 16)) / 4294967296.0


func _prepare_squares() -> void:
	if _curves.has("speed"):
		_speed = Integral.new(_curves.speed)
	var user_seed := int(_config.get("seed", 0))
	for index in int(_config.count):
		var angle := float(_config.direction) + (_random(user_seed, index, 1) - 0.5) * float(_config.spread)
		var point := Vector2(_random(user_seed, index, 2), _random(user_seed, index, 3))
		_origins.append(_region.position + point * _region.size)
		_directions.append(Vector2.from_angle(deg_to_rad(angle)))
		_offsets.append(_random(user_seed, index, 0) * float(_config.lifetime))


func seek(elapsed: float) -> void:
	if _elapsed != elapsed:
		_elapsed = elapsed
		queue_redraw()


func _tint(age: float, opacity: float) -> Color:
	var tint := _color
	if _curves.has("red"):
		tint.r8 = clampi(roundi(Curves.sample(_curves, "red", age, tint.r8)), 0, 255)
	if _curves.has("green"):
		tint.g8 = clampi(roundi(Curves.sample(_curves, "green", age, tint.g8)), 0, 255)
	if _curves.has("blue"):
		tint.b8 = clampi(roundi(Curves.sample(_curves, "blue", age, tint.b8)), 0, 255)
	tint.a = clampf(Curves.sample(_curves, "opacity", age, opacity), 0.0, 1.0)
	return tint


func _draw() -> void:
	if _elapsed < 0.0:
		return
	if _glyph:
		_draw_glyphs()
	else:
		_draw_squares()


func _draw_squares() -> void:
	var lifetime := float(_config.lifetime)
	var initial_size := float(_config["size"])
	for index in _origins.size():
		var seconds := fposmod(_elapsed + _offsets[index], lifetime)
		var age := seconds / lifetime
		var diameter := Curves.sample(_curves, "size", age, lerpf(initial_size, _config.endSize, age))
		var tint := _tint(age, sin(PI * age))
		if diameter <= 0.0 or tint.a <= 0.0:
			continue
		var distance := _speed.sample(age).x * lifetime if _speed != null else float(_config.speed) * seconds
		var point := _origins[index] + _directions[index] * distance
		if _force_x != null:
			point.x += _force_x.sample(age).y * lifetime * lifetime
		if _force_y != null:
			point.y += _force_y.sample(age).y * lifetime * lifetime
		var extent := Vector2.ONE * diameter
		draw_rect(Rect2(point * _extent - extent * 0.5, extent), tint)


func _draw_glyphs() -> void:
	var rate := float(_config.get("timeScale", 1.0))
	var clock := _elapsed * rate
	var life_squared := pow(Glyph.LIFE / (Glyph.SPEED * rate), 2)
	var motion := _extent.y / 10.80000019 * float(_config.get("motionScale", 1.0))
	for particle: Glyph in _glyphs:
		var seconds := (clock - particle.delay) * Glyph.SPEED
		if seconds < 0.0:
			break
		if seconds >= Glyph.LIFE:
			continue
		var age := seconds / Glyph.LIFE
		var diameter := particle.diameter * Curves.sample(_curves, "size", age, 1.0)
		var tint := _tint(age, 1.0)
		if diameter <= 0.0 or tint.a <= 0.0:
			continue
		var offset := particle.displacement(seconds) * motion
		if _force_x != null:
			offset.x = _force_x.sample(age).y * life_squared * _extent.x
		if _force_y != null:
			offset.y = _force_y.sample(age).y * life_squared * _extent.y
		var extent := Vector2.ONE * diameter
		draw_texture_rect(_stamp, Rect2(particle.origin + offset - extent * 0.5, extent), false, tint)
