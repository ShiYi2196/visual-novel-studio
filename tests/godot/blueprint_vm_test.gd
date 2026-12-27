extends SceneTree

const Machine = preload("res://blueprint_vm.gd")
const StageBinding = preload("res://blueprint_stage.gd")
const PageCall = preload("res://ui_page_call.gd")
const UiEvent = preload("res://ui_event.gd")
const StoryState = preload("res://story_state.gd")

var _failures := 0


func _initialize() -> void:
	if "--support" in OS.get_cmdline_user_args():
		print(JSON.stringify(Machine.SUPPORT, "", false))
		quit(0)
		return
	print("VNS_STAGE_INPUTS:" + JSON.stringify(Machine.STAGE_INPUT_TYPES))
	var scenarios := [_stage_flow, _saved_action, _stage_action, _invalid_stage_actions, _stage_bindings, _nested_transitions,
		_calls_and_steps, _sequence_loop, _expressions, _numeric_cases, _page_scope, _panel_scope, _page_motion, _page_question, _page_story, _failures_and_limits, _trace_window]
	for scenario in scenarios:
		var finished: Variant = scenario.call()
		_check(is_same(finished, true), "测试未执行到末尾 " + str(scenario))
	print("蓝图 IR v1 场景数 %d，失败数 %d" % [scenarios.size(), _failures])
	quit(0 if _failures == 0 else 1)


func _check(condition: bool, label: String) -> void:
	if not condition:
		_failures += 1
		push_error(label)


func _constant(value: Variant, data_type: String = "any") -> Dictionary:
	return {"kind": "const", "value": value, "dataType": data_type}


func _binary(operation: String, left: Dictionary, right: Dictionary) -> Dictionary:
	return {"kind": "binary", "op": operation, "left": left, "right": right}


func _pure(operation: String, values: Array, mode: String = "nearest") -> Dictionary:
	var arguments: Array = []
	for value in values:
		arguments.append(_constant(value))
	return {
		"kind": "callPureOp", "opId": "core.numeric." + operation, "args": arguments,
		"semanticVersion": {"id": "core.numeric.strict", "version": 1}, "config": {"mode": mode},
	}


func _local(slot: String) -> Dictionary:
	return {"kind": "readLocal", "slot": slot}


func _state(key: String, scope: String = "project") -> Dictionary:
	return {"kind": "readState", "key": key, "scope": scope}


func _write(key: String, value: Dictionary, scope: String = "project") -> Dictionary:
	return {"kind": "effect", "effectId": "setVariable", "capabilityScope": scope, "args": [_constant(key, "string"), value]}


func _checkpoint(node_id: String) -> Dictionary:
	return {"kind": "checkpoint", "originId": "origin:" + node_id, "execPinId": "exec" if node_id == "event" else "exec_in"}


func _block(block_id: String, statements: Array) -> Dictionary:
	return {"id": block_id, "statements": statements}


func _graph(graph_id: String, blocks: Array) -> Dictionary:
	var origins: Dictionary = {}
	for block in blocks:
		for statement in block.statements:
			if statement.kind == "checkpoint":
				var node_id: String = statement.originId.trim_prefix("origin:")
				origins[statement.originId] = {
					"authoringNodeId": node_id, "authoringNodeType": "event" if node_id == "event" else "setVariable",
					"enteredExecPinId": statement.execPinId, "traversedLinkIds": [],
				}
	return {
		"graphId": graph_id, "irVersion": 1, "diagnostics": [], "blocks": blocks,
		"semanticVersion": {"core.numeric.strict": {"id": "core.numeric.strict", "version": 1}},
		"entries": [{"id": "entry:event", "graphId": graph_id, "blockId": blocks[0].id}],
		"originMap": {"graphId": graph_id, "graphSemanticHash": "hash:" + graph_id, "byInstruction": origins, "byDataEdge": {}},
	}


func _kinds(packet: Dictionary) -> Array:
	var kinds: Array = []
	for entry in packet.entries:
		kinds.append(entry.kind)
	return kinds


func _stage_flow() -> bool:
	var amount := _binary("+", _state("score"), {"kind": "readArg", "inputId": "gain"})
	amount.expectedType = "number"
	amount.dataOrigin = {"sourceGraphId": "stage", "sourceNodeId": "add", "sourcePinId": "result", "nodeId": "write", "pinId": "value"}
	var stage := _graph("stage", [
		_block("block:event", [_checkpoint("event"), {"kind": "jump", "target": "block:write"}]),
		_block("block:write", [
			_checkpoint("write"), _write("score", amount),
			{"kind": "branch", "cond": _binary("gte", _state("score"), _constant(5)), "trueTarget": "media", "falseTarget": "wrong"},
		]),
		_block("wrong", [{"kind": "fail", "code": "wrongBranch", "message": "误入假分支"}]),
		_block("media", [
			_checkpoint("media"),
			{"kind": "effect", "effectId": "showBackground", "capabilityScope": "fade", "args": [_constant("bg", "asset"), _constant(0.5), _constant(true)]},
			{"kind": "effect", "effectId": "playMusic", "capabilityScope": "music:2", "args": [_constant("song"), _constant(false), _constant(0.25)]},
			{"kind": "effect", "effectId": "setMusicVolume", "capabilityScope": "music:2", "args": [_constant(0.5), _constant(0.25)]},
			{"kind": "effect", "effectId": "playSound", "capabilityScope": "ambient", "args": [_constant("rain"), _constant(true)]},
			{"kind": "effect", "effectId": "stopMusic", "capabilityScope": "ambient", "args": [_constant(1)]},
			_checkpoint("delay"), {"kind": "suspend", "suspendKind": "time", "payload": _constant(0.25), "resumeTarget": "after"},
			{"kind": "fail", "code": "replayed", "message": "未跳转至恢复目标"},
		]),
		_block("after", [
			_checkpoint("after"),
			{"kind": "effect", "effectId": "writeState", "args": [_constant("player"), _constant("saved"), _state("score")], "valueType": "number"},
			{"kind": "effect", "effectId": "setOutput", "args": [_constant("answer"), _state("saved", "player")]},
			{"kind": "return"},
		]),
	])
	stage.inputTypes = {"gain": "number"}
	stage.inputDefaults = {"gain": 3}
	stage.outputTypes = {"answer": "number"}
	var variables := {"score": 2}
	var machine := Machine.new()
	var programs: Dictionary = JSON.parse_string(JSON.stringify({"stage": stage}, "", false))
	machine.configure(programs, variables, [{"graphId": "stage", "nodeId": "media"}])
	var at_media := machine.start("stage")
	_check(at_media.status == "paused" and at_media.site.nodeId == "media" and at_media.site.entry == "exec_in", "断点应在媒体节点之前暂停")
	_check(_kinds(at_media) == ["event", "node", "output", "input", "write", "branch"], "数据连线与写入顺序")
	_check(at_media.entries[2].nodeId == "add" and at_media.entries[3].sourceNodeId == "add" and at_media.entries[3].value == 5, "跟踪实际使用的数据边")
	_check(variables.score == 5 and at_media.entries[5].pinId == "true", "原地修改宿主变量并选择真分支")
	at_media.site.stack[0].graphId = "外部修改"
	var still_paused := machine.resume()
	_check(still_paused.status == "paused" and still_paused.site.stack[0].graphId == "stage" and still_paused.entries.is_empty(), "暂停快照与执行栈隔离")
	var expected := [
		{"id": "showBackground", "scope": "fade", "args": ["bg", 0.5, true]},
		{"id": "playMusic", "scope": "music:2", "args": ["song", false, 0.25]},
		{"id": "setMusicVolume", "scope": "music:2", "args": [0.5, 0.25]},
		{"id": "playSound", "scope": "ambient", "args": ["rain", true]},
		{"id": "stopMusic", "scope": "ambient", "args": [1.0]},
	]
	var packet := machine.debug("continue")
	for command in expected:
		_check(packet.status == "running" and packet.get("effect") == command, "媒体动作不符 " + command.id)
		var observed := machine.debug("breakpoints", [])
		_check(not observed.has("effect") and observed.entries.is_empty(), "调试更新不得重新派发动作")
		packet = machine.resume()
	_check(packet.status == "waiting" and packet.seconds == 0.25 and _kinds(packet) == ["node", "wait"], "定时挂起")
	_check(not variables.has("saved"), "等待期间不得提前写入")
	variables.score = 12
	machine.debug("pause")
	var after := machine.resume()
	_check(after.status == "paused" and after.site.nodeId == "after" and after.entries[0].time == 0.25, "恢复时按请求暂停并推进逻辑时间")
	var done := machine.debug("continue")
	_check(done.status == "completed" and done.outputs.answer == 12 and variables.saved == 12, "恢复时读取宿主最新变量")
	_check(_kinds(done) == ["node", "write", "return"] and done.entries[0].sequence == after.entries[0].sequence + 1, "恢复后只发送新增轨迹")
	var rejected := machine.resume()
	_check(rejected.status == "failed" and rejected.code == "invalidContinuation", "完成后拒绝重复恢复")
	variables.score = 0
	var wrong := machine.start("stage", {"gain": 1})
	_check(wrong.status == "failed" and wrong.code == "wrongBranch" and wrong.entries.back().kind == "stop", "假分支保留失败代码")
	return true


