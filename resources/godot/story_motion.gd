extends RefCounted

const Samples = preload("motion_samples.gd")
const StageCues = preload("stage_cues.gd")
const STILL := {"mode": "none", "duration": 0.0}
const DEFAULT_CAMERA := {"x": 0.0, "y": 0.0, "zoom": 1.0, "rotation": 0.0}
const MAX_ACTOR_CLIPS := 128

signal failed(message: String)

var _actors := {}
var _camera := {}
var _shake := {}
var _cues: StageCues


func _init(cues: StageCues) -> void:
	_cues = cues


func _cancel(identifier: String) -> void:
	_actors.erase(identifier)
	_cues.cancel(identifier)


func initial_scene() -> Dictionary:
	_actors = {}
	_camera = {}
	_shake = {}
	return {"background": "", "actors": {}, "departing": {}, "camera": DEFAULT_CAMERA.duplicate(), "shake": Vector2.ZERO}


func _actor_clocks(clips: Dictionary) -> Dictionary:
	var result := {}
	for identifier in clips:
		result[identifier] = clips[identifier].duplicate()
	return result


func copy_scene(scene: Dictionary) -> Dictionary:
	var result := scene.duplicate()
	if scene.has("backdrop"):
		result.backdrop = scene.backdrop.duplicate()
	for group in ["actors", "departing"]:
		result[group] = {}
		for identifier in scene[group]:
			var actor: Dictionary = scene[group][identifier].duplicate()
			if actor.has("previous"):
				actor.previous = actor.previous.duplicate()
			result[group][identifier] = actor
	return result


func snapshot() -> Dictionary:
	return {"actors": _actor_clocks(_actors), "camera": _camera.duplicate(), "shake": _shake.duplicate()}


func restore(state: Dictionary) -> void:
	_actors = _actor_clocks(state.actors)
	_camera = state.camera.duplicate()
	_shake = state.shake.duplicate()


func _pose(actor: Dictionary) -> Dictionary:
	return {"x": actor.x, "y": actor.y, "scale": actor.scale, "rotation": actor.get("rotation", 0.0), "opacity": actor.get("opacity", 1.0)}


func _rule(action: Dictionary) -> Dictionary:
	return {"mode": action.get("transition", "none"), "duration": action.get("duration", 0.0)}


func _seconds(rule: Dictionary) -> float:
	return 0.0 if rule.mode == "none" else float(rule.duration)


func _combined(motion: Dictionary, seconds: float) -> float:
	match motion.get("blend", "skip"):
		"after": return seconds + motion.duration
		"parallel": return maxf(seconds, motion.duration)
	return motion.duration


static func display_batch_end(actions: Array, start: int, actors: Dictionary, timed: bool) -> int:
	var end := start
	while end < actions.size():
		var action: Dictionary = actions[end]
		if action.kind not in ["show", "hide"]:
			break
		end += 1
		if not action.get("wait", false):
			continue
		if timed:
			break
		var previous: Dictionary = actors.get(action.id, {})
		var phased: bool = not action.get("rules", {}).is_empty() if action.kind == "show" else (
			action.get("motion", false) or previous.has("exitRule") or previous.has("lineExitRule") or previous.has("exitMotion"))
		if not phased and action.get("duration", 0.0) > 0.0:
			break
	return end


func _apply_pose(actor: Dictionary, clip: Dictionary) -> void:
	if clip.kind == "expression":
		var progress := clampf(clip.elapsed / clip.duration, 0.0, 1.0)
		var stagger: bool = clip.mode == "fade"
		actor.opacity = maxf(0.0, progress * 2.0 - 1.0) if stagger else lerpf(clip.get("initialOpacity", 0.0), 1.0, progress)
		if progress >= 1.0:
			actor.erase("previous")
		else:
			actor.previous.opacity = clip.opacity * (maxf(0.0, 1.0 - progress * 2.0) if stagger else 1.0 - progress)
	else:
		actor.merge(Samples.actor(clip), true)


