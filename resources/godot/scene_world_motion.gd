extends RefCounted

const Geometry = preload("scene_world_geometry.gd")
const MAX_SLIDES := 16

var player_id := ""
var speed := 0.0
var center := Vector2.ZERO
var triggers: Dictionary[String, Geometry] = {}
var change_times: Array[float] = []
var _solids: Array[Geometry] = []
var _spawn := Vector2.ZERO
var _minimum := Vector2.ZERO
var _maximum := Vector2.ZERO


static func _select_mover(objects: Array, mover_id: String) -> Dictionary:
	var first := {}
	for entity: Dictionary in objects:
		if entity.get("speed", 0.0) <= 0.0 or entity.has("parentId") or entity.get("collision", "none") != "none":
			continue
		if mover_id.is_empty() or entity.id == mover_id:
			return entity
		if first.is_empty():
			first = entity
	return first


func _init(canvas: Vector2, objects: Array, mover_id: String = "") -> void:
	var player := _select_mover(objects, mover_id)
	player_id = player.get("id", "")
	speed = player.get("speed", 0.0)
	center = Vector2(player.get("worldX", player.get("x", 0.0)), player.get("worldY", player.get("y", 0.0)))
	_spawn = center
	var shape := Geometry.Shape.new(player)
	_minimum = shape.extent().min(canvas * 0.5)
	_maximum = canvas - _minimum
	for entity: Dictionary in objects:
		match entity.get("collision"):
			"solid":
				_solids.append(Geometry.new(shape, entity))
			"trigger":
				triggers[entity.triggerVariableId] = Geometry.new(shape, entity)


func inside_trigger(identity: String) -> bool:
	return not player_id.is_empty() and triggers.has(identity) and triggers[identity].contains(center)


func valid_center(point: Vector2) -> bool:
	if not point.is_finite() or point != point.clamp(_minimum.min(_spawn), _maximum.max(_spawn)):
		return false
	for area in _solids:
		if not area.contains(point):
			continue
		if not area.contains(_spawn):
			return false
		for normal in area.exit_normals(_spawn):
			if normal.project(point.x - _spawn.x, point.y - _spawn.y) < -Geometry.tolerance(point):
				return false
	return true


static func _record(events: Dictionary, time: float, identity: String, active: bool) -> void:
	time = clampf(snappedf(time, 1.0e-12), 0.0, 1.0)
	var batch: Dictionary = events.get_or_add(time, {})
	if batch.has(identity) and batch[identity] != active:
		batch.erase(identity)
	else:
		batch[identity] = active


func _cross_triggers(segment: Geometry.Segment, destination: Vector2, elapsed: float, events: Dictionary) -> void:
	if triggers.is_empty() or center == destination:
		return
	var path := Rect2(center, destination - center).abs()
	for identity: String in triggers:
		var area := triggers[identity]
		if not area.bounds.intersects(path, true):
			continue
		var crossing := area.sweep(segment, segment.fraction)
		if crossing == null:
			continue
		if not area.contains(center):
			_record(events, lerpf(elapsed, 1.0, crossing.arrival), identity, true)
		if not area.contains(destination):
			_record(events, lerpf(elapsed, 1.0, crossing.departure), identity, false)


func _clip_canvas(segment: Geometry.Segment, lower: Vector2, upper: Vector2) -> void:
	var target := segment.at(1.0)
	if target.x < lower.x:
		segment.block((lower.x - segment.start_x) / segment.travel_x, Geometry.Axis.new(1.0, 0.0))
	elif target.x > upper.x:
		segment.block((upper.x - segment.start_x) / segment.travel_x, Geometry.Axis.new(-1.0, 0.0))
	if target.y < lower.y:
		segment.block((lower.y - segment.start_y) / segment.travel_y, Geometry.Axis.new(0.0, 1.0))
	elif target.y > upper.y:
		segment.block((upper.y - segment.start_y) / segment.travel_y, Geometry.Axis.new(0.0, -1.0))


func _clip_solids(segment: Geometry.Segment) -> void:
	var path := Rect2(center, segment.at(segment.fraction) - center).abs()
	for wall in _solids:
		if not wall.bounds.intersects(path, true):
			continue
		if wall.contains(center):
			for normal in wall.exit_normals(center):
				segment.block(0.0, normal)
			if center != _spawn and wall.contains(_spawn):
				for normal in wall.exit_normals(_spawn):
					segment.block(0.0, normal)
			continue
		var crossing := wall.sweep(segment, 1.0)
		if crossing != null:
			for normal in crossing.normals:
				segment.block(crossing.arrival, normal)


func move(travel: Vector2) -> Array[Dictionary]:
	var writes: Array[Dictionary] = []
	change_times = []
	if player_id.is_empty() or not travel.is_finite() or travel == Vector2.ZERO:
		return writes
	var events := {}
	var elapsed := 0.0
	var segment := Geometry.Segment.new(center.x, center.y, travel.x, travel.y)
	var previous_contacts: Array[Geometry.Axis] = []
	for _step in MAX_SLIDES:
		var lower := _minimum.min(center)
		var upper := _maximum.max(center)
		_clip_canvas(segment, lower, upper)
		_clip_solids(segment)
		var destination := segment.at(segment.fraction).clamp(lower, upper)
		_cross_triggers(segment, destination, elapsed, events)
		center = destination
		elapsed = lerpf(elapsed, 1.0, segment.fraction)
		if segment.fraction * segment.length <= Geometry.CONTACT_EPSILON:
			segment.contacts.append_array(previous_contacts)
		previous_contacts = segment.contacts
		if not segment.slide():
			break
	var times := events.keys()
	times.sort()
	for time: float in times:
		if not events[time].is_empty():
			writes.append(events[time])
			change_times.append(time)
	return writes
