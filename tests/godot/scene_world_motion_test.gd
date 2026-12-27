extends MainLoop

const SceneWorld = preload("res://scene_world.gd")
const SceneLayer = preload("res://scene_world_layer.gd")
const PLAYER := {"id": "boat", "speed": 100, "x": 400, "y": 300, "width": 20, "height": 20, "collision": "none"}
const INPUT_BOOK := {
	"width": 800, "height": 600,
	"sceneObjects": {
		"normal": [PLAYER], "arrows": [PLAYER], "custom": [PLAYER],
		"dock": [PLAYER,
			{"collision": "trigger", "triggerVariableId": "beam", "worldX": 450, "worldY": 300, "width": 2, "height": 80, "speed": 0},
			{"collision": "solid", "worldX": 540, "worldY": 300, "width": 20, "height": 80, "speed": 0},
		],
	},
	"sceneInput": {
		"arrows": {"keyboard": "arrows", "gamepad": false, "pointer": "off"},
		"custom": {"keyboard": "custom", "keys": ["J", "L", "I", "K"], "gamepad": true, "pointer": "always"},
		"dock": {"keyboard": "wasd", "gamepad": true, "pointer": "always"},
	},
}

var _world := SceneWorld.new()
var _errors: Array[String] = []


func _initialize() -> void:
	_input_cases()
	_exploration_exits()
	for problem in _errors:
		push_error(problem)
	print("场景移动输入失败数 ", _errors.size())


func _process(_delta: float) -> bool:
	return true


func _check(valid: bool, message: String) -> void:
	if not valid:
		_errors.append(message)


func _key(code: Key, pressed := true) -> bool:
	var event := InputEventKey.new()
	event.keycode = code
	event.pressed = pressed
	return _world.handle_key(event)


func _expect_center(expected: Vector2, label: String) -> void:
	var state := _world.snapshot()
	var actual := Vector2(state.get("x", -1), state.get("y", -1))
	_check(actual.is_equal_approx(expected), "%s，预期 %s，实际 %s" % [label, expected, actual])


func _travel(expected: Vector2, label: String) -> void:
	var start := _world.snapshot()
	_world.tick(1.0)
	_expect_center(Vector2(start.x, start.y) + expected, label)


func _stick(axis: JoyAxis, value: float, device := 0, expected := true) -> void:
	var event := InputEventJoypadMotion.new()
	event.axis = axis
	event.axis_value = value
	event.device = device
	var handled := _world.handle_gamepad(event)
	_check(handled == expected, "手柄 %d 轴 %d 的输入接管错误" % [device, axis])


func _pad(button: JoyButton, pressed := true, device := 0, expected := true) -> void:
	var event := InputEventJoypadButton.new()
	event.button_index = button
	event.pressed = pressed
	event.device = device
	var handled := _world.handle_gamepad(event)
	_check(handled == expected, "手柄 %d 按钮 %d 的输入接管错误" % [device, button])


func _input_cases() -> void:
	_world.setup(INPUT_BOOK)
	_world.enter("normal")
	_check(not _world.can_control() and _world.pointer_mode() == "auto", "初始移动许可或默认触控配置错误")
	_world.set_enabled(true)
	_check(_world.can_control(), "获得操作许可后无法移动")
	_keyboard_cases()
	_gamepad_cases()
	_pointer_cases()
	_reset_cases()
	_invalid_bindings()
	_group_controls()
	_group_snapshots()
	_trigger_handoff()
	_trigger_order()
	_group_transforms()


