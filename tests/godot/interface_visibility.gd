extends SceneTree

const PlayerScene = preload("res://main.tscn")
const Snapshot = preload("res://story_snapshot.gd")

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


func _click(point: Vector2) -> void:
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


func _shot(label: String) -> Image:
	var image := root.get_texture().get_image()
	if not root.visible or root.mode == Window.MODE_MINIMIZED or image == null or image.is_empty():
		_fail("窗口不可见或截图为空 " + label)
		return null
	if image.save_png(_directory.path_join("interface-" + label + ".png")) != OK:
		_fail("无法保存截图 " + label)
	return image


func _check_pixels(hidden: Image, restored: Image, control: Control, label: String) -> void:
	var area := control.get_global_rect()
	var view := root.get_visible_rect()
	if not area.has_area() or not view.encloses(area) or hidden.get_size() != restored.get_size():
		_fail(label + " 越界或显隐前后的窗口尺寸不一致")
		return
	var scale := Vector2(hidden.get_size()) / view.size
	var changed := 0
	for row in range(1, 5):
		for column in range(1, 10):
			var point := Vector2i((area.position + area.size * Vector2(column / 10.0, row / 5.0)) * scale)
			var sea := hidden.get_pixelv(point)
			if sea.b > 0.5 and absf(sea.b - restored.get_pixelv(point).b) > 0.15:
				changed += 1
	if changed < 18:
		_fail(label + " 显隐截图中缺少海面与界面的明暗变化")


func _interface(author_visible: bool, manual_hidden: bool = false) -> void:
	var story = _player.story
	var stage = _player.stage
	var position: String = story._line.get("id", story._node_id)
	var shown := author_visible and not manual_hidden
	if story._state.interface_visible != author_visible or stage._hidden != manual_hidden:
		_fail("%s 作者开关或手动隐藏错误，实际 %s / %s" % [position, story._state.interface_visible, stage._hidden])
	if stage._dialogue.visible != shown or stage._dialogue._body.is_visible_in_tree() != shown:
		_fail("%s 对白可见性应为 %s" % [position, shown])
	var hud: Control = stage._hud
	if hud == null or hud.visible != shown or hud.is_visible_in_tree() != shown:
		_fail("%s 潮位 HUD 可见性应为 %s" % [position, shown])
		return
	var labels := hud.find_children("*", "Label", true, false)
	var caption: Label = labels.front() if labels.size() == 1 else null
	if caption == null or caption.is_visible_in_tree() != shown or caption.text != "潮位　低潮":
		_fail(position + " 潮位文字或实际可见性错误")
	if shown:
		var body: RichTextLabel = stage._dialogue._body
		if not stage.text_complete() or body.get_parsed_text().is_empty() or body.get_parsed_text() != story._line.get("text"):
			_fail(position + " 恢复的对白与当前句不一致")


func _line(line_id: String, author_visible: bool, manual_hidden := false, remaining := 0.0) -> void:
	var story = _player.story
	var waiting := "" if remaining > 0.0 else "line"
	if (story._line.get("id") != line_id or story._waiting != waiting
			or not is_equal_approx(story._remaining, remaining) or _player.stage._menu.visible):
		_fail("应停在 %s，实际 %s / %s，剩余等待 %s 秒" % [line_id, story._line.get("id"), story._waiting, story._remaining])
		return
	_interface(author_visible, manual_hidden)


func _choice() -> void:
	await _settle()
	var story = _player.story
	var menu = _player.stage._menu
	if story._node_id != "route" or story._waiting != "choice" or not menu.is_visible_in_tree() or menu._options.size() != 2:
		_fail("隐藏界面时未显示两个航道选项")
		return
	_interface(false)
	for index in menu._options.size():
		var button: Button = menu._options[index]
		var bounds := button.get_global_rect()
		var caption: String = story._book.nodes.route.choices[index].text
		if (button.disabled or not button.is_visible_in_tree() or not button.text.ends_with(caption)
				or not bounds.has_area() or not root.get_visible_rect().encloses(bounds)):
			_fail("选项不可见或不可用 " + caption)


