extends RefCounted

const POSE_DEFAULTS := {
	"x": 0.5, "y": 0.5, "scale": 1.0, "scaleX": 1.0, "scaleY": 1.0,
	"opacity": 1.0, "rotation": 0.0
}


static func ordered(rows: Array, field: String) -> Array:
	var buckets := {}
	for row: Dictionary in rows:
		var value := float(row.get(field, 0))
		if not buckets.has(value):
			buckets[value] = []
		buckets[value].append(row)
	var keys := buckets.keys()
	keys.sort()
	var result := []
	for value in keys:
		result.append_array(buckets[value])
	return result


static func prepare(curves: Dictionary) -> Dictionary:
	var result := {}
	for property in curves:
		if not curves[property].is_empty():
			result[property] = ordered(curves[property], "at")
	return result


static func progress(easing: String, fraction: float) -> float:
	var amount := clampf(fraction, 0.0, 1.0)
	match easing:
		"step": return 1.0 if amount >= 1.0 else 0.0
		"easein": return 1.0 - cos(amount * PI * 0.5)
		"easeout": return sin(amount * PI * 0.5)
		"ease": return 0.5 - cos(amount * PI) * 0.5
		"outquad": return amount * (2.0 - amount)
	return amount


static func _value(frame: Dictionary, base: float) -> float:
	return float(frame.value) + (base if frame.get("mode") == "add" else 0.0)


static func sample(curves: Dictionary, property: String, elapsed: float, fallback: float, base: float = NAN) -> float:
	if not curves.has(property):
		return fallback
	if is_nan(base):
		base = fallback
	var frames: Array = curves[property]
	var previous: Dictionary = frames[0]
	if elapsed < previous.at:
		return _value(previous, base)
	for index in range(1, frames.size()):
		var frame: Dictionary = frames[index]
		if elapsed < frame.at:
			var amount := progress(frame.get("easing", "linear"), (elapsed - previous.at) / (frame.at - previous.at))
			return lerpf(_value(previous, base), _value(frame, base), amount)
		previous = frame
	return _value(previous, base)


static func _phase(rule: Dictionary, remaining: float, lifetime: float) -> float:
	var duration := minf(lifetime, float(rule.get("duration", 0)))
	if rule.get("mode", "none") == "none" or duration <= 0.0:
		return 1.0
	return clampf(remaining / duration, 0.0, 1.0)


static func pose(object: Dictionary, curves: Dictionary, elapsed: float, lifetime: float, skip_enter: bool = false) -> Dictionary:
	var frames: Array = object.get("keyframes", [])
	var first: Dictionary = frames[0] if not frames.is_empty() else POSE_DEFAULTS
	var previous := first
	var target := first
	var remaining := elapsed
	var amount := 1.0
	for frame: Dictionary in frames:
		target = frame
		var duration := float(frame.get("duration", 0))
		if duration > remaining:
			amount = progress(frame.get("easing", "linear"), remaining / duration)
			break
		remaining -= duration
		previous = frame
	var result := {}
	for property: String in POSE_DEFAULTS:
		var fallback: float = POSE_DEFAULTS[property]
		var value := lerpf(previous.get(property, fallback), target.get(property, fallback), amount)
		result[property] = sample(curves, property, elapsed, value, first.get(property, fallback))
	var rules: Dictionary = object.get("visualTransitions", {})
	var enter: Dictionary = rules.get("enter", {})
	var exit: Dictionary = rules.get("exit", {})
	var incoming := 1.0 if skip_enter else _phase(enter, elapsed, lifetime)
	var outgoing := _phase(exit, lifetime - elapsed, lifetime) if is_finite(lifetime) else 1.0
	result.opacity = clampf(result.opacity, 0.0, 1.0) * incoming * outgoing
	if enter.get("mode") == "move":
		result.x += (incoming - 1.0) * 0.15
	if exit.get("mode") == "move":
		result.x += (1.0 - outgoing) * 0.15
	return result


static func dissolve(object: Dictionary, curves: Dictionary, elapsed: float) -> float:
	var strength := 1.0
	if object.has("dissolve"):
		var rule: Dictionary = object.dissolve
		var amount := 1.0 if elapsed >= rule.start else 0.0
		if rule.end > rule.start:
			amount = clampf((elapsed - rule.start) / (rule.end - rule.start), 0.0, 1.0)
		strength = lerpf(rule.from, rule.to, amount)
	return sample(curves, "dissolveStrength", elapsed, strength)