func _keyboard_cases() -> void:
	_key(KEY_RIGHT)
	_key(KEY_D)
	_key(KEY_A)
	_travel(Vector2.ZERO, "默认同向键重复计入或反向键未抵消")
	_key(KEY_RIGHT, false)
	_key(KEY_A, false)
	_travel(Vector2.RIGHT * 100, "释放方向键影响了仍按下的 D")
	_world.enter("arrows")
	_check(_world.pointer_mode() == "off", "切场后未读取禁用触控的配置")
	var handled := _key(KEY_A)
	_check(not handled, "仅方向键模式抢占阅读快捷键")
	_stick(JOY_AXIS_LEFT_X, 1.0, 0, false)
	_pad(JOY_BUTTON_DPAD_UP, true, 0, false)
	_world.set_pointer(Vector2.DOWN)
	_travel(Vector2.ZERO, "禁用的输入源仍能移动")
	_key(KEY_LEFT)
	_travel(Vector2.LEFT * 100, "仅方向键模式无法左移")
	_world.enter("custom")
	for code: Key in [KEY_LEFT, KEY_UP, KEY_D, KEY_S]:
		handled = _key(code)
		_check(not handled, "自定义键模式抢占了默认移动键 " + OS.get_keycode_string(code))
	for modifier: String in ["shift_pressed", "ctrl_pressed", "meta_pressed", "alt_pressed"]:
		var shortcut := InputEventKey.new()
		shortcut.keycode = KEY_J
		shortcut.pressed = true
		shortcut.set(modifier, true)
		handled = _world.handle_key(shortcut)
		_check(not handled, "自定义键抢占了组合键 " + modifier)
	_travel(Vector2.ZERO, "组合键或切场前的按键产生了位移")
	var codes := [KEY_J, KEY_L, KEY_I, KEY_K]
	var directions := [Vector2.LEFT, Vector2.RIGHT, Vector2.UP, Vector2.DOWN]
	for index in codes.size():
		handled = _key(codes[index])
		_check(handled, "自定义移动键未被接管")
		_travel(directions[index] * 100, "自定义键顺序错误")
		_key(codes[index], false)
	var physical := InputEventKey.new()
	physical.physical_keycode = KEY_L
	physical.pressed = true
	_world.handle_key(physical)
	_travel(Vector2.RIGHT * 100, "缺少逻辑键码时未使用物理键码")
	physical.ctrl_pressed = true
	physical.pressed = false
	_world.handle_key(physical)
	_travel(Vector2.ZERO, "带修饰键松开时残留方向")


func _gamepad_cases() -> void:
	_world.enter("normal")
	_stick(JOY_AXIS_RIGHT_X, 1.0, 0, false)
	_stick(JOY_AXIS_TRIGGER_LEFT, 1.0, 0, false)
	_pad(JOY_BUTTON_A, true, 0, false)
	_pad(JOY_BUTTON_A, false, 0, false)
	_stick(JOY_AXIS_LEFT_X, 0.1)
	_stick(JOY_AXIS_LEFT_Y, -0.1)
	_travel(Vector2.ZERO, "摇杆死区内漂移")
	_stick(JOY_AXIS_LEFT_Y, 0.0)
	_stick(JOY_AXIS_LEFT_X, 0.6)
	_travel(Vector2(50, 0), "越过死区后没有按推杆幅度调速")
	_stick(JOY_AXIS_LEFT_X, 0.36)
	_stick(JOY_AXIS_LEFT_Y, 0.48)
	_travel(Vector2(30, 40), "斜向摇杆死区应按整体幅度计算")
	_stick(JOY_AXIS_LEFT_X, 1.0)
	_stick(JOY_AXIS_LEFT_Y, -1.0)
	_travel(Vector2(1, -1).normalized() * 100, "摇杆斜向速度或纵轴方向错误")
	_stick(JOY_AXIS_LEFT_X, 0.0)
	_stick(JOY_AXIS_LEFT_Y, 0.0)
	_pad(JOY_BUTTON_DPAD_LEFT)
	_pad(JOY_BUTTON_DPAD_RIGHT)
	_travel(Vector2.ZERO, "十字键相反方向未抵消")
	_pad(JOY_BUTTON_DPAD_RIGHT, false)
	_travel(Vector2.LEFT * 100, "十字键松开影响其他方向")
	_pad(JOY_BUTTON_DPAD_LEFT, false)
	_stick(JOY_AXIS_LEFT_X, 1.0, 1)
	_pad(JOY_BUTTON_DPAD_UP, true, 1)
	_stick(JOY_AXIS_LEFT_X, -1.0, 2)
	_pad(JOY_BUTTON_DPAD_DOWN, true, 2)
	_travel(Vector2.ZERO, "多手柄的方向状态相互覆盖")
	_world.disconnect_gamepad(1)
	_travel(Vector2(-1, 1).normalized() * 100, "手柄断连未按设备清除摇杆和十字键")
	_world.disconnect_gamepad(2)
	_travel(Vector2.ZERO, "所有手柄断开后仍在移动")


