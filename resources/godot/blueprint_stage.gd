extends RefCounted

const Run = preload("res://blueprint_run.gd")
enum DialogueEffect { DATA, CAST, BOUNDARY }


static func accompanies_cast(action: Dictionary) -> bool:
	return action.kind in ["sound", "music", "stopMusic", "musicVolume", "unlock"] or (
		action.kind == "audioClip" and not action.get("wait", true))


static func _stage_effect_kind(statement: Dictionary, bindings: Dictionary) -> DialogueEffect:
	var args: Variant = statement.get("args")
	if not args is Array or args.is_empty() or not args[0] is Dictionary or args[0].get("kind") != "const":
		return DialogueEffect.BOUNDARY
	var candidates: Variant = bindings.get(args[0].get("value"))
	if not candidates is Array or candidates.is_empty():
		return DialogueEffect.BOUNDARY
	var effect := DialogueEffect.DATA
	for candidate in candidates:
		if not candidate is Dictionary or not candidate.get("action") is Dictionary or not candidate.action.has("kind"):
			return DialogueEffect.BOUNDARY
		if candidate.action.kind in ["show", "hide"]:
			effect = DialogueEffect.CAST
		elif candidate.action.kind != "skip" and not accompanies_cast(candidate.action):
			return DialogueEffect.BOUNDARY
	return effect


static func dialogue_effect(book: Dictionary, graph_id: String, cache: Dictionary, depth: int = 0) -> DialogueEffect:
	var programs: Dictionary = book.get("programs", {})
	if depth >= Run.MAX_DEPTH or not programs.has(graph_id):
		return DialogueEffect.BOUNDARY
	if cache.has(graph_id):
		return cache[graph_id]
	cache[graph_id] = DialogueEffect.BOUNDARY
	var effect := DialogueEffect.DATA
	var program: Variant = programs[graph_id]
	if not program is Dictionary or program.has("timelineTail") or not program.get("blocks") is Array or program.blocks.is_empty():
		return DialogueEffect.BOUNDARY
	for block in program.blocks:
		if not block is Dictionary or not block.get("statements") is Array:
			return DialogueEffect.BOUNDARY
		for statement in block.statements:
			if not statement is Dictionary:
				return DialogueEffect.BOUNDARY
			match statement.get("kind"):
				"checkpoint", "evalToLocal", "branch", "switch", "jump", "pushSuccessors", "return":
					continue
				"effect":
					if statement.get("effectId") in ["setOutput", "playSound", "playMusic", "stopMusic", "setMusicVolume"]:
						continue
					if statement.get("effectId") in ["stageAction", "savedAction"]:
						match _stage_effect_kind(statement, book.get("stageActions", {})):
							DialogueEffect.CAST: effect = DialogueEffect.CAST
							DialogueEffect.BOUNDARY: return DialogueEffect.BOUNDARY
						continue
					if statement.get("effectId") != "setVariable" or statement.get("capabilityScope", "") not in ["call", "project", "player"]:
						return DialogueEffect.BOUNDARY
				"callGraph":
					if statement.get("launchTimeline", false) or not statement.get("graphId") is String:
						return DialogueEffect.BOUNDARY
					match dialogue_effect(book, statement.graphId, cache, depth + 1):
						DialogueEffect.CAST: effect = DialogueEffect.CAST
						DialogueEffect.BOUNDARY: return DialogueEffect.BOUNDARY
				_: return DialogueEffect.BOUNDARY
	cache[graph_id] = effect
	return effect


static func first_background(program: Dictionary) -> String:
	var entries: Array = program.get("entries", [])
	if entries.size() != 1 or program.has("timelineTail"):
		return ""
	var blocks: Array = program.get("blocks", [])
	var target: String = entries[0].get("blockId", "")
	for step in 2:
		var index := blocks.find_custom(func(block: Dictionary) -> bool: return block.id == target)
		if index < 0:
			return ""
		for statement: Dictionary in blocks[index].statements:
			match statement.kind:
				"checkpoint": continue
				"jump":
					target = statement.target
					break
				"effect":
					if statement.effectId != "showBackground" or statement.args.is_empty():
						return ""
					var asset: Dictionary = statement.args[0]
					return asset.value if asset.get("kind") == "const" and asset.get("value") is String else ""
				_: return ""
	return ""


static func stage_effect(effect: Dictionary, bindings: Dictionary, context: Dictionary) -> Dictionary:
	var args: Array = effect.args
	match effect.id:
		"savedAction", "stageAction":
			return resolve(bindings, args[0], args[1], context, effect.get("actorTransitions", {}))
		"showBackground":
			return {"action": {"kind": "background", "assetId": args[0], "transition": effect.scope, "duration": args[1], "wait": args[2]}}
		"playMusic":
			return {"action": {"kind": "music", "channel": effect.scope, "assetId": args[0], "loop": args[1], "fade": args[2]}}
		"playSound":
			return {"action": {"kind": "sound", "channel": effect.scope, "assetId": args[0], "loop": args[1]}}
		"stopMusic":
			return {"action": {"kind": "stopMusic", "channel": effect.scope, "fade": args[0]}}
		"setMusicVolume":
			return {"action": {"kind": "musicVolume", "channel": effect.scope, "volume": args[0], "fade": args[1]}}
	return {"error": "蓝图动作没有对应的播放器实现。"}

