extends RefCounted

const Visuals = preload("res://story_visuals.gd")

var instance := 0
var remaining := 0.0
var statuses: Array = []
var available: Array = []
var _entered_frame := -1
var _hotspots: Array = []
var _bindings: Array[int] = []
var _areas := {}


func begin(node: Dictionary, actors: Dictionary, matches: Callable) -> void:
	restore(node, {"statuses": _conditions(node, actors, matches), "remaining": node.timeoutSeconds})


func _conditions(node: Dictionary, actors: Dictionary, matches: Callable) -> Array:
	var visible := {}
	for actor in actors.values():
		visible[actor.characterId] = true
	var results := []
	for hotspot in node.hotspots:
		var status := "available"
		if not matches.call(hotspot.get("condition", {})):
			status = "condition"
		elif hotspot.has("characterId") and not visible.has(hotspot.characterId):
			status = "character"
		results.append({"id": hotspot.id, "status": status})
	return results


func refresh_conditions(node: Dictionary, actors: Dictionary, matches: Callable) -> bool:
	var results := _conditions(node, actors, matches)
	for index in results.size():
		var previous: String = statuses[index].status
		if results[index].status == ("available" if previous == "object" else previous):
			continue
		var entered := _entered_frame
		restore(node, {"statuses": results, "remaining": remaining})
		_entered_frame = entered
		return true
	return false


func restore(node: Dictionary, saved: Dictionary) -> void:
	instance += 1
	_entered_frame = Engine.get_process_frames()
	remaining = saved.remaining
	statuses = saved.statuses
	_hotspots = node.hotspots
	_bindings.clear()
	_areas.clear()
	for index in statuses.size():
		if statuses[index].status in ["available", "object"] and _hotspots[index].has("objectTarget"):
			_bindings.append(index)
	_collect()


func _collect() -> void:
	available = []
	for index in statuses.size():
		if statuses[index].status != "available":
			continue
		var hotspot: Dictionary = _hotspots[index]
		if _areas.has(index):
			hotspot = hotspot.duplicate()
			hotspot.objectArea = _areas[index]
		available.append(hotspot)


func refresh(actors: Dictionary, clips: Array, project_area: Callable) -> bool:
	if _bindings.is_empty():
		return false
	var visuals := Visuals.active_ids(clips)
	var areas := {}
	var results := statuses
	for index in _bindings:
		var hotspot: Dictionary = _hotspots[index]
		var target: Dictionary = hotspot.objectTarget
		var present := false
		match target.kind:
			"actor":
				var pose: Dictionary = actors.get(hotspot.objectId, {})
				present = pose.get("characterId") == target.characterId
			"visual": present = visuals.has(target.instanceId)
			"scene": present = project_area.is_valid()
		if present and project_area.is_valid():
			var area: Rect2 = project_area.call(hotspot)
			present = area.has_area()
			if present:
				areas[index] = area
		var status := "available" if present else "object"
		if statuses[index].status != status:
			if is_same(results, statuses):
				results = statuses.duplicate()
			results[index] = {"id": hotspot.id, "status": status}
	if is_same(results, statuses) and areas == _areas:
		return false
	statuses = results
	_areas = areas
	_collect()
	return true


func snapshot() -> Dictionary:
	return {"statuses": statuses, "remaining": remaining}


func until_timeout() -> float:
	return remaining if remaining > 0.0 and _entered_frame != Engine.get_process_frames() else INF


func tick(delta: float) -> bool:
	if until_timeout() == INF:
		return false
	remaining = maxf(0.0, remaining - delta)
	return remaining <= 0.000000000001


func pick(node: Dictionary, port: String, serial: int) -> Variant:
	if serial != instance:
		return null
	if port == "cancel":
		return node.get("cancel", "")
	for hotspot in available:
		if hotspot.id == port:
			return hotspot.target
	return null
