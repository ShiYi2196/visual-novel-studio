extends SceneTree

const PlayerScene = preload("res://main.tscn")
const Stage = preload("res://stage.gd")
const MotionTest = preload("res://scene_world_motion_test.gd")
const Snapshot = preload("res://story_snapshot.gd")
const GAMEPAD := 7

var _player: Node
var _directory: String
var _ids: Dictionary
var _failed := false
var _beam_changes: Array[bool] = []
var _counter_events: Array = []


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


func _key(code: Key, down: bool, repeated := false) -> void:
	var event := InputEventKey.new()
	event.keycode = code
	event.pressed = down
	event.echo = repeated
	root.push_input(event, true)


func _tap(code: Key) -> void:
	_key(code, true)
	_key(code, false)


func _move(code: Key, seconds: float) -> void:
	_key(code, true)
	_player.story.tick(seconds)
	_key(code, false)


func _axis(axis: JoyAxis, value: float) -> void:
	var event := InputEventJoypadMotion.new()
	event.device = GAMEPAD
	event.axis = axis
	event.axis_value = value
	root.push_input(event, true)


func _dpad(button: JoyButton, down: bool) -> void:
	var event := InputEventJoypadButton.new()
	event.device = GAMEPAD
	event.button_index = button
	event.pressed = down
	root.push_input(event, true)


func _mouse_button(point: Vector2, down: bool, device := 0) -> void:
	var event := InputEventMouseButton.new()
	event.device = device
	event.button_index = MOUSE_BUTTON_LEFT
	event.button_mask = MOUSE_BUTTON_MASK_LEFT if down else 0
	event.pressed = down
	event.position = point
	event.global_position = point
	root.push_input(event, true)


func _mouse_motion(point: Vector2, down := true, device := 0) -> void:
	var event := InputEventMouseMotion.new()
	event.device = device
	event.position = point
	event.global_position = point
	event.button_mask = MOUSE_BUTTON_MASK_LEFT if down else 0
	root.push_input(event, true)


func _touch(index: int, point: Vector2, down: bool) -> void:
	var event := InputEventScreenTouch.new()
	event.index = index
	event.position = point
	event.pressed = down
	root.push_input(event, true)


func _drag(index: int, point: Vector2) -> void:
	var event := InputEventScreenDrag.new()
	event.index = index
	event.position = point
	root.push_input(event, true)


func _shot(label: String) -> void:
	await process_frame
	await process_frame
	await RenderingServer.frame_post_draw
	var image := root.get_texture().get_image()
	if not root.visible or root.mode == Window.MODE_MINIMIZED or image == null or image.is_empty() or image.get_size() != root.size:
		_fail("未取得完整的真实窗口画面：" + label)
		return
	_check(image.save_png(_directory.path_join(label + ".png")) == OK, "截图写入失败：" + label)
	if label in ["joystick", "steering"]:
		var area: Rect2 = _player.stage._scene_joystick.get_global_rect()
		var scale := Vector2(image.get_size()) / root.get_visible_rect().size
		var center := area.get_center()
		var right := center + Vector2.RIGHT * area.size.x * 0.3
		var home_light := image.get_pixelv(Vector2i(center * scale)).get_luminance()
		var difference := home_light - image.get_pixelv(Vector2i(right * scale)).get_luminance()
		_check(difference > 0.25 if label == "joystick" else difference < -0.25, "摇杆手柄未随拖动绘制：" + label)


func _boat(horizontal: float, vertical: float, at_gate := false) -> void:
	var story = _player.story
	var world: Dictionary = story._scene_world.snapshot()
	_check(world.size() == 4 and world.get("sceneId") == story._scene_id, "单船快照字段异常：" + str(world))
	var actual := Vector2(world.get("x", -1), world.get("y", -1))
	var expected := Vector2(horizontal, vertical)
	_check(world.get("playerId") == _ids.player and actual.is_equal_approx(expected),
		"渡船位置应为 %s，实际为 %s" % [expected, world])
	_check(story._variables[_ids.gate] == at_gate, "靠岸参数与位置不符：" + str(world))
	for identity: String in _ids.flags:
		_check(story._variables[identity], "渡船或桅杆的在场组件没有独立生效")
	_check(story._variables[_ids.beam] == false, "经过光束后触发参数没有复位")


