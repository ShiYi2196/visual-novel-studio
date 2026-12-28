extends SceneTree

const PlayerScene = preload("res://main.tscn")
const StagePage = preload("res://stage_page.gd")

var _player: Node
var _folder := ""
var _failed := false
var _starts := 0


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
	if _player.stage.ui_waiting():
		await create_timer(0.35).timeout
	await _settle()
	var file := _folder.path_join("ui-waits-" + state + ".png")
	var image := root.get_texture().get_image()
	_check(not image.is_empty() and image.save_png(file) == OK, "截图保存失败 " + file)


func _key(code: Key) -> void:
	for down: bool in [true, false]:
		var event := InputEventKey.new()
		event.keycode = code
		event.pressed = down
		root.push_input(event, true)
	await _settle()


func _button_center(page: StagePage, action: String) -> Vector2:
	var button: Button = page.available_button(action) if page != null else null
	if button == null:
		_check(false, "页面缺少可点击按钮 " + action)
		return Vector2.ZERO
	return button.get_global_transform_with_canvas() * (button.size * 0.5)


func _title_center(identity: String) -> Vector2:
	var page: StagePage = _player.stage._game_menu._title
	var button: Button = page._inputs.get(identity, {}).get("button") if page != null else null
	if button == null or not button.is_visible_in_tree() or button.disabled:
		_check(false, "找不到可用的标题或结束页按钮：" + identity)
		return Vector2.ZERO
	return button.get_global_transform_with_canvas() * (button.size * 0.5)


func _click(point: Vector2) -> void:
	if _failed:
		return
	var motion := InputEventMouseMotion.new()
	motion.position = point
	motion.global_position = point
	root.push_input(motion, true)
	for down: bool in [true, false]:
		var event := InputEventMouseButton.new()
		event.button_index = MOUSE_BUTTON_LEFT
		event.pressed = down
		event.position = point
		event.global_position = point
		root.push_input(event, true)
	await _settle()


func _expect(waiting: bool, counter: int, step: String) -> void:
	var story = _player.story
	_check((story._ui_task != null) == waiting and _player.stage.ui_waiting() == waiting, step + "的等待状态错误")
	_check(story._variables.get("counter") == counter, step + "的计数错误 " + str(story._variables))
	_check(not waiting or not _player.stage._confirmation.visible, step + "提前弹出了确认框")


func _page_count(expected: int) -> void:
	var state = _player.story._state
	_check(state.page_id == "ui:say" and state.page_values.get("counter") == expected, "本句计数与预期不符 " + str(state.page_values))
	var button = _player.stage._dialogue._page._inputs.tally
	_check(button.label.text == "本句记录 %d" % expected, "按钮文字未跟随本句计数 " + button.label.text)


func _receipt(page: StagePage, identity: String, answer: String) -> void:
	var button: Button = page._inputs[identity].button
	await _click(button.get_global_transform_with_canvas() * (button.size * 0.5))
	var prompt = _player.stage._confirmation
	_check(prompt.visible and prompt.message == "领取本页回执吗？", "未读取本次按钮的默认预设输入")
	if not _failed:
		await _click(_button_center(prompt._page, answer))
		_check(not prompt.visible, "弹窗返回后仍占用原按钮")