func _saved_action() -> bool:
	var reference := _constant("visual_0", "string")
	var overrides := {"kind": "makeRecord", "schemaId": "savedActionOverrides", "fields": {"object_duration": _state("duration")}}
	var action := {"kind": "effect", "effectId": "savedAction", "args": [reference, overrides]}
	var graph := _graph("visual", [_block("entry", [action, _write("done", _constant(true)), {"kind": "return"}])])
	var variables := {"duration": 0.5, "reference": "visual_0"}
	var machine := Machine.new()
	machine.configure({"visual": graph}, variables, [])
	var packet := machine.start("visual")
	var expected := {"id": "savedAction", "scope": "", "args": ["visual_0", {"object_duration": 0.5}]}
	_check(packet.status == "running" and packet.get("effect") == expected and not variables.has("done"), "保存演出仅派发预编译标识和求值后的覆盖字段")
	var finished := machine.resume()
	_check(finished.status == "completed" and not finished.has("effect") and variables.get("done") == true, "恢复后继续执行且不重复派发保存演出")
	variables.erase("done")
	for invalid in [
		[_constant('{"kind":"pause","seconds":1}'), overrides], [_constant("visual_0/next"), overrides],
		[_constant("visual_0\n"), overrides], [_constant(0), overrides], [_state("reference"), overrides],
		[reference, _constant({})], [reference, {"kind": "makeRecord", "schemaId": "savedActionOverrides", "fields": {"kind": _constant("pause")}}],
		[reference, overrides, _constant("extra")],
	]:
		action.args = invalid
		var rejected := machine.start("visual")
		_check(rejected.status == "failed" and not rejected.has("effect") and not variables.has("done"), "拒绝未受控的保存演出 " + str(invalid))
	return true


func _stage_action_statement(handle: String, values: Dictionary) -> Dictionary:
	var fields: Dictionary = {}
	for key in values:
		fields[key] = _constant(values[key], Machine.STAGE_INPUT_TYPES[key])
	var record := {"kind": "makeRecord", "schemaId": "stageActionInputs", "fields": fields}
	return {"kind": "effect", "effectId": "stageAction", "args": [_constant(handle, "string"), record]}


func _stage_action() -> bool:
	var show := {
		"characterId": "hero", "expressionId": "smile", "instanceId": "2", "lifetime": "line", "hideOthers": false,
		"presetId": "default", "framingId": "", "useDefaultFraming": false,
		"x": 0.75, "y": 1.0, "scale": 1.0, "rotation": -2.0, "layer": 10.0, "duration": 0.5, "wait": true,
	}
	var camera := {"x": 0.0, "y": 0.0, "zoom": 1.25, "rotation": 0.0, "duration": 0.25, "wait": false}
	var shake := {"direction": "horizontal", "duration": 0.5, "amplitude": 12.0, "wait": false}
	var hide := {"characterId": "hero", "instanceId": "2", "duration": 0.0, "wait": true}
	var action := _stage_action_statement("stage_0", show)
	var position_input := _state("position")
	position_input.expectedType = "number"
	position_input.dataOrigin = {"sourceGraphId": "actors", "sourceNodeId": "reader", "sourcePinId": "value", "nodeId": "original_show", "pinId": "x"}
	action.args[1].fields.x = position_input
	action.originId = "origin:original_show"
	var graph := _graph("actors", [_block("entry", [
		_checkpoint("original_show"), action, _stage_action_statement("stage_1", camera),
		_stage_action_statement("stage_2", shake), _stage_action_statement("stage_30", hide),
		_write("done", _constant(true)), {"kind": "return"},
	])])
	graph.originMap.byInstruction[action.originId].authoringNodeType = "showCharacter"
	var machine := Machine.new()
	var variables := {"position": 0.25}
	var programs: Dictionary = JSON.parse_string(JSON.stringify({"actors": graph}, "", false))
	machine.configure(programs, variables, [{"graphId": "actors", "nodeId": "original_show"}])
	var paused := machine.start("actors")
	_check(paused.status == "paused" and paused.site.nodeId == "original_show" and paused.site.entry == "exec_in", "舞台动作按原节点断点暂停")
	_check(paused.entries.is_empty() and not paused.has("effect"), "暂停前不求值也不派发舞台动作")
	variables.position = 0.75
	var packet := machine.debug("continue")
	_check(_kinds(packet) == ["node", "output", "input"], "舞台动作仅求值一次并保留数据来源")
	_check(packet.entries.size() == 3 and packet.entries[2].sourceNodeId == "reader" and packet.entries[2].nodeId == "original_show" and packet.entries[2].pinId == "x" and packet.entries[2].value == 0.75, "动态位置保留原始数据边")
	for arguments in [["stage_0", show], ["stage_1", camera], ["stage_2", shake], ["stage_30", hide]]:
		var expected := {"id": "stageAction", "scope": "", "args": arguments}
		_check(packet.status == "running" and packet.get("effect") == expected and not variables.has("done"), "舞台动作仅派发句柄和输入值 " + arguments[0])
		packet = machine.resume()
	_check(packet.status == "completed" and not packet.has("effect") and variables.get("done") == true, "恢复后继续执行且不重复派发舞台动作")
	return true


