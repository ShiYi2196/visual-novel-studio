extends SceneTree

const WINDOW := Vector2i(1280, 720)
const PlayerScene = preload("res://main.tscn")
const DialoguePage = preload("stage_dialogue_page.gd")
const PORT_FLAG := Color("28cdf0")
const STARBOARD_FLAG := Color("f06437")

var _player: Node
var _directory := ""
var _position := {}
var _failed := false


func _initialize() -> void:
	_run.call_deferred()


func _fail(message: String) -> void:
	if not _failed:
		_failed = true
		push_error("阅读页媒体验收失败：%s，剧情位置：%s" % [message, _position])
		quit(1)


func _key(code: Key) -> void:
	for down: bool in [true, false]:
		var event := InputEventKey.new()
		event.keycode = code
		event.pressed = down
		root.push_input(event, true)


func _pixel(image: Image, column: int, expected: Color, shot: String) -> void:
	var actual := image.get_pixel(column, 270)
	if maxf(absf(actual.r - expected.r), maxf(absf(actual.g - expected.g), absf(actual.b - expected.b))) > 0.1:
		_fail("%s 在 (%d, 270) 应为 %s，实际 %s" % [shot, column, expected, actual])


func _frame(count: int, shot: String, location: String, video: Color, hidden := false) -> PackedByteArray:
	for tick in range(count):
		await process_frame
	await RenderingServer.frame_post_draw
	var screen := DisplayServer.screen_get_usable_rect(root.current_screen)
	if not root.visible or root.mode == Window.MODE_MINIMIZED or not screen.intersects(Rect2i(root.position, root.size)):
		_fail(shot + " 窗口不可见")
		return PackedByteArray()
	var image := root.get_texture().get_image()
	if image == null or image.get_size() != WINDOW or image.save_png(_directory.path_join("reading-" + shot + ".png")) != OK:
		_fail(shot + " 窗口截图失败")
		return PackedByteArray()
	var choice := location == "route"
	if _position.get("nodeId" if choice else "lineId") != location or _player.stage.page_visible("choice" if choice else "line") == hidden:
		_fail(shot + " 页面位置或可见性错误")
	for audio: AudioStreamPlayer in _player.find_children("*", "AudioStreamPlayer", true, false):
		if audio.playing:
			_fail(shot + " 界面视频播放了音轨")
	_pixel(image, 320, video if not choice and not hidden else Color.BLACK, shot)
	_pixel(image, 560, PORT_FLAG if not choice and not hidden else Color.BLACK, shot)
	_pixel(image, 720, STARBOARD_FLAG if choice else Color.BLACK, shot)
	_pixel(image, 960, video if choice else Color.BLACK, shot)
	return image.get_region(Rect2i(640 if choice else 480, 180, 160, 180)).get_data()


func _events(scope: String, controls: int, completed := 0, ended := 0) -> void:
	var values: Dictionary = _position.get("variables", {})
	var skin := "alternate" if scope == "say" else "default"
	if (values.get(scope + "_controls") != controls or values.get(scope + "_completed") != completed
			or values.get(scope + "_ended") != ended or values.get(scope + "_skin") != (skin if completed else "")
			or absf(float(values.get(scope + "_position", -1)) - (3.0 if ended else 0.0)) > 0.1):
		_fail("%s 的控制次数、完成事件或快照不符，预期控制 %d 次，骨骼完成 %d 次，视频结束 %d 次" % [scope, controls, completed, ended])


func _options(count: int) -> void:
	var page: DialoguePage = _player.stage._dialogue._page
	if page.available_button("blueprint") != null or page.available_button("history") == null:
		_fail("选项提示借用对话框时应隐藏对白蓝图按钮，保留通用回顾按钮")
	var captions: Array[String] = []
	for button: Button in _player.stage.find_children("*", "Button", true, false):
		if button.is_visible_in_tree() and button.text in ["回应信号", "驶离港口"]:
			captions.append(button.text)
	if captions != ["回应信号", "驶离港口"].slice(0, count):
		_fail("应显示 %d 个选项，实际 %s" % [count, captions])
	for body: RichTextLabel in _player.stage.find_children("*", "RichTextLabel", true, false):
		if body.is_visible_in_tree() and body.get_parsed_text().strip_edges() == "要回应右舷的信号吗？":
			return
	_fail("选项提示未在对白框显示")


