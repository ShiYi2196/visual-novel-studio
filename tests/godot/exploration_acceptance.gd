extends SceneTree

const PlayerScene = preload("res://main.tscn")
const Story = preload("res://story.gd")
const Stage = preload("res://stage.gd")
const Snapshot = preload("res://story_snapshot.gd")
const MOVERS := {"bay": "boat", "island": "scout", "quay": "cart"}

var _story: Story
var _stage: Stage
var _directory := ""
var _mode := ""
var _hud_buttons: Dictionary
var _failed := false
var _captures: Array[Dictionary] = []
var _entries: Array = []


func _initialize() -> void:
	_run.call_deferred()


func _fail(message: String) -> void:
	if _failed:
		return
	_failed = true
	push_error(message)
	if not _directory.is_empty() and root.visible:
		var image := root.get_texture().get_image()
		if image != null and not image.is_empty():
			image.save_png(_directory.path_join("failure-" + _mode + ".png"))
	quit(1)


func _check(valid: bool, message: String) -> void:
	if not valid:
		_fail(message)


func _settle() -> void:
	await process_frame
	await process_frame
	await RenderingServer.frame_post_draw


func _checkpoint() -> Dictionary:
	return {"waiting": _story._waiting, "node": _story._node_id, "line": _story._line.get("id", ""),
		"world": _story._scene_world.snapshot(), "history": _story._history.size(), "visits": _story._variables.visits}


func _shot(label: String) -> void:
	await _settle()
	var image := root.get_texture().get_image()
	if not root.visible or root.mode == Window.MODE_MINIMIZED or image == null or image.is_empty() or image.get_size() != root.size:
		_fail("未取得实际试玩窗口画面：" + label)
		return
	_check(image.save_png(_directory.path_join(label + ".png")) == OK, "截图保存失败：" + label)
	if label in ["free-start", "free-touch"]:
		var area := _stage._scene_joystick.get_global_rect()
		var scale := Vector2(image.get_size()) / root.get_visible_rect().size
		var center := area.get_center()
		var down := center + Vector2.DOWN * area.size.y * 0.3
		var difference := image.get_pixelv(Vector2i(center * scale)).get_luminance() - image.get_pixelv(Vector2i(down * scale)).get_luminance()
		_check(difference > 0.25 if label == "free-start" else difference < -0.25, "触屏摇杆未随拖动绘制：" + label)
	_captures.append(_checkpoint().merged({"name": label, "hudClicks": _story._variables.hud_clicks,
		"showReceipt": _story._variables.hud_show_receipt,
		"width": image.get_width(), "height": image.get_height(), "menu": _stage._game_menu.reading_menu(),
		"dialogue": _stage.dialogue_visible(), "joystick": _stage._scene_joystick.is_visible_in_tree()}))


func _key(code: Key, pressed: bool) -> void:
	var event := InputEventKey.new()
	event.keycode = code
	event.pressed = pressed
	root.push_input(event, true)


func _tap(code: Key) -> void:
	_key(code, true)
	_key(code, false)


func _move(code: Key, seconds: float) -> void:
	_key(code, true)
	_story.tick(seconds)
	_key(code, false)


func _center(control: Control) -> Vector2:
	return control.get_global_transform_with_canvas() * (control.size * 0.5)


func _hover(center: Vector2) -> Control:
	var motion := InputEventMouseMotion.new()
	motion.position = center
	motion.global_position = center
	root.push_input(motion, true)
	return root.gui_get_hovered_control()


func _click_at(center: Vector2) -> void:
	for pressed: bool in [true, false]:
		var event := InputEventMouseButton.new()
		event.button_index = MOUSE_BUTTON_LEFT
		event.button_mask = MOUSE_BUTTON_MASK_LEFT if pressed else 0
		event.pressed = pressed
		event.position = center
		event.global_position = center
		root.push_input(event, true)
	await _settle()


