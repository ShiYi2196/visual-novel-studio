extends RefCounted

const EPSILON := 0.000000000001
const MAX_CUES := 1024

var _clock := 0.0
var _order := 0
var _scope := 0
var _queue: Array = []
var _line_count := 0


func reset() -> void:
	_clock = 0.0
	_order = 0
	_scope = 0
	_queue = []
	_line_count = 0


func snapshot() -> Dictionary:
	return {"clock": _clock, "order": _order, "scope": _scope, "lineCount": _line_count, "queue": _queue.duplicate()}


func restore(state: Dictionary) -> void:
	_clock = state.clock
	_order = state.order
	_scope = state.scope
	_line_count = state.lineCount
	_queue = state.queue.duplicate()


func cancel(owner: String) -> void:
	if owner.is_empty() and not has_line():
		return
	for index in range(_queue.size() - 1, -1, -1):
		if _queue[index].owner == owner:
			_queue.remove_at(index)
	if owner.is_empty():
		_line_count = 0


func _local_action(action: Dictionary, instances: Dictionary) -> Dictionary:
	if action.kind not in ["visual", "hideVisual", "audioClip"]:
		return action
	var category := "audio:" if action.kind == "audioClip" else "visual:"
	var key: String = category + action.instanceId
	if not instances.has(key):
		instances[key] = "@motion:%d:%d" % [_scope, instances.size()]
	return action.merged({"instanceId": instances[key]}, true)


func _later(left: Dictionary, right: Dictionary) -> bool:
	return left.order > right.order if left.at == right.at else left.at > right.at


func schedule(cues: Array, owner: String = "", delay: float = 0.0) -> bool:
	if _queue.size() + cues.size() > MAX_CUES:
		return false
	if _queue.is_empty():
		_clock = 0.0
	var instances := {}
	var additions := []
	if not owner.is_empty():
		_scope += 1
	for cue: Dictionary in cues:
		var deadline := _clock + delay + float(cue.at)
		if not is_finite(deadline):
			return false
		if deadline < 4096.0:
			deadline = snappedf(deadline, EPSILON)
		_order += 1
		var action: Dictionary = cue.action if owner.is_empty() else _local_action(cue.action, instances)
		additions.append({"at": deadline, "order": _order, "owner": owner, "action": action})
	if owner.is_empty():
		_line_count += additions.size()
	_queue.append_array(additions)
	_queue.sort_custom(_later)
	return true


func pending() -> bool:
	return not _queue.is_empty()


func has_line() -> bool:
	return _line_count > 0


func until_next() -> float:
	return maxf(0.0, _queue.back().at - _clock) if pending() else INF


func until_line_end() -> float:
	for item: Dictionary in _queue:
		if item.owner.is_empty():
			return maxf(0.0, item.at - _clock)
	return 0.0


func until_held_call() -> float:
	for item: Dictionary in _queue:
		if item.action.kind == "cueResume" and item.action.source.get("holdLine", false):
			return maxf(0.0, item.at - _clock)
	return 0.0


func debug_calls(action: String, points: Array) -> void:
	for item: Dictionary in _queue:
		if item.action.kind == "cueResume" and item.action.has("task"):
			item.action.task.machine.debug(action, points)
			if action == "clear":
				item.action.task.context.loss = 0


func advance(seconds: float) -> void:
	if pending():
		_clock += seconds


func take_next() -> Dictionary:
	var item: Dictionary = _queue.pop_back()
	if item.owner.is_empty():
		_line_count -= 1
	return item.action
