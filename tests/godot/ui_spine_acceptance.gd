extends SceneTree

const PlayerScene = preload("res://main.tscn")
const StagePage = preload("res://stage_page.gd")
const GamePage = preload("res://stage_game_page.gd")
const Hud = preload("res://stage_hud.gd")
var _player: Node
var _directory: String
var _failed := false
var _plan: Dictionary


func _initialize() -> void:
	_run.call_deferred()


func _fail(message: String) -> void:
	_failed = true
	push_error(message)
	quit(1)


func _key(code: Key) -> void:
	for down: bool in [true, false]:
		var event := InputEventKey.new()
		event.keycode = code
		event.pressed = down
		root.push_input(event, true)


func _frames(count: int, shot := "") -> void:
	for tick in range(count):
		await process_frame
	await RenderingServer.frame_post_draw
	if shot.is_empty() or _failed:
		return
	var screen := DisplayServer.screen_get_usable_rect(root.current_screen)
	if not root.visible or root.mode == Window.MODE_MINIMIZED or not screen.intersects(Rect2i(root.position, root.size)):
		_fail("窗口不可见 " + shot)
		return
	var image := root.get_texture().get_image()
	if image == null or image.is_empty() or image.save_png(_directory.path_join(shot + ".png")) != OK:
		_fail("窗口截图失败 " + shot)


func _press(page: StagePage, controls: Dictionary, action: String) -> bool:
	var label := "%s · %s" % [controls.name, action]
	if not is_instance_valid(page) or not page.is_visible_in_tree() or (page is GamePage and page._local.pageId != controls.pageId):
		_fail("操作前控制页已关闭 " + label)
		return false
	var button: Button = page._inputs.get(controls.buttons[action], {}).get("button")
	if button == null or button.disabled or not button.is_visible_in_tree():
		_fail("控制按钮不可用 " + label)
		return false
	var center := button.get_global_transform_with_canvas() * (button.size * 0.5)
	var motion := InputEventMouseMotion.new()
	motion.position = center
	motion.global_position = center
	root.push_input(motion, true)
	if root.gui_get_hovered_control() != button:
		_fail("未命中控制按钮 " + label)
		return false
	for down: bool in [true, false]:
		var event := InputEventMouseButton.new()
		event.position = center
		event.global_position = center
		event.button_index = MOUSE_BUTTON_LEFT
		event.button_mask = MOUSE_BUTTON_MASK_LEFT if down else 0
		event.pressed = down
		root.push_input(event, true)
	await _frames(3)
	return not _failed


func _no_events(controls: Dictionary) -> bool:
	var values: Dictionary = _player.story._variables
	return values[controls.prefix + "completed_count"] == 0 and values[controls.prefix + "failed_count"] == 0


func _snapshot(controls: Dictionary, trigger: String, animation: String, seconds: float, count := 1) -> bool:
	var values: Dictionary = _player.story._variables
	var prefix: String = controls.prefix + trigger + "_"
	var error: String = values[prefix + "error"]
	return (values[prefix + "count"] == count and values[prefix + "assetid"] == _plan.assetId
		and values[prefix + "animation"] == animation and values[prefix + "skin"] == "default"
		and is_equal_approx(values[prefix + "position"], seconds) and is_equal_approx(values[prefix + "duration"], seconds)
		and error != "pending" and error.is_empty() == (trigger == "completed"))


func _snapshots(controls: Dictionary, completions := 1) -> bool:
	return (_snapshot(controls, "completed", _plan.animation, _plan.duration, completions)
		and _snapshot(controls, "failed", _plan.invalid, 0))


func _other_events_intact(controls: Dictionary) -> bool:
	var values: Dictionary = _player.story._variables
	if values.mirror_completed or values.mirror_failed:
		return false
	if controls.pageId == _plan.ending.pageId:
		return (values.spine_result == _plan.animation and _snapshots(_plan)
			and _snapshots(_plan.hud, 2) and _no_events(_plan.title))
	return (values.spine_result == "pending" and _no_events(_plan.ending)
		and (controls.pageId == _plan.pageId or _no_events(_plan)))


