extends SceneTree

const Motion = preload("res://scene_world_motion.gd")
const CANVAS := Vector2(800, 600)

var _failures := 0


func _initialize() -> void:
	_movers_and_clock()
	_rotated_mover()
	_sloped_wall()
	_circles()
	_rounded_corners()
	_edges_and_corners()
	_thin_areas()
	_canvas_and_spawn()
	print("场景几何失败数 ", _failures)
	quit(1 if _failures else 0)


func _check(condition: bool, message: String) -> void:
	if not condition:
		_failures += 1
		push_error(message)


func _position(motion: Motion, expected: Vector2, label: String) -> void:
	_check(motion.center.distance_to(expected) < 0.001, "%s，预期 %s，实际 %s" % [label, expected, motion.center])
	_check(motion.valid_center(motion.center), label + "产生了无法读档的位置")


func _times(motion: Motion, expected: Array[float], label: String) -> void:
	_check(motion.change_times.size() == expected.size(), label + "的触发时间数量错误")
	for index in mini(motion.change_times.size(), expected.size()):
		var actual := motion.change_times[index]
		_check(absf(expected[index] - actual) < 1.0e-10, "%s，预期时间 %.12f，实际 %.12f" % [label, expected[index], actual])


func _actor(point: Vector2, traits: Dictionary = {}) -> Dictionary:
	return {"id": "first", "speed": 100, "x": point.x, "y": point.y,
		"width": 20, "height": 20, "collision": "none"}.merged(traits, true)


func _wall(point: Vector2, traits: Dictionary = {}) -> Dictionary:
	return {"speed": 0, "worldX": point.x, "worldY": point.y,
		"width": 20, "height": 20, "collision": "solid"}.merged(traits, true)


func _trigger(wall: Dictionary, identity: String) -> Dictionary:
	return wall.merged({"collision": "trigger", "triggerVariableId": identity}, true)


func _movers_and_clock() -> void:
	var objects := [
		_actor(Vector2(100, 100)), _actor(Vector2(150, 170), {"id": "second", "speed": 200}),
		_wall(Vector2(170, 160), {"height": 300}),
		_trigger(_wall(Vector2(240, 170), {"width": 400}), "gate"),
	]
	var first := Motion.new(CANVAS, objects)
	var second := Motion.new(CANVAS, objects, "second")
	_check(first.player_id == "first" and first.speed == 100, "默认移动对象顺序错误")
	_check(second.player_id == "second" and second.speed == 200, "指定移动对象的身份或速度错误")
	_check(first.triggers.keys() == ["gate"] and not first.inside_trigger("gate") and second.inside_trigger("gate"),
		"不同移动对象的出生触发状态混淆")
	var arrivals := first.move(Vector2(150, 100))
	var departures := second.move(Vector2(0, 40))
	_position(first, Vector2(150, 200), "沿墙穿过另一移动对象")
	_position(second, Vector2(150, 210), "第二个移动对象沿墙前进")
	_check(arrivals == [{"gate": true}, {"gate": false}] and departures == [{"gate": false}], "交接开关的写入顺序错误")
	_times(first, [0.5, 0.9], "碰墙后滑动")
	_times(second, [0.5], "沿墙离开")
	if not first.change_times.is_empty():
		_check(second.change_times == [first.change_times[0]], "直行与滑动的同时交接无法按时间合并")
	var idle := first.move(Vector2.ZERO)
	_check(idle.is_empty() and first.change_times.is_empty(), "空移动残留上次写入时间")


func _rotated_mover() -> void:
	var player := _actor(Vector2(100, 100), {"width": 10, "height": 10, "worldScale": 2, "worldRotation": 45})
	var square := {"width": 40, "height": 40}
	var zone := _trigger(_wall(Vector2(200, 200), square), "diamond")
	var motion := Motion.new(CANVAS, [player, zone, _wall(Vector2(300, 300), square)])
	var reach := 20.0 + 10.0 / sqrt(2.0)
	var writes := motion.move(Vector2(100000, 100000))
	_position(motion, Vector2.ONE * (300.0 - reach), "旋转移动对象高速撞向方形实体的角")
	_check(motion.valid_center(Vector2(268, 268)) and not motion.valid_center(Vector2(274, 274)), "存档没有检查移动对象自身的分离轴")
	_check(writes == [{"diamond": true}, {"diamond": false}], "旋转移动对象穿越触发区的状态错误")
	_times(motion, [(100.0 - reach) / 100000.0, (100.0 + reach) / 100000.0], "旋转方形的进出时间")


