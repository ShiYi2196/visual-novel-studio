extends SceneTree

const PlayerScene = preload("res://main.tscn")
const Snapshot = preload("res://story_snapshot.gd")
const WINDOW := Vector2i(1280, 720)
const KEYS := {"advance": KEY_SPACE, "pause": KEY_F6, "resume": KEY_F6, "save": KEY_F2, "load": KEY_F3, "back": KEY_BACKSPACE}

var _player: Node
var _directory: String
var _line_id := ""
var _moment := "启动"
var _failed := false


func _initialize() -> void:
	_run.call_deferred()


func _fail(message: String) -> void:
	if _failed:
		return
	_failed = true
	push_error(_moment + " · " + message)
	quit(1)


func _key(code: Key) -> void:
	for down: bool in [true, false]:
		var event := InputEventKey.new()
		event.keycode = code
		event.pressed = down
		root.push_input(event, true)


func _settle() -> void:
	await process_frame
	await process_frame
	await RenderingServer.frame_post_draw


func _check_story(step: Dictionary) -> void:
	var story = _player.story
	var stage = _player.stage
	var remaining := float(step.get("remaining", 0.0))
	var dialogue: bool = step.get("dialogue", remaining == 0.0)
	if _line_id != step.line:
		_fail("预期剧情行 %s，实际为 %s" % [step.line, _line_id])
	elif story._waiting != ("line" if dialogue else ""):
		_fail("剧情行 %s 的等待状态异常，实际为 %s" % [_line_id, story._waiting])
	elif (dialogue or step.has("remaining")) and not is_equal_approx(story._remaining, remaining):
		_fail("演出应剩余等待 %.3f 秒，实际为 %.3f 秒" % [remaining, story._remaining])
	elif stage.dialogue_visible() != dialogue or (dialogue and not stage.text_complete()):
		_fail("对白显示时机与视频等待状态不符")
	elif paused != step.get("paused", false):
		_fail("剧情暂停状态错误")
	elif _player.is_processing() or not stage._visual_missing.is_empty():
		_fail("自动剧情时钟仍在运行或舞台缺少视频素材")


func _check_audio(gains: Dictionary) -> Dictionary:
	var sources := {}
	var visuals = _player.stage._visuals
	for serial in visuals._clips:
		var clip = visuals._clips[serial]
		if clip.object.content != "video":
			continue
		var identifier: String = clip.object.instanceId
		var source: AudioStreamPlayer = clip._video._audio if clip._video != null else null
		if not gains.has(identifier):
			if is_instance_valid(source) and source.playing and source.volume_linear > 0.001:
				_fail(identifier + " 静音、淡入起点或播放结束后仍有声音")
			continue
		if not is_instance_valid(source) or not source.stream is AudioStreamOggVorbis or not source.has_stream_playback():
			_fail(identifier + " 缺少实际播放的 Vorbis 音轨")
			return {}
		if sources.has(identifier) or source in sources.values():
			_fail(identifier + " 视频实例或播放器发生重复")
		if source.stream_paused != paused or (not paused and not source.playing):
			_fail(identifier + " 音轨播放与剧情暂停状态不一致")
		if not is_equal_approx(source.volume_linear, gains[identifier]):
			_fail("%s 音量应为 %.3f，实际为 %.3f" % [identifier, gains[identifier], source.volume_linear])
		sources[identifier] = source
	if not sources.has_all(gains.keys()):
		_fail("预期在播 %s，实际为 %s" % [gains.keys(), sources.keys()])
	for source: AudioStreamPlayer in visuals.find_children("*", "AudioStreamPlayer", true, false):
		if source.playing and source.volume_linear > 0.001 and source not in sources.values():
			_fail("组合静音子层或已移除的视频仍有声音")
	return sources