func _click_control(center: Vector2) -> void:
	var motion := InputEventMouseMotion.new()
	motion.position = center
	motion.global_position = center
	root.push_input(motion, true)
	var target := root.gui_get_hovered_control() as Button
	if target == null or target.disabled:
		_fail("未命中播放控制按钮：%s" % center)
		return
	for down: bool in [true, false]:
		var event := InputEventMouseButton.new()
		event.button_index = MOUSE_BUTTON_LEFT
		event.position = center
		event.global_position = center
		event.button_mask = MOUSE_BUTTON_MASK_LEFT if down else 0
		event.pressed = down
		root.push_input(event, true)


func _dialogue() -> void:
	var start := await _frame(8, "first", "first", Color.RED)
	var moving := await _frame(28, "before-line", "first", Color.GREEN)
	if start == moving:
		_fail("首句骨骼没有实际运动")
	_key(KEY_SPACE)
	for tick in range(3):
		await _frame(1, "second-%d" % tick, "second", Color.GREEN)
	_click_control(Vector2(200, 450))
	var frozen := await _frame(2, "second-pause", "second", Color.GREEN)
	var held := await _frame(96, "second-held", "second", Color.GREEN)
	if held != frozen:
		_fail("第二句蓝图暂停未冻结骨骼")
	_events("say", 1)
	_events("choice", 0)
	_key(KEY_K)
	await _frame(40, "second-continued", "second", Color.BLUE)
	_events("say", 2, 1)
	_events("choice", 0)
	_key(KEY_F2)


func _choice() -> void:
	_key(KEY_SPACE)
	var start := await _frame(8, "choice", "route", Color.RED)
	_options(2)
	var moving := await _frame(30, "choice-green", "route", Color.GREEN)
	if start == moving:
		_fail("选项页骨骼没有实际运动")
	_events("choice", 0)
	_events("say", 2, 1)
	_key(KEY_J)
	var frozen := await _frame(3, "choice-one", "route", Color.GREEN)
	_options(1)
	var held := await _frame(96, "choice-held", "route", Color.GREEN)
	if moving != frozen or frozen != held:
		_fail("条件选项刷新后骨骼重播或未保持暂停")
	_events("choice", 1)
	_events("say", 2, 1)
	_click_control(Vector2(1080, 450))
	var resumed := await _frame(4, "choice-two", "route", Color.GREEN)
	if resumed == held:
		_fail("点击继续播放后骨骼仍停在原帧")
	_options(2)
	_events("choice", 2)
	await _frame(38, "choice-flag-done", "route", Color.BLUE)
	_options(1)
	_events("choice", 2, 1)
	await _frame(18, "choice-ended", "route", Color.BLACK)
	_events("choice", 2, 1, 1)
	_events("say", 2, 1)


func _return_to_dialogue() -> void:
	_key(KEY_1)
	var start := await _frame(8, "returned", "third", Color.RED)
	if _player.stage._dialogue._page.available_button("blueprint") == null:
		_fail("从选项返回对白后没有恢复对白蓝图按钮")
	_events("say", 2, 1)
	_events("choice", 2, 1, 1)
	var moving := await _frame(30, "returned-green", "third", Color.GREEN)
	_key(KEY_F6)
	var frozen := await _frame(96, "paused", "third", Color.GREEN)
	if not paused or start == moving or frozen != moving:
		_fail("返回对白后骨骼未重播，或 F6 未冻结播放")
	_key(KEY_F6)
	await _frame(3, "resumed", "third", Color.GREEN)
	if paused:
		_fail("F6 未恢复播放")
	_key(KEY_H)
	_key(KEY_J)
	await _frame(96, "hidden", "third", Color.BLACK, true)
	_events("say", 2, 1)
	_key(KEY_H)
	await _frame(3, "shown", "third", Color.GREEN)
	await _frame(56, "returned-ended", "third", Color.BLACK)
	_events("say", 2, 2, 1)
	_events("choice", 2, 1, 1)


