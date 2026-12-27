extends SceneTree

const PlayerScene = preload("res://main.tscn")
const StagePage = preload("res://stage_page.gd")
const Snapshot = preload("res://story_snapshot.gd")

var _player: Node
var _folder := ""
var _plan: Dictionary
var _expected := {"shows": 0, "opened": 0, "returned": 0, "notes": 0, "receipts": 0, "reports": 0, "stamp": 0, "stored_stamp": 0, "stored_receipt": 0}
var _chimes := 0
var _failed := false
var _step := "启动"
var _pointer := Vector2.ZERO


func _initialize() -> void:
	_run.call_deferred()


func _check(valid: bool, message: String) -> void:
	if valid or _failed:
		return
	_failed = true
	push_error("游戏页调用剧情验收失败（%s）%s" % [_step, message])
	quit(1)


func _settle() -> void:
	await process_frame
	await process_frame
	await RenderingServer.frame_post_draw


func _capture(state: String) -> void:
	if _failed:
		return
	var file := _folder.path_join("page-story-" + state + ".png")
	var image := root.get_texture().get_image()
	_check(not image.is_empty() and image.save_png(file) == OK, "截图保存失败 " + file)


func _key(code: Key) -> void:
	if _failed:
		return
	_step = OS.get_keycode_string(code)
	for down: bool in [true, false]:
		var event := InputEventKey.new()
		event.keycode = code
		event.pressed = down
		root.push_input(event, true)
	await _settle()


func _click(button: Button, action: String) -> void:
	_step = action
	if button == null or not button.is_visible_in_tree() or button.disabled:
		_check(false, "缺少可用按钮")
		return
	var center := button.get_global_transform_with_canvas() * (button.size * 0.5)
	var motion := InputEventMouseMotion.new()
	motion.position = center
	motion.global_position = center
	motion.relative = center - _pointer
	_pointer = center
	root.push_input(motion, true)
	if root.gui_get_hovered_control() != button:
		_check(false, "按钮中心 %s 实际命中 %s" % [center, root.gui_get_hovered_control()])
		return
	for down: bool in [true, false]:
		var event := InputEventMouseButton.new()
		event.button_index = MOUSE_BUTTON_LEFT
		event.position = center
		event.global_position = center
		event.pressed = down
		event.button_mask = MOUSE_BUTTON_MASK_LEFT if down else 0
		root.push_input(event, true)
	await _settle()


func _press(action: String) -> void:
	if _failed:
		return
	var page: StagePage = _player.stage._game_page
	await _click(page._inputs.get(_plan.buttons[action], {}).get("button"), action)


func _visible_texts(container: Node) -> Array[String]:
	var texts: Array[String] = []
	for label: Label in container.find_children("*", "Label", true, false):
		if not label.is_visible_in_tree() or label.text.is_empty():
			continue
		var area := label.get_global_transform_with_canvas() * Rect2(Vector2.ZERO, label.size)
		_check(area.has_area() and root.get_visible_rect().encloses(area) and label.get_line_count() <= label.get_visible_line_count(),
			"文字超出窗口或被裁切「%s」%s" % [label.text, area])
		texts.append(label.text)
	return texts


func _variables() -> void:
	var actual: Dictionary = _player.story._variables
	_check(_chimes == _expected.opened, "拆信音效应只随点击执行一次，实际 %d 次" % _chimes)
	for key: String in _expected:
		_check(actual.get(key) == _expected[key], "作品参数 %s 应为 %s，实际 %s" % [key, _expected[key], actual.get(key)])


func _state(waiting: String, node_id: String) -> void:
	var story = _player.story
	var stage = _player.stage
	_check(story._waiting == waiting and story._node_id == node_id,
		"应停在 %s / %s，实际 %s / %s" % [waiting, node_id, story._waiting, story._node_id])
	_check(not paused and not stage.ui_waiting() and stage.page_visible(waiting), "当前页面不可交互 " + waiting)
	_variables()


