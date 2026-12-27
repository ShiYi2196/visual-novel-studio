extends SceneTree

const PlayerScene = preload("res://main.tscn")
const StagePage = preload("res://stage_page.gd")
const GameMenu = preload("res://stage_game_menu.gd")
const WINDOW := Vector2i(1280, 720)
const CHILDREN := {"pause": ["preferences"], "preferences": ["voiceSettings", "staff"]}
const CHANNELS := {"pause": 10, "preferences": 20, "voiceSettings": 30, "staff": 40}

var _player: Node
var _menu: GameMenu
var _directory := ""
var _missing := false
var _failed := false
var _dialogue_timers: Array


func _initialize() -> void:
	_run.call_deferred()


func _fail(message: String) -> void:
	if _failed:
		return
	_failed = true
	if _menu != null:
		message += "，当前菜单：%s，参数：%s" % [_menu.reading_menu(), _player.story._state.variables]
		var image := root.get_texture().get_image()
		if image != null and not image.is_empty():
			image.save_png(_directory.path_join("panel-failure.png"))
	push_error("系统菜单媒体验收失败：" + message)
	quit(1)


func _check(valid: bool, message: String) -> bool:
	if not valid:
		_fail(message)
	return not _failed


func _frames(count: int) -> void:
	for tick in range(count):
		await process_frame
	await RenderingServer.frame_post_draw
	var screen := DisplayServer.screen_get_usable_rect(root.current_screen)
	if not root.visible or root.mode == Window.MODE_MINIMIZED or not screen.intersects(Rect2i(root.position, root.size)):
		_fail("试玩窗口不可见")
	for audio: AudioStreamPlayer in _player.find_children("*", "AudioStreamPlayer", true, false):
		if audio.playing:
			_fail("菜单视频播放了音轨")


func _key(code: Key) -> void:
	for down: bool in [true, false]:
		var event := InputEventKey.new()
		event.keycode = code
		event.pressed = down
		root.push_input(event, true)


func _click(page: Control, action: String, caption := "") -> bool:
	var button: Button
	if page != null:
		for target: Button in page.find_children("*", "Button", true, false):
			if not caption.is_empty() and target.accessibility_name != caption:
				continue
			if target.get_meta("action", "") == action and target.is_visible_in_tree() and not target.disabled:
				button = target
				break
	if not _check(button != null and button.get_rect().has_area(), "没有可点击的按钮：" + action + caption):
		return false
	var center := button.get_global_transform_with_canvas() * (button.size * 0.5)
	var motion := InputEventMouseMotion.new()
	motion.position = center
	motion.global_position = center
	root.push_input(motion, true)
	if not _check(root.get_visible_rect().has_point(center) and root.gui_get_hovered_control() == button, "鼠标未命中：" + action):
		return false
	for down: bool in [true, false]:
		var event := InputEventMouseButton.new()
		event.position = center
		event.global_position = center
		event.button_index = MOUSE_BUTTON_LEFT
		event.button_mask = MOUSE_BUTTON_MASK_LEFT if down else 0
		event.pressed = down
		root.push_input(event, true)
	return not _failed


func _readout(page: Node, channel: int, status: String) -> bool:
	var captions: Array[String] = []
	var matched := false
	for label: Label in page.find_children("*", "Label", true, false):
		if label.is_visible_in_tree() and label.get_rect().has_area():
			captions.append(label.text)
			matched = matched or label.text.ends_with(" · 频道 %d" % channel)
	return _check(matched and captions.has(status), "应显示频道 %d、%s，实际 %s" % [channel, status, captions])


func _skin(role: String) -> String:
	return "alternate" if role in ["pause", "voiceSettings"] else "default"


func _shot(role: String, step: String, video: Color) -> PackedByteArray:
	var name := "panel-%s-%s.png" % [role, step]
	var image := root.get_texture().get_image()
	if not _check(image != null and image.get_size() == WINDOW and image.save_png(_directory.path_join(name)) == OK, "截图失败：" + name):
		return PackedByteArray()
	var flag := Color("28cdf0") if _skin(role) == "alternate" else Color("f06437")
	for column: int in [320, 960]:
		var expected := video if column == 320 else flag
		var actual := image.get_pixel(column, 270)
		if maxf(absf(actual.r - expected.r), maxf(absf(actual.g - expected.g), absf(actual.b - expected.b))) > 0.1:
			_fail("%s 像素 (%d, 270) 应为 %s，实际 %s" % [name, column, expected, actual])
	return image.get_region(Rect2i(800, 180, 320, 180)).get_data()


