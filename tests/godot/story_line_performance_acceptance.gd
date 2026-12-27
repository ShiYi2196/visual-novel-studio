extends SceneTree

const PlayerScene = preload("res://main.tscn")
const Clip = preload("res://audio_clip.gd")
const KEYS := {"advance": KEY_SPACE, "pause": KEY_F6, "resume": KEY_F6, "save": KEY_F2, "load": KEY_F3, "back": KEY_BACKSPACE, "auto": KEY_A, "skip": KEY_S}

var _player: Node
var _plan: Dictionary
var _last := {}
var _from_line := false
var _started: Array[String] = []
var _invocations: Array[int] = []
var _writes: Array[int] = []
var _site := {}
var _revision := 0
var _errors: Array[String] = []
var _moment := "启动"


func _initialize() -> void:
	_run.call_deferred()


func _check(ok: bool, message: String) -> void:
	if not ok:
		_errors.append(_moment + "：" + message)
		push_error(_errors.back())


func _position(info: Dictionary) -> void:
	_last = {"nodeId": info.get("nodeId"), "lineId": info.get("lineId")}
	if _from_line:
		_check(_last.nodeId == _plan.seekBook.entryId and _last.lineId == _plan.seekBook.lineId, "本句起播上报了其他剧情：" + str(_last))


func _source_started(source: Node) -> void:
	if source is Clip:
		_started.append(source.instance_id)
	elif source is AudioStreamPlayer:
		_started.append(str(source.get("asset_id")))


func _trace(packet: Dictionary) -> void:
	for entry: Dictionary in packet.entries:
		if entry.get("graphId") != _plan.breakpoint.graphId:
			continue
		if entry.kind == "event":
			_invocations.append(entry.invocationId)
		elif entry.kind == "write" and entry.variableId == _plan.variableId:
			_writes.append(entry.invocationId)
	if packet.phase == "paused":
		_site = packet.get("site", {})
		_check(packet.reason == "breakpoint" and _site.get("entry") == "exec_in", "未停在时间轴蓝图的执行入口")
	else:
		_site = {}


func _debug(action: String) -> void:
	_revision += 1
	var request := {"action": action}
	if action == "breakpoints":
		request.breakpoints = [_plan.breakpoint]
	_player.story.debug(request, _revision)


func _key(action: String) -> void:
	if action == "seek":
		var book: Dictionary = _plan.seekBook
		book.assets = _player.story._book.assets
		_last = {}
		_from_line = true
		_player.story.setup(book, _player.stage, _player._audio)
		return
	for down in [true, false]:
		if action == "click":
			var click := InputEventMouseButton.new()
			click.button_index = MOUSE_BUTTON_LEFT
			click.position = _player.stage.get_global_rect().get_center()
			click.global_position = click.position
			click.pressed = down
			root.push_input(click, true)
		else:
			var event := InputEventKey.new()
			event.keycode = KEYS[action]
			event.pressed = down
			root.push_input(event, true)
	if action == "save":
		var story = _player.story
		_check(story.save_error.is_empty() and not story._quick_save.temporary() and FileAccess.file_exists(story._book.quickSave.file),
			"未写入隔离快存文件：" + story.save_error)


func _await_voice(asset_id: String) -> void:
	var deadline := Time.get_ticks_msec() + 2000
	while Time.get_ticks_msec() < deadline:
		var audio: Dictionary = _player._audio.snapshot()
		var voice: Dictionary = audio.get("voice", {})
		if voice.get("assetId") == asset_id and voice.get("position", 0.0) > 0.0:
			return
		await process_frame
	_check(false, "配音没有实际开始播放：" + asset_id)


func _screen_x(sprite: TextureRect, canvas: Vector2, asset_id: String) -> float:
	if sprite == null or not sprite.is_visible_in_tree() or sprite.texture == null:
		_check(false, "窗口缺少可见图片：" + asset_id)
		return -1.0
	_check(sprite.modulate.a > 0.0 and sprite.texture == _player.stage._assets.image(asset_id), "图片透明或素材不符：" + asset_id)
	return (sprite.position.x + sprite.pivot_offset.x) / canvas.x