func _click(control: Control, label: String) -> void:
	if control == null or not control.is_visible_in_tree() or not control.get_rect().has_area() or (control is Button and control.disabled):
		_fail("控件不可操作：" + label)
		return
	var center := _center(control)
	var hovered := _hover(center)
	if not root.get_visible_rect().has_point(center) or hovered != control:
		_fail("点击未命中：%s，实际命中 %s" % [label, hovered])
		return
	await _click_at(center)


func _button(action: String) -> void:
	var owner: Control = _stage._confirmation if _stage._confirmation.visible else _stage._game_menu
	for button: Button in owner.find_children("*", "Button", true, false):
		if button.is_visible_in_tree() and button.get_meta("action", "") == action:
			await _click(button, action)
			return
	_fail("菜单缺少可见按钮：" + action)


func _occupied() -> Array[String]:
	var zones: Array[String] = []
	for identity: String in _story._variables:
		if identity.begins_with("at_") and _story._variables[identity]:
			zones.append(identity)
	return zones


func _watch_visit(identity: String) -> void:
	if identity == "visits":
		_entries.append([_story._node_id, _story._scene_world.current_scene(), _occupied(), int(_story._variables.visits)])


func _position(horizontal: float, vertical: float, visits: int, zone := "") -> void:
	var world := _story._scene_world.snapshot()
	var actual := Vector2(world.get("x", -1), world.get("y", -1))
	var expected := Vector2(horizontal, vertical)
	_check(world.get("sceneId") == _story._scene_id and world.get("playerId") == MOVERS.get(_story._scene_id)
		and actual.is_equal_approx(expected), "移动对象应位于 %s，实际为 %s" % [expected, world])
	_check(_story._variables.visits == visits and _occupied() == ([] if zone.is_empty() else [zone]),
		"预期进入 %d 次、占用 %s，实际为 %s，事件 %s" % [visits, zone, _story._variables, _entries])


func _exploring(node_id: String, depth: int) -> void:
	var scene_id := "bay" if node_id == "sail" else "island"
	_check(_story._waiting == "exploration" and _story._node_id == node_id and _story._scene_id == scene_id
		and _story._line.is_empty() and _story._reading.mode.is_empty(),
		"应停在探索节点 %s，实际为 %s / %s" % [node_id, _story._node_id, _story._waiting])
	_check(not paused and not _stage._game_menu.visible and _story._scene_world.can_control()
		and _stage._scene_joystick.is_visible_in_tree(), "探索地图未恢复移动或触屏摇杆：" + node_id)
	_check(not _stage.dialogue_visible() and not _stage._dialogue.has_panel() and not _stage._dialogue._can_advance
		and not _stage._interaction.visible and not _stage._menu.visible, "探索时出现对白、选项或点击互动层")
	var buttons := _stage._toolbar._buttons
	_check(buttons.auto.disabled and buttons.skip.disabled and not buttons.save.disabled, "探索时阅读或快存按钮状态错误")
	_check(_story._history.size() == depth and _story._history[-1].node == node_id
		and _story._history[-1].waiting == "exploration" and Snapshot.valid_history(_story._book, _story._history),
		"探索恢复点无效或重复，预期 %d 个，实际 %d 个" % [depth, _story._history.size()])


func _line(line_id: String, depth: int) -> void:
	var dialogue := _stage._dialogue
	_check(_story._waiting == "line" and _story._line.get("id") == line_id and _story._history.size() == depth
		and _stage.page_visible("line") and dialogue._can_advance and not dialogue._paused and _stage.text_complete()
		and dialogue._body.is_visible_in_tree() and dialogue._body.get_parsed_text() == _story._line.get("text"),
		"普通对白或回退点不符：" + line_id)
	_check(_story._scene_world.can_control() == (line_id == "cargo") and not _stage._scene_joystick.visible,
		"对白期间的移动权限错误：" + line_id)


func _hud_button(component_id: String) -> Button:
	var hud := _stage._hud
	if hud != null and hud.is_visible_in_tree() and hud._inputs.has(component_id):
		var button: Button = hud._inputs[component_id].button
		if button.get_meta("component_id", "") == component_id and hud.is_ancestor_of(button):
			return button
	_fail("常驻画布缺少对应的按钮输入：" + component_id)
	return null