func _invalid_stage_actions() -> bool:
	var action := _stage_action_statement("stage_3", {"direction": "vertical", "duration": 0.5, "amplitude": 12, "wait": true})
	var reference: Dictionary = action.args[0]
	var record: Dictionary = action.args[1]
	var graph := _graph("invalid_stage", [_block("entry", [action, _write("done", _constant(true))])])
	var machine := Machine.new()
	var variables := {"handle": "stage_3", "payload": {"kind": "pause"}}
	machine.configure({"invalid_stage": graph}, variables, [])
	var invalid := [
		[], [reference], [reference, record, _constant(1)], [_state("handle"), record],
		[_constant("stage_3"), record], [_constant(3, "string"), record], [reference, _constant({})],
		[reference, {"kind": "makeRecord", "schemaId": "savedActionOverrides", "fields": record.fields}],
		[reference, {"kind": "makeRecord", "schemaId": "stageActionInputs"}],
		[reference, {"kind": "makeRecord", "schemaId": "stageActionInputs", "fields": []}],
		[reference, {"kind": "makeRecord", "schemaId": "stageActionInputs", "fields": {}}],
	]
	for handle in ['{"kind":"pause","seconds":1}', "original_show", "visual_3", "stage_", "stage_-1", "stage_3/next", "stage_3\n", "stage_３"]:
		invalid.append([_constant(handle, "string"), record])
	for key in ["kind", "action", "object_duration", "exec_in", "transition", "easing", 1]:
		var extra := record.duplicate(true)
		extra.fields[key] = _constant("unknown")
		invalid.append([reference, extra])
	for field in [
		["direction", _state("payload")], ["direction", _constant([])], ["direction", _constant(null)],
		["direction", _constant(1)], ["wait", _constant(0)], ["duration", _constant("0.5")],
		["amplitude", _constant(INF)], ["amplitude", _constant(NAN)], ["wait", true],
	]:
		var malformed := record.duplicate(true)
		malformed.fields[field[0]] = field[1]
		invalid.append([reference, malformed])
	for arguments in invalid:
		action.args = arguments
		var rejected := machine.start("invalid_stage")
		_check(rejected.status == "failed" and not rejected.has("effect") and not variables.has("done"), "拒绝非法舞台动作 " + str(arguments))
	action.args = [reference, record]
	for scope in ["", "music"]:
		action.capabilityScope = scope
		var rejected := machine.start("invalid_stage")
		_check(rejected.status == "failed" and not rejected.has("effect") and not variables.has("done"), "舞台动作不得指定权限作用域")
	return true


func _stage_bindings() -> bool:
	var enter := {"mode": "move", "duration": 0.5}
	var expression := {"mode": "fade", "duration": 0.7}
	var exit_rule := {"mode": "dissolve", "duration": 0.8}
	var context := {"speakerId": "a", "actorTransitions": {"exit": exit_rule}}
	var show := {
		"values": {"characterId": "", "y": 1.0}, "speakerId": "a", "runtime": ["x", "scale", "layer", "duration", "wait", "hideOthers"],
		"inheritedDuration": ["enter"], "preset": false,
		"frame": {"origin": {"x": 0.1, "y": -0.8}, "unit": {"x": 0.3, "y": 0.2, "scale": 2.0}},
		"action": {"kind": "show", "actor": {"x": 0.0, "y": 0.0, "scale": 1.0}, "transition": "move",
			"rules": {"enter": enter, "expression": expression}, "wait": false, "duration": 0.0},
	}
	var camera := {"values": {}, "runtime": ["zoom", "duration"], "action": {"kind": "camera"}}
	var actions := {"stage_0": [show], "stage_1": [camera]}
	var pristine := actions.duplicate(true)
	var values := {"characterId": "", "x": 0.2, "y": 1.0, "scale": 0.5, "layer": 3.0, "duration": 1.2, "wait": true, "hideOthers": true}
	var result := StageBinding.resolve(actions, "stage_0", values, context, {})
	var actor: Dictionary = result.action.actor
	_check(result.action.hideOthers and not actor.has("hideOthers"), "隐藏指令不写入角色姿态")
	var narration := show.merged({"speakerId": "", "action": {"kind": "skip"}}, true)
	_check(StageBinding.resolve({"stage_0": [show, narration]}, "stage_0", values, {}, {}) == {"skip": true}, "旁白不显示角色也不清场")
	_check(is_equal_approx(actor.x, 0.4) and is_equal_approx(actor.y, 0.7) and actor.scale == 1.0 and actor.layer == 3.0, "运行时构图按原始坐标、缩放及层级计算")
	_check(result.action.wait and result.action.duration == 1.2 and result.action.rules.enter.duration == 1.2, "动态时长与等待")
	_check(result.action.rules.expression == expression and result.action.exitRule == exit_rule, "动态时长不覆盖更新和离场配置")
	var changed := StageBinding.resolve(actions, "stage_0", values, context, {"enter": expression, "exit": enter})
	_check(changed.action.rules.enter == expression and changed.action.exitRule == enter and actions == pristine, "嵌套调用覆盖不污染预编译动作")
	var zoom := StageBinding.resolve(actions, "stage_1", {"zoom": 1.25, "duration": 0.2}, {}, {})
	_check(zoom.action.zoom == 1.25 and zoom.action.transitionDuration == 0.2 and zoom.action.duration == 0.2, "镜头动态时长同步更新")
	for invalid in [{"characterId": "b"}, {"extra": 2}, {"wait": 1}, {"hideOthers": 1}, {"duration": -1}, {"layer": 1.5}, {"x": INF}, {"scale": true}]:
		_check(StageBinding.resolve(actions, "stage_0", values.merged(invalid, true), context, {}).has("error"), "拦截非法输入：" + str(invalid))
	_check(StageBinding.resolve(actions, "stage_0", values, {"speakerId": "b"}, {}).has("error"), "禁止串用另一位说话人的立绘")
	_check(StageBinding.resolve(actions, "stage_1", {"zoom": 0, "duration": 1}, {}, {}).has("error"), "镜头缩放不可为零")
	_check(StageBinding.resolve(actions, "stage_1", {"zoom": 1}, {}, {}).has("error"), "镜头缺少动态输入")
	var sound := {"kind": "audioClip", "duration": 0.0, "offset": 0.0, "sourceDuration": 4.0, "volume": 0.0, "bus": "voice"}
	var bindings := {"visual_1": [{"values": {"clip_bus": "voice"}, "runtime": ["clip_duration", "clip_offset", "clip_volume", "clip_fadeIn", "clip_fadeOut"], "action": sound}]}
	var clip_inputs := {"clip_bus": "voice", "clip_duration": 3.0, "clip_offset": 2.5, "clip_volume": 0.7, "clip_fadeIn": 1.0, "clip_fadeOut": 1.2}
	var clip := StageBinding.resolve(bindings, "visual_1", clip_inputs, {}, {})
	_check(clip.action.duration == 1.5 and clip.action.offset == 2.5 and clip.action.volume == 0.7 and clip.action.fadeIn == 1.0 and clip.action.fadeOut == 1.2, "先执行音频动态覆盖，再裁剪素材长度")
	_check(sound.duration == 0.0 and sound.offset == 0.0 and sound.volume == 0.0, "动态音频参数不污染共享模板")
	for invalid in [{"clip_volume": 1.01}, {"clip_offset": -1}, {"clip_duration": true}, {"clip_fadeIn": -1}, {"clip_fadeOut": -2}, {"clip_bus": "music"}]:
		_check(StageBinding.resolve(bindings, "visual_1", clip_inputs.merged(invalid, true), {}, {}).has("error"), "拒绝无效音频片段覆盖 " + str(invalid))
	return true


