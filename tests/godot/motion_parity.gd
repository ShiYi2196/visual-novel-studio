extends SceneTree

const Samples = preload("res://motion_samples.gd")


func _initialize() -> void:
	var cases: Array = JSON.parse_string(FileAccess.get_file_as_string(OS.get_cmdline_user_args()[0]))
	var count := 0
	for index in cases.size():
		var item: Dictionary = cases[index]
		var original: Dictionary = item.clip.duplicate(true)
		var clip := Samples.prepare(item.clip)
		for frame: Dictionary in item.frames:
			clip.elapsed = frame.elapsed
			var pose: Dictionary
			match item.kind:
				"camera": pose = Samples.camera(clip)
				"actor": pose = Samples.actor(clip)
				"shake":
					var offset := Samples.shake(clip)
					pose = {"x": offset.x, "y": offset.y}
			for property in frame.expected:
				if not pose.has(property) or not is_finite(pose[property]) or absf(frame.expected[property] - pose[property]) > 0.00001:
					push_error("片段 %d（%s）在 %s 秒的 %s 不一致，期待 %s，实际 %s" % [index, item.kind, frame.elapsed, property, frame.expected, pose])
					quit(1)
					return
			count += 1
		if original != item.clip:
			push_error("采样修改了原始片段 %d" % index)
			quit(1)
			return
	print("VNS_MOTION_PARITY %d %d OK" % [cases.size(), count])
	quit(0)