func _playback(page: StagePage, controls: Dictionary) -> void:
	var target := page._spines[0]
	var mirror: StagePage.UiSpine = page._spines[1] if page is GamePage else null
	var label: String = controls.name + " · "
	if not await _press(page, controls, "play"):
		return
	await _frames(10)
	if target._loop or target._index <= 0 or target._speed != 1 or (mirror != null and (not mirror._loop or mirror._speed != 1)):
		_fail(label + "非循环播放没有独立生效")
		return
	if not await _press(page, controls, "pause"):
		return
	var elapsed := target._time
	var frame := target._index
	var previous := mirror._time if mirror != null else 0.0
	await _frames(6)
	if target._time != elapsed or target._index != frame or (mirror != null and mirror._time == previous):
		_fail(label + "暂停未冻结目标或连带冻结对照")
		return
	if not await _press(page, controls, "resume"):
		return
	if target._time <= elapsed or target._index <= frame:
		_fail(label + "继续播放没有从暂停位置推进")
		return
	if not await _press(page, controls, "zero"):
		return
	elapsed = target._time
	frame = target._index
	if mirror != null:
		var wrapped := false
		for tick in range(ceili(_plan.duration * 30) + 5):
			previous = mirror._time
			await process_frame
			if not is_instance_valid(page):
				_fail("零速或循环期间误触完成关页")
				return
			if mirror._time < previous:
				wrapped = true
				break
		if not wrapped or not mirror._loop or mirror._speed != 1:
			_fail("零速影响了对照的独立循环")
			return
	await _frames(3)
	var values: Dictionary = _player.story._variables
	if target._speed != 0 or target._time != elapsed or target._index != frame:
		_fail(label + "零速没有冻结动画")
		return
	if values.mirror_completed or values.mirror_failed or not _no_events(controls):
		_fail(label + "循环或零速误触事件")
		return
	if not await _press(page, controls, "speed"):
		return
	if target._speed != 4 or target._time <= elapsed or target._index <= frame or (mirror != null and mirror._speed != 1):
		_fail(label + "零速恢复失败或改变了对照速度")
		return
	elapsed = target._time
	frame = target._index
	if not await _press(page, controls, "play"):
		return
	if target._loop or target._time >= elapsed or target._index >= frame:
		_fail(label + "同动画重播没有回到开头")
		return
	if not await _press(page, controls, "invalid"):
		return
	values = _player.story._variables
	if not _snapshot(controls, "failed", _plan.invalid, 0) or values[controls.prefix + "completed_count"] or not _other_events_intact(controls):
		_fail(label + "动态无效动画失败快照错误 %s" % [values])
		return
	if not await _press(page, controls, "play"):
		return
	if target._speed != 4 or target._time <= 0 or target._time >= _plan.duration or _player.story._variables[controls.prefix + "completed_count"] != 0:
		_fail(label + "失败后重播未按四倍速恢复或提前触发完成事件")


func _wait_for_completion() -> void:
	await _frames(ceili(_plan.duration * 30 / 4) + 6)


func _system_controls(page: StagePage, controls: Dictionary) -> void:
	if page == null or not page.is_visible_in_tree() or page._spines.size() != 1:
		_fail(controls.name + "没有创建独立的骨骼播放器")
		return
	var target := page._spines[0]
	if target._layer.id != controls.componentId or not target.is_visible_in_tree() or not target._loop or target._index < 0 or target._speed != 1:
		_fail(controls.name + "骨骼初始播放状态错误")
		return
	var initial := target._time
	await _frames(3)
	if target._time == initial or not _no_events(controls):
		_fail(controls.name + "骨骼没有自动播放或提前触发事件")
		return
	await _playback(page, controls)
	if _failed:
		return
	await _wait_for_completion()
	var values: Dictionary = _player.story._variables
	if not is_instance_valid(page) or not page.is_visible_in_tree() or not _snapshots(controls):
		_fail(controls.name + "无效动画恢复后完成或失败快照错误 %s" % [values])
	elif not is_equal_approx(target._time, _plan.duration) or target._index != target._frames.size() - 1:
		_fail(controls.name + "播放完成后没有停在末帧")
	elif not _other_events_intact(controls):
		_fail(controls.name + "事件改变了其他页面的快照或返回值 %s" % [values])