func _sloped_wall() -> void:
	var slope := _wall(Vector2(300, 300), {"width": 400, "height": 2, "worldRotation": 45, "worldScale": 2, "x": 0, "y": 0})
	var objects := [
		_actor(Vector2(100, 300)), slope, _trigger(slope, "edge"),
		_trigger(_wall(Vector2(180, 300)), "before"), _trigger(_wall(Vector2(400, 300)), "behind"),
		_trigger(_wall(Vector2(350, 360), {"width": 200}), "after"),
	]
	var motion := Motion.new(CANVAS, objects)
	var contact := (180.0 - 2.0 * sqrt(2.0)) / 400.0
	var finish := Vector2(390.0 - sqrt(2.0), 410.0 + sqrt(2.0))
	var writes := motion.move(Vector2(400, 0))
	_position(motion, finish, "斜墙应只消去法向位移")
	_check(writes == [{"before": true}, {"before": false}, {"after": true}, {"after": false}], "滑动触发了墙后或仅贴边的区域")
	_times(motion, [0.15, 0.25, contact + 0.2, contact + 0.4], "斜墙前后的实际路径时间")
	var restored := Motion.new(CANVAS, objects)
	_check(restored.valid_center(motion.center) and not restored.valid_center(motion.center + Vector2.RIGHT), "斜墙表面的快照判定错误")
	restored.center = motion.center
	for _step in 32:
		var repeated := restored.move(Vector2.RIGHT)
		_check(repeated.is_empty() and restored.change_times.is_empty(), "多帧贴着斜墙移动反复触发")
	_position(restored, finish + Vector2(16, 16), "读档后沿斜墙连续滑动")
	var barrier := _wall(Vector2(350, 420), {"width": 200})
	var wedge := Motion.new(CANVAS, objects + [barrier])
	var constrained := wedge.move(Vector2(400, 0))
	_position(wedge, Vector2(380.0 - 2.0 * sqrt(2.0), 400), "沿斜墙滑入与横墙形成的夹角")
	_check(constrained == writes and wedge.change_times == motion.change_times, "撞上第二面墙改变了先前的触发时序")


func _circles() -> void:
	var disk := {"shape": "circle", "width": 40, "height": 10, "worldScale": 2, "worldRotation": 37}
	var player := _actor(Vector2(100, 200), disk)
	var beam := _wall(Vector2(240, 200), {"shape": "circle"})
	var solid := _wall(Vector2(500, 200), {"shape": "circle", "height": 50, "worldScale": 2})
	var motion := Motion.new(CANVAS, [player, _trigger(beam, "one"), _trigger(beam, "two"), solid])
	var writes := motion.move(Vector2(1000000, 0))
	_position(motion, Vector2(470, 200), "两圆高速相撞应使用缩放后短边半径之和")
	_check(writes == [{"one": true, "two": true}, {"one": false, "two": false}], "相同时刻的两个圆形触发器没有合批")
	_times(motion, [0.00012, 0.00016], "提前撞停前穿过圆形区域")
	_check(motion.valid_center(Vector2(479, 178)) and not motion.valid_center(Vector2(470.1, 200)), "圆形外接方框影响了快照校验")
	var obstacle := _wall(Vector2(300, 300), {"width": 80, "height": 80, "shape": "circle"})
	var glancing := Motion.new(CANVAS, [_actor(Vector2(100, 270), disk), obstacle])
	glancing.move(Vector2(300, 0))
	_position(glancing, Vector2(310.4, 202.8), "圆面斜撞后应沿接触点切线滑动")
	var zone := _trigger(obstacle, "arc")
	var tangent := Motion.new(CANVAS, [_actor(Vector2(100, 250), disk), obstacle, zone])
	var touching := tangent.move(Vector2(400, 0))
	_position(tangent, Vector2(500, 250), "圆面相切不应阻挡")
	_check(touching.is_empty() and tangent.change_times.is_empty(), "相切产生了瞬时触发")
	var chord := Motion.new(CANVAS, [_actor(Vector2(100, 251), disk), zone])
	var crossing := chord.move(Vector2(400, 0))
	_check(crossing == [{"arc": true}, {"arc": false}], "穿过圆周附近的短弦丢失开关变化")
	_times(chord, [0.5 - sqrt(99.0) / 400.0, 0.5 + sqrt(99.0) / 400.0], "圆周短弦")


