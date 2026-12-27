extends SceneTree

const PlayerScene = preload("res://main.tscn")
const StagePage = preload("res://stage_page.gd")
const FIRST_LINE := "夜航船正等着灯塔的信号。"

var _player: Node
var _page: StagePage
var _button: Button
var _folder := ""
var _failed := false
var _pointer := Vector2.ZERO
var _safe: Vector2
var _center: Vector2
var _expected := "待命"


func _initialize() -> void:
	_run.call_deferred()


func _fail(message: String) -> void:
	if _failed:
		return
	_failed = true
	push_error("按钮状态事件验收失败，" + message)
	quit(1)


func _settle() -> void:
	await process_frame
	await process_frame
	await RenderingServer.frame_post_draw


func _capture(state: String) -> void:
	if _failed:
		return
	var file := _folder.path_join("ui-button-events-" + state + ".png")
	var image := root.get_texture().get_image()
	if image.is_empty() or image.save_png(file) != OK:
		_fail("保存窗口截图失败 " + file)


func _move(point: Vector2, held := false) -> void:
	var motion := InputEventMouseMotion.new()
	motion.position = point
	motion.global_position = point
	motion.relative = point - _pointer
	motion.button_mask = MOUSE_BUTTON_MASK_LEFT if held else 0
	_pointer = point
	root.push_input(motion, true)


func _left(down: bool) -> void:
	var event := InputEventMouseButton.new()
	event.position = _pointer
	event.global_position = _pointer
	event.button_index = MOUSE_BUTTON_LEFT
	event.button_mask = MOUSE_BUTTON_MASK_LEFT if down else 0
	event.pressed = down
	root.push_input(event, true)


func _key(code: Key, down: bool, echo := false) -> void:
	var event := InputEventKey.new()
	event.keycode = code
	event.pressed = down
	event.echo = echo
	root.push_input(event, true)


func _tap(code: Key) -> void:
	_key(code, true)
	_key(code, false)


func _expect(step: String, added := "") -> void:
	if _failed:
		return
	if not added.is_empty():
		_expected += "→" + added
	if _player.stage.ui_waiting():
		_fail(step + "时进入了等待，按钮状态事件应同步完成")
		return
	var body: RichTextLabel = _player.stage._dialogue._body
	var line_id: String = _player.story._line.get("id", "")
	if line_id != "signal_0" or not _player.stage.page_visible("line") or not body.is_visible_in_tree() or body.get_parsed_text() != FIRST_LINE:
		_fail("%s后应停在首句「%s」，实际行号 %s，正文「%s」" % [step, FIRST_LINE, line_id, body.get_parsed_text()])
		return
	var actual: Variant = _player.story._variables.get("button_trace")
	if actual != _expected:
		var reason := "事件顺序或内容不符"
		if actual is String and actual.begins_with(_expected + "→"):
			reason = "额外触发了「%s」" % actual.trim_prefix(_expected + "→")
		elif actual is String and _expected.begins_with(actual + "→"):
			reason = "未同步记录「%s」" % _expected.trim_prefix(actual + "→")
		var notice: Label = _player.stage._toolbar._notice
		var detail := "，窗口提示「%s」" % notice.text if notice.is_visible_in_tree() else ""
		_fail("%s后%s，应为「%s」，实际「%s」%s" % [step, reason, _expected, actual, detail])
		return
	var texts: Array[String] = []
	for label: Label in _page.find_children("*", "Label", true, false):
		if not label.is_visible_in_tree():
			continue
		var area := label.get_global_transform_with_canvas() * Rect2(Vector2.ZERO, label.size)
		if not root.get_visible_rect().encloses(area) or label.get_line_count() > label.get_visible_line_count():
			_fail("%s后文字超出窗口或被裁切「%s」，显示区域 %s" % [step, label.text, area])
			return
		texts.append(label.text)
	if not _button.is_visible_in_tree() or not texts.has("发送信号  J") or not texts.has(_expected):
		_fail("%s后应显示发送信号按钮和记录「%s」，实际可见文字 %s" % [step, _expected, texts])


func _blocked_inputs(reason: String) -> void:
	if not _button.disabled:
		_fail(reason + "时发送信号按钮仍可操作")
		return
	_expect(reason + "生效")
	_move(_center)
	_expect(reason + "时移入")
	_left(true)
	_expect(reason + "时按下")
	_left(false)
	_expect(reason + "时松开")
	_move(_safe)
	_expect(reason + "时移出")
	_tap(KEY_J)
	_expect(reason + "时使用快捷键 J")
	await _settle()
	_expect(reason + "期间等待画面刷新")


