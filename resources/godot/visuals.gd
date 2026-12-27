extends Control

const Clip = preload("visual_clip.gd")
const Curves = preload("visual_curves.gd")
const StageProjection = preload("stage_projection.gd")
const MAX_OBJECTS := 128
const MAX_FROZEN := 8
const MAX_NODES := 4096
const MAX_TREE_NODES := 256
const MAX_DEPTH := 16
const MAX_PARTICLES := 16384
const MAX_SURFACE_PIXELS := 16 * 1024 * 1024

var _assets: RefCounted
var _clips := {}
var _roots := {}
var _tracked := {}
var _camera := Transform2D.IDENTITY


func setup(canvas: Vector2, assets: RefCounted, tracked: Dictionary = {}) -> void:
	clear()
	_tracked = tracked
	_camera = Transform2D.IDENTITY
	size = canvas
	mouse_filter = MOUSE_FILTER_IGNORE
	clip_contents = true
	_assets = assets


static func tracked_objects(nodes: Dictionary) -> Dictionary:
	var tracked := {}
	for node: Dictionary in nodes.values():
		if node.get("kind") != "interaction":
			continue
		for hotspot: Dictionary in node.hotspots:
			var target: Dictionary = hotspot.get("objectTarget", {})
			if target.get("kind") == "visual":
				tracked[target.instanceId] = true
	return tracked


func set_camera(camera_transform: Transform2D) -> void:
	_camera = camera_transform
	for clip: Clip in _clips.values():
		var anchor := clip.get_parent() as Node2D
		if anchor != null:
			anchor.transform = _camera


func object_bounds(identifier: String, to_view: Transform2D, view: Vector2) -> Rect2:
	var clip: Clip = _roots.get(identifier)
	if clip == null:
		return Rect2()
	return StageProjection.project(clip, Rect2(Vector2.ZERO, clip.size), to_view, view)


func clear() -> void:
	for clip: Clip in _clips.values():
		_dispose(clip)
	_clips.clear()
	_roots.clear()


func _root_layer(clip: Clip) -> Node:
	return clip if clip.get_parent() == self else clip.get_parent()


func _dispose(clip: Clip) -> void:
	clip.silence()
	var layer := _root_layer(clip)
	remove_child(layer)
	layer.queue_free()


func _fits(object: Dictionary, canvas: Vector2, budget: Dictionary, depth: int) -> bool:
	if depth > MAX_DEPTH or budget.nodes <= 0:
		return false
	budget.nodes -= 1
	var extent := canvas * Vector2(object.get("width", 1.0), object.get("height", 1.0))
	if not extent.is_finite() or extent.x <= 0.0 or extent.y <= 0.0:
		return false
	if object.get("content") == "particles":
		var emitter: Dictionary = object.get("glyphParticles", object.get("particles", {}))
		var count := int(emitter.get("count", 0))
		if count < 1 or count > 4096 or count > budget.particles:
			return false
		budget.particles -= count
	for child: Dictionary in object.get("children", []):
		if not _fits(child, extent, budget, depth + 1):
			return false
	return true


func _build(parent: Node, canvas: Vector2, object: Dictionary) -> Clip:
	var extent := canvas * Vector2(object.get("width", 1.0), object.get("height", 1.0))
	var clip := Clip.new()
	parent.add_child(clip)
	clip.setup(object, canvas, extent, _assets)
	if object.get("content") == "group":
		for child: Dictionary in Curves.ordered(object.get("children", []), "layer"):
			clip.add_layer(_build(clip.surface, extent, child))
	return clip


func _acquire(serial: int, object: Dictionary, nodes: int, particles: int) -> Clip:
	var clip: Clip = _clips.get(serial)
	if clip != null and clip.object == object:
		return clip if clip.node_count <= nodes and clip.particle_count <= particles else null
	var limit := mini(nodes, MAX_TREE_NODES)
	var budget := {"nodes": limit, "particles": particles}
	if not _fits(object, size, budget, 0):
		return null
	var parent: Node = self
	if _tracked.has(object.get("instanceId")):
		var anchor := Node2D.new()
		anchor.transform = _camera
		add_child(anchor)
		parent = anchor
	clip = _build(parent, size, object.duplicate(true))
	clip.node_count = limit - int(budget.nodes)
	clip.particle_count = particles - int(budget.particles)
	return clip


func present(items: Array, mix: float = -1.0) -> Array[String]:
	var missing: Array[String] = []
	var active := {}
	var instances := {}
	var order := []
	var pixels := 0.0
	var nodes := MAX_NODES
	var particles := MAX_PARTICLES
	_roots.clear()
	for item: Dictionary in items:
		if nodes <= 0:
			break
		var serial := int(item.serial)
		if active.has(serial):
			continue
		var object: Dictionary = item.object
		var identifier: Variant = object.get("instanceId", serial)
		if not instances.has(identifier) and instances.size() >= MAX_OBJECTS:
			continue
		var instance: Dictionary = instances.get(identifier, {"current": false, "frozen": 0})
		var frozen: bool = item.get("frozen", false)
		if (frozen and instance.frozen >= MAX_FROZEN) or (not frozen and instance.current):
			continue
		var clip := _acquire(serial, object, nodes, particles)
		if clip == null:
			continue
		nodes -= clip.node_count
		particles -= clip.particle_count
		pixels += clip.surface_pixels
		active[serial] = clip
		if frozen:
			instance.frozen += 1
		else:
			instance.current = true
			if object.has("instanceId") and not item.get("exiting", false):
				_roots[identifier] = clip
		instances[identifier] = instance
		var sort_layer: float = item.layer if item.get("layer") != null else object.get("layer", 0)
		order.append({"layer": sort_layer, "clip": clip, "item": item})
	for serial in _clips:
		if active.get(serial) != _clips[serial]:
			_dispose(_clips[serial])
	_clips = active
	var resolution := sqrt(MAX_SURFACE_PIXELS / maxf(pixels, MAX_SURFACE_PIXELS))
	var index := 0
	for entry: Dictionary in Curves.ordered(order, "layer"):
		var clip: Clip = entry.clip
		var layer := _root_layer(clip)
		if layer.get_index() != index:
			move_child(layer, index)
		var item: Dictionary = entry.item
		var gain := -1.0 if item.get("frozen", false) or item.get("exiting", false) else mix
		clip.present(item.elapsed, resolution, item.get("skipEnter", false), item.get("opacity", 1.0), item.get("offsetX", 0.0), gain)
		for asset_id: String in clip.missing:
			if not missing.has(asset_id):
				missing.append(asset_id)
		index += 1
	return missing
