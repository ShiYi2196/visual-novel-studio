extends RefCounted

const SUPPORT := {
	"irVersion": 1,
	"statements": ["checkpoint", "evalToLocal", "effect", "branch", "switch", "jump", "pushSuccessors", "callGraph", "return", "suspend", "fail"],
	"expressions": ["const", "readLocal", "readArg", "readState", "callPureOp", "lazyBranch", "selectByKey", "unary", "binary", "formatText", "makeRecord", "getField"],
	"effects": ["writeTable", "setVariable", "writeState", "setOutput", "showBackground", "playMusic", "stopMusic", "playSound", "setMusicVolume", "savedAction", "stageAction", "sendComponentMessage", "writeUiProperties", "writePageOutputs", "preventPageClose"],
	"stateScopes": ["call", "project", "player", "preference", "component"],
	"suspendKinds": ["time", "confirm", "story", "page"],
	"pureOps": ["core.numeric.clamp", "core.numeric.abs", "core.numeric.round", "core.numeric.inRange", "core.numeric.nearlyEqual", "core.numeric.mapRange", "core.numeric.lerp"],
	"numericSemanticVersion": {"id": "core.numeric.strict", "version": 1},
	"roundModes": ["nearest", "floor", "ceil", "truncate"],
	"unaryOps": ["not", "negate", "integer"],
	"binaryOps": ["eq", "ne", "neq", "gt", "gte", "lt", "lte", "xor", "add", "+", "subtract", "sub", "-", "multiply", "mul", "*", "divide", "div", "/", "modulo", "mod", "%", "min", "max"],
	"debugActions": ["continue", "pause", "stepInto", "stepOver", "stepOut", "clear", "breakpoints"]
}

const Run = preload("res://blueprint_run.gd")
const Expressions = preload("res://blueprint_expressions.gd")
const StageBinding = preload("res://blueprint_stage.gd")
const StoryResume = preload("res://blueprint_story_resume.gd")
const PageCall = preload("res://ui_page_call.gd")
const STAGE_INPUT_TYPES := {
	"characterId": "character", "expressionId": "string", "instanceId": "string", "lifetime": "string", "hideOthers": "boolean",
	"presetId": "string", "framingId": "string", "useDefaultFraming": "boolean",
	"x": "number", "y": "number", "scale": "number", "rotation": "number", "layer": "number",
	"zoom": "number", "direction": "string", "amplitude": "number", "duration": "number", "wait": "boolean",
}

var _programs: Dictionary = {}
var _variables: Dictionary = {}
var tables: RefCounted
var _write_variable := Callable()
var _read_preference := Callable()
var _write_preference := Callable()
var _read_component := Callable()
var _write_component := Callable()
var _send_message := Callable()
var _points: Dictionary = {}
var _invalid_points := false
var _hashes: Dictionary = {}
var _blocks: Dictionary = {}
var _run: Run
var _expressions: Expressions
var _page_id := ""
var _page_values := {}
var _page_properties: RefCounted
var _page_call: RefCounted
var _story_pages := {}
var _timed := false


func configure(programs: Dictionary, variables: Dictionary, breakpoints: Array, write_variable: Callable = Callable(),
		read_preference: Callable = Callable(), write_preference: Callable = Callable(), story_pages: Dictionary = {}, timed := false) -> void:
	tables = null
	_programs = programs
	_variables = variables
	_page_id = ""
	_page_values = {}
	_page_properties = null
	_page_call = null
	_story_pages = story_pages
	_timed = timed
	_write_variable = write_variable
	_read_preference = read_preference
	_write_preference = write_preference
	_read_component = Callable()
	_write_component = Callable()
	_send_message = Callable()
	_run = null
	_expressions = null
	_blocks.clear()
	_hashes.clear()
	_invalid_points = not _set_breakpoints(breakpoints)


func configure_ui(programs: Dictionary, variables: Dictionary, write_variable: Callable, page_id: String, page_values: Dictionary, properties: RefCounted = null, page_call: RefCounted = null) -> void:
	configure(programs, variables, [], write_variable)
	_page_id = page_id
	_page_values = page_values
	_page_properties = properties
	_page_call = page_call


func configure_component(programs: Dictionary, variables: Dictionary, write_variable: Callable,
		read_component: Callable, write_component: Callable, send_message: Callable) -> void:
	configure(programs, variables, [], write_variable)
	_read_component = read_component
	_write_component = write_component
	_send_message = send_message


func _begin(step_limit: int) -> void:
	_run = Run.new(_variables)
	_run.tables = tables
	_run.page_id = _page_id
	_run.page_values = _page_values
	_run.page_properties = _page_properties
	_run.page_call = _page_call
	_run.step_limit = mini(step_limit, Run.MAX_STEPS)
	_expressions = Expressions.new(_run, SUPPORT, _read_preference, _read_component)
	_blocks.clear()
	_hashes.clear()
	if _invalid_points:
		_run.fail("断点列表无效，最多 512 项。")
		return
	for program_id in _programs:
		_hashes[program_id] = _semantic_hash(_programs[program_id])