func _clocks(page: StagePage) -> Vector2:
	return Vector2(page._videos[0]._elapsed, page._spines[0]._time)


func _active(role: String) -> StagePage:
	var page := _menu._panel as StagePage
	if not _check(_menu.reading_menu() == role and page != null and page.is_visible_in_tree()
			and page._videos.size() == 1 and page._spines.size() == 1, role + " 没有显示独立的视频和骨骼"):
		return null
	if not _check(_player.story._line.get("id") == "watch" and _player.story._state.page_values.get("channel") == 71,
			role + " 改写了剧情位置或对白页变量"):
		return null
	return page


func _play(page: StagePage, role: String) -> bool:
	var initial := _clocks(page)
	var first := _shot(role, "start", Color.RED)
	if not _check(initial.x > 0 and initial.y > 0 and page.find_children("*", "AudioStreamPlayer", true, false).is_empty(),
			role + " 没有启动静音视频或显示事件未启动骨骼") or not _click(page, "blueprint", "暂停视频"):
		return false
	await _frames(7)
	var held := _clocks(page)
	if not _check(held.x == initial.x and held.y > initial.y, role + " 暂停视频时应让骨骼继续播放") or not _readout(page, CHANNELS[role], "视频已暂停"):
		return false
	if not _click(page, "blueprint", "暂停旗语"):
		return false
	await _frames(5)
	if not _check(_clocks(page) == held, role + " 点击旗语没有暂停骨骼"):
		return false
	_key(KEY_K)
	await _frames(28)
	var playing := _clocks(page)
	var moving := _shot(role, "moving", Color.GREEN)
	if not _check(playing.x > held.x and playing.y > held.y and first != moving, role + " 继续后媒体或骨骼画面没有推进"):
		return false
	if role == "preferences":
		_key(KEY_F6)
		_key(KEY_K)
		await _frames(96)
		var frozen := _shot(role, "paused", Color.GREEN)
		if not _check(_player.stage._paused and playing == _clocks(page) and frozen == moving, "F6 没有冻结设置页的媒体"):
			return false
		_key(KEY_F6)
		await _frames(2)
		if not _check(not _player.stage._paused and _clocks(page).x > playing.x and _clocks(page).y > playing.y, "F6 没有恢复设置页的媒体"):
			return false
	return _readout(page, CHANNELS[role] + 1, "已续播")


func _failures(page: StagePage, role: String) -> bool:
	var values: Dictionary = _player.story._state.variables
	var prefix := role.to_lower()
	if not _check(values[prefix + "_failures"] == 1 and values[prefix + "_video_error"].contains("signal")
			and values[prefix + "_spine_error"] == "" and page._videos[0].texture == null and _clocks(page).y > 0,
			role + " 视频缺失时应单独报告来源并继续播放骨骼"):
		return false
	_key(KEY_X)
	await _frames(6)
	return _check(values[prefix + "_failures"] == 2 and not values[prefix + "_spine_error"].is_empty(), role + " 缺少动态无效动画的失败快照")


func _wait_for_video(role: String, previous: int) -> bool:
	for tick in range(100):
		if _player.stage.ui_waiting():
			break
		await process_frame
	await _frames(4)
	var values: Dictionary = _player.story._state.variables
	return _check(_player.stage.ui_waiting() and values[role.to_lower() + "_ended"] == previous, role + " 视频结束事件没有等待或提前提交了结果")


