extends RefCounted

const SceneWorld = preload("res://scene_world.gd")

const Audio = preload("res://audio.gd")
const Clip = preload("res://audio_clip.gd")
const Track = preload("res://audio_track.gd")
const Motion = preload("res://story_motion.gd")
const Samples = preload("res://motion_samples.gd")
const Visuals = preload("res://story_visuals.gd")


static func number(value: Variant) -> bool:
	return (value is float or value is int) and is_finite(value)


static func seconds(value: Variant) -> bool:
	return number(value) and value >= 0.0


static func _numbers(data: Variant, keys: Array) -> bool:
	if not data is Dictionary:
		return false
	for key in keys:
		if not number(data.get(key)):
			return false
	return true


static func _asset(book: Dictionary, identity: Variant, kind: String) -> bool:
	return identity is String and not identity.is_empty() and book.get("assets", {}).get(identity, {}).get("kind") == kind


static func _clock(item: Variant) -> bool:
	return item is Dictionary and seconds(item.get("duration")) and seconds(item.get("elapsed")) \
		and seconds(item.get("afterDuration", 0.0)) and item.elapsed < item.duration + item.get("afterDuration", 0.0)


static func _blend(item: Variant) -> bool:
	return _clock(item) and item.duration > 0 and item.get("mode") in ["fade", "dissolve", "move"]


static func _portrait(book: Dictionary, pose: Variant) -> bool:
	if not _numbers(pose, Samples.ACTOR_PROPERTIES) or not _asset(book, pose.get("assetId"), "image"):
		return false
	var bounds: Variant = pose.get("bounds", {})
	return bounds is Dictionary and (bounds.is_empty() or _numbers(bounds, ["x", "y", "width", "height"]))


static func _scene(book: Dictionary, scene: Variant) -> bool:
	if not scene is Dictionary or not _numbers(scene.get("camera"), Samples.CAMERA_PROPERTIES):
		return false
	if scene.camera.zoom <= 0.0 or not scene.get("shake") is Vector2 or not scene.shake.is_finite():
		return false
	if scene.get("background") != "" and not _asset(book, scene.get("background"), "image"):
		return false
	if scene.has("backdrop"):
		if not _blend(scene.backdrop) or not scene.backdrop.get("from") is String:
			return false
		if not scene.backdrop.from.is_empty() and not _asset(book, scene.backdrop.from, "image"):
			return false
	for group in ["actors", "departing"]:
		if not scene.get(group) is Dictionary:
			return false
		for identity in scene[group]:
			var actor: Variant = scene[group][identity]
			if not identity is String or identity.is_empty() or not _portrait(book, actor):
				return false
			if not actor.get("characterId") is String or not number(actor.get("layer")):
				return false
			if not actor.get("expressionId", "") is String or not actor.get("exitWait", true) is bool:
				return false
			if actor.has("showPose") and not _numbers(actor.showPose, Samples.ACTOR_PROPERTIES):
				return false
			if actor.has("previous"):
				if not _portrait(book, actor.previous) or not actor.previous.get("expressionId", "") is String:
					return false
				if not number(actor.previous.get("layer", actor.layer)):
					return false
			if actor.has("exitRule") and not _rule(actor.exitRule):
				return false
			if actor.has("lineExitRule") and not _rule(actor.lineExitRule):
				return false
			if actor.has("exitMotion") and not _motion_data(actor.exitMotion):
				return false
	return true


static func _curves(curves: Variant, properties: Array = []) -> bool:
	if not curves is Dictionary:
		return false
	for key in curves:
		if not key is String or (not properties.is_empty() and key not in properties) or not curves[key] is Array or curves[key].is_empty():
			return false
		for frame in curves[key]:
			if not _numbers(frame, ["at", "value"]) or frame.at < 0.0 or not frame.get("easing") is String:
				return false
	return true


static func _rule(rule: Variant) -> bool:
	return rule is Dictionary and (rule.get("mode") == "none" or (rule.get("mode") in ["move", "fade", "dissolve"] and seconds(rule.get("duration"))))


static func _motion_curve(data: Variant) -> bool:
	return data is Dictionary and seconds(data.get("duration")) and number(data.get("amount", 1.0)) \
		and _curves(data.get("curves"), Samples.ACTOR_PROPERTIES)


