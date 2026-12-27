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
		root.get_texture().get_image().save_png(_folder.path_join("system-panels-failure.png"))
		quit(1)
	return valid


func _capture(label: String) -> bool:
	var image := root.get_texture().get_image()
	var file := _folder.path_join("system-panels-" + label + ".png")
	return _check(not image.is_empty() and image.save_png(file) == OK, "系统页截图保存失败 " + label)


func _settle() -> void:
	await process_frame
	await process_frame
	await RenderingServer.frame_post_draw


func _click(control: Control, label: String, ratio := 0.5) -> bool:
	if not _check(control != null and control.is_visible_in_tree() and control.get_rect().has_area(), label + "不可见"):
		return false
	if control is Button and control.disabled or control is HSlider and not control.editable:
		return _check(false, label + "已禁用")
	var point := control.get_global_transform_with_canvas() * (control.size * Vector2(ratio, 0.5))
	var motion := InputEventMouseMotion.new()
	motion.position = point
	motion.global_position = point
	root.push_input(motion, true)
	if not _check(root.gui_get_hovered_control() == control, label + "未命中目标控件"):
		return false
	for down: bool in [true, false]:
		var event := InputEventMouseButton.new()
		event.position = point
		event.global_position = point
		event.button_index = MOUSE_BUTTON_LEFT
		event.pressed = down
		root.push_input(event, true)
	await _settle()
	return true


func _navigate(action: String, target: String) -> bool:
	var page = _menu._title if _menu.reading_menu() == "title" else _menu._panel
	if not (await _click(page.available_button(action), "菜单按钮 " + action)):
		return false
	var deadline := Time.get_ticks_msec() + 2000
	while _menu.reading_menu() != target and Time.get_ticks_msec() < deadline:
		await process_frame
	await _settle()
	return _check(_menu.reading_menu() == target, "点击 %s 后应进入 %s，实际为 %s" % [action, target, _menu.reading_menu()])


func _check_captions(panel: Control, page_number: int) -> bool:
	var image := root.get_texture().get_image()
	var points := 0
	for caption: String in ["上一页", "下一页", "停止", "%d / 2" % page_number]:
		var painted := 0
		for label: Label in panel.find_children("*", "Label", true, false):
			if not label.is_visible_in_tree() or label.text != caption:
				continue
			var size := label.get_theme_font_size("font_size")
			if not _check(size >= 14 and (points == 0 or size == points), "同一排的翻页文字字号异常：" + caption + " / " + str(size)):
				return false
			points = size
			var area := Rect2i(label.get_global_transform_with_canvas() * Rect2(Vector2.ZERO, label.size))
			area = area.intersection(Rect2i(Vector2i.ZERO, image.get_size()))
			for pixel_y in range(area.position.y, area.end.y):
				for pixel_x in range(area.position.x, area.end.x):
					if image.get_pixel(pixel_x, pixel_y).get_luminance() > 0.45:
						painted += 1
		if not _check(painted >= 12, "名单底部文字不可见：" + caption):
			return false
	return true


func _voice_settings(plan: Dictionary) -> bool:
	if not (await _navigate("preferences", "preferences")):
		return false
	var settings: Control = _menu._panel
	if not (await _navigate("voiceSettings", "voiceSettings")):
		return false
	var panel = _menu._panel
	var voice := panel.control_for(plan.identity) as HSlider
	var narrator := panel.control_for(plan.narrator) as HSlider
	if not _check(voice != null and narrator != null and narrator.is_visible_in_tree() and voice != narrator, "角色与旁白缺少独立音量滑条"):
		return false
	var original := narrator.value
	if not (await _click(voice, "角色音量", 0.3)):
		return false
	var quiet := voice.value
	if not _check(quiet > 0.1 and quiet < 0.5 and is_equal_approx(narrator.value, original), "调低角色音量失败或影响了旁白"):
		return false
	var sample: Button = panel._inputs.get(plan.sampleButton, {}).get("button")
	if not (await _click(sample, "角色试听")):
		return false
	var audio = _player._audio
	var deadline := Time.get_ticks_msec() + 2500
	while Time.get_ticks_msec() < deadline:
		var current = audio._audition
		if current != null and current.playing and not current.stream_paused and current.get_playback_position() > 0.02:
			break
		await process_frame
	var audition = audio._audition
	if not _check(audition != null and audition.playing and not audition.stream_paused and audition.get_playback_position() > 0.02
			and audition.mix_bus == "voice" and audition.asset_id == plan.sampleAssetId and is_equal_approx(audition.volume_linear, quiet),
			"角色试听没有以滑条指定的音量实际播放指定语音"):
		return false
	if not (await _click(voice, "试听中的角色音量", 0.7)):
		return false
	if not _check(is_instance_valid(audition) and audio._audition == audition and audition.playing and voice.value > quiet + 0.2
			and is_equal_approx(audition.volume_linear, voice.value) and is_equal_approx(narrator.value, original), "试听中的音量没有随角色滑条独立变化"):
		return false
	if not _capture("voice") or not _check_captions(panel, 1):
		return false
	_player.story.command("pause")
	await _settle()
	if not _check(audition.stream_paused and not voice.editable, "暂停试玩时样音或滑条仍在工作"):
		return false
	_player.story.command("resume")
	await _settle()
	if not _check(not audition.stream_paused and voice.editable, "恢复试听失败"):
		return false
	if not (await _click(panel.available_button("voiceSampleStop"), "停止试听")) or not _check(audio._audition == null, "停止后样音未释放"):
		return false
	if not (await _click(sample, "重新试听")) or not (await _click(panel.available_button("nextPage"), "下一页")):
		return false
	var guest := panel.control_for(plan.guest) as HSlider
	if not _check(audio._audition == null and not voice.is_visible_in_tree() and guest.is_visible_in_tree() and panel._inputs[plan.silent].button.disabled, "分页后仍可操作上一页或无样音的角色"):
		return false
	if not _capture("voice-next") or not _check_captions(panel, 2) or not (await _click(panel.available_button("previousPage"), "上一页")):
		return false
	if not (await _click(sample, "返回前试听")) or not (await _navigate("return", "preferences")):
		return false
	if not _check(audio._audition == null and settings == _menu._panel, "返回后没有释放样音或重建了设置页"):
		return false
	return await _navigate("return", "title")


