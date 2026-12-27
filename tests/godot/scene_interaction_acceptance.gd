extends SceneTree

const PlayerScene = preload("res://main.tscn")
const CANVAS := Vector2(1280, 720)
const SPAWN := Vector2(600, 220)
const MOVED := Vector2(760, 220)

var _player: Node
var _directory: String
var _fixture: Dictionary
var _failed := false


func _initialize() -> void:
	_run.call_deferred()


func _fail(message: String) -> void:
	if not _failed:
		_failed = true
		push_error(message)
		quit(1)


func _check(valid: bool, message: String) -> void:
	if not valid:
		_fail(message)


func _key(code: Key, down: bool) -> void:
	var event := InputEventKey.new()
	event.keycode = code
	event.pressed = down
	root.push_input(event, true)


func _tap(code: Key) -> void:
	_key(code, true)
	_key(code, false)


func _point(position: Vector2) -> Vector2:
	var overlay: Control = _player.stage._interaction
	return overlay.get_global_transform_with_canvas() * (overlay.size * position / CANVAS)


func _click(position: Vector2) -> void:
	var point := _point(position)
	var motion := InputEventMouseMotion.new()
	motion.position = point
	motion.global_position = point
	root.push_input(motion, true)
	for down: bool in [true, false]:
		var event := InputEventMouseButton.new()
		event.position = point
		event.global_position = point
		event.button_index = MOUSE_BUTTON_LEFT
		event.button_mask = MOUSE_BUTTON_MASK_LEFT if down else 0
		event.pressed = down
		root.push_input(event, true)


func _area() -> void:
	var story = _player.story
	var overlay: Control = _player.stage._interaction
	_check(story._node_id == _fixture.interaction and story._waiting == "interaction" and overlay.is_visible_in_tree(), "未进入船帆互动")
	if _failed:
		return
	var areas: Array[Rect2] = overlay._areas
	_check(areas.size() == 1 and overlay._hotspots[0].id == _fixture.hotspot, "热区未绑定到斜帆")
	if _failed:
		return
	var span := 120.0 / sqrt(2.0)
	var scale := CANVAS / overlay.size
	var center := areas[0].get_center() * scale
	var extent := areas[0].size * scale
	_check(center.distance_to(MOVED) < 0.05 and extent.distance_to(Vector2.ONE * span) < 0.05,
		"斜帆位置或父级旋转与缩放不匹配：中心 %s，尺寸 %s" % [center, extent])
	if not _failed:
		print("VNS_SCENE_INTERACTION_AREA ", JSON.stringify({"center": [center.x, center.y], "extent": [extent.x, extent.y]}))


func _shot(label: String) -> void:
	await process_frame
	await process_frame
	await RenderingServer.frame_post_draw
	var image := root.get_texture().get_image()
	if not root.visible or not root.has_focus() or root.mode == Window.MODE_MINIMIZED or image == null or image.is_empty() or image.get_size() != root.size:
		_fail("没有得到前台试玩的完整帧：" + label)
		return
	_check(image.save_png(_directory.path_join(label + ".png")) == OK, "没有写出截图：" + label)


func _run() -> void:
	var args := OS.get_cmdline_user_args()
	var mode := OS.get_environment("VNS_SCENE_INTERACTION_MODE")
	if args.size() != 1 or mode not in ["save", "load"] or DisplayServer.get_name() == "headless":
		_fail("场景互动验收需要真实窗口和隔离剧本")
		return
	_directory = args[0].replace("\\", "/").get_base_dir()
	var profile := _directory.get_base_dir().path_join("profile")
	var user_dir := ProjectSettings.globalize_path("user://").replace("\\", "/")
	if OS.get_environment("APPDATA").replace("\\", "/") != profile or not user_dir.begins_with(profile + "/"):
		_fail("试玩配置未隔离到验收目录")
		return
	_fixture = JSON.parse_string(FileAccess.get_file_as_string(_directory.path_join("interaction-ids.json")))
	_player = PlayerScene.instantiate()
	_player.story.failed.connect(_fail)
	_player._audio.failed.connect(_fail)
	root.add_child(_player)
	_player.set_process(false)
	root.grab_focus()
	for frame in 60:
		await process_frame
		if root.has_focus():
			break
	_check(root.visible and root.has_focus(), "真实试玩窗口未获得焦点")
	if _failed:
		return
	var story = _player.story
	story.tick(0.125)
	_check(story._line.get("id") == _fixture.first and story._waiting == "line", "未到达移动对白")
	if _failed:
		return
	if mode == "save":
		await _shot("01-spawn")
		_key(KEY_D, true)
		story.tick(1.0)
		_key(KEY_D, false)
		_tap(KEY_SPACE)
	else:
		_tap(KEY_F3)
		_check(_player.stage._toolbar._notice.text.contains("已读取快存"), "冷启动未读取快存")
	_area()
	if _failed:
		return
	_click(SPAWN)
	story.tick(0.0)
	_check(story._waiting == "interaction", "帆移动后旧中心仍触发剧情")
	if mode == "save":
		_tap(KEY_F2)
		_check(story.save_error.is_empty() and story._quick_save.notice.contains("已快存"), "在互动舞台快存失败")
	if _failed:
		return
	await _shot("02-moved" if mode == "save" else "03-loaded")
	_click(MOVED)
	story.tick(0.125)
	_check(story._node_id == _fixture.reply and story._line.get("id") == _fixture.mark, "点击移动后的斜帆未进入预期剧情")
	if _failed:
		return
	if mode == "load":
		await _shot("04-clicked")
	if not _failed:
		print("VNS_SCENE_INTERACTION_ACCEPTED ", mode)
		_player.stage.command.emit("stop")