func _start(scene: Dictionary, identifier: String, data: Dictionary, seeking: bool) -> float:
	if data.kind == "motion" and data.motion.has("stageCues"):
		var delay := _seconds(data.rule) if data.motion.get("blend") == "after" else 0.0
		if not _cues.schedule(data.motion.stageCues, identifier, delay):
			failed.emit("舞台触发点同时超过 1024 条或时刻超出可用范围，请拆分角色动画。")
			return 0.0
		data.motion = data.motion.duplicate()
		data.motion.erase("stageCues")
	var clip: Dictionary = data if data.kind == "expression" else Samples.prepare(data)
	var total := float(clip.duration) + float(clip.get("afterDuration", 0.0))
	var departing: bool = scene.departing.has(identifier)
	var actor: Dictionary = scene.departing[identifier] if departing else scene.actors[identifier]
	clip.elapsed = total if seeking else 0.0
	if seeking and clip.kind == "animate":
		clip.repeat = false
	_apply_pose(actor, clip)
	if total > 0.0 and not seeking:
		if _actors.size() >= MAX_ACTOR_CLIPS:
			failed.emit("同时播放的角色动作超过 128 个，请减少重叠演出。")
			return 0.0
		_actors[identifier] = clip
	elif departing:
		scene.departing.erase(identifier)
	return clip.duration


func _same_show(existing: Dictionary, actor: Dictionary) -> bool:
	if existing.get("expressionId") != actor.get("expressionId") or existing.assetId != actor.assetId or existing.get("layer") != actor.layer:
		return false
	var origin: Dictionary = existing.get("showPose", existing)
	return origin.x == actor.x and origin.y == actor.y and origin.scale == actor.scale and origin.get("rotation", 0.0) == actor.rotation


func _expression(existing: Dictionary, actor: Dictionary, mode: String, seconds: float, blending: bool) -> Dictionary:
	var previous := _pose(existing)
	previous.assetId = existing.assetId
	previous.expressionId = existing.get("expressionId", "")
	previous.layer = existing.layer
	previous.bounds = existing.get("bounds", {})
	var initial := 0.0
	if mode == "dissolve" and blending:
		var older: Dictionary = existing.previous
		if _same_show(older, actor):
			initial = clampf(older.opacity, 0.0, 1.0)
		else:
			var coverage := clampf(older.opacity + previous.opacity, 0.0, 1.0)
			if older.opacity > previous.opacity:
				previous = older.duplicate()
			previous.opacity = coverage
	actor.previous = previous
	return {"kind": "expression", "mode": mode, "duration": seconds, "opacity": previous.opacity, "initialOpacity": initial}