func _line(line_id: String) -> void:
	var story = _player.story
	var dialogue = _player.stage._dialogue
	_check(story._waiting == "line" and story._line.get("id") == line_id, "剧情没有停在预期对白：" + line_id)
	_check(dialogue.is_visible_in_tree() and not dialogue._paused and dialogue._can_advance and _player.stage.text_complete(),
		"对白栏应可见、已显示完整且能继续")
	_check(dialogue._body.get_parsed_text() == story._line.get("text"), "对白栏未显示当前台词")


func _intro() -> void:
	var dialogue = _player.stage._dialogue
	_check(_player.story._waiting.is_empty() and dialogue.is_visible_in_tree() and not dialogue._can_advance,
		"开场等待中，对白栏应已显示且锁定推进")
	_check(not _player.stage._scene_joystick.visible, "开场演出期间提前显示了摇杆")
	_key(KEY_RIGHT, true)
	_player.story.tick(0.125)
	_boat(180, 240)
	_player.story.tick(0.125)
	_player.story.tick(0.125)
	_key(KEY_RIGHT, false)
	_line(_ids.first)
	_boat(180, 240)


func _pause_and_reading() -> void:
	_move(KEY_A, 0.125)
	_move(KEY_S, 0.125)
	_boat(140, 280)
	_check(_player.story._reading.mode.is_empty(), "A 或 S 误触自动或快进")
	_move(KEY_UP, 0.125)
	_move(KEY_RIGHT, 0.125)
	_boat(180, 240)
	for toggle: Key in [KEY_F6, KEY_L]:
		_key(KEY_D, true)
		_player.story.tick(0.125)
		_boat(220, 240)
		_tap(toggle)
		_check(paused and _player.stage._dialogue._paused, "暂停或回顾没有锁定对白栏")
		_player.story.tick(0.5)
		_boat(220, 240)
		_tap(toggle)
		_key(KEY_D, true, true)
		_player.story.tick(0.5)
		_key(KEY_D, false)
		_line(_ids.first)
		_boat(220, 240)
		_move(KEY_A, 0.125)
		_boat(180, 240)
	for action: String in ["auto", "skip"]:
		_check(_player.stage.reading_command(action) and _player.story._reading.mode == action, "编辑器未切换阅读模式：" + action)
		_move(KEY_W, 0.04)
		_boat(180, 240)
		_check(_player.stage.reading_command(action) and _player.story._reading.mode.is_empty(), "编辑器未关闭阅读模式：" + action)


func _focus(window: Window) -> void:
	window.grab_focus()
	for frame in 60:
		await process_frame
		if window.has_focus():
			return
	_fail("窗口未获得焦点：" + window.title)


func _focus_change() -> void:
	_key(KEY_LEFT, true)
	var was_embedded := root.gui_embed_subwindows
	root.gui_embed_subwindows = false
	var other := Window.new()
	other.title = "场景移动 · 焦点切换验收"
	other.visible = false
	root.add_child(other)
	other.popup_centered(Vector2i(320, 120))
	await _focus(other)
	_check(not root.has_focus(), "没有将焦点切换到隔离窗口")
	_check(not _player.stage._scene_joystick.visible, "游戏窗口失焦后仍显示场景摇杆")
	_player.story.tick(0.5)
	_boat(180, 240)
	other.hide()
	other.queue_free()
	await _focus(root)
	root.gui_embed_subwindows = was_embedded
	_player.story.tick(0.5)
	_key(KEY_LEFT, false)
	_boat(180, 240)


