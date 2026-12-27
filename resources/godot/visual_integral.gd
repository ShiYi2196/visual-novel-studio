extends RefCounted

var _ends := PackedFloat64Array()
var _segments: Array[Dictionary] = []


func _init(frames: Array) -> void:
	if frames.is_empty():
		return
	var previous := {"at": 0.0, "value": frames[0].value}
	var accumulated := Vector2.ZERO
	for frame: Dictionary in frames + [{"at": 1.0, "value": frames.back().value}]:
		if frame.at > previous.at:
			var segment := {
				"start": previous.at, "duration": frame.at - previous.at, "value": previous.value,
				"change": frame.value - previous.value, "easing": frame.get("easing", "linear"), "initial": accumulated
			}
			_ends.append(frame.at)
			_segments.append(segment)
			accumulated = _integrate(segment, frame.at)
		previous = frame


static func _easing_integrals(easing: String, amount: float) -> Vector2:
	var squared := amount * amount
	match easing:
		"step": return Vector2.ZERO
		"outquad": return Vector2(squared * (1.0 - amount / 3.0), squared * amount * (4.0 - amount) / 12.0)
		"easein", "ease":
			var frequency := PI if easing == "ease" else PI * 0.5
			var area := amount - sin(frequency * amount) / frequency
			var distance := squared * 0.5 + (cos(frequency * amount) - 1.0) / (frequency * frequency)
			return Vector2(area, distance) * (0.5 if easing == "ease" else 1.0)
		"easeout":
			var frequency := PI * 0.5
			return Vector2(1.0 - cos(frequency * amount), amount - sin(frequency * amount) / frequency) / frequency
	return Vector2(squared * 0.5, squared * amount / 6.0)


static func _integrate(segment: Dictionary, age: float) -> Vector2:
	var initial: Vector2 = segment.initial
	var duration: float = segment.duration
	var elapsed := age - float(segment.start)
	var eased := _easing_integrals(segment.easing, elapsed / duration) * float(segment.change)
	var area := initial.x + elapsed * float(segment.value) + eased.x * duration
	var distance := initial.y + elapsed * (initial.x + 0.5 * elapsed * float(segment.value)) + eased.y * duration * duration
	return Vector2(area, distance)


func sample(age: float) -> Vector2:
	if _segments.is_empty() or age <= 0.0:
		return Vector2.ZERO
	return _integrate(_segments[mini(_ends.bsearch(age), _segments.size() - 1)], age)