func _pointer_cases() -> void:
	_world.enter("custom")
	_check(_world.pointer_mode() == "always", "触控常开配置未生效")
	_world.set_pointer(Vector2(0.3, 0.4))
	_travel(Vector2(30, 40), "触控幅度被强制放大")
	_world.set_pointer(Vector2(4, 0))
	_stick(JOY_AXIS_LEFT_X, 1.0)
	_key(KEY_I)
	_travel(Vector2(2, -1).normalized() * 100, "触控方向或混合输入未限速")
	_world.set_pointer(Vector2.ZERO)
	_stick(JOY_AXIS_LEFT_X, 0.0)
	_key(KEY_I, false)
	_travel(Vector2.ZERO, "三类输入释放后仍在移动")
	_world.enter("dock")
	_world.set_pointer(Vector2.RIGHT)
	_pad(JOY_BUTTON_DPAD_RIGHT)
	var pulses := _world.tick(4.0)
	_expect_center(Vector2(520, 300), "混合输入穿过实体")
	_check(pulses == [{"beam": true}, {"beam": false}], "混合输入未按序穿过窄触发区")
	_pad(JOY_BUTTON_DPAD_RIGHT, false)
	_stick(JOY_AXIS_LEFT_X, -1.0)
	_world.set_pointer(Vector2.LEFT)
	_world.tick(10.0)
	_expect_center(Vector2(10, 300), "混合输入越过画布左边界")


func _hold_inputs(allowed := true) -> void:
	_key(KEY_L)
	_world.set_pointer(Vector2.DOWN)
	_stick(JOY_AXIS_LEFT_X, 1.0, 1, allowed)
	_pad(JOY_BUTTON_DPAD_DOWN, true, 2, allowed)


func _reset_cases() -> void:
	_world.enter("custom")
	var spawn := _world.snapshot()
	_travel(Vector2.ZERO, "切场未清除手柄和触控")
	_hold_inputs()
	_world.set_enabled(false)
	_check(not _world.can_control(), "暂停后仍允许操作")
	_hold_inputs(false)
	_world.set_enabled(true)
	var repeat := InputEventKey.new()
	repeat.keycode = KEY_L
	repeat.pressed = true
	repeat.echo = true
	_world.handle_key(repeat)
	_travel(Vector2.ZERO, "暂停或自动重复按键泄漏到恢复后")
	_hold_inputs()
	_world.set_focused(false)
	_check(not _world.can_control(), "失焦后仍允许操作")
	_hold_inputs(false)
	_world.set_focused(true)
	_travel(Vector2.ZERO, "失焦期间的输入泄漏到重新聚焦后")
	_hold_inputs()
	_world.clear_input()
	_travel(Vector2.ZERO, "舞台关闭未清除全部输入")
	_hold_inputs()
	_world.restore(spawn)
	_travel(Vector2.ZERO, "读档后残留输入")
	_hold_inputs()
	_world.enter("")
	_check(not _world.can_control(), "空场景仍允许操作")
	_hold_inputs(false)
	_world.restore(spawn)
	_travel(Vector2.ZERO, "经过空场景读档后仍在移动")
	_check(_world.pointer_mode() == "always", "读档后未还原场景输入配置")


func _invalid_bindings() -> void:
	var fixture := INPUT_BOOK.duplicate(true)
	for keys in [["J", "L", "I"], ["J", "J", "I", "K"], ["J", "l", "I", "K"], ["J", "Ctrl+L", "I", "K"]]:
		fixture.sceneInput.custom["keys"] = keys
		_world.setup(fixture)
		_world.enter("custom")
		_world.set_enabled(true)
		var handled := _key(KEY_J)
		_check(not handled, "无效自定义配置部分生效 " + str(keys))
		_travel(Vector2.ZERO, "无效自定义配置产生位移")


