extends RefCounted

const MAX_CLIPS := 128
const MAX_NODES := 4096
const MAX_PARTICLES := 16384
const MAX_FROZEN := 8
const APPEARANCE_EXCLUSIONS := ["visualTransitions", "transitionWait", "wait", "name"]

signal failed(message: String)

class Timing:
	var duration: float
	var wait: float

	func _init(length := 0.0, delay := 0.0) -> void:
		duration = length
		wait = delay


var _serial := 0
var _videos: Dictionary[String, float] = {}


func setup(assets: Dictionary) -> void:
	_videos.clear()
	for identifier: String in assets:
		var entry: Dictionary = assets[identifier]
		if entry.get("kind") == "video":
			_videos[identifier] = float(entry.get("video", {}).get("duration", 0))


func restore(clips: Array) -> Array:
	for item: Dictionary in clips:
		_serial = maxi(_serial, item.serial)
	return snapshot(clips)


static func snapshot(clips: Array) -> Array:
	var result := []
	for item: Dictionary in clips:
		var copy := item.duplicate()
		for field in ["replace", "exiting"]:
			if item.has(field):
				copy[field] = item[field].duplicate()
		result.append(copy)
	return result


static func _layer(item: Dictionary, opacity: float, offset: float) -> Dictionary:
	return {"serial": item.serial, "object": item.object, "elapsed": item.elapsed,
		"skipEnter": item.get("skipEnter", false), "opacity": opacity, "offsetX": offset}


static func _compose(item: Dictionary, freeze: bool) -> Array:
	var opacity := 1.0
	var offset := 0.0
	var layers := []
	if item.has("exiting"):
		var exit_progress := clampf(item.exiting.elapsed / item.exiting.duration, 0.0, 1.0)
		opacity = 1.0 - exit_progress
		if item.exiting.mode == "move":
			offset = exit_progress * 0.15
	if item.has("replace"):
		var rule: Dictionary = item.replace
		var progress := clampf(rule.elapsed / rule.duration, 0.0, 1.0)
		var previous := opacity * (maxf(0.0, 1.0 - progress * 2.0) if rule.mode == "fade" else 1.0 - progress)
		var shift := offset + (progress * 0.15 if rule.mode == "move" else 0.0)
		if previous > 0.0:
			for layer: Dictionary in rule.fromLayers:
				var old := _layer(layer, previous * layer.opacity, shift + layer.offsetX)
				old.frozen = true
				old.layer = item.object.get("layer", 0)
				layers.append(old)
		opacity *= maxf(0.0, progress * 2.0 - 1.0) if rule.mode == "fade" else progress
		if rule.mode == "move":
			offset += (progress - 1.0) * 0.15
	if not freeze or opacity > 0.0:
		var current := _layer(item, opacity, offset)
		current.frozen = freeze
		current.exiting = item.has("exiting")
		layers.append(current)
	return layers


static func layers(clips: Array) -> Array:
	var result := []
	for item: Dictionary in clips:
		if item.has("replace") or item.has("exiting"):
			result.append_array(_compose(item, false))
		else:
			result.append(item)
	return result


static func active_ids(clips: Array) -> Dictionary:
	var result := {}
	for item: Dictionary in clips:
		if not item.has("exiting"):
			result[item.object.instanceId] = true
	return result


static func until_expiry(clips: Array, tracked: Dictionary) -> float:
	var left := INF
	for item: Dictionary in clips:
		if item.has("exiting") or item.object.get("persistent", false):
			continue
		if tracked.has(item.object.instanceId):
			left = minf(left, maxf(0.0, item.object.duration - item.elapsed))
	return left


static func _seconds(rule: Dictionary) -> float:
	return 0.0 if rule.get("mode", "none") == "none" else float(rule.duration)


static func _index(clips: Array, identifier: String) -> int:
	return clips.find_custom(func(item: Dictionary): return item.object.instanceId == identifier)


static func _appearance(object: Dictionary) -> Dictionary:
	var result := object.duplicate()
	for field in APPEARANCE_EXCLUSIONS:
		result.erase(field)
	return result


func _fits(clips: Array, candidate: Dictionary, previous: int) -> bool:
	if previous < 0 and clips.size() >= MAX_CLIPS:
		failed.emit("同时播放的演出超过 128 个，请减少重叠或先移除常驻演出。")
		return false
	var nodes := 0
	var particles := 0
	for index in range(-1, clips.size()):
		if index >= 0 and index == previous:
			continue
		var item: Dictionary = candidate if index == -1 else clips[index]
		var previous_layers: Array = item.get("replace", {}).get("fromLayers", [])
		if previous_layers.size() > MAX_FROZEN:
			failed.emit("同一道具连续替换超过 8 层，请缩短过渡或增加间隔。")
			return false
		for layer: Dictionary in [item] + previous_layers:
			nodes += int(layer.object.get("nodeCount", 1))
			particles += int(layer.object.get("particleCount", 0))
	if nodes > MAX_NODES:
		failed.emit("重叠演出与过渡的对象总数超过 4096 个，请减少组合层数。")
		return false
	if particles > MAX_PARTICLES:
		failed.emit("同时播放的粒子超过 16384 个，请减少重叠演出的粒子数量。")
		return false
	return true