func _nested_transitions() -> bool:
	var enter := {"mode": "move", "duration": 0.3}
	var exit_rule := {"mode": "dissolve", "duration": 0.5}
	var stage := _stage_action_statement("stage_0", {"x": 0.5})
	var inner_call := {"kind": "callGraph", "graphId": "inner", "args": {}, "actorTransitions": {"enter": enter}}
	var middle_call := {"kind": "callGraph", "graphId": "middle", "args": {}, "actorTransitions": {"enter": exit_rule, "exit": exit_rule}}
	var programs := {
		"inner": _graph("inner", [_block("first", [stage, {"kind": "return"}])]),
		"middle": _graph("middle", [_block("first", [inner_call, stage, {"kind": "return"}])]),
		"outer": _graph("outer", [_block("first", [middle_call, stage, {"kind": "return"}])]),
	}
	var machine := Machine.new()
	machine.configure(programs, {}, [])
	var first := machine.start("outer")
	_check(first.effect.actorTransitions == {"enter": enter, "exit": exit_rule}, "子图仅替换显式指定的过渡")
	_check(machine.resume().effect.actorTransitions == middle_call.actorTransitions, "返回父图后恢复父图的过渡")
	_check(not machine.resume().effect.has("actorTransitions") and machine.resume().status == "completed", "最外层不残留子图过渡")
	for invalid in [{"unknown": enter}, {"enter": {"mode": "move", "duration": -1}}, {"exit": {"mode": "other", "duration": 0.5}}, false]:
		inner_call.actorTransitions = invalid
		machine.configure(programs, {}, [])
		_check(machine.start("outer").status == "failed", "拦截无效嵌套过渡 " + str(invalid))
	return true


func _calls_and_steps() -> bool:
	var child := _graph("child", [
		_block("entry", [
			_checkpoint("childStart"), _write("private", {"kind": "readArg", "inputId": "number"}, "call"),
			{"kind": "suspend", "suspendKind": "time", "payload": 0}, _checkpoint("childAfter"),
			{"kind": "return", "outputs": {"answer": _binary("add", _state("private", "call"), _constant(1))}},
		]),
	])
	child.inputTypes = {"number": "number"}
	child.stateTypes = {"private": "number"}
	child.outputTypes = {"answer": "number"}
	var caller := _graph("caller", [
		_block("first", [
			_checkpoint("call"),
			{"kind": "callGraph", "graphId": "child", "args": {"number": _constant(4)}, "resultSlots": {"answer": "call:call:answer"}, "originId": "origin:call", "nextTarget": "last"},
		]),
		_block("last", [
			_checkpoint("callerAfter"),
			{"kind": "return", "outputs": {"answer": _local("call:call:answer"), "private": _state("private", "call")}},
		]),
	])
	caller.stateDefaults = {"private": 99}
	caller.outputDefaults = {"kept": true}
	var machine := Machine.new()
	var variables: Dictionary = {}
	machine.configure({"caller": caller, "child": child}, variables, [{"graphId": "caller", "nodeId": "call"}])
	var source := {"nodeId": "passage", "lineId": "line", "actionIndex": 3}
	var supplied := source.duplicate()
	var before := machine.start("caller", {}, supplied)
	supplied.clear()
	_check(before.status == "paused" and before.entries.is_empty(), "断点节点本身尚未执行")
	_check(before.site.stack[0].get("objectEvent") == source, "首次断点保留对象事件的原始指令下标")
	var inside := machine.debug("stepInto")
	_check(inside.status == "paused" and inside.site.nodeId == "childStart" and inside.site.invocationId == 2, "步入子图")
	_check(inside.site.stack[0].get("objectEvent") == source, "步入子图保留根帧的对象事件来源")
	_check(inside.site.stack[1] == {"graphId": "child", "id": 2, "parentId": 1, "callNodeId": "call"}, "子图调用帧来源")
	_check(_kinds(inside) == ["node", "enter"], "检查点跳过一次后记录调用")
	var cleared := machine.debug("clear")
	_check(cleared.status == "paused" and cleared.entries.is_empty() and cleared.site == inside.site, "清空轨迹保持暂停和根帧来源")
	var waiting := machine.debug("stepOut")
	_check(waiting.status == "waiting" and waiting.seconds == 0.0, "零秒挂起仍交还控制权")
	var outside := machine.resume()
	_check(outside.status == "paused" and outside.site.nodeId == "callerAfter" and outside.site.stack.size() == 1, "跨等待步出子图")
	_check(outside.site.stack[0].get("objectEvent") == source, "跨等待步出后根帧来源不变")
	var done := machine.debug("continue")
	_check(done.status == "completed" and done.outputs.answer == 5 and done.outputs.private == 99 and done.outputs.kept and variables.is_empty(), "调用帧变量隔离与默认输出")
	for packet in [inside, waiting, outside, done]:
		for entry: Dictionary in packet.entries:
			_check(entry.stack[0].get("objectEvent") == source, "%s 轨迹丢失对象事件来源" % entry.kind)
			_check(entry.stack.size() == 1 or not entry.stack[1].has("objectEvent"), "%s 轨迹错误标记子图帧" % entry.kind)
	var ordinary := machine.start("caller")
	_check(not ordinary.site.stack[0].has("objectEvent"), "同图普通调用断点沿用了上次对象事件来源")
	var over := machine.debug("stepOver")
	_check(over.status == "waiting", "步过期间保留等待")
	for entry: Dictionary in over.entries:
		for frame: Dictionary in entry.stack:
			_check(not frame.has("objectEvent"), "普通调用轨迹沿用了上次对象事件来源")
	var stopped := machine.resume()
	_check(stopped.status == "paused" and stopped.site.nodeId == "callerAfter", "步过不在子图暂停")
	return true