static func _mover(identity: String, center: Vector2, control: String, speed := 100.0) -> Dictionary:
	return PLAYER.merged({
		"id": identity, "x": center.x, "y": center.y, "worldX": center.x, "worldY": center.y,
		"control": control, "speed": speed, "layer": 0, "color": "#406080",
	}, true)


static func _trigger(identity: String, center: Vector2, width := 20.0) -> Dictionary:
	return {
		"collision": "trigger", "triggerVariableId": identity, "speed": 0,
		"worldX": center.x, "worldY": center.y, "width": width, "height": 20,
	}


static func _team_book(objects: Array, settings: Dictionary = {}) -> Dictionary:
	return {"width": 800, "height": 600, "sceneObjects": {"team": objects}, "sceneInput": {"team": settings}}


func _start_team(book: Dictionary) -> Dictionary:
	_world.setup(book)
	var initial := _world.enter("team")
	_world.set_enabled(true)
	return initial


func _group_controls() -> void:
	var objects := [
		_mover("lead", Vector2(200, 200), "arrows"),
		_mover("left", Vector2(400, 200), "wasd"),
		_mover("main", Vector2(500, 200), "scene"),
		_mover("slow", Vector2(400, 300), "wasd", 50.0),
		_mover("fixed", Vector2(700, 200), "ijkl"),
	]
	var book := _team_book(objects, INPUT_BOOK.sceneInput.custom)
	_start_team(book)
	_key(KEY_RIGHT)
	_key(KEY_A)
	_key(KEY_K)
	_world.tick(1.0)
	var saved := _world.snapshot()
	_check(saved == {"sceneId": "team", "playerId": "lead", "x": 300.0, "y": 200.0, "movers": [
		{"id": "lead", "x": 300.0, "y": 200.0}, {"id": "left", "x": 300.0, "y": 200.0},
		{"id": "main", "x": 500.0, "y": 300.0}, {"id": "slow", "x": 350.0, "y": 300.0},
		{"id": "fixed", "x": 700.0, "y": 300.0},
	]}, "分组、共用方向键、独立速度、互相穿过或首个对象快照错误：" + str(saved))
	_world.set_focused(false)
	_key(KEY_D)
	_world.set_focused(true)
	_world.tick(1.0)
	_check(_world.snapshot() == saved, "重新聚焦时多组按键仍生效")
	_pad(JOY_BUTTON_DPAD_LEFT)
	_world.set_pointer(Vector2.UP)
	_world.tick(1.0)
	var mixed := _world.snapshot()
	var expected := Vector2(500, 300) + Vector2(-1, -1).normalized() * 100.0
	var main: Dictionary = mixed.movers[2]
	_check(Vector2(main.x, main.y).is_equal_approx(expected), "主控制未接收手柄和摇杆")
	for index in [0, 1, 3, 4]:
		_check(mixed.movers[index] == saved.movers[index], "固定键组受手柄或触控影响")
	_key(KEY_UP)
	_key(KEY_A)
	_key(KEY_J)
	_world.restore(saved)
	_world.tick(1.0)
	_check(_world.snapshot() == saved, "多人读档残留方向或遗漏非首位坐标")
	_start_team(_team_book([objects[4]], {"keyboard": "wasd", "pointer": "always", "gamepad": true}))
	var took_left := _key(KEY_LEFT)
	var took_letter := _key(KEY_A)
	_check(not took_left and not took_letter and _world.pointer_mode() == "off", "只有 IJKL 时抢占了场景控制")
	_pad(JOY_BUTTON_DPAD_RIGHT, true, 0, false)
	_world.set_pointer(Vector2.RIGHT)
	_key(KEY_J)
	_key(KEY_I)
	_travel(Vector2(-1, -1).normalized() * 100.0, "IJKL 斜向未限速或混入主控制")