func start(graph_id: String, inputs: Dictionary = {}, object_event: Dictionary = {}, entry_id: String = "", step_limit: int = Run.MAX_STEPS, saved_story: Dictionary = {}) -> Dictionary:
	_begin(step_limit)
	var arguments: Variant = _expressions.copy_value(inputs)
	if _run.status != "failed":
		_push_frame(graph_id, arguments, {}, entry_id)
		if not saved_story.is_empty() and not _run.frames.is_empty():
			_restore_story(graph_id, saved_story)
		if not object_event.is_empty() and not _run.frames.is_empty():
			_run.frames[0].objectEvent = {
				"nodeId": object_event.nodeId, "lineId": object_event.lineId, "actionIndex": int(object_event.actionIndex),
			}
	return _execute()


func page_checkpoint() -> Dictionary:
	if _run == null or _run.status != "waiting" or _run.open_page.is_empty():
		return {}
	return _checkpoint()


func timed_checkpoint() -> Dictionary:
	var saved := _checkpoint()
	saved.stop = "cueTime" if _run.status == "waiting" else "cueEffect"
	saved.seconds = _run.seconds
	return saved


func _checkpoint() -> Dictionary:
	var frames := []
	for frame: Dictionary in _run.frames:
		frames.append({"graphId": frame.graphId, "args": frame.args, "state": frame.state, "locals": frame.locals,
			"outputs": frame.outputs, "choices": frame.choices, "visits": frame.visits})
		if _timed and frame.has("timelineRemaining"):
			frames.back().timelineRemaining = frame.timelineRemaining
	return {"frames": frames.duplicate(true), "steps": _run.steps, "elapsed": _run.elapsed}


func skip_page(result := "取消", reason := "cancelled") -> void:
	var current: Dictionary = _story_pages[_run.open_page.key]
	var answer := {"result": result, "reason": reason}
	var defaults: Dictionary = current.variants[0].page.outputs
	for key in defaults:
		answer["out_" + key] = defaults[key]
	_apply_page_result(answer)


func complete_page(answer: Dictionary) -> Dictionary:
	if _run == null or _run.status != "waiting" or _run.open_page.is_empty() or _run.page_statement.is_empty() or _run.frames.is_empty():
		return _rejected("本次页面调用已结束。", "invalidContinuation")
	if not _can_resume():
		return _run.result()
	var request := _run.open_page
	var definition: Dictionary = _story_pages.get(request.key, {})
	var selected := PageCall.resolve(definition.get("variants", []), request.inputs)
	if selected.is_empty() or not StoryResume.valid_page_result(selected.outputs, answer, selected.opening.wait):
		_run.fail("页面调用已失效或返回值无效。", "invalidContinuation")
	else:
		_apply_page_result(answer)
	# 与 resume_page 一样交给剧情主循环推进，避免连续打开页面时递归进入下一条指令。
	return _run.result()


func _apply_page_result(answer: Dictionary) -> void:
	var statement := _run.page_statement
	var frame: Dictionary = _run.frames.back()
	frame.locals[statement.resultSlot] = answer
	_move(frame, statement.resumeTarget)
	_run.open_page = {}
	_run.page_statement = {}
	_run.status = "running"
	_run.record({"kind": "resume"})


func resume_page(saved: Dictionary, route: Array, answer: Dictionary, object_event: Dictionary) -> Dictionary:
	return _restore_frames(saved, route, answer, object_event)


func resume_timed(saved: Dictionary, route: Array) -> Dictionary:
	var restored := _restore_frames(saved, route, {}, {})
	if restored.status == "failed":
		return restored
	if saved.stop == "cueTime":
		_run.status = "waiting"
		_run.seconds = saved.seconds
	return resume()


func _restore_frames(saved: Dictionary, route: Array, answer: Dictionary, object_event: Dictionary) -> Dictionary:
	_begin(Run.MAX_STEPS)
	if _run.status == "failed":
		return _run.result()
	if route.is_empty() or route.size() != saved.frames.size() or (not _timed and _story_pages.is_empty()):
		return _rejected("原蓝图调用位置已失效。", "invalidContinuation")
	_run.steps = saved.steps
	_run.elapsed = saved.elapsed
	var previous := {}
	for index in route.size():
		var record: Dictionary = saved.frames[index]
		var position: Dictionary = route[index]
		_push_frame(record.graphId, record.args, previous.get("resultSlots", {}))
		if _run.status == "failed":
			return _run.result()
		var frame: Dictionary = _run.frames.back()
		for key in ["locals", "outputs", "state", "choices", "args"]:
			frame[key] = record[key].duplicate(true)
		frame.visits = record.visits
		frame.blockId = position.blockId
		frame.pc = position.get("offset", 0)
		if _timed and frame.has("timelineRemaining"):
			frame.timelineRemaining = record.timelineRemaining
		frame.pendingSuccessors = position.pendingSuccessors
		if index == 0:
			if not object_event.is_empty():
				frame.objectEvent = object_event.duplicate()
		else:
			var parent: Dictionary = _run.frames[index - 1]
			_bind_child(parent, _programs[parent.graphId], previous, frame)
		previous = position.statement
		var origin: Variant = _origin(_programs[frame.graphId], previous)
		if origin is Dictionary:
			frame.nodeId = origin.authoringNodeId
	if not _timed:
		_run.frames.back().locals[previous.resultSlot] = answer
		_run.record({"kind": "resume"})
	return _run.result()


