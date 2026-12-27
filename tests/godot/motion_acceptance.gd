extends SceneTree

const PlayerScene = preload("res://main.tscn")
const KEYS := {"advance": KEY_SPACE, "pause": KEY_F6, "resume": KEY_F6, "save": KEY_F2, "load": KEY_F3, "back": KEY_BACKSPACE}
const ACTOR_FIELDS := ["x", "y", "scale", "rotation", "opacity"]
const CAMERA_FIELDS := ["x", "y", "zoom", "rotation"]

var _player: Node
var _last := {}
var _writes := []
var _errors: Array[String] = []
var _moment := ""
var _panel_hides := 0
var _face_textures := {}
var _first_blend := {}
var _reference_frames := {}
var _portrait_id := 0


func _initialize() -> void:
	_run.call_deferred()


func _check(ok: bool, message: String) -> void:
	if not ok:
		_errors.append(_moment + "：" + message)
		push_error(_errors.back())


func _trace(packet: Dictionary) -> void:
	for entry: Dictionary in packet.entries:
		if entry.kind == "write" and entry.variableId == "motion_step":
			_check(_player.story._remaining == 0.0, "等待尚未结束就执行了对象事件")
			_writes.append(entry.stack[0].get("objectEvent", {}))


func _key(action: String) -> void:
	if action == "advance":
		_player.stage.finish_text()
	for down in [true, false]:
		var event := InputEventKey.new()
		event.keycode = KEYS[action]
		event.pressed = down
		root.push_input(event, true)


func _click(point: Dictionary) -> void:
	var interaction: Control = _player.stage._interaction
	var position := interaction.get_global_transform() * (Vector2(point.x, point.y) * interaction.size)
	for down in [true, false]:
		var event := InputEventMouseButton.new()
		event.button_index = MOUSE_BUTTON_LEFT
		event.position = position
		event.global_position = position
		event.pressed = down
		root.push_input(event, true)


func _fields(source: Dictionary, names: Array) -> Dictionary:
	var result := {}
	for field in names:
		result[field] = source.get(field)
	return result


func _point(value: Vector2) -> Dictionary:
	return {"x": value.x, "y": value.y}


func _actors(group: Dictionary) -> Dictionary:
	var poses := {}
	for identifier in group:
		poses[identifier] = _fields(group[identifier], ACTOR_FIELDS)
	return poses


func _portraits() -> Dictionary:
	var world = _player.stage._world
	var poses := {}
	for identifier in world._portraits:
		var sprite: TextureRect = world._portraits[identifier]._front
		_check(sprite.is_visible_in_tree() and sprite.texture != null, identifier + " 缺少可见立绘")
		var anchor: Vector2 = (sprite.position + sprite.pivot_offset) / world.size
		poses[identifier] = {"x": anchor.x, "y": anchor.y, "scale": sprite.scale.x, "scaleY": sprite.scale.y,
			"rotation": sprite.rotation_degrees, "opacity": sprite.modulate.a}
		var outgoing: TextureRect = world._portraits[identifier]._outgoing
		if outgoing != null:
			poses[identifier].outgoing = outgoing.modulate.a
	return poses


func _sample() -> Dictionary:
	var story = _player.story
	var scene: Dictionary = story._scene
	var world: Control = story._stage._world
	var result := {"lineId": _last.get("lineId", ""), "nodeId": _last.get("nodeId", ""), "waiting": story._waiting,
		"remaining": story._remaining, "paused": paused, "writes": _writes.size(), "step": story._variables.get("motion_step"),
		"actors": _actors(scene.actors), "departing": _actors(scene.departing), "portraits": _portraits(),
		"camera": _fields(scene.camera, CAMERA_FIELDS), "shake": _point(scene.get("shake", Vector2.ZERO)),
		"world": {"x": world.position.x, "y": world.position.y, "scaleX": world.scale.x, "scaleY": world.scale.y, "rotation": world.rotation_degrees}}
	if story._waiting == "interaction":
		var interaction = story._stage._interaction
		_check(interaction.visible and interaction._areas.size() == 1, "当前应有一个可点击的角色热区")
		if interaction._areas.size() == 1:
			var rect: Rect2 = interaction._areas[0]
			var origin: Vector2 = rect.position / interaction.size
			var extent: Vector2 = rect.size / interaction.size
			result.area = {"x": origin.x, "y": origin.y, "width": extent.x, "height": extent.y}
	return result


