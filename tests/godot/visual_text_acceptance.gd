extends SceneTree

const PlayerScene = preload("res://main.tscn")
const Snapshot = preload("res://story_snapshot.gd")
const StageState = preload("res://story_stage_snapshot.gd")
const WINDOW := Vector2i(1280, 720)
const KEYS := {"advance": KEY_SPACE, "pause": KEY_F6, "resume": KEY_F6, "save": KEY_F2, "load": KEY_F3, "back": KEY_BACKSPACE}

var _player: Node
var _directory: String
var _line_id := ""
var _failed := false


func _initialize() -> void:
	_run.call_deferred()


func _fail(message: String) -> void:
	if _failed:
		return
	_failed = true
	push_error(message)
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


func _check_line(expected: String, moment: String) -> void:
	var stage = _player.stage
	if _line_id != expected or not stage.dialogue_visible() or not stage.text_complete():
		_fail("%s 应停留在完整台词 %s，实际为 %s" % [moment, expected, _line_id])
	elif _player.is_processing() or not stage._visual_missing.is_empty():
		_fail(moment + " 自动剧情时钟仍在运行或舞台缺少素材")


func _check_snapshot() -> void:
	var story = _player.story
	var saved: Array = story._snapshots.for_save(story).duplicate(true)
	if saved.is_empty() or not Snapshot.valid_history(story._book, saved):
		_fail("舞台文字无法写入有效进度")
		return
	var clips: Array = saved.back().clips
	var index := clips.find_custom(func(item: Dictionary): return item.object.instanceId == "reader")
	if index == -1:
		_fail("缺少跟随玩家速度的舞台文字")
		return
	var caption: Dictionary = clips[index].object
	if caption.get("textSpeed") != 2.0 or not caption.has("textPlanId"):
		_fail("存档没有保留文字出场时的玩家速度")
		return
	var plan_id: String = caption.textPlanId
	for speed in [-1.0, "2", null]:
		caption.textSpeed = speed
		if Snapshot.valid_history(story._book, saved):
			_fail("不应接受损坏的舞台文字速度")
	caption.erase("textSpeed")
	if Snapshot.valid_history(story._book, saved) or not StageState.valid_motion_cue(story._book, caption):
		_fail("应只在文字出场后要求保留玩家速度")
	caption.textSpeed = 2.0
	caption.textPlanId = "unknown"
	if Snapshot.valid_history(story._book, saved):
		_fail("不应读取缺失的舞台文字动画")
	caption.textPlanId = plan_id
	caption.text = "不同的内容"
	if Snapshot.valid_history(story._book, saved):
		_fail("不应读取与文字不符的动画")


func _sample(step: Dictionary) -> void:
	for action: String in step.get("keys", []):
		_key(KEYS[action])
	if step.has("seconds"):
		_player.story.tick(step.seconds)
	await _settle()
	var moment: String = step.shot
	if moment == "saved":
		_check_snapshot()
	_check_line(step.get("line", "signal"), moment)
	if paused != step.get("paused", false):
		_fail(moment + " 暂停状态错误")
	if _failed:
		return
	var screen := DisplayServer.screen_get_usable_rect(root.current_screen)
	if not root.visible or root.mode == Window.MODE_MINIMIZED or not screen.intersects(Rect2i(root.position, root.size)):
		_fail(moment + " Godot 窗口不可见")
		return
	var image := root.get_texture().get_image()
	if root.size != WINDOW or image == null or image.get_size() != WINDOW:
		_fail(moment + " 窗口或截图尺寸异常")
		return
	if image.save_png(_directory.path_join("visual-text-" + moment + ".png")) != OK:
		_fail(moment + " 保存舞台截图失败")


func _run() -> void:
	var args := OS.get_cmdline_user_args()
	if args.size() != 1 or DisplayServer.get_name() == "headless":
		_fail("舞台文字验收需要真实 Godot 窗口和隔离剧情文件")
		return
	_directory = args[0].replace("\\", "/").get_base_dir()
	var profile := OS.get_environment("APPDATA").replace("\\", "/")
	var user_dir := ProjectSettings.globalize_path("user://").replace("\\", "/")
	if profile != _directory.get_base_dir().path_join("profile") or not user_dir.begins_with(profile + "/"):
		_fail("Godot 用户目录应位于本次隔离工程内")
		return
	var plan: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(_directory.path_join("visual-text-plan.json")))
	_player = PlayerScene.instantiate()
	_player.story.changed.connect(func(info: Dictionary): _line_id = info.get("lineId", ""))
	_player.story.failed.connect(_fail)
	_player._audio.failed.connect(_fail)
	root.add_child(_player)
	_player.set_process(false)
	root.size = WINDOW
	root.move_to_center()
	await _settle()
	_check_line("before", "启动")
	if _failed:
		return
	for step: Dictionary in plan.steps:
		await _sample(step)
		if _failed:
			return
	print("VNS_VISUAL_TEXT_ACCEPTED ", plan.mode)
	_player.stage.command.emit("stop")