static func _motion_data(data: Variant) -> bool:
	if not _motion_curve(data) or not data.get("ownerClips", []) is Array or not data.get("stageCues", []) is Array:
		return false
	for segment in data.get("ownerClips", []):
		if not segment is Dictionary or not seconds(segment.get("at")) or not _motion_curve(segment.get("clip")):
			return false
	for cue in data.get("stageCues", []):
		if not cue is Dictionary or not seconds(cue.get("at")) or not cue.get("action") is Dictionary or not cue.action.get("kind") is String:
			return false
	return true


static func _keyframes(frames: Variant) -> bool:
	if not frames is Array or frames.is_empty() or frames.size() > 32:
		return false
	for frame in frames:
		if not _numbers(frame, Samples.ACTOR_PROPERTIES) or not seconds(frame.get("duration")) or not frame.get("easing") is String:
			return false
	return true


static func _actor_motion(clip: Variant, actor: Dictionary) -> bool:
	if not _clock(clip) or not clip.get("repeat", false) is bool:
		return false
	for field in ["moveOffsets", "afterOffsets", "curves"]:
		if not _curves(clip.get(field, {}), Samples.ACTOR_PROPERTIES):
			return false
	match clip.get("kind"):
		"expression":
			var initial: Variant = clip.get("initialOpacity", 0.0)
			return seconds(initial) and initial <= 1.0 and clip.duration > 0 and number(clip.get("opacity")) \
				and (actor.has("previous") or clip.elapsed >= clip.duration) and clip.get("mode") is String
		"hideMove": return _numbers(clip.get("from"), Samples.ACTOR_PROPERTIES)
		"moveOffsets":
			return _numbers(clip.get("from"), Samples.ACTOR_PROPERTIES) and _numbers(clip.get("to"), Samples.ACTOR_PROPERTIES) and clip.get("transitionMode") is String
		"animate": return _keyframes(clip.get("keyframes")) and _numbers(clip.get("initial"), Samples.ACTOR_PROPERTIES)
		"motion":
			if not _numbers(clip.get("base"), Samples.ACTOR_PROPERTIES) or not clip.get("exit") is bool:
				return false
			if clip.has("from") and not _numbers(clip.from, Samples.ACTOR_PROPERTIES):
				return false
			return _rule(clip.get("rule")) and _motion_data(clip.get("motion"))
		_: return false


static func _motion(scene: Dictionary, motion: Dictionary) -> bool:
	if not motion.get("actors") is Dictionary or motion.actors.size() > Motion.MAX_ACTOR_CLIPS:
		return false
	for identity in motion.actors:
		var actor: Dictionary = scene.actors.get(identity, scene.departing.get(identity, {}))
		if actor.is_empty() or not _actor_motion(motion.actors[identity], actor):
			return false
	if not motion.get("camera") is Dictionary or not motion.get("shake") is Dictionary:
		return false
	var camera: Dictionary = motion.camera
	if not camera.is_empty():
		if not _clock(camera) or not seconds(camera.get("transitionDuration")) or not camera.get("easing") is String:
			return false
		if not _numbers(camera.get("initial"), Samples.CAMERA_PROPERTIES) or not _numbers(camera.get("target"), Samples.CAMERA_PROPERTIES):
			return false
		if not _curves(camera.get("curves"), Samples.CAMERA_PROPERTIES):
			return false
	var shake: Dictionary = motion.shake
	return shake.is_empty() or (_clock(shake) and number(shake.get("amplitude")) and shake.get("direction") is String)


static func _video(book: Dictionary, object: Dictionary, active: bool) -> bool:
	if not _asset(book, object.get("assetId"), "video"):
		return false
	var duration: Variant = book.assets[object.assetId].get("video", {}).get("duration")
	if not seconds(duration) or not seconds(object.get("mediaOffset", 0)) or object.get("mediaOffset", 0) >= duration:
		return false
	if active and object.get("sourceDuration") != duration:
		return false
	for key in ["loop", "persistent", "muted"]:
		if not object.get(key, false) is bool:
			return false
	for key in ["fadeIn", "fadeOut", "volume"]:
		if not seconds(object.get(key, 0)):
			return false
	return object.get("volume", 1.0) <= 1.0