func _compare(label: String, actual: Dictionary, expected: Dictionary, tolerance: float = 0.00001) -> void:
	for field in expected:
		var value: Variant = actual.get(field)
		var matches := (value is float or value is int) and absf(float(value) - float(expected[field])) <= tolerance
		_check(matches, "%s.%s 期望 %s，实际 %s" % [label, field, expected[field], value])


func _check_reuse(actual: Dictionary, step: Dictionary) -> void:
	var cast: Dictionary = _player.stage._world._portraits
	_check(cast.size() == 1, "切换表情时没有保留单个角色")
	if cast.size() != 1:
		return
	var portrait = cast.values()[0]
	var asset: String = "normal" if step.lineId == "walking" or step.get("reference") == "face_return" else "surprised"
	var texture_id: int = portrait._front.texture.get_instance_id()
	actual.faceTexture = str(texture_id)
	_check(portrait._front_id == asset and _face_textures.get_or_add(asset, texture_id) == texture_id, "表情贴图错用或切回时重新解码")
	if step.lineId == "walking":
		return
	if step.elapsed == 0.25:
		_check(portrait._outgoing != null and portrait._outgoing.material != null, "换表情没有过渡层或混合材质")
		if portrait._outgoing == null or portrait._outgoing.material == null:
			return
		var objects := {"layer": str(portrait._outgoing.get_instance_id()), "material": str(portrait._outgoing.material.get_instance_id())}
		if _first_blend.is_empty():
			_first_blend = objects
		actual.blend = objects
		_check(_first_blend == objects, "同一角色的过渡层或材质被重建")
		_check(portrait._outgoing.material.get_shader_parameter("incoming") == portrait._front.texture, "混合材质仍绑定上一张表情")
	elif step.elapsed == 0.5:
		_check(portrait._outgoing == null and not portrait._spare.visible and portrait._spare.texture == null,
			"渐变完成后仍有上一张立绘的图层或纹理")
		_check(portrait._blend.get_shader_parameter("incoming") == null, "闲置的过渡材质仍持有图片")


func _compare_frame(image: Image, step: Dictionary, actual: Dictionary) -> void:
	var extent := Vector2(image.get_size())
	var face := Rect2i(Vector2i(extent * Vector2(0.03, 0.15)), Vector2i(extent * Vector2(0.45, 0.46)))
	var panel := Rect2i(Vector2i(extent * Vector2(0.52, 0.77)), Vector2i(extent * Vector2(0.38, 0.17)))
	var pixels := {"portrait": hash(image.get_region(face).get_data())}
	if step.remaining > 0.0:
		pixels.panel = hash(image.get_region(panel).get_data())
	var key := "%s-%d" % [step.reference, roundi(step.elapsed * 32.0)]
	actual.pixels = pixels
	if step.lineId == step.reference:
		_reference_frames[key] = pixels
		if step.elapsed == 0.5:
			_check(pixels.portrait != _reference_frames[step.reference + "-0"].portrait, "对照区未采到表情变化")
	else:
		_check(_reference_frames.get(key) == pixels, "角色或空底板与同一时刻的直接换表情画面不一致：" + key)