func _gamepad() -> void:
	var story = _player.story
	_axis(JOY_AXIS_LEFT_X, 0.1)
	story.tick(0.125)
	_boat(180, 240)
	_axis(JOY_AXIS_LEFT_X, 1.0)
	story.tick(0.125)
	_boat(220, 240)
	_axis(JOY_AXIS_LEFT_X, 0.0)
	_axis(JOY_AXIS_LEFT_Y, -1.0)
	story.tick(0.125)
	_boat(220, 200)
	Input.joy_connection_changed.emit(GAMEPAD, false)
	story.tick(0.125)
	_boat(220, 200)
	_dpad(JOY_BUTTON_DPAD_LEFT, true)
	story.tick(0.125)
	_dpad(JOY_BUTTON_DPAD_LEFT, false)
	_boat(180, 200)
	_dpad(JOY_BUTTON_DPAD_DOWN, true)
	story.tick(0.125)
	_dpad(JOY_BUTTON_DPAD_DOWN, false)
	story.tick(0.125)
	_boat(180, 240)
	_line(_ids.first)


func _steer(center: Vector2, reach: float) -> void:
	var story = _player.story
	var right := center + Vector2.RIGHT * reach
	var body: Rect2 = _player.stage._dialogue._body.get_global_rect()
	_mouse_motion(center, false)
	var joystick: Control = _player.stage._scene_joystick
	_check(root.gui_get_hovered_control() == joystick, "摇杆中心 %s 实际命中 %s，范围 %s，可见 %s" % [center, root.gui_get_hovered_control(), joystick.get_global_rect(), joystick.is_visible_in_tree()])
	if _failed:
		return
	_mouse_button(center, true)
	story.tick(0.125)
	_boat(180, 240)
	_mouse_motion(right)
	await _shot("steering")
	story.tick(0.125)
	_boat(220, 240)
	_mouse_motion(center + Vector2.UP * reach)
	story.tick(0.125)
	_boat(220, 200)
	_mouse_button(body.get_center(), false)
	story.tick(0.125)
	_boat(220, 200)
	_line(_ids.first)
	_mouse_button(center, true, InputEvent.DEVICE_ID_EMULATION)
	_touch(2, center, true)
	_drag(2, center + Vector2.DOWN * reach)
	_mouse_button(center, false, InputEvent.DEVICE_ID_EMULATION)
	_touch(3, center, true)
	_drag(3, right)
	_touch(3, right, false)
	story.tick(0.125)
	_boat(220, 240)
	_drag(2, center + Vector2.LEFT * reach)
	story.tick(0.125)
	_boat(180, 240)
	_touch(2, body.get_center(), false)
	story.tick(0.125)
	_boat(180, 240)
	_line(_ids.first)
	var nudge := Vector2.RIGHT * reach * 0.25
	_touch(2, center + nudge, true)
	story.tick(0.125)
	var partial := float(story._scene_world.snapshot().get("x", -1))
	_check(partial > 180.0 and partial < 220.0, "轻推摇杆没有产生低于全速的移动")
	_drag(2, center)
	story.tick(0.125)
	_boat(partial, 240)
	_drag(2, center - nudge)
	story.tick(0.125)
	_touch(2, center, false)
	_boat(180, 240)
	_line(_ids.first)


