extends SceneTree

const PlayerScene = preload("res://main.tscn")
const StagePage = preload("res://stage_page.gd")
const READ_LABELS := ["读取航线一", "读取航线二", "取消读取"]
const START_LABELS := ["开始游戏", "暂不开始", "取消启程"]

var _player: Node
var _folder := ""
var _failed := false
var _first_read_rect := Rect2()
var _closed_start_rect := Rect2()
var _open_start_rect := Rect2()
var _system_actions: Array[String] = []
var _review_images := {}


func _initialize() -> void:
	_run.call_deferred()


func _fail(message: String) -> void:
	if _failed:
		return
	_failed = true
	push_error(message)
	quit(1)


func _check(valid: bool, message: String) -> void:
	if not valid and not _failed:
		_fail(message)


func _settle() -> void:
	await process_frame
	await process_frame
	await RenderingServer.frame_post_draw


func _capture(name: String) -> void:
	var file := "dialog-branches-" + name + ".png"
	var image := root.get_texture().get_image()
	_check(not image.is_empty() and image.save_png(_folder.path_join(file)) == OK, "截图保存失败 " + file)


func _rect(control: Control) -> Rect2:
	return control.get_global_transform_with_canvas() * Rect2(Vector2.ZERO, control.size)


func _visible_texts(parent: Node) -> Array[String]:
	var texts: Array[String] = []
	for label: Label in parent.find_children("*", "Label", true, false):
		if label.is_visible_in_tree() and not label.text.is_empty():
			texts.append(label.text)
	return texts


func _key(code: Key) -> void:
	for down: bool in [true, false]:
		var event := InputEventKey.new()
		event.keycode = code
		event.pressed = down
		root.push_input(event, true)
	await _settle()


func _mouse(point: Vector2) -> void:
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
		event.factor = 1.0
		root.push_input(event, true)
	await _settle()


func _click_action(page: StagePage, action: String) -> void:
	var button := page.available_button(action)
	if button == null or not button.is_visible_in_tree() or button.disabled:
		_fail("自定义页面缺少可点击的按钮 " + action)
		return
	await _mouse(_rect(button).get_center())


func _values() -> Dictionary:
	return _player.story._variables


func _assert_values(visits: int, route_open: bool, result: String, condition: String, launch: String) -> void:
	var values := _values()
	_check(values.get("field_visits") == visits, "航标记录变量错误：" + str(values))
	_check(values.get("route_open") == route_open, "航道状态变量错误：" + str(values))
	_check(values.get("branch_result") == result, "弹窗结果没有写入作品变量：" + str(values))
	_check(values.get("condition_result") == condition, "条件结果没有进入对应同步蓝图：" + str(values))
	_check(values.get("launch_result") == launch, "启程分支变量错误：" + str(values))


func _title() -> StagePage:
	var menu = _player.stage._game_menu
	if _player.story._waiting != "title" or menu.reading_menu() != "title" or _player.stage._confirmation.visible:
		_fail("应停留在可操作的标题页")
		return null
	var page: StagePage = menu._title
	if page == null or page.available_button("load") == null or page.available_button("start") == null:
		_fail("标题页没有可操作的读取和开始按钮")
		return null
	return page


func _open_title_button(action: String) -> void:
	var page := _title()
	if page == null:
		return
	await _click_action(page, action)
	_check(_player.stage._confirmation.is_visible_in_tree(), "标题按钮没有打开数据弹窗 " + action)
	_check(_player.story._waiting == "title", "打开标题弹窗时剧情等待状态改变")