func _receipt_button(enabled: bool) -> Button:
	var button := _hud_button(_hud_buttons.toggle)
	if button == null:
		return null
	var clicks: int = int(_story._variables.hud_clicks)
	_check(_story._variables.get("hud_show_receipt") == enabled, "回执显示开关应为 %s" % enabled)
	var shown := clicks == 2 and enabled
	var first := Vector2(153.5, 230.4)
	var second := Vector2(384, 230.4)
	var expected := second if shown else first
	var canvas := _stage._hud.get_global_transform_with_canvas()
	var actual := canvas.affine_inverse() * _center(button)
	_check(actual.distance_to(expected) < 1.0,
		"发送 %d 次、开关 %s 时，回执按钮中心应在 %s，实际 %s" % [clicks, enabled, expected, actual])
	var other := _hover(canvas * (first if shown else second))
	_check(other != button, "回执按钮移位后旧位置仍可点击")
	var hovered := _hover(canvas * expected)
	_check(hovered == button and not button.disabled, "回执按钮未在预期位置接收输入：%s" % expected)
	return button


func _hud_state(expected: Dictionary, clicks: int, in_menu := false) -> void:
	var actual := _checkpoint()
	_check(actual == expected, "常驻按钮操作改变了剧情或位置，预期 %s，实际 %s" % [expected, actual])
	_check(_story._variables.get("hud_clicks") == clicks,
		"发送信号次数应为 %d，实际 %s" % [clicks, _story._variables.get("hud_clicks")])
	_check(paused == in_menu and _story._browsing == in_menu and _stage._game_menu.reading_menu() == ("pause" if in_menu else ""),
		"常驻画布的暂停菜单状态错误：" + _stage._game_menu.reading_menu())
	if in_menu:
		_check(not _story._scene_world.can_control() and not _stage._scene_joystick.visible, "暂停菜单未锁定移动")
	elif expected.waiting == "line":
		_line(expected.line, expected.history)
	else:
		_exploring(expected.node, expected.history)


func _hud_actions(prefix: String) -> void:
	var before := _checkpoint()
	_hud_state(before, 0)
	_receipt_button(true)
	var sender := _hud_button(_hud_buttons["signal"])
	if sender == null:
		return
	var point := _center(sender)
	await _click(sender, "常驻画布发送信号")
	_story.tick(0.25)
	_hud_state(before, 1)
	await _click(_hud_button(_hud_buttons.pause), "常驻画布打开暂停菜单")
	_hud_state(before, 1, true)
	if _failed:
		return
	var hovered := _hover(point)
	var menu := _stage._game_menu
	if hovered == null or (hovered != menu and not menu.is_ancestor_of(hovered)):
		_fail("暂停菜单未遮住发送信号按钮，实际命中 %s" % [hovered])
		return
	await _click_at(point)
	_tap(KEY_J)
	_move(KEY_RIGHT if before.waiting == "exploration" else KEY_D, 0.375)
	_hud_state(before, 1, true)
	await _shot(prefix + "-hud-pause")
	await _button("return")
	_story.tick(0.25)
	_hud_state(before, 1)
	await _click(_hud_button(_hud_buttons["signal"]), "关闭暂停菜单后再次发送信号")
	_story.tick(0.25)
	_hud_state(before, 2)
	await _shot(prefix + "-hud-resumed")
	await _click(_receipt_button(true), "回执显示时点击右侧按钮关闭开关")
	_hud_state(before, 2)
	var moved := _receipt_button(false)
	if prefix == "free":
		await _shot("free-receipt-off")
	await _click(moved, "点击补位后的左侧按钮恢复回执")
	_hud_state(before, 2)
	_receipt_button(true)
	_tap(KEY_F8)
	_tap(KEY_J)
	_check(not _stage._hud.is_visible_in_tree() and _story._variables.hud_clicks == 2, "纯净模式响应了常驻按钮快捷键")
	_tap(KEY_F8)
	_hud_state(before, 2)
	_tap(KEY_J)
	await _settle()
	_hud_state(before, 3)
	_receipt_button(true)