func _verify(actual: Dictionary, step: Dictionary, events: Array) -> void:
	var remaining := float(step.get("remaining", 0))
	var waiting := "interaction" if step.has("area") else ("line" if remaining == 0.0 else "")
	_check(actual.lineId == step.lineId and actual.waiting == waiting, "剧情定位或等待状态错误：%s / %s" % [actual.lineId, actual.waiting])
	_check(actual.paused == step.get("paused", false), "玩家暂停状态错误")
	if step.lineId == "same":
		_check(_player.story._variables.get("motion_instant") == 2, "续显前和两次续显之间的即时蓝图没有依序写入参数")
	if step.lineId == "exchange":
		_check(_player.story._variables.get("motion_instant") == 3, "换人前的即时蓝图被错误延后至退场结束")
	if step.lineId in ["branch_change", "branch_same"]:
		_check(actual.routeCount == 1, "跨段落寻找下一句时漏掉或重复执行了中间的赋值")
		_check(actual.nodeId == ("surprise" if step.lineId == "branch_change" else "answer"), "没有按实际参数进入分支")
	if step.lineId in ["walking", "branch_change"] or step.has("reference"):
		_check_reuse(actual, step)
	if step.has("reference") or step.lineId == "face_repeat":
		var portraits: Dictionary = _player.stage._world._portraits
		_check(portraits.size() == 1 and portraits.values()[0].get_instance_id() == _portrait_id, "续显期间重建了角色节点")
	if step.lineId in ["face_graph", "face_repeat", "face_sheet", "face_cue", "face_narration"]:
		var expected_count := {"face_graph": 4, "face_repeat": 5, "face_sheet": 10, "face_cue": 11, "face_narration": 12}
		var completed: int = expected_count[step.lineId]
		if step.lineId in ["face_graph", "face_cue"] and remaining > 0.0:
			completed -= 1
		actual.marker = _player.story._variables.get("motion_instant")
		_check(actual.marker == completed, "说话人蓝图重复执行、漏执行或越过等待写入了参数")
	if step.lineId in ["face_fast", "face_reverse"]:
		var cast: Dictionary = _player.stage._world._portraits
		_check(cast.size() == 1, "快速换句期间立绘实例数量变化")
		if cast.size() == 1:
			var portrait = cast.values()[0]
			var reversing: bool = step.lineId == "face_reverse"
			var expected: float = 0.75 + 0.5 * step.elapsed if reversing else 2.0 * step.elapsed
			_check(portrait._front_id == ("surprised" if reversing else "normal"), "快速切换后显示的表情不对")
			var previous: float = portrait._outgoing.modulate.a if portrait._outgoing != null else 0.0
			_check(is_equal_approx(portrait._front.modulate.a, expected) and is_equal_approx(previous, 1.0 - expected), "切回或读档后表情混合比例突变")
	if step.lineId in ["approach_line", "turn_line", "same", "expressions", "replay", "exchange", "empty", "continuing",
			"branch_change", "branch_same"] or step.lineId.begins_with("face_"):
		_check(_player.stage.dialogue_visible(), "连续换句时对话栏消失")
		if step.get("key", "") != "load":
			_check(_panel_hides == 0, "对话栏在同一帧内被隐藏后重新显示")
		if remaining > 0.0:
			var dialogue = _player.stage._dialogue
			_check(dialogue._holding and not _player.stage.page_visible("line"), "等待动画时未禁用旧对白交互")
			var same_speaker: bool = step.lineId in ["face_sheet", "face_cue", "face_sound", "face_sound_graph", "face_sound_sheet"]
			var speaker: String = _player.story._line.speaker if same_speaker else ""
			_check(not same_speaker or not speaker.is_empty(), "同一发言人续显缺少姓名样本")
			_check(dialogue._speaker.text == speaker, "过渡中姓名没有随发言人正确保留或清除")
			if same_speaker and dialogue._page != null and dialogue._page.speaker != null:
				_check(dialogue._page.speaker.is_visible_in_tree() and dialogue._page.speaker.text == speaker, "自定义姓名栏在过渡期间消失")
			_check(dialogue._body.get_parsed_text().is_empty()
				and not dialogue._hint.visible and dialogue._rich_text._indicator_id.is_empty(), "等待动画时残留了上句内容")
	_compare("剧情", actual, {"remaining": remaining, "step": step.writes, "writes": step.writes})
	_check(_writes == events.slice(0, int(step.writes)), "对象事件来源、顺序或执行次数错误：" + str(_writes))
	var departing: Dictionary = step.get("departing", {})
	_check(actual.portraits.size() == step.actors.size() + departing.size(), "绘制实例有误：" + str(actual.portraits.keys()))
	if step.has("outgoing"):
		for identifier in actual.portraits:
			var portrait: Dictionary = actual.portraits[identifier]
			_check(portrait.has("outgoing") == step.outgoing.has(identifier), "不应新增或丢失旧表情层：" + identifier)
			if step.outgoing.has(identifier):
				_compare("旧表情 " + identifier, portrait, {"outgoing": step.outgoing[identifier]})
	for group in ["actors", "departing"]:
		var expected: Dictionary = step.get(group, {})
		_check(actual[group].size() == expected.size(), group + " 角色集合有误：" + str(actual[group].keys()))
		for identifier in expected:
			var pose: Dictionary = expected[identifier]
			_compare(group + "." + identifier, actual[group].get(identifier, {}), pose)
			_compare("立绘 " + identifier, actual.portraits.get(identifier, {}), pose.merged({"scaleY": pose.scale}))
	var camera: Dictionary = step.get("camera", {"x": 0, "y": 0, "zoom": 1, "rotation": 0})
	var shake: Dictionary = step.get("shake", {"x": 0, "y": 0})
	_compare("镜头", actual.camera, camera)
	_compare("画布震动", actual.shake, shake)
	var canvas: Vector2 = _player.stage._world.size
	var position := Vector2(camera.x, camera.y) * canvas + Vector2(shake.x, shake.y)
	_compare("实际画布", actual.world, {"x": position.x, "y": position.y, "scaleX": camera.zoom, "scaleY": camera.zoom, "rotation": camera.rotation}, 0.0001)
	if step.has("area"):
		_check(actual.nodeId == "motion_inspect", "没有停留在跟随角色的互动节点")
		_compare("角色热区", actual.get("area", {}), step.area, 0.0001)
	_check(not _player.is_processing() and _player.stage._missing.is_empty(), "自动时钟仍在运行或舞台缺少图片")


