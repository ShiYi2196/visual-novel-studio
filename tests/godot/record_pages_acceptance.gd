extends SceneTree

const PlayerScene = preload("res://main.tscn")

var _player: Node
var _folder: String
var _failed := false


func _initialize() -> void:
	_run.call_deferred()


func _check(valid: bool, message: String) -> bool:
	if not valid and not _failed:
		_failed = true
		push_error(message)
		quit(1)
	return valid


func _settle() -> void:
	await process_frame
	await process_frame
	await RenderingServer.frame_post_draw


func _capture(label: String) -> void:
	var image := root.get_texture().get_image()
	_check(image.save_png(_folder.path_join("record-pages-" + label + ".png")) == OK, "截图失败")


func _key(code: Key, shift := false) -> void:
	for down: bool in [true, false]:
		var event := InputEventKey.new()
		event.keycode = code
		event.shift_pressed = shift
		event.pressed = down
		root.push_input(event, true)
	await _settle()


func _move_pointer(height: float) -> void:
	var frame: Control = _player.stage._frame
	var motion := InputEventMouseMotion.new()
	motion.position = frame.get_global_transform_with_canvas() * Vector2(frame.size.x / 2, height)
	motion.global_position = motion.position
	root.push_input(motion, true)
	await _settle()


func _check_game_frame() -> void:
	var stage = _player.stage
	stage.finish_text()
	await _settle()
	var frame := root.get_texture().get_image().get_data()
	_capture("default")
	await _move_pointer(2.0)
	await create_timer(0.32).timeout
	await _move_pointer(40.0)
	_check(root.get_texture().get_image().get_data() == frame, "顶边停留时作品上方出现了额外控件")
	await _key(KEY_F6)
	_check(stage._paused and root.get_texture().get_image().get_data() == frame, "暂停时画面出现了调试控件或提示")
	_capture("paused")
	await _key(KEY_F6)
	_check(not stage._paused and root.get_texture().get_image().get_data() == frame, "继续后作品画面发生了变化")
	await _key(KEY_F8, true)
	_check(not stage._clean and root.get_texture().get_image().get_data() == frame, "旧快捷键 Shift+F8 改变了作品画面")


func _click(button: Button) -> void:
	if not _check(button != null and button.is_visible_in_tree() and not button.disabled, "目标按钮不可用"):
		return
	var point := button.get_global_transform_with_canvas() * (button.size * 0.5)
	var motion := InputEventMouseMotion.new()
	motion.position = point
	motion.global_position = point
	root.push_input(motion, true)
	for down: bool in [true, false]:
		var event := InputEventMouseButton.new()
		event.position = point
		event.global_position = point
		event.button_index = MOUSE_BUTTON_LEFT
		event.pressed = down
		root.push_input(event, true)
	await _settle()


func _slots() -> void:
	var menu = _player.stage._game_menu
	await _check_game_frame()
	await _key(KEY_F4)
	_check(_player.stage._reading.menu == "slots", "没有向编辑器同步存档菜单")
	if not _check(menu.slot_mode == "save" and menu._record_page != null, "正文没有打开自定义保存页"):
		return
	_check(menu._record_page._rows.size() == 1 and menu._record_page._count == 4, "保存模板分页配置丢失")
	await _key(KEY_PAGEDOWN)
	_check(menu.slot_page == 1 and menu._record_entries.front().slot == 2, "第二页槽位编号错误")
	await _key(KEY_PAGEDOWN)
	_check(menu.slot_page == 2 and menu._record_entries.front().slot == 3, "第三页槽位编号错误")
	await _click(menu._record_page._rows[0].button)
	if not _check(not menu.browsing(), "保存没有回到正文"):
		return
	_check(_player.stage._reading.canSave and not _player.stage._reading.has("menu"), "保存后未恢复阅读状态")
	await _key(KEY_SPACE)
	_check(_player.story._line.id == "log_1", "没有进入第二句")
	await _key(KEY_F8)
	await _key(KEY_F4)
	await _click(menu._record_page._next)
	await _click(menu._record_page._next)
	var thumbnail: Texture2D = menu._record_page._rows[0].thumbnail
	if not _check(thumbnail != null, "存档截图缺失"):
		return
	var preview := thumbnail.get_image()
	var dialogue_visible := false
	for row in range(0, preview.get_height(), 3):
		for column in range(0, preview.get_width(), 3):
			if preview.get_pixel(column, row).v > 0.05:
				if not _check(row > preview.get_height() * 0.6, "存档缩略图包含临时提示或存档菜单"):
					return
				dialogue_visible = true
	_check(dialogue_visible, "存档缩略图未保留作品对白")
	await _capture("save")
	await _click(menu._record_page._rows[0].button)
	_check(menu._slot_confirm.visible and menu._record_page._next.disabled, "覆盖确认没有锁定翻页")
	await _capture("overwrite")
	await _key(KEY_ESCAPE)
	_check(not menu._slot_confirm.visible and menu.slot_page == 2, "取消覆盖应停在原页")
	for button: Button in menu._record_buttons:
		if button.get_meta("action") == "recordMode:load":
			await _click(button)
			break
	_check(menu.slot_mode == "load" and menu._record_page._rows.size() == 2 and menu._record_page._rows[0].button.disabled, "读取模板或空存档状态错误")
	_check(menu._record_page._count == 2, "读取页未补足全部可保存槽位")
	await _key(KEY_PAGEDOWN)
	_check(menu._record_entries.front().slot == 3 and menu._record_page._rows[0].thumbnail != null, "跨页存档编号或截图不一致")
	await _capture("load")
	await _click(menu._record_page._rows[0].button)
	_check(menu._slot_confirm.visible, "正文读取缺少确认")
	await _click(menu._slot_confirm)
	_check(not menu.browsing() and _player.story._line.id == "log_0", "读取未还原第一句")
	_check(_player.stage._reading.clean and not _player.stage._notice.visible, "存档截图不应退出纯净模式")
	await _key(KEY_F8)
	_check(not _player.stage._reading.clean and _player.stage._notice.visible, "F8 未退出纯净模式")


