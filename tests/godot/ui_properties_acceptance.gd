extends SceneTree

const PlayerScene = preload("res://main.tscn")
const FIRST_LINE := "值守员抬头望向东堤。"
const SECOND_LINE := "下一班值守员接过记录簿。"

var _player: Node
var _folder := ""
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
	var file := _folder.path_join("ui-properties-" + state + ".png")
	var image := root.get_texture().get_image()
	_check(not image.is_empty() and image.save_png(file) == OK, "截图保存失败 " + file)


func _key(code: Key) -> void:
	for down: bool in [true, false]:
		var event := InputEventKey.new()
		event.keycode = code
		event.pressed = down
		root.push_input(event, true)
	await _settle()


func _tick(seconds: float) -> void:
	_player.story.tick(seconds)
	await _settle()


func _style(label: Label, warning: bool) -> void:
	var color := label.get_theme_color("font_color")
	var pixels := label.get_theme_font_size("font_size")
	var alpha := label.get_parent_control().modulate.a
	var expected := Color("ffb85c") if warning else Color("e1edff")
	_check(color.is_equal_approx(expected), "「%s」文字颜色应为 %s，实际 %s" % [label.text, expected, color])
	_check(pixels == (46 if warning else 32), "「%s」字号错误，实际 %d" % [label.text, pixels])
	_check(is_equal_approx(alpha, 0.625 if warning else 1.0), "「%s」不透明度错误，实际 %f" % [label.text, alpha])


func _page(tide: String, caption: String, warning: bool, line: String = FIRST_LINE) -> void:
	var page: Control = _player.stage._dialogue._page
	var body: RichTextLabel = _player.stage._dialogue._body
	if page == null or not page.is_visible_in_tree():
		_check(false, "未显示自定义对白页")
		return
	_check(not paused and body.is_visible_in_tree() and body.get_parsed_text() == line,
		"对白应为「%s」，实际「%s」" % [line, body.get_parsed_text()])
	var expected: Array[String] = [tide, caption, "值守记录  J"]
	if warning:
		expected.append("警示旗已升起")
	var texts: Array[String] = []
	for label: Label in page.find_children("*", "Label", true, false):
		if not label.is_visible_in_tree():
			continue
		texts.append(label.text)
		_check(label.get_line_count() <= label.get_visible_line_count(), "文字被裁切「%s」" % label.text)
		if label.text == caption:
			_style(label, warning)
	texts.sort()
	expected.sort()
	_check(texts == expected, "对白页可见文字应为 %s，实际 %s" % [expected, texts])
	var buttons := page.find_children("*", "Button", true, false)
	_check(buttons.size() == 1, "对白页应只有一个值守记录按钮")
	if buttons.size() == 1:
		var history: Button = buttons[0]
		_check(history.is_visible_in_tree() and history.disabled == warning, "值守记录按钮的可见性或禁用状态错误")


func _save() -> void:
	await _key(KEY_F2)
	_check(_player.story.save_error.is_empty() and _player.stage._toolbar._notice.text.contains("已快存"),
		"F2 快存失败 " + _player.story.save_error)


func _due(caption: String) -> void:
	_check(_player.story._variables.get("tide") == "潮位上涨", "作品参数未更新为上涨")
	await _tick(0.024)
	_page("潮位平稳", caption, true)
	await _tick(0.001)
	_page("潮位上涨", caption, true)


func _batch_and_reset() -> void:
	await _key(KEY_ENTER)
	_page("潮位平稳", "东堤开放", false)
	await _capture("initial")
	await _key(KEY_B)
	_page("潮位平稳", "东堤封闭", true)
	await _key(KEY_J)
	_check(not _player.stage._history_view.is_visible_in_tree(), "禁用按钮仍响应快捷键")
	await _key(KEY_T)
	await _tick(0.025)
	_page("潮位平稳", "东堤封闭", true)
	await _capture("batch")
	await _save()
	await _key(KEY_R)
	_page("潮位平稳", "东堤开放", true)
	await _due("东堤开放")
	await _capture("reset")


