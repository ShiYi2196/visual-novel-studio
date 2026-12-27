extends Control

signal camera_changed(camera_transform: Transform2D)

const Assets = preload("stage_assets.gd")
const Backdrop = preload("stage_backdrop.gd")
const Portrait = preload("stage_portrait.gd")
const SceneLayer = preload("scene_world_layer.gd")
const SceneWorld = preload("scene_world.gd")
const SCENE_OBJECTS := &"scene_objects"

var _assets: Assets
var _background := Backdrop.new()
var _scene_layer: SceneLayer
var _cast := Control.new()
var _portraits := {}


func _init(canvas: Vector2, assets: Assets) -> void:
	_assets = assets
	size = canvas
	pivot_offset = canvas * 0.5
	mouse_filter = MOUSE_FILTER_IGNORE
	for child in [_background, _cast]:
		child.size = canvas
		child.mouse_filter = MOUSE_FILTER_IGNORE
		add_child(child)


func _notification(what: int) -> void:
	if what == NOTIFICATION_LOCAL_TRANSFORM_CHANGED:
		camera_changed.emit(get_transform())


func actor_bounds(identifier: String, to_view: Transform2D, view: Vector2) -> Rect2:
	var portrait: Portrait = _portraits.get(identifier)
	return portrait.projected_bounds(to_view, view) if portrait != null else Rect2()


func scene_object_bounds(scene_id: String, entity_id: String, to_view: Transform2D, view: Vector2) -> Rect2:
	if _scene_layer == null or _scene_layer.scene_id != scene_id:
		return Rect2()
	return _scene_layer.object_bounds(entity_id, to_view, view)


func show_scene_world(saved: Dictionary) -> Array[String]:
	var scene_id: String = saved.get("sceneId", "")
	if _scene_layer != null and _scene_layer.scene_id != scene_id:
		remove_child(_scene_layer)
		_scene_layer.queue_free()
		_scene_layer = null
	if _scene_layer == null:
		var objects: Array = _assets.get_meta(SCENE_OBJECTS, {}).get(scene_id, [])
		if objects.is_empty():
			return []
		_scene_layer = SceneLayer.new(scene_id, objects, _assets)
		_scene_layer.size = size
		add_child(_scene_layer)
		move_child(_scene_layer, _cast.get_index())
	_scene_layer.update_position(saved)
	return _scene_layer.missing


func _remove(identifier: String) -> void:
	var portrait: Portrait = _portraits.get(identifier)
	if portrait != null:
		_portraits.erase(identifier)
		_cast.remove_child(portrait)
		portrait.queue_free()


func _image(identifier: String, missing: Array[String]) -> Texture2D:
	if identifier.is_empty():
		return null
	var texture := _assets.image(identifier)
	if texture == null and identifier not in missing:
		missing.append(identifier)
	return texture


func _portrait_image(actor: Portrait, identifier: String, missing: Array[String]) -> Texture2D:
	if identifier.is_empty():
		return null
	var texture := actor.bound_texture(identifier) if actor != null else null
	if texture == null:
		texture = _assets.portrait(identifier)
	if texture == null and identifier not in missing:
		missing.append(identifier)
	return texture


func _update_actor(scene: Dictionary, identifier: String, missing: Array[String]) -> bool:
	var pose: Dictionary = scene.actors.get(identifier, scene.departing.get(identifier, {}))
	if pose.is_empty():
		_remove(identifier)
		return false
	var actor: Portrait = _portraits.get(identifier)
	var texture := _portrait_image(actor, pose.assetId, missing)
	if texture == null:
		_remove(identifier)
		return false
	var reorder := actor == null or actor.layer != int(pose.layer)
	if actor == null:
		actor = Portrait.new(size)
		_cast.add_child(actor)
		_portraits[identifier] = actor
	var previous: Dictionary = pose.get("previous", {})
	actor.apply(pose, texture, _portrait_image(actor, previous.get("assetId", ""), missing))
	return reorder


func present(scene: Dictionary, change: Dictionary = {}) -> Array[String]:
	var missing: Array[String] = []
	if scene.get("sceneWorld") is Dictionary and scene.sceneWorld.get("sceneId") is String:
		var book := {"sceneObjects": _assets.get_meta(SCENE_OBJECTS, {}), "width": size.x, "height": size.y}
		if SceneWorld.valid_snapshot(book, scene.sceneWorld.sceneId, scene.sceneWorld):
			missing.append_array(show_scene_world(scene.sceneWorld))
	var reorder := false
	match change.get("kind", ""):
		"camera", "shake":
			_aim(scene.camera, scene.shake)
		"cast":
			for identifier: String in change.ids:
				if _update_actor(scene, identifier, missing):
					reorder = true
		"show", "hide", "animate", "playActorMotion":
			reorder = _update_actor(scene, change.id, missing)
		_:
			var backdrop: Dictionary = scene.get("backdrop", {})
			_background.replace(_image(scene.background, missing), _image(backdrop.get("from", ""), missing), backdrop)
			for identifier in _portraits.keys():
				if not scene.actors.has(identifier) and not scene.departing.has(identifier):
					_remove(identifier)
			for group in [scene.actors, scene.departing]:
				for identifier in group:
					if _update_actor(scene, identifier, missing):
						reorder = true
			_aim(scene.camera, scene.shake)
	if reorder and _cast.get_child_count() > 1:
		_sort_cast()
	return missing


func _sort_cast() -> void:
	var order := _cast.get_children()
	order.sort_custom(_behind)
	for index in order.size():
		if order[index].get_index() != index:
			_cast.move_child(order[index], index)


func sample(scene: Dictionary, changes: Dictionary) -> void:
	if changes.view:
		_aim(scene.camera, scene.shake)
	if changes.backdrop:
		_background.sample(scene.get("backdrop", {}))
	for identifier in changes.ids:
		var portrait: Portrait = _portraits.get(identifier)
		if portrait == null:
			continue
		var pose: Dictionary = scene.actors.get(identifier, scene.departing.get(identifier, {}))
		if pose.is_empty():
			_remove(identifier)
		else:
			portrait.sample(pose)


func _behind(first: Portrait, second: Portrait) -> bool:
	if first.layer == second.layer:
		return first.get_index() < second.get_index()
	return first.layer < second.layer


func _aim(camera: Dictionary, shake: Vector2) -> void:
	position = Vector2(camera.x, camera.y) * size + shake
	scale = Vector2.ONE * maxf(0.0001, camera.zoom)
	rotation_degrees = camera.rotation
