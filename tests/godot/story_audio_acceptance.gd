extends SceneTree

const PlayerScene = preload("res://main.tscn")
const Clip = preload("res://audio_clip.gd")
const KEYS := {"advance": KEY_SPACE, "pause": KEY_F6, "resume": KEY_F6, "save": KEY_F2, "load": KEY_F3,
	"back": KEY_BACKSPACE, "skip": KEY_S, "restart": KEY_F5}

var _player: Node
var _plan: Dictionary
var _last := {}
var _site := {}
var _calls: Array[Dictionary] = []
var _nodes: Array[String] = []
var _started: Array[String] = []
var _errors: Array[String] = []
var _moment := "启动"


func _initialize() -> void:
	_run.call_deferred()


func _check(ok: bool, message: String) -> void:
	if not ok:
		_errors.append(_moment + "：" + message)
		push_error(_errors.back())


func _position(info: Dictionary) -> void:
	_last = info.duplicate(true)
	if _player.story._book.has("lineId"):
		_check(info.get("lineId") == _plan.lineId, "本句起播时上报了旧台词：" + str(info))


func _source_started(source: Node) -> void:
	if source is Clip:
		_started.append(source.instance_id)


func _trace(packet: Dictionary) -> void:
	_site = packet.get("site", {})
	for entry: Dictionary in packet.entries:
		if entry.kind == "event":
			_calls.append({"invocationId": entry.invocationId, "inputs": {}})
		if entry.kind not in ["event", "node", "input", "write"]:
			continue
		if _calls.is_empty():
			_check(false, "蓝图没有进入调用就执行了节点")
			continue
		var invocation: Dictionary = _calls.back()
		_check(entry.graphId == _plan.graphId and entry.invocationId == invocation.invocationId, "执行轨迹串入其他调用")
		match entry.kind:
			"node":
				_check(_player.story._remaining == 0.0, "片段等待结束前执行了后继节点")
				_nodes.append(entry.nodeId)
			"input":
				var link: Dictionary = _plan.sources.get(entry.pinId, {})
				_check(entry.available and entry.sourceGraphId == _plan.graphId and entry.sourcePinId == "value"
					and entry.nodeId == link.get("nodeId") and entry.sourceNodeId == link.get("sourceNodeId"), "输入来源不符：" + entry.pinId)
				_check(not invocation.inputs.has(entry.pinId), "重复读取输入：" + entry.pinId)
				invocation.inputs[entry.pinId] = entry.value
			"write":
				_check(not invocation.has("written") and entry.variableId == _plan.variableId and entry.scope == "project", "变量写入错误")
				invocation.written = entry.value
	if packet.phase == "paused":
		_check(packet.reason == "breakpoint" and _site.get("entry") == "exec_in", "未在执行入口命中断点")
		_check(not _calls.is_empty() and _site.get("graphId") == _plan.graphId
			and _site.get("invocationId") == _calls.back().invocationId, "断点未指向当前调用")


func _key(action: String) -> void:
	if action == "seek":
		var book: Dictionary = _plan.seekBook
		book.assets = _player.story._book.assets
		_last = {}
		_player.story.setup(book, _player.stage, _player._audio)
		return
	if action == "advance":
		_player.stage.finish_text()
	for down in [true, false]:
		var event := InputEventKey.new()
		event.keycode = KEYS[action]
		event.pressed = down
		root.push_input(event, true)


func _await_duet() -> void:
	var deadline := Time.get_ticks_msec() + 2000
	while Time.get_ticks_msec() < deadline:
		var audio: Dictionary = _player._audio.snapshot()
		if audio.get("music", {}).get("position", 0.0) > 0.0 and audio.get("music:2", {}).get("position", 0.0) > 0.0:
			return
		await process_frame
	_check(false, "两条音乐轨未同时开始解码播放")


func _sample() -> Dictionary:
	var story = _player.story
	return {"nodeId": _last.get("nodeId"), "lineId": _last.get("lineId"), "level": story._variables.get(_plan.variableId),
		"waiting": story._waiting, "remaining": story._remaining, "dialogue": _player.stage.dialogue_visible(),
		"paused": paused, "debugPaused": story.trace.paused, "site": _site, "mode": story._reading.mode,
		"nodes": _nodes.duplicate(), "started": _started.duplicate(), "audio": _player._audio.snapshot()}


func _compare(label: String, actual: Dictionary, expected: Dictionary) -> void:
	for field in expected:
		var value: Variant = actual.get(field)
		var matches: bool = value == expected[field]
		if expected[field] is float or expected[field] is int:
			matches = (value is float or value is int) and is_equal_approx(float(value), float(expected[field]))
		_check(matches, "%s.%s 期望 %s，实际 %s" % [label, field, expected[field], value])