func _group_snapshots() -> void:
	var objects := [{"collision": "solid", "speed": 0, "worldX": 600, "worldY": 480, "width": 40, "height": 40}]
	for index in 16:
		objects.append(_mover("boat" + str(index), Vector2(100, 30 * (index + 1)), "wasd", 20.0 + index))
	var book := _team_book(objects)
	_start_team(book)
	var spawn := _world.snapshot()
	_key(KEY_D)
	_world.tick(1.0)
	var original := _world.snapshot()
	var saved: Dictionary = JSON.parse_string(JSON.stringify(original))
	_check(SceneWorld.valid_snapshot(book, "team", saved), "16 个移动者的序列化快照无效")
	for index in 16:
		var entry: Dictionary = saved.movers[index]
		_check(entry.id == "boat" + str(index) and entry.x == 120 + index, "移动者顺序或速度错误：" + str(index))
	_world.restore(spawn)
	_world.restore(saved)
	_check(_world.snapshot() == original, "多对象存档没有完整还原")
	var reversed: Array = saved.movers.slice(1)
	reversed.reverse()
	reversed.push_front(saved.movers[0])
	var invalid := [
		{"sceneId": "team", "playerId": "boat0", "x": 120, "y": 30},
		saved.merged({"movers": reversed}, true), saved.merged({"movers": saved.movers.slice(0, 15)}, true),
		saved.merged({"x": 121}, true), saved.merged({"playerId": "boat1"}, true), saved.merged({"movers": {}}, true),
	]
	for damage: Dictionary in [
		{"id": "boat1"}, {"id": false}, {"x": INF}, {"y": NAN},
		{"x": 600}, {"y": 598}, {"x": "135"}, {"extra": true},
	]:
		var damaged := saved.duplicate(true)
		damaged.movers[15].merge(damage, true)
		invalid.append(damaged)
	_world.restore(spawn)
	for damaged: Dictionary in invalid:
		_check(not SceneWorld.valid_snapshot(book, "team", damaged), "错误的多对象存档通过校验")
		_world.restore(damaged)
		_check(_world.snapshot() == spawn, "读入损坏存档时部分坐标被覆盖")


func _trigger_handoff() -> void:
	var objects := [
		_mover("leaving", Vector2(300, 200), "arrows"), _mover("entering", Vector2(260, 200), "wasd"),
		_trigger("gate", Vector2(300, 200)), _trigger("far", Vector2(700, 200)),
	]
	var initial := _start_team(_team_book(objects))
	_check(initial == {"gate": true, "far": false}, "进场时未初始化所有开关")
	_key(KEY_RIGHT)
	_key(KEY_D)
	var swapped := _world.tick(0.4)
	_check(swapped.is_empty() and _world.active_switches() == initial, "同刻离开和进入导致开关抖动")
	var occupied := _world.snapshot()
	_key(KEY_RIGHT, false)
	_key(KEY_D, false)
	_key(KEY_LEFT)
	var joined := _world.tick(0.4)
	_key(KEY_LEFT, false)
	_key(KEY_D)
	var separated := _world.tick(0.4)
	_check(joined.is_empty() and separated.is_empty() and _world.active_switches() == initial, "多人同处一区时重复触发或过早退出")
	_key(KEY_RIGHT)
	var last := _world.tick(0.4)
	_check(last == [{"gate": false}] and _world.active_switches() == {"gate": false, "far": false}, "最后一人离开时开关未复位")
	_world.restore(occupied)
	_check(_world.active_switches() == initial, "读档未按非首位移动者重建开关")
	var exit := _world.enter("")
	_check(exit == {"gate": false} and _world.active_switches().is_empty(), "切场时未准确复位仍在占用的触发区")
	var crossings := [
		_mover("behind", Vector2(100, 200), "scene"), _mover("ahead", Vector2(200, 200), "scene"),
		_trigger("gate", Vector2(300, 200)),
	]
	_start_team(_team_book(crossings))
	_key(KEY_RIGHT)
	var pulses := _world.tick(3.0)
	_check(pulses == [{"gate": true}, {"gate": false}, {"gate": true}, {"gate": false}], "一帧内两次独立穿越被合并")