static func _visual(book: Dictionary, object: Variant, active: bool, depth: int = 0) -> bool:
	if depth > 16 or not object is Dictionary or not object.get("instanceId") is String or object.instanceId.is_empty():
		return false
	if object.get("content") not in ["image", "text", "solid", "particles", "group", "video"] or not seconds(object.get("duration")):
		return false
	if not _keyframes(object.get("keyframes")) or not _curves(object.get("curves", {})):
		return false
	if not _numbers(object, ["width", "height", "layer"]) or object.width <= 0 or object.height <= 0:
		return false
	if object.content == "image" and not _asset(book, object.get("assetId"), "image"):
		return false
	if object.content == "video" and not _video(book, object, active):
		return false
	if object.has("textPlanId"):
		if object.content != "text" or not object.textPlanId is String:
			return false
		if active != object.has("textSpeed") or (active and not seconds(object.textSpeed)):
			return false
		var plan: Dictionary = book.get("stageText", {}).get(object.textPlanId, {})
		if plan.is_empty() or plan.text != object.get("text"):
			return false
	elif object.has("textSpeed"):
		return false
	if object.has("textClip") and (not _numbers(object.textClip, ["x", "y", "width", "height"]) or object.textClip.width < 0 or object.textClip.height < 0):
		return false
	if not object.get("textItalic", false) is bool:
		return false
	if object.has("maskAssetId") and not _asset(book, object.maskAssetId, "image"):
		return false
	if object.has("dissolve") and not _numbers(object.dissolve, ["start", "end", "from", "to"]):
		return false
	if object.content == "particles":
		var emitter: Variant = object.get("glyphParticles", object.get("particles"))
		if not emitter is Dictionary or not number(emitter.get("count")) or emitter.count < 1 or emitter.count > 4096:
			return false
		if not _curves(emitter.get("lifeCurves", {})) or (emitter.has("rect") and not _numbers(emitter.rect, ["x", "y", "width", "height"])):
			return false
	if not object.get("children", []) is Array or not object.get("visualTransitions", {}) is Dictionary:
		return false
	for rule in object.get("visualTransitions", {}).values():
		if not _rule(rule):
			return false
	for child in object.get("children", []):
		if not _visual(book, child, active, depth + 1):
			return false
	return true


static func _layer(book: Dictionary, item: Variant) -> bool:
	return item is Dictionary and item.get("serial") is int and item.serial > 0 and seconds(item.get("elapsed")) \
		and _visual(book, item.get("object"), true) and item.get("skipEnter", false) is bool


static func _clips(book: Dictionary, clips: Array) -> bool:
	if clips.size() > Visuals.MAX_CLIPS:
		return false
	var serials := {}
	for item in clips:
		if not _layer(book, item) or serials.has(item.serial):
			return false
		serials[item.serial] = true
		if item.has("exiting") and not _blend(item.exiting):
			return false
		if item.has("replace"):
			if not _blend(item.replace) or not item.replace.get("fromLayers") is Array or item.replace.fromLayers.size() > Visuals.MAX_FROZEN:
				return false
			for layer in item.replace.fromLayers:
				if not _layer(book, layer) or not _numbers(layer, ["opacity", "offsetX"]):
					return false
	return true


static func _chapter(book: Dictionary, action: Variant) -> bool:
	if not action is Dictionary or action.get("kind") != "chapter" or not seconds(action.get("duration")):
		return false
	if not action.get("title") is String or not action.get("subtitle", "") is String or not action.get("wait", true) is bool:
		return false
	if action.get("effect", "none") not in ["none", "fade", "ink"]:
		return false
	for key in ["backgroundId", "titleImageId", "soundId"]:
		if action.has(key) and not _asset(book, action[key], "audio" if key == "soundId" else "image"):
			return false
	return true


static func _flow(book: Dictionary, flow: Dictionary) -> bool:
	if not seconds(flow.get("elapsed")) or not flow.get("cover") is Dictionary or not flow.get("frame") is Dictionary:
		return false
	var cover: Dictionary = flow.cover
	var frame: Dictionary = flow.frame
	if cover.is_empty():
		return frame.is_empty() and flow.elapsed == 0.0
	if cover.get("mode") == "dissolve":
		if not seconds(cover.get("duration")) or flow.elapsed >= cover.duration or frame.is_empty():
			return false
	elif cover.get("mode") == "color":
		if not cover.get("color") is String or not seconds(cover.get("outDuration")) or not seconds(cover.get("hold")) or not seconds(cover.get("inDuration")):
			return false
		if flow.elapsed >= cover.outDuration + cover.hold + cover.inDuration:
			return false
	else:
		return false
	if not frame.is_empty():
		if not _scene(book, frame.get("scene")) or not frame.get("layers") is Array:
			return false
		if frame.scene.has("sceneWorld"):
			var saved: Variant = frame.scene.sceneWorld
			if not saved is Dictionary or not saved.get("sceneId", "") is String or not SceneWorld.valid_snapshot(book, saved.get("sceneId", ""), saved):
				return false
		if frame.has("chapter") and not _chapter(book, frame.chapter):
			return false
		for layer in frame.layers:
			if not _layer(book, layer):
				return false
	return true