func _verify_audio(audio: Dictionary, step: Dictionary) -> void:
	var music := {}
	for channel in audio:
		if channel in ["tracks", "clips"]:
			continue
		var source: Variant = audio[channel]
		_check(source is Dictionary and source.get("loop", false) and not source.get("stopping", false), "意外的普通音源：" + channel)
		if source is Dictionary:
			music[channel] = source.get("assetId")
	_check(music == step.get("music", {}), "在播音乐轨道或素材不符：" + str(music))
	for group in ["tracks", "clips"]:
		_check(audio.has(group) == step.has(group), "快照字段缺失或未清理：" + group)
		var actual: Dictionary = audio.get(group, {})
		var expected: Dictionary = step.get(group, {})
		_check(actual.size() == expected.size() and actual.has_all(expected.keys()), group + " 实例不符：" + str(actual.keys()))
		for identifier in expected:
			var item: Dictionary = actual.get(identifier, {})
			_check(item.size() == expected[identifier].size(), "快照字段数不符：" + identifier)
			_compare(identifier, item, expected[identifier])
	if step.get("decode", false):
		for source in _player._audio._sources("music:*"):
			_check(is_equal_approx(source.track_gain, step.tracks[source.channel].volume), "起播未沿用空轨音量：" + source.channel)


func _verify(actual: Dictionary, step: Dictionary) -> void:
	var remaining := float(step.get("remaining", 0))
	var stopped := step.has("breakpoint")
	var waiting := "line" if remaining == 0.0 and not stopped else ""
	_check(actual.nodeId == _plan.entryId and actual.lineId == step.lineId, "台词定位错误：" + str(actual.lineId))
	_check(actual.waiting == waiting and actual.dialogue == (waiting == "line"), "对白与等待状态不符：" + actual.waiting)
	_check(actual.mode == ("skip" if step.get("skipping", false) else ""), "快进状态不符：" + actual.mode)
	_check(actual.paused == (stopped or step.get("paused", false)) and actual.debugPaused == stopped, "暂停类型错误")
	_check(actual.site.get("nodeId") == step.get("breakpoint"), "断点位置错误：" + str(actual.site))
	_check(actual.nodes == step.get("nodes", []), "节点执行次数或顺序错误：" + str(actual.nodes))
	_compare("剧情", actual, {"level": step.level, "remaining": remaining})
	var starts := [step.start] if step.has("start") else []
	_check(actual.started == starts, "片段漏播或重播：期望 %s，实际 %s" % [starts, actual.started])
	_verify_audio(actual.audio, step)
	_check(not _player.is_processing() and _player.stage._missing.is_empty(), "自动时钟仍在运行或舞台缺少图片")


func _run() -> void:
	if DisplayServer.get_name() == "headless":
		push_error("剧情音频验收必须启动真实 Godot 窗口")
		quit(1)
		return
	var directory := OS.get_cmdline_user_args()[0].replace("\\", "/").get_base_dir()
	_plan = JSON.parse_string(FileAccess.get_file_as_string(directory.path_join("story-audio-plan.json")))
	_player = PlayerScene.instantiate()
	_player.story.changed.connect(_position)
	_player.story.failed.connect(func(message: String): _check(false, message))
	_player._audio.failed.connect(func(message: String): _check(false, message))
	_player._audio.child_entered_tree.connect(_source_started)
	_player.story.trace.packet_ready.connect(_trace)
	root.add_child(_player)
	_player.set_process(false)
	await process_frame
	await RenderingServer.frame_post_draw
	var samples := []
	for step: Dictionary in _plan.steps:
		_moment = "第 %d 步 %s" % [samples.size() + 1, step.lineId]
		if step.has("key"):
			_key(step.key)
		if step.has("tick"):
			_player.story.tick(step.tick)
		if step.get("decode", false):
			await _await_duet()
		if step.has("shot"):
			_player.stage.finish_text()
			await process_frame
			await RenderingServer.frame_post_draw
			var image := root.get_texture().get_image()
			_check(root.visible and not image.is_empty(), "窗口不可见或渲染结果为空")
			_check(image.save_png(directory.path_join("story-audio-%s.png" % step.shot)) == OK, "无法保存剧情音频截图")
		var actual := _sample()
		samples.append({"expected": step, "actual": actual})
		_verify(actual, step)
		_nodes.clear()
		_started.clear()
		if not _errors.is_empty():
			break
	var report := FileAccess.open(directory.path_join("story-audio-report.json"), FileAccess.WRITE)
	report.store_string(JSON.stringify({"display": DisplayServer.get_name(), "window": {"width": root.size.x, "height": root.size.y},
		"calls": _calls, "samples": samples, "errors": _errors}, "\t", false, true))
	report.close()
	if not _errors.is_empty():
		quit(1)
	else:
		print("VNS_STORY_AUDIO_ACCEPTED")
		_player.stage.command.emit("stop")
