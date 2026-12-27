extends RefCounted

const ComponentEvent = preload("res://component_event.gd")
const ComponentValue = preload("res://component_value.gd")
const StoryState = preload("res://story_state.gd")
const Visuals = preload("res://story_visuals.gd")
const WATCH_INSTANCES := 48
const WATCH_FIELDS := 8
const WATCH_STRING := 64
const SAFE_INTEGER := 9007199254740991

var _host: Dictionary
var _state: StoryState
var _owners := {}
var _residents := []
var _scenes := {}
var _stage_objects := {}
var _visual_ids := {}
var _instances := {}
var _present := {}
var _timers := {}
var _resident_bindings := {}
var _story_bindings := {}
var _messages := []
var _delivered := 0
var _running := false
var changed := false
var _event_budget := 0
var _watch_switches := {}
var _timer_changed := false
var _mounts_changed := false


func setup(book: Dictionary, state: StoryState) -> void:
	_state = state
	_host = book.get("componentHost", {})
	_owners.clear()
	_residents.clear()
	_scenes.clear()
	_stage_objects.clear()
	_visual_ids.clear()
	_resident_bindings.clear()
	_story_bindings.clear()
	_clear_instances()
	_mounts_changed = false
	_running = false
	for owner: Dictionary in _host.get("instances", []):
		_owners[owner.id] = owner
		var bindings := _story_bindings if owner.has("target") else _resident_bindings
		for event: Dictionary in owner.events:
			if event.event == "message":
				bindings.get_or_add(event.message, []).append({"owner": owner, "event": event})
		if not owner.has("target"):
			_residents.append(owner)
		elif owner.target.kind == "scene":
			_scenes.get_or_add(owner.target.sceneId, []).append(owner)
		else:
			_stage_objects.get_or_add(owner.hostId, []).append(owner)
			if owner.target.kind == "visual":
				_visual_ids[owner.target.instanceId] = true


func _clear_instances() -> void:
	_mounts_changed = _mounts_changed or not _instances.is_empty()
	_timer_changed = false
	_watch_switches.clear()
	_instances.clear()
	_present.clear()
	_messages.clear()
	_timers.clear()


func _bind(owner: Dictionary) -> void:
	if owner.has("target"):
		_present.get_or_add(owner.hostId, []).append(owner)
	for event: Dictionary in owner.events:
		if event.event == "timer":
			_timers.get_or_add(owner.id, []).append(event)


func snapshot() -> Dictionary:
	return _instances.duplicate(true)


func restore(saved: Dictionary) -> void:
	_clear_instances()
	_running = not _host.is_empty()
	_instances = saved.duplicate(true)
	_mounts_changed = true
	for identity in _instances:
		_bind(_owners[identity])


func _enabled(owner: Dictionary) -> bool:
	return _instances.has(owner.id) and (not owner.has("activeId") or _state.variables[owner.activeId])


func watch_due(include_timers: bool) -> bool:
	if _mounts_changed or (include_timers and _timer_changed):
		return true
	for identity in _watch_switches:
		if _watch_switches[identity] != _state.variables[identity]:
			return true
	return false


func _watch_instance(owner: Dictionary, instance: Dictionary) -> Dictionary:
	var item := {"hostId": owner.hostId, "mountId": owner.id, "graphId": owner.graphId,
		"active": _enabled(owner), "state": {}, "timers": {}}
	if owner.has("activeId"):
		_watch_switches[owner.activeId] = item.active
	var inspected := 0
	for key in instance.state:
		if inspected == WATCH_FIELDS:
			item.clipped = true
			break
		inspected += 1
		var value: Variant = instance.state[key]
		if value is String:
			if value.length() > WATCH_STRING:
				item.clipped = true
				value = value.left(WATCH_STRING)
		elif not (value is bool or value is int or (value is float and is_finite(value))):
			item.clipped = true
			continue
		item.state[key] = value
	for key in instance.timers:
		if item.timers.size() == WATCH_FIELDS:
			item.clipped = true
			break
		var count: int = instance.timers[key].count
		item.timers[key] = clampi(count, 0, SAFE_INTEGER)
		if item.timers[key] != count:
			item.clipped = true
	return item


