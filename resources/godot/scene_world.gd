extends RefCounted

signal changed

const Motion = preload("scene_world_motion.gd")
const SceneInput = preload("scene_world_input.gd")
const TRIGGER_TIME_STEP := 1.0e-12

var _scenes: Dictionary = {}
var _scene_inputs: Dictionary = {}
var _canvas := Vector2.ZERO
var _scene_id := ""
var _motion: Motion
var _motions: Array[Motion] = []
var _occupancy: Dictionary[String, int] = {}
var _trigger_ids: Dictionary[String, String] = {}
var _exploration_scenes: Dictionary[String, bool] = {}
var _input := SceneInput.new()
var _pressed := {}
var _enabled := false
var _focused := true


func setup(book: Dictionary) -> void:
	_scenes = book.get("sceneObjects", {})
	_scene_inputs = book.get("sceneInput", {})
	_exploration_scenes.clear()
	for identity: String in book.get("explorationScenes", []):
		_exploration_scenes[identity] = true
	_canvas = Vector2(book.get("width", 0), book.get("height", 0))
	set_enabled(false)
	_load_scene("")


func enter(scene_id: String) -> Dictionary:
	if _scene_id == scene_id:
		return {}
	var writes := {}
	for identity: String in _occupancy:
		if _occupancy[identity] > 0:
			writes[identity] = false
	_load_scene(scene_id)
	writes.merge(active_switches(), true)
	return writes


func current_scene() -> String:
	return _scene_id


func dialogue_movement() -> bool:
	return not _exploration_scenes.has(_scene_id)


func entered_exit(exits: Array, changes: Dictionary) -> Dictionary:
	for route: Dictionary in exits:
		if changes.get(_trigger_ids.get(route.objectId, ""), false):
			return route
	return {}


func active_switches() -> Dictionary:
	var switches := {}
	for identity: String in _occupancy:
		switches[identity] = _occupancy[identity] > 0
	return switches


static func _moving_objects(objects: Array) -> Array[Dictionary]:
	var movers: Array[Dictionary] = []
	for entity: Dictionary in objects:
		if entity.get("speed", 0.0) > 0.0 and not entity.has("parentId") and entity.get("collision", "none") == "none":
			movers.append(entity)
	return movers


static func _create_motions(canvas: Vector2, objects: Array, movers: Array[Dictionary]) -> Array[Motion]:
	var motions: Array[Motion] = []
	for mover in movers:
		motions.append(Motion.new(canvas, objects, mover.id))
	return motions


func _load_scene(scene_id: String, saved: Dictionary = {}) -> void:
	var objects: Array = _scenes.get(scene_id, [])
	var movers := _moving_objects(objects)
	var motions := _create_motions(_canvas, objects, movers)
	if not saved.is_empty() and (objects.is_empty() or not _restore_positions(motions, saved)):
		return
	clear_input()
	_scene_id = scene_id
	_input.configure(_scene_inputs.get(scene_id, {}), movers)
	_motions = motions
	_occupancy.clear()
	_trigger_ids.clear()
	for object: Dictionary in objects:
		if object.get("collision") == "trigger" and object.has("id"):
			_trigger_ids[object.id] = object.triggerVariableId
	if objects.is_empty() and _motion == null:
		return
	_motion = null
	if not objects.is_empty():
		_motion = Motion.new(_canvas, objects) if _motions.is_empty() else _motions[0]
		for identity: String in _motion.triggers:
			_occupancy[identity] = 0
			for motion in _motions:
				if motion.inside_trigger(identity):
					_occupancy[identity] += 1
	changed.emit()


func set_enabled(enabled: bool) -> void:
	if _enabled == enabled:
		return
	_enabled = enabled
	if not enabled:
		clear_input()


func set_focused(focused: bool) -> void:
	_focused = focused
	if not focused:
		clear_input()


func clear_input() -> void:
	_pressed.clear()
	_input.clear()


func movement_enabled() -> bool:
	return _enabled and _motion != null and not _motion.player_id.is_empty()


func can_control() -> bool:
	return _focused and movement_enabled()


func pointer_mode() -> String:
	return _input.pointer_mode


func set_pointer(direction: Vector2) -> void:
	if can_control() and pointer_mode() != "off" and direction.is_finite():
		_input.pointer = direction.limit_length()
	else:
		_input.pointer = Vector2.ZERO


func handle_key(event: InputEventKey) -> bool:
	if _motion == null or _motion.player_id.is_empty():
		return false
	var key := event.keycode if event.keycode != KEY_NONE else event.physical_keycode
	if not _input.accepts_key(key):
		return false
	if not event.pressed:
		return _pressed.erase(key)
	if event.ctrl_pressed or event.meta_pressed or event.alt_pressed or event.shift_pressed:
		return false
	if _enabled and _focused and not event.echo:
		_pressed[key] = true
	return true


