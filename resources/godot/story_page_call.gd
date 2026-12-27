extends RefCounted

const Resume = preload("res://blueprint_story_resume.gd")
const Run = preload("res://blueprint_run.gd")
const Expressions = preload("res://blueprint_expressions.gd")
const PageCall = preload("res://ui_page_call.gd")


static func page(book: Dictionary, call: Variant) -> Dictionary:
	if not call is Dictionary or not call.get("key") is String or not call.get("inputs") is Dictionary:
		return {}
	var definition: Dictionary = book.get("pageCalls", {}).get(call.key, {})
	return PageCall.resolve(definition.get("variants", []), call.inputs)


static func source(book: Dictionary, owner: String, call: Dictionary) -> Dictionary:
	var node: Dictionary = book.nodes.get(owner, {})
	if node.get("kind") != "passage" or not call.get("index") is int or call.index < 0 or call.index >= node.lines.size():
		return {}
	var line: Dictionary = node.lines[call.index]
	if line.id != call.get("lineId") or not call.get("action") is int or call.action < 0 or call.action >= line.actions.size():
		return {}
	var action: Dictionary = line.actions[call.action]
	if action.kind != "blueprint":
		return {}
	return action


static func _matches_inputs(fields: Dictionary, args: Dictionary, inputs: Dictionary) -> bool:
	for key in fields:
		var expression: Dictionary = fields[key]
		if not inputs.has(key):
			return false
		if expression.kind == "const" and inputs[key] != expression.value:
			return false
		if expression.kind == "readArg" and inputs[key] != args.get(expression.inputId):
			return false
	return true


static func route(book: Dictionary, owner: String, call: Variant) -> Array:
	var current := page(book, call)
	if current.is_empty() or not current.opening.wait or not call.get("machine") is Dictionary:
		return []
	var action := source(book, owner, call)
	if action.is_empty() or not Expressions.is_number(call.get("elapsed")) or call.elapsed < 0 or call.elapsed > current.opening.autoClose:
		return []
	return machine_route(book, action, call.machine, call)


static func machine_route(book: Dictionary, action: Dictionary, saved: Dictionary, call: Dictionary = {}) -> Array:
	var timed := call.is_empty()
	if timed and (saved.get("stop") not in ["cueTime", "cueEffect"] or not Expressions.is_number(saved.get("seconds")) or saved.seconds < 0):
		return []
	if not saved.get("steps") is int or saved.steps < 1 or saved.steps > Run.MAX_STEPS or not Expressions.is_number(saved.get("elapsed")) or saved.elapsed < 0:
		return []
	var frames: Variant = saved.get("frames")
	if not frames is Array or frames.is_empty() or frames.size() > Run.MAX_DEPTH:
		return []
	var positions := []
	var identity: String = action.blueprintId
	var programs: Dictionary = book.programs
	var remaining: int = saved.steps
	for index in frames.size():
		var frame: Variant = frames[index]
		if not frame is Dictionary or frame.get("graphId") != identity or not programs.has(identity):
			return []
		var graph: Dictionary = programs[identity]
		if timed and graph.has("timelineTail") and (not Expressions.is_number(frame.get("timelineRemaining")) or frame.timelineRemaining < 0):
			return []
		if index == 0 and frame.get("args") != graph.get("inputDefaults", {}).merged(action.get("inputs", {}), true):
			return []
		var last: bool = index == frames.size() - 1
		if not last and (not frames[index + 1] is Dictionary or not frames[index + 1].get("graphId") is String or not frames[index + 1].get("args") is Dictionary):
			return []
		identity = call.get("key", "") if last else frames[index + 1].graphId
		var stop := "page" if last else "callGraph"
		if timed:
			stop = saved.stop if last else "cueCall"
		var position := Resume.resolve(graph, programs, frame, identity, -1, stop, book.get("pageCalls", {}), remaining)
		if position.is_empty():
			return []
		remaining = position.remaining
		var statement: Dictionary = position.statement
		if last:
			if not timed and not _matches_inputs(statement.payload.fields.inputs.fields, frame.args, call.inputs):
				return []
		elif not _matches_inputs(statement.args, frame.args, frames[index + 1].args):
			return []
		positions.append(position)
	return positions


static func begin(story, request: Dictionary) -> void:
	var requested_page := page(story._book, request)
	if requested_page.is_empty():
		story._fail("无法打开不存在的自定义页面。")
		return
	if not requested_page.opening.wait:
		var answer: Dictionary = story._show_detached_page(request)
		if answer.has("error"):
			story._fail(answer.error)
			return
		story._graph_result(story._machine.complete_page(answer))
		return
	if story._pages.has_open_page(story._book, requested_page.pageId) or story._detached_pages.has(requested_page.pageId):
		story._machine.skip_page("", "alreadyOpen")
		return
	if story._line.is_empty() or story._timeline.text_shown or story._timeline.voice_started or story._cues.has_line():
		story._fail("请在台词或本句时间轴开始之前打开页面。")
		return
	var call := {"index": story._line_index, "lineId": story._line.id, "action": -1, "key": request.key, "elapsed": 0.0,
		"inputs": request.inputs, "machine": story._machine.page_checkpoint()}
	call.action = story._action_index - 1 - (story._actions.size() - story._line.actions.size())
	var current := page(story._book, call)
	if current.is_empty() or route(story._book, story._node_id, call).is_empty():
		story._fail("无法确定页面输入或返回位置，请检查剧情蓝图的页面调用。")
		return
	story._page_call = call
	story._in_graph = false
	story._graph_context = {}
	story._reading.stop()
	story._audio.stop("voice")
	story._timeline.begin()
	story._clear_line()
	story._node_prepared = true
	story._waiting = "gamePage"
	if not story._ui_show(current):
		return
	if not story._state.page_result.is_empty():
		story._leave_game_page(story._state.page_result)
		return
	story._show_game_page()
	story._position(true)
	story._save()


static func finish(story, result: String, reason: String) -> void:
	var call: Dictionary = story._page_call
	var positions := route(story._book, story._node_id, call)
	if positions.is_empty():
		story._fail("调用页面的蓝图已变化，无法返回。")
		return
	var defaults: Dictionary = page(story._book, call).outputs
	var values: Dictionary = story._state.page_outputs if reason == "completed" else defaults
	var answer := {"result": result, "reason": reason}
	for key in values:
		answer["out_" + key] = values[key]
	if not Resume.valid_page_result(defaults, answer):
		story._fail("页面关闭结果无效，请检查页面输出类型和关闭原因。")
		return
	story._state.open_page({})
	story._page_call = {}
	story._line_index = call.index
	story._line = story.PageStack.line_style(story._book, story._book.nodes[story._node_id].lines[call.index], story._dialogue_id)
	story._timeline.begin(story._line)
	story._actions = story._line.actions.duplicate()
	story._action_index = call.action + 1
	story._graph_context = story._actions[call.action]
	story._in_graph = true
	story._node_prepared = true
	story.trace.begin()
	story._graph_result(story._machine.resume_page(call.machine, positions, answer, story._graph_context.get("objectEvent", {})))