func _click_outputs() -> void:
	var story = _player.story
	var title: StagePage = _player.stage._game_menu._title
	var caller: Button = title._inputs.receipt_caller.button
	var point := caller.get_global_transform_with_canvas() * (caller.size * 0.5)
	await _click(point)
	_check(story._variables.graph_amount == -2 and story._ui_task == null, "预设未放行时需要走中止出口")
	await _receipt(title, "receipt_main", "confirmNo")
	_check(story._variables.click_reason == "cancelled" and story._variables.click_amount == -1, "取消结果没有执行明示分支或越过停止步骤")
	_check(story._variables.click_zero == -5, "取消时应使用弹窗默认输出")
	await _receipt(title, "receipt_main", "dialogResult:confirm")
	_expect(true, 1, "回执蓝图等待中")
	story.tick(0.125)
	_check(story._variables.click_amount == -1 and story._variables.click_empty, "蓝图未完成就交出了默认结果")
	await _key(KEY_ESCAPE)
	story.tick(1.0)
	_check(story._variables.click_amount == -1 and story._variables.click_reason == "cancelled", "取消等待后继续了旧调用")
	await _receipt(title, "receipt_main", "dialogResult:confirm")
	story.tick(0.25)
	_expect(false, 1, "回执蓝图返回")
	_check(story._variables.click_amount == 54 and story._variables.click_reason == "completed", "弹窗输出、蓝图输出或父子预设同名结果串用")
	_check(not story._variables.click_empty and story._variables.click_zero == 0, "开关假或数值零被默认值覆盖")
	await _click(point)
	_expect(true, 1, "页面事件调用预设")
	_check(story._variables.graph_amount == -2, "预设尚未返回就写回了结果")
	story.tick(0.25)
	_check(story._variables.graph_amount == 57 and story._state.page_values.counter == 50, "蓝图未从完成出口读取本次预设的输出")
	await _capture("receipt")
	var failed: Button = title._inputs.receipt_failed.button
	await _click(failed.get_global_transform_with_canvas() * (failed.size * 0.5))
	_expect(false, 1, "回执蓝图出错后撤销本次写入")
	_check(story._variables.click_amount == 54 and not story._broken, "蓝图执行失败后仍交出了默认值或中止了剧情")


func _interrupted() -> void:
	var story = _player.story
	var menu = _player.stage._game_menu
	await _click(_button_center(menu._title, "load"))
	_expect(true, 1, "报错前等待")
	story.tick(0.5)
	_expect(false, 1, "后续入口报错应撤销整批写入")
	_check(story._state.page_values.get("counter") == 50, "后续事件报错后仍提交了标题变量")
	_check(menu.reading_menu() == "title" and not story._broken, "失败后仍打开读档列表或终止剧情")
	await _click(_title_center("depart"))
	_expect(true, 1, "原页面关闭前")
	menu.hide_title()
	await _settle()
	story.tick(1.0)
	_expect(false, 1, "页面关闭后丢弃原任务")
	_check(story._variables.visits == 0, "退出页面后仍提交了旧操作")
	story.command("restart")
	await _settle()


func _depart() -> void:
	var story = _player.story
	var stage = _player.stage
	var point := _title_center("depart")
	await _click(point)
	_expect(true, 1, "点击启程")
	story.tick(0.25)
	await _click(point)
	_expect(true, 1, "重复点击启程")
	story.command("pause")
	story.tick(1.0)
	_check(paused, "暂停命令未生效")
	_expect(true, 1, "暂停期间")
	await _capture("paused")
	story.command("resume")
	_check(not paused, "恢复命令未生效")
	story.tick(0.125)
	_expect(true, 1, "恢复后尚未到期")
	story.tick(0.125)
	await _capture("confirm")
	_check(not stage._notice.label.visible, "旧操作的错误提示残留在新弹窗后面")
	_expect(false, 3, "启程等待结束")
	_check(stage._confirmation.is_visible_in_tree() and stage._confirmation.message == "准备启程吗？", "等待后缺少启程确认")
	_check(_starts == 0 and story._variables.visits == 1, "重复执行了点击事件或提前开始了游戏")
	await _click(_button_center(stage._confirmation._page, "confirmYes"))
	_check(story._waiting == "gamePage" and story._state.page_id == "departure_notice", "普通启程遗漏作品开场页")
	if _failed:
		return
	await _click(_button_center(stage._game_page, "return"))
	_check(story._variables.default_runs == 1 and story._cover_wait and story._flow._cover.get("color") == "#342145",
		"普通启程没有按作品流程初始化并使用默认过渡")
	story.tick(1.0)
	_expect(false, 0, "确认启程")
	_check(_starts == 1 and not stage._confirmation.visible and story._line.get("id") == "beacon_0", "确认后应只启动一次并进入首句")


func _tally_center() -> Vector2:
	var button: Button = _player.stage._dialogue._page._inputs.tally.button
	return button.get_global_transform_with_canvas() * (button.size * 0.5)