func _assert_dialog(start: bool, visits: int, route_open: bool) -> Rect2:
	var confirmation = _player.stage._confirmation
	var page: StagePage = confirmation._page
	if not confirmation.is_visible_in_tree() or page == null or page._local.get("pageId") != confirmation._definition.get("pageId"):
		_fail("数据弹窗实例或本页输入快照缺失")
		return Rect2()
	var inputs: Dictionary = page._local.get("inputs", {})
	var prompt := "当前记录 %d · %s" % [visits, "尚未读取" if visits == 2 else "航线一" if visits == 4 else "航线二"]
	var snapshot := visits + 10
	_check(inputs.get("prompt") == prompt, "弹窗提示没有读取当前作品变量：" + str(inputs))
	_check(inputs.get("snapshot_count") == snapshot, "动态数值输入错误：" + str(inputs))
	_check(inputs.get("route_open") == route_open, "动态条件输入错误：" + str(inputs))
	_check(inputs.get("placement") is Dictionary, "弹窗布局输入没有通过本次页面调用")
	if _failed:
		return Rect2()
	var labels := _visible_texts(confirmation)
	_check(labels.has(prompt), "弹窗实际文字没有随变量更新：" + str(labels))
	var snapshot_visible := false
	for text in labels:
		if text.begins_with("页面快照 ") and text.contains(str(snapshot)):
			snapshot_visible = true
	_check(snapshot_visible, "弹窗中的数值快照没有显示 %d：%s" % [snapshot, str(labels)])
	var expected_labels := START_LABELS if start else READ_LABELS
	for label in expected_labels:
		_check(labels.has(label), "弹窗结果按钮文字缺失：" + label)
	var actions := ["dialogResult:one", "dialogResult:two", "dialogResult:cancel"]
	for action in actions:
		if page.available_button(action) == null:
			_fail("数据弹窗缺少结果按钮 " + action)
			return Rect2()
	var result_rect := _rect(page.available_button("dialogResult:one"))
	return result_rect


func _check_review(prompt: String) -> void:
	var confirmation = _player.stage._confirmation
	if not confirmation.is_visible_in_tree() or confirmation._page == null:
		_fail("没有等待第二次确认")
		return
	_check(confirmation.message == prompt and _visible_texts(confirmation).has(prompt), "复核提示错误：" + str(confirmation.message))
	_check(root.gui_get_focus_owner() == confirmation._page.available_button("confirmNo"), "新确认框的默认焦点应为取消")
	_check(_player.story._waiting == "title" and _player.story._open_panel == "confirmation", "询问时底层标题应暂停")


func _check_route_image(expected: String) -> void:
	if _failed:
		return
	var page: StagePage = _player.stage._confirmation._page
	_check(page._local.inputs.get("cover") == expected, "航线复核没有收到本次选择的图片")
	for item: Dictionary in page._items:
		if not item.layer.get("bindings", {}).has("image"):
			continue
		var face: Panel = item.face
		var surface := face.get_theme_stylebox("panel")
		if not face.is_visible_in_tree() or not surface is StyleBoxTexture or surface.texture == null:
			_fail("航线复核没有显示图片")
			return
		_check(item.bound.get("image") == expected and surface.texture == page._assets.image(expected), "航线图沿用了其他分支的图片")
		var area := Rect2i(_rect(face).grow(-3))
		var frame := root.get_texture().get_image()
		if area.size.x < 100 or area.size.y < 60 or not Rect2i(Vector2i.ZERO, frame.get_size()).encloses(area):
			_fail("航线图没有完整显示在窗口内")
			return
		var pixels := frame.get_region(area).get_data()
		for route: String in _review_images:
			_check((_review_images[route] == pixels) == (route == expected), "取消或重选后航线图片与实际选择不符")
		_review_images[expected] = pixels
		return
	_fail("航线复核页缺少图片控件")


func _answer_and_check_load(action: String, visits: int, route_open: bool, result: String, condition: String, launch: String) -> void:
	var page: StagePage = _player.stage._confirmation._page
	var previous := _values().duplicate(true)
	var loads := _system_actions.count("slots")
	var quantity := 1 if action == "dialogResult:one" else 2
	await _click_action(page, action)
	_check_review("已选航线 %d，共 %d 条记录。打开读档列表吗？" % [quantity, visits])
	_check_route_image("one" if quantity == 1 else "two")
	_check(_system_actions.count("slots") == loads and _values().chosen_quantity == previous.chosen_quantity, "复核前提前执行了公共后续")
	if _failed:
		return
	await _capture("review-" + str(quantity))
	_player.set_process(false)
	await _click_action(_player.stage._confirmation._page, "confirmYes")
	_check(_player.stage.ui_waiting() and not _player.stage._confirmation.visible, "确认后没有进入蓝图等待")
	_player.story.tick(0.25)
	_check(_system_actions.count("slots") == loads and _values().chosen_quantity == previous.chosen_quantity, "等待期间提前写入或打开了存档列表")
	_player.story.tick(0.25)
	_player.set_process(true)
	await _settle()
	_check(_system_actions.count("slots") == loads + 1, "确认后读档列表必须只打开一次")
	_assert_values(visits, route_open, result, condition, launch)
	if _failed:
		return
	var menu = _player.stage._game_menu
	_check(not _player.stage._confirmation.visible and menu.reading_menu() == "slots" and menu._slots != null,
		"读取结果没有继续执行标题读取系统操作")
	if _failed:
		return
	await _capture("load-menu-" + str(quantity))
	await _key(KEY_ESCAPE)
	_title()


