extends RefCounted

const MAX_PER_FRAME := 128
const EPSILON := 1.0e-9

var _timers: Array = []
var _remaining: Array = []
var _keys := {}
var _budget := MAX_PER_FRAME
var _fired := {}


static func valid(page: Dictionary, saved: Variant) -> bool:
	var timers: Array = page.get("timers", [])
	if not saved is Array or saved.size() != timers.size():
		return false
	for index in saved.size():
		var value: Variant = saved[index]
		if not (value is float or value is int) or not is_finite(value):
			return false
		if value != -1.0 and (value <= 0.0 or value > timers[index].interval):
			return false
	return true


func setup(page: Dictionary, saved: Array = []) -> void:
	_keys = page.get("keys", {})
	_timers = page.get("timers", [])
	_fired.clear()
	_remaining = saved.duplicate()
	if saved.is_empty():
		for timer: Dictionary in _timers:
			_remaining.append(float(timer.interval))


func snapshot() -> Array:
	return _remaining.duplicate()


func key_events(shortcut: String) -> Array:
	return _keys.get(shortcut, [])


func has_timers() -> bool:
	return not _timers.is_empty()


func begin_frame() -> void:
	_budget = MAX_PER_FRAME
	_fired.clear()


func advance(delta: float, dispatch: Callable) -> bool:
	if delta <= 0.0 or not is_finite(delta):
		return true
	var limited := false
	while true:
		var next := -1
		var earliest := INF
		for index in _remaining.size():
			var due: float = _remaining[index]
			if due <= 0.0 or due > delta + minf(EPSILON, due * 0.000001):
				continue
			if due < earliest - minf(EPSILON, due * 0.000001):
				earliest = due
				next = index
		if next < 0:
			break
		var timer: Dictionary = _timers[next]
		if _budget == 0 or (_fired.has(next) and _budget <= _timers.size() - _fired.size()):
			limited = true
			_remaining[next] = -1.0
			continue
		_budget -= 1
		_fired[next] = true
		var success: bool = dispatch.call(timer.entry)
		_remaining[next] = earliest + timer.interval if success and timer.repeat else -1.0
	for index in _remaining.size():
		if _remaining[index] > 0.0:
			_remaining[index] = minf(_timers[index].interval, _remaining[index] - delta)
	return not limited