func _sequence_loop() -> bool:
	var counter := _local("loop:count:index")
	var graph := _graph("loop", [
		_block("entry", [{"kind": "pushSuccessors", "targets": ["init", "loop", "check"]}]),
		_block("init", [_write("sum", _constant(0))]),
		_block("loop", [
			_checkpoint("count"),
			{"kind": "evalToLocal", "slot": counter.slot, "expr": {"kind": "unary", "op": "integer", "operand": _constant(1)}},
			{"kind": "jump", "target": "test"},
		]),
		_block("test", [{
			"kind": "branch", "cond": _binary("lte", counter, _constant(3)), "trueTarget": "dispatch",
			"falseTarget": "ir:end", "truePinId": "loop_body", "falsePinId": "completed", "originId": "origin:count",
		}]),
		_block("dispatch", [{"kind": "pushSuccessors", "targets": ["body", "increment"]}]),
		_block("body", [
			_checkpoint("body"), _write("sum", _binary("add", _state("sum"), counter)),
			{"kind": "suspend", "suspendKind": "time", "payload": 0.5, "resumeTarget": "ir:end"},
		]),
		_block("increment", [
			{"kind": "evalToLocal", "slot": counter.slot, "expr": _binary("add", counter, _constant(1))},
			{"kind": "jump", "target": "test"},
		]),
		_block("check", [{
			"kind": "switch", "key": _state("sum"), "keyType": "number", "table": {"6": "chosen", "\"6\"": "wrong"},
			"casePinIds": {"6": "case_result"}, "defaultTarget": "wrong",
		}]),
		_block("chosen", [{"kind": "return", "outputs": {"result": _state("sum")}}]),
		_block("wrong", [{"kind": "fail", "code": "wrongKey", "message": "选择了文字键或默认分支"}]),
		_block("ir:end", []),
	])
	var variables: Dictionary = {}
	var machine := Machine.new()
	machine.configure({"loop": graph}, variables, [{"graphId": "loop", "nodeId": "body"}])
	var packet := machine.start("loop")
	for subtotal in [1, 3, 6]:
		_check(packet.status == "paused" and packet.site.nodeId == "body", "每轮回到同一断点仍应暂停")
		_check(packet.entries[-1].nodeId == "count" and packet.entries[-1].pinId == "loop_body", "每轮判断属于循环节点")
		var pending := machine.debug("continue")
		_check(pending.status == "waiting" and variables.sum == subtotal, "顺序任务与循环体只执行一次")
		packet = machine.resume()
	_check(packet.status == "completed" and packet.outputs.result == 6, "挂起后保留待执行后继栈")
	_check(packet.entries[-3].nodeId == "count" and packet.entries[-3].pinId == "completed", "等待后全部完成仍属于循环节点")
	_check(packet.entries[-2].pinId == "case_result" and packet.entries[-1].time == 1.5, "多路分支引脚及累计时间")
	return true


func _expressions() -> bool:
	var forbidden := _binary("/", _constant(1), _constant(0))
	var transform := {"kind": "makeRecord", "schemaId": "uiTransform", "fields": {"opacity": _constant(0.75)}}
	var choice := {
		"kind": "selectByKey", "keyType": "string", "valueType": "number", "keyExpr": _constant("1"),
		"cases": {"1": forbidden, "\"1\"": _constant(4)}, "defaultExpr": forbidden,
	}
	var results := {
		"value": {"kind": "lazyBranch", "condExpr": _binary("xor", _constant(false), _constant(true)), "thenExpr": choice, "elseExpr": forbidden},
		"formatted": {"kind": "formatText", "format": _constant("{value}/{value}"), "value": {"kind": "unary", "op": "not", "operand": _constant(true)}},
		"opacity": {"kind": "getField", "record": transform, "field": "opacity"},
		"equal": _binary("eq", _constant(true), _constant(1)),
		"compare": _binary("gt", _constant("10"), _constant("2")),
		"modulo": _binary("%", _constant(-5), _constant(2)),
		"ratio": _binary("div", _constant(1), _constant(2)),
		"nullable": _constant(null),
		"items": {"kind": "readArg", "inputId": "items", "dataType": "list"},
	}
	var graph := _graph("pure", [_block("start", [
		{"kind": "suspend", "suspendKind": "time", "payload": 1},
		{"kind": "return", "outputs": results},
	])])
	var inputs := {"items": [1, 2]}
	var machine := Machine.new()
	machine.configure({"pure": graph}, {}, [])
	machine.start("pure", inputs)
	inputs.items.append(3)
	var packet := machine.resume()
	_check(packet.status == "completed", "延迟求值只读取命中项")
	var outputs: Dictionary = packet.outputs
	_check(outputs.value == 4 and outputs.formatted == "False/False" and outputs.opacity == 0.75, "多路选择、布尔格式、变换字段")
	_check(not outputs.equal and outputs.compare and outputs.modulo == -1 and outputs.ratio == 0.5, "严格相等、数值关系、余数与除法")
	_check(outputs.has("nullable") and outputs.nullable == null and outputs.items.size() == 2, "显式空值与输入深拷贝")
	return true


