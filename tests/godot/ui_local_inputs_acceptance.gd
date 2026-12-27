extends SceneTree

const PlayerScene = preload("res://main.tscn")
const StagePage = preload("res://stage_page.gd")
const LOAD_PANEL := Rect2(704, 90, 512, 360)
const START_PANEL := Rect2(64, 288, 640, 288)
const LIST := Rect2(256, 180, 768, 360)
const SAME_ROUTE := "循着灯火前进"
const LONG_ROUTE := "绕过海图上标出的暗礁，沿着防波堤向北航行，等到远处的两座灯塔同时亮起，再顺着潮水驶进水手们昨夜提到的那条狭窄水道，寻找失踪的引航船。"
const LAST_ROUTES := ["抛锚等潮", "进入浅湾", "检查浮标", SAME_ROUTE]

var _player: Node
var _folder: String
var _canvas: Transform2D
var _position: Dictionary = {}
var _failed := false


func _initialize() -> void:
	_run.call_deferred()


func _fail(message: String) -> void:
	if _failed:
		return
	_failed = true
	push_error(message)
	quit(1)


func _settle() -> void:
	await process_frame
	await process_frame
	await RenderingServer.frame_post_draw


func _capture(name: String) -> void:
	var file := "ui-local-inputs-" + name + ".png"
	var image := root.get_texture().get_image()
	if image.is_empty() or image.save_png(_folder.path_join(file)) != OK:
		_fail("截图保存失败 " + file)


func _rect(control: Control) -> Rect2:
	return control.get_global_transform_with_canvas() * Rect2(Vector2.ZERO, control.size)


func _labels(parent: Node, area: Rect2) -> Array[Label]:
	var labels: Array[Label] = []
	for label: Label in parent.find_children("*", "Label", true, false):
		if label.is_visible_in_tree() and not label.text.is_empty() and area.grow(1).encloses(_rect(label)):
			labels.append(label)
	labels.sort_custom(func(first: Label, second: Label): return _rect(first).position.y < _rect(second).position.y)
	return labels


func _texts(labels: Array[Label]) -> Array:
	return labels.map(func(label: Label): return label.text)


func _key(code: Key) -> void:
	for down: bool in [true, false]:
		var event := InputEventKey.new()
		event.keycode = code
		event.pressed = down
		root.push_input(event, true)
	await _settle()


func _mouse(point: Vector2, button: MouseButton = MOUSE_BUTTON_LEFT) -> void:
	var motion := InputEventMouseMotion.new()
	motion.position = point
	motion.global_position = point
	root.push_input(motion, true)
	for down: bool in [true, false]:
		var event := InputEventMouseButton.new()
		event.position = point
		event.global_position = point
		event.button_index = button
		event.pressed = down
		event.factor = 1.0
		root.push_input(event, true)
	await _settle()


func _click_action(page: StagePage, action: String, point: Vector2) -> void:
	var target := page.available_button(action)
	if target == null or not _rect(target).has_point(point):
		_fail("自定义页面在 %s 缺少可点击的 %s 按钮" % [point, action])
		return
	var actions: Array[String] = []
	page.requested.connect(func(value: String): actions.append(value))
	await _mouse(point)
	if actions != [action]:
		_fail("点击 %s 应由自定义页面触发一次 %s，实际 %s" % [point, action, actions])


func _title() -> bool:
	var menu = _player.stage._game_menu
	if _player.story._waiting != "title" or menu.reading_menu() != "title" or _player.stage._confirmation.visible:
		_fail("应停留在可操作的标题页")
		return false
	var page: StagePage = menu._title
	if page == null or page.available_button("load") == null or page.available_button("start") == null:
		_fail("标题缺少可用的读取和开始按钮")
		return false
	return true


func _answer_rect(panel: Rect2, action: String) -> Rect2:
	var offset := Vector2(0.125 if action == "confirmYes" else 0.5625, 0.625)
	return _canvas * Rect2(panel.position + panel.size * offset, panel.size * Vector2(0.3125, 0.25))