func _start() -> void:
	_check(_story._waiting == "title" and _story._history.is_empty() and _stage.page_visible("title"), "标题没有就绪")
	await _button("start")
	_story.tick(0.125)
	_exploring("sail", 1)
	_position(320, 300, 0)
	_check(_story._snapshots.dialogue(_story).is_empty(), "零台词开局产生了对白记录")


func _pause_menu() -> void:
	var before := _story._scene_world.snapshot()
	_key(KEY_RIGHT, true)
	_tap(KEY_ESCAPE)
	await _settle()
	_check(paused and _story._browsing and _stage._game_menu.reading_menu() == "pause"
		and not _stage._scene_joystick.visible and not _story._scene_world.can_control(), "Esc 未暂停探索并显示暂停菜单")
	_story.tick(1.0)
	_key(KEY_RIGHT, false)
	_check(_story._scene_world.snapshot() == before, "打开暂停菜单后仍在移动")


func _quick_save() -> void:
	_tap(KEY_F2)
	_check(_story.save_error.is_empty() and _story._quick_save.notice.contains("已快存"), "探索快存失败：" + _story.save_error)
	var history := _story._slots.quick_history
	_check(history.size() == _story._history.size() and not history.is_empty() and history[-1].waiting == "exploration"
		and history[-1].world == _story._scene_world.snapshot() and Snapshot.valid_history(_story._book, history),
		"快存遗漏探索位置或写入了重复恢复点")


func _quick_load() -> void:
	var events := _entries.size()
	_key(KEY_RIGHT, true)
	_tap(KEY_F3)
	_story.tick(0.5)
	_key(KEY_RIGHT, false)
	_check(_entries.size() == events, "读取快存时重复执行了触发蓝图：" + str(_entries))


func _touch_move() -> void:
	var stick := _stage._scene_joystick
	var center := _center(stick)
	var drag := InputEventScreenDrag.new()
	drag.index = 2
	drag.position = center + Vector2.DOWN * stick.get_global_rect().size.x * 0.6
	for pressed: bool in [true, false]:
		var touch := InputEventScreenTouch.new()
		touch.index = drag.index
		touch.position = center if pressed else drag.position
		touch.pressed = pressed
		root.push_input(touch, true)
		if pressed:
			root.push_input(drag, true)
		_story.tick(0.375)
		if pressed:
			_position(560, 420, 1)
			await _shot("free-touch")


func _free() -> void:
	await _shot("free-start")
	await _hud_actions("free")
	await _click(_stage, "空白地图")
	_exploring("sail", 1)
	for code: Key in [KEY_SPACE, KEY_ENTER, KEY_A, KEY_S, KEY_BACKSPACE]:
		_tap(code)
		_story.tick(6.0)
		_exploring("sail", 1)
		_position(320, 300, 0)
	_move(KEY_RIGHT, 0.375)
	_position(440, 300, 0)
	for pressed: bool in [true, false]:
		var event := InputEventJoypadButton.new()
		event.device = 7
		event.button_index = JOY_BUTTON_DPAD_RIGHT
		event.pressed = pressed
		root.push_input(event, true)
		_story.tick(0.375)
	_position(560, 300, 1, "at_buoy")
	_quick_save()
	await _touch_move()
	_position(560, 420, 1)
	await _click(_stage._scene_joystick._menu, "地图菜单")
	_check(paused and _stage._game_menu.reading_menu() == "pause", "地图菜单按钮没有打开暂停页")
	_tap(KEY_ESCAPE)
	_story.tick(0.5)
	_exploring("sail", 1)
	_position(560, 420, 1)
	_quick_load()
	_exploring("sail", 1)
	_position(560, 300, 1, "at_buoy")
	_tap(KEY_F6)
	_check(paused and _story._manual and not _stage._scene_joystick.visible, "F6 未锁定地图")
	_move(KEY_RIGHT, 1.0)
	_tap(KEY_F6)
	_story.tick(0.5)
	_exploring("sail", 1)
	_position(560, 300, 1, "at_buoy")
	var before := _checkpoint()
	await _click(_receipt_button(true), "条件隐藏回执后点击补位按钮")
	_hud_state(before, 3)
	_receipt_button(false)
	await _pause_menu()
	await _shot("pause")
	await _button("mainMenu")
	var dialog := _stage._confirmation
	if not dialog.visible or not dialog.message.contains("标题") or _story._waiting != "exploration":
		_fail("返回标题前缺少确认或提前退出了地图")
		return
	await _button(dialog._definition.get("acceptButtonAction", "confirmYes"))
	_check(not paused and _story._waiting == "title" and _story._scene_world.snapshot().is_empty(), "持续地图无法退出到标题")
	await _shot("title")
	await _start()
	_check(_story._variables.hud_clicks == 0, "重开游戏后发送次数未归零")
	_receipt_button(true)
	await _shot("free-reopened")
	_check(_entries == [["sail", "bay", ["at_buoy"], 1]], "恢复或重开地图重复触发了浮标：" + str(_entries))