func watch() -> Dictionary:
	_mounts_changed = false
	_timer_changed = false
	_watch_switches.clear()
	var items := []
	for owner: Dictionary in _host.get("instances", []):
		if items.size() == WATCH_INSTANCES or items.size() == _instances.size():
			break
		if _instances.has(owner.id):
			items.append(_watch_instance(owner, _instances[owner.id]))
	return {"total": _instances.size(), "instances": items}


func _dispatch(owner: Dictionary, event: Dictionary, payload: Dictionary = {}) -> String:
	if not _enabled(owner):
		return ""
	_event_budget -= 1
	if _event_budget < 0:
		_messages.clear()
		return "组件事件超过本次执行预算。"
	var transaction := ComponentEvent.new()
	var problem := transaction.run(_host, _state, owner, _instances[owner.id], event,
		payload, _messages, int(_host.messageBudget) - _messages.size())
	if not problem.is_empty():
		_messages.clear()
		return "组件「%s」的事件「%s」执行失败（实例 %s），%s" % [owner.name, event.id, owner.id, problem]
	changed = changed or transaction.changed
	return ""


func _drain() -> String:
	var story_delivered := 0
	while not _messages.is_empty():
		var message: Dictionary = _messages.pop_front()
		if message.story:
			story_delivered += 1
		else:
			_delivered += 1
		if story_delivered > _host.messageBudget or _delivered > _host.messageBudget:
			_messages.clear()
			return "组件消息连锁超过 %d 条，请检查循环发送。" % _host.messageBudget
		var bindings := _story_bindings if message.story else _resident_bindings
		for target: Dictionary in bindings.get(message.payload.messageName, []):
			var problem := _dispatch(target.owner, target.event, message.payload)
			if not problem.is_empty():
				return problem
	return ""


func _lifecycle(owners: Array, kind: String) -> String:
	for owner: Dictionary in owners:
		for event: Dictionary in owner.events:
			if event.event == kind:
				var problem := _dispatch(owner, event)
				if not problem.is_empty():
					return problem
	return _drain()


func _enter(owners: Array) -> String:
	if owners.is_empty():
		return ""
	for owner: Dictionary in owners:
		for key: String in owner.types:
			var issue := ComponentValue.state_problem(owner, key, owner.state.get(key))
			if not issue.is_empty():
				return "组件「%s」的初始状态「%s」%s" % [owner.name, key, issue]
	_mounts_changed = true
	for owner: Dictionary in owners:
		var timers := {}
		for event: Dictionary in owner.events:
			if event.event == "timer":
				timers[event.id] = {"elapsed": 0.0, "count": 0}
		_instances[owner.id] = {"state": owner.state.duplicate(true), "timers": timers}
		_bind(owner)
	return _lifecycle(owners, "show")


func _leave(owners: Array) -> String:
	if owners.is_empty():
		return ""
	_mounts_changed = true
	var problem := _lifecycle(owners, "hide")
	for owner: Dictionary in owners:
		_instances.erase(owner.id)
		_timers.erase(owner.id)
		_present.erase(owner.hostId)
	return problem


func enter_scene(scene_id: String) -> String:
	changed = false
	if not _running or _scenes.is_empty():
		return ""
	var leaving := []
	for owners: Array in _present.values():
		if owners[0].target.kind == "scene":
			if owners[0].target.sceneId == scene_id:
				return ""
			leaving.append_array(owners)
	var problem := _leave(leaving)
	if not problem.is_empty():
		return problem
	return _enter(_scenes.get(scene_id, []))


func _on_stage(target: Dictionary, actors: Dictionary, visuals: Dictionary) -> bool:
	match target.kind:
		"actor": return actors.get(target.stageId, {}).get("characterId") == target.characterId
		"visual": return visuals.has(target.instanceId)
	return false


