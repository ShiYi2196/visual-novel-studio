extends SceneTree

const PlayerScene = preload("res://main.tscn")
const Snapshot = preload("res://story_snapshot.gd")
const HARBOR := "第一章　雾港"
const TOWER := "第二章　灯塔"
const PIER := "第三章　靠岸"
const EPILOGUE := "尾声　归家"
const LIGHTS := "远处亮起了两盏航灯。"
const BEAM := "一道白光扫过船头。"
const OPTIONS := ["驶向码头", "绕过灯塔"]

var _player: Node
var _directory: String
var _failed := false


func _initialize() -> void:
	_run.call_deferred()


func _fail(message: String) -> void:
	if _failed:
		return
	_failed = true
	push_error(message)
	quit(1)


func _key(code: Key) -> void:
	for down: bool in [true, false]:
		var event := InputEventKey.new()
		event.keycode = code
		event.pressed = down
		root.push_input(event, true)


func _click(button: Button) -> void:
	var point := button.get_global_rect().get_center()
	var motion := InputEventMouseMotion.new()
	motion.position = point
	motion.global_position = point
	root.push_input(motion, true)
	for down: bool in [true, false]:
		var event := InputEventMouseButton.new()
		event.button_index = MOUSE_BUTTON_LEFT
		event.position = point
		event.global_position = point
		event.pressed = down
		root.push_input(event, true)


func _settle() -> void:
	await process_frame
	await process_frame
	await RenderingServer.frame_post_draw


func _on_screen(control: Control) -> bool:
	var bounds := control.get_global_rect()
	return control.is_visible_in_tree() and bounds.has_area() and root.get_visible_rect().encloses(bounds)


func _chapter(expected: String, context: String) -> void:
	var stage = _player.stage
	var shown := not expected.is_empty()
	var caption: Label = stage._chapter._title
	if stage._chapter.visible != shown or stage._chapter.is_visible_in_tree() != shown:
		_fail("%s 章节标题可见性应为 %s，实际为 %s" % [context, shown, stage._chapter.visible])
	elif shown and (caption.text != expected or not _on_screen(caption)):
		_fail("%s 应显示标题「%s」，实际为「%s」" % [context, expected, caption.text])


func _line(text: String, title := "") -> void:
	var stage = _player.stage
	var body: RichTextLabel = stage._dialogue._body
	_chapter(title, text)
	if stage._menu.visible or not _on_screen(body) or not stage.text_complete() or body.get_parsed_text() != text:
		_fail("应显示完整对白「%s」，实际为「%s」" % [text, body.get_parsed_text()])


func _choice(title: String) -> void:
	_chapter(title, "选择航道")
	var menu = _player.stage._menu
	if not menu.is_visible_in_tree() or menu._options.size() != OPTIONS.size():
		_fail("应显示两个航道选项")
		return
	for index in OPTIONS.size():
		var button: Button = menu._options[index]
		if not _on_screen(button) or button.disabled or button.text != OPTIONS[index]:
			_fail("选项未显示或不可用「%s」" % OPTIONS[index])


func _check_ink(image: Image, bounds: Rect2, label: String) -> void:
	var scale := Vector2(image.get_size()) / root.get_visible_rect().size
	var area := Rect2i(Rect2(bounds.position * scale, bounds.size * scale)).grow(-3)
	area = area.intersection(Rect2i(Vector2i.ZERO, image.get_size()))
	var bright := 0
	for row in range(area.position.y, area.end.y, 2):
		for column in range(area.position.x, area.end.x, 2):
			var pixel := image.get_pixel(column, row)
			if minf(pixel.r, minf(pixel.g, pixel.b)) > 0.72:
				bright += 1
				if bright >= 12:
					return
	_fail("截图中看不到" + label + "的文字")


func _shot(name: String, foreground: Array) -> void:
	if _failed:
		return
	var image := root.get_texture().get_image()
	if not root.visible or root.mode == Window.MODE_MINIMIZED or image == null or image.is_empty():
		_fail("窗口不可见或截图为空 " + name)
		return
	if image.save_png(_directory.path_join("chapter-" + name + ".png")) != OK:
		_fail("无法保存截图 " + name)
		return
	var size := Vector2(image.get_size())
	var left := image.get_pixelv(Vector2i(size * Vector2(0.1, 0.4)))
	var right := image.get_pixelv(Vector2i(size * Vector2(0.9, 0.4)))
	if left.b < 0.16 or left.b < left.r + 0.08 or right.r < left.r + 0.01:
		_fail("%s 标题下方缺少海面背景，左右采样为 %s / %s" % [name, left, right])
	var heading: Rect2 = _player.stage._chapter._title.get_global_rect()
	_check_ink(image, heading.grow_individual(0, -heading.size.y * 0.25, 0, -heading.size.y * 0.25), "章节标题")
	for control: Control in foreground:
		_check_ink(image, control.get_global_rect(), "对白" if control is RichTextLabel else "航道选项")