func _dialog(panel: Rect2, message: String, summary: String, guided: bool) -> void:
	var dialog = _player.stage._confirmation
	if not dialog.is_visible_in_tree() or dialog._definition.get("pageId") != "harbor_confirm" or _player.story._waiting != "title":
		_fail("标题按钮没有等待自定义航程确认页 " + message)
		return
	var page: StagePage = dialog._page
	var labels := _labels(dialog, _canvas * Rect2(0, 0, 1280, 720))
	var texts := _texts(labels)
	var expected_texts := [message, summary, "确认", "取消"]
	if guided:
		expected_texts.append("领航员已就位")
	texts.sort()
	expected_texts.sort()
	if texts != expected_texts:
		_fail("弹窗文字或领航提示显隐有误，应显示 %s，实际 %s" % [expected_texts, texts])
		return
	for label in labels:
		if not (_canvas * panel).grow(1).encloses(_rect(label)) or label.get_line_count() > label.get_visible_line_count():
			_fail("弹窗文字未完整显示在本次窗口中 " + label.text)
			return
	for action: String in ["confirmYes", "confirmNo"]:
		var button := page.available_button(action)
		var expected := _answer_rect(panel, action)
		if button == null or _rect(button).position.distance_to(expected.position) > 2 or _rect(button).size.distance_to(expected.size) > 2:
			_fail("%s 位置或大小有误，应为 %s，实际 %s" % [action, expected, _rect(button) if button != null else "不可用"])
			return


func _confirmations() -> void:
	var title: StagePage = _player.stage._game_menu._title
	var actions: Array[String] = []
	title.requested.connect(func(action: String): actions.append(action))
	var dialog = _player.stage._confirmation
	await _mouse(_canvas * Vector2(416, 405))
	_capture("load")
	_dialog(LOAD_PANEL, "读取上次的航海记录？", "北港 · 记录 3 · 领航 是", true)
	if _failed:
		return
	await _click_action(dialog._page, "confirmNo", _answer_rect(LOAD_PANEL, "confirmNo").get_center())
	if _failed or not _title():
		return
	if not actions.is_empty():
		_fail("取消后标题仍执行了操作 " + str(actions))
		return
	await _mouse(_canvas * Vector2(864, 405))
	_capture("start")
	_dialog(START_PANEL, "现在出航？", "南港 · 记录 0 · 领航 否", false)
	if _failed:
		return
	await _mouse(_answer_rect(LOAD_PANEL, "confirmYes").get_center())
	_dialog(START_PANEL, "现在出航？", "南港 · 记录 0 · 领航 否", false)
	if _failed:
		return
	if not actions.is_empty():
		_fail("点击上次的确认位置提前触发了标题操作 " + str(actions))
		return
	await _click_action(dialog._page, "confirmYes", _answer_rect(START_PANEL, "confirmYes").get_center())
	if actions != ["start"]:
		_fail("确认后应只执行一次开始航程，实际 " + str(actions))


func _choices() -> StagePage:
	var menu = _player.stage._menu
	var data: Dictionary = menu._choice_data
	if _player.story._waiting != "choice" or _player.stage._confirmation.visible or not menu.is_visible_in_tree():
		_fail("未进入剧情的首个选择")
		return null
	var repeat_data: Variant = data.get("list", {}).get("repeat")
	if not repeat_data is Dictionary or repeat_data.is_empty() or not menu._choice is StagePage:
		_fail("选项没有使用自定义重复列表")
		return null
	var page: StagePage = menu._choice
	if not _texts(_labels(page, _canvas * Rect2(0, 0, 1280, 180))).has("选择航线"):
		_fail("缺少自定义列表标题")
		return null
	return page


func _choose(label: Label, route: String, text: String) -> void:
	var owner := label.get_parent()
	while owner != null and not owner is StagePage:
		owner = owner.get_parent()
	if owner == null:
		_fail("选项文字缺少所属的自定义页面 " + label.text)
		return
	await _click_action(owner as StagePage, "choiceRow", _rect(label).get_center())
	_capture(route)
	var body: RichTextLabel = _player.stage._dialogue._body
	if _position.get("nodeId") != "route_" + route or _position.get("lineId") != "arrival_" + route:
		_fail("同名选项应进入 %s，实际位置 %s" % [route, _position])
	elif not body.is_visible_in_tree() or not _player.stage.text_complete() or body.get_parsed_text() != text:
		_fail("所选航线应显示「%s」，实际「%s」" % [text, body.get_parsed_text()])