func _rounded_corners() -> void:
	var box := {"width": 80, "height": 60, "worldRotation": -rad_to_deg(atan2(3.0, 4.0))}
	var disk := {"shape": "circle"}
	for moving_circle: bool in [false, true]:
		var player := _actor(Vector2(100, 300), disk if moving_circle else box)
		var fixed := box if moving_circle else disk
		var gate := _trigger(_wall(Vector2(260, 300), fixed), "corner")
		var motion := Motion.new(CANVAS, [player, gate, _wall(Vector2(500, 300), fixed)])
		var writes := motion.move(Vector2(500, 0))
		_position(motion, Vector2(440, 300), "圆和旋转矩形的顶角接触")
		_check(motion.valid_center(Vector2(441, 295)) and not motion.valid_center(Vector2(441, 300)), "圆角附近的存档被当作直角判定")
		_check(writes == [{"corner": true}, {"corner": false}], "圆和旋转矩形互换后触发状态错误")
		_times(motion, [0.2, 0.44], "圆和旋转矩形的顶角扫掠")


func _edges_and_corners() -> void:
	var block := _wall(Vector2(200, 200))
	var zone := _trigger(block, "edge")
	var grazing := Motion.new(CANVAS, [_actor(Vector2(100, 260)), zone, block])
	var touches := grazing.move(Vector2(160, -160))
	_position(grazing, Vector2(260, 100), "只掠过一个顶点")
	_check(touches.is_empty(), "顶点擦过产生了触发写入")
	var crossing := Motion.new(CANVAS, [_actor(Vector2(180, 200)), zone])
	var writes := crossing.move(Vector2(40, 0))
	_check(writes == [{"edge": true}, {"edge": false}] and not crossing.inside_trigger("edge"), "起点和终点贴边时开关状态错误")
	_times(crossing, [0.0, 1.0], "两端恰好贴边")
	var corner := Motion.new(CANVAS, [
		_actor(Vector2(100, 100)), block.merged({"width": 200}, true), block.merged({"height": 200}, true),
	])
	corner.move(Vector2(200, 200))
	_position(corner, Vector2(180, 180), "同时撞到两道墙")
	corner.move(Vector2(150, -80))
	_position(corner, Vector2(180, 100), "从墙角沿一面墙离开")


func _thin_areas() -> void:
	var tiny := {"width": 1, "height": 1, "worldScale": 0.01}
	var beam := _trigger(_wall(Vector2(200, 100), tiny), "thin")
	var motion := Motion.new(CANVAS, [_actor(Vector2(100, 100), tiny), beam, _wall(Vector2(300, 100), tiny)])
	var writes := motion.move(Vector2(1000000, 0))
	_position(motion, Vector2(299.99, 100), "高速撞上最小倍率的薄墙")
	_check(writes == [{"thin": true}, {"thin": false}], "高速穿越极窄区域时合并了不同时间的事件")
	_times(motion, [0.00009999, 0.00010001], "极窄触发区")


func _canvas_and_spawn() -> void:
	var traits := {"width": 80, "height": 20, "worldRotation": 90, "worldScale": 1.5}
	var box := Motion.new(CANVAS, [_actor(Vector2(100, 100), traits)])
	box.move(Vector2(-200, 700))
	_position(box, Vector2(15, 540), "画布边界使用旋转缩放后的半宽高")
	_check(not box.valid_center(Vector2(14.9, 540)) and not box.valid_center(Vector2(15, 540.1)), "接受了越界矩形快照")
	_check(not box.valid_center(Vector2(INF, 100)) and not box.valid_center(Vector2(100, NAN)), "接受了非有限坐标")
	var disk := Motion.new(CANVAS, [_actor(Vector2(100, 100), traits.merged({"shape": "circle"}))])
	disk.move(Vector2(-200, 700))
	_position(disk, Vector2(15, 585), "画布边界使用圆形半径")
	var overlap := Motion.new(CANVAS, [
		_actor(Vector2(285, 300), {"shape": "circle"}), _wall(Vector2(300, 300), {"shape": "circle"}),
	])
	_check(overlap.valid_center(overlap.center) and not overlap.valid_center(Vector2(286, 300)), "重叠出生点的快照允许继续深入")
	overlap.move(Vector2(100, 0))
	_position(overlap, Vector2(285, 300), "重叠出生时禁止穿过圆形实体")
	overlap.move(Vector2(-10, 0))
	_position(overlap, Vector2(275, 300), "重叠出生时允许退出实体")
	overlap.move(Vector2(100, 0))
	_position(overlap, Vector2(280, 300), "退出实体后重新碰撞")