func _interrupt_controls(center: Vector2, right: Vector2) -> void:
	var story = _player.story
	var joystick: Control = _player.stage._scene_joystick
	var inside := center.lerp(right, 0.6)
	for toggle: Key in [KEY_F6, KEY_L, KEY_ESCAPE]:
		_mouse_button(center, true, InputEvent.DEVICE_ID_EMULATION)
		_touch(1, center, true)
		_drag(1, right)
		_dpad(JOY_BUTTON_DPAD_UP, true)
		_tap(toggle)
		_check(paused and not joystick.visible, "暂停、回顾或打开菜单时摇杆没有隐藏")
		if toggle == KEY_ESCAPE:
			_check(_player.stage._game_menu.browsing() and story._open_panel == "preferences", "Esc 没有打开设置菜单")
		_axis(JOY_AXIS_LEFT_X, 1.0)
		story.tick(0.125)
		_boat(180, 240)
		_tap(toggle)
		_check(not paused and not _player.stage._game_menu.visible and joystick.is_visible_in_tree(), "恢复阅读后摇杆没有重新显示")
		_drag(1, inside)
		_mouse_motion(inside, true, InputEvent.DEVICE_ID_EMULATION)
		story.tick(0.125)
		_boat(180, 240)
		_touch(1, inside, false)
		_mouse_button(inside, false, InputEvent.DEVICE_ID_EMULATION)
		_dpad(JOY_BUTTON_DPAD_UP, false)
		_axis(JOY_AXIS_LEFT_X, 0.0)
		_line(_ids.first)
	_mouse_button(center, true)
	_mouse_motion(right)
	_tap(KEY_ESCAPE)
	_check(_player.stage._game_menu.browsing() and not joystick.visible, "鼠标拖动时无法打开菜单")
	_tap(KEY_ESCAPE)
	_mouse_motion(inside)
	story.tick(0.125)
	_mouse_button(inside, false)
	_boat(180, 240)
	_line(_ids.first)
	_touch(1, center, true)
	_drag(1, right)
	await _focus_change()
	_drag(1, right)
	story.tick(0.125)
	_touch(1, right, false)
	_boat(180, 240)
	_touch(1, center, true)
	_drag(1, right)
	_tap(KEY_SPACE)
	_drag(1, right)
	story.tick(0.125)
	_touch(1, right, false)
	_line(_ids.second)
	_boat(180, 240)
	_mouse_button(center, true)
	_mouse_motion(right)
	_tap(KEY_BACKSPACE)
	_mouse_motion(right)
	story.tick(0.125)
	_mouse_button(right, false)
	_line(_ids.first)
	_boat(180, 240)


func _canvas_joystick() -> void:
	var surface := SubViewport.new()
	surface.size = root.size
	root.add_child(surface)
	var stage := Stage.new()
	surface.add_child(stage)
	stage.setup(_player.story._book, true)
	var world := Stage.SceneWorld.new()
	world.setup(_player.story._book)
	world.enter(_player.story._scene_id)
	world.set_enabled(true)
	stage.bind_scene_world(world)
	stage.say(_player.story._line, true)
	stage.notification(Node.NOTIFICATION_WM_WINDOW_FOCUS_OUT)
	_check(not world.can_control() and stage._scene_joystick.is_visible_in_tree(), "离屏画布失焦时应绘制摇杆并禁用实际输入")
	world.set_enabled(false)
	stage.set_reading("", "line", false, false)
	_check(not stage._scene_joystick.visible, "禁止移动时离屏画布仍显示摇杆")
	surface.free()


func _controls() -> void:
	_canvas_joystick()
	var story = _player.story
	var joystick: Control = _player.stage._scene_joystick
	var area := joystick.get_global_rect()
	var frame: Rect2 = _player.stage._frame.get_global_rect()
	var dialogue: Rect2 = _player.stage._dialogue.get_global_rect()
	_check(joystick.is_visible_in_tree() and frame.encloses(area) and area.end.x < frame.get_center().x
		and area.end.y < dialogue.position.y and area.size.x >= frame.size.y * 0.18, "小屏摇杆应在画面左侧、对白框上方且方便触摸")
	if _failed:
		return
	await _shot("joystick")
	_gamepad()
	var center := joystick.get_global_transform_with_canvas() * (joystick.size * 0.5)
	var reach := joystick.get_global_rect().size.x * 0.6
	var right := center + Vector2.RIGHT * reach
	await _steer(center, reach)
	if _failed:
		return
	await _interrupt_controls(center, right)
	_touch(0, center, true)
	_drag(0, right)
	story.tick(2.0)
	_touch(0, right, false)
	_boat(676, 240, true)
	_line(_ids.first)
	var body: Control = _player.stage._dialogue._body
	var point := body.get_global_rect().get_center()
	_mouse_motion(point, false)
	_check(root.gui_get_hovered_control() == body, "摇杆抢占了对白区域的鼠标输入")
	_mouse_button(point, true)
	_mouse_button(point, false)
	_line(_ids.second)
	_touch(0, center, true)
	_drag(0, right)
	_tap(KEY_SPACE)
	story.tick(0.5)
	_touch(0, right, false)
	_check(story._scene_id == _ids.harbor and not joystick.visible, "进入普通剧情后仍有摇杆或抬手误推进")
	_tap(KEY_SPACE)
	story.tick(0.125)
	_check(joystick.is_visible_in_tree(), "返回可移动场景后没有恢复摇杆")
	_boat(180, 240)