func _tally() -> void:
	var story = _player.story
	_page_count(1)
	await _receipt(_player.stage._dialogue._page, "receipt_say", "dialogResult:confirm")
	_expect(true, 0, "对白回执等待")
	story.tick(0.25)
	_check(story._variables.click_amount == 5 and story._state.page_values.counter == 1, "对白回执错误复用了标题的同名页面变量")
	_page_count(1)
	await _key(KEY_F2)
	await _key(KEY_SPACE)
	_check(story._line.get("id") == "beacon_1", "快存后未进入第二句")
	_page_count(1)
	var point := _tally_center()
	await _click(point)
	_expect(true, 0, "点击记录")
	story.tick(0.25)
	_expect(true, 0, "进入第二段等待")
	_page_count(1)
	await _key(KEY_F3)
	_expect(true, 0, "等待期间按 F3")
	story.command("load")
	_check(story._line.get("id") == "beacon_1", "等待期间读档覆盖了当前对白")
	story.tick(0.375)
	_expect(true, 0, "第二段等待到期前")
	await _capture("dialogue")
	story.tick(0.125)
	_expect(false, 3, "两段等待结束")
	_page_count(2)
	story.tick(1.0)
	_expect(false, 3, "额外推进后")
	_check(story._line.get("id") == "beacon_1", "记录按钮推进了对白")
	await _click(point)
	story.tick(0.25)
	_expect(true, 3, "再次记录")
	await _key(KEY_ESCAPE)
	_expect(false, 3, "Esc 取消当前批")
	story.tick(1.0)
	await _capture("cancel")
	_expect(false, 3, "取消后推进")
	_check(not paused and story._line.get("id") == "beacon_1", "Esc 取消后应留在可操作的第二句")
	await _click(point)
	await create_timer(0.35).timeout
	var buttons = _player.stage._ui_wait._row
	_check(buttons.get_child_count() == 2 and buttons.get_child(0).text == "等待中…", "等待界面应只提供进度提示与玩家取消按钮")
	var cancel: Button = buttons.get_child(-1)
	_check(cancel.is_visible_in_tree() and cancel.text.contains("取消"), "缺少可见的取消按钮")
	await _click(cancel.get_global_transform_with_canvas() * (cancel.size * 0.5))
	_expect(false, 3, "点击取消不应提交本批写入")
	_page_count(2)
	await _key(KEY_F3)
	_expect(false, 0, "取消后快读")
	_check(story._line.get("id") == "beacon_0", "取消后未能读回首句快存")
	_page_count(1)


func _page_history() -> void:
	var story = _player.story
	var point := _tally_center()
	for count in [2, 3]:
		await _click(point)
		story.tick(0.75)
		_expect(false, (count - 1) * 3, "本句连续计数")
		_page_count(count)
	await _key(KEY_F2)
	await _key(KEY_SPACE)
	_page_count(1)
	story.command("back")
	await _settle()
	_check(story._line.id == "beacon_0" and story._variables.dialogs == 1, "回退时重复触发显示事件")
	_page_count(1)
	await _key(KEY_F3)
	_expect(false, 6, "恢复页面变量和同名作品参数")
	_page_count(3)
	await _capture("restored")
	var corrupted: Array = story._history.duplicate(true)
	corrupted.back().pageValues.counter = "错误类型"
	_check(not story._snapshots.restore(story, corrupted, true).is_empty(), "读取了类型不符的页面变量")
	_page_count(3)


func _restart() -> void:
	var story = _player.story
	await _click(_tally_center())
	_expect(true, 6, "重启前")
	story.command("restart")
	_expect(false, 1, "重启回到标题")
	story.tick(1.0)
	await _capture("restart")
	_expect(false, 1, "重启后推进")
	_check(story._state.page_values.get("counter") == 50, "重启后沿用了对白的同名变量")
	var menu = _player.stage._game_menu
	_check(not paused and menu.reading_menu() == "title" and menu._title.available_button("start") != null, "重启后标题不可操作")
	await _key(KEY_J)
	await _click(_button_center(_player.stage._confirmation._page, "confirmYes"))
	_expect(true, 1, "嵌套函数保留整批写入")
	story.tick(0.75)
	_expect(false, 40, "一次推进跨过嵌套函数中的两次等待")


