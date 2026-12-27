extends SceneTree

const PlayerScene = preload("res://main.tscn")

var _player: Node
var _output: String
var _position := {}
var _failed := false


func _initialize() -> void:
	_run.call_deferred()


func _check(valid: bool, message: String) -> void:
	if not valid:
		_failed = true
		push_error(message)


func _key(code: Key) -> void:
	for pressed in [true, false]:
		var event := InputEventKey.new()
		event.keycode = code
		event.pressed = pressed
		root.push_input(event, true)
	_player.stage._dialogue.set_process(false)


func _shot(label: String) -> void:
	await process_frame
	await RenderingServer.frame_post_draw
	var image := root.get_texture().get_image()
	_check(root.visible and image.save_png(_output.path_join("text-exit-" + label + ".png")) == OK, "无法保存退场截图 " + label)


func _tick(seconds: float) -> void:
	_player.stage._dialogue._process(seconds)
	_player.story.tick(seconds)
	_player.stage._dialogue.set_process(false)


func _expect(line_id: String, score: int, phase: float) -> void:
	_check(_position.get("lineId") == line_id and _player.story._variables.get("points") == score, "下句推进或次数不符 " + str(_position))
	_check(is_equal_approx(_player.story._exit_elapsed, phase), "退场进度不符 " + str(_player.story._exit_elapsed))


func _run() -> void:
	_output = OS.get_cmdline_user_args()[0].replace("\\", "/").get_base_dir()
	var motion = load("res://dialogue_motion.gd")
	var samples: Array = JSON.parse_string(FileAccess.get_file_as_string(_output.path_join("easing.json")))
	for sample: Dictionary in samples:
		_check(absf(motion.eased(sample.curve, sample.progress) - sample.expected) < 0.000001, "文字缓动曲线不符 " + str(sample))
	_player = PlayerScene.instantiate()
	_player.story.changed.connect(func(info: Dictionary): _position = info.duplicate(true))
	_player.story.failed.connect(func(message: String): _check(false, message))
	root.add_child(_player)
	_player.set_process(false)
	_player.stage._dialogue.set_process(false)
	root.size = Vector2i(1280, 720)
	await process_frame
	_key(KEY_F8)
	_key(KEY_SPACE)
	_expect("letter", 0, -1.0)
	_check(_player.stage.text_complete(), "第一次点击应只补全台词")
	await _shot("before")
	_key(KEY_SPACE)
	_expect("letter", 0, 0.0)
	_tick(0.2)
	await _shot("half")
	_tick(0.3)
	_expect("letter", 0, 0.5)
	_key(KEY_F2)
	await _shot("saved")
	_key(KEY_F6)
	_tick(1.0)
	_expect("letter", 0, 0.5)
	await _shot("paused")
	_key(KEY_F6)
	_key(KEY_SPACE)
	_expect("answer", 1, -1.0)
	await _shot("ordinary")
	_key(KEY_F3)
	_expect("letter", 0, 0.5)
	await _shot("loaded")
	_tick(0.6)
	_expect("letter", 0, 1.1)
	await _shot("gone")
	_tick(0.1)
	_expect("answer", 1, -1.0)
	_key(KEY_BACKSPACE)
	_expect("letter", 0, 0.5)
	_key(KEY_S)
	_tick(0.02)
	_expect("answer", 1, -1.0)
	_player.story.restart()
	_player.stage._dialogue.set_process(false)
	_key(KEY_SPACE)
	_key(KEY_A)
	_tick(0.3)
	_expect("letter", 0, 0.0)
	_tick(1.2)
	_expect("answer", 1, -1.0)
	_key(KEY_BACKSPACE)
	_expect("letter", 0, -1.0)
	_key(KEY_S)
	_tick(0.11)
	_expect("answer", 1, -1.0)
	if _failed:
		quit(1)
	else:
		print("VNS_TEXT_EXIT_ACCEPTED")
		_player.stage.command.emit("stop")