func _sample() -> Dictionary:
	var story = _player.story
	var stage = _player.stage
	var scene: Dictionary = story._scene
	var actors := {}
	for identifier in scene.actors:
		var actor: Dictionary = scene.actors[identifier]
		var portrait: Node = stage._world._portraits.get(identifier)
		var sprite: TextureRect = portrait.get("_front") if portrait != null else null
		actors[identifier] = {"assetId": actor.assetId, "x": actor.x, "screenX": _screen_x(sprite, stage._world.size, actor.assetId)}
	var cards := []
	for clip: Dictionary in story._clips:
		var object: Dictionary = clip.object
		var sprite: TextureRect = stage._visuals._roots.get(object.instanceId)
		cards.append({"instanceId": object.instanceId, "assetId": object.assetId, "elapsed": clip.elapsed,
			"x": _screen_x(sprite, stage._visuals.size, object.assetId)})
	var body: RichTextLabel = stage._dialogue._body
	if stage.dialogue_visible() and stage.text_complete():
		_check(body.visible_characters == -1 or body.visible_characters >= body.text.length(), "补全后仍有文字未显示")
	return {"lineId": story._line.get("id"), "position": _last, "waiting": story._waiting, "remaining": story._remaining,
		"starts": story._variables.get(_plan.startsId), "mainGraph": story._in_graph, "debugPaused": story.trace.paused,
		"site": _site, "invocations": _invocations.duplicate(), "writes": _writes.duplicate(),
		"chapter": story._chapter.get("title", ""), "chapterVisible": stage._chapter.is_visible_in_tree(),
		"mode": story._reading.mode, "hint": stage._dialogue._hint.text,
		"value": story._variables.get(_plan.variableId), "paused": paused, "background": scene.background,
		"dialogue": stage.dialogue_visible(), "text": body.text if body.is_visible_in_tree() else "", "typing": not stage.text_complete(),
		"actors": actors, "portraits": stage._world._portraits.size(), "cards": cards, "layers": stage._visuals._clips.size(),
		"audio": _player._audio.snapshot(), "started": _started.duplicate()}


func _compare(label: String, actual: Dictionary, expected: Dictionary) -> void:
	for field in expected:
		var value: Variant = actual.get(field)
		var matches: bool = value == expected[field]
		if expected[field] is float or expected[field] is int:
			matches = (value is float or value is int) and absf(float(value) - float(expected[field])) < 0.00001
		_check(matches, "%s.%s 期望 %s，实际 %s" % [label, field, expected[field], value])


func _verify_audio(actual: Dictionary, step: Dictionary) -> void:
	var starts := [step.start] if step.has("start") else []
	_check(actual.started == starts, "音源漏播或重播：期望 %s，实际 %s" % [starts, actual.started])
	var audio: Dictionary = actual.audio
	for channel in audio:
		_check(channel in ["voice", "clips"], "意外的音频通道：" + channel)
	_compare("配音", audio.get("voice", {}), {"assetId": step.get("voice")})
	var clips: Dictionary = audio.get("clips", {})
	_check(clips.size() == int(step.has("clip")), "音效片段数量不符：" + str(clips.keys()))
	if step.has("clip"):
		var expected: Dictionary = step.clip.duplicate()
		expected.erase("instanceId")
		_compare("音效 " + step.clip.instanceId, clips.get(step.clip.instanceId, {}), expected)


