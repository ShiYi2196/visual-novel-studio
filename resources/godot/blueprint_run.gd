extends RefCounted

var tables: RefCounted

const MAX_STEPS := 100000
const MAX_DEPTH := 32
const PACKET_SIZE := 128

var variables: Dictionary
var page_id := ""
var page_values := {}
var page_properties: RefCounted
var page_call: RefCounted
var question := {}
var playback := -1
var open_page := {}
var page_statement := {}
var story_choices := []
var story_visits := 0
var frames: Array[Dictionary] = []
var next_frame_id := 1
var steps := 0
var step_limit := MAX_STEPS
var status := "running"
var outputs: Dictionary = {}
var effect: Dictionary = {}
var seconds := 0.0
var elapsed := 0.0
var site: Dictionary = {}
var pause_requested := false

var _error: Dictionary = {}
var _stepping := ""
var _pause_reason := ""
var _step_depth := 0
var _skip_checkpoint := false
var _sequence := 0
var _entries: Array = []
var _dropped := 0
var _oldest := 0


func _init(game_variables: Dictionary) -> void:
	variables = game_variables


func has_page(identity: Variant) -> bool:
	return not page_id.is_empty() and is_same(identity, page_id) and frames.size() == 1


func charge() -> bool:
	if status == "failed":
		return false
	steps += 1
	if steps > step_limit:
		fail("蓝图执行超过步骤预算。")
		return false
	return true


func fail(message: String, code: String = "executionFailed") -> Variant:
	if status != "failed":
		status = "failed"
		site = {}
		effect = {}
		_error = {"code": code, "message": message}
		record({"kind": "stop", "reason": message})
	return null


func _stack() -> Array:
	var stack: Array = []
	for frame in frames:
		var item := {"id": frame.frameId, "graphId": frame.graphId}
		if not stack.is_empty():
			item.parentId = stack.back().id
		elif frame.has("objectEvent"):
			item.objectEvent = frame.objectEvent.duplicate()
		if frame.has("callNodeId"):
			item.callNodeId = frame.callNodeId
		stack.append(item)
	return stack


static func trace_value(value: Variant) -> Variant:
	if value == null or value is Array or value is Dictionary:
		return JSON.stringify(value, "", false)
	return value


static func limited_text(text: String, limit: int) -> String:
	if text.length() * 2 <= limit:
		return text
	var units := 0
	for index in text.length():
		units += 2 if text.unicode_at(index) > 0xffff else 1
		if units > limit:
			return text.left(index)
	return text


static func valid_id(value: Variant) -> bool:
	return value is String and not value.is_empty() and limited_text(value, 240) == value


func record(data: Dictionary) -> void:
	_sequence += 1
	var entry := {"sequence": _sequence, "time": elapsed, "stack": _stack()}
	if not frames.is_empty():
		var current: Dictionary = frames.back()
		entry.invocationId = current.frameId
		entry.graphId = current.graphId
		if current.has("nodeId"):
			entry.nodeId = current.nodeId
	entry.merge(data, true)
	if entry.get("value") is String:
		entry.value = limited_text(entry.value, 4000)
		if entry.value != data.value:
			entry.valueTruncated = true
	if entry.has("reason"):
		entry.reason = limited_text(entry.reason, 4000)
	if _entries.size() < PACKET_SIZE:
		_entries.append(entry)
	else:
		_entries[_oldest] = entry
		_oldest = (_oldest + 1) % PACKET_SIZE
		_dropped += 1


func record_edge(origin: Dictionary, value: Variant) -> void:
	for field in ["sourceGraphId", "sourceNodeId", "sourcePinId", "nodeId", "pinId"]:
		if not valid_id(origin.get(field)):
			fail("数据连线缺少来源映射。")
			return
	var scalar: Variant = trace_value(value)
	record({
		"kind": "output", "graphId": origin.sourceGraphId, "nodeId": origin.sourceNodeId,
		"pinId": origin.sourcePinId, "value": scalar, "available": true,
	})
	record({
		"kind": "input", "nodeId": origin.nodeId, "pinId": origin.pinId,
		"sourceGraphId": origin.sourceGraphId, "sourceNodeId": origin.sourceNodeId,
		"sourcePinId": origin.sourcePinId, "value": scalar, "available": true,
	})


func checkpoint(frame: Dictionary, statement: Dictionary, origin: Variant, points: Dictionary) -> void:
	if not (origin is Dictionary) or not valid_id(origin.get("authoringNodeId")):
		fail("检查点缺少来源映射。")
		return
	var entry: Variant = statement.get("execPinId", origin.get("enteredExecPinId", ""))
	if not (entry is String) or limited_text(entry, 240) != entry:
		fail("检查点入口无效。")
		return
	var node_id: String = origin.authoringNodeId
	var step_stop := _stepping == "stepInto" or (_stepping == "stepOver" and frames.size() <= _step_depth) or (_stepping == "stepOut" and frames.size() < _step_depth)
	if not _skip_checkpoint and (pause_requested or step_stop or points.has(node_id)):
		status = "paused"
		_pause_reason = "breakpoint" if points.has(node_id) else ("pauseRequested" if pause_requested else _stepping)
		pause_requested = false
		_stepping = ""
		_skip_checkpoint = true
		site = {
			"graphId": frame.graphId, "nodeId": node_id, "invocationId": frame.frameId,
			"entry": entry, "stack": _stack(),
		}
		return
	_skip_checkpoint = false
	frame.nodeId = node_id
	frame.pc += 1
	record({"kind": "event" if origin.get("authoringNodeType") == "event" else "node", "reason": entry})


func step(action: String) -> void:
	_stepping = "" if action == "continue" else action
	_pause_reason = ""
	_step_depth = frames.size()
	status = "running"
	site = {}


func clear_trace() -> void:
	_entries = []
	_oldest = 0
	_dropped = 0


func result() -> Dictionary:
	var entries: Array = _entries if _oldest == 0 else _entries.slice(_oldest) + _entries.slice(0, _oldest)
	_entries = []
	_oldest = 0
	var packet := {"status": status, "entries": entries, "dropped": _dropped, "invocations": next_frame_id - 1}
	match status:
		"completed":
			packet.outputs = outputs.duplicate(true)
		"failed":
			packet.message = _error.message
			packet.code = _error.code
		"paused":
			packet.site = site.duplicate(true)
			packet.reason = _pause_reason
		"waiting":
			if not open_page.is_empty():
				packet.page = open_page
			elif playback >= 0:
				packet.playback = playback
			elif question.is_empty():
				packet.seconds = seconds
			else:
				packet.question = question.definition
		"running":
			if not effect.is_empty():
				packet.effect = effect
				effect = {}
	return packet