func _watch_beam(identity: String) -> void:
	if identity == _ids.beam:
		_beam_changes.append(_player.story._variables[identity])


func _save() -> void:
	var story = _player.story
	for problem: String in MotionTest.new().run(story._book, story._scene_id, _ids):
		_fail(problem)
	if _failed:
		return
	await _shot("start")
	_pause_and_reading()
	await _focus_change()
	story._state.variable_changed.connect(_watch_beam)
	_move(KEY_RIGHT, 1.0)
	story._state.variable_changed.disconnect(_watch_beam)
	_boat(500, 240)
	_check(_beam_changes == [true, false], "高速穿越光束没有按顺序写入故事参数")
	_tap(KEY_SPACE)
	_line(_ids.second)
	_boat(500, 240)
	_move(KEY_D, 3.0)
	_boat(676, 240, true)
	await _shot("wall")
	var history: Array = story._snapshots.for_save(story).duplicate(true)
	if history.is_empty() or not history[-1].has("world") or not Snapshot.valid_history(story._book, history):
		_fail("存档没有记录有效的场景物体状态")
		return
	history[-1].world.x = 704.0
	_check(not Snapshot.valid_history(story._book, history), "存档允许把渡船恢复到闸门内部")
	_tap(KEY_F2)
	_check(story.save_error.is_empty() and story._quick_save.notice.contains("已快存"), "快存没有完成")
	_key(KEY_LEFT, true)
	story.tick(0.75)
	_boat(436, 240)
	_tap(KEY_F3)
	story.tick(0.5)
	_key(KEY_LEFT, false)
	_line(_ids.second)
	_boat(676, 240, true)


func _load() -> void:
	var story = _player.story
	_tap(KEY_F3)
	_line(_ids.second)
	_boat(676, 240, true)
	await _shot("loaded")
	_tap(KEY_SPACE)
	_check(story._node_id == _ids.success and story._scene_id == _ids.harbor, "读档后没有进入已靠岸分支")
	_check(story._scene_world.snapshot().is_empty() and not story._variables[_ids.gate], "切场景残留物体或触发状态")
	for identity: String in _ids.flags:
		_check(not story._variables[identity], "切场景后仍有场景对象的在场组件未退出")
	_check(_player.stage._transition.visible, "没有进入场景溶解过渡")
	await _shot("leaving")
	story.tick(0.5)
	await _shot("empty")
	_tap(KEY_A)
	_check(story._reading.mode == "auto", "空场景未恢复 A 自动阅读")
	_tap(KEY_A)
	_tap(KEY_S)
	_check(story._reading.mode == "skip", "空场景未恢复 S 快进")
	_tap(KEY_S)
	_tap(KEY_SPACE)
	_check(story._node_id == _ids.returnToDock, "没有返回原场景")
	_boat(180, 240)
	await _shot("reset")
	_tap(KEY_BACKSPACE)
	_check(story._node_id == _ids.success and story._scene_world.snapshot().is_empty(), "回退到空场景没有清除物体")
	story.tick(0.5)
	_tap(KEY_BACKSPACE)
	_line(_ids.second)
	_boat(676, 240, true)
	_move(KEY_LEFT, 0.75)
	_boat(436, 240)
	_tap(KEY_SPACE)
	_check(story._node_id == _ids.failure, "离开触发区仍然进入了已靠岸分支")
	_boat(436, 240)
	await _shot("outside")


func _movers(player: Vector2, partner: Vector2) -> void:
	var story = _player.story
	var world: Dictionary = story._scene_world.snapshot()
	var movers: Array = world.get("movers", [])
	var primary := Vector2(world.get("x", -1), world.get("y", -1))
	_check(world.size() == 5 and world.get("sceneId") == story._scene_id and world.get("playerId") == _ids.player
		and primary.is_equal_approx(player), "双船快照的首个对象或位置错误：" + str(world))
	if movers.size() != 2:
		_fail("双船快照应包含两艘船：" + str(world))
		return
	var identities := [_ids.player, _ids.partner]
	var positions := [player, partner]
	for index in movers.size():
		var mover: Dictionary = movers[index]
		var position := Vector2(mover.get("x", -1), mover.get("y", -1))
		_check(mover.size() == 3 and mover.get("id") == identities[index] and position.is_equal_approx(positions[index]),
			"双船应按作品顺序位于 %s，实际为 %s" % [positions, movers])