func _page(bookmarks: int) -> void:
	if _failed:
		return
	_state("gamePage", _plan.callId)
	var page: StagePage = _player.stage._game_page
	if page == null or not page.is_visible_in_tree():
		_check(false, "收件箱未恢复")
		return
	_check(not _player.stage.dialogue_visible() and not _player.stage._menu.visible, "收件箱仍被对白或选项遮挡")
	var texts := _visible_texts(page)
	var status := "打开 1 次 · 书签 %d 枚" % bookmarks
	_check(texts.has(_plan.title) and texts.has(status), "收件箱应显示「%s」，实际 %s" % [status, texts])
	for action: String in _plan.buttons:
		var button: Button = page._inputs.get(_plan.buttons[action], {}).get("button")
		_check(button != null and button.is_visible_in_tree() and not button.disabled, "收件箱按钮不可用 " + action)


func _line(node_id: String, letter := false) -> void:
	if _failed:
		return
	_state("line", node_id)
	var dialogue = _player.stage._dialogue
	var body: RichTextLabel = dialogue._body
	_check(body.is_visible_in_tree() and _player.stage.text_complete() and body.get_parsed_text() == _plan.lines[node_id],
		"应显示「%s」，实际「%s」" % [_plan.lines[node_id], body.get_parsed_text()])
	var texts := _visible_texts(dialogue)
	var expected: String = _plan.markers.letter if letter else _plan.markers.ordinary
	var excluded: String = _plan.markers.ordinary if letter else _plan.markers.letter
	_check(texts.has(expected) and not texts.has(excluded), "对白页应显示「%s」，实际 %s" % [expected, texts])


func _choose(index: int, shot := "") -> void:
	if _failed:
		return
	_state("choice", "decision")
	var menu = _player.stage._menu
	if menu._options.size() != _plan.options.size():
		_check(false, "来信选项数量错误")
		return
	for position in _plan.options.size():
		var option: Button = menu._options[position]
		_check(option.is_visible_in_tree() and not option.disabled and option.text.ends_with(_plan.options[position]),
			"来信选项不可用或文字错误 " + option.text)
	if not shot.is_empty():
		_capture(shot)
	if not _failed:
		await _click(menu._options[index], _plan.options[index])


func _save() -> void:
	await _key(KEY_F2)
	_check(_player.story.save_error.is_empty() and _player.stage._toolbar._notice.text.contains("已快存"),
		"剧情中快存失败 " + _player.story.save_error)


func _invalid_resume(blueprint: bool) -> void:
	if _failed:
		return
	paused = true
	_check_rejected_snapshots(blueprint)
	paused = false


func _check_rejected_snapshots(blueprint: bool) -> void:
	var story = _player.story
	var stable := Snapshot.capture(story)
	_check(stable.get("pageStack", []).size() == 1, "存档缺少来源页")
	if _failed:
		return
	var variants := []
	var source: Dictionary = stable.pageStack[0]
	variants.append(source.merged({"node": "opening"}, true))
	variants.append(source.merged({"playback": -1}, true))
	variants.append(source.merged({"values": {"bookmarks": false}}, true))
	variants.append(source.merged({"origin": source.origin.merged({"button": _plan.buttons.close}, true)}, true))
	variants.append(source.merged({"stack": ["opening"]}, true))
	if blueprint:
		for change: Dictionary in [{"choices": [true]}, {"visits": 0}, {"locals": {"stranger": 1}}]:
			var event: Dictionary = source.event.duplicate(true)
			event.frame.merge(change, true)
			variants.append(source.merged({"event": event}, true))
	else:
		variants.append(source.merged({"origin": source.origin.merged({"step": "put_back"}, true)}, true))
		var receipt := {"receipt": 1.0}
		_check(source.origin.choices == [receipt, 11.0, 20.0], "来源页没有保留蓝图和写入当时的结果")
		for choices: Array in [[], [11, 20], [{}, 11, 20], [{"receipt": false}, 11, 20], [{"other": 1}, 11, 20],
				[receipt, 11], [receipt, "bad", 20], [receipt, 11, 20, 30]]:
			variants.append(source.merged({"origin": source.origin.merged({"choices": choices}, true)}, true))
	for invalid: Dictionary in variants:
		var point := stable.merged({"pageStack": [invalid]}, true)
		_check(Snapshot.decode(story._book, Snapshot.encode(point)).is_empty(), "坏档仍能还原调用位置")
		_check(not story._snapshots.restore(story, [point], true).is_empty(), "恢复了错误的页面调用")
		_check(Snapshot.capture(story) == stable, "坏档覆盖了当前进度")