func _verify(actual: Dictionary, step: Dictionary) -> void:
	var line: Dictionary = _plan.lines[step.lineId]
	var text: String = line.text if step.dialogue else ""
	var holding: bool = step.get("holding", false)
	var panel = _player.stage._dialogue
	_check(panel._holding == holding, "对话底板未按预期保留或释放")
	if holding:
		_check(not panel._hint.visible and panel._speaker.text.is_empty() and not _player.stage.page_visible("line"), "延迟旁白期间不应残留上句姓名、提示或交互")
	_compare("剧情", actual, {"lineId": step.lineId, "background": step.background, "value": step.value, "paused": step.get("paused", false),
		"dialogue": step.dialogue or holding, "text": text, "typing": step.get("typing", false), "portraits": int(step.has("actorX")), "layers": int(step.has("card"))})
	_compare("窗口定位", actual.position, {"nodeId": line.nodeId, "lineId": step.lineId})
	_compare("标题叠加层", actual, {"chapter": step.get("chapter", ""), "chapterVisible": step.has("chapter")})
	_compare("蓝图调试", actual, {"debugPaused": step.get("breakpoint", false)})
	if step.get("breakpoint", false):
		_compare("断点", actual.site, _plan.breakpoint)
		_check(not _invocations.is_empty() and actual.site.get("invocationId") == _invocations.back(), "断点串到其他调用")
	if step.has("starts"):
		_compare("时间轴与主蓝图", actual, {"starts": step.starts, "mainGraph": step.mainGraph})
	if step.get("verifyCallOrder", false):
		_check(_invocations.size() == 3 and _writes.size() == 3, "主指令及两个触发点应各启动、写回一次")
		if _invocations.size() == 3:
			_check(_invocations[0] != _invocations[1] and _invocations[0] != _invocations[2] and _invocations[1] != _invocations[2], "并行调用复用了调试编号")
			_check(_writes == [_invocations[0], _invocations[2], _invocations[1]], "写回未对应各自的调用：" + str(_writes))
	if step.has("mode"):
		_compare("阅读模式", actual, {"mode": step.mode})
	if step.dialogue and not actual.paused and not actual.typing:
		var hint := "空格继续" if actual.waiting == "line" else "演出中"
		_check(actual.hint.begins_with(hint), "对白提示与当前可用操作不符：" + actual.hint)
	if step.has("remaining"):
		_compare("主指令", actual, {"remaining": step.remaining, "waiting": "line" if step.remaining == 0.0 else ""})
	_check(actual.actors.size() == int(step.has("actorX")), "角色数量错误：" + str(actual.actors.keys()))
	if step.has("actorX"):
		_compare("角色", actual.actors.get(_plan.actorId, {}), {"assetId": "portrait", "x": step.actorX, "screenX": step.actorX})
	_check(actual.cards.size() == int(step.has("card")), "画片数量错误：" + str(actual.cards))
	if step.has("card") and actual.cards.size() == 1:
		_compare("画片", actual.cards[0], step.card.merged({"instanceId": _plan.cardId, "assetId": "boat"}))
	_verify_audio(actual, step)
	_check(not _player.is_processing(), "自动剧情时钟仍在运行")
	_check(_player.stage._missing.is_empty() and _player.stage._visual_missing.is_empty(), "舞台素材缺失")


func _shot(file: String) -> void:
	await process_frame
	await RenderingServer.frame_post_draw
	var image := root.get_texture().get_image()
	_check(root.visible and not image.is_empty(), "窗口不可见或画面为空")
	if image.is_empty():
		return
	_check(image.save_png(file) == OK, "无法保存本句演出截图：" + file)
	image.resize(48, 27, Image.INTERPOLATE_BILINEAR)
	var low := 1.0
	var high := 0.0
	for row in range(6, 17):
		for column in range(6, 42):
			var light := image.get_pixel(column, row).get_luminance()
			low = minf(low, light)
			high = maxf(high, light)
	_check(high - low > 0.1, "舞台画面空白")


func _run() -> void:
	if DisplayServer.get_name() == "headless":
		push_error("本句演出验收必须启动真实 Godot 窗口")
		quit(1)
		return
	var directory := OS.get_cmdline_user_args()[0].replace("\\", "/").get_base_dir()
	_plan = JSON.parse_string(FileAccess.get_file_as_string(directory.path_join("story-line-performance-plan.json")))
	_player = PlayerScene.instantiate()
	_player.story.changed.connect(_position)
	_player.story.failed.connect(func(message: String): _check(false, message))
	_player.story.trace.packet_ready.connect(_trace)
	_player._audio.failed.connect(func(message: String): _check(false, message))
	_player._audio.child_entered_tree.connect(_source_started)
	root.add_child(_player)
	_player.set_process(false)
	await process_frame
	await RenderingServer.frame_post_draw
	var samples := []
	for step: Dictionary in _plan.steps:
		_moment = "第 %d 步 %s，%s，推进 %s 秒" % [samples.size() + 1, step.lineId, step.get("key", step.get("debug", "采样")), step.get("tick", 0)]
		if step.has("debug"):
			_debug(step.debug)
		if step.has("key"):
			_key(step.key)
		if step.has("tick"):
			_player.story.tick(step.tick)
		if step.get("decode", false):
			await _await_voice(step.voice)
		if step.has("shot"):
			await _shot(directory.path_join("story-line-performance-%s.png" % step.shot))
		var actual := _sample()
		samples.append({"expected": step, "actual": actual})
		_verify(actual, step)
		_started.clear()
		if not _errors.is_empty():
			break
	var report := FileAccess.open(directory.path_join("story-line-performance-report.json"), FileAccess.WRITE)
	if report == null:
		push_error("无法写入本句演出验收记录")
		quit(1)
		return
	report.store_string(JSON.stringify({"display": DisplayServer.get_name(), "window": {"width": root.size.x, "height": root.size.y},
		"samples": samples, "errors": _errors}, "\t", false, true))
	report.close()
	if not _errors.is_empty():
		quit(1)
	else:
		print("VNS_STORY_LINE_PERFORMANCE_ACCEPTED")
		_player.stage.command.emit("stop")