func _complete(page: StagePage, role: String) -> bool:
	var values: Dictionary = _player.story._state.variables
	var prefix := role.to_lower()
	if not _check(values[prefix + "_shows"] == 1 and values[prefix + "_ticks"] == 0 and values[prefix + "_ended"] == 0
			and values[prefix + "_completed"] == 0 and values[prefix + "_failures"] == (2 if _missing else 0),
			role + " 重复执行了显示事件、计时提前或收到其他页的回调"):
		return false
	if _missing:
		return true
	await _frames(36)
	_shot(role, "blue", Color.BLUE)
	if not _check(values[prefix + "_ticks"] == 1 and values[prefix + "_completed"] == 1 and values[prefix + "_skin"] == _skin(role)
			and values[prefix + "_ended"] == 0, role + " 定时、骨骼完成次数或皮肤快照有误"):
		return false
	if not _readout(page, CHANNELS[role] + 1, "校时完成") or not await _wait_for_video(role, 0):
		return false
	await _frames(20)
	return _check(not _player.stage.ui_waiting() and values[prefix + "_ended"] == 1 and absf(values[prefix + "_position"] - 3.0) < 0.1
			and values[prefix + "_completed"] == 1 and values[prefix + "_failures"] == 0 and page._videos[0].texture == null,
			role + " 等待结束后视频没有释放、快照错误或重复派发")


func _save(page: StagePage) -> bool:
	var before := _clocks(page)
	if not _click(page, "save"):
		return false
	await _frames(65)
	if not _check(_menu.reading_menu() == "slots" and _clocks(page) == before, "存档列表没有暂停上层媒体") or not _click(_menu._slots, "save:1"):
		return false
	await _frames(2)
	var history: Array = _player.story._slots.read(1)
	if not _check(_menu._panel == page and history.size() == 1 and _clocks(page).x > before.x, "保存后没有返回原菜单续播"):
		return false
	var point: Dictionary = history.back()
	var saved: Dictionary = point.get("pageValues", {})
	var properties: Dictionary = point.get("pageProperties", {})
	return _check(saved.size() == 1 and saved.get("channel") == 71 and not properties.is_empty()
		and properties == _player.story._state.page_properties.overrides and point.get("pageTimers") == _dialogue_timers,
		"存档未保留原对白的变量、属性和计时余量：%s / %s / %s" % [saved, properties, point.get("pageTimers")])


func _confirm_child(page: StagePage, before: Vector2) -> bool:
	var dialog: Control = _player.stage._confirmation
	_key(KEY_K)
	await _frames(68)
	if not _check(dialog.visible and _menu._panel == page and _clocks(page) == before, "弹窗未暂停设置页媒体或提前打开了制作人员页"):
		return false
	if not _click(dialog._page, "confirmNo") or not _check(not dialog.visible and _menu._panel == page, "取消确认没有回到设置页"):
		return false
	if not _click(page, "staff"):
		return false
	await _frames(3)
	return _check(dialog.visible and _clocks(page) == before, "再次询问时丢失进度") and _click(dialog._page, "confirmYes")


func _visit(role: String) -> bool:
	await _frames(6)
	var page := _active(role)
	if page == null or not _readout(page, CHANNELS[role], "正在播放"):
		return false
	if _missing:
		if not await _failures(page, role):
			return false
	elif not await _play(page, role):
		return false
	if role == "pause" and not _missing and not await _save(page):
		return false
	var video := page._videos[0]
	var spine := page._spines[0]
	for child: String in CHILDREN.get(role, []):
		var before := _clocks(page)
		if not _click(page, child):
			return false
		if child == "staff" and not await _confirm_child(page, before):
			return false
		if not await _visit(child):
			return false
		if not _check(is_instance_valid(page) and not page.is_visible_in_tree() and _clocks(page) == before,
				child + " 在前时父页没有保留原进度"):
			return false
		var leaving := _menu._panel as StagePage
		if child == "voiceSettings":
			_key(KEY_ESCAPE)
		elif not _click(leaving, "return"):
			return false
		await _frames(3)
		if not _check(not is_instance_valid(leaving) and _active(role) == page and page._videos[0] == video and page._spines[0] == spine,
				child + " 关闭后未释放或重建了父页播放器"):
			return false
		if not _missing:
			var progress := _clocks(page) - before
			if not _check(progress.x > 0 and progress.y > 0 and progress.x < 0.2 and progress.y < 0.2, role + " 返回后没有从原位置续播"):
				return false
			if not _readout(page, CHANNELS[role] + 1, "已续播"):
				return false
	return await _complete(page, role)


func _dialogue() -> bool:
	return _check(_menu.reading_menu().is_empty() and _player.stage.page_visible("line") and _player.story._line.get("id") == "watch",
			"未回到原句") and _readout(_player.stage._dialogue._page, 71, "航道已确认")