func _choose_route(answer: String) -> void:
	await _click(_title_center("route_entry"))
	var prompt = _player.stage._confirmation
	_check(prompt.visible and prompt.message == "按当前回执选择航线吗？", "选择航线没有先询问")
	if not _failed:
		await _click(_button_center(prompt._page, answer))


func _departure_roundtrip() -> void:
	var story = _player.story
	var stage = _player.stage
	_check(story._waiting == "gamePage" and story._state.page_id == "departure_notice", "仅指定入口的按钮遗漏开场页")
	if _failed:
		return
	await _click(_button_center(stage._game_page, "blueprint"))
	_check(story._line.get("id") == "beacon_0" and story._pages.frames.size() == 1, "开场页调用日志时没有保留返回位置")
	if _failed:
		return
	var frame: Dictionary = story._pages.frames[0]
	_check(frame.has("newGame") and story._book.title.newGames[frame.newGame].entryId == "island_passage",
		"开场页返回位置没有保留原按钮所选的剧情入口")
	if _failed:
		return
	var corrupted: Array = story._history.duplicate(true)
	corrupted.back().pageStack[0].newGame = 0
	_check(not story._snapshots.restore(story, corrupted, true).is_empty(), "错误地把开场页恢复到了已替换作品流程的初始化按钮")
	await _key(KEY_F2)
	await _key(KEY_SPACE)
	_check(story._line.get("id") == "beacon_1", "开场页日志未进入下一句")
	await _key(KEY_F3)
	_check(story._line.get("id") == "beacon_0" and story._pages.frames.size() == 1, "未恢复开场页日志快存")
	await _key(KEY_SPACE)
	await _key(KEY_SPACE)
	_check(story._waiting == "gamePage" and story._node_id == "island_passage" and story._state.page_id == "departure_notice"
		and story._variables.default_runs == 1, "读档后从日志返回开场页时丢失目标或重复初始化")
	if not _failed:
		await _click(_button_center(stage._game_page, "return"))


