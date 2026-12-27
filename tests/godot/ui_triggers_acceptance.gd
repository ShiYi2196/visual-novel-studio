extends SceneTree

const PlayerScene = preload("res://main.tscn")
const Snapshot = preload("res://story_snapshot.gd")

var _player: Node
var _folder := ""
var _position := {}
var _failed := false


func _initialize() -> void:
	_run.call_deferred()


func _check(valid: bool, message: String) -> void:
	if valid or _failed:
		return
	_failed = true
	push_error(message)
	quit(1)


func _settle() -> void:
	await process_frame
	await process_frame
	await RenderingServer.frame_post_draw


func _capture(state: String) -> void:
	await _settle()
	var file := _folder.path_join("ui-triggers-" + state + ".png")
	var image := root.get_texture().get_image()
	_check(not image.is_empty() and image.save_png(file) == OK, "截图保存失败 " + file)


func _key(code: Key) -> void:
	for down: bool in [true, false]:
		var event := InputEventKey.new()
		event.keycode = code
		event.pressed = down
		root.push_input(event, true)
	await _settle()


func _labels() -> Array[String]:
	var texts: Array[String] = []
	for label: Label in _player.stage.find_children("*", "Label", true, false):
		if label.is_visible_in_tree() and not label.text.is_empty():
			texts.append(label.text)
	return texts


func _page(name: String, ticks: int, signals: int) -> void:
	var expected := "%s · 计时 %d · 信号 %d" % [name, ticks, signals]
	var texts := _labels()
	_check(texts.has(expected), "页面应显示「%s」，实际 %s" % [expected, texts])


func _line(index: int, ticks: int, signals: int) -> void:
	_check(_player.stage.dialogue_visible() and _position.get("lineId") == "watch_%d" % index,
		"应停在第 %d 句，实际位置 %s" % [index + 1, _position])
	_page("本句值守", ticks, signals)


func _clock(expected: Array, step: String) -> void:
	var point := Snapshot.capture(_player.story)
	_check(point.get("pageTimers") == expected, "%s的定时余量应为 %s，实际 %s" % [step, expected, point.get("pageTimers")])


func _tick(seconds: float) -> void:
	_player.story.tick(seconds)
	_check(not _player.stage.ui_waiting(), "页面定时事件应同步完成")


func _title() -> void:
	_page("雾港灯塔", 0, 0)
	_tick(0.625)
	_page("雾港灯塔", 2, 2)
	await _key(KEY_SPACE)
	_page("雾港灯塔", 2, 12)
	await _capture("title")
	await _key(KEY_J)
	_check(paused and _labels().has("读取上次的值守记录吗？"), "标题快捷按钮未优先打开确认框")
	_tick(0.875)
	await _capture("confirm")
	await _key(KEY_ESCAPE)
	_check(not paused, "取消确认后仍处于暂停状态")
	_page("雾港灯塔", 2, 12)
	_tick(0.125)
	_page("雾港灯塔", 3, 12)
	await _key(KEY_ENTER)
	_line(0, 0, 0)


func _freeze() -> void:
	_tick(0.25)
	for code: Key in [KEY_F6, KEY_H, KEY_F4, KEY_L]:
		await _key(code)
		var step := OS.get_keycode_string(code)
		match code:
			KEY_F6: _check(paused, "F6 未暂停剧情")
			KEY_H: _check(not _player.stage.dialogue_visible(), "H 未隐藏对白页")
			KEY_F4: _check(paused and _labels().has("存读档"), "F4 未打开存档面板")
			KEY_L: _check(paused and _labels().has("对白回顾  ·  1 句"), "L 未打开首句回顾")
		_tick(0.875)
		_clock([0.25, 0.25], step + " 期间")
		await _key(KEY_ESCAPE if code in [KEY_F4, KEY_L] else code)
		_check(not paused, step + " 结束后仍处于暂停状态")
		_line(0, 0, 0)


func _wait_signal(code: Key, before: int, after: int) -> void:
	var step := OS.get_keycode_string(code)
	await _key(code)
	_check(_player.stage.ui_waiting(), step + " 没有进入等待")
	_player.story.tick(0.375)
	_check(_player.stage.ui_waiting(), step + " 提前结束等待")
	_line(0, 0, before)
	_clock([0.25, 0.25], step + " 等待期间")
	await _key(KEY_SPACE)
	_player.story.tick(0.125)
	_check(not _player.stage.ui_waiting(), step + " 到期后仍在等待")
	_line(0, 0, after)
	_clock([0.25, 0.25], step + " 等待结束")


func _save_and_back() -> void:
	_tick(1.5)
	_line(0, 3, 13)
	_clock([0.25, -1.0], "首句快存前")
	await _key(KEY_F2)
	_check(_player.story.save_error.is_empty(), "F2 快存失败 " + _player.story.save_error)
	await _key(KEY_ENTER)
	_line(1, 0, 13)
	_tick(0.25)
	_clock([0.25, 0.25], "第二句独立计时")
	_tick(0.25)
	_line(1, 1, 23)
	await _capture("second")
	await _key(KEY_F3)
	_line(0, 3, 13)
	_clock([0.25, -1.0], "F3 快读后")
	await _capture("loaded")
	_tick(0.75)
	_line(0, 5, 13)
	await _key(KEY_F3)
	_line(0, 3, 13)
	await _key(KEY_ENTER)
	_line(1, 0, 13)
	await _key(KEY_BACKSPACE)
	_line(0, 3, 13)
	_clock([0.25, -1.0], "回退到快读的首句后")
	_tick(0.125)
	_line(0, 3, 13)
	_tick(0.125)
	_line(0, 4, 13)
	_tick(0.5)
	_line(0, 5, 13)
	await _capture("back")


func _choose_and_finish() -> void:
	await _key(KEY_ENTER)
	_line(1, 0, 13)
	await _key(KEY_ENTER)
	_page("选择航线", 0, 13)
	_tick(1.0)
	_page("选择航线", 2, 13)
	await _key(KEY_E)
	_page("选择航线", 2, 17)
	await _capture("choice")
	await _key(KEY_1)
	_page("值守结束", 0, 17)
	_tick(0.5)
	_page("值守结束", 1, 17)
	await _key(KEY_E)
	_page("值守结束", 1, 22)
	await _capture("ending")
	await _key(KEY_ESCAPE)
	_page("雾港灯塔", 0, 0)
	_tick(0.25)
	_page("雾港灯塔", 1, 0)


func _run() -> void:
	var args := OS.get_cmdline_user_args()
	if args.size() != 1 or DisplayServer.get_name() == "headless":
		_check(false, "页面触发验收需要真实 Godot 窗口和唯一的剧情文件参数")
		return
	_folder = args[0].replace("\\", "/").get_base_dir()
	_player = PlayerScene.instantiate()
	_player.story.failed.connect(func(message: String): _check(false, message))
	_player.story.changed.connect(func(info: Dictionary): _position = info)
	root.add_child(_player)
	_player.set_process(false)
	await _settle()
	_check(root.visible, "游戏窗口不可见")
	if not _failed:
		await _title()
	if not _failed:
		await _freeze()
	if not _failed:
		await _wait_signal(KEY_J, 0, 1)
	if not _failed:
		await _wait_signal(KEY_SPACE, 1, 3)
	if not _failed:
		await _save_and_back()
	if not _failed:
		await _choose_and_finish()
	if not _failed:
		print("VNS_UI_TRIGGERS_ACCEPTED")
		_player.stage.command.emit("stop")
