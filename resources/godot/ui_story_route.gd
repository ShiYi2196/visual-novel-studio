extends RefCounted

const StoryState = preload("res://story_state.gd")
const Expressions = preload("res://blueprint_expressions.gd")


static func plan_frame(plan: Dictionary, arguments: Dictionary = {}, step_id := "") -> Dictionary:
	var inputs: Dictionary = plan.get("inputs", {}).merged(arguments, true)
	return {"steps": plan.steps, "cursor": 0, "outputs": {}, "inputs": inputs, "returns": plan.get("outputs", {}), "stepId": step_id}


static func _valid_sources(sources: Dictionary, values: Variant) -> bool:
	if not values is Dictionary or values.size() != sources.size():
		return false
	for key: String in sources:
		var value: Variant = values.get(key)
		if sources[key].has("assetIds") and value not in sources[key].assetIds:
			return false
		if sources[key].valueType == "uiTransform":
			if not Expressions.is_transform(value):
				return false
		elif not StoryState.same_value_type(sources[key].initial, value) or (value is String and value.length() > 32768):
			return false
	return true


static func remember_event(frame: Dictionary, step: Dictionary, values: Variant) -> bool:
	if not values is Dictionary or not values.has_all(step.get("requiredOutputs", [])):
		return false
	for key in values:
		if not key is String or not step.outputTypes.has(key):
			return false
		var value: Variant = values[key]
		if value is String and value.length() > 32768:
			return false
		match step.outputTypes[key]:
			"number":
				if not Expressions.is_number(value): return false
			"boolean":
				if not value is bool: return false
			"uiTransform":
				if not Expressions.is_transform(value): return false
			"any":
				if not (value is bool or value is String or Expressions.is_number(value) or Expressions.is_transform(value)): return false
			_:
				if not value is String: return false
	frame.outputs[step.id] = values
	return true


static func remember_write(frames: Array, step: Dictionary, value: Variant) -> bool:
	if not StoryState.same_value_type(step.value.initial, value) or (value is String and value.length() > 32768):
		return false
	if step.has("assetIds") and value not in step.assetIds:
		return false
	frames.back().outputs[step.id] = {"value": value}
	return true


static func select(frames: Array, step: Dictionary, value: Variant) -> bool:
	var outputs: Dictionary = frames.back().outputs
	var returned := {}
	if step.kind == "condition":
		if not value is bool:
			return false
		outputs[step.id] = {"value": value}
		if step.branches.is_empty():
			return value
	else:
		var action: Variant = value.get("actionId") if value is Dictionary else value
		if not action is String:
			return false
		var sources: Dictionary = step.confirmation.get("resultSources", {}).get(action, {})
		if not sources.is_empty():
			if not value is Dictionary or value.size() != 2 or not _valid_sources(sources, value.get("outputs")):
				return false
			returned = value.outputs
		elif value is Dictionary:
			return false
		value = action
	for branch: Dictionary in step.branches:
		if branch.value != value:
			continue
		if step.kind == "dialog":
			outputs[step.id] = branch.get("cancelledOutputs", branch.outputs).merged(returned, true)
		if not branch.steps.is_empty():
			frames.append({"steps": branch.steps, "cursor": 0, "outputs": outputs.duplicate(), "inputs": frames.back().inputs})
		return true
	return false


static func _steps(page: Dictionary, plan: Dictionary, origin: Dictionary) -> Dictionary:
	if not plan.has("steps") or not origin.get("step") is String or not origin.get("choices") is Array or origin.choices.size() > 8192:
		return {}
	var cursor := 0
	var frames := [plan_frame(plan)]
	while not frames.is_empty():
		var frame: Dictionary = frames.back()
		if frame.cursor >= frame.steps.size():
			frames.pop_back()
			if not frames.is_empty() and frame.has("returns"):
				if cursor >= origin.choices.size() or not _valid_sources(frame.returns, origin.choices[cursor]):
					return {}
				frames.back().outputs[frame.stepId] = origin.choices[cursor]
				cursor += 1
			continue
		var step: Dictionary = frame.steps[frame.cursor]
		frame.cursor += 1
		match step.kind:
			"sound":
				continue
			"setVariable":
				if cursor >= origin.choices.size() or not remember_write(frames, step, origin.choices[cursor]):
					return {}
				cursor += 1
			"plan":
				if cursor >= origin.choices.size() or not _valid_sources(step.inputs, origin.choices[cursor]):
					return {}
				frames.append(plan_frame(step.plan, origin.choices[cursor], step.id))
				cursor += 1
			"story", "events":
				if step.id == origin.step and cursor == origin.choices.size():
					if step.kind == "story":
						return {"frames": frames, "playback": int(step.playback)}
					return {"frames": frames, "entries": step.events.map(func(item: Dictionary): return int(item.entry))}
				if step.kind == "story" and page.playbacks[int(step.playback)].mode == "jump":
					return {}
				if step.has("outputTypes"):
					if cursor >= origin.choices.size() or not remember_event(frame, step, origin.choices[cursor]):
						return {}
					cursor += 1
			"condition", "dialog":
				if cursor >= origin.choices.size() or not select(frames, step, origin.choices[cursor]):
					return {}
				cursor += 1
			_: return {}
	return {}


static func row_events(entries: Array, origin: Dictionary) -> Array:
	if not origin.has("tableRow"):
		return entries
	var events := []
	for entry in entries:
		var event: Dictionary = entry.duplicate() if entry is Dictionary else {"entry": entry}
		event.tableRow = origin.tableRow
		events.append(event)
	return events


static func resolve(page: Dictionary, origin: Variant, tables: Dictionary = {}) -> Dictionary:
	if not origin is Dictionary:
		return {}
	if origin.get("key") is String:
		if origin.has("tableRow"):
			return {}
		var entries: Array = page.get("keys", {}).get(origin.key, [])
		return {"entries": entries} if not entries.is_empty() else {}
	if not origin.get("button") is String or not origin.get("tooltip", "") is String:
		return {}
	for layer: Dictionary in page.get("layers", []):
		if layer.id != origin.button or not layer.has("button"):
			continue
		if layer.has("tableRepeat"):
			var ref: Variant = origin.get("tableRow")
			var id: String = layer.tableRepeat.tableId
			if not ref is Dictionary or ref.get("tableId") != id or not tables.get(id, {}).get("rows", {}).has(ref.get("rowId")):
				return {}
		elif origin.has("tableRow"):
			return {}
		var button: Dictionary = layer.button
		match origin.get("phase"):
			"beforeConfirmation", "events":
				if button.has(origin.phase):
					return {"entries": button[origin.phase]}
			"steps":
				return _steps(page, button.get("clickPlan", {}), origin)
		break
	return {}