func _save() -> void:
	_move(KEY_RIGHT, 0.75)
	_exploring("sail", 1)
	_position(560, 300, 1, "at_buoy")
	await _pause_menu()
	await _button("save")
	_check(_stage._game_menu.reading_menu() == "slots" and _story._record_mode == "save", "暂停菜单没有打开普通存档页")
	await _shot("manual-save")
	await _button("save:1")
	_check(_story.save_error.is_empty() and _stage._game_menu.reading_menu() == "pause", "普通存档失败或未返回暂停菜单")
	await _button("return")
	_exploring("sail", 1)
	_position(560, 300, 1, "at_buoy")
	_move(KEY_RIGHT, 1.5)
	_story.tick(1.0)
	_exploring("walk", 2)
	_position(640, 300, 3, "at_arch")
	_check(_entries == [["sail", "bay", ["at_buoy"], 1], ["sail", "bay", ["at_east"], 2], ["walk", "island", ["at_arch"], 3]],
		"应在原节点提交东码头蓝图后再进入海岛：" + str(_entries))
	await _shot("island-spawn")
	_move(KEY_D, 0.125)
	_exploring("walk", 2)
	_position(680, 300, 3, "at_arch")
	_quick_save()
	await _shot("quick-save")
	_move(KEY_D, 0.5)
	_position(840, 300, 3)
	_quick_load()
	_exploring("walk", 2)
	_position(680, 300, 3, "at_arch")


func _back_to_map(node_id: String, depth: int) -> void:
	if _story._history.size() != depth + 1:
		_fail("回退前的恢复点数错误：" + node_id)
		return
	var expected: Dictionary = _story._history[-2].duplicate(true)
	var events := _entries.size()
	_tap(KEY_BACKSPACE)
	_story.tick(0.5)
	_exploring(node_id, depth)
	_check(_story._scene_world.snapshot() == expected.world and _story._state.snapshot() == expected.variables
		and _entries.size() == events, "回退时位置、参数变化或重复执行了触发蓝图：" + node_id)


func _dialogue_and_back() -> void:
	_move(KEY_D, 0.5)
	_exploring("walk", 2)
	_position(840, 300, 3)
	await _shot("leave-arch")
	_move(KEY_A, 0.5)
	await _settle()
	_line("light", 3)
	_check(_entries == [["walk", "island", ["at_arch"], 4]], "拱门重入时应先执行且只执行一次蓝图：" + str(_entries))
	_move(KEY_D, 0.5)
	_move(KEY_RIGHT, 0.5)
	_position(680, 300, 4, "at_arch")
	await _shot("dialogue")
	await _hud_actions("dialogue")
	await _click(_stage, "对白期间点击画面")
	_line("home", 4)
	_tap(KEY_SPACE)
	_story.tick(0.5)
	_exploring("walk", 5)
	_position(680, 300, 4, "at_arch")
	_move(KEY_D, 0.125)
	_position(720, 300, 4, "at_arch")
	await _shot("resumed")
	_tap(KEY_BACKSPACE)
	_line("home", 4)
	_position(680, 300, 4, "at_arch")
	_tap(KEY_BACKSPACE)
	_line("light", 3)
	_back_to_map("walk", 2)
	_position(680, 300, 3, "at_arch")
	await _shot("back-island")
	_back_to_map("sail", 1)
	_position(320, 300, 0)
	await _shot("back-bay")


