extends SceneTree

const Machine = preload("res://blueprint_vm.gd")


func _initialize() -> void:
	var arguments := OS.get_cmdline_user_args()
	if arguments.size() != 1:
		push_error("缺少蓝图对照测试的剧情文件。")
		quit(1)
		return
	var book: Variant = JSON.parse_string(FileAccess.get_file_as_string(arguments[0]))
	if not (book is Dictionary) or not (book.get("programs") is Dictionary) or not (book.get("variables") is Dictionary):
		push_error("剧情文件中缺少蓝图 IR 或变量。")
		quit(1)
		return
	var results: Dictionary = {}
	for graph_id in book.programs:
		if graph_id == "bp_early_return":
			for action in book.nodes.ai_right_room.lines[0].actions:
				if action.kind != "blueprint" or action.blueprintId != graph_id:
					continue
				var inputs: Dictionary = action.inputs
				var key := "%s/%d-%d" % [graph_id, inputs.count, inputs.target]
				results[key] = _capture(book.programs, graph_id, book.variables.duplicate(true), inputs)
			continue
		var conditions: Array = [0, 1] if graph_id == "ai_bp_caution" else [0]
		if graph_id == "ai_bp_patrol":
			conditions = [0, 1, 3]
		for caution in conditions:
			var variables: Dictionary = book.variables.duplicate(true)
			variables.ai_caution = caution
			var case_id := "%s/%d" % [graph_id, caution]
			var segments := _capture(book.programs, graph_id, variables)
			if segments.is_empty():
				push_error("蓝图未完成执行 " + case_id)
				quit(1)
				return
			results[case_id] = segments
		if graph_id == "ai_bp_wire":
			var input_ids: Array = book.programs[graph_id].inputDefaults.keys()
			if input_ids.size() != 1:
				push_error("谨慎值示例应有一个公开输入。")
				quit(1)
				return
			var override_inputs: Dictionary = {}
			for action in book.nodes.ai_memory.lines[0].actions:
				if action.kind == "blueprint" and action.blueprintId == graph_id:
					override_inputs = action.get("inputs", {})
			if override_inputs.size() != 1 or override_inputs.get(input_ids[0]) != 0:
				push_error("剧情调用未保留谨慎值的零值覆盖。")
				quit(1)
				return
			results["ai_bp_wire/zero"] = _capture(book.programs, graph_id, book.variables.duplicate(true), override_inputs)
	print("VNS_BLUEPRINT_PARITY " + JSON.stringify(results, "", false))
	quit(0)


func _segment() -> Dictionary:
	return {"nodes": [], "writes": [], "branches": [], "callReads": [], "effects": [], "wait": null}


func _capture(programs: Dictionary, graph_id: String, variables: Dictionary, inputs: Dictionary = {}) -> Array:
	var machine := Machine.new()
	machine.configure(programs, variables, [])
	var result := machine.start(graph_id, inputs)
	var segments: Array = []
	var current := _segment()
	for turn in 32:
		if result.get("dropped", 0) != 0:
			push_error("蓝图轨迹不完整 " + graph_id)
			return []
		for entry in result.entries:
			match entry.kind:
				"event", "node":
					current.nodes.append(entry.nodeId)
				"write":
					current.writes.append(entry.value)
				"branch":
					current.branches.append({"nodeId": entry.nodeId, "pinId": entry.pinId, "value": entry.value})
				"input":
					if entry.sourcePinId.begins_with("out_"):
						current.callReads.append({"nodeId": entry.nodeId, "pinId": entry.pinId, "value": entry.value})
		match result.status:
			"completed":
				current.outputs = result.outputs
				segments.append(current)
				return segments
			"running":
				if not (result.get("effect") is Dictionary):
					push_error("运行中缺少宿主动作 " + graph_id)
					return []
				var effect: Dictionary = result.effect
				current.effects.append(effect)
				if effect.id == "showBackground" and effect.scope != "none" and effect.args[2] and effect.args[1] > 0.0:
					current.wait = {"source": "showBackground", "seconds": effect.args[1]}
			"waiting":
				current.wait = {"source": "time", "seconds": result.seconds}
			_:
				push_error("%s 第 %d 次交接异常 %s" % [graph_id, turn + 1, str(result)])
				return []
		if current.wait != null:
			segments.append(current)
			current = _segment()
		result = machine.resume()
	push_error("蓝图交接次数超出预期 " + graph_id)
	return []