func _trigger_order() -> void:
	var objects := [
		_mover("first", Vector2(100, 100), "scene", 400.0), _mover("second", Vector2(100, 300), "scene", 200.0),
		_trigger("late", Vector2(400, 100)), _trigger("short", Vector2(200, 100)),
		_trigger("wide", Vector2(200, 100), 60.0), _trigger("early", Vector2(150, 300)),
		{"speed": 0, "collision": "solid", "worldX": 460, "worldY": 100, "width": 20, "height": 80},
	]
	_start_team(_team_book(objects))
	_key(KEY_D)
	var pulses := _world.tick(1.0)
	_check(pulses == [{"wide": true, "early": true}, {"short": true}, {"short": false},
		{"wide": false, "early": false}, {"late": true}, {"late": false}], "同帧多人穿越时未按实际时间合并：" + str(pulses))
	_expect_center(Vector2(440, 100), "碰墙移动者终点错误")
	var sliding := [
		_mover("slider", Vector2(100, 100), "arrows", sqrt(2.0) * 200.0),
		_mover("other", Vector2(160, 240), "wasd", 40.0), _trigger("gate", Vector2(160, 240)),
		{"speed": 0, "collision": "solid", "worldX": 180, "worldY": 200, "width": 20, "height": 400},
	]
	_start_team(_team_book(sliding))
	_key(KEY_RIGHT)
	_key(KEY_DOWN)
	_key(KEY_S)
	pulses = _world.tick(1.0)
	var times := _world._motion.change_times
	_check(times.size() == 2 and is_equal_approx(times[0], 0.6) and is_equal_approx(times[1], 0.8), "沿墙滑动的时间未折算到整帧")
	_check(pulses == [{"gate": false}, {"gate": true}, {"gate": false}], "沿墙滑动时其他移动者的离场被吞掉")


func _exploration_exits() -> void:
	var first := _trigger("first", Vector2(200, 100), 2.0).merged({"id": "gate"})
	var twin := _trigger("twin", Vector2(200, 100), 2.0).merged({"id": "arch"})
	var last := _trigger("last", Vector2(250, 100)).merged({"id": "stairs"})
	var objects := [_mover("bird", Vector2(100, 100), "scene", 400.0), first, twin, last,
		_mover("scout", Vector2(100, 350), "scene", 200.0)]
	var exits := [{"objectId": "stairs"}, {"objectId": "arch"}, {"objectId": "gate"}]
	_start_team(_team_book(objects))
	_key(KEY_RIGHT)
	var batches := _world.tick(1.0, exits)
	_check(batches == [{"first": true, "twin": true}], "冲过狭窄出口时触发了更远的出口或遗漏了同时进入的开关")
	if batches.is_empty():
		return
	_check(_world.entered_exit(exits, batches[0]) == exits[1], "同时进入两个出口时未按节点出口顺序选择")
	var saved := _world.snapshot()
	_check(is_equal_approx(saved.x, 200.0) and is_equal_approx(saved.movers[1].x, 150.0), "已跨过出口或多个物体没有同时停止")
	_world.restore(saved)
	_check(_world.active_switches() == {"first": true, "twin": true, "last": false}, "读取后狭窄出口范围改变")
	_check(_world.tick(1.0, exits).is_empty(), "读取探索位置后保留了旧输入")
	_key(KEY_LEFT)
	var leaving := _world.tick(0.2, exits)
	_check(leaving.size() == 1 and _world.entered_exit(exits, leaving[0]).is_empty(), "离开出口时再次触发了跳转")