func _check_positions(sources: Dictionary, expected: Dictionary, started: int) -> void:
	var pending := expected.duplicate()
	var previous := {}
	var deadline := Time.get_ticks_msec() + 1500
	while not pending.is_empty():
		for identifier: String in pending.keys():
			var source: AudioStreamPlayer = sources[identifier]
			var position := source.get_playback_position()
			var target: float = expected[identifier]
			var elapsed := (Time.get_ticks_msec() - started) / 1000.0
			var aligned := position >= target - 0.15 and position <= target + elapsed + 0.15
			if (not aligned and elapsed > 0.2) or Time.get_ticks_msec() > deadline:
				_fail("%s 音轨应从 %.3f 秒开始解码播放，实际为 %.3f 秒" % [identifier, target, position])
				return
			if aligned:
				if previous.has(identifier) and position > previous[identifier]:
					pending.erase(identifier)
				previous[identifier] = position
		if not pending.is_empty():
			await process_frame


func _check_snapshot() -> void:
	var story = _player.story
	var history: Array = story._snapshots.for_save(story).duplicate(true)
	if history.is_empty() or not Snapshot.valid_history(story._book, history):
		_fail("含视频的正常进度未通过读取检查")
		return
	var clips: Array = history.back().clips
	var index := clips.find_custom(func(item: Dictionary): return item.object.instanceId == "looped")
	if index < 0:
		_fail("保存的数据里缺少循环视频")
		return
	var clip: Dictionary = clips[index]
	var original: Dictionary = clip.object
	if not is_equal_approx(clip.elapsed, 1.125):
		_fail("存档没有保留暂停前的片段时钟")
	for change: Dictionary in [{"mediaOffset": -1.0}, {"mediaOffset": original.sourceDuration}, {"sourceDuration": 0.0},
			{"volume": 1.1}, {"muted": 1}, {"loop": "true"}, {"fadeIn": -0.25}, {"assetId": "missing"}]:
		clip.object = original.merged(change, true)
		if Snapshot.valid_history(story._book, history):
			_fail("误接受损坏的视频存档字段 " + str(change.keys()))
	clip.object = original
	if not Snapshot.valid_history(story._book, history):
		_fail("回到原始视频参数后仍无法读档")


func _sample(step: Dictionary) -> void:
	_moment = step.shot
	var started := Time.get_ticks_msec()
	for action: String in step.get("keys", []):
		_key(KEYS[action])
	if step.has("seconds"):
		_player.story.tick(step.seconds)
	await _settle()
	_check_story(step)
	if _moment == "saved":
		_check_snapshot()
	if _failed:
		return
	var sources := _check_audio(step.get("gains", {}))
	if _failed:
		return
	if step.has("positions"):
		await _check_positions(sources, step.positions, started)
		if _failed:
			return
	var screen := DisplayServer.screen_get_usable_rect(root.current_screen)
	if not root.visible or root.mode == Window.MODE_MINIMIZED or not screen.intersects(Rect2i(root.position, root.size)):
		_fail("Godot 试玩窗口不可见")
		return
	var image := root.get_texture().get_image()
	if root.size != WINDOW or image == null or image.get_size() != WINDOW:
		_fail("窗口或截图尺寸异常")
		return
	if image.save_png(_directory.path_join("video-" + _moment + ".png")) != OK:
		_fail("保存视频截图失败")


func _run() -> void:
	var args := OS.get_cmdline_user_args()
	if args.size() != 1 or DisplayServer.get_name() == "headless":
		_fail("视频验收需要真实 Godot 窗口和隔离剧情文件")
		return
	_directory = args[0].replace("\\", "/").get_base_dir()
	var profile := OS.get_environment("APPDATA").replace("\\", "/")
	var user_dir := ProjectSettings.globalize_path("user://").replace("\\", "/")
	if profile != _directory.get_base_dir().path_join("profile") or not user_dir.begins_with(profile + "/"):
		_fail("Godot 用户目录应位于本次隔离工程内")
		return
	var plan: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(_directory.path_join("video-plan.json")))
	_player = PlayerScene.instantiate()
	_player.story.changed.connect(func(info: Dictionary): _line_id = info.get("lineId", ""))
	_player.story.failed.connect(_fail)
	_player._audio.failed.connect(_fail)
	root.add_child(_player)
	_player.set_process(false)
	root.size = WINDOW
	root.move_to_center()
	await _settle()
	_check_story({"line": "before"})
	if _failed:
		return
	for step: Dictionary in plan.steps:
		await _sample(step)
		if _failed:
			return
	print("VNS_VIDEO_ACCEPTED ", plan.mode)
	_player.stage.command.emit("stop")
