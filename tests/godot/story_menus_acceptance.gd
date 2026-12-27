extends SceneTree

const PlayerScene = preload("res://main.tscn")

var _player: Node
var _menu: Control
var _folder: String


func _initialize() -> void:
	_run.call_deferred()


func _check(valid: bool, message: String) -> bool:
	if not valid:
		push_error(message)
		var image := root.get_texture().get_image()
		if image != null and not image.is_empty():
			image.save_png(_folder.path_join("story-menus-failure.png"))
		quit(1)
	return valid


func _capture(label: String) -> bool:
	var image := root.get_texture().get_image()
	var file := _folder.path_join("story-menus-" + label + ".png")
	return _check(root.visible and root.mode != Window.MODE_MINIMIZED and image != null and not image.is_empty()
		and image.save_png(file) == OK, "剧情菜单窗口不可见或截图失败 " + label)


func _settle() -> void:
	await process_frame
	await process_frame
	await RenderingServer.frame_post_draw


func _key(code: Key) -> void:
	for down: bool in [true, false]:
		var event := InputEventKey.new()
		event.keycode = code
		event.pressed = down
		root.push_input(event, true)
	await _settle()


func _click(control: Control, label: String, mouse_button := MOUSE_BUTTON_LEFT, locked := false) -> bool:
	if not _check(control != null and control.is_visible_in_tree() and control.get_rect().has_area(), label + "不可见"):
		return false
	if control is Button and not _check(control.disabled == locked, label + "的锁定状态错误"):
		return false
	var point := control.get_global_transform_with_canvas() * (control.size * 0.5)
	var motion := InputEventMouseMotion.new()
	motion.position = point
	motion.global_position = point
	root.push_input(motion, true)
	if not _check(root.get_visible_rect().has_point(point) and root.gui_get_hovered_control() == control, label + "中心未命中目标控件"):
		return false
	for down: bool in [true, false]:
		var event := InputEventMouseButton.new()
		event.button_index = mouse_button
		event.position = point
		event.global_position = point
		event.pressed = down
		if down:
			event.button_mask = MOUSE_BUTTON_MASK_RIGHT if mouse_button == MOUSE_BUTTON_RIGHT else MOUSE_BUTTON_MASK_LEFT
		root.push_input(event, true)
	await _settle()
	return true


func _button(identity: String, field := "action") -> Button:
	var page: Control = _menu if _menu.visible else _player.stage._dialogue._page
	if page != null:
		for button: Button in page.find_children("*", "Button", true, false):
			if button.is_visible_in_tree() and button.get_meta(field, "") == identity:
				return button
	return null


func _chapter_caption(identity: String, caption: String) -> bool:
	var button := _button(identity, "chapter_id")
	if not _check(button != null, "缺少章节按钮 " + identity):
		return false
	for label: Label in button.get_parent().find_children("*", "Label", true, false):
		if not label.is_visible_in_tree() or not label.text.contains(caption):
			continue
		var area := label.get_global_transform_with_canvas() * Rect2(Vector2.ZERO, label.size)
		if not _check(root.get_visible_rect().encloses(area) and label.get_theme_font_size("font_size") >= 14, "章节文字超出窗口或过小 " + caption):
			return false
		var image := root.get_texture().get_image()
		var pixels := Rect2i(area).intersection(Rect2i(Vector2i.ZERO, image.get_size()))
		var painted := 0
		for row in range(pixels.position.y, pixels.end.y, 2):
			for column in range(pixels.position.x, pixels.end.x, 2):
				if image.get_pixel(column, row).get_luminance() > 0.55:
					painted += 1
					if painted >= 20:
						return true
	return _check(false, "画面缺少章节文字 " + caption)


func _progress() -> Array:
	var story = _player.story
	return [story._waiting, story._node_id, story._line.get("id"), story._line_index, story._history,
		story._reading.progress(), story._state.visited_nodes].duplicate(true)


func _expect_menu(kind: String, before: Array = []) -> bool:
	var story = _player.story
	var browsing := kind != "title" and not kind.is_empty()
	var expected_panel := kind if browsing and kind != "slots" else ""
	if not _check(_menu.reading_menu() == kind and _menu.visible == (not kind.is_empty()) and _menu.browsing() == browsing
			and paused == browsing and story._browsing == browsing and not story._manual and not _player.stage._confirmation.visible
			and story._open_panel == expected_panel and (kind == "slots" or story._record_mode.is_empty())
			and (browsing or _menu._panel_parents.is_empty()),
			"应显示「%s」，实际菜单「%s」，暂停状态 %s" % [kind, _menu.reading_menu(), paused]):
		return false
	return _check(before.is_empty() or _progress() == before, "切换到「%s」时剧情位置、历史或阅读进度发生变化" % kind)


func _navigate(action: String, target: String) -> bool:
	var before := _progress()
	if not (await _click(_button(action), "菜单按钮 " + action)):
		return false
	if target == "slots":
		var can_save := _button("save:1") != null
		if not _check(_player.story._record_mode == action and can_save == (action == "save"), "存读档模式错误，应为 " + action):
			return false
	return _expect_menu(target, before)


