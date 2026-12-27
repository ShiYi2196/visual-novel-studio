extends Control

const Assets = preload("stage_assets.gd")
const StageProjection = preload("stage_projection.gd")

class Item:
	var area: Rect2
	var pose: Transform2D
	var offset: Vector2
	var color: Color
	var texture: Texture2D


class MovingGroup:
	var center: Vector2
	var items: Array[Item] = []


var scene_id: String
var missing: Array[String] = []
var _items: Array[Item] = []
var _items_by_id: Dictionary[String, Item] = {}
var _groups: Dictionary[String, MovingGroup] = {}


func _init(identity: String, objects: Array, assets: Assets) -> void:
	scene_id = identity
	mouse_filter = MOUSE_FILTER_IGNORE
	_group_objects(objects)
	var order := range(objects.size())
	order.sort_custom(func(first: int, second: int) -> bool:
		if objects[first].layer == objects[second].layer:
			return first < second
		return objects[first].layer < objects[second].layer
	)
	for index: int in order:
		var entity: Dictionary = objects[index]
		var item := Item.new()
		var extent := Vector2(entity.width, entity.height)
		var center := Vector2(entity.worldX, entity.worldY)
		var angle := deg_to_rad(entity.get("worldRotation", 0.0))
		var world_scale: float = entity.get("worldScale", 1.0)
		item.area = Rect2(-extent * 0.5, extent)
		item.pose = Transform2D(angle, Vector2.ONE * world_scale, 0.0, center)
		var group: MovingGroup = _groups.get(entity.id)
		if group != null:
			item.offset = center - group.center
			group.items.append(item)
		item.color = Color.from_string(entity.color, Color.WHITE)
		var asset_id: String = entity.get("assetId", "")
		if not asset_id.is_empty():
			item.texture = assets.image(asset_id)
			if item.texture == null and asset_id not in missing:
				missing.append(asset_id)
		_items.append(item)
		_items_by_id[entity.id] = item


func object_bounds(identifier: String, to_view: Transform2D, view: Vector2) -> Rect2:
	var item: Item = _items_by_id.get(identifier)
	if item == null or not is_visible_in_tree():
		return Rect2()
	return StageProjection.clipped_bounds(to_view * get_global_transform() * item.pose, item.area, view)


func _group_objects(objects: Array) -> void:
	var children := {}
	var pending: Array[String] = []
	for entity: Dictionary in objects:
		if entity.has("parentId"):
			var siblings: Array = children.get_or_add(entity.parentId, [])
			siblings.append(entity.id)
		elif entity.get("speed", 0.0) > 0.0 and entity.get("collision", "none") == "none":
			var group := MovingGroup.new()
			group.center = Vector2(entity.worldX, entity.worldY)
			_groups[entity.id] = group
			pending.append(entity.id)
	while not pending.is_empty():
		var identity: String = pending.pop_back()
		for child: String in children.get(identity, []):
			if not _groups.has(child):
				_groups[child] = _groups[identity]
				pending.append(child)


func update_position(saved: Dictionary) -> void:
	if saved.has("movers"):
		for mover: Dictionary in saved.movers:
			_move_group(mover.id, Vector2(mover.x, mover.y))
	elif saved.has("playerId"):
		_move_group(saved.playerId, Vector2(saved.x, saved.y))


func _move_group(identity: String, center: Vector2) -> void:
	var group := _groups[identity]
	if group.center == center:
		return
	group.center = center
	for item in group.items:
		item.pose.origin = center + item.offset
	queue_redraw()


func _draw() -> void:
	for item in _items:
		draw_set_transform_matrix(item.pose)
		if item.texture == null:
			draw_rect(item.area, item.color)
		else:
			draw_texture_rect(item.texture, item.area, false)