func story_checkpoint() -> Dictionary:
	if _run == null or _run.playback < 0 or _run.status != "waiting" or _run.frames.size() != 1:
		return {}
	var frame: Dictionary = _run.frames[0]
	return {"choices": _run.story_choices.duplicate(), "visits": _run.story_visits, "args": frame.args.duplicate(true),
		"state": frame.state.duplicate(true), "locals": frame.locals.duplicate(true), "outputs": frame.outputs.duplicate(true)}


func _restore_story(graph_id: String, saved: Dictionary) -> void:
	if _page_call == null or not saved.get("playback") is int:
		_run.fail("剧情返回需要原游戏页。")
		return
	var position := StoryResume.resolve(_programs[graph_id], _programs, saved.get("frame"), _page_id, saved.playback)
	if position.is_empty():
		_run.fail("剧情返回位置已失效。")
		return
	var frame: Dictionary = _run.frames[0]
	frame.merge(position, true)
	for key in ["locals", "state", "outputs", "args"]:
		frame[key] = saved.frame[key].duplicate(true)
	_run.story_choices = saved.frame.choices.duplicate()
	_run.story_visits = saved.frame.visits


func steps_used() -> int:
	return _run.steps if _run != null else 0


func resume(answer: Variant = null) -> Dictionary:
	if _run == null or _run.status in ["completed", "failed"]:
		return _rejected("续执行数据无效或任务已终止。", "invalidContinuation")
	if _run.status == "paused" or not _can_resume():
		return _run.result()
	if _run.playback >= 0 or not _run.open_page.is_empty():
		return _run.result()
	if not _run.question.is_empty():
		if not answer is bool:
			return _run.result()
		var frame: Dictionary = _run.frames.back()
		frame.locals[_run.question.slot] = _run.question.answers[int(answer)]
		_run.question = {}
	elif answer != null:
		_run.fail("此任务没有等待确认。", "invalidContinuation")
		return _run.result()
	if _run.status == "waiting":
		var elapsed := _run.elapsed + _run.seconds
		if not is_finite(elapsed):
			_run.fail("恢复等待时长无效。", "invalidContinuation")
			return _run.result()
		track_stage_time(0.0, _run.seconds)
		_run.elapsed = elapsed
		_run.seconds = 0.0
		_run.status = "running"
		_run.record({"kind": "resume"})
	return _execute()


func debug(action: String, points: Array = []) -> Dictionary:
	if action not in SUPPORT.debugActions:
		return _rejected("调试命令无效。", "invalidDebugAction")
	if action == "breakpoints":
		if not _set_breakpoints(points):
			return _rejected("断点列表无效，最多 512 项。", "invalidBreakpoints")
		_invalid_points = false
	if _run == null:
		return {"status": "running", "entries": []}
	match action:
		"clear":
			_run.clear_trace()
		"pause":
			_run.pause_requested = _run.status in ["running", "waiting"]
		"continue", "stepInto", "stepOver", "stepOut":
			if _run.status == "paused" and _can_resume():
				_run.step(action)
				return _execute()
	return _run.result()


func _set_breakpoints(points: Array) -> bool:
	if points.size() > 512:
		return false
	var updated: Dictionary = {}
	for point in points:
		if not (point is Dictionary) or not Run.valid_id(point.get("graphId")) or not Run.valid_id(point.get("nodeId")):
			return false
		if not updated.has(point.graphId):
			updated[point.graphId] = {}
		updated[point.graphId][point.nodeId] = true
	_points = updated
	return true


static func _rejected(message: String, code: String) -> Dictionary:
	return {"status": "failed", "message": message, "code": code, "entries": []}


static func _semantic_hash(program: Variant) -> Variant:
	if program is Dictionary and program.get("originMap") is Dictionary:
		return program.originMap.get("graphSemanticHash")
	return null


func _can_resume() -> bool:
	for graph_id in _hashes:
		if not _programs.has(graph_id) or not is_same(_semantic_hash(_programs[graph_id]), _hashes[graph_id]):
			_run.fail("续执行蓝图语义已变化，请重新开始。", "invalidContinuation")
			return false
	return true