func _reopen() -> bool:
	_key(KEY_ESCAPE)
	await _frames(6)
	var page := _active("pause")
	if page == null or not _readout(page, 10, "正在播放"):
		return false
	var values: Dictionary = _player.story._state.variables
	var elapsed := _clocks(page)
	_shot("pause", "reopened", Color.RED)
	if not _check(values.pause_shows == 2 and values.pause_ticks == 1 and elapsed.x > 0 and elapsed.y > 0
			and elapsed.x < 0.4 and elapsed.y < 0.4, "重新打开暂停菜单时没有重建播放与页面状态"):
		return false
	if not await _wait_for_video("pause", 1):
		return false
	_key(KEY_ESCAPE)
	await _frames(22)
	if not _check(not _player.stage.ui_waiting() and _menu._panel == page and values.pause_ended == 1
			and values.pause_ticks == 2 and values.pause_completed == 2, "Esc 取消等待时误关菜单、提交了旧结果或重开后事件归属错误"):
		return false
	_key(KEY_ESCAPE)
	await _frames(4)
	return _dialogue()


func _load_saved_dialogue() -> bool:
	_key(KEY_ESCAPE)
	await _frames(4)
	var page := _menu._panel as StagePage
	if not _click(page, "load"):
		return false
	await _frames(4)
	if not _click(_menu._slots, "load:1") or not _click(_menu._slots, "confirm"):
		return false
	if not _check(_player.story._state.page_triggers.snapshot() == _dialogue_timers, "读档没有恢复原对白的计时余量"):
		return false
	var frames_to_trigger := ceili(_dialogue_timers[0] * 30.0)
	await _frames(frames_to_trigger - 2)
	if not _check(not is_instance_valid(page) and _menu._panel_parents.is_empty(), "读档后菜单栈或播放器没有释放") or not _dialogue():
		return false
	await _frames(4)
	return _readout(_player.stage._dialogue._page, 71, "航道复核完成")


func _run() -> void:
	var args := OS.get_cmdline_user_args()
	if not _check(args.size() == 1 and DisplayServer.get_name() != "headless", "需要真实窗口和唯一的剧情文件参数"):
		return
	_directory = args[0].replace("\\", "/").get_base_dir()
	var profile := _directory.get_base_dir().path_join("profile")
	if not _check(ProjectSettings.globalize_path("user://").replace("\\", "/").begins_with(profile + "/"), "用户目录没有隔离"):
		return
	_missing = OS.get_environment("VNS_PANEL_MEDIA_MISSING") == "1"
	_player = PlayerScene.instantiate()
	_player.story.failed.connect(_fail)
	root.add_child(_player)
	root.size = WINDOW
	root.move_to_center()
	await _frames(8)
	_menu = _player.story._stage._game_menu
	_key(KEY_K)
	await _frames(3)
	if not _dialogue():
		return
	_dialogue_timers = _player.story._state.page_triggers.snapshot()
	if not _check(_dialogue_timers.size() == 1 and _dialogue_timers[0] > 2.0 and _dialogue_timers[0] < 3.0, "对白计时器未开始倒计时"):
		return
	_key(KEY_ESCAPE)
	if not await _visit("pause"):
		return
	if not _check(_player.story._state.page_triggers.snapshot() == _dialogue_timers, "多层菜单期间对白计时器仍在运行"):
		return
	var page := _menu._panel as StagePage
	var video := page._videos[0]
	var spine := page._spines[0]
	if not _click(page, "return"):
		return
	await _frames(4)
	if not _check(not is_instance_valid(page) and not is_instance_valid(video) and not is_instance_valid(spine), "关闭暂停菜单后播放器没有释放") or not _dialogue():
		return
	if not _missing and not await _reopen():
		return
	_key(KEY_SPACE)
	await _frames(5)
	if not _check(_player.story._line.get("id") == "depart" and _player.stage.page_visible("line"), "关闭菜单后无法正常推进下一句"):
		return
	if not _missing and not await _load_saved_dialogue():
		return
	print("VNS_PANEL_MEDIA_FAILURES_ACCEPTED" if _missing else "VNS_PANEL_MEDIA_ACCEPTED")
	_player.stage.command.emit("stop")
