extends RefCounted

const Curves = preload("visual_curves.gd")
const ACTOR_PROPERTIES := ["x", "y", "scale", "rotation", "opacity"]
const CAMERA_PROPERTIES := ["x", "y", "zoom", "rotation"]


static func prepare(clip: Dictionary) -> Dictionary:
	var prepared := clip.duplicate(true)
	for field: String in ["curves", "moveOffsets", "afterOffsets"]:
		if prepared.has(field):
			prepared[field] = Curves.prepare(prepared[field])
	if prepared.has("motion"):
		var motion: Dictionary = prepared.motion
		motion.curves = Curves.prepare(motion.curves)
		for segment: Dictionary in motion.get("ownerClips", []):
			segment.clip.curves = Curves.prepare(segment.clip.curves)
	return prepared


static func _progress(elapsed: float, duration: float) -> float:
	return clampf(elapsed / duration, 0.0, 1.0) if duration > 0.0 else 1.0


static func _interpolate(start: float, target: float, weight: float) -> float:
	if weight == 0.0:
		return start
	return target if weight == 1.0 else lerpf(start, target, weight)


static func _pose_between(start: Dictionary, target: Dictionary, weight: float, properties: Array) -> Dictionary:
	var pose := {}
	for property: String in properties:
		pose[property] = _interpolate(start[property], target[property], weight)
	return pose


static func _apply_curves(pose: Dictionary, clip: Dictionary) -> void:
	for property: String in clip.get("curves", {}):
		pose[property] = Curves.sample(clip.curves, property, clip.elapsed, pose[property])


static func _animate(clip: Dictionary) -> Dictionary:
	var remaining := float(clip.elapsed)
	var previous: Dictionary = clip.initial
	var target := previous
	var weight := 1.0
	for frame: Dictionary in clip.keyframes:
		previous = target
		target = frame
		var duration := float(frame.duration)
		if duration > 0.0 and remaining < duration:
			weight = Curves.progress(frame.easing, remaining / duration)
			break
		remaining -= duration
	var pose := _pose_between(previous, target, weight, ACTOR_PROPERTIES)
	_apply_curves(pose, clip)
	pose.opacity = clampf(pose.opacity, 0.0, 1.0)
	return pose


static func _apply_offsets(pose: Dictionary, curves: Dictionary, time: float) -> void:
	for property: String in curves:
		pose[property] += Curves.sample(curves, property, time, 0.0)
	pose.opacity = clampf(pose.opacity, 0.0, 1.0)


static func _entrance(clip: Dictionary, target: Dictionary, mode: String, progress: float) -> Dictionary:
	var moving := mode == "move" and clip.has("from")
	var pose := _pose_between(clip.from, target, progress, ACTOR_PROPERTIES) if moving else target.duplicate()
	_apply_offsets(pose, clip.get("moveOffsets", {}), progress)
	return pose


static func _is_fixed(frame: Dictionary) -> bool:
	return frame.get("mode") == "fixed"


static func _motion_target(frame: Dictionary, base: float, amount: float) -> float:
	return float(frame.value) if _is_fixed(frame) else base + float(frame.value) * amount


static func _mixed_curve(frames: Array, progress: float, base: float, amount: float) -> float:
	var previous: Dictionary = frames[0]
	for index in range(1, frames.size()):
		var frame: Dictionary = frames[index]
		if progress < frame.at and frame.at > previous.at:
			var weight := Curves.progress(frame.easing, (progress - previous.at) / (frame.at - previous.at))
			return _interpolate(_motion_target(previous, base, amount), _motion_target(frame, base, amount), weight)
		previous = frame
	return _motion_target(previous, base, amount)


static func _motion_value(motion: Dictionary, property: String, base: float, progress: float) -> float:
	var frames: Array = motion.curves[property]
	var amount := float(motion.get("amount", 1.0))
	var value: float
	if frames.any(_is_fixed):
		value = _mixed_curve(frames, progress, base, amount)
	else:
		value = base + Curves.sample(motion.curves, property, progress, 0.0) * amount
	return clampf(value, 0.0, 1.0) if property == "opacity" else value


static func _segment_value(segment: Dictionary, property: String, base: float, time: float) -> float:
	var progress := _progress(time - float(segment.at), segment.clip.duration)
	return _motion_value(segment.clip, property, base, progress)


static func _apply_motion(pose: Dictionary, motion: Dictionary, progress: float) -> void:
	if not motion.has("ownerClips"):
		for property: String in motion.curves:
			pose[property] = _motion_value(motion, property, pose[property], progress)
		return
	var time := progress * float(motion.duration)
	var active := {}
	for segment: Dictionary in motion.ownerClips:
		if segment.at > time + 1e-9:
			break
		for property: String in segment.clip.curves:
			if active.has(property):
				pose[property] = _segment_value(active[property], property, pose[property], segment.at)
			active[property] = segment
	for property: String in active:
		pose[property] = _segment_value(active[property], property, pose[property], time)


static func _blended_motion(clip: Dictionary) -> Dictionary:
	var rule: Dictionary = clip.rule
	var motion: Dictionary = clip.motion
	var elapsed := float(clip.elapsed)
	var seconds := 0.0 if rule.mode == "none" else float(rule.duration)
	var transition := _progress(elapsed, seconds)
	var pose := _entrance(clip, clip.base, rule.mode, transition)
	var blend := str(motion.get("blend", "skip"))
	if seconds > 0.0 and blend != "skip":
		pose.opacity *= 1.0 - transition if clip.exit else transition
		if rule.mode == "move":
			pose.x += 0.15 * (transition if clip.exit else transition - 1.0)
	var local := elapsed - (seconds if blend == "after" else 0.0)
	if local >= 0.0:
		_apply_motion(pose, motion, _progress(local, motion.duration))
		if clip.exit and seconds > 0.0 and blend == "after":
			pose.opacity = 0.0
	return pose


static func actor(clip: Dictionary) -> Dictionary:
	var progress := _progress(clip.elapsed, clip.duration)
	var pose: Dictionary
	match clip.kind:
		"animate":
			return _animate(clip)
		"hideMove":
			pose = clip.from.duplicate()
			pose.x += 0.15 * progress
			pose.opacity *= 1.0 - progress
			return pose
		"moveOffsets":
			pose = _entrance(clip, clip.to, clip.transitionMode, progress)
		"motion":
			pose = _blended_motion(clip)
		_:
			return {}
	if clip.elapsed >= clip.duration:
		_apply_offsets(pose, clip.get("afterOffsets", {}), clip.elapsed - clip.duration)
	return pose


static func camera(clip: Dictionary) -> Dictionary:
	var duration := float(clip.transitionDuration)
	var weight := 1.0
	if duration > 0.0 and clip.elapsed < duration:
		weight = Curves.progress(clip.easing, clip.elapsed / duration)
	var pose := _pose_between(clip.initial, clip.target, weight, CAMERA_PROPERTIES)
	_apply_curves(pose, clip)
	pose.zoom = maxf(1e-4, pose.zoom)
	return pose


static func shake(clip: Dictionary) -> Vector2:
	if clip.is_empty() or clip.duration <= 0.0 or clip.elapsed >= clip.duration:
		return Vector2.ZERO
	var elapsed := float(clip.elapsed)
	var offset := sin(elapsed * 16.0 * TAU) * float(clip.amplitude) * (1.0 - _progress(elapsed, clip.duration))
	return Vector2(offset, 0.0) if clip.direction == "horizontal" else Vector2(0.0, offset)