func _index_graph(graph_id: String) -> bool:
	if _blocks.has(graph_id):
		return true
	var graph: Variant = _programs.get(graph_id)
	if not Run.valid_id(graph_id) or not (graph is Dictionary) or not is_same(graph.get("graphId"), graph_id):
		_run.fail("蓝图不可执行：" + graph_id)
		return false
	if not Expressions.is_number(graph.get("irVersion")) or graph.irVersion != SUPPORT.irVersion:
		_run.fail("蓝图不可执行：" + graph_id)
		return false
	if not (graph.get("diagnostics") is Array) or not graph.diagnostics.is_empty() or not (graph.get("blocks") is Array):
		_run.fail("蓝图不可执行：" + graph_id)
		return false
	if not (graph.get("entries") is Array) or graph.entries.is_empty() or not (graph.entries[0] is Dictionary) or not (graph.entries[0].get("blockId") is String):
		_run.fail("蓝图缺少执行入口：" + graph_id)
		return false
	for field in ["inputDefaults", "outputDefaults", "stateDefaults", "inputTypes", "outputTypes", "stateTypes"]:
		if not (graph.get(field, {}) is Dictionary):
			_run.fail("蓝图接口无效：" + graph_id)
			return false
	var by_id: Dictionary = {}
	for block in graph.blocks:
		if not (block is Dictionary) or not (block.get("id") is String) or by_id.has(block.id) or not (block.get("statements") is Array):
			_run.fail("基本块无效或标识重复：" + graph_id)
			return false
		by_id[block.id] = block.statements
	_blocks[graph_id] = by_id
	return true


func _push_frame(graph_id: String, arguments: Dictionary, slots: Dictionary = {}, entry_id: String = "") -> void:
	if not _index_graph(graph_id):
		return
	var graph: Dictionary = _programs[graph_id]
	var entry: Dictionary = graph.entries[0]
	if not entry_id.is_empty():
		entry = {}
		for candidate: Dictionary in graph.entries:
			if candidate.get("id") == entry_id:
				entry = candidate
				break
		if not entry.get("blockId") is String:
			_run.fail("蓝图事件入口已不存在：" + entry_id)
			return
	var inputs: Variant = _expressions.copy_value(graph.get("inputDefaults", {}))
	var state: Variant = _expressions.copy_value(graph.get("stateDefaults", {}))
	var outputs: Variant = _expressions.copy_value(graph.get("outputDefaults", {}))
	if _run.status == "failed":
		return
	inputs.merge(arguments, true)
	var input_types: Dictionary = graph.get("inputTypes", {})
	for key in input_types:
		if not inputs.has(key):
			_run.fail("值尚未产生：" + str(key))
			return
		if not _expressions.check_type(inputs[key], input_types[key]):
			return
	_run.frames.append({
		"frameId": _run.next_frame_id, "graphId": graph_id, "blockId": entry.blockId,
		"pc": 0, "locals": {}, "args": inputs, "state": state, "outputs": outputs,
		"pendingSuccessors": [], "resultSlots": slots,
	})
	if graph.has("timelineTail"):
		_run.frames.back().timelineRemaining = 0.0
	if _timed or not _story_pages.is_empty():
		_run.frames.back().choices = []
		_run.frames.back().visits = 0
	_run.next_frame_id += 1


func _finish_frame() -> void:
	var child: Dictionary = _run.frames.pop_back()
	if _run.frames.is_empty():
		_run.outputs = child.outputs
		_run.status = "completed"
		return
	var parent: Dictionary = _run.frames.back()
	for output_id in child.resultSlots:
		if not child.outputs.has(output_id):
			_run.fail("值尚未产生：" + str(output_id))
			return
		parent.locals[child.resultSlots[output_id]] = child.outputs[output_id]


func _move(frame: Dictionary, target: Variant) -> void:
	if not (target is String):
		_run.fail("基本块目标无效。")
		return
	frame.blockId = target
	frame.pc = 0


static func _origin(graph: Dictionary, statement: Dictionary) -> Variant:
	if graph.get("originMap") is Dictionary and graph.originMap.get("byInstruction") is Dictionary:
		return graph.originMap.byInstruction.get(statement.get("originId"))
	return null


func _execute() -> Dictionary:
	while _run.status == "running" and _run.effect.is_empty() and _run.charge():
		var frame: Dictionary = _run.frames.back()
		var block: Variant = _blocks[frame.graphId].get(frame.blockId)
		if block == null:
			_run.fail("基本块不存在：" + frame.blockId)
			break
		if frame.pc >= block.size():
			if frame.pendingSuccessors.is_empty():
				_finish_frame()
			else:
				_move(frame, frame.pendingSuccessors.pop_back())
			continue
		var statement: Variant = block[frame.pc]
		if not (statement is Dictionary) or not (statement.get("kind") is String):
			_run.fail("未知 IR 指令。")
			break
		var graph: Dictionary = _programs[frame.graphId]
		if statement.kind == "checkpoint":
			_run.checkpoint(frame, statement, _origin(graph, statement), _points.get(frame.graphId, {}))
			continue
		frame.pc += 1
		if _timed and statement.kind in ["effect", "suspend"]:
			frame.visits += 1
		_dispatch(frame, graph, statement)
	return _run.result()