func _group_transforms() -> void:
	var boat := _mover("boat", Vector2(200, 200), "arrows")
	boat.merge({"worldRotation": 90, "worldScale": 2, "shape": "circle", "width": 40, "height": 10}, true)
	var mast := _mover("mast", Vector2(200, 240), "scene", 0.0)
	mast.merge({"parentId": "boat", "x": 20, "y": 0, "worldRotation": 90, "worldScale": 2}, true)
	var flag := _mover("flag", Vector2(200, 260), "scene", 0.0)
	flag.merge({"parentId": "mast", "x": 10, "y": 0, "worldRotation": 0, "worldScale": 1}, true)
	var ferry := _mover("ferry", Vector2(500, 400), "wasd")
	ferry.merge({"worldRotation": -90, "worldScale": 2, "width": 40, "height": 10}, true)
	var buoy := _mover("buoy", Vector2(400, 200), "scene", 0.0)
	buoy.merge({"collision": "solid", "shape": "circle", "width": 80, "worldScale": 2}, true)
	var wall := _mover("wall", Vector2(250, 400), "scene", 0.0)
	wall.merge({"collision": "solid", "height": 80, "worldRotation": 90, "worldScale": 1.5}, true)
	var passenger := _mover("passenger", Vector2(500, 380), "scene", 0.0)
	passenger.merge({"parentId": "ferry", "x": 10, "y": 0, "worldRotation": -90, "worldScale": 2}, true)
	var objects := [flag, boat, mast, ferry, buoy, wall, passenger]
	var book := _team_book(objects)
	_start_team(book)
	var spawn := _world.snapshot()
	_key(KEY_RIGHT)
	_key(KEY_A)
	_world.tick(3.0)
	var stopped := _world.snapshot()
	_expect_center(Vector2(370, 200), "圆形碰撞未按较短边与世界倍率计算")
	_check(is_equal_approx(stopped.movers[1].x, 320.0), "旋转缩放的移动者与实体接触位置错误")
	_check(SceneWorld.valid_snapshot(book, "team", stopped), "圆形和有向矩形贴墙时无法存档")
	var layer := SceneLayer.new("team", objects, null)
	layer.update_position(stopped)
	var items := layer._items
	_check(items[1].area == Rect2(-20, -5, 40, 10) and (items[1].pose * Vector2(20, 0)).is_equal_approx(Vector2(370, 240)),
		"圆形碰撞裁切了色块或未绕中心顺时针旋转缩放")
	_check(items[0].pose.origin == Vector2(370, 260) and items[2].pose.origin == Vector2(370, 240), "乱序子孙没有随所属根对象平移")
	_check(items[3].pose.origin == Vector2(320, 400) and items[6].pose.origin == Vector2(320, 380), "第二组及其子对象误用了首个根对象的位移")
	_check(items[4].pose.origin == Vector2(400, 200), "静态对象被移动者带走")
	layer.update_position(spawn)
	_check(items[0].pose.origin == Vector2(200, 260) and items[3].pose.origin == Vector2(500, 400), "读档后图层仍累计旧位移")
	layer.free()