static func _sound(book: Dictionary, sound: Dictionary, audio: Audio) -> bool:
	if not sound.get("tracks", {}) is Dictionary or not sound.get("clips", {}) is Dictionary:
		return false
	for key in sound.get("tracks", {}):
		if not key is String or not audio._valid_music_channel(key) or not Track.new().restore(sound.tracks[key]):
			return false
	var counts := {}
	for key in sound.get("clips", {}):
		var item: Variant = sound.clips[key]
		if not Clip.valid_snapshot(key, item) or not _asset(book, item.assetId, "audio"):
			return false
		counts[item.bus] = counts.get(item.bus, 0) + 1
		if counts[item.bus] > Clip.MAX_PER_BUS:
			return false
	for key in sound:
		if key in ["tracks", "clips"]:
			continue
		if not key is String or not audio._valid_channel(key):
			return false
		var sources: Variant = sound[key] if key == "sound" else [sound[key]]
		if not sources is Array or sources.is_empty():
			return false
		for source in sources:
			if not audio._valid_item(key, source) or not _asset(book, source.assetId, "audio"):
				return false
	return true


static func valid_sounds(book: Dictionary, history: Array) -> bool:
	var audio: Audio
	for point: Dictionary in history:
		if point.sound.is_empty():
			continue
		if audio == null:
			audio = Audio.new()
		if not _sound(book, point.sound, audio):
			audio.free()
			return false
	if audio != null:
		audio.free()
	return true


static func restore_sound(audio: Node, sound: Dictionary) -> bool:
	if not audio is Audio:
		audio.restore(sound)
		return true
	var streams := []
	for key in sound:
		if key == "tracks":
			continue
		var sources: Array = sound[key].values() if key == "clips" else (sound[key] if key == "sound" else [sound[key]])
		for item: Dictionary in sources:
			var path: String = audio._paths.get(item.assetId, "")
			if path.is_empty() or not FileAccess.file_exists(path):
				return false
			var stream: AudioStream = audio._load_stream(path, item.get("loop", false))
			if stream == null:
				return false
			streams.append(stream)
			if key == "clips":
				if item.duration > stream.get_length() - item.offset + 1e-12 or item.offset + item.elapsed >= stream.get_length():
					return false
			elif item.position >= stream.get_length():
				return false
	var failures := []
	var capture := func(message: String): failures.append(message)
	audio.failed.connect(capture)
	audio.restore(sound)
	audio.failed.disconnect(capture)
	return failures.is_empty()


static func valid_motion_cue(book: Dictionary, action: Dictionary) -> bool:
	match action.get("kind"):
		"audioClip": return Clip.valid_action(action) and _asset(book, action.assetId, "audio") and action.get("wait") is bool
		"sound": return _asset(book, action.get("assetId"), "audio")
		"visual": return _visual(book, action, false) and action.get("wait", false) is bool
		"hideVisual": return action.get("instanceId") is String
		"show":
			if not action.get("id") is String or not _numbers(action.get("actor"), ["x", "y", "scale", "layer"]):
				return false
			if not action.actor.get("characterId") is String or not _asset(book, action.actor.get("assetId"), "image"):
				return false
			if not action.actor.get("expressionId", "") is String or not action.get("replayMotion", false) is bool:
				return false
			if action.has("motion") and not _motion_data(action.motion):
				return false
			return not action.has("exitMotion") or _motion_data(action.exitMotion)
		"hide":
			var motion: Variant = action.get("motion", false)
			return action.get("id") is String and ((motion is bool and not motion) or _motion_data(motion))
		"animate": return action.get("id") is String and _keyframes(action.get("keyframes")) and seconds(action.get("duration"))
		"playActorMotion": return action.get("id") is String and _motion_data(action.get("motion"))
	return false


static func valid(book: Dictionary, point: Dictionary) -> bool:
	if point.has("parallelChapter"):
		var active: Variant = point.parallelChapter
		if not active is Dictionary or not _chapter(book, active.get("action")) or active.action.get("wait", true):
			return false
		if not seconds(active.get("elapsed")) or active.elapsed >= active.action.duration:
			return false
	return _scene(book, point.scene) and _motion(point.scene, point.motion) and _clips(book, point.clips) and _flow(book, point.flow)