func _expire_saved_title() -> void:
	_player.story.tick(1.875)
	_line(LIGHTS, HARBOR)
	_player.story.tick(0.125)
	_line(LIGHTS)


func _check_snapshot() -> void:
	var story = _player.story
	var saved: Array = story._snapshots.for_save(story).duplicate(true)
	if saved.is_empty() or not saved.back().has("parallelChapter") or not Snapshot.valid_history(story._book, saved):
		_fail("并行章节没有写入有效进度")
		return
	var active: Dictionary = saved.back().parallelChapter
	if not is_equal_approx(float(active.elapsed), 2.0):
		_fail("暂停时仍在播放章节标题")
	for elapsed in [-1.0, active.action.duration, "1.0"]:
		active.elapsed = elapsed
		if Snapshot.valid_history(story._book, saved):
			_fail("不应读取无效的章节播放进度")
	active.elapsed = 2.0
	active.action.wait = true
	if Snapshot.valid_history(story._book, saved):
		_fail("并行章节进度不能恢复为阻塞演出")
	active.action.wait = false
	active.action.titleImageId = "missing_chapter_title"
	if Snapshot.valid_history(story._book, saved):
		_fail("不应恢复不存在的章节图片")
	saved.back().erase("parallelChapter")
	if not Snapshot.valid_history(story._book, saved):
		_fail("无章节信息的存档应能正常读取")


func _save() -> void:
	_key(KEY_SPACE)
	await _settle()
	_line("海上传来第一声汽笛。", HARBOR)
	_shot("dialogue", [_player.stage._dialogue._body])
	_player.story.tick(1.25)
	_key(KEY_SPACE)
	_line(LIGHTS, HARBOR)
	_player.story.tick(0.75)
	_key(KEY_F6)
	if not paused:
		_fail("F6 未暂停游戏")
		return
	_player.story.tick(5.0)
	_key(KEY_SPACE)
	_line(LIGHTS, HARBOR)
	_key(KEY_F6)
	if paused:
		_fail("F6 未恢复游戏")
		return
	_check_snapshot()
	_key(KEY_F2)
	_line(LIGHTS, HARBOR)
	_expire_saved_title()


func _blocking(title: String) -> void:
	_chapter(title, "等待章节结束")
	if _player.stage.dialogue_visible() or _player.stage._menu.visible:
		_fail("「%s」结束前就出现了对白或选项" % title)


func _blocking_chapters() -> void:
	_key(KEY_1)
	_blocking(PIER)
	_player.story.tick(0.875)
	_blocking(PIER)
	_player.story.tick(0.125)
	_line("船夫把缆绳系在木桩上。")
	_key(KEY_SPACE)
	_blocking(EPILOGUE)
	_key(KEY_SPACE)
	_player.story.tick(1.375)
	_blocking(EPILOGUE)
	_player.story.tick(0.125)
	_line("门口放着一封信。")


func _load() -> void:
	_key(KEY_F3)
	await _settle()
	_line(LIGHTS, HARBOR)
	_expire_saved_title()
	_key(KEY_F3)
	_line(LIGHTS, HARBOR)
	_player.story.tick(0.75)
	_key(KEY_SPACE)
	await _settle()
	_choice(HARBOR)
	_shot("choice", _player.stage._menu._options)
	if _failed:
		return
	_player.story.tick(0.5)
	_choice(HARBOR)
	_click(_player.stage._menu._options[1])
	await _settle()
	_line(BEAM, TOWER)
	_player.story.tick(1.0)
	_line(BEAM, TOWER)
	_player.story.tick(1.375)
	_line(BEAM, TOWER)
	_player.story.tick(0.125)
	_line(BEAM)
	_key(KEY_BACKSPACE)
	await _settle()
	_choice(HARBOR)
	_player.story.tick(1.125)
	_choice(HARBOR)
	_player.story.tick(0.125)
	_choice("")
	_blocking_chapters()


func _run() -> void:
	var args := OS.get_cmdline_user_args()
	var mode := OS.get_environment("VNS_CHAPTER_MODE")
	var profile := OS.get_environment("APPDATA").replace("\\", "/")
	var user_dir := ProjectSettings.globalize_path("user://").replace("\\", "/")
	if args.size() != 1 or mode not in ["save", "load"] or DisplayServer.get_name() == "headless":
		_fail("章节标题验收需要真实 Godot 窗口和隔离剧情文件")
		return
	_directory = args[0].replace("\\", "/").get_base_dir()
	if profile != _directory.get_base_dir().path_join("profile") or not user_dir.begins_with(profile + "/"):
		_fail("Godot 用户目录应位于本次隔离工程内")
		return
	_player = PlayerScene.instantiate()
	_player.story.failed.connect(_fail)
	_player._audio.failed.connect(_fail)
	root.add_child(_player)
	_player.set_process(false)
	await _settle()
	_line("晨雾还没散。")
	if _failed:
		return
	if mode == "save":
		await _save()
	else:
		await _load()
	if not _failed:
		print("VNS_CHAPTER_ACCEPTED ", mode)
		_player.stage.command.emit("stop")