func _line(node_id: String, index: int) -> bool:
	var story = _player.story
	var stage = _player.stage
	var expected: Dictionary = story._book.nodes[node_id].lines[index]
	var deadline := Time.get_ticks_msec() + 3500
	while Time.get_ticks_msec() < deadline:
		if story._line.get("id") == expected.id and stage.page_visible("line") and stage.text_complete():
			break
		await process_frame
	await _settle()
	var body: RichTextLabel = stage._dialogue._body
	return _expect_menu("") and _check(story._waiting == "line" and story._node_id == node_id and story._line_index == index
		and story._line.get("id") == expected.id and story._exit_elapsed < 0.0
		and stage.page_visible("line") and stage.text_complete() and body.is_visible_in_tree() and stage._dialogue._page != null
		and body.get_parsed_text().strip_edges() == expected.text, "应显示 %s，实际为 %s / %s" % [expected.id, story._node_id, story._line.get("id")])


func _title() -> bool:
	var story = _player.story
	return _expect_menu("title") and _check(story._waiting == "title" and story._history.is_empty()
		and _button("start") != null and _button("chapterSelect") != null, "标题未就绪或残留旧菜单状态")


func _from_title() -> bool:
	if not _title() or not (await _navigate("chapterSelect", "chapterSelect")):
		return false
	var before := _progress()
	if not _chapter_caption("harbor", "启航") or not _chapter_caption("island", "未解锁章节"):
		return false
	if not _capture("chapters-locked") or not (await _click(_button("island", "chapter_id"), "未解锁的第二章", MOUSE_BUTTON_LEFT, true)):
		return false
	_player.story._flow_replay("arrival", [])
	_player.story._flow_replay("departure", [])
	_player.story._flow_replay(_player.story._book.entryId, ["departure"])
	if not _expect_menu("chapterSelect", before):
		return false
	await _key(KEY_PAGEDOWN)
	if not _chapter_caption("empty", "未解锁章节") or not _capture("chapters-empty"):
		return false
	if not (await _click(_button("empty", "chapter_id"), "空章", MOUSE_BUTTON_LEFT, true)):
		return false
	await _key(KEY_PAGEUP)
	if not _chapter_caption("harbor", "启航") or not _expect_menu("chapterSelect", before):
		return false
	if not _expect_menu("chapterSelect", before) or not (await _navigate("return", "title")):
		return false
	if not _title() or not (await _navigate("chapterSelect", "chapterSelect")):
		return false
	if not (await _click(_button("harbor", "chapter_id"), "默认第一章")):
		return false
	return await _line("departure", 0)


func _ask(button: Button, caption: String, before: Array) -> bool:
	if not (await _click(button, caption)):
		return false
	var dialog = _player.stage._confirmation
	return _check(dialog.is_visible_in_tree() and dialog._page != null and dialog.message.contains(caption)
		and paused and _player.story._browsing and _progress() == before, "确认前已改变进度或缺少目标提示 " + caption)


func _answer(accept: bool) -> bool:
	var dialog = _player.stage._confirmation
	var action: String = dialog._definition.get("cancelButtonAction", "confirmNo")
	if accept:
		action = dialog._definition.get("acceptButtonAction", "confirmYes")
	if not (await _click(dialog._page.available_button(action), "确定" if accept else "取消")):
		return false
	return _check(not dialog.visible, "确认弹窗未关闭")


func _pause_navigation() -> bool:
	var before := _progress()
	await _key(KEY_ESCAPE)
	if not _expect_menu("pause", before) or not _capture("pause"):
		return false
	await _key(KEY_F6)
	if not _check(_player.story._manual and _menu.reading_menu() == "pause" and paused, "F6 应只改变调试暂停状态"):
		return false
	await _key(KEY_F6)
	if not _expect_menu("pause", before):
		return false
	await _key(KEY_ESCAPE)
	if not _expect_menu("", before) or not (await _line("departure", 0)):
		return false
	if not (await _click(_player.stage._dialogue._body, "对白右键", MOUSE_BUTTON_RIGHT)) or not _expect_menu("pause", before):
		return false
	if not (await _click(_button("return"), "暂停菜单右键", MOUSE_BUTTON_RIGHT)) or not _expect_menu("", before):
		return false
	if not (await _navigate("pause", "pause")):
		return false
	if not (await _navigate("save", "slots")) or not _capture("save") or not (await _navigate("slots", "pause")):
		return false
	if not (await _navigate("load", "slots")):
		return false
	await _key(KEY_ESCAPE)
	if not _expect_menu("pause", before) or not (await _navigate("preferences", "preferences")):
		return false
	if not _capture("preferences") or not (await _navigate("staff", "staff")):
		return false
	if not (await _navigate("return", "preferences")) or not (await _navigate("return", "pause")):
		return false
	if not (await _navigate("chapterSelect", "chapterSelect")) or not (await _navigate("return", "pause")):
		return false
	if not (await _ask(_button("mainMenu"), "标题", before)) or not _capture("title-confirm"):
		return false
	await _key(KEY_ESCAPE)
	if not _expect_menu("pause", before) or not (await _navigate("return", "")):
		return false
	return await _line("departure", 0)


