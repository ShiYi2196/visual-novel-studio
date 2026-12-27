extends SceneTree

const PlayerScene = preload("res://main.tscn")
const PREFIX := "story-text-motion"
const KEYS := {"advance": KEY_SPACE, "clean": KEY_F8, "pause": KEY_F6, "resume": KEY_F6, "save": KEY_F2, "load": KEY_F3}
const WINDOW := Vector2i(1280, 720)

var _player: Node
var _directory: String
var _position := {}
var _errors: Array[String] = []
var _moment := "启动"


func _initialize() -> void:
	_run.call_deferred()


func _check(ok: bool, message: String) -> void:
	if not ok:
		_errors.append(_moment + "：" + message)
		push_error(_errors.back())


func _draw_frame() -> void:
	await process_frame
	await RenderingServer.frame_post_draw


func _advance(step: Dictionary) -> void:
	if step.has("key"):
		for down in [true, false]:
			var event := InputEventKey.new()
			event.keycode = KEYS[step.key]
			event.pressed = down
			root.push_input(event, true)
	var dialogue = _player.stage._dialogue
	dialogue.set_process(false)
	if step.has("tick"):
		_player.story.tick(step.tick)
		dialogue._process(step.tick)
		dialogue.set_process(false)
	await _draw_frame()


func _sample(step: Dictionary, plan: Dictionary) -> Dictionary:
	var stage = _player.stage
	var body: RichTextLabel = stage._dialogue._body
	var text := body.get_parsed_text()
	var complete: bool = stage.text_complete()
	_check(_position.get("nodeId") == plan.nodeId and _position.get("lineId") == step.lineId, "剧情位置错误：" + str(_position))
	_check(not _player.is_processing() and not stage._dialogue.is_processing(), "自动时钟干扰采样")
	_check(stage.dialogue_visible() and body.is_visible_in_tree() and text == plan.lines[step.lineId], "正文隐藏或内容不符：" + text)
	_check(stage._missing.is_empty() and body.get_theme_font("normal_font") is FontFile, "背景缺失或指定字体回退")
	_check(complete != step.get("typing", false), "入场完成状态错误")
	_check(paused == step.get("paused", false), "暂停状态错误")
	var file := "%s-%s.png" % [PREFIX, step.shot]
	var image := root.get_texture().get_image()
	if not root.visible or root.size != WINDOW or image == null or image.get_size() != WINDOW:
		_check(false, "真实窗口不可见或截图尺寸不符")
	else:
		_check(image.save_png(_directory.path_join(file)) == OK, "截图保存失败：" + file)
	var rect := body.get_global_rect()
	return {"file": file, "position": _position, "text": text, "complete": complete, "paused": paused,
		"visibleCharacters": body.visible_characters, "lines": body.get_line_count(),
		"body": {"left": ceili(rect.position.x), "top": ceili(rect.position.y), "right": floori(rect.end.x), "bottom": floori(rect.end.y)}}


func _run() -> void:
	if DisplayServer.get_name() == "headless":
		push_error("文字动画验收必须启动真实 Godot 窗口")
		quit(1)
		return
	_directory = OS.get_cmdline_user_args()[0].replace("\\", "/").get_base_dir()
	var plan: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(_directory.path_join(PREFIX + "-plan.json")))
	_player = PlayerScene.instantiate()
	_player.story.changed.connect(func(info: Dictionary): _position = {"nodeId": info.get("nodeId"), "lineId": info.get("lineId")})
	_player.story.failed.connect(func(message: String): _check(false, message))
	root.add_child(_player)
	_player.set_process(false)
	_player.stage._dialogue.set_process(false)
	root.size = WINDOW
	await _draw_frame()
	var samples := []
	for step: Dictionary in plan.steps:
		_moment = "%s / %s" % [step.lineId, step.shot]
		await _advance(step)
		samples.append({"expected": step, "actual": _sample(step, plan)})
		if not _errors.is_empty():
			break
	var report := FileAccess.open(_directory.path_join(PREFIX + "-report.json"), FileAccess.WRITE)
	if report == null:
		push_error("无法保存文字动画验收记录")
		quit(1)
		return
	report.store_string(JSON.stringify({"display": DisplayServer.get_name(), "samples": samples, "errors": _errors}, "\t", false, true))
	report.close()
	if not _errors.is_empty():
		quit(1)
	else:
		print("VNS_STORY_TEXT_MOTION_ACCEPTED")
		_player.stage.command.emit("stop")
