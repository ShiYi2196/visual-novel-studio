extends SceneTree

const PlayerScene = preload("res://main.tscn")
const PREFIX := "story-screen-text"
const KEYS := {"advance": KEY_SPACE, "toggle": KEY_H, "clean": KEY_F8, "pause": KEY_F6, "resume": KEY_F6,
	"save": KEY_F2, "load": KEY_F3}

var _player: Node
var _directory: String
var _last := {}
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


func _input_step(step: Dictionary) -> void:
	for down in [true, false]:
		if step.has("click"):
			var click := InputEventMouseButton.new()
			click.position = Vector2(step.click.x, step.click.y) * root.get_visible_rect().size
			click.global_position = click.position
			click.button_index = MOUSE_BUTTON_LEFT
			click.pressed = down
			root.push_input(click, true)
		elif step.has("key"):
			var event := InputEventKey.new()
			event.keycode = KEYS[step.key]
			event.pressed = down
			root.push_input(event, true)


func _draw_frame() -> void:
	await process_frame
	await RenderingServer.frame_post_draw


func _advance(step: Dictionary) -> void:
	_input_step(step)
	var dialogue = _player.stage._dialogue
	dialogue.set_process(false)
	if step.has("tick"):
		_player.story.tick(step.tick)
		dialogue._process(step.tick)
	if step.has("width"):
		var target := Vector2i(int(step.width), roundi(step.width * 9.0 / 16.0))
		root.size = target
		await _draw_frame()
		_check(root.size == target, "窗口尺寸应为 %s，实际 %s" % [target, root.size])
	await _draw_frame()


func _capture(label: String) -> String:
	var file := "%s-%s.png" % [PREFIX, label]
	var image := root.get_texture().get_image()
	if not root.visible or image == null or image.is_empty() or image.get_size() != root.size:
		_check(false, "窗口不可见、截图为空或尺寸不符：" + file)
		return ""
	_check(image.save_png(_directory.path_join(file)) == OK, "无法保存窗口截图：" + file)
	return file


func _sample(step: Dictionary, node_id: String, expected: String) -> Dictionary:
	var stage = _player.stage
	var body: RichTextLabel = stage._dialogue._body
	var text := body.get_parsed_text()
	var shown := text if body.visible_characters < 0 else text.left(body.visible_characters)
	var complete: bool = stage.text_complete()
	var visible: bool = stage.dialogue_visible() and body.is_visible_in_tree()
	_check(_last.get("nodeId") == node_id and _last.get("lineId") == step.lineId, "剧情位置错误：" + str(_last))
	_check(paused == step.get("paused", false), "暂停状态不符")
	_check(visible != step.get("hidden", false), "正文显示状态错误")
	_check(complete != step.has("visible"), "逐字或补全状态错误")
	if visible:
		_check(text == expected, "正文应为「%s」，实际「%s」" % [expected, text])
		var prefix: String = step.get("visible", expected)
		_check(shown == prefix, "可见前缀应为「%s」，实际「%s」" % [prefix, shown])
	var actual := {"position": _last, "text": text, "shown": shown if visible else "", "complete": complete,
		"visible": visible, "paused": paused, "lines": body.get_line_count(), "width": root.size.x, "height": root.size.y}
	if step.has("shot"):
		actual.file = _capture(step.shot)
	return actual


func _run() -> void:
	if DisplayServer.get_name() == "headless":
		push_error("画面字幕验收必须启动真实 Godot 窗口")
		quit(1)
		return
	_directory = OS.get_cmdline_user_args()[0].replace("\\", "/").get_base_dir()
	var plan: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(_directory.path_join(PREFIX + "-plan.json")))
	_player = PlayerScene.instantiate()
	_player.story.changed.connect(_position)
	_player.story.failed.connect(func(message: String): _check(false, message))
	root.add_child(_player)
	_player.stage._toolbar.toggle_pin()
	_player.set_process(false)
	var samples := []
	for step: Dictionary in plan.steps:
		_moment = "第 %d 步 %s，%s，推进 %s 秒" % [samples.size() + 1, step.lineId, step.get("key", step.get("click", "采样")), step.get("tick", 0)]
		await _advance(step)
		samples.append({"expected": step, "actual": _sample(step, plan.nodeId, plan.lines[step.lineId])})
		if not _errors.is_empty():
			break
	var report := FileAccess.open(_directory.path_join(PREFIX + "-report.json"), FileAccess.WRITE)
	if report == null:
		push_error("无法保存画面字幕验收记录")
		quit(1)
		return
	report.store_string(JSON.stringify({"display": DisplayServer.get_name(), "samples": samples, "errors": _errors}, "\t", false, true))
	report.close()
	if not _errors.is_empty():
		quit(1)
	else:
		print("VNS_STORY_SCREEN_TEXT_ACCEPTED")
		_player.stage.command.emit("stop")