func _numeric_cases() -> bool:
	var vectors := [
		["clamp", [-3, 0, 10], 0], ["clamp", [13, 0, 10], 10], ["clamp", [13, 4, 4], 4],
		["abs", [-3.75], 3.75], ["abs", [-0.0], 0],
		["round", [2.5], 3], ["round", [-2.5], -3], ["round", [-0.5], -1],
		["round", [0.49999999999999994], 0], ["round", [-0.49999999999999994], 0],
		["round", [4503599627370497], 4503599627370497], ["round", [-4503599627370497], -4503599627370497],
		["round", [-1.2], -2, "floor"], ["round", [-1.2], -1, "ceil"], ["round", [-1.8], -1, "truncate"],
		["inRange", [0, 0, 1, true, true], true], ["inRange", [0, 0, 1, false, true], false],
		["inRange", [1, 0, 1, true, true], true], ["inRange", [1, 0, 1, true, false], false],
		["nearlyEqual", [1, 1.25, 0.25], true], ["nearlyEqual", [1, 1.5, 0.25], false], ["nearlyEqual", [-5, -5, 0], true],
		["mapRange", [25, 0, 100, 0, 1, true], 0.25], ["mapRange", [75, 100, 0, 0, 1, true], 0.25],
		["mapRange", [150, 0, 100, 0, 2, true], 2], ["mapRange", [150, 0, 100, 0, 2, false], 3],
		["lerp", [10, 30, 0.25, true], 15], ["lerp", [10, 30, -1, true], 10],
		["lerp", [10, 30, -1, false], -10], ["lerp", [1, 1, 18014398509481984, false], 0],
	]
	var machine := Machine.new()
	for vector in vectors:
		var expression := _pure(vector[0], vector[1], vector[3] if vector.size() == 4 else "nearest")
		expression.expectedType = "boolean" if vector[2] is bool else "number"
		var graph := _graph("numeric", [_block("entry", [{"kind": "return", "outputs": {"value": expression}}])])
		machine.configure({"numeric": graph}, {}, [])
		var packet := machine.start("numeric")
		_check(packet.status == "completed" and packet.outputs.value == vector[2], "数值向量 " + str(vector))
	return true


func _page_scope() -> bool:
	var machine := Machine.new()
	var variables := {"key": 100}
	var values := {"key": 4, "text": "初始", "flag": false}
	var read := _state("key", "page")
	read.pageExpr = _constant("ui:say", "ui")
	var increment := _write("key", _binary("add", read, _constant(1)), "page")
	var caption := _write("text", _constant("已完成"), "page")
	var enable := _write("flag", _constant(true), "page")
	for operation in [increment, caption, enable]:
		operation.args.append(_constant("ui:say", "ui"))
	var graph := _graph("button", [_block("entry", [increment, caption, enable, {"kind": "return"}])])
	machine.configure_ui({"button": graph}, variables, Callable(), "ui:say", values)
	var result := machine.start("button")
	_check(result.status == "completed" and values.key == 5 and values.text == "已完成" and values.flag == true, "本页数值、文字和开关应可独立读写 " + str(result.get("message", values)))
	var expected := values.duplicate()
	machine.configure({"button": graph}, variables, [])
	result = machine.start("button")
	_check(result.status == "failed" and result.message.contains("作用域"), "重新配置为剧情时移除页面权限")
	for invalid in [["key", 1, "ui:main"], ["unknown", 1, "ui:say"], ["text", 1, "ui:say"], ["flag", "开", "ui:say"]]:
		var write := _write(invalid[0], _constant(invalid[1]), "page")
		write.args.append(_constant(invalid[2], "ui"))
		var broken := _graph("broken", [_block("entry", [write, {"kind": "return"}])])
		machine.configure_ui({"broken": broken}, variables, Callable(), "ui:say", values)
		result = machine.start("broken")
		_check(result.status == "failed" and result.message.contains("页面"), "拒绝向错误页面、未声明变量或错误类型写入")
	machine.configure_ui({"button": graph}, variables, Callable(), "ui:main", values)
	result = machine.start("button")
	_check(result.status == "failed" and result.message.contains("读取其他页面"), "不能跨页读取同名变量")
	_check(variables == {"key": 100} and values == expected, "无效页面读写不能改动任何变量")
	return true


func _panel_scope() -> bool:
	var definition := {"pageId": "shared", "inputs": {}, "outputs": {"total": 0}, "pageDefaults": {"count": 1},
		"pageProperties": {"caption": {"componentId": "sign", "initial": "原文"}},
		"videoControls": {"pause": {"componentId": "clip", "operation": "pause"}},
		"timers": [{"entry": 0, "interval": 1.0, "repeat": true}]}
	var state := StoryState.new()
	state.variables = {"points": 0}
	state.open_page(definition)
	var parent := StoryState.PageInstance.new(definition)
	var panel := StoryState.PageInstance.new(definition)
	var identity := _constant("shared", "ui")
	var change := _write("count", _constant(4), "page")
	change.args.append(identity)
	var steps := [_write("points", _constant(2)), change]
	for edit in [{"caption": "菜单"}, {"pause": true}]:
		steps.append({"kind": "effect", "effectId": "writeUiProperties", "capabilityScope": "page", "args": [identity, _constant(edit)]})
	var wait_step := {"kind": "suspend", "suspendKind": "time", "payload": 0.5}
	var output := {"kind": "effect", "effectId": "writePageOutputs", "capabilityScope": "page", "args": [identity, _constant({"total": 7})]}
	var library := {"helpers": {}, "entries": [
		_graph("pending", [_block("entry", steps + [wait_step, {"kind": "return"}])]),
		_graph("invalid", [_block("entry", steps + [output, {"kind": "return"}])])]}
	var changed: Array[String] = []
	var cancelled := UiEvent.new(panel)
	_check(cancelled.execute(state, library, [0], changed, true).is_empty() and cancelled.waiting(), "菜单蓝图没有进入等待")
	cancelled.cancel()
	var problem := UiEvent.new(panel).execute(state, library, [1], changed)
	_check(problem.contains("页面结果") and state.page_outputs.total == 0, "菜单借用了下层游戏页的结果接口")
	var pending := UiEvent.new(panel)
	_check(pending.execute(state, library, [0], changed, true).is_empty() and pending.waiting(), "菜单取消后不能重新触发")
	_check(changed.is_empty() and state.variables.points == 0 and panel.values.count == 1 and panel.properties.overrides.is_empty()
		and panel.properties.media_commands.is_empty(), "取消、失败或等待期间提前提交了界面修改")
	_check(pending.advance(0.5, changed).is_empty() and not pending.waiting() and state.variables.points == 2 and changed == ["points"], "菜单等待完成后没有提交作品参数")
	panel.triggers.advance(0.25, Callable())
	_check(panel.values.count == 4 and panel.properties.overrides == {"caption": "菜单"} and panel.properties.media_commands.size() == 1
		and panel.triggers.snapshot() == [0.75], "菜单没有独立提交变量、属性、播放指令和计时")
	for other in [parent, state.current_page]:
		_check(other.values.count == 1 and other.properties.overrides.is_empty() and other.properties.media_commands.is_empty()
			and other.triggers.snapshot() == [1.0], "同一页面的不同实例互相覆盖")
	return true