func run(book: Dictionary, scene_id: String, ids: Dictionary) -> Array[String]:
	call_deferred("free")
	_world.setup(book)
	var initial := _world.enter(scene_id)
	_check(initial.get(ids.gate) == false and initial.get(ids.beam) == false, "进入场景时触发状态错误")
	var spawn := _world.snapshot()
	_check(SceneWorld.valid_snapshot(book, scene_id, spawn), "初始物体存档无效")
	_check(not SceneWorld.valid_snapshot(book, ids.harbor, spawn), "其他场景误用渡船坐标")
	for damage: Dictionary in [{"playerId": ids.post}, {"x": NAN}, {"x": -40}, {"x": 704}, {"y": "240"}]:
		_check(not SceneWorld.valid_snapshot(book, scene_id, spawn.merged(damage, true)), "损坏坐标或身份被接受：" + str(damage))
	_key(KEY_RIGHT)
	_world.set_enabled(true)
	_world.tick(0.5)
	_expect_center(Vector2(180, 240), "锁定期间的按键泄漏到解锁后")
	_key(KEY_RIGHT)
	_key(KEY_D)
	_key(KEY_RIGHT, false)
	_key(KEY_W)
	_world.tick(0.25)
	_expect_center(Vector2(180, 240) + Vector2(1, -1).normalized() * 80.0, "同向键释放和斜向速度")
	_world.restore(spawn)
	_world.tick(0.25)
	_expect_center(Vector2(180, 240), "还原没有清除旧按键")
	_key(KEY_RIGHT)
	var pulses := _world.tick(4.0)
	_check(pulses.size() == 3 and pulses[0].get(ids.beam) == true and pulses[1].get(ids.beam) == false
		and pulses[2].get(ids.gate) == true, "单帧穿过窄触发区的进入、退出与靠岸顺序错误")
	_expect_center(Vector2(676, 240), "高速移动穿过实体")
	_check(_world.tick(1.0).is_empty(), "持续贴墙重复触发")
	_check(_world.enter(scene_id).is_empty(), "同场景重复进入重写了触发状态")
	_expect_center(Vector2(676, 240), "同场景重复进入重置了位置")
	var exit_writes := _world.enter(ids.harbor)
	_check(exit_writes.get(ids.gate) == false and _world.snapshot().is_empty(), "离开物体场景未退出触发区")
	_check(not _key(KEY_A) and not _key(KEY_S), "空场景抢占了阅读快捷键")
	_world.enter(scene_id)
	_world.tick(1.0)
	_expect_center(Vector2(180, 240), "重新进入场景残留按键或坐标")
	_world.restore(spawn.merged({"x": 536.0, "y": 160.0}, true))
	_key(KEY_RIGHT)
	_key(KEY_DOWN)
	var slide := _world.tick(2.0)
	_expect_center(Vector2(676, 160 + 640.0 / sqrt(2.0)), "斜向扫过薄墙时应沿墙滑动")
	_check(slide.size() == 1 and slide[0].get(ids.gate) == false, "滑动离开触发区没有复位")
	_world.tick(5.0)
	_expect_center(Vector2(1256, 696), "画布右下边界应包含物体半宽和半高")
	_world.set_enabled(false)
	_world.set_enabled(true)
	_key(KEY_LEFT)
	_key(KEY_RIGHT)
	_world.tick(1.0)
	_expect_center(Vector2(1256, 696), "相反方向应该相互抵消")
	_spawn_and_static(book, scene_id, ids)
	_input_cases()
	return _errors


func _spawn_and_static(book: Dictionary, scene_id: String, ids: Dictionary) -> void:
	var objects: Array = book.sceneObjects[scene_id].duplicate(true)
	var scenes := {}
	scenes[scene_id] = objects
	var fixture := {"width": book.width, "height": book.height, "sceneObjects": scenes}
	for entity: Dictionary in objects:
		if entity.get("triggerVariableId") == ids.gate:
			entity.x = 180.0
			entity.worldX = 180.0
		if entity.collision == "solid":
			entity.x += 193.0 - entity.worldX
			entity.worldX = 193.0
	_world.setup(fixture)
	_check(_world.enter(scene_id).get(ids.gate) == true, "出生位置在触发区内时参数未置真")
	_world.set_enabled(true)
	_check(SceneWorld.valid_snapshot(fixture, scene_id, _world.snapshot()), "初始碰撞重叠导致无法存读")
	_key(KEY_RIGHT)
	_world.tick(0.5)
	_expect_center(Vector2(180, 240), "初始重叠时不能直接穿过实体")
	_key(KEY_RIGHT, false)
	_key(KEY_LEFT)
	_world.tick(0.25)
	_expect_center(Vector2(100, 240), "初始重叠时应能退出实体")
	for entity: Dictionary in objects:
		entity.speed = 0.0
	_world.setup(fixture)
	_world.enter(scene_id)
	_world.set_enabled(true)
	_check(not _world.can_control(), "静态场景仍允许操作")
	var switches := _world.active_switches()
	_check(switches.get(ids.gate) == false and switches.get(ids.beam) == false, "静态场景未返回所有关闭的触发开关")
	_pad(JOY_BUTTON_DPAD_UP, true, 0, false)
	_check(not _key(KEY_A) and not _key(KEY_DOWN), "只有静态物体的场景抢占了按键")
	var saved := _world.snapshot()
	_check(saved.size() == 1 and saved.get("sceneId") == scene_id and SceneWorld.valid_snapshot(fixture, scene_id, saved),
		"静态场景快照不应包含玩家位置")