func _save_and_load() -> bool:
	if not (await _navigate("pause", "pause")) or not (await _navigate("save", "slots")):
		return false
	if not (await _navigate("save:1", "pause")) or not _check(_player.story.save_error.is_empty(), "第一档保存失败"):
		return false
	if not (await _navigate("return", "")) or not (await _line("departure", 0)):
		return false
	await _key(KEY_SPACE)
	if not (await _line("departure", 1)) or not (await _navigate("pause", "pause")) or not (await _navigate("load", "slots")):
		return false
	var before := _progress()
	if not _capture("load") or not (await _click(_button("load:1"), "读取第一档")):
		return false
	if not _check(_menu._confirm == "load:1" and _menu._slot_confirm.visible and _progress() == before, "读取前缺少确认或提前恢复了剧情"):
		return false
	await _key(KEY_ESCAPE)
	if not _expect_menu("slots", before) or not _check(_menu._confirm.is_empty() and not _menu._slot_confirm.visible, "取消读档后仍在确认"):
		return false
	if not (await _click(_button("load:1"), "再次读取第一档")) or not (await _click(_button("confirm"), "确认读档")):
		return false
	return (await _line("departure", 0)) and _check(_player.story._history.size() == 1, "读档残留了第二句历史") and _capture("loaded")


func _chapter_jumps() -> bool:
	await _key(KEY_SPACE)
	if not (await _line("departure", 1)):
		return false
	await _key(KEY_SPACE)
	if not _check(_player.stage.page_visible("choice"), "到达选项前已跳过分支"):
		return false
	var choice := _progress()
	await _key(KEY_ESCAPE)
	if not _expect_menu("pause", choice) or not (await _navigate("return", "")):
		return false
	if not _check(_player.stage.page_visible("choice") and _progress() == choice, "恢复后选项或剧情位置丢失"):
		return false
	await _key(KEY_1)
	if not (await _line("arrival", 0)):
		return false
	await _key(KEY_SPACE)
	if not (await _line("arrival", 1)) or not (await _navigate("chapterSelect", "chapterSelect")):
		return false
	var before := _progress()
	var second := _button("island", "chapter_id")
	if not _check(second != null and not second.disabled, "抵达第二章后仍被锁定"):
		return false
	if not _chapter_caption("harbor", "启航 · 已读") or not _chapter_caption("island", "登岛 · 当前") or not _capture("chapters-unlocked"):
		return false
	if not (await _ask(_button("harbor", "chapter_id"), "启航", before)) or not _capture("chapter-confirm"):
		return false
	if not (await _answer(false)) or not _expect_menu("chapterSelect", before) or not (await _navigate("return", "")):
		return false
	if not (await _line("arrival", 1)) or not (await _navigate("pause", "pause")) or not (await _navigate("chapterSelect", "chapterSelect")):
		return false
	if not (await _ask(_button("harbor", "chapter_id"), "启航", before)) or not (await _answer(true)):
		return false
	if not (await _line("departure", 0)) or not (await _navigate("chapterSelect", "chapterSelect")):
		return false
	if not _chapter_caption("harbor", "启航 · 当前") or not _chapter_caption("island", "登岛 · 已读"):
		return false
	if not (await _ask(_button("island", "chapter_id"), "登岛", _progress())) or not (await _answer(true)):
		return false
	return (await _line("arrival", 0)) and _check(_player.story._history.size() == 1, "章节重开残留旧剧情历史") and _capture("jumped")


func _restart() -> bool:
	if not (await _navigate("pause", "pause")) or not (await _navigate("chapterSelect", "chapterSelect")):
		return false
	if not (await _ask(_button("harbor", "chapter_id"), "启航", _progress())):
		return false
	await _key(KEY_F5)
	if not _title() or not (await _click(_button("start"), "重开后的开始游戏")) or not (await _line("departure", 0)):
		return false
	if not (await _navigate("pause", "pause")) or not (await _ask(_button("mainMenu"), "标题", _progress())):
		return false
	return (await _answer(true)) and _title() and _capture("title")


func _run() -> void:
	_folder = OS.get_cmdline_user_args()[0].replace("\\", "/").get_base_dir()
	_player = PlayerScene.instantiate()
	root.add_child(_player)
	root.size = Vector2i(1280, 720)
	await _settle()
	_menu = _player.stage._game_menu
	if not (await _from_title()) or not (await _pause_navigation()):
		return
	if not (await _save_and_load()) or not (await _chapter_jumps()) or not (await _restart()):
		return
	print("VNS_STORY_MENUS_ACCEPTED")
	_player.stage.command.emit("stop")