const Expressions = preload("res://blueprint_expressions.gd")
const LIVE_FIELDS := {
	"show": ["x", "y", "scale", "rotation", "layer", "duration", "wait", "hideOthers"],
	"hide": ["duration", "wait"],
	"camera": ["x", "y", "zoom", "rotation", "duration", "wait"],
	"shake": ["amplitude", "duration", "wait"],
	"audioClip": ["clip_duration", "clip_offset", "clip_volume", "clip_fadeIn", "clip_fadeOut"],
}


static func valid_transitions(rules: Variant) -> bool:
	if not rules is Dictionary:
		return false
	for phase in rules:
		var rule: Variant = rules[phase]
		if phase not in ["enter", "expression", "exit"] or not rule is Dictionary:
			return false
		if rule.get("mode") not in ["none", "dissolve", "fade", "move"]:
			return false
		if not Expressions.is_number(rule.get("duration")) or rule.duration < 0.0:
			return false
	return true


static func _matches(candidate: Dictionary, inputs: Dictionary, speaker: String) -> bool:
	if candidate.get("speakerId", speaker) != speaker:
		return false
	var fixed: Dictionary = candidate["values"]
	if inputs.size() != fixed.size() + candidate.runtime.size():
		return false
	for key in fixed:
		if not inputs.has(key) or inputs[key] != fixed[key]:
			return false
	return inputs.has_all(candidate.runtime)


static func _problem(kind: String, key: String, value: Variant) -> String:
	if key not in LIVE_FIELDS.get(kind, []):
		return "此舞台动作不支持动态输入「%s」。" % key
	if key == "wait":
		return "" if value is bool else "等待开关需要布尔值。"
	if key == "hideOthers":
		return "" if value is bool else "隐藏其他角色需要布尔值。"
	if not Expressions.is_number(value):
		return "舞台参数「%s」需要有限数值。" % key
	if kind == "audioClip":
		if key == "clip_volume" and (value < 0.0 or value > 1.0):
			return "音频片段的音量需要 0～1 之间的数值。"
		return "音频片段的时间不能为负数。" if value < 0.0 else ""
	if key == "duration" and value < 0.0:
		return "演出时长不能为负数。"
	if key == "zoom" and value <= 0.0:
		return "镜头缩放必须为正数。"
	if key == "layer" and (floorf(value) != value or absf(value) > 9007199254740991.0):
		return "角色层级必须为有效整数。"
	return ""


static func _place(action: Dictionary, candidate: Dictionary, inputs: Dictionary) -> bool:
	var actor: Dictionary = action.actor
	if candidate.has("frame"):
		var origin: Dictionary = candidate.frame.origin
		var unit: Dictionary = candidate.frame.unit
		actor.x = inputs.x + origin.x + (unit.x - origin.x) * inputs.scale
		actor.y = inputs.y + origin.y + (unit.y - origin.y) * inputs.scale
		actor.scale = unit.scale * inputs.scale
	return is_finite(actor.x) and is_finite(actor.y) and is_finite(actor.scale)


static func resolve(actions: Dictionary, identifier: String, inputs: Dictionary, context: Dictionary, overrides: Dictionary) -> Dictionary:
	for candidate: Dictionary in actions.get(identifier, []):
		if not _matches(candidate, inputs, context.get("speakerId", "")):
			continue
		var action: Dictionary = candidate.action.duplicate()
		if action.kind == "skip":
			return {"skip": true}
		if action.kind == "show":
			action.actor = action.actor.duplicate()
			action.rules = action.get("rules", {}).duplicate()
		for key: String in candidate.runtime:
			var problem := _problem(action.kind, key, inputs[key])
			if not problem.is_empty():
				return {"error": problem}
			if action.kind == "audioClip":
				action[key.trim_prefix("clip_")] = inputs[key]
			elif key == "duration":
				action.duration = 0.0 if action.get("transition") == "none" else inputs.duration
				if action.kind == "camera":
					action.transitionDuration = inputs.duration
				if action.kind == "show":
					for phase in candidate.inheritedDuration:
						if action.rules.has(phase):
							action.rules[phase] = action.rules[phase].merged({"duration": inputs.duration}, true)
			elif action.kind == "show" and key not in ["wait", "hideOthers"]:
				if not candidate.preset or key not in ["x", "y", "scale"]:
					action.actor[key] = inputs[key]
			else:
				action[key] = inputs[key]
		if action.kind == "audioClip" and action.has("sourceDuration"):
			action.duration = minf(action.duration, maxf(0.0, action.sourceDuration - action.offset))
		if action.kind == "show":
			if not _place(action, candidate, inputs):
				return {"error": "立绘构图结果超出可用范围。"}
			var outer: Dictionary = context.get("actorTransitions", {})
			action.rules.merge(outer, true)
			action.rules.merge(overrides, true)
			if overrides.has("exit") or outer.has("exit"):
				action.exitRule = action.rules.exit
		return {"action": action}
	return {"error": "当前说话人或输入与编译时不一致，找不到对应的舞台演出。"}
