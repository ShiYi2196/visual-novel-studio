extends SceneTree

const PlayerScene = preload("res://main.tscn")
const GamePage = preload("res://stage_game_page.gd")
const COLUMNS := {"原件": 0.2, "甲": 0.5, "乙": 0.8}

var _player: Node
var _folder := ""
var _cards: Dictionary
var _scores := {"原件": 0, "甲": 0, "乙": 0}
var _failed := false


func _initialize() -> void:
	_run.call_deferred()


func _fail(message: String) -> void:
	if not _failed:
		_failed = true
		push_error("界面预制体验收失败，" + message)
		quit(1)


func _settle() -> void:
	await process_frame
	await process_frame
	await RenderingServer.frame_post_draw


func _point(page: GamePage, title: String, row: float) -> Vector2:
	return page.get_global_transform_with_canvas() * (page.size * Vector2(COLUMNS[title], row))


func _text_at(page: GamePage, point: Vector2) -> String:
	for label: Label in page.find_children("*", "Label", true, false):
		if not label.is_visible_in_tree() or label.text.is_empty():
			continue
		var area := label.get_global_transform_with_canvas() * Rect2(Vector2.ZERO, label.size)
		if area.has_point(point) and root.get_visible_rect().encloses(area) and label.get_line_count() <= label.get_visible_line_count():
			return label.text
	return ""


func _check(step: String) -> void:
	var page: GamePage = _player.stage._game_page
	if page == null or not page.is_visible_in_tree() or page._paused or _player.story._waiting != "gamePage":
		_fail(step + "时计分页面未显示或无法交互")
		return
	for title: String in COLUMNS:
		var card: Dictionary = _cards[title]
		var actual: Variant = _player.story._variables.get(card.variableId)
		var caption := _text_at(page, _point(page, title, 0.46))
		var score := _text_at(page, _point(page, title, 0.58))
		if caption != title or actual != _scores[title] or score != "%d 分" % _scores[title]:
			_fail("%s后应为「%s」%d 分，实际显示「%s」「%s」，参数 %s = %s" % [step, title, _scores[title], caption, score, card.variableId, actual])
			return


func _click(title: String) -> void:
	var page: GamePage = _player.stage._game_page
	var point := _point(page, title, 0.46)
	var button: Button = page._inputs.get(_cards[title].buttonId, {}).get("button")
	var motion := InputEventMouseMotion.new()
	motion.position = point
	motion.global_position = point
	motion.relative = point - root.get_mouse_position()
	root.push_input(motion, true)
	if button == null or button.disabled or root.gui_get_hovered_control() != button:
		_fail("在 %s 未命中可点击的「%s」，实际命中 %s" % [point, title, root.gui_get_hovered_control()])
		return
	for down: bool in [true, false]:
		var event := InputEventMouseButton.new()
		event.position = point
		event.global_position = point
		event.button_index = MOUSE_BUTTON_LEFT
		event.button_mask = MOUSE_BUTTON_MASK_LEFT if down else 0
		event.pressed = down
		root.push_input(event, true)
	await _settle()
	_scores[title] += 1
	_check("点击" + title)


func _capture(name: String) -> void:
	if _failed:
		return
	var image := root.get_texture().get_image()
	var screen := DisplayServer.screen_get_usable_rect(root.current_screen)
	if not root.visible or root.mode == Window.MODE_MINIMIZED or not screen.intersects(Rect2i(root.position, root.size)):
		_fail("游戏窗口不可见 " + name)
		return
	if image == null or image.is_empty() or image.save_png(_folder.path_join(name)) != OK:
		_fail("无法保存游戏窗口截图 " + name)


func _run() -> void:
	var args := OS.get_cmdline_user_args()
	if args.size() != 1 or DisplayServer.get_name() == "headless":
		_fail("需要真实 Godot 窗口和隔离工程的剧情文件")
		return
	_folder = args[0].replace("\\", "/").get_base_dir()
	var scratch := _folder.get_base_dir()
	var profile := scratch.path_join("profile")
	var user_dir := ProjectSettings.globalize_path("user://").replace("\\", "/")
	if OS.get_environment("APPDATA").replace("\\", "/") != profile or not user_dir.begins_with(profile + "/"):
		_fail("用户目录没有隔离")
		return
	var cards: Variant = JSON.parse_string(FileAccess.get_file_as_string(scratch.path_join("ui-prefab.json")))
	if not cards is Dictionary or not cards.has_all(COLUMNS.keys()):
		_fail("计分卡索引无效")
		return
	_cards = cards
	_player = PlayerScene.instantiate()
	_player.story.failed.connect(_fail)
	root.add_child(_player)
	root.size = Vector2i(1280, 720)
	root.move_to_center()
	await _settle()
	_check("打开页面")
	_capture("ui-prefab-start.png")
	for title: String in ["甲", "甲", "乙", "乙", "甲"]:
		if _failed:
			return
		await _click(title)
	_capture("ui-prefab-clicked.png")
	if _failed:
		return
	await _click("原件")
	if not _failed:
		print("VNS_UI_PREFAB_ACCEPTED")
		_player.stage.command.emit("stop")