func sync_stage(actors: Dictionary, clips: Array) -> String:
	changed = false
	if not _running or _stage_objects.is_empty():
		return ""
	var visuals := Visuals.active_ids(clips) if not _visual_ids.is_empty() else {}
	var leaving := []
	for owners: Array in _present.values():
		var target: Dictionary = owners[0].target
		if target.kind != "scene" and not _on_stage(target, actors, visuals):
			leaving.append_array(owners)
	var problem := _leave(leaving)
	if not problem.is_empty():
		return problem
	for host_id in _stage_objects:
		if _present.has(host_id):
			continue
		var owners: Array = _stage_objects[host_id]
		if _on_stage(owners[0].target, actors, visuals):
			problem = _enter(owners)
			if not problem.is_empty():
				return problem
	return ""


func has_story_objects() -> bool:
	return not _scenes.is_empty() or not _stage_objects.is_empty()


func has_line_exit_events(actors: Dictionary, clips: Array) -> bool:
	if _stage_objects.is_empty():
		return false
	for owners: Array in _present.values():
		var target: Dictionary = owners[0].target
		match target.kind:
			"actor":
				if actors.get(target.stageId, {}).get("lifetime") != "line":
					continue
			"visual":
				if not clips.any(func(item: Dictionary) -> bool:
					return item.object.instanceId == target.instanceId and item.object.get("lifetime") == "line" and not item.has("exiting")):
					continue
			_: continue
		for owner: Dictionary in owners:
			for event: Dictionary in owner.events:
				if event.event == "hide":
					return true
	return false


func finish_story() -> String:
	changed = false
	var leaving := []
	for owners: Array in _present.values():
		leaving.append_array(owners)
	return _leave(leaving)


func start() -> String:
	if _running or _host.is_empty():
		return ""
	_running = true
	begin_tick()
	return _enter(_residents)


func stop() -> String:
	if not _running:
		return ""
	_running = false
	begin_tick()
	var problem := finish_story()
	if problem.is_empty():
		problem = _lifecycle(_residents, "hide")
	_clear_instances()
	return problem


func begin_tick() -> void:
	changed = false
	_delivered = 0
	_event_budget = int(_host.get("timerBudget", 0))


func next_interval(clips: Array = []) -> float:
	var left := INF
	if not _visual_ids.is_empty():
		left = Visuals.until_expiry(clips, _visual_ids)
	for identity in _timers:
		if not _enabled(_owners[identity]):
			continue
		for event: Dictionary in _timers[identity]:
			var timer: Dictionary = _instances[identity].timers[event.id]
			left = minf(left, (timer.count + 1) * event.interval - timer.elapsed)
	return left


func tick(seconds: float) -> String:
	changed = false
	if not _running or _timers.is_empty() or seconds == 0.0:
		return ""
	if not is_finite(seconds) or seconds < 0.0:
		return "组件计时增量必须为非负有限秒数。"
	var pending := []
	for identity in _timers:
		var owner: Dictionary = _owners[identity]
		if not _enabled(owner):
			continue
		for event: Dictionary in _timers[identity]:
			var timer: Dictionary = _instances[identity].timers[event.id]
			var elapsed := float(timer.elapsed) + seconds
			var intervals := (elapsed + 1e-9) / float(event.interval)
			if not is_finite(intervals) or intervals >= SAFE_INTEGER + 1:
				return "组件「%s」的定时事件「%s」累计次数超出有效范围。" % [owner.name, event.id]
			timer.elapsed = elapsed
			var due := floori(intervals)
			if due > timer.count:
				if pending.size() >= _host.timerBudget:
					return "组件定时事件超过本次执行预算。"
				timer.count = due
				_timer_changed = true
				pending.append({"owner": owner, "event": event, "data": timer.duplicate()})
	for delivery: Dictionary in pending:
		var problem := _dispatch(delivery.owner, delivery.event, delivery.data)
		if problem.is_empty():
			problem = _drain()
		if not problem.is_empty():
			return problem
	return ""