func _run() -> void:
	if DisplayServer.get_name() == "headless":
		push_error("演出验收必须启动真实 Godot 窗口")
		quit(1)
		return
	var directory := OS.get_cmdline_user_args()[0].replace("\\", "/").get_base_dir()
	var plan: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(directory.path_join("motion-plan.json")))
	for source: Dictionary in plan.events:
		source.actionIndex = int(source.actionIndex)
	_player = PlayerScene.instantiate()
	_player.story.changed.connect(func(info: Dictionary): _last = info.duplicate(true))
	_player.story.trace.packet_ready.connect(_trace)
	root.add_child(_player)
	_player.set_process(false)
	await process_frame
	_player.stage._dialogue.visibility_changed.connect(func() -> void:
		if not _player.stage._dialogue.visible:
			_panel_hides += 1)
	await RenderingServer.frame_post_draw
	var samples := []
	for step: Dictionary in plan.steps:
		_panel_hides = 0
		_moment = "第 %d 步 %s，局部时间 %s 秒" % [samples.size() + 1, step.lineId if step.lineId else "互动", step.elapsed]
		if step.get("key") == "advance" and (step.has("reference") or step.lineId == "face_repeat"):
			var cast: Dictionary = _player.stage._world._portraits
			_portrait_id = cast.values()[0].get_instance_id() if cast.size() == 1 else 0
		if step.has("key"):
			_key(step.key)
		if step.has("click"):
			_click(step.click)
		if step.has("tick"):
			_player.story.tick(step.tick)
		if step.has("shot"):
			_player.stage.finish_text()
		var image: Image
		if step.has("shot") or step.has("reference"):
			await process_frame
			await RenderingServer.frame_post_draw
			image = root.get_texture().get_image()
			_check(root.visible and not image.is_empty(), "窗口不可见或渲染结果为空")
		if step.has("shot"):
			_check(image.save_png(directory.path_join("motion-%s.png" % step.shot)) == OK, "无法保存演出截图")
		var actual := _sample()
		if step.has("reference"):
			_compare_frame(image, step, actual)
		actual.routeCount = _player.story._variables.get("motion_routes")
		actual.panelHides = _panel_hides
		actual.panelVisible = _player.stage.dialogue_visible()
		samples.append({"expected": step, "actual": actual})
		_verify(actual, step, plan.events)
		if not _errors.is_empty():
			break
	var report := FileAccess.open(directory.path_join("motion-report.json"), FileAccess.WRITE)
	report.store_string(JSON.stringify({"display": DisplayServer.get_name(), "window": _point(Vector2(root.size)), "events": _writes,
		"samples": samples, "errors": _errors}, "\t", false, true))
	report.close()
	if not _errors.is_empty():
		quit(1)
	else:
		print("VNS_MOTION_ACCEPTED")
		_player.stage.command.emit("stop")