func _dispatch(frame: Dictionary, graph: Dictionary, statement: Dictionary) -> void:
	match statement.kind:
		"evalToLocal":
			if not (statement.get("slot") is String):
				_run.fail("局部槽位无效。")
				return
			var value: Variant = _expressions.evaluate(statement.get("expr"))
			if _run.status != "failed":
				frame.locals[statement.slot] = value
		"effect":
			_effect(frame, graph, statement)
		"branch":
			var decision: Variant = _expressions.evaluate(statement.get("cond"))
			if not _expressions.check_type(decision, "boolean"):
				return
			if _page_call != null and _run.frames.size() == 1:
				_run.story_choices.append(decision)
			elif _timed or not _story_pages.is_empty():
				frame.choices.append(decision)
			var pin: Variant = statement.get("truePinId", "true") if decision else statement.get("falsePinId", "false")
			if not Run.valid_id(pin):
				_run.fail("分支引脚无效。")
				return
			_record_branch(graph, statement, {"kind": "branch", "pinId": pin, "value": decision})
			_move(frame, statement.get("trueTarget" if decision else "falseTarget"))
		"switch":
			_switch(frame, graph, statement)
		"jump":
			_move(frame, statement.get("target"))
		"pushSuccessors":
			var targets: Variant = statement.get("targets")
			if not (targets is Array):
				_run.fail("后继基本块列表无效。")
				return
			for index in range(targets.size() - 1, -1, -1):
				frame.pendingSuccessors.append(targets[index])
		"callGraph":
			_call_graph(frame, graph, statement)
		"return":
			var values := _expressions.fields(statement.get("outputs", {}), graph.get("outputTypes", {}))
			if _run.status != "failed":
				frame.outputs.merge(values, true)
				_run.record({"kind": "return"})
				_finish_frame()
		"suspend":
			_suspend(frame, statement)
		"fail":
			_run.fail(str(statement.get("message", "蓝图执行失败。")), str(statement.get("code", "executionFailed")))
		_:
			_run.fail("未知 IR 指令。")


func _record_branch(graph: Dictionary, statement: Dictionary, branch: Dictionary) -> void:
	var origin: Variant = _origin(graph, statement)
	if origin is Dictionary and Run.valid_id(origin.get("authoringNodeId")):
		branch.nodeId = origin.authoringNodeId
	_run.record(branch)


func _switch(frame: Dictionary, graph: Dictionary, statement: Dictionary) -> void:
	var key: Variant = _expressions.evaluate(statement.get("key"))
	if not _expressions.check_type(key, statement.get("keyType")):
		return
	var table: Variant = statement.get("table")
	var pins: Variant = statement.get("casePinIds", {})
	if not (table is Dictionary) or not (pins is Dictionary):
		_run.fail("多路分支表无效。")
		return
	var case_id: Variant = Expressions.case_id(table, key)
	if _page_call != null and _run.frames.size() == 1:
		_run.story_choices.append(case_id)
	elif _timed or not _story_pages.is_empty():
		frame.choices.append(case_id)
	var branch := {"kind": "branch"}
	if case_id == null:
		branch.pinId = "default"
	elif pins.has(case_id):
		if not Run.valid_id(pins[case_id]):
			_run.fail("多路分支引脚无效。")
			return
		branch.pinId = pins[case_id]
	_record_branch(graph, statement, branch)
	_move(frame, table[case_id] if case_id != null else statement.get("defaultTarget"))


func _call_graph(frame: Dictionary, graph: Dictionary, statement: Dictionary) -> void:
	if _run.frames.size() >= Run.MAX_DEPTH:
		_run.fail("蓝图调用超过栈深度预算。")
		return
	var slots: Variant = statement.get("resultSlots", {})
	var overrides: Variant = statement.get("actorTransitions", {})
	if not StageBinding.valid_transitions(overrides):
		_run.fail("蓝图调用的角色过渡无效。")
		return
	if not (statement.get("graphId") is String) or not (slots is Dictionary):
		_run.fail("调用目标或输出槽位无效。")
		return
	for output_id in slots:
		if not (output_id is String) or not (slots[output_id] is String):
			_run.fail("调用输出槽位无效。")
			return
	var arguments := _expressions.fields(statement.get("args"))
	if _run.status == "failed":
		return
	if statement.has("nextTarget"):
		_move(frame, statement.nextTarget)
		if _run.status == "failed":
			return
	_push_frame(statement.graphId, arguments, slots)
	if _run.status == "failed":
		return
	if _timed or not _story_pages.is_empty():
		frame.visits += 1
	_bind_child(frame, graph, statement, _run.frames.back())
	_run.record({"kind": "enter"})


static func _bind_child(frame: Dictionary, graph: Dictionary, statement: Dictionary, child: Dictionary) -> void:
	if statement.get("launchTimeline", false) and child.has("timelineRemaining"):
		child.launchTimeline = true
	var overrides: Dictionary = statement.get("actorTransitions", {})
	if frame.has("actorTransitions") or not overrides.is_empty():
		child.actorTransitions = frame.get("actorTransitions", {}).merged(overrides, true)
	var origin: Variant = _origin(graph, statement)
	if origin is Dictionary and Run.valid_id(origin.get("authoringNodeId")):
		child.callNodeId = origin.authoringNodeId