func _load() -> void:
	_quick_load()
	_exploring("walk", 2)
	_position(680, 300, 3, "at_arch")
	await _shot("quick-load")
	await _click(_stage, "读档后仍在出口范围内的地图")
	_tap(KEY_SPACE)
	_story.tick(6.0)
	_exploring("walk", 2)
	_position(680, 300, 3, "at_arch")
	await _dialogue_and_back()
	_quick_load()
	_exploring("walk", 2)
	_position(680, 300, 3, "at_arch")
	await _pause_menu()
	await _button("load")
	await _button("load:1")
	_check(_stage._game_menu._confirm == "load:1" and _stage._game_menu._slot_confirm.is_visible_in_tree(), "普通读档缺少确认")
	_position(680, 300, 3, "at_arch")
	await _shot("confirm-load")
	await _button("confirm")
	_story.tick(0.5)
	_exploring("sail", 1)
	_position(560, 300, 1, "at_buoy")
	_check(_entries == [["walk", "island", ["at_arch"], 4]], "读档或回退重复执行了区域蓝图：" + str(_entries))
	await _shot("manual-load")
	_move(KEY_UP, 0.625)
	await _settle()
	_line("cargo", 2)
	_check(_story._scene_id == "quay" and _entries.size() == 2 and _entries[-1] == ["sail", "bay", ["at_north"], 2],
		"北码头出口与东码头混用或切场顺序错误：" + str(_entries))
	_position(320, 300, 2)
	_move(KEY_RIGHT, 0.375)
	_position(440, 300, 2)
	_line("cargo", 2)
	await _shot("shortcut")


func _run() -> void:
	var args := OS.get_cmdline_user_args()
	if args.size() != 1 or DisplayServer.get_name() == "headless":
		_fail("自由探索验收需要真实窗口和隔离工程")
		return
	var directory := args[0].replace("\\", "/").get_base_dir()
	var plan: Variant = JSON.parse_string(FileAccess.get_file_as_string(directory.path_join("exploration.json")))
	if (not plan is Dictionary or plan.get("mode") not in ["free", "save", "load"]
			or not plan.get("buttons") is Dictionary or not plan.buttons.has_all(["signal", "pause", "toggle"])):
		_fail("自由探索验收缺少运行模式或常驻按钮标识")
		return
	_mode = plan.mode
	_hud_buttons = plan.buttons
	var profile := directory.get_base_dir().path_join("profile")
	var user_dir := ProjectSettings.globalize_path("user://").replace("\\", "/")
	if OS.get_environment("APPDATA").replace("\\", "/") != profile or not user_dir.begins_with(profile + "/"):
		_fail("Godot 用户数据没有隔离到本轮目录")
		return
	_directory = directory
	root.gui_embed_subwindows = true
	var player: Node = PlayerScene.instantiate()
	_story = player.story
	_stage = player.stage
	_story.failed.connect(_fail)
	player._audio.failed.connect(_fail)
	root.add_child(player)
	player.set_process(false)
	root.grab_focus()
	for frame in 60:
		await process_frame
		if root.has_focus():
			break
	await _settle()
	if not root.visible or not root.has_focus():
		_fail("真实试玩窗口未获得焦点")
		return
	_story._state.variable_changed.connect(_watch_visit)
	await _start()
	if _failed:
		return
	match _mode:
		"free": await _free()
		"save": await _save()
		"load": await _load()
	if not _failed:
		print("VNS_EXPLORATION_ACCEPTED ", JSON.stringify({"mode": _mode, "pid": OS.get_process_id(), "captures": _captures, "entries": _entries}))
		_stage.command.emit("stop")
