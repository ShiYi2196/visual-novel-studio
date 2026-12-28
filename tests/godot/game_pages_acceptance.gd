extends SceneTree

const PlayerScene = preload("res://main.tscn")
const StagePage = preload("res://stage_page.gd")

var _player: Node
var _folder := ""
var _plan: Dictionary
var _failed := false
var _step := "启动"
var _pointer := Vector2.ZERO


func _initialize() -> void:
	_run.call_deferred()


func _check(valid: bool, message: String) -> void:
	if valid or _failed:
		return
	_failed = true
	push_error("游戏页面验收失败（%s）%s" % [_step, message])
	quit(1)


func _settle() -> void:
	await process_frame
	await process_frame
	await RenderingServer.frame_post_draw


func _capture(state: String) -> void:
	if _failed:
		return
	var file := _folder.path_join("game-pages-" + state + ".png")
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
	await _click(page._inputs[_plan.buttons[action]].button, action)


func _labels(page: StagePage) -> Array[String]:
	var texts: Array[String] = []
	for label: Label in page.find_children("*", "Label", true, false):
		if not label.is_visible_in_tree() or label.text.is_empty():
			continue
		var area := label.get_global_transform_with_canvas() * Rect2(Vector2.ZERO, label.size)
		_check(area.has_area() and root.get_visible_rect().encloses(area) and label.get_line_count() <= label.get_visible_line_count(),
			"文字超出窗口或被裁切「%s」%s" % [label.text, area])
		texts.append(label.text)
	return texts


func _variables(committed: Dictionary = {}) -> void:
	var expected: Dictionary = _plan.initial.duplicate()
	for output: String in committed:
		expected[_plan.bindings[output]] = committed[output]
	var actual: Dictionary = _player.story._variables
	_check(actual == expected, "作品参数应为 %s，实际 %s" % [expected, actual])


func _line(port: String, committed: Dictionary = {}) -> void:
	if _failed:
		return
	var story = _player.story
	var stage = _player.stage
	var node_id: String = _plan.firstId if port == "before" else "page_" + port
	var line_id := "before_page" if port == "before" else "after_" + port
	_check(story._waiting == "line" and story._node_id == node_id and story._line.get("id") == line_id,
		"应停在 %s，实际 %s / %s / %s" % [line_id, story._waiting, story._node_id, story._line.get("id")])
	var body: RichTextLabel = stage._dialogue._body
	_check(stage.page_visible("line") and body.is_visible_in_tree() and stage.text_complete() and body.get_parsed_text() == _plan.lines[port],
		"应显示对白「%s」，实际「%s」" % [_plan.lines[port], body.get_parsed_text()])
	_check(not paused and not stage.ui_waiting() and not stage._confirmation.visible and stage._game_page == null,
		"回到对白时仍有页面或等待拦截输入")
	_check(story._state.page_outputs.is_empty(), "回到对白后仍留有页面临时输出")
	_variables(committed)


func _page(outputs: Dictionary, asking := false) -> void:
	if _failed:
		return
	var stage = _player.stage
	var story = _player.story
	var page: StagePage = stage._game_page
	if page == null or not page.is_visible_in_tree():
		_check(false, "游戏页面不可见，当前等待 %s" % story._waiting)
		return
	_check(story._waiting == "gamePage" and story._node_id == _plan.callId and not story._line.has("id"),
		"未停在玩法节点，当前 %s / %s" % [story._waiting, story._node_id])
	_check(page._local.get("pageId") == _plan.pageId and page._local.get("inputs") == _plan.inputs, "页面身份或调用输入错误")
	_check(not stage.dialogue_visible() and not stage.ui_waiting() and stage.page_visible("gamePage") == (not asking),
		"游戏页面与对白、等待层的可见状态错误")
	_check(stage._confirmation.is_visible_in_tree() == asking and paused == asking, "确认弹窗或剧情暂停状态错误")
	_check(story._state.page_outputs == outputs, "暂存输出应为 %s，实际 %s" % [outputs, story._state.page_outputs])
	_variables()
	var texts := _labels(page)
	_check(texts.has(_plan.title), "缺少页面标题「%s」，实际 %s" % [_plan.title, texts])
	if _plan.kind == "scene":
		_check(texts.has("完成互动") and texts.has("取消互动") and texts.has("观察窗外"), "调查操作文字不全 %s" % [texts])
	else:
		_check(texts.has("关闭"), "校验页缺少关闭按钮文字")
	for action: String in _plan.buttons:
		var button: Button = page._inputs.get(_plan.buttons[action], {}).get("button")
		_check(button != null and button.is_visible_in_tree() and button.disabled == asking, "页面按钮不可见或状态错误 " + action)


func _selection(point: String) -> Dictionary:
	return {"clue": _plan.points[point].result, "point_id": point}