func _next_and_load() -> void:
	await _key(KEY_ENTER)
	_page("潮位上涨", "东堤开放", false, SECOND_LINE)
	await _capture("second")
	await _key(KEY_J)
	_check(paused and _player.stage._history_view.is_visible_in_tree(), "换句后值守记录按钮未恢复响应")
	await _key(KEY_ESCAPE)
	await _key(KEY_F3)
	_page("潮位平稳", "东堤封闭", true)
	await _capture("loaded")
	await _due("东堤封闭")
	await _capture("linked")


func _rollback() -> void:
	await _key(KEY_X)
	var notice: Label = _player.stage._toolbar._notice
	_check(notice.is_visible_in_tree() and notice.text.contains("除数不能为零"), "未执行到除零失败节点，实际提示「%s」" % notice.text)
	_check(_player.story._variables.get("tide") == "潮位上涨", "失败操作写入了无效读数")
	_page("潮位上涨", "东堤封闭", true)
	await _tick(0.05)
	_page("潮位上涨", "东堤封闭", true)
	await _capture("rollback")


func _wait_and_retry() -> void:
	await _key(KEY_W)
	_check(_player.stage.ui_waiting(), "复核操作未进入等待")
	_page("潮位上涨", "东堤封闭", true)
	await _tick(0.375)
	await create_timer(0.35).timeout
	_check(_player.stage.ui_waiting(), "复核操作提前完成")
	_check(_player.story._variables.get("tide") == "潮位上涨", "等待期间提前提交了复核参数")
	_page("潮位上涨", "东堤封闭", true)
	await _capture("waiting")
	await _key(KEY_ESCAPE)
	_check(not _player.stage.ui_waiting(), "Esc 未取消复核")
	await _tick(0.55)
	_check(_player.story._variables.get("tide") == "潮位上涨", "取消后仍提交了复核参数")
	_page("潮位上涨", "东堤封闭", true)
	await _capture("cancel")
	await _key(KEY_W)
	await _tick(0.375)
	_check(_player.stage.ui_waiting(), "取消后重试未进入等待")
	_page("潮位上涨", "东堤封闭", true)
	await _tick(0.125)
	_check(not _player.stage.ui_waiting() and _player.story._variables.get("tide") == "潮位回落", "复核到期未提交参数")
	_page("潮位上涨", "东堤复核完毕", true)
	await _tick(0.05)
	_page("潮位回落", "东堤复核完毕", true)
	await _capture("committed")


func _save_reset() -> void:
	await _key(KEY_R)
	_page("潮位回落", "东堤开放", true)
	await _save()
	await _key(KEY_B)
	_page("潮位回落", "东堤封闭", true)
	await _key(KEY_ENTER)
	_page("潮位回落", "东堤开放", false, SECOND_LINE)
	await _key(KEY_F3)
	_page("潮位回落", "东堤开放", true)
	await _capture("reset-loaded")


func _run() -> void:
	var args := OS.get_cmdline_user_args()
	if args.size() != 1 or DisplayServer.get_name() == "headless":
		_check(false, "组件属性验收需要真实 Godot 窗口和唯一的剧情文件参数")
		return
	_folder = args[0].replace("\\", "/").get_base_dir()
	_player = PlayerScene.instantiate()
	_player.story.failed.connect(func(message: String): _check(false, message))
	root.add_child(_player)
	_player.set_process(false)
	await _settle()
	_check(root.visible, "游戏窗口不可见")
	if not _failed:
		await _batch_and_reset()
	if not _failed:
		await _next_and_load()
	if not _failed:
		await _rollback()
	if not _failed:
		await _wait_and_retry()
	if not _failed:
		await _save_reset()
	if not _failed:
		print("VNS_UI_PROPERTIES_ACCEPTED")
		_player.stage.command.emit("stop")