func handle_gamepad(event: InputEvent) -> bool:
	return can_control() and _input.handle_gamepad(event)


func disconnect_gamepad(device: int) -> void:
	_input.disconnect_gamepad(device)


func tick(delta: float, exits: Array = []) -> Array[Dictionary]:
	if not can_control() or delta <= 0.0 or not is_finite(delta):
		return []
	var moved := false
	var origins: Dictionary[Motion, Vector2] = {}
	var events: Dictionary[float, Dictionary] = {}
	for motion in _motions:
		var direction := _input.direction(_pressed, motion.player_id)
		if direction == Vector2.ZERO:
			continue
		var start := motion.center
		if not exits.is_empty():
			origins[motion] = start
		var batches := motion.move(direction * motion.speed * delta)
		if motion.center != start:
			moved = true
		for index in batches.size():
			var time := snappedf(motion.change_times[index], TRIGGER_TIME_STEP)
			var changes: Dictionary = events.get_or_add(time, {})
			for identity: String in batches[index]:
				var amount := 1 if batches[index][identity] else -1
				changes[identity] = changes.get(identity, 0) + amount
	var writes := _merge_changes(events, exits, origins, delta)
	if moved:
		changed.emit()
	return writes


func _merge_changes(events: Dictionary, exits: Array, origins: Dictionary[Motion, Vector2], delta: float) -> Array[Dictionary]:
	var writes: Array[Dictionary] = []
	if events.is_empty():
		return writes
	var times := events.keys()
	times.sort()
	for index in times.size():
		var time: float = times[index]
		var changes: Dictionary = events[time]
		var batch := {}
		for identity: String in changes:
			var occupied := _occupancy[identity] > 0
			_occupancy[identity] += changes[identity]
			if occupied != (_occupancy[identity] > 0):
				batch[identity] = not occupied
		if not batch.is_empty():
			writes.append(batch)
			if index + 1 < times.size() and not entered_exit(exits, batch).is_empty():
				var duration := delta * lerpf(time, times[index + 1], 0.5)
				for motion: Motion in origins:
					motion.center = origins[motion]
					motion.move(_input.direction(_pressed, motion.player_id) * motion.speed * duration)
				break
	return writes


func snapshot() -> Dictionary:
	if _motion == null:
		return {}
	if _motion.player_id.is_empty():
		return {"sceneId": _scene_id}
	var saved := {"sceneId": _scene_id, "playerId": _motion.player_id, "x": _motion.center.x, "y": _motion.center.y}
	if _motions.size() > 1:
		var movers: Array[Dictionary] = []
		for motion in _motions:
			movers.append({"id": motion.player_id, "x": motion.center.x, "y": motion.center.y})
		saved.movers = movers
	return saved


func restore(saved: Dictionary) -> void:
	var scene_id: Variant = saved.get("sceneId", "")
	if scene_id is String:
		_load_scene(scene_id, saved)


static func valid_snapshot(book: Dictionary, scene_id: String, saved: Variant) -> bool:
	if not saved is Dictionary:
		return false
	var objects: Array = book.get("sceneObjects", {}).get(scene_id, [])
	if objects.is_empty():
		return saved.is_empty()
	if not saved.get("sceneId") is String or saved.sceneId != scene_id:
		return false
	var motions := _create_motions(Vector2(book.width, book.height), objects, _moving_objects(objects))
	return _restore_positions(motions, saved)


static func _restore_positions(motions: Array[Motion], saved: Dictionary) -> bool:
	if motions.is_empty():
		return saved.size() == 1
	if not saved.get("playerId") is String or saved.playerId != motions[0].player_id or not _has_coordinates(saved):
		return false
	var positions: Array = [saved]
	if motions.size() == 1:
		if saved.size() != 4:
			return false
	else:
		if saved.size() != 5 or not saved.get("movers") is Array or saved.movers.size() != motions.size():
			return false
		positions = saved.movers
		for index in motions.size():
			var entry: Variant = positions[index]
			if not entry is Dictionary or entry.size() != 3 or not entry.get("id") is String:
				return false
			if entry.id != motions[index].player_id or not _has_coordinates(entry):
				return false
		if positions[0].x != saved.x or positions[0].y != saved.y:
			return false
	for index in motions.size():
		var point := Vector2(positions[index].x, positions[index].y)
		if not motions[index].valid_center(point):
			return false
		motions[index].center = point
	return true


static func _has_coordinates(saved: Dictionary) -> bool:
	for key in ["x", "y"]:
		if not (saved.get(key) is float or saved.get(key) is int) or not is_finite(saved[key]):
			return false
	return true