func track_stage_time(duration: float, waited: float) -> void:
	for frame: Dictionary in _run.frames:
		if frame.has("timelineRemaining"):
			frame.timelineRemaining = maxf(0.0, maxf(frame.timelineRemaining, duration) - waited)


func _suspend(frame: Dictionary, statement: Dictionary) -> void:
	if statement.get("suspendKind") not in SUPPORT.suspendKinds:
		_run.fail("不支持的挂起类型：" + str(statement.get("suspendKind")))
		return
	var duration: Variant = statement.get("payload")
	if statement.suspendKind == "time" and frame.has("timelineRemaining") and statement.get("originId") == _programs[frame.graphId].timelineTail:
		duration = 0.0 if frame.get("launchTimeline", false) else frame.timelineRemaining
	elif duration is Dictionary and duration.has("kind"):
		duration = _expressions.evaluate(duration)
	if _run.status == "failed":
		return
	if statement.suspendKind == "confirm":
		_suspend_confirmation(duration, statement.get("resultSlot"))
		return
	if statement.suspendKind == "page":
		if not duration is Dictionary or not _story_pages.has(duration.get("key")) or not duration.get("inputs") is Dictionary \
			or not statement.get("resultSlot") is String or not statement.get("resumeTarget") is String:
			_run.fail("打开页面需要剧情蓝图中登记的自定义页面。")
			return
		var variants: Array = _story_pages[duration.key].get("variants", [])
		if variants.is_empty():
			_run.fail("打开页面需要已编译的页面输入组合。")
			return
		frame.visits += 1
		_run.open_page = {"key": duration.key, "inputs": variants[0].page.inputs.merged(duration.inputs, true)}
		_run.page_statement = statement
		_run.status = "waiting"
		_run.record({"kind": "wait", "reason": "page"})
		return
	if statement.suspendKind == "story":
		if _page_call == null or not duration is Dictionary or not _run.has_page(duration.get("owner")) \
			or not Expressions.is_number(duration.get("playback")) or duration.playback < 0 or duration.playback != int(duration.playback):
			_run.fail("进入剧情需要本次游戏页声明的入口。")
			return
		_run.playback = int(duration.playback)
		_run.story_visits += 1
		_run.status = "waiting"
		_run.record({"kind": "wait", "reason": "story"})
		return
	if duration == null:
		duration = 0.0
	if not _expressions.check_type(duration, "number"):
		return
	if duration < 0:
		_run.fail("等待时长不能为负数。")
		return
	if statement.has("resumeTarget"):
		_move(frame, statement.resumeTarget)
		if _run.status == "failed":
			return
	_run.seconds = float(duration)
	_run.status = "waiting"
	_run.record({"kind": "wait", "reason": "time"})


func _suspend_confirmation(payload: Variant, slot: Variant) -> void:
	if not payload is Dictionary or not slot is String or not _run.has_page(payload.get("owner")) \
		or not payload.get("definition") is Dictionary or not payload.get("answers") is Array or payload.answers.size() != 2:
		_run.fail("只能在所属页面中等待有效的确认操作。")
		return
	for index in 2:
		if not payload.answers[index] is Dictionary or not is_same(payload.answers[index].get("accepted"), index == 1):
			_run.fail("确认框的结果声明无效。")
			return
	var definition: Dictionary = payload.definition
	if payload.has("message"):
		if not payload.message is String or not definition.get("inputs") is Dictionary or not definition.get("messageInputId") is String:
			_run.fail("确认框需要有效的提示文字。")
			return
		definition.message = payload.message
		definition.inputs[definition.messageInputId] = payload.message
	_run.question = {"definition": definition, "slot": slot, "answers": payload.answers}
	_run.status = "waiting"
	_run.record({"kind": "wait", "reason": "confirm"})


