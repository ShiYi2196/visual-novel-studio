extends RefCounted

const Expressions = preload("res://blueprint_expressions.gd")
const Run = preload("res://blueprint_run.gd")
const LIMIT := 4096


static func _values(values: Variant, types: Dictionary, required: Dictionary) -> bool:
	if not values is Dictionary or values.size() > types.size():
		return false
	for key in required:
		if not values.has(key):
			return false
	var run := Run.new({})
	var reader := Expressions.new(run, {})
	for key in values:
		if not key is String or not types.has(key):
			return false
		var value: Variant = reader.copy_value(values[key])
		if not reader.check_type(value, types[key]):
			return false
	return true


static func _valid_data(program: Dictionary, saved: Dictionary, slots: Dictionary) -> bool:
	var inputs: Dictionary = program.get("inputTypes", {})
	var state: Dictionary = program.get("stateTypes", {}).duplicate()
	for key in program.get("stateDefaults", {}):
		if not state.has(key):
			state[key] = "any"
	return _values(saved.get("args"), inputs, inputs) and _values(saved.get("state"), state, state) \
		and _values(saved.get("outputs"), program.get("outputTypes", {}), program.get("outputDefaults", {})) \
		and _values(saved.get("locals"), slots, slots)


static func resolve(program: Dictionary, helpers: Dictionary, saved: Variant, owner: String, playback: int,
		stop := "story", calls: Dictionary = {}, budget := LIMIT) -> Dictionary:
	if budget < 1 or budget > Run.MAX_STEPS:
		return {}
	if not saved is Dictionary or not saved.get("choices") is Array or saved.choices.size() > budget:
		return {}
	if not saved.get("visits") is int or saved.visits < 1 or saved.visits > budget:
		return {}
	var blocks := {}
	for block: Dictionary in program.blocks:
		blocks[block.id] = block.statements
	var next: String = program.entries[0].blockId
	var pending := []
	var slots := {}
	var answers := {}
	var results := {}
	var cursor := 0
	var visits := 0
	var remaining := budget
	var timed := stop in ["cueTime", "cueEffect", "cueCall"]
	while remaining > 0:
		if not blocks.has(next):
			return {}
		var block := next
		var statements: Array = blocks[next]
		next = ""
		for offset in statements.size():
			var item: Dictionary = statements[offset]
			remaining -= 1
			if remaining < 0:
				return {}
			if timed and item.kind in ["suspend", "effect"]:
				visits += 1
				if item.kind == "suspend" and item.suspendKind != "time":
					return {}
				if visits == saved.visits:
					if cursor != saved.choices.size():
						return {}
					if item.kind == "suspend" and stop == "cueTime" and item.has("resumeTarget"):
						return _position(program, saved, slots, results, pending, item.resumeTarget, item, remaining)
					if item.kind != "effect" or stop != "cueEffect" or item.effectId in ["setVariable", "writeState", "writeTable", "setOutput"]:
						return {}
					var position := _position(program, saved, slots, results, pending, block, item, remaining)
					if not position.is_empty():
						position.offset = offset + 1
					return position
			match item.kind:
				"checkpoint": pass
				"effect":
					if item.effectId == "writeTable":
						slots[item.resultSlot] = "boolean"
				"evalToLocal": slots[item.slot] = "number"
				"callGraph":
					if stop != "story":
						visits += 1
						if visits == saved.visits:
							if stop not in ["callGraph", "cueCall"] or item.graphId != owner or cursor != saved.choices.size():
								return {}
							return _position(program, saved, slots, results, pending, item.nextTarget, item, remaining)
					var child: Dictionary = helpers.get(item.graphId, {})
					for key in item.resultSlots:
						slots[item.resultSlots[key]] = child.get("outputTypes", {}).get(key, "any")
					next = item.nextTarget
				"jump": next = item.target
				"pushSuccessors":
					if pending.size() + item.targets.size() > (LIMIT if stop == "story" else Run.MAX_STEPS):
						return {}
					for index in range(item.targets.size() - 1, -1, -1):
						pending.append(item.targets[index])
				"branch", "switch":
					if cursor >= saved.choices.size():
						return {}
					var decision: Variant = saved.choices[cursor]
					cursor += 1
					if item.kind == "branch":
						if not decision is bool:
							return {}
						next = item.trueTarget if decision else item.falseTarget
					elif decision == null:
						next = item.defaultTarget
					elif decision is String and item.table.has(decision):
						next = item.table[decision]
					else:
						return {}
				"suspend":
					match item.suspendKind:
						"time": next = item.resumeTarget
						"confirm":
							slots[item.resultSlot] = "any"
							answers[item.resultSlot] = item.payload.fields.answers.value
						"story":
							if stop != "story" or not item.has("resumeTarget") or item.payload.owner != owner:
								return {}
							next = item.resumeTarget
							visits += 1
							if visits == saved.visits:
								if item.payload.playback != playback or cursor != saved.choices.size() or not _valid_data(program, saved, slots):
									return {}
								for slot in answers:
									if not saved.locals[slot] is Dictionary or saved.locals[slot] not in answers[slot]:
										return {}
								return {"blockId": next, "pendingSuccessors": pending}
						"page":
							if stop == "story":
								return {}
							var key: String = item.payload.fields.key.value
							visits += 1
							next = item.resumeTarget
							if visits == saved.visits:
								if stop != "page" or key != owner or cursor != saved.choices.size():
									return {}
								return _position(program, saved, slots, results, pending, next, item, remaining)
							if not calls.has(key) or calls[key].variants.is_empty():
								return {}
							slots[item.resultSlot] = "any"
							results[item.resultSlot] = calls[key].variants[0].page
						_: return {}
				_: return {}
			if not next.is_empty():
				break
		if next.is_empty():
			remaining -= 1
			if pending.is_empty():
				return {}
			next = pending.pop_back()
	return {}


static func _position(program: Dictionary, saved: Dictionary, slots: Dictionary, results: Dictionary, pending: Array,
		next: String, statement: Dictionary, remaining: int) -> Dictionary:
	if not _valid_data(program, saved, slots):
		return {}
	for slot in results:
		var page: Dictionary = results[slot]
		if not valid_page_result(page.outputs, saved.locals[slot], page.opening.wait):
			return {}
	return {"blockId": next, "pendingSuccessors": pending, "statement": statement, "remaining": remaining}


static func valid_page_result(defaults: Dictionary, values: Variant, waits := true) -> bool:
	if not values is Dictionary or values.size() != defaults.size() + 2 or not values.get("result") is String:
		return false
	var reasons := ["completed", "cancelled", "navigated", "parentClosed", "alreadyOpen"] if waits else ["shown", "alreadyOpen", "cancelled"]
	if values.get("reason") not in reasons:
		return false
	if values.reason in ["alreadyOpen", "shown"] and values.result != "":
		return false
	for key in defaults:
		var initial: Variant = defaults[key]
		var value: Variant = values.get("out_" + key)
		if values.reason != "completed" and value != initial:
			return false
		if initial is Dictionary:
			if not Expressions.is_transform(value):
				return false
		elif Expressions.is_number(initial):
			if not Expressions.is_number(value):
				return false
		elif typeof(initial) != typeof(value):
			return false
	return true