func _drag_out() -> void:
	_move(_center)
	if root.gui_get_hovered_control() != _button:
		_fail("鼠标移入中心 %s 时未命中发送信号按钮，实际命中 %s" % [_center, root.gui_get_hovered_control()])
		return
	_expect("首次移入按钮", "悬停")
	_move(_center + Vector2(6, 0))
	_expect("在按钮内继续移动")
	_left(true)
	_expect("拖动前按下左键", "按下")
	_move(_center, true)
	_expect("按住左键在按钮内移动")
	await create_timer(0.35).timeout
	await _settle()
	_expect("持续按住左键跨帧")
	_capture("held")
	_move(_safe, true)
	if root.gui_get_hovered_control() == _button:
		_fail("按住左键拖到安全区 %s 后仍命中发送信号按钮" % _safe)
		return
	_expect("按住左键拖出按钮", "移出")
	_left(false)
	_expect("拖出按钮后在外部松开左键", "松开")
	await _settle()
	_expect("外部松开后等待画面刷新")


func _click_inside() -> void:
	_move(_center)
	_expect("拖出松开后重新移入", "悬停")
	_left(true)
	_expect("在按钮内按下左键", "按下")
	_left(false)
	_expect("在按钮内松开左键", "松开→点击")
	_move(_safe)
	_expect("点击后移出按钮", "移出")
	await _settle()
	_expect("正常点击后等待画面刷新")


func _pause_and_resume() -> void:
	_tap(KEY_F6)
	if not paused:
		_fail("F6 未暂停对白页")
		return
	await _blocked_inputs("暂停")
	if _failed:
		return
	_tap(KEY_F6)
	if paused or _button.disabled:
		_fail("再次按 F6 后对白页或发送信号按钮仍处于暂停状态")
		return
	await _settle()
	_expect("F6 恢复对白页")


func _shortcut() -> void:
	_key(KEY_J, true)
	_expect("按下快捷键 J", "按下→松开→点击")
	_key(KEY_J, true, true)
	_expect("按住 J 产生自动重复键盘事件")
	_key(KEY_J, false)
	_expect("松开 J")
	await _settle()
	_expect("快捷键结束后等待画面刷新")
	_capture("result")


func _move_while_held() -> void:
	_move(_center)
	_left(true)
	_tap(KEY_M)
	await _settle()
	_left(false)
	_move(_center + Vector2(2, 0))
	await _settle()
	_expected = str(_player.story._variables.button_trace)
	if _expected not in ["移位", "移位→移出"] or root.gui_get_hovered_control() == _button:
		_fail("按钮移位后原位置仍然命中或触发了点击「%s」" % _expected)
		return
	var moved := _button.get_global_transform_with_canvas() * (_button.size * 0.5)
	if moved.distance_to(_center) < root.get_visible_rect().size.x * 0.2:
		_fail("蓝图改动未应用到按钮位置")
		return
	_move(moved)
	_expect("移动后在新位置悬停", "悬停")
	_left(true)
	_left(false)
	_expect("移动后在新位置点击", "按下→松开→点击")
	await _settle()
	_capture("moved")


func _run() -> void:
	var args := OS.get_cmdline_user_args()
	if args.size() != 1 or DisplayServer.get_name() == "headless":
		_fail("需要真实 Godot 窗口和唯一的剧情文件参数")
		return
	_folder = args[0].replace("\\", "/").get_base_dir()
	_player = PlayerScene.instantiate()
	_player.story.failed.connect(_fail)
	root.add_child(_player)
	await _settle()
	if not root.visible or not _player.stage.page_visible("title"):
		_fail("游戏窗口或自定义标题页不可见")
		return
	_safe = root.get_visible_rect().size * Vector2(0.1, 0.5)
	_move(_safe)
	_tap(KEY_ENTER)
	await _settle()
	_page = _player.stage._dialogue._page
	if _page == null or not _page.is_visible_in_tree():
		_fail("从标题按回车后未显示自定义对白页")
		return
	var buttons := _page.find_children("*", "Button", true, false)
	if buttons.size() != 1:
		_fail("自定义对白页应只有一个发送信号按钮，实际 %d 个" % buttons.size())
		return
	_button = buttons[0]
	_page.requested.connect(func(action: String): _fail("纯事件按钮意外请求了系统操作「%s」" % action))
	_page.feedback.connect(_fail)
	_center = _button.get_global_transform_with_canvas() * (_button.size * 0.5)
	_move(_safe)
	if root.gui_get_hovered_control() == _button:
		_fail("初始安全位置 %s 仍命中发送信号按钮" % _safe)
		return
	_expect("进入自定义对白页")
	await _blocked_inputs("禁用")
	if _failed:
		return
	_move(_safe)
	_tap(KEY_E)
	if paused or _button.disabled:
		_fail("按 E 后页面按键事件未启用发送信号按钮")
		return
	_expect("在安全区启用按钮")
	if not _failed:
		await _drag_out()
	if not _failed:
		await _click_inside()
	if not _failed:
		await _pause_and_resume()
	if not _failed:
		await _shortcut()
	if not _failed:
		await _move_while_held()
	if not _failed:
		print("VNS_UI_BUTTON_EVENTS_ACCEPTED 按钮悬停、移出、按住、拖出松开、内按内松、快捷键顺序、禁用与暂停通过。")
		_player.stage.command.emit("stop")