func _zone(occupied: bool, entries: int, departures: int) -> void:
	var values: Dictionary = _player.story._variables
	var actual := [values.get(_ids.occupied), values.get(_ids.entries), values.get(_ids.departures)]
	_check(actual[0] == occupied and actual[1] == entries and actual[2] == departures,
		"会合区开关、进入和离开次数应为 %s，实际为 %s" % [[occupied, entries, departures], actual])


func _meeting() -> void:
	_line(_ids.second)
	_movers(Vector2(560, 220), Vector2(640, 300))
	_zone(true, 2, 1)


func _watch_counter(identity: String) -> void:
	if identity == _ids.entries or identity == _ids.departures:
		_counter_events.append([identity, _player.story._variables[_ids.occupied]])


func _restore_meeting(code: Key) -> void:
	var story = _player.story
	_counter_events.clear()
	story._state.variable_changed.connect(_watch_counter)
	_tap(code)
	story.tick(0.125)
	story._state.variable_changed.disconnect(_watch_counter)
	_check(_counter_events.is_empty(), "读档或回退时重复执行了触发蓝图：" + str(_counter_events))
	_meeting()


func _mover_history() -> void:
	var story = _player.story
	var history: Array = story._snapshots.for_save(story).duplicate(true)
	if not Snapshot.valid_history(story._book, history) or history[-1].get("world") != story._scene_world.snapshot():
		_fail("快存未完整记录双船的位置")
		return
	var saved: Dictionary = history[-1].world
	var player: Dictionary = saved.movers[0]
	var partner: Dictionary = saved.movers[1]
	for damage: Dictionary in [
		{"x": saved.x + 1.0},
		{"movers": [player]},
		{"movers": [player, player]},
		{"movers": [partner, player]},
		{"movers": [player, partner.merged({"x": 1020.0}, true)]},
	]:
		history[-1].world = saved.merged(damage, true)
		_check(not Snapshot.valid_history(story._book, history), "接受了损坏的双船快照：" + str(damage))


func _movers_save() -> void:
	var story = _player.story
	await _shot("movers-spawn")
	_key(KEY_A, true)
	_move(KEY_UP, 0.5)
	_key(KEY_A, false)
	_movers(Vector2(520, 300), Vector2(800, 300))
	_zone(true, 1, 0)
	_move(KEY_A, 0.25)
	_movers(Vector2(480, 300), Vector2(800, 300))
	_zone(false, 1, 1)
	_move(KEY_RIGHT, 2.0)
	_movers(Vector2(480, 300), Vector2(960, 300))
	await _shot("movers-rock")
	_move(KEY_W, 0.5)
	_move(KEY_D, 0.25)
	_movers(Vector2(520, 220), Vector2(960, 300))
	_zone(false, 1, 1)
	_move(KEY_D, 0.25)
	_movers(Vector2(560, 220), Vector2(960, 300))
	_zone(true, 2, 1)
	_move(KEY_LEFT, 2.0)
	_movers(Vector2(560, 220), Vector2(640, 300))
	_zone(true, 2, 1)
	_tap(KEY_SPACE)
	_meeting()
	if _failed:
		return
	_mover_history()
	_tap(KEY_F2)
	_check(story.save_error.is_empty() and story._quick_save.notice.contains("已快存"), "双船快存没有完成")
	await _shot("movers-saved")
	_move(KEY_A, 1.0)
	_movers(Vector2(400, 220), Vector2(640, 300))
	_zone(true, 2, 1)
	_move(KEY_RIGHT, 1.0)
	_movers(Vector2(400, 220), Vector2(800, 300))
	_zone(false, 2, 2)
	_move(KEY_S, 0.5)
	_movers(Vector2(400, 300), Vector2(800, 300))
	_check(story._reading.mode.is_empty(), "双船移动误触了阅读快捷键")
	story._state.variable_changed.connect(_watch_counter)
	_key(KEY_D, true)
	_move(KEY_LEFT, 2.5)
	_key(KEY_D, false)
	story._state.variable_changed.disconnect(_watch_counter)
	_movers(Vector2(800, 300), Vector2(400, 300))
	_zone(false, 3, 3)
	_check(_counter_events == [[_ids.entries, true], [_ids.departures, false]],
		"双船同帧交错穿越应依次触发一次进入、一次离开：" + str(_counter_events))
	_key(KEY_RIGHT, true)
	_restore_meeting(KEY_F3)
	_key(KEY_RIGHT, false)