func _read_letter() -> void:
	await _press("bookmark")
	_page(1)
	_capture("bookmarked")
	await _press("read")
	_expected.opened = 1
	_expected.stamp = 20
	var sounds: Array = _player.story._audio.snapshot().get("sound", [])
	_check(sounds.any(func(sound: Dictionary): return sound.assetId == "bell"), "音效没有进入播放通道")
	_line("letter", true)
	_capture("letter")
	await _key(KEY_SPACE)
	_line("postscript", true)
	_invalid_resume(false)
	await _save()
	await _key(KEY_SPACE)
	await _choose(0, "choice")
	_expected.notes = 1
	_expected.returned = 1
	_expected.stored_stamp = 11
	_expected.stored_receipt = 1
	_page(1)
	_capture("returned")
	await _press("bookmark")
	_page(2)


func _restore_letter() -> void:
	await _key(KEY_F3)
	_expected.notes = 0
	_expected.returned = 0
	_expected.stored_stamp = 0
	_expected.stored_receipt = 0
	_line("postscript", true)
	_capture("loaded")
	await _key(KEY_SPACE)
	await _choose(1)
	_expected.returned = 1
	_expected.stored_stamp = 11
	_expected.stored_receipt = 1
	_page(1)
	await _key(KEY_BACKSPACE)
	_expected.returned = 0
	_expected.stored_stamp = 0
	_expected.stored_receipt = 0
	await _choose(0, "rollback")
	_expected.notes = 1
	_expected.returned = 1
	_expected.stored_stamp = 11
	_expected.stored_receipt = 1
	_page(1)


func _review_report() -> void:
	await _press("review")
	_line("receipt", true)
	_capture("receipt")
	await _key(KEY_SPACE)
	_expected.receipts = 1
	_line("forecast")
	_capture("forecast")
	_invalid_resume(true)
	await _save()
	await _key(KEY_SPACE)
	_expected.reports = 1
	_page(1)
	_capture("reviewed")
	await _key(KEY_F3)
	_expected.reports = 0
	_line("forecast")
	await _key(KEY_SPACE)
	_expected.reports = 1
	_page(1)


func _leave() -> void:
	await _press("close")
	_line("closed")
	_capture("closed")
	await _key(KEY_BACKSPACE)
	_page(1)
	await _press("jump")
	_line("departure")
	_capture("departure")
	await _key(KEY_SPACE)
	_check(_player.story._waiting == "end" and _player.stage._menu.is_visible_in_tree(), "直接跳转后应进入剧情结束画面")
	_variables()


func _run() -> void:
	var args := OS.get_cmdline_user_args()
	if args.size() != 1 or DisplayServer.get_name() == "headless":
		_check(false, "需要真实 Godot 窗口和唯一的剧情文件参数")
		return
	_folder = args[0].replace("\\", "/").get_base_dir()
	var plan: Variant = JSON.parse_string(FileAccess.get_file_as_string(_folder.path_join("page-story.json")))
	if not plan is Dictionary or not plan.has_all(["callId", "buttons", "lines", "options", "markers", "title"]):
		_check(false, "游戏页调用剧情验收索引无效")
		return
	_plan = plan
	_player = PlayerScene.instantiate()
	_player.story.failed.connect(func(message: String): _check(false, message))
	root.add_child(_player)
	_player.stage.command.connect(func(action: String):
		if action == "sound:bell":
			_chimes += 1)
	await _settle()
	_check(root.visible, "游戏窗口不可见")
	_line("opening")
	_capture("opening")
	await _key(KEY_ENTER)
	_expected.shows = 1
	_page(0)
	if not _failed:
		await _read_letter()
	if not _failed:
		await _restore_letter()
	if not _failed:
		await _review_report()
	if not _failed:
		await _leave()
	if not _failed:
		print("VNS_PAGE_STORY_ACCEPTED")
		_player.stage.command.emit("stop")