func _start_game() -> void:
	var title: StagePage = _player.stage._game_menu._title
	if _player.story._waiting != "title":
		_fail("工程没有从标题页启动")
		return
	await _system_controls(title, _plan.title)
	if _failed:
		return
	if not _no_events(_plan.hud):
		_fail("标题页事件串入常驻画布")
		return
	if not await _press(title, _plan.title, "play"):
		return
	var target := title._spines[0]
	if target._time <= 0 or target._time >= _plan.duration or not _snapshots(_plan.title):
		_fail("标题页离开前重播状态或快照错误")
		return
	if not await _press(title, _plan.title, "start"):
		return
	if is_instance_valid(title) or _player.stage._game_menu._title != null or not _no_events(_plan.title):
		_fail("开始游戏后标题页仍在运行或旧事件进入新游戏")


func _controls() -> void:
	_key(KEY_SPACE)
	await _frames(6, "spine-controls")
	var page: GamePage = _player.stage._game_page
	if page == null or page._local.pageId != _plan.pageId or page._spines.size() != 2:
		_fail("剧情未打开双播放器控制页")
		return
	await _playback(page, _plan)
	if _failed:
		return
	for tick in range(ceili(_plan.duration * 30) + 10):
		if not is_instance_valid(page):
			break
		await process_frame
	await _frames(4)
	var values: Dictionary = _player.story._variables
	if is_instance_valid(page) or _player.story._waiting != "line" or _player.story._line.id != _plan.lineId or values.spine_result != _plan.animation:
		_fail("完成事件未关页并交回动画名 %s" % [values])
	elif not _snapshots(_plan) or values.mirror_completed or values.mirror_failed:
		_fail("事件重复、串窗或快照错误 %s" % [values])


func _hud_controls(hud: Hud) -> void:
	await _system_controls(hud, _plan.hud)
	if _failed:
		return
	if _player.story._waiting != "line" or not _no_events(_plan.title):
		_fail("常驻画布操作改变了剧情或触发了已关闭的标题页事件")
		return
	if not await _press(hud, _plan.hud, "play"):
		return
	if not await _press(hud, _plan.hud, "pause"):
		return
	var canvas := hud._spines[0]
	var frozen := canvas._time
	if frozen <= 0 or frozen >= _plan.duration or not _snapshots(_plan.hud):
		_fail("切换前常驻骨骼没有停在重播途中")
		return
	await _controls()
	if _failed:
		return
	if not is_instance_valid(canvas) or _player.stage._hud != hud or canvas._time != frozen or canvas._speed != 4:
		_fail("普通页操作改变了暂停中的常驻骨骼")
		return
	if not await _press(hud, _plan.hud, "resume"):
		return
	if canvas._time <= frozen or not _snapshots(_plan.hud) or not _snapshots(_plan) or not _no_events(_plan.title):
		_fail("关页后常驻骨骼未续播或事件串页 %s" % [_player.story._variables])
		return
	await _wait_for_completion()
	if _player.story._waiting != "line" or _player.story._line.id != _plan.lineId or _player.story._variables.spine_result != _plan.animation:
		_fail("常驻骨骼完成事件改变了普通页的剧情返回位置或结果")
	elif not _snapshots(_plan.hud, 2) or not _snapshots(_plan) or not _no_events(_plan.title):
		_fail("关页后常驻骨骼完成事件丢失、重复或串页 %s" % [_player.story._variables])