func _rollback() -> void:
	_key(KEY_BACKSPACE)
	await _frame(8, "back-choice", "route", Color.RED)
	_options(2)
	_events("choice", 0)
	_events("say", 2, 1)
	_key(KEY_BACKSPACE)
	await _frame(38, "back-second", "second", Color.GREEN)
	_events("say", 0)
	_key(KEY_BACKSPACE)
	await _frame(8, "back-first", "first", Color.RED)
	await _frame(96, "back-ended", "first", Color.BLACK)
	_events("say", 0, 1, 1)
	_events("choice", 0)
	_key(KEY_F3)
	await _frame(8, "loaded", "second", Color.RED)
	_events("say", 2, 1)
	_key(KEY_J)
	await _frame(96, "loaded-held", "second", Color.RED)
	_events("say", 3, 1)
	_key(KEY_K)
	await _frame(100, "loaded-ended", "second", Color.BLACK)
	_events("say", 4, 2, 1)
	_events("choice", 0)


func _advance_on_completion(page: DialoguePage, video: bool) -> void:
	for tick in range(100):
		await process_frame
		var ready := not page._videos[0]._pending.is_empty() if video else page._spines[0]._pending == "completed"
		if ready:
			_key(KEY_SPACE)
			return
	_fail("没有在媒体结束和派发事件之间换句")


func _handoff() -> void:
	_key(KEY_SPACE)
	await _frame(4, "handoff-menu", "route", Color.RED)
	_key(KEY_1)
	await _frame(4, "handoff-start", "third", Color.RED)
	var page: DialoguePage = _player.stage._dialogue._page
	var video := page._videos[0]
	var spine := page._spines[0]
	await _advance_on_completion(page, false)
	await _frame(5, "handoff-spine", "fourth", Color.BLUE)
	_events("say", 4, 2, 1)
	await _advance_on_completion(page, true)
	await _frame(8, "handoff-video", "fifth", Color.BLACK)
	_events("say", 4, 2, 1)
	if page._videos[0] != video or page._spines[0] != spine:
		_fail("换句时应丢弃旧回调而不是重建播放器")
	_key(KEY_SPACE)
	await _frame(105, "during-wait", "waiting", Color.BLACK)
	if _player.story._remaining <= 0.0:
		_fail("媒体事件应在台词演出等待期间完成")
	_events("say", 4, 3, 2)
	await _frame(60, "after-wait", "waiting", Color.BLACK)
	_key(KEY_SPACE)
	await _frame(80, "before-exit", "leaving", Color.BLUE)
	_key(KEY_SPACE)
	await _frame(26, "during-exit", "leaving", Color.BLACK)
	if _player.story._exit_elapsed < 0.0:
		_fail("媒体事件应在文字退场期间完成")
	_events("say", 4, 4, 3)
	await _frame(28, "after-exit", "last", Color.BLACK)
	_events("say", 4, 4, 3)


func _run() -> void:
	var args := OS.get_cmdline_user_args()
	if args.size() != 1 or DisplayServer.get_name() == "headless":
		_fail("需要真实窗口和唯一的剧情文件参数")
		return
	_directory = args[0].replace("\\", "/").get_base_dir()
	var profile := _directory.get_base_dir().path_join("profile")
	if not ProjectSettings.globalize_path("user://").replace("\\", "/").begins_with(profile + "/"):
		_fail("用户目录没有隔离")
		return
	_player = PlayerScene.instantiate()
	_player.story.failed.connect(_fail)
	_player.story.changed.connect(func(info: Dictionary): _position = info)
	root.add_child(_player)
	root.size = WINDOW
	root.move_to_center()
	await _dialogue()
	if not _failed:
		await _choice()
	if not _failed:
		await _return_to_dialogue()
	if not _failed:
		await _rollback()
	if not _failed:
		await _handoff()
	if not _failed:
		print("VNS_READING_MEDIA_ACCEPTED")
		_player.stage.command.emit("stop")