func _read_cancel() -> void:
	await _open_title_button("load")
	if _failed:
		return
	_first_read_rect = _assert_dialog(false, 2, false)
	await _capture("read-initial")
	if _failed:
		return
	var before := _values().duplicate(true)
	var page: StagePage = _player.stage._confirmation._page
	await _click_action(page, "dialogResult:cancel")
	_check(not _player.stage._confirmation.visible and _title() != null, "读取取消后没有停留在标题")
	_check(_values() == before, "取消读取写入了故事变量：" + str(_values()))
	await _capture("read-cancel")


func _read_two_and_start_closed() -> void:
	await _open_title_button("load")
	if _failed:
		return
	var read_rect := _assert_dialog(false, 2, false)
	_check(read_rect.position.distance_to(_first_read_rect.position) < 1.0 and read_rect.size.distance_to(_first_read_rect.size) < 1.0,
		"变量未改变前重复打开读取弹窗时布局不一致")
	await _capture("read-two")
	await _answer_and_check_load("dialogResult:two", 9, false, "航线二", "关闭条件", "尚未选择")
	_check(_values().get("chosen_quantity") == 2, "等待后未读取第二条航线的弹窗结果")
	if _failed:
		return
	await _open_title_button("start")
	if _failed:
		return
	_closed_start_rect = _assert_dialog(true, 9, false)
	await _capture("start-route-closed")
	if _failed:
		return
	var cancel_before := _values().duplicate(true)
	await _key(KEY_ESCAPE)
	_check(not _player.stage._confirmation.visible and _title() != null, "Esc 没有取消启程确认并留在标题")
	_check(_values() == cancel_before, "Esc 取消启程写入了故事变量")
	await _capture("start-escape-cancel")
	if _failed:
		return
	await _open_title_button("start")
	if _failed:
		return
	var repeated_rect := _assert_dialog(true, 9, false)
	_check(repeated_rect.position.distance_to(_closed_start_rect.position) < 1.0
		and repeated_rect.size.distance_to(_closed_start_rect.size) < 1.0, "Esc 取消后重开弹窗的布局或本页数据不一致")
	var before := _values().duplicate(true)
	await _click_action(_player.stage._confirmation._page, "dialogResult:one")
	_assert_values(9, false, "航线二", "关闭条件", "航道关闭，留在标题")
	_check(not _player.stage._confirmation.visible and _title() != null, "条件为假时的一号结果没有进入同步复核分支")
	_check(_values().get("launch_result") != before.get("launch_result"), "条件为假时没有执行复核蓝图")
	await _capture("start-closed-branch")


func _read_one_and_start_open() -> void:
	await _open_title_button("load")
	if _failed:
		return
	var loads := _system_actions.count("slots")
	await _click_action(_player.stage._confirmation._page, "dialogResult:two")
	_check_review("已选航线 2，共 9 条记录。打开读档列表吗？")
	_check_route_image("two")
	if _failed:
		return
	var before_cancel := _values().duplicate(true)
	await _key(KEY_ESCAPE)
	_check(_title() != null and _values() == before_cancel and _system_actions.count("slots") == loads, "Esc 取消复核后仍然读档或修改参数")
	await _open_title_button("load")
	if _failed:
		return
	var read_rect := _assert_dialog(false, 9, false)
	_check(read_rect.position.distance_to(_first_read_rect.position) < 1.0 and read_rect.size.distance_to(_first_read_rect.size) < 1.0,
		"同条件读取页面布局意外变化")
	await _capture("read-one")
	await _answer_and_check_load("dialogResult:one", 4, true, "航线一", "开放条件", "尚未选择")
	_check(_values().get("chosen_quantity") == 1, "等待后未读取第一条航线的弹窗结果")
	if _failed:
		return
	await _open_title_button("start")
	if _failed:
		return
	_open_start_rect = _assert_dialog(true, 4, true)
	_check(_open_start_rect.position.distance_to(_closed_start_rect.position) > 2.0
		or _open_start_rect.size.distance_to(_closed_start_rect.size) > 2.0, "条件变化没有改变实际弹窗布局")
	await _capture("start-route-open")
	if _failed:
		return
	var before := _values().duplicate(true)
	await _click_action(_player.stage._confirmation._page, "dialogResult:two")
	_assert_values(4, true, "航线一", "开放条件", "选择暂不启程")
	_check(not _player.stage._confirmation.visible and _title() != null, "二号启程结果没有执行复核蓝图并留在标题")
	_check(_values().get("field_visits") == before.get("field_visits"), "启程复核分支意外覆盖读取变量")
	await _capture("start-two-branch")