func _effect(frame: Dictionary, graph: Dictionary, statement: Dictionary) -> void:
	var effect_id: Variant = statement.get("effectId")
	if effect_id not in SUPPORT.effects:
		_run.fail("不支持副作用：" + str(effect_id))
		return
	if not (statement.get("args") is Array):
		_run.fail("副作用参数无效。")
		return
	if effect_id == "savedAction" and not _valid_saved_action(statement):
		_run.fail("保存演出需要预编译的 visual_ 数字标识和覆盖字段记录。")
		return
	if effect_id == "stageAction" and not _valid_stage_action(statement):
		_run.fail("舞台动作需要预编译的 stage_ 数字标识和合法的输入字段记录。")
		return
	var arguments: Array = []
	for expression in statement.args:
		arguments.append(_expressions.evaluate(expression))
		if _run.status == "failed":
			return
	match effect_id:
		"writeTable":
			if tables == null or not _write_variable.is_valid() or arguments.size() != 1 or not arguments[0] is Dictionary or not statement.has("resultSlot"):
				_run.fail("当前环境不支持数据表事务。")
				return
			frame.locals[statement.resultSlot] = tables.write(arguments[0], _run, _write_variable)
		"preventPageClose":
			if statement.get("capabilityScope") != "page" or arguments.size() != 1 or not _run.has_page(arguments[0]) or _run.page_call == null or not _run.page_call.close_requested:
				_run.fail("只能在当前页面请求关闭时阻止本次关闭。")
				return
			_run.page_call.prevented = true
		"writePageOutputs":
			if statement.get("capabilityScope") != "page" or arguments.size() not in [2, 4] or not _run.has_page(arguments[0]) or _run.page_call == null:
				_run.fail("只能写入本次调用的页面结果。")
				return
			var problem: String = _run.page_call.write(arguments)
			if not problem.is_empty():
				_run.fail(problem)
		"writeUiProperties":
			if statement.get("capabilityScope") != "page" or arguments.size() != 2 or not _run.has_page(arguments[0]) or _run.page_properties == null:
				_run.fail("只能在当前页面的事件中修改组件属性。")
				return
			var problem: String = _run.page_properties.write(arguments[1], _write_variable)
			if not problem.is_empty():
				_run.fail(problem)
			elif _run.page_properties.allow_wait and _run.page_properties.motion != null and _run.page_properties.motion.wait_seconds > 0.0:
				_run.seconds = _run.page_properties.motion.wait_seconds
				_run.status = "waiting"
				_run.record({"kind": "wait", "reason": "animation"})
		"sendComponentMessage":
			if not _send_message.is_valid() or statement.get("capabilityScope") != "component" or arguments.size() not in [1, 2] or not Run.valid_id(arguments[0]):
				_run.fail("当前蓝图无法发送组件消息。")
				return
			var payload: Variant = arguments[1] if arguments.size() == 2 else null
			if not _expressions.check_type(payload, statement.get("valueType")):
				return
			var problem: String = _send_message.call(arguments[0], payload)
			if not problem.is_empty():
				_run.fail(problem)
		"setVariable", "writeState":
			_write_state(frame, graph, statement, arguments)
		"setOutput":
			if arguments.size() != 2 or not (arguments[0] is String):
				_run.fail("写入输出的参数无效。")
				return
			var output_type: Variant = statement.get("valueType", graph.get("outputTypes", {}).get(arguments[0]))
			if _expressions.check_type(arguments[1], output_type):
				frame.outputs[arguments[0]] = arguments[1]
		"stageAction":
			var inputs: Dictionary = arguments[1]
			for key in inputs:
				if not _expressions.check_type(inputs[key], STAGE_INPUT_TYPES[key]):
					return
			_run.effect = {"id": effect_id, "scope": "", "args": arguments}
		"savedAction":
			var overrides: Dictionary = arguments[1]
			for key in overrides:
				var value: Variant = overrides[key]
				if not (key.begins_with("object_") or key.begins_with("clip_")) or not (value is String or value is bool or Expressions.is_number(value)):
					_run.fail("保存演出的覆盖字段无效。")
					return
			_run.effect = {"id": effect_id, "scope": "", "args": arguments}
		_:
			var scope: Variant = statement.get("capabilityScope")
			if not (scope is String):
				_run.fail("舞台动作缺少频道、轨道或过渡类型。")
				return
			var problem := _media_problem(effect_id, arguments, scope)
			if not problem.is_empty():
				_run.fail(problem)
				return
			_run.effect = {"id": effect_id, "args": arguments, "scope": scope}
	if effect_id in ["stageAction", "savedAction"] and frame.has("actorTransitions"):
		_run.effect.actorTransitions = frame.actorTransitions


static func _action_reference(value: Variant, prefix: String) -> bool:
	if not value is String or not value.begins_with(prefix) or value.length() == prefix.length():
		return false
	for index in range(prefix.length(), value.length()):
		var code: int = value.unicode_at(index)
		if code < 48 or code > 57:
			return false
	return true


static func _valid_stage_action(statement: Dictionary) -> bool:
	if statement.args.size() != 2 or statement.has("capabilityScope"):
		return false
	var reference: Variant = statement.args[0]
	var record: Variant = statement.args[1]
	if not (
		reference is Dictionary and reference.size() == 3 and is_same(reference.get("kind"), "const")
		and is_same(reference.get("dataType"), "string") and _action_reference(reference.get("value"), "stage_")
		and record is Dictionary and record.size() == 3 and is_same(record.get("kind"), "makeRecord")
		and is_same(record.get("schemaId"), "stageActionInputs") and record.get("fields") is Dictionary
		and not record.fields.is_empty()
	):
		return false
	for key in record.fields:
		if not (key is String) or not STAGE_INPUT_TYPES.has(key):
			return false
	return true


