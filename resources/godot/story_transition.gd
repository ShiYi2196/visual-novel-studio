extends RefCounted

var _pending: Dictionary = {}
var _fallback: Dictionary = {}
var _scene: Dictionary = {}
var _source: Dictionary = {}
var _cover: Dictionary = {}
var _elapsed := 0.0
var _frame: Dictionary = {}


func queue(book: Dictionary, source: String, port: String) -> void:
	var edges: Dictionary = book.get("transitions", {}).get(source, {})
	if edges.has(port):
		_pending = edges[port]


func defer_scene(transition: Dictionary) -> void:
	_scene = transition if transition.mode != "none" else {}


func leave_frame(transition: Dictionary, source: Dictionary) -> void:
	_fallback = transition
	_source = source


func until_reveal() -> float:
	return maxf(0.0, _cover.outDuration + _cover.hold - _elapsed) if _cover.get("mode") == "color" else 0.0


func next_transition(terminal: bool = false) -> Dictionary:
	var transition := _fallback if _pending.is_empty() else _pending
	return _scene if transition.is_empty() and not terminal else transition


func continues_dialogue() -> bool:
	return next_transition().get("mode", "none") == "none"


func flush(stage: Control, terminal: bool, skipping: bool, capture: Callable) -> bool:
	var transition := next_transition(terminal)
	var source := _source
	_pending = {}
	_fallback = {}
	_scene = {}
	_source = {}
	if transition.is_empty():
		return false
	_clear(stage)
	if skipping or transition.mode == "none":
		return false
	_cover = transition.duplicate()
	if transition.mode == "dissolve" and transition.duration > 0.0:
		_frame = capture.call() if source.is_empty() else source
	elif source.has("chapter") or source.has("startupPage"):
		_frame = source
	if terminal and transition.mode == "color":
		_cover.inDuration = 0.0
	return tick(stage, 0.0)


func _clear(stage: Control) -> void:
	_cover = {}
	_frame = {}
	_elapsed = 0.0
	stage.transition({})


func tick(stage: Control, delta: float, skipping: bool = false) -> bool:
	if _cover.is_empty():
		return false
	if skipping:
		_clear(stage)
		return false
	_elapsed += delta
	if _cover.mode == "dissolve":
		if _elapsed >= _cover.duration:
			_clear(stage)
		else:
			stage.transition({"mode": "dissolve", "opacity": 1.0 - _elapsed / _cover.duration, "frame": _frame})
		return false
	var midpoint := float(_cover.outDuration) + float(_cover.hold)
	var opacity := 1.0
	if _elapsed < _cover.outDuration:
		opacity = _elapsed / _cover.outDuration
	elif _elapsed >= midpoint:
		_frame = {}
		if _elapsed >= midpoint + _cover.inDuration:
			_clear(stage)
			return false
		opacity = 1.0 - (_elapsed - midpoint) / _cover.inDuration
	stage.transition({"mode": "color", "color": _cover.color, "opacity": opacity, "frame": _frame})
	return _elapsed < midpoint


func snapshot() -> Dictionary:
	if _frame.has("startupPage"):
		return {"cover": {}, "elapsed": 0.0, "frame": {}}
	return {"cover": _cover, "elapsed": _elapsed, "frame": _frame}


func restore(stage: Control, saved: Dictionary = {}) -> void:
	_pending = {}
	_fallback = {}
	_scene = {}
	_source = {}
	_clear(stage)
	_cover = saved.get("cover", {})
	_elapsed = saved.get("elapsed", 0.0)
	_frame = saved.get("frame", {})
	tick(stage, 0.0)