func _check_saved_visibility() -> void:
	var story = _player.story
	var points: Array = story._snapshots.for_save(story).duplicate(true)
	if points.is_empty() or points[-1].get("interfaceVisible", true) != false or not Snapshot.valid_history(story._book, points):
		_fail("隐藏界面的进度没有正确保存")
		return
	points[-1].interfaceVisible = "false"
	if Snapshot.valid_history(story._book, points):
		_fail("界面显隐字段损坏时应拒绝载入")
	for point in points:
		point.erase("interfaceVisible")
	if not Snapshot.valid_history(story._book, points):
		_fail("应能读取没有界面显隐字段的旧进度")


func _save() -> void:
	_key(KEY_H)
	await _settle()
	_line("light", true, true)
	_key(KEY_H)
	await _settle()
	_line("light", true)
	_key(KEY_SPACE)
	await _settle()
	_line("wave", true, false, 0.25)
	_player.story.tick(0.25)
	_line("wave", false, false, 0.5)
	_player.story.tick(0.25)
	await _settle()
	_line("wave", false, false, 0.25)
	var hidden := _shot("hidden")
	_player.story.tick(0.25)
	await _settle()
	_line("wave", true)
	var restored := _shot("restored")
	if _failed:
		return
	_check_pixels(hidden, restored, _player.stage._dialogue, "对白")
	_check_pixels(hidden, restored, _player.stage._hud._items[0].node, "潮位 HUD")
	_key(KEY_SPACE)
	_line("fog", false)
	_key(KEY_H)
	await _settle()
	_line("fog", false)
	_key(KEY_SPACE)
	await _settle()
	_line("channel", false)
	_check_saved_visibility()
	_key(KEY_F2)
	_line("channel", false)
	if not _player.story.save_error.is_empty() or not _player.story._quick_save.notice.contains("已快存"):
		_fail("F2 未保存跨句隐藏状态 " + _player.story._quick_save.notice)


func _manual_during_wait() -> void:
	_key(KEY_BACKSPACE)
	_line("light", true)
	_key(KEY_SPACE)
	_line("wave", true, false, 0.25)
	_key(KEY_H)
	_line("wave", true, true, 0.25)
	_player.story.tick(0.25)
	_line("wave", false, true, 0.5)
	_player.story.tick(0.5)
	await _settle()
	_line("wave", true, true)
	_key(KEY_H)
	_line("wave", true)


func _load() -> void:
	_key(KEY_F3)
	await _settle()
	_line("channel", false)
	_key(KEY_BACKSPACE)
	_line("fog", false)
	_key(KEY_BACKSPACE)
	_line("wave", true)
	await _manual_during_wait()
	_key(KEY_SPACE)
	_line("fog", false)
	_key(KEY_SPACE)
	_line("channel", false)
	_key(KEY_SPACE)
	await _choice()
	if _failed:
		return
	_shot("choice")
	_click(_player.stage._menu._options[1].get_global_rect().get_center())
	await _settle()
	_line("tower_fog", false)
	_key(KEY_SPACE)
	_line("tower_light", true)
	_key(KEY_BACKSPACE)
	_line("tower_fog", false)
	_key(KEY_BACKSPACE)
	await _choice()
	_key(KEY_1)
	_line("pier_light", true)
	_key(KEY_H)
	_line("pier_light", true, true)
	_key(KEY_F2)
	_line("pier_light", true, true)
	_key(KEY_BACKSPACE)
	await _choice()
	_key(KEY_F3)
	await _settle()
	_line("pier_light", true)


func _run() -> void:
	var args := OS.get_cmdline_user_args()
	var mode := OS.get_environment("VNS_INTERFACE_MODE")
	var profile := OS.get_environment("APPDATA").replace("\\", "/")
	var user_dir := ProjectSettings.globalize_path("user://").replace("\\", "/")
	if args.size() != 1 or mode not in ["save", "load"] or DisplayServer.get_name() == "headless":
		_fail("界面显隐验收需要真实 Godot 窗口和隔离剧情文件")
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
	if not _player.story._state.get("interface_visible") is bool:
		_fail("剧情状态缺少作者显隐开关 interface_visible")
		return
	_line("light", true)
	if _failed:
		return
	if mode == "save":
		await _save()
	else:
		await _load()
	if not _failed:
		print("VNS_INTERFACE_ACCEPTED ", mode)
		_player.stage.command.emit("stop")