func _routes() -> void:
	_capture("choices")
	var page := _choices()
	if page == null:
		return
	var area := _canvas * LIST
	var top := _labels(page, area)
	if _texts(top).slice(0, 3) != [SAME_ROUTE, LONG_ROUTE, "驶向海岛"]:
		_fail("首屏航线文字或顺序错误 " + str(_texts(top)))
		return
	if top[1].get_line_count() < 2 or top[1].get_line_count() > top[1].get_visible_line_count():
		_fail("长选项未完整换行显示")
		return
	var wrapped := _rect(top[1])
	if wrapped.size.y <= _rect(top[0]).size.y or wrapped.end.y > _rect(top[2]).position.y:
		_fail("长选项未增高或与下一行重叠，文字区域 %s" % wrapped)
		return
	var first := _rect(top[0]).get_center()
	var menu = _player.stage._menu
	await _key(KEY_F6)
	await _key(KEY_1)
	if not menu._paused or not menu._options[0].disabled or _player.story._waiting != "choice":
		_fail("暂停时仍可执行选项")
		return
	await _key(KEY_F6)
	if menu._paused or menu._options[0].disabled:
		_fail("继续后选项未恢复")
		return
	for index in menu._options.size():
		await _key(KEY_DOWN)
		if root.gui_get_focus_owner() != menu._options[index] or not area.grow(1).encloses(_rect(menu._options[index])):
			_fail("方向键没有将第 %d 个选项移入可见区域" % (index + 1))
			return
	for index in menu._options.size() - 1:
		await _key(KEY_UP)
	if root.gui_get_focus_owner() != menu._options[0] or menu._options[0].accessibility_name != SAME_ROUTE:
		_fail("键盘未能回到首行或按钮名称没有跟随选项文字")
		return
	await _mouse(Vector2(area.position.x + 8, first.y))
	if _player.story._waiting != "choice":
		_fail("点击行按钮左侧留白触发了选择")
		return
	await _choose(top[0], "east", "船靠上了东码头。")
	if _failed:
		return
	await _mouse(_rect(_player.stage._dialogue._body).get_center())
	page = _choices()
	if page == null:
		return
	if _texts(_labels(page, area)).slice(0, 2) != [SAME_ROUTE, LONG_ROUTE]:
		_fail("重新选择航线时列表未从首项开始")
		return
	var bottom: Array[Label] = []
	for step in 16:
		await _mouse(area.get_center(), MOUSE_BUTTON_WHEEL_DOWN)
		bottom = _labels(page, area)
		if _texts(bottom).slice(-4) == LAST_ROUTES:
			break
	_capture("scroll")
	if _texts(bottom).slice(-4) != LAST_ROUTES:
		_fail("滚动后未显示末尾四条航线 " + str(_texts(bottom)))
		return
	await _choose(bottom[-1], "west", "船靠上了西码头。")


func _run() -> void:
	var args := OS.get_cmdline_user_args()
	if args.size() != 1 or DisplayServer.get_name() == "headless":
		_fail("本次验收需要真实 Godot 窗口和唯一的剧情文件参数")
		return
	_folder = args[0].replace("\\", "/").get_base_dir()
	_player = PlayerScene.instantiate()
	_player.story.changed.connect(func(info: Dictionary): _position = info)
	_player.story.failed.connect(_fail)
	_player._audio.failed.connect(_fail)
	root.add_child(_player)
	await _settle()
	_capture("title")
	if not _title():
		return
	_canvas = _player.stage._game_menu._title.get_global_transform_with_canvas()
	await _confirmations()
	if not _failed:
		await _routes()
	if not _failed:
		print("VNS_UI_LOCAL_INPUTS_ACCEPTED")
		_player.stage.command.emit("stop")