func _prepare(object: Dictionary, speed: float) -> Dictionary:
	if object.content == "video":
		var length: float = _videos.get(object.get("assetId", ""), 0.0)
		var available := length - float(object.get("mediaOffset", 0.0))
		if available <= 0.0:
			failed.emit("视频「%s」没有可播放的画面，请检查素材和起始时间。" % object.get("name", "视频"))
			return {}
		var video := object.merged({"sourceDuration": length}, true)
		if not object.get("persistent", false) and not object.get("loop", false):
			video.duration = minf(object.duration, available)
		return video
	if object.has("textPlanId"):
		return object.merged({"textSpeed": speed}, true)
	var children: Array = object.get("children", [])
	var result := object
	for index in children.size():
		var child := _prepare(children[index], speed)
		if child.is_empty():
			return {}
		if is_same(child, children[index]):
			continue
		if is_same(result, object):
			result = object.merged({"children": children.duplicate()}, true)
		result.children[index] = child
	return result


func show(clips: Array, action: Dictionary, seeking: bool, text_speed: float = 35.0) -> Timing:
	action = _prepare(action, text_speed)
	if action.is_empty():
		return Timing.new()
	var index := _index(clips, action.instanceId)
	var persistent: bool = action.get("persistent", false)
	if not persistent and (seeking or action.duration <= 0.0):
		if index >= 0:
			clips.remove_at(index)
		return Timing.new(action.duration, action.duration if action.get("wait", false) else 0.0)
	var existing: Dictionary = clips[index] if index >= 0 else {}
	if persistent and action.content != "video" and index >= 0 and not existing.has("exiting") and _appearance(existing.object) == _appearance(action):
		existing.object = action
		return Timing.new()
	var rules: Dictionary = action.get("visualTransitions", {})
	var rule: Dictionary = rules.get("enter", {})
	if index >= 0:
		rule = rules.get("replace", rule)
	var duration := _seconds(rule)
	if not persistent:
		duration = minf(duration, action.duration)
	_serial += 1
	var item := {"serial": _serial, "object": action, "elapsed": 0.0, "skipEnter": seeking or index >= 0}
	if not seeking and index >= 0 and duration > 0.0:
		item.replace = {"mode": rule.mode, "duration": duration, "elapsed": 0.0, "fromLayers": _compose(existing, true)}
	if not _fits(clips, item, index):
		return Timing.new()
	if index >= 0:
		clips.remove_at(index)
	clips.append(item)
	var delay := duration if action.get("transitionWait", false) else 0.0
	if not persistent and action.wait:
		delay = action.duration
	return Timing.new(duration if persistent else action.duration, delay)


static func hide(clips: Array, action: Dictionary, seeking: bool) -> Timing:
	var index := _index(clips, action.instanceId)
	if index < 0:
		return Timing.new()
	var item: Dictionary = clips[index]
	var rule: Dictionary = action.get("exitTransition", item.object.get("visualTransitions", {}).get("exit", {}))
	var duration := _seconds(rule)
	if seeking or duration <= 0.0:
		clips.remove_at(index)
		return Timing.new(duration)
	if not item.has("exiting"):
		item.exiting = {"mode": rule.mode, "duration": duration, "elapsed": 0.0}
	var remaining := maxf(0.0, item.exiting.duration - item.exiting.elapsed)
	return Timing.new(remaining, remaining if action.get("wait", true) else 0.0)


static func expire(clips: Array, seeking: bool) -> bool:
	var changed := false
	for index in range(clips.size() - 1, -1, -1):
		var item: Dictionary = clips[index]
		if item.object.get("lifetime") == "line" and not item.has("exiting"):
			hide(clips, {"instanceId": item.object.instanceId}, seeking)
			changed = true
	return changed


static func tick(clips: Array, delta: float, skipping: bool) -> bool:
	var expired := false
	for index in range(clips.size() - 1, -1, -1):
		var item: Dictionary = clips[index]
		if item.has("exiting"):
			item.exiting.elapsed += delta
			if skipping or item.exiting.elapsed + 0.000000000001 >= item.exiting.duration:
				clips.remove_at(index)
			continue
		if item.has("replace"):
			item.replace.elapsed += delta
			if skipping or item.replace.elapsed + 0.000000000001 >= item.replace.duration:
				item.erase("replace")
		item.elapsed += delta
		if not item.object.get("persistent", false):
			if skipping or item.elapsed + 0.000000000001 >= item.object.duration:
				clips.remove_at(index)
				expired = true
		elif skipping:
			item.skipEnter = true
	return expired