func _page_motion() -> bool:
	var channel := StoryState.PageProperties.new()
	var target := "sign:front"
	var key := "x:" + target
	var clip := {"operation": "playUiAnimation", "animationId": "slide", "mode": "forward", "duration": 1.0,
		"tracks": [{"key": key, "keys": [{"time": 1.0, "value": 0.75, "easing": "linear"}]}]}
	var tween := {"operation": "animateUiProperty", "componentId": target, "property": "x", "easing": "step"}
	channel.setup({"pageProperties": {key: {"componentId": target, "initial": 0.25, "name": "位置"}},
		"animationControls": {"forward": clip, "reverse": clip.merged({"mode": "reverse"}, true), "step": tween,
			"stop": {"operation": "stopUiAnimation", "componentId": target, "property": "all"}}})
	var forward := {"forward": 0, "speed": 1.0, "fromCurrent": false, "wait": false}
	_check(channel.write(forward, Callable()).is_empty(), "无限循环启动")
	channel.advance_motion(2.5)
	_check(channel.display(key) == 0.5, "循环保留首个关键帧前的设计起点")
	var transaction := StoryState.PageProperties.new()
	transaction.begin_event(channel, true)
	var reverse := {"reverse": 1, "speed": 2.0, "fromCurrent": true, "wait": true}
	_check(transaction.write(reverse, Callable()).is_empty() and transaction.motion.wait_seconds == 0.25, "沿用进度换向时只等待剩余行程")
	transaction.advance_motion(0.125)
	channel.show_motion(transaction.motion)
	_check(channel.display(key) == 0.375 and channel.read(key, {}) == 0.5, "倒放预演不能提前写入原实例")
	transaction.advance_motion(0.125)
	_check(channel.display(key) == 0.25 and transaction.motion.tracks.is_empty(), "倒放精确回到捕获的初始值")
	channel.show_motion(null)
	channel.advance_motion(0.25)
	_check(channel.display(key) == 0.625, "取消预演后原无限轨道仍可继续")
	_check(channel.write({"stop": true}, Callable()).is_empty() and channel.display(key) == 0.75, "按对象停止并跳到终点")
	var step := {"step": 0.0, "duration": 1.0, "wait": false}
	_check(channel.write(step, Callable()).is_empty(), "瞬切轨道启动")
	for tick in 9:
		channel.advance_motion(0.1)
	_check(channel.display(key) == 0.75, "瞬切等待期间保留原值")
	channel.advance_motion(0.1)
	_check(channel.display(key) == 0.0 and channel.motion.tracks.is_empty(), "瞬切累计时长到达时执行")
	channel.write(forward, Callable())
	channel.write({key: 0.1}, Callable())
	channel.advance_motion(0.5)
	_check(channel.display(key) == 0.1 and channel.motion.tracks.is_empty(), "赋值替换旧轨道")
	channel.write(forward, Callable())
	channel.write(key, Callable())
	channel.advance_motion(0.5)
	_check(channel.read(key, {}) == 0.25 and channel.overrides.is_empty(), "重置不被旧轨道覆盖")
	return true


func _page_question() -> bool:
	var machine := Machine.new()
	var incoming := _state("prompt", "pageInput")
	incoming.pageExpr = _constant("counter", "ui")
	var payload := {"kind": "makeRecord", "schemaId": "confirmation", "fields": {
		"owner": _constant("counter"), "message": incoming,
		"definition": _constant({"page": 0, "messageInputId": "title", "inputs": {"title": ""}}),
		"answers": _constant([{"accepted": false, "out_points": 3}, {"accepted": true, "out_points": 7}]),
	}}
	var question := {"kind": "suspend", "suspendKind": "confirm", "payload": payload, "resultSlot": "answer"}
	var updates := {"kind": "makeRecord", "schemaId": "pageOutputs", "fields": {
		"total": {"kind": "getField", "record": _local("answer"), "field": "out_points"},
	}}
	var write := {"kind": "effect", "effectId": "writePageOutputs", "capabilityScope": "page", "args": [_constant("counter"), updates]}
	var graph := _graph("dialog", [_block("entry", [question, write, {"kind": "return"}])])
	for accepted in [false, true]:
		var call := PageCall.new({"prompt": "继续记录吗？"}, {"total": 0})
		machine.configure_ui({"dialog": graph}, {}, Callable(), "counter", {}, null, call)
		var result := machine.start("dialog")
		_check(result.status == "waiting" and result.question.inputs.title == "继续记录吗？", "确认框没有使用页面输入")
		_check(machine.resume().status == "waiting" and call.outputs.total == 0, "未回答确认就继续执行了页面蓝图")
		_check(machine.resume(accepted).status == "completed" and call.outputs.total == (7 if accepted else 3), "确认回答没有交给本次调用")
		_check(machine.resume(not accepted).status == "failed", "重复回答继续执行了已完成的蓝图")
	machine.configure({"dialog": graph}, {}, [])
	_check(machine.start("dialog").status == "failed", "剧情蓝图越权使用了游戏页面接口")
	return true


func _page_story() -> bool:
	var machine := Machine.new()
	var playback := {"kind": "suspend", "suspendKind": "story", "payload": {"owner": "counter", "playback": 0}, "resumeTarget": "empty"}
	var graph := _graph("read", [
		_block("main", [{"kind": "pushSuccessors", "targets": ["branch", "read", "finish"]}]),
		_block("branch", [{"kind": "branch", "cond": _constant(true), "trueTarget": "read", "falseTarget": "empty"}]),
		_block("read", [playback]), _block("empty", []),
		_block("finish", [{"kind": "return", "outputs": {"number": _constant(42)}}]),
	])
	graph.outputTypes = {"number": "number"}
	var call := PageCall.new({}, {})
	machine.configure({"read": graph}, {}, [])
	_check(machine.start("read").status == "failed", "普通蓝图不能进入游戏页剧情")
	machine.configure_ui({"read": graph}, {}, Callable(), "other", {}, null, call)
	_check(machine.start("read").status == "failed", "不能借用其他游戏页的入口")
	machine.configure_ui({"read": graph}, {}, Callable(), "counter", {}, null, call)
	var result := machine.start("read")
	for visit in [1, 2]:
		_check(result.status == "waiting" and result.get("playback") == 0, "没有按顺序进入剧情")
		_check(machine.resume().status == "waiting", "没有收到剧情返回就继续执行")
		var saved := machine.story_checkpoint()
		_check(saved.get("visits") == visit and saved.get("choices") == [true], "未保存分支和执行顺序")
		if saved.is_empty():
			return false
		var invalid := {"frame": saved.merged({"choices": ["unexpected"]}, true), "playback": 0}
		_check(machine.start("read", {}, {}, "", 100, invalid).status == "failed", "错误执行路径被接受")
		result = machine.start("read", {}, {}, "", 100, {"frame": saved, "playback": 0})
	_check(result.status == "completed" and result.outputs.get("number") == 42, "返回后遗漏依次执行的末尾操作")
	return true