func _show(scene: Dictionary, action: Dictionary, seeking: bool) -> float:
	var identifier: String = action.id
	var existing: Dictionary = scene.actors.get(identifier, {})
	var actor: Dictionary = action.actor.duplicate()
	actor.opacity = 1.0
	actor.rotation = actor.get("rotation", 0.0)
	if action.get("followSpeaker", false) and existing.get("lifetime") == "persistent":
		actor.lifetime = "persistent"
	elif not actor.has("lifetime") and existing.has("lifetime"):
		actor.lifetime = existing.lifetime
	if action.has("exitRule"):
		actor.exitRule = action.exitRule
	elif actor.get("lifetime") == "line" and action.get("rules", {}).has("exit"):
		actor.lineExitRule = action.rules.exit
	if action.has("exitMotion"):
		actor.exitMotion = action.exitMotion
	if actor.get("lifetime") == "line":
		actor.exitWait = action.get("wait", true)
	var retained: bool = not existing.is_empty() and existing.characterId == actor.characterId
	var replay: bool = retained and action.has("motion") and action.get("replayMotion", false)
	var rules: Dictionary = action.get("rules", {})
	var plain_pose := not action.has("moveOffsets") and not action.has("afterOffsets")
	if retained and not replay and plain_pose and not rules.is_empty() and _same_show(existing, actor):
		actor.merge(_pose(existing), true)
		for field in ["previous", "showPose"]:
			if existing.has(field):
				actor[field] = existing[field]
		scene.actors[identifier] = actor
		return 0.0
	var stationary := not _actors.has(identifier) and not existing.has("previous")
	var blending: bool = existing.has("previous") and _actors.get(identifier, {}).get("mode") == "dissolve"
	_cancel(identifier)
	scene.departing.erase(identifier)
	scene.actors[identifier] = actor
	var phase := "expression" if retained else "enter"
	var rule: Dictionary = rules.get(phase, _rule(action))
	var seconds := _seconds(rule)
	var target := _pose(actor)
	if replay:
		target = _pose(existing)
		target.rotation = action.actor.get("rotation", target.rotation)
	if plain_pose and not rules.is_empty():
		actor.showPose = target
	var clip: Dictionary
	if action.has("motion") and (not retained or replay):
		clip = {"kind": "motion", "motion": action.motion, "rule": rule, "base": target, "exit": false,
			"duration": _combined(action.motion, seconds)}
	elif action.has("moveOffsets") or action.has("afterOffsets"):
		clip = {"kind": "moveOffsets", "transitionMode": rule.mode, "duration": seconds,
			"from": _pose(existing) if retained else target, "to": target}
	elif seconds <= 0.0:
		return 0.0
	elif retained and stationary and rule.mode == "dissolve" and existing.get("assetId") == actor.assetId and _pose(existing) == target:
		return seconds
	elif not retained or rule.mode == "move":
		var start := _pose(existing) if retained else target.duplicate()
		if not retained:
			start.opacity = 0.0
			if rule.mode == "move":
				start.x -= 0.15
		clip = {"kind": "moveOffsets", "transitionMode": "move", "duration": seconds, "from": start, "to": target}
	else:
		clip = _expression(existing, actor, rule.mode, seconds, blending)
	for field in ["moveOffsets", "afterOffsets", "afterDuration"]:
		if action.has(field):
			clip[field] = action[field]
	return _start(scene, identifier, clip, seeking)


func depart_others(scene: Dictionary, keep: String, seeking: bool, changed: Array[String]) -> float:
	var duration := 0.0
	for identifier: String in scene.actors.keys():
		if identifier == keep or scene.actors[identifier].get("lifetime") == "persistent":
			continue
		changed.append(identifier)
		duration = maxf(duration, depart(scene, identifier, {}, seeking, true))
	return duration


func depart(scene: Dictionary, identifier: String, action: Dictionary, seeking: bool, between_lines := false) -> float:
	if not scene.actors.has(identifier):
		return 0.0
	var actor: Dictionary = scene.actors[identifier]
	_cancel(identifier)
	scene.actors.erase(identifier)
	actor.erase("previous")
	var fallback: Dictionary = actor.get("lineExitRule", STILL) if between_lines else STILL
	var rule: Dictionary = actor.get("exitRule", fallback) if action.get("inheritExit", true) else _rule(action)
	var motion: Variant = action.get("motion", actor.get("exitMotion", false))
	var seconds := _seconds(rule)
	if not motion and (seeking or seconds <= 0.0):
		return 0.0
	scene.departing[identifier] = actor
	var start := _pose(actor)
	if motion:
		return _start(scene, identifier, {"kind": "motion", "motion": motion, "rule": rule, "base": start,
			"exit": true, "duration": _combined(motion, seconds)}, seeking)
	if rule.mode == "move":
		return _start(scene, identifier, {"kind": "hideMove", "from": start, "duration": seconds}, false)
	var target := start.duplicate()
	target.opacity = 0.0
	return _start(scene, identifier, {"kind": "moveOffsets", "transitionMode": "move", "duration": seconds,
		"from": start, "to": target}, false)