func _ending_controls() -> void:
	if not _player.stage.text_complete():
		_key(KEY_SPACE)
		await _frames(2)
	_key(KEY_SPACE)
	await _frames(10, "spine-ending")
	var ending: StagePage = _player.stage._game_menu._title
	if _player.story._waiting != "end" or _player.stage._game_menu.reading_menu() != "ending" or ending == null or ending._local.pageId != _plan.ending.pageId:
		_fail("末句推进后没有进入作品结束页")
		return
	if _player.stage._hud.is_visible_in_tree() or not _other_events_intact(_plan.ending):
		_fail("进入结束页后常驻画布仍可见或原有事件快照改变")
		return
	await _system_controls(ending, _plan.ending)
	if _failed:
		return
	if not await _press(ending, _plan.ending, "play"):
		return
	var target := ending._spines[0]
	if target._time <= 0 or target._time >= _plan.duration or target._speed != 4 or not _snapshots(_plan.ending):
		_fail("返回标题前结束页没有在重播途中或快照错误")
		return
	if not await _press(ending, _plan.ending, "home"):
		return
	await _wait_for_completion()
	await _frames(3, "spine-return-title")
	var title: StagePage = _player.stage._game_menu._title
	if _player.story._waiting != "title" or _player.stage._game_menu.reading_menu() != "title" or title == null or title._local.pageId != _plan.title.pageId:
		_fail("结束页返回按钮没有打开标题页")
		return
	if is_instance_valid(ending) or is_instance_valid(target) or not _no_events(_plan.hud) or not _other_events_intact(_plan.title):
		_fail("返回标题后结束页播放器未释放或上局事件残留 %s" % [_player.story._variables])
		return
	await _system_controls(title, _plan.title)
	if not _failed and not _no_events(_plan.hud):
		_fail("回标题后骨骼事件串入常驻画布")


func _run() -> void:
	var args := OS.get_cmdline_user_args()
	if args.size() != 1 or DisplayServer.get_name() == "headless":
		_fail("需要真实窗口和独立工程")
		return
	_directory = args[0].replace("\\", "/").get_base_dir()
	var profile := _directory.get_base_dir().path_join("profile")
	if not ProjectSettings.globalize_path("user://").replace("\\", "/").begins_with(profile + "/"):
		_fail("用户目录没有隔离")
		return
	_plan = JSON.parse_string(FileAccess.get_file_as_string(_directory.path_join("spine-controls.json")))
	_player = PlayerScene.instantiate()
	_player.story.failed.connect(_fail)
	root.add_child(_player)
	root.size = Vector2i(1280, 720)
	root.move_to_center()
	await _frames(10, "spine-title")
	await _start_game()
	if _failed:
		return
	await _frames(10, "spine-page")
	var page: GamePage = _player.stage._game_page
	var hud: Hud = _player.stage._hud
	if page == null or page._spines.size() != 2 or hud == null or hud._spines.size() != 1:
		_fail("游戏页和常驻画布没有创建预期数量的骨骼")
		return
	var left := page._spines[0]
	var right := page._spines[1]
	var canvas := hud._spines[0]
	if not left.is_visible_in_tree() or left._source != right._source or left._source != canvas._source or left._index < 0 or left._source.textures.is_empty():
		_fail("相同采样应共享绘制资源")
		return
	var elapsed := left._time
	left.set_process(false)
	await _frames(5)
	if left._time != elapsed or right._time == elapsed:
		_fail("两个实例没有独立时钟")
		return
	left.set_process(true)
	_key(KEY_F6)
	await _frames(5)
	if not paused or left._time != elapsed:
		_fail("暂停没有冻结骨骼")
		return
	_key(KEY_F6)
	root.size = Vector2i(960, 540)
	await _frames(6, "spine-resized")
	var viewport := root.get_visible_rect().size
	var pixels := Vector2(root.get_texture().get_image().get_size())
	var area := left.get_global_transform_with_canvas().get_scale() * left.size * pixels / viewport
	if paused or left._time == elapsed or pixels != Vector2(960, 540) or area.distance_to(pixels * 0.375) > 2:
		_fail("恢复或缩放后骨骼位置错误 面积%s 画布%s 像素%s 时间 %s -> %s 暂停%s" % [area, viewport, pixels, elapsed, left._time, paused])
		return
	_key(KEY_ESCAPE)
	await _frames(6, "spine-hud")
	if is_instance_valid(page) or not canvas.is_visible_in_tree() or _player.story._waiting != "line":
		_fail("关页后常驻画布没有随剧情继续")
		return
	elapsed = canvas._time
	_key(KEY_F6)
	await _frames(4)
	if not paused or canvas._time != elapsed:
		_fail("暂停时常驻画布仍在播放")
		return
	_key(KEY_F6)
	await _frames(4)
	if paused or canvas._time == elapsed:
		_fail("常驻画布没有继续播放骨骼")
		return
	await _hud_controls(hud)
	if _failed:
		return
	await _ending_controls()
	if not _failed:
		print("VNS_UI_SPINE_ACCEPTED")
		_player.stage.command.emit("stop")