func _failures_and_limits() -> bool:
	var bad_version := _pure("abs", [1])
	bad_version.semanticVersion.version = 2
	bad_version.args = [_state("missing")]
	var first_error := _pure("clamp", [true, 0, 1])
	first_error.args[1] = _state("missing")
	var invalid := [
		[bad_version, "数值语义版本"], [first_error, "有限数值"],
		[_pure("clamp", [0, 2, 1]), "最小值"], [_pure("round", [1], "bad"), "取整"],
		[_pure("inRange", [1, 0, 1, 1, true]), "开关值"], [_pure("nearlyEqual", [1, 1, -1]), "允许误差"],
		[_pure("mapRange", [1, 0, 0, 0, 1, false]), "起点"],
		[_pure("lerp", [1.7e308, 1.7e308, 2, false]), "有限数值"],
		[_binary("divide", _constant(5), _constant(0)), "除数"], [_constant(INF), "有限数值"],
		[_constant(true, "number"), "有限数值"], [_constant({"opacity": 2}, "uiTransform"), "变换"],
		[{"kind": "unary", "op": "integer", "operand": _constant(1.5)}, "整数"],
		[_local("unproduced"), "尚未产生"], [_state("key", "page"), "作用域"],
		[_state("key", "preference"), "玩家选项"],
	]
	var machine := Machine.new()
	var variables := {"key": 7}
	for vector in invalid:
		var graph := _graph("invalid", [_block("entry", [_write("forbidden", vector[0]), _write("next", _constant(true))])])
		machine.configure({"invalid": graph}, variables, [])
		var packet := machine.start("invalid")
		_check(packet.status == "failed" and packet.message.contains(vector[1]) and variables.size() == 1, "拒绝非法输入并保留首个错误 " + str(vector))
	var statements := [
		{"kind": "effect", "effectId": "playMusic", "args": [_constant("song"), _constant(false), _constant(0)], "capabilityScope": "music:1"},
		{"kind": "effect", "effectId": "setMusicVolume", "args": [_constant(1), _constant(0)], "capabilityScope": "ambient"},
		{"kind": "effect", "effectId": "setMusicVolume", "args": [_constant(1.1), _constant(0)], "capabilityScope": "music"},
		{"kind": "effect", "effectId": "setMusicVolume", "args": [_constant(1), _constant(-1)], "capabilityScope": "music:3"},
		{"kind": "effect", "effectId": "setMusicVolume", "args": [_constant(true), _constant(0)], "capabilityScope": "music"},
		{"kind": "effect", "effectId": "savedAction", "args": []},
		{"kind": "effect", "effectId": "setOutput", "args": [_constant("answer"), _constant(1)], "valueType": "boolean"},
		_write("key", _constant(9), "page"),
		_write("key", _constant(9), "preference"),
		{"kind": "suspend", "suspendKind": "time", "payload": -1},
		{"kind": "suspend", "suspendKind": "story"},
		{"kind": "branch", "cond": _constant(1), "trueTarget": "entry", "falseTarget": "entry"},
		{"kind": "jump", "target": "unknown"},
		{"kind": "callGraph", "graphId": "missing", "args": {}},
		{"kind": "unknown"},
	]
	for statement in statements:
		var graph := _graph("invalid", [_block("entry", [statement, _write("key", _constant(0))])])
		machine.configure({"invalid": graph}, variables, [])
		var packet := machine.start("invalid")
		_check(packet.status == "failed" and not packet.has("effect") and variables.key == 7, "拒绝非法指令 " + str(statement))
	var broken := _graph("broken", [_block("entry", [_write("key", _constant(12))])])
	broken.diagnostics = [{"code": "unsupportedNode", "message": "未知节点"}]
	machine.configure({"broken": broken}, variables, [])
	var refused := machine.start("broken")
	_check(refused.status == "failed" and variables.key == 7, "带降糖诊断的图不可执行")
	broken.diagnostics = []
	broken.irVersion = 2
	var version := machine.start("broken")
	_check(version.status == "failed" and variables.key == 7, "不兼容 IR 版本不可执行")
	var delayed := _graph("delayed", [_block("entry", [{"kind": "suspend", "suspendKind": "time", "payload": 1}, _write("key", _constant(9))])])
	machine.configure({"delayed": delayed}, variables, [])
	machine.start("delayed")
	delayed.originMap.graphSemanticHash = "changed"
	var changed := machine.resume()
	_check(changed.status == "failed" and changed.code == "invalidContinuation" and variables.key == 7, "等待后拒绝语义指纹已变化的图")
	var recursive := _graph("deep", [_block("entry", [{"kind": "callGraph", "graphId": "deep", "args": {}}])])
	machine.configure({"deep": recursive}, variables, [])
	var overflow := machine.start("deep")
	_check(overflow.status == "failed" and overflow.message.contains("栈深度") and overflow.entries.back().stack.size() == 32, "栈深度预算")
	var forever := _graph("forever", [
		_block("entry", [{"kind": "suspend", "suspendKind": "time", "payload": 0, "resumeTarget": "again"}]),
		_block("again", [{"kind": "jump", "target": "again"}]),
	])
	machine.configure({"forever": forever}, variables, [])
	machine.start("forever")
	var exhausted := machine.resume()
	_check(exhausted.status == "failed" and exhausted.message.contains("步骤预算"), "等待后仍受步骤预算约束")
	return true


func _trace_window() -> bool:
	var statements: Array = []
	for index in 300:
		statements.append(_checkpoint("node%d" % index))
	statements.append(_write("message", _constant("甲".repeat(4001))))
	statements.append({"kind": "return"})
	var graph := _graph("long", [_block("entry", statements)])
	var variables: Dictionary = {}
	var machine := Machine.new()
	machine.configure({"long": graph}, variables, [])
	var packet := machine.start("long")
	_check(packet.status == "completed" and packet.entries.size() == 128 and packet.dropped == 174, "轨迹上限与丢弃计数")
	_check(packet.entries[0].sequence == 175 and packet.entries[-1].sequence == 302, "环形缓冲按执行顺序返回")
	_check(packet.entries[-2].valueTruncated and packet.entries[-2].value.length() == 4000 and variables.message.length() == 4001, "调试截断不改变变量值")
	return true