func _history() -> void:
	for index in 14:
		if _player.story._line.id == "log_7":
			break
		await _key(KEY_SPACE)
	await _key(KEY_L)
	var history = _player.stage._history_view
	var page = history.record_page
	if not _check(history.visible and page != null and page._rows.size() == 8, "回顾记录不完整"):
		return
	_check(page._rows[5].size.y > page._rows[0].size.y and page.scroll.scroll_vertical > 0, "回顾没有随长文字增高或滚动至最新")
	_check(page._rows.back()._local.row.historyDialogue == "远处的灯塔亮了。", "回顾的末条内容错误")
	await _capture("history")
	await _key(KEY_ESCAPE)
	_check(not history.visible and _player.story._line.id == "log_7", "关闭回顾更改了当前位置")


func _gallery() -> void:
	var menu = _player.stage._game_menu
	await _click(menu._title.available_button("flowchart"))
	await _click(_player.stage._confirmation._page.available_button("dialogResult:one"))
	_check(menu.reading_menu() == "flowchart", "第一个结果没有打开剧情流程图")
	await _capture("map")
	await _key(KEY_ESCAPE)
	await _click(menu._title.available_button("flowchart"))
	await _capture("views")
	await _click(_player.stage._confirmation._page.available_button("dialogResult:two"))
	var gallery = menu._gallery
	if not _check(gallery != null and gallery.record_page != null, "收藏没有采用自定义重复行"):
		return
	var rows = gallery.record_page._rows
	_check(rows[0].thumbnail != null and rows[1].thumbnail == null and rows[1].button.disabled, "收藏解锁状态或缩略图错误")
	await _capture("gallery")
	await _click(rows[0].button)
	_check(gallery._selected == 0 and gallery._variant == 0, "未打开收藏详情")
	await _key(KEY_RIGHT)
	_check(gallery._variant == 1 and gallery.detail_image.texture != null, "未切换到第二张图")
	await _capture("variant")
	await _key(KEY_ESCAPE)
	await _key(KEY_PAGEDOWN)
	_check(gallery.page_index == 1 and gallery.record_page._rows.size() == 1, "收藏末页条目错误")
	await _key(KEY_ESCAPE)
	_check(menu.reading_menu() == "title", "收藏没有返回标题")


func _run() -> void:
	_folder = OS.get_cmdline_user_args()[0].replace("\\", "/").get_base_dir()
	_player = PlayerScene.instantiate()
	root.add_child(_player)
	await _settle()
	var menu = _player.stage._game_menu
	await _click(menu._title.available_button("start"))
	var opening := root.get_texture().get_image()
	if not _check(not opening.is_empty() and _player.story._line.id == "log_0", "没有进入无背景的首句"):
		return
	_check(opening.save_png(_folder.path_join("record-pages-opening.png")) == OK, "首句截图失败")
	for row in range(roundi(opening.get_height() * 0.2), roundi(opening.get_height() * 0.6), 16):
		for column in range(0, opening.get_width(), 16):
			if not _check(opening.get_pixel(column, row) == Color.BLACK, "无背景时舞台应为纯黑"):
				return
	await _slots()
	if not _failed:
		await _history()
	if not _failed:
		_player.story.restart()
		await _settle()
		await _gallery()
	if not _failed:
		await _click(menu._title.available_button("load"))
		_check(menu.slot_mode == "load" and menu._record_page._rows.size() == 2, "标题读取没有加载独立模板")
		await _key(KEY_PAGEDOWN)
		await _click(menu._record_page._rows[0].button)
		_check(not menu.browsing() and _player.story._line.id == "log_0", "标题读取没有恢复正文")
	if not _failed:
		print("VNS_RECORD_PAGES_ACCEPTED 自定义存读档、回顾和收藏真实窗口通过")
		quit()
