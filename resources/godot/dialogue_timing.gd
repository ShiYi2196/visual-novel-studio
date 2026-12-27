extends RefCounted


static func _round_time(seconds: float) -> float:
	return roundf(seconds * 1e9) / 1e9


static func _start(order: String, time: float, total: float, timing: Dictionary, index: int) -> float:
	match order:
		"reverse": return _round_time(total - time)
		"center": return _round_time(absf(2.0 * time - total))
		"edges": return _round_time(total - absf(2.0 * time - total))
		"random": return _round_time(timing.random[index] * total)
	return time


static func at_speed(line: Dictionary, speed: float) -> Dictionary:
	if not line.has("playerTiming") or line.playerTiming.speed == speed:
		return line
	var timing: Dictionary = line.playerTiming
	var result := line.duplicate()
	var times: Array = []
	times.resize(line.revealTimes.size())
	result.revealTimes = times
	if speed <= 0.0:
		times.fill(0.0)
		result.duration = 0.0
		result.erase("typeSound")
		if line.has("textMotion"):
			result.textMotion = line.textMotion.duplicate()
			result.textMotion.erase("starts")
		return result
	for index in times.size():
		var weight: float = timing.weights[index] if timing.has("weights") else index + 1
		var pause: float = timing.pauses[index] if timing.has("pauses") else 0.0
		times[index] = _round_time(pause + weight / speed)
	var total: float = times.back() if not times.is_empty() else 0.0
	var duration: float = total + timing.trailing
	var motion: Dictionary = timing.get("motion", line.get("textMotion", {}))
	if motion.has("starts"):
		var starts := times.duplicate()
		for run: Dictionary in motion.runs:
			if not run.has("entrance"):
				continue
			for index in range(int(run.start), int(run.end)):
				starts[index] = _start(run.entrance.order, times[index], total, timing, index)
				duration = maxf(duration, starts[index] + run.seconds)
		result.textMotion = motion.merged({"starts": starts}, true)
	result.duration = _round_time(duration)
	if not is_finite(result.duration):
		return {"error": "文字演出时长超出可用范围，请检查文字速度和停顿。"}
	if timing.has("sound"):
		var cues := []
		for index in timing.sound.indexes:
			cues.append(times[int(index)])
		result.typeSound = {"assetId": timing.sound.assetId, "volume": timing.sound.volume, "times": cues}
	return result