static func _valid_saved_action(statement: Dictionary) -> bool:
	if statement.args.size() != 2 or not is_same(statement.get("capabilityScope", ""), ""):
		return false
	var reference: Variant = statement.args[0]
	var overrides: Variant = statement.args[1]
	return (
		reference is Dictionary and is_same(reference.get("kind"), "const")
		and _action_reference(reference.get("value"), "visual_")
		and overrides is Dictionary and is_same(overrides.get("kind"), "makeRecord")
		and is_same(overrides.get("schemaId"), "savedActionOverrides")
	)


func _write_state(frame: Dictionary, graph: Dictionary, statement: Dictionary, arguments: Array) -> void:
	var offset := 0 if statement.has("capabilityScope") else 1
	if arguments.size() < offset + 2 or not Run.valid_id(arguments[offset]):
		_run.fail("写入变量的参数无效。")
		return
	var scope: Variant = statement.get("capabilityScope", arguments[0])
	if scope == "page":
		if arguments.size() != offset + 3 or not _run.has_page(arguments[offset + 2]):
			_run.fail("无法写入其他页面的变量作用域。")
			return
	elif scope not in SUPPORT.stateScopes:
		_run.fail("不支持的变量作用域：" + str(scope))
		return
	var key: String = arguments[offset]
	if scope == "preference" and arguments.size() == offset + 3:
		if not _expressions.check_type(arguments[offset + 2], "character"):
			return
		key += ":" + arguments[offset + 2]
	elif scope != "page" and arguments.size() != offset + 2:
		_run.fail("写入变量的参数数量不符。")
		return
	var value: Variant = arguments[offset + 1]
	if not _expressions.check_type(value, statement.get("valueType")):
		return
	if scope == "page":
		var initial: Variant = _run.page_values.get(key)
		if _run.page_values.is_read_only() or not ((Expressions.is_number(initial) and Expressions.is_number(value)) \
				or (initial is String and value is String) or (initial is bool and value is bool)):
			_run.fail("当前页面未声明该变量或写入类型不符。")
			return
		_run.page_values[key] = value
	elif scope == "call":
		if not _expressions.check_type(value, graph.get("stateTypes", {}).get(key)):
			return
		frame.state[key] = value
	else:
		if _variables.is_read_only():
			_run.fail("宿主拒绝状态写入。")
			return
		var copied: Variant = _expressions.copy_value(value)
		if _run.status == "failed":
			return
		var writer := _write_preference if scope == "preference" else _write_variable
		if scope == "component":
			writer = _write_component
			if not writer.is_valid():
				_run.fail("未挂载组件，无法写入组件状态。")
				return
		if writer.is_valid():
			var problem: String = writer.call(key, copied)
			if not problem.is_empty():
				_run.fail(problem)
				return
		elif scope == "preference":
			_run.fail("当前播放器无法写入此玩家选项。")
			return
		else:
			_variables[key] = copied
	_run.record({"kind": "write", "scope": scope, "variableId": key, "value": Run.trace_value(value)})


static func _music_scope(scope: String) -> bool:
	if scope == "music":
		return true
	if not scope.begins_with("music:"):
		return false
	var suffix := scope.substr(6)
	if suffix.length() > 16 or not suffix.is_valid_int():
		return false
	var track := suffix.to_int()
	return track >= 2 and track <= 9007199254740991 and str(track) == suffix


static func _media_problem(effect_id: String, arguments: Array, scope: String) -> String:
	match effect_id:
		"showBackground":
			if scope not in ["none", "fade", "dissolve", "move"]:
				return "换景的过渡类型无效。"
			if arguments.size() != 3 or not (arguments[0] is String) or arguments[0].is_empty():
				return "换景引用的背景图像不存在或类型不符。"
			if not Expressions.is_number(arguments[1]) or arguments[1] < 0:
				return "换景时长必须是有限非负秒数。"
			if not (arguments[2] is bool):
				return "换景的等待参数必须是布尔值。"
		"playMusic":
			if not _music_scope(scope):
				return "播放音乐的轨道无效。"
			if arguments.size() != 3 or not (arguments[0] is String) or not (arguments[1] is bool):
				return "播放音乐的素材或循环参数无效。"
			if not Expressions.is_number(arguments[2]) or arguments[2] < 0:
				return "音乐淡入时长必须是有限非负秒数。"
		"stopMusic":
			if scope not in ["sound", "ambient"] and not _music_scope(scope):
				return "停止声音的频道或轨道无效。"
			if arguments.size() != 1 or not Expressions.is_number(arguments[0]) or arguments[0] < 0:
				return "声音淡出时长必须是有限非负秒数。"
		"setMusicVolume":
			if not _music_scope(scope):
				return "背景音乐轨道无效。"
			if arguments.size() != 2 or not Expressions.is_number(arguments[0]) or arguments[0] < 0 or arguments[0] > 1:
				return "背景音乐音量需要 0～1 之间的数值。"
			if not Expressions.is_number(arguments[1]) or arguments[1] < 0:
				return "音量渐变秒数必须是有限非负秒数。"
		"playSound":
			if scope not in ["sound", "ambient"] or arguments.size() != 2 or not (arguments[0] is String) or not (arguments[1] is bool):
				return "播放音效的频道或参数无效。"
	return ""