func _button_new_games() -> void:
	var story = _player.story
	var stage = _player.stage
	var menu = stage._game_menu
	story.command("start:99999")
	story.command("start:0")
	_check(menu.reading_menu() == "title" and story._variables.counter == 40 and story._variables.custom_runs == 0,
		"越界或来自结束页的开局命令清空了标题进度")
	await _choose_route("confirmNo")
	_check(menu.reading_menu() == "title" and story._variables.counter == 40 and story._variables.default_runs == 0,
		"取消询问仍然重置或启动了作品")
	if _failed:
		return
	await _click(_title_center("island_entry"))
	var values: Dictionary = story._variables
	_check(values.started_with == 40 and values.custom_runs == 1 and values.default_runs == 0,
		"未带入本局计数，或指定初始化与默认流程重复执行")
	_check(values.seed_value == 0 and not values.hard_mode and values.nickname == "", "指定初始化丢失零、假或空文字")
	story.tick(0.25)
	_check(story._cover_wait and story._line.is_empty() and not stage.dialogue_visible() and stage._transition.is_visible_in_tree()
		and story._flow._cover.get("color") == "#125567" and story._flow._frame.has("startupPage")
		and is_equal_approx(stage._transition._opacity, 0.5), "过色前半段没有保留标题画面，或提前进入剧情")
	if _failed:
		return
	await _capture("new-game-fade")
	story.tick(0.5)
	_check(not story._cover_wait and story._line.get("id") == "island_line" and stage.dialogue_visible()
		and is_equal_approx(stage._transition._opacity, 0.5), "过色后半段没有显示按钮指定的独立章节")
	story.tick(0.25)
	_check(not stage._transition.visible and story._state.page_id == "ui:say", "离岛转场未按时结束")
	if _failed:
		return
	await _capture("new-game-island")
	await _key(KEY_SPACE)
	_check(menu.reading_menu() == "ending" and story._variables.visits == 11, "离岛结束后没有进入作品结束页")
	await _click(_title_center("again"))
	values = story._variables
	_check(story._line.get("id") == "beacon_0" and values.started_with == 0 and values.custom_runs == 2 and values.default_runs == 0,
		"结束页顺序操作未走指定小章节、默认重置或错误清除了本机记录")
	_check(values.seed_value == 42 and values.hard_mode and values.nickname == "主线", "重开没有使用蓝图的默认实参")
	if _failed:
		return
	await _key(KEY_F3)
	_check(story._line.get("id") == "beacon_0" and story._variables.counter == 6 and story._variables.custom_runs == 2,
		"新游戏删除了已有快存，或读档覆盖了本机初始化次数")
	story.command("restart")
	await _settle()
	await _choose_route("confirmYes")
	await _departure_roundtrip()
	if _failed:
		return
	story.tick(0.25)
	_check(story._line.get("id") == "island_line" and story._variables.default_runs == 1 and story._variables.custom_runs == 2,
		"仅指定入口或转场时未保留默认初始化，或误走另一分支")
	_check(stage._transition.is_visible_in_tree() and stage._transition._dissolve and is_equal_approx(stage._transition._opacity, 0.5)
		and story._flow._frame.has("startupPage") and stage.dialogue_visible(), "按钮叠化未替换作品末尾过渡或缺少开场页源画面")
	if _failed:
		return
	await _capture("new-game-dissolve")
	story.tick(0.25)
	_check(not stage._transition.visible and story._book.startup.beforeNewGame.back().transition.color == "#342145",
		"叠化结束后仍在过渡，或覆盖了整个作品的默认过渡")
	story.command("restart")
	await _settle()
	await _receipt(menu._title, "receipt_main", "dialogResult:confirm")
	story.tick(0.25)
	await _choose_route("confirmYes")
	story.tick(0.25)
	_check(story._startup.active() and story._in_graph and story._variables.counter == 1 and story._line.is_empty(),
		"指定初始化等待结束前已进入剧情，或在重置后才读取标题条件")
	story.command("advance")
	_check(story._startup.active() and story._line.is_empty(), "确认后可跳过不可跳过的初始化")
	story.tick(0.25)
	_check(story._line.get("id") == "beacon_0" and story._variables.counter == 2 and story._variables.default_runs == 0
		and not stage._transition.visible and _starts == 1, "等待分支未单独完成或意外执行了默认启动、默认转场")


func _unexpected_failure(message: String) -> void:
	_check(false, message)


func _failed_new_game() -> void:
	var story = _player.story
	story.command("restart")
	await _settle()
	var failures: Array[String] = []
	var capture := func(message: String): failures.append(message)
	story.failed.disconnect(_unexpected_failure)
	story.failed.disconnect(_player._error)
	story.failed.connect(capture)
	await _click(_title_center("broken_entry"))
	story.tick(1.0)
	story.failed.disconnect(capture)
	story.failed.connect(_player._error)
	story.failed.connect(_unexpected_failure)
	_check(failures.size() == 1 and failures[0].contains("除数") and story._broken and story._line.is_empty()
		and not _player.stage._transition.visible and story._variables.default_runs == 0, "指定初始化失败仍然转场、进入剧情或回退到默认流程：" + str(failures))


func _run() -> void:
	var args := OS.get_cmdline_user_args()
	if args.size() != 1 or DisplayServer.get_name() == "headless":
		_check(false, "按钮等待验收需要真实 Godot 窗口和唯一的剧情文件参数")
		return
	_folder = args[0].replace("\\", "/").get_base_dir()
	_player = PlayerScene.instantiate()
	_player.story.failed.connect(_unexpected_failure)
	root.add_child(_player)
	_player.set_process(false)
	_player.stage.command.connect(func(action: String):
		if action == "start":
			_starts += 1)
	await _settle()
	_check(root.visible, "游戏窗口不可见")
	if not _failed:
		await _click_outputs()
	if not _failed:
		await _interrupted()
	if not _failed:
		await _depart()
	if not _failed:
		await _tally()
	if not _failed:
		await _page_history()
	if not _failed:
		await _restart()
	if not _failed:
		await _button_new_games()
	if not _failed:
		await _failed_new_game()
	if not _failed:
		print("VNS_UI_WAITS_ACCEPTED")
		_player.stage.command.emit("stop")