func _play(scene: Dictionary, action: Dictionary, seeking: bool) -> float:
	if not scene.actors.has(action.id):
		return 0.0
	var actor: Dictionary = scene.actors[action.id]
	_cancel(action.id)
	actor.erase("previous")
	actor.erase("showPose")
	if action.kind == "animate":
		var clip := action.duplicate()
		clip.initial = _pose(actor)
		return _start(scene, action.id, clip, seeking)
	return _start(scene, action.id, {"kind": "motion", "motion": action.motion, "rule": STILL,
		"base": _pose(actor), "exit": false, "duration": action.motion.duration}, seeking)


func _background(scene: Dictionary, action: Dictionary, seeking: bool) -> float:
	for group in [scene.actors, scene.departing]:
		for identifier in group.keys():
			if group[identifier].get("lifetime", "") != "persistent":
				group.erase(identifier)
				_cancel(identifier)
	var duration := _seconds(_rule(action))
	scene.erase("backdrop")
	if not seeking and duration > 0.0 and scene.background != action.assetId:
		scene.backdrop = {"from": scene.background, "mode": action.transition, "duration": duration, "elapsed": 0.0}
	scene.background = action.assetId
	return duration


func apply(scene: Dictionary, action: Dictionary, seeking: bool) -> float:
	match action.kind:
		"background": return _background(scene, action, seeking)
		"show": return _show(scene, action, seeking)
		"hide": return depart(scene, action.id, action, seeking)
		"animate", "playActorMotion": return _play(scene, action, seeking)
		"camera":
			_camera = Samples.prepare({"kind": "camera", "initial": scene.camera, "target": action,
				"easing": action.easing, "transitionDuration": action.transitionDuration, "duration": action.duration,
				"curves": action.get("curves", {}), "elapsed": action.duration if seeking else 0.0})
			scene.camera = Samples.camera(_camera)
			if seeking or action.duration <= 0.0:
				_camera = {}
		"shake":
			_shake = {}
			scene.shake = Vector2.ZERO
			if not seeking and action.duration > 0.0 and action.amplitude != 0.0:
				_shake = action.duplicate()
				_shake.elapsed = 0.0
	return float(action.duration)


func _advance(clip: Dictionary, delta: float, skipping: bool) -> bool:
	var duration := float(clip.duration) + float(clip.get("afterDuration", 0.0))
	if skipping:
		clip.elapsed = duration
		return true
	clip.elapsed += delta
	if clip.get("repeat", false):
		clip.elapsed = fposmod(clip.elapsed, duration)
		return false
	if clip.elapsed + 0.000000000001 < duration:
		return false
	clip.elapsed = duration
	return true


func tick(scene: Dictionary, delta: float, skipping: bool = false) -> Dictionary:
	var view := not _camera.is_empty() or not _shake.is_empty()
	if (delta <= 0.0 and not skipping) or (not view and _actors.is_empty() and not scene.has("backdrop")):
		return {}
	var changes := {"kind": "sample", "ids": _actors.keys(), "view": view, "backdrop": scene.has("backdrop")}
	if scene.has("backdrop") and _advance(scene.backdrop, delta, skipping):
		scene.erase("backdrop")
	if not _camera.is_empty():
		var done := _advance(_camera, delta, skipping)
		scene.camera = Samples.camera(_camera)
		if done:
			_camera = {}
	if not _shake.is_empty():
		if _advance(_shake, delta, skipping):
			_shake = {}
			scene.shake = Vector2.ZERO
		else:
			scene.shake = Samples.shake(_shake)
	for identifier in changes.ids:
		var clip: Dictionary = _actors[identifier]
		var done := _advance(clip, delta, skipping)
		var actor: Dictionary = scene.actors.get(identifier, scene.departing.get(identifier, {}))
		if not actor.is_empty():
			_apply_pose(actor, clip)
		if done or actor.is_empty():
			_actors.erase(identifier)
			scene.departing.erase(identifier)
	return changes