func _movers_load() -> void:
	var story = _player.story
	_restore_meeting(KEY_F3)
	await _shot("movers-loaded")
	_tap(KEY_SPACE)
	story.tick(0.5)
	_line(_ids.landed)
	_check(story._scene_id == _ids.shore and story._scene_world.snapshot().is_empty(), "登岸后仍有船只在场")
	_zone(false, 2, 2)
	_restore_meeting(KEY_BACKSPACE)
	await _shot("movers-back")
	_move(KEY_RIGHT, 1.0)
	_movers(Vector2(560, 220), Vector2(800, 300))
	_zone(true, 2, 1)
	_move(KEY_A, 1.0)
	_movers(Vector2(400, 220), Vector2(800, 300))
	_zone(false, 2, 2)
	_move(KEY_LEFT, 1.0)
	_movers(Vector2(400, 220), Vector2(640, 300))
	_zone(true, 3, 2)
	_move(KEY_RIGHT, 1.0)
	_movers(Vector2(400, 220), Vector2(800, 300))
	_zone(false, 3, 3)


func _run() -> void:
	var args := OS.get_cmdline_user_args()
	var mode := OS.get_environment("VNS_SCENE_WORLD_MODE")
	var multiple := mode in ["moversSave", "moversLoad"]
	if args.size() != 1 or (not multiple and mode not in ["save", "load", "controls"]) or DisplayServer.get_name() == "headless":
		_fail("场景物体验收需要真实窗口和隔离的剧情文件")
		return
	_directory = args[0].replace("\\", "/").get_base_dir()
	var profile := _directory.get_base_dir().path_join("profile")
	var user_dir := ProjectSettings.globalize_path("user://").replace("\\", "/")
	if OS.get_environment("APPDATA").replace("\\", "/") != profile or not user_dir.begins_with(profile + "/"):
		_fail("试玩数据未隔离到本轮验收目录")
		return
	_ids = JSON.parse_string(FileAccess.get_file_as_string(_directory.path_join("scene-world-ids.json")))
	root.gui_embed_subwindows = true
	_player = PlayerScene.instantiate()
	_player.story.failed.connect(_fail)
	_player._audio.failed.connect(_fail)
	root.add_child(_player)
	_player.set_process(false)
	if mode == "controls":
		root.size = Vector2i(640, 360)
	await _focus(root)
	await RenderingServer.frame_post_draw
	_check(root.visible and root.has_focus(), "真实试玩窗口未获得焦点")
	if multiple:
		_player.story.tick(0.125)
		_line(_ids.first)
		_movers(Vector2(600, 300), Vector2(800, 380))
		_zone(true, 1, 0)
		_check(not _player.stage._scene_joystick.visible, "双船场景禁用触控后仍显示摇杆")
	else:
		_intro()
		var expected := mode == "controls" or DisplayServer.is_touchscreen_available()
		_check(_player.stage._scene_joystick.is_visible_in_tree() == expected, "屏幕摇杆显示模式与设备不符")
	if _failed:
		return
	match mode:
		"controls": await _controls()
		"save": await _save()
		"load": await _load()
		"moversSave": await _movers_save()
		"moversLoad": await _movers_load()
	if not _failed:
		print("VNS_SCENE_WORLD_ACCEPTED ", mode)
		_player.stage.command.emit("stop")