func _scene(point := "", asking := false) -> void:
	if _failed:
		return
	_page(_plan.defaults if point.is_empty() else _selection(point), asking)
	if _failed:
		return
	var page: StagePage = _player.stage._game_page
	var expected: String = "" if point.is_empty() else _plan.points[point].content
	var detail: Label
	var background: Panel
	for item: Dictionary in page._items:
		if item.layer.id == _plan.detailId:
			detail = item.get("label")
		if item.layer.id == _plan.backgroundImageId:
			background = item.get("face")
	_check(detail != null and detail.is_visible_in_tree() and detail.text == expected, "调查详情应显示「%s」" % expected)
	var surface: StyleBoxTexture
	if background != null:
		surface = background.get_theme_stylebox("panel") as StyleBoxTexture
	_check(surface != null and background.is_visible_in_tree() and surface.texture != null and surface.texture.get_size() == Vector2(1280, 720),
		"信号室底图没有显示原始纹理")


func _ask() -> void:
	await _press("key")
	_scene("logbook", true)
	if _failed:
		return
	var dialog = _player.stage._confirmation
	var texts := _labels(dialog._page)
	_check(texts.has(_plan.points.key.content) and texts.has("确定") and texts.has("取消"), "铜钥匙确认弹窗内容错误 %s" % [texts])


func _answer(accept: bool) -> void:
	if _failed:
		return
	var dialog = _player.stage._confirmation
	var action: String = dialog._definition.acceptButtonAction if accept else dialog._definition.cancelButtonAction
	var caption := "确定" if accept else "取消"
	var button: Button = dialog._page.available_button(action)
	if button != null:
		var center := button.get_global_transform_with_canvas() * (button.size * 0.5)
		for label: Label in dialog._page.find_children("*", "Label", true, false):
			var area := label.get_global_transform_with_canvas() * Rect2(Vector2.ZERO, label.size)
			if label.is_visible_in_tree() and label.text == caption and area.has_point(center):
				await _click(button, "弹窗" + caption)
				return
	_check(false, "弹窗动作与可见按钮文字不对应「%s」" % caption)


func _investigate() -> void:
	_scene()
	_check(not _player.stage._notice.label.is_visible_in_tree() and _player.stage._reading.canSave, "游戏页出现多余的提示或无法存档")
	_capture("scene")
	await _key(KEY_SPACE)
	_scene()
	await _press("logbook")
	_scene("logbook")
	_capture("logbook")
	await _key(KEY_F4)
	_check(_player.story._browsing and _player.stage._game_menu.reading_menu() == "slots", "从剧情直接调用的游戏页无法打开存读档")
	_check(not _player.stage.page_visible("gamePage") and _player.stage._game_page._paused, "存读档时仍可点击底层页面")
	_capture("slots")
	await _key(KEY_ESCAPE)
	_scene("logbook")
	await _key(KEY_F2)
	_check(_player.story.save_error.is_empty() and _player.stage._notice.label.text.contains("已快存"),
		"游戏页面快存失败 " + _player.story.save_error)
	_scene("logbook")
	await _press("window")
	_scene("window")
	_capture("window")
	await _press("cancel")
	_line("cancel")
	_capture("cancel")


func _restore_and_complete() -> void:
	await _key(KEY_F3)
	_scene("logbook")
	_capture("loaded")
	await _press("complete")
	_line("success", _selection("logbook"))
	_capture("completed")
	await _key(KEY_BACKSPACE)
	_scene("logbook")
	_capture("back")


func _confirm_and_cancel() -> void:
	await _ask()
	_capture("confirm")
	await _answer(false)
	_scene("logbook")
	_capture("refused")
	await _ask()
	await _key(KEY_ESCAPE)
	_scene("logbook")
	await _ask()
	await _key(KEY_F5)
	_line("before")
	_check(_player.story._ui_task == null and not _player.stage._confirmation.visible, "重开后残留了旧页面的确认任务")
	await _key(KEY_F3)
	_scene("logbook")
	await _ask()
	await _answer(true)
	_line("success", _selection("key"))
	_capture("accepted")
	await _key(KEY_F3)
	_scene("logbook")
	await _key(KEY_ESCAPE)
	_line("cancel")
	_capture("escape")


func _run() -> void:
	var args := OS.get_cmdline_user_args()
	if args.size() != 1 or DisplayServer.get_name() == "headless":
		_check(false, "需要真实 Godot 窗口和唯一的剧情文件参数")
		return
	_folder = args[0].replace("\\", "/").get_base_dir()
	var plan: Variant = JSON.parse_string(FileAccess.get_file_as_string(_folder.path_join("game-pages.json")))
	if not plan is Dictionary or plan.get("kind") not in ["scene", "failure"]:
		_check(false, "游戏页面验收索引无效")
		return
	_plan = plan
	_player = PlayerScene.instantiate()
	_player.story.failed.connect(func(message: String): _check(false, message))
	root.add_child(_player)
	await _settle()
	_check(root.visible, "游戏窗口不可见")
	_line("before")
	if _plan.kind == "scene":
		_capture("before")
	await _key(KEY_ENTER)
	if _plan.kind == "scene":
		await _investigate()
		if not _failed:
			await _restore_and_complete()
		if not _failed:
			await _confirm_and_cancel()
	else:
		_page({"attempt": "尚未校验", "reviewed": false})
		_capture("code")
		await _press("close")
		_line("failure", {"attempt": "雾港七号"})
		_capture("failure")
	if not _failed:
		print("VNS_GAME_PAGES_ACCEPTED " + _plan.kind)
		_player.stage.command.emit("stop")