func _key(code: Key) -> void:
	for down: bool in [true, false]:
		var event := InputEventKey.new()
		event.keycode = code
		event.pressed = down
		root.push_input(event, true)
	await _settle()


func _staff() -> bool:
	if not (await _navigate("staff", "staff")):
		return false
	for scroll: ScrollContainer in _menu._panel.find_children("*", "ScrollContainer", true, false):
		var bar := scroll.get_v_scroll_bar()
		if not scroll.is_visible_in_tree() or bar.page <= 0 or bar.max_value <= bar.page:
			continue
		var start := scroll.scroll_vertical
		if not _capture("staff"):
			return false
		await _key(KEY_PAGEDOWN)
		var advanced := scroll.scroll_vertical
		if not _check(advanced > start, "制作人员名单未向下翻页") or not _capture("staff-down"):
			return false
		await _key(KEY_PAGEUP)
		if not _check(scroll.scroll_vertical < advanced, "制作人员名单未向上翻页"):
			return false
		return await _navigate("return", "title")
	return _check(false, "制作人员名单缺少可见的纵向滚动区域")


func _from_dialogue() -> bool:
	if not (await _click(_menu._title.available_button("start"), "开始游戏")):
		return false
	var deadline := Time.get_ticks_msec() + 3500
	while _player.story._waiting != "line" and Time.get_ticks_msec() < deadline:
		await process_frame
	await _settle()
	var story = _player.story
	var line_id: String = story._line.get("id", "")
	var dialogue = _player.stage._dialogue._page
	if not _check(dialogue != null and not line_id.is_empty(), "没有进入自定义对白页"):
		return false
	if not (await _click(dialogue.available_button("voiceSettings"), "对白里的角色音量")):
		return false
	if not _check(_menu.reading_menu() == "voiceSettings", "对白页没有打开角色音量"):
		return false
	await _key(KEY_ESCAPE)
	return _check(_menu.reading_menu().is_empty() and story._waiting == "line" and story._line.id == line_id and dialogue.is_visible_in_tree(), "关闭角色音量未留在原句")


func _scroll_voices(plan: Dictionary) -> bool:
	if not (await _navigate("voiceSettings", "voiceSettings")):
		return false
	var panel = _menu._panel
	var first := panel.control_for(plan.narrator) as HSlider
	var last := panel.control_for(plan.identity) as HSlider
	if not _check(first != null and first.is_visible_in_tree() and last != null and not last.is_visible_in_tree(), "默认名单没有正确裁剪滚动范围"):
		return false
	var original := first.value
	var wheel := InputEventMouseButton.new()
	wheel.button_index = MOUSE_BUTTON_WHEEL_DOWN
	wheel.pressed = true
	wheel.factor = 30
	wheel.position = first.get_global_transform_with_canvas() * (first.size * 0.5)
	wheel.global_position = wheel.position
	root.push_input(wheel, true)
	await _settle()
	if not _check(not first.is_visible_in_tree() and last.is_visible_in_tree(), "滚动名单无法显示末行"):
		return false
	if not (await _click(last, "末行音量", 0.4)) or not (await _click(panel._inputs[plan.sampleButton].button, "末行试听")):
		return false
	var audio = _player._audio
	if not _check(audio._audition != null and is_equal_approx(audio._audition.volume_linear, last.value) and is_equal_approx(first.value, original), "滚动后音量没有作用于末行"):
		return false
	if not _capture("voice-scroll") or not (await _navigate("return", "title")):
		return false
	return _check(audio._audition == null, "关闭独立角色音量页没有停止试听")


func _run() -> void:
	_folder = OS.get_cmdline_user_args()[0].replace("\\", "/").get_base_dir()
	var plan: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(_folder.path_join("system-panels-plan.json")))
	_player = PlayerScene.instantiate()
	root.add_child(_player)
	root.size = Vector2i(1280, 720)
	await _settle()
	_menu = _player.stage._game_menu
	if plan.get("scroll", false):
		if await _scroll_voices(plan):
			print("VNS_SYSTEM_PANELS_ACCEPTED")
			_player.stage.command.emit("stop")
		return
	var opening: Control = _menu._panel
	if not _check(_menu.reading_menu() == "preferences" and _player.story._waiting == "startupMenu", "开场设置没有显示"):
		return
	if not (await _navigate("voiceSettings", "voiceSettings")):
		return
	await _key(KEY_ESCAPE)
	if not _check(_menu._panel == opening and _player.story._startup.current.id == "preflight", "关闭子页提前结束了开场步骤"):
		return
	if not (await _navigate("return", "title")):
		return
	if not _check(_menu.reading_menu() == "title" and _menu._title.available_button("start") != null, "自定义标题未就绪"):
		return
	if not (await _voice_settings(plan)) or not (await _staff()):
		return
	if not _check(_menu._title.available_button("start") != null, "返回标题后开始按钮不可用"):
		return
	if not (await _from_dialogue()):
		return
	print("VNS_SYSTEM_PANELS_ACCEPTED")
	_player.stage.command.emit("stop")