func _start_with_keyboard_and_rollback() -> void:
	await _open_title_button("start")
	if _failed:
		return
	await _click_action(_player.stage._confirmation._page, "dialogResult:one")
	_check_review("即将从航线一启程。确认开始游戏吗？")
	if _failed:
		return
	await _click_action(_player.stage._confirmation._page, "confirmNo")
	_check(_title() != null and _system_actions.count("start") == 0, "取消条件分支中的确认后误启动了游戏")
	await _open_title_button("start")
	if _failed:
		return
	var start_rect := _assert_dialog(true, 4, true)
	_check(start_rect.position.distance_to(_open_start_rect.position) < 1.0
		and start_rect.size.distance_to(_open_start_rect.size) < 1.0, "变量未改变时重复打开启程确认的布局不一致")
	await _capture("start-enter")
	var page: StagePage = _player.stage._confirmation._page
	var accept := page.available_button("dialogResult:one")
	var cancel := page.available_button("dialogResult:cancel")
	_check(accept != null and cancel != null, "键盘确认所需按钮缺失")
	if _failed:
		return
	_check(root.gui_get_focus_owner() == cancel, "弹窗打开后焦点没有落在取消按钮")
	await _key(KEY_RIGHT)
	_check(root.gui_get_focus_owner() == accept, "方向键没有将焦点移到开始按钮")
	await _key(KEY_ENTER)
	_check_review("即将从航线一启程。确认开始游戏吗？")
	if _failed:
		return
	await _capture("review-start")
	await _key(KEY_RIGHT)
	await _key(KEY_ENTER)
	_check(_system_actions.count("start") == 1, "确认启程只应启动一次游戏")
	_check(not _player.stage._confirmation.visible and _player.story._waiting == "line"
		and _player.story._line.get("id") == "dialog_branch_1", "Enter 没有经过一号结果、真条件分支并开始剧情")
	_check(_player.stage._game_menu.reading_menu().is_empty(), "开始游戏后标题菜单仍可见")
	await _capture("started")
	if _failed:
		return
	await _key(KEY_SPACE)
	_check(_player.story._line.get("id") == "dialog_branch_2", "键盘推进没有进入第二句")
	await _key(KEY_BACKSPACE)
	_check(_player.story._line.get("id") == "dialog_branch_1", "Backspace 没有回退到上一句")
	var body: RichTextLabel = _player.stage._dialogue._body
	await _mouse(body.get_global_rect().get_center())
	_check(_player.story._line.get("id") == "dialog_branch_2", "鼠标点击对白没有推进到第二句")
	var dialogue_page: StagePage = _player.stage._dialogue._page
	await _click_action(dialogue_page, "rollback")
	_check(_player.story._line.get("id") == "dialog_branch_1", "鼠标回退按钮没有返回上一句")
	_check(body.get_parsed_text() == "第一句：新的航程开始。", "回退后对白文字没有还原")
	await _capture("rollback-mouse")


func _run() -> void:
	var args := OS.get_cmdline_user_args()
	if args.size() != 1 or DisplayServer.get_name() == "headless":
		_fail("本次验收需要真实 Godot 窗口和唯一的剧情文件参数")
		return
	_folder = args[0].replace("\\", "/").get_base_dir()
	_player = PlayerScene.instantiate()
	root.add_child(_player)
	await _settle()
	_player.stage._game_menu.requested.connect(func(action: String): _system_actions.append(action))
	await _capture("title")
	_title()
	if not _failed:
		_assert_values(2, false, "尚未读取", "尚未分流", "尚未选择")
	if not _failed:
		await _read_cancel()
	if not _failed:
		await _read_two_and_start_closed()
	if not _failed:
		await _read_one_and_start_open()
	if not _failed:
		await _start_with_keyboard_and_rollback()
	if _failed:
		return
	print("VNS_DIALOG_BRANCHES_ACCEPTED")
	_player.stage.command.emit("stop")
