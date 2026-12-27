extends SceneTree

const PlayerScene = preload("res://main.tscn")

var _player: Node
var _last: Dictionary = {}
var _failed := false


func _initialize() -> void:
	_run.call_deferred()


func _check(ok: bool, message: String) -> void:
	if not ok:
		_failed = true
		push_error(message)


func _key(code: Key) -> void:
	for down in [true, false]:
		var event := InputEventKey.new()
		event.keycode = code
		event.pressed = down
		root.push_input(event, true)


func _mouse(point: Vector2, down: bool) -> void:
	var event := InputEventMouseButton.new()
	event.button_index = MOUSE_BUTTON_LEFT
	event.pressed = down
	event.position = point * root.get_visible_rect().size
	event.global_position = event.position
	root.push_input(event, true)


func _click(point: Vector2) -> void:
	_mouse(point, true)
	_mouse(point, false)


func _shot(name: String) -> void:
	await process_frame
	await RenderingServer.frame_post_draw
	var output := OS.get_cmdline_user_args()[0].replace("\\", "/").get_base_dir()
	var image := root.get_texture().get_image()
	_check(image.save_png(output.path_join(name + ".png")) == OK, "无法保存互动截图")


func _run() -> void:
	_player = PlayerScene.instantiate()
	_player.story.changed.connect(func(info: Dictionary): _last = info.duplicate(true))
	root.add_child(_player)
	var story = _player.story
	var stage = _player.stage
	await create_timer(0.6).timeout
	stage.finish_text()
	_key(KEY_SPACE)
	stage.finish_text()
	_key(KEY_A)
	_player._audio.stop("voice")
	story.tick(45.0)
	_check(story._cover_wait and not stage._interaction.visible, "上句自动推进后未等待互动前的过渡")
	_key(KEY_SPACE)
	_check(story._cover_wait, "按键穿过互动前的淡出")
	story.tick(0.19)
	_check(not stage._interaction.visible and story._remaining > 0.0 and stage._transition.visible, "跳过场景入口等待或提前结束淡入")
	story.tick(0.16)
	_check(story._waiting == "interaction" and stage._interaction.visible, "没有进入互动等待")
	_check(_last.nodeId == "inspect" and _last.variables.favor == 3 and not _last.has("lineId"), "互动定位或入口蓝图执行错误")
	_check(_last.get("hotspots", []) == [{"id": "alley", "status": "available"}, {"id": "talk", "status": "available"},
		{"id": "gone", "status": "character"}, {"id": "locked", "status": "condition"}], "门槛、角色或单句生命期计算错误")
	_check(story._interaction.remaining == 40.0 and story._reading.mode.is_empty(), "互动建立时扣时或阅读模式未停止")
	var serial: int = story._interaction.instance
	story.interact("gone", serial)
	story.interact("locked", serial)
	story.interact("timeout", serial)
	_click(Vector2(.85, .35))
	_key(KEY_A)
	_key(KEY_S)
	_check(story._waiting == "interaction" and story._reading.mode.is_empty(), "空白点击、不可用区域或自动播放越过互动")
	await create_timer(0.4).timeout
	_key(KEY_TAB)
	await _shot("interaction")
	_key(KEY_F6)
	var frozen: float = story._interaction.remaining
	_click(Vector2(.5, .5))
	_key(KEY_ESCAPE)
	story.tick(80.0)
	_check(paused and story._interaction.remaining == frozen and story._waiting == "interaction", "暂停未冻结操作和时间")
	_key(KEY_F6)
	story.tick(7.0)
	var saved: float = story._interaction.remaining
	_key(KEY_F2)
	_check(saved < 34.0 and not stage._toolbar._buttons.save.disabled, "互动未启用暂存或倒计时未更新")
	_click(Vector2(.38, .5))
	_check(story._cover_wait and not stage._interaction.visible, "重叠区域后放置的热点没有优先命中")
	story.tick(.23)
	_check(paused and story.trace.paused and _last.variables.favor == 3, "点击蓝图未在赋值前暂停")
	_key(KEY_F6)
	_check(not paused and _last.get("lineId") == "bank" and _last.variables.favor == 10, "点击蓝图或原后文的赋值未执行")
	story.debug({"action": "breakpoints", "breakpoints": []}, 1)
	_key(KEY_BACKSPACE)
	_check(_last.nodeId == "inspect" and story._interaction.remaining == 40.0 and _last.variables.favor == 3, "回退没有恢复进入互动时的时间和变量")
	_key(KEY_2)
	story.tick(.23)
	_check(_last.get("lineId") == "bank" and _last.variables.favor == 10, "数字键选择没有再次执行点击蓝图")
	_key(KEY_F3)
	_check(story._interaction.remaining == saved and story._interaction.instance != serial, "读取没有恢复暂存剩余时间或重建实例")
	story.interact("cancel", serial)
	_check(_last.nodeId == "inspect", "读取后使用了已过期的输入")
	await process_frame
	await process_frame
	story.tick(42.0)
	_check(story._cover_wait and not stage._interaction.visible, "超时出口没有等待过渡")
	story.tick(.23)
	_check(_last.get("lineId") == "late_line" and _last.variables.favor == 3, "超时错误执行了点击蓝图或未进入指定后文")
	_key(KEY_F3)
	_key(KEY_ESCAPE)
	_check(story._waiting == "choice" and _last.nodeId == "where" and not paused, "Esc 未通过互动的取消出口")
	_key(KEY_F3)
	_key(KEY_TAB)
	_key(KEY_ENTER)
	_check(_last.nodeId == "explore" and story._interaction.remaining == 0.0, "键盘没有进入不限时探索")
	root.size = Vector2i(896, 504)
	await create_timer(.25).timeout
	_check(stage._interaction._hint.get_theme_font_size("font_size") >= 14 and stage._interaction._prompt.get_theme_font_size("font_size") >= 19, "小窗口的提示文字过小")
	await _shot("interaction-hidden")
	serial = story._interaction.instance
	_mouse(Vector2(.5, .5), true)
	_key(KEY_F6)
	_key(KEY_F6)
	_mouse(Vector2(.5, .5), false)
	story.tick(1000.0)
	_check(story._interaction.instance == serial and _last.nodeId == "explore", "暂停前的按下残留，或不限时探索意外到期")
	_click(Vector2(.5, .5))
	_check(story._interaction.instance == serial + 1, "缩放窗口后隐藏热点命中错误或重复触发")
	story.interact("cancel", serial)
	_check(_last.nodeId == "explore", "同一节点重入接受了过期输入")
	_key(KEY_ESCAPE)
	_check(_last.nodeId == "empty" and story._interaction.available.is_empty(), "全部区域隐藏时没有停留在互动")
	await _shot("interaction-empty")
	var cancel: Vector2 = stage._interaction._cancel_area.get_center() / stage._interaction.size
	_click(cancel)
	_check(story._waiting == "end" and not stage._interaction.visible, "取消按钮无法结束无出口的互动")
	_key(KEY_BACKSPACE)
	_check(_last.nodeId == "empty" and stage._interaction.visible, "结尾不能回退到互动")
	_key(KEY_F5)
	_check(_last.get("lineId") == "rain" and not stage._interaction.visible, "重新运行后互动仍遮挡对白")
	_key(KEY_F3)
	_check(_last.nodeId == "inspect" and story._interaction.remaining == saved, "重启覆盖了互动暂存")
	if _failed:
		quit(1)
	else:
		print("VNS_INTERACTION_ACCEPTED")
		stage.command.emit("stop")
