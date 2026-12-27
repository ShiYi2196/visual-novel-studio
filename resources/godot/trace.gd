extends RefCounted

signal packet_ready(packet: Dictionary)

var points: Array = []
var acknowledgement := 0
var paused := false
var enabled := false
var _session := ""
var _generation := 0
var _revision := 0
var _sequence := 0
var _invocations := 0
var _primary := {"ids": [], "loss": 0}
var _dropped := 0
var _site: Dictionary = {}
var _reason := ""


func setup(book: Dictionary) -> void:
	_session = book.get("sessionId", "")
	enabled = not book.get("release", false) and book.get("debug", false)
	points = book.breakpoints if enabled else []


func reset() -> void:
	clear_history()
	_invocations = 0
	begin()
	paused = false
	_site = {}
	_reason = ""
	report({})


func clear_history() -> void:
	_generation += 1
	_sequence = 0
	_dropped = 0
	_primary.loss = 0


func begin() -> void:
	_primary = {"ids": [], "loss": 0}


func _offset(item: Dictionary, ids: Array) -> void:
	if item.has("invocationId"):
		item.invocationId = ids[item.invocationId - 1]
	for frame in item.get("stack", []):
		frame.id = ids[frame.id - 1]
		if frame.has("parentId"):
			frame.parentId = ids[frame.parentId - 1]


func report(result: Dictionary, context: Dictionary = {}) -> void:
	if not enabled:
		return
	if context.is_empty():
		context = _primary
	var ids: Array = context.ids
	while ids.size() < int(result.get("invocations", 0)):
		_invocations += 1
		ids.append(_invocations)
	_revision += 1
	if result.has("status"):
		paused = result.status == "paused"
		_reason = result.get("reason", "蓝图执行已暂停") if paused else ""
		_site = result.get("site", {}).duplicate(true)
		_offset(_site, ids)
	var loss := int(result.get("dropped", context.loss))
	_dropped += maxi(0, loss - int(context.loss))
	context.loss = loss
	var entries: Array = result.get("entries", [])
	for entry in entries:
		_sequence += 1
		entry.sequence = _sequence
		_offset(entry, ids)
	var packet := {"version": 1, "sessionId": _session, "generation": _generation, "revision": _revision,
		"acknowledgement": acknowledgement, "phase": "paused" if paused else "running", "entries": entries,
		"reason": _reason, "dropped": _dropped, "invocations": _invocations, "breakpoints": points}
	if not _site.is_empty():
		packet.site = _site
	packet_ready.emit(packet)
