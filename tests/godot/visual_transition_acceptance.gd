extends SceneTree

const PlayerScene = preload("res://main.tscn")
const KEYS := {"advance": KEY_SPACE, "pause": KEY_F6, "resume": KEY_F6, "save": KEY_F2, "load": KEY_F3, "back": KEY_BACKSPACE, "cancel": KEY_ESCAPE}

var _player: Node
var _background: Image
var _events := []
var _serials := {}
var _errors: Array[String] = []
var _moment := "启动"


func _initialize() -> void:
	_run.call_deferred()


func _check(ok: bool, message: String) -> void:
	if not ok:
		_errors.append(_moment + "：" + message)
		push_error(_errors.back())


func _trace(packet: Dictionary) -> void:
	for entry: Dictionary in packet.entries:
		if entry.kind != "write" or entry.variableId != "visual_step":
			continue
		var source: Dictionary = entry.stack[0].get("objectEvent", {})
		_events.append(source)
		var story = _player.story
		var visuals = _player.stage._visuals
		var clip: Dictionary = story._clips[0] if story._clips.size() == 1 else {}
		_check(entry.value == _events.size() and story._remaining == 0.0, "对象事件序号不符或提前执行")
		_check(source.get("lineId") == story._line.get("id") and source.get("nodeId") == story._node_id, "对象事件来源与当前指令不符")
		match source.get("lineId"):
			"arrive", "dissolve":
				_check(clip.get("elapsed") == 1.0 and not clip.has("replace") and visuals._roots.has("postcard"), "等待显示事件早于入场或替换完成")
			"put_away":
				_check(story._clips.is_empty() and visuals._clips.is_empty() and visuals._roots.is_empty(), "等待隐藏事件早于整组清除")
			"fade":
				_check(clip.get("replace", {}).get("elapsed") == 0.0, "非等待显示事件没有紧跟替换指令")
			"dismiss":
				_check(clip.get("exiting", {}).get("elapsed") == 0.0 and visuals._roots.is_empty(), "非等待隐藏事件未在解除绑定时执行")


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
		event.pressed = down
		event.position = position
		event.global_position = position
		root.push_input(event, true)


func _point(value: Vector2) -> Dictionary:
	return {"x": value.x, "y": value.y}


func _layer(sprite: TextureRect, canvas: Vector2) -> Dictionary:
	var object: Dictionary = sprite.get("object")
	var center := (sprite.position + sprite.pivot_offset) / canvas
	var extent := sprite.size / canvas
	var asset_id := str(object.get("assetId", ""))
	var result := {"instanceId": object.instanceId, "assetId": asset_id, "node": sprite.get_instance_id(),
		"position": _point(sprite.position), "size": _point(sprite.size), "pivot": _point(sprite.pivot_offset),
		"x": center.x, "y": center.y, "width": extent.x, "height": extent.y, "alpha": sprite.modulate.a,
		"opacity": sprite.modulate.a if sprite.is_visible_in_tree() else 0.0}
	if result.opacity > 0.0:
		_check(sprite.texture != null and sprite.is_inside_tree(), "可见图层缺少真实纹理或未挂入窗口")
		_check(sprite.pivot_offset.is_equal_approx(sprite.size * 0.5) and sprite.scale.is_equal_approx(Vector2.ONE), "画片中心或缩放错误")
		if not asset_id.is_empty():
			_check(sprite.texture == _player.stage._assets.image(asset_id), "图层使用了错误的素材纹理：" + asset_id)
	if object.content == "group":
		var surface: SubViewport = sprite.get("surface")
		result.children = []
		for child in surface.get_children():
			if child is TextureRect:
				result.children.append(_layer(child, sprite.size))
	return result


func _logical(clip: Dictionary) -> Dictionary:
	var result := {"serial": int(clip.serial), "instanceId": clip.object.instanceId, "assetId": clip.object.get("assetId", ""),
		"elapsed": clip.elapsed, "skipEnter": clip.get("skipEnter", false)}
	for field in ["replace", "exiting"]:
		if clip.has(field):
			var phase: Dictionary = clip[field]
			result[field] = {"mode": phase.mode, "duration": phase.duration, "elapsed": phase.elapsed}
	if clip.has("replace"):
		result.frozen = []
		for old: Dictionary in clip.replace.fromLayers:
			result.frozen.append({"serial": old.serial, "instanceId": old.object.instanceId, "assetId": old.object.get("assetId", ""),
				"elapsed": old.elapsed, "skipEnter": old.get("skipEnter", false), "opacity": old.opacity, "offsetX": old.offsetX})
	return result


func _sample() -> Dictionary:
	var story = _player.story
	var visuals = _player.stage._visuals
	var result := {"lineId": story._line.get("id", ""), "nodeId": story._node_id, "waiting": story._waiting, "remaining": story._remaining,
		"paused": paused, "writes": _events.size(), "value": story._variables.get("visual_step"), "clips": [], "layers": [], "roots": {}}
	for clip: Dictionary in story._clips:
		result.clips.append(_logical(clip))
	for serial in visuals._clips:
		var layer := _layer(visuals._clips[serial], visuals.size)
		layer.serial = serial
		result.layers.append(layer)
	for identifier in visuals._roots:
		result.roots[identifier] = visuals._roots[identifier].get_instance_id()
	if story._waiting == "interaction":
		var interaction = _player.stage._interaction
		result.statuses = story._interaction.statuses.duplicate(true)
		result.areas = []
		for area: Rect2 in interaction._areas:
			var center: Vector2 = area.get_center() / interaction.size
			var extent: Vector2 = area.size / interaction.size
			result.areas.append({"x": center.x, "y": center.y, "width": extent.x, "height": extent.y})
	return result


func _compare(label: String, actual: Dictionary, expected: Dictionary, fields: Array) -> void:
	for field in fields:
		var value: Variant = actual.get(field)
		var matches := (value is float or value is int) and absf(float(value) - float(expected[field])) < 0.00001
		_check(matches, "%s.%s 期望 %s，实际 %s" % [label, field, expected[field], value])


func _verify_layers(layers: Array, expected: Array) -> void:
	var visible := layers.filter(func(layer: Dictionary): return layer.opacity > 0.0)
	for view: Dictionary in expected:
		if view.opacity <= 0.0:
			continue
		var index := visible.find_custom(func(layer: Dictionary): return layer.instanceId == view.instanceId and layer.assetId == view.assetId)
		var label := "%s/%s" % [view.instanceId, view.assetId]
		_check(index >= 0, "缺少可见图层：" + label)
		if index >= 0:
			_compare(label, visible[index], view, ["x", "y", "width", "height", "opacity"])
			visible.remove_at(index)
	_check(visible.is_empty(), "多余的可见图层：" + str(visible))


func _verify_clip(actual: Dictionary, expected: Dictionary) -> void:
	var clip: Dictionary = actual.clips[0]
	var current: Dictionary = expected.layers[0]
	var identifier: String = current.instanceId
	var identity := identifier + "/" + str(current.assetId)
	_check(clip.instanceId == identifier and clip.assetId == current.assetId, "当前逻辑片段引用错误")
	if not _serials.has(identity):
		_check(not _serials.values().has(clip.serial), "替换时复用了旧片段序号")
		_serials[identity] = clip.serial
	_check(_serials[identity] == clip.serial and clip.skipEnter == expected.skipEnter, "同款重播、恢复换代或入场跳过标记错误")
	_compare("片段", clip, expected, ["elapsed"])
	for field in ["replace", "exiting"]:
		_check(clip.has(field) == expected.has(field), "过渡生命周期错误：" + field)
		if clip.has(field) and expected.has(field):
			_check(clip[field].mode == expected[field].mode, "过渡模式错误：" + field)
			_compare(field, clip[field], expected[field], ["elapsed", "duration"])
	var frozen: Array = clip.get("frozen", [])
	_check(frozen.size() == expected.layers.size() - 1, "连续替换未完整冻结原画面")
	for previous: Dictionary in expected.layers.slice(1):
		var serial: Variant = _serials.get(previous.instanceId + "/" + previous.assetId)
		var old_index := frozen.find_custom(func(old: Dictionary): return old.serial == serial)
		_check(old_index >= 0, "冻结层丢失了原始片段序号：" + previous.assetId)
		if old_index >= 0:
			var old: Dictionary = frozen[old_index]
			_check(old.instanceId == identifier and old.assetId == previous.assetId and old.skipEnter == previous.skipEnter, "冻结层身份或入场状态错误")
			_compare("冻结层 " + previous.assetId, old, previous, ["elapsed"])
	_check(actual.layers.size() <= expected.layers.size(), "旧图层未释放")
	_verify_layers(actual.layers, expected.layers)
	var index: int = actual.layers.find_custom(func(layer: Dictionary): return layer.serial == clip.serial)
	if current.opacity > 0.0:
		_check(index >= 0, "没有当前序号对应的真实图层")
	if index >= 0:
		var layer: Dictionary = actual.layers[index]
		_check(layer.assetId == current.assetId and layer.instanceId == identifier, "当前序号指向旧图层")
		if expected.has("children"):
			_verify_layers(layer.get("children", []), expected.children)
	if expected.has("exiting") or index < 0:
		_check(actual.roots.is_empty(), "离场或无当前层时仍能绑定道具")
	elif current.opacity > 0.0 or not actual.roots.is_empty():
		_check(actual.roots.size() == 1 and actual.roots.get(identifier) == actual.layers[index].node, "可绑定根没有指向当前真实实例")


func _verify(actual: Dictionary, step: Dictionary, events: Array) -> void:
	var interaction := step.has("hotspot")
	var waiting := "interaction" if interaction else ("line" if step.remaining == 0.0 else "")
	_check(actual.waiting == waiting and (actual.nodeId if interaction else actual.lineId) == step.position, "剧情位置或等待状态错误")
	_check(actual.paused == step.get("paused", false), "暂停状态错误")
	_compare("剧情", actual, step, ["remaining", "writes"])
	_check(actual.value == step.get("value", step.writes) and _events == events.slice(0, int(step.writes)), "对象事件来源、顺序、次数或存档值错误")
	_check(not _player.is_processing() and not _player.story._broken, "自动时钟仍在推进或剧情已出错")
	_check(_player.stage._missing.is_empty() and _player.stage._visual_missing.is_empty(), "舞台缺少素材")
	if step.has("clip"):
		_check(actual.clips.size() == 1, "应当只有一个逻辑片段")
		if actual.clips.size() == 1:
			_verify_clip(actual, step.clip)
	else:
		_check(actual.clips.is_empty() and actual.layers.is_empty() and actual.roots.is_empty(), "道具到期后仍残留片段、图层或绑定")
	if interaction and actual.has("areas"):
		_check(_player.stage._interaction.is_visible_in_tree() and actual.statuses == [{"id": step.position + "_card", "status": step.hotspot}], "道具互动状态不符")
		var available: bool = step.hotspot == "available"
		_check(actual.areas.size() == int(available), "旧图层、透明层或离场层产生了错误热区")
		if available and actual.areas.size() == 1:
			_compare("真实热区", actual.areas[0], step.clip.layers[0], ["x", "y", "width", "height"])


func _shot(file: String, view: Dictionary) -> float:
	var image := root.get_texture().get_image()
	_check(root.visible and not image.is_empty() and image.get_size() == _background.get_size(), "窗口不可见、画面为空或窗口尺寸变化")
	if image.is_empty() or image.get_size() != _background.get_size():
		return 0.0
	_check(image.save_png(file) == OK, "截图保存失败：" + file)
	var difference := 0.0
	for row in range(-4, 5):
		for column in range(-4, 5):
			var pixel := Vector2i(Vector2(image.get_size()) * Vector2(view.x + column * view.width / 12.0, view.y + row * view.height / 12.0))
			var delta := image.get_pixelv(pixel) - _background.get_pixelv(pixel)
			difference += absf(delta.r) + absf(delta.g) + absf(delta.b)
	_check(difference / 81.0 > 0.01, "窗口中画片区域与空场背景无明显差异")
	return difference / 81.0


func _run() -> void:
	if DisplayServer.get_name() == "headless":
		push_error("道具过渡验收必须启动真实 Godot 窗口")
		quit(1)
		return
	var directory := OS.get_cmdline_user_args()[0].replace("\\", "/").get_base_dir()
	var plan: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(directory.path_join("visual-transition-plan.json")))
	for source: Dictionary in plan.events:
		source.actionIndex = int(source.actionIndex)
	_player = PlayerScene.instantiate()
	_player.story.trace.packet_ready.connect(_trace)
	root.add_child(_player)
	_player.set_process(false)
	await process_frame
	await RenderingServer.frame_post_draw
	_background = root.get_texture().get_image()
	var samples := []
	for step: Dictionary in plan.steps:
		_moment = "第 %d 步 %s" % [samples.size() + 1, step.position]
		if step.has("key"):
			_key(step.key)
		if step.has("click"):
			_click(step.click)
		if step.has("tick"):
			_player.story.tick(step.tick)
		if step.has("shot"):
			_player.stage.finish_text()
		await process_frame
		await RenderingServer.frame_post_draw
		var actual := _sample()
		if step.has("shot"):
			actual.screenshot = "visual-transition-%s.png" % step.shot
			actual.pixelDifference = _shot(directory.path_join(actual.screenshot), step.clip.layers[0])
		samples.append({"expected": step, "actual": actual})
		_verify(actual, step, plan.events)
		if not _errors.is_empty():
			break
	var report := FileAccess.open(directory.path_join("visual-transition-report.json"), FileAccess.WRITE)
	if report == null:
		push_error("无法写入道具过渡验收记录")
		quit(1)
		return
	report.store_string(JSON.stringify({"display": DisplayServer.get_name(), "window": _point(Vector2(root.size)), "events": _events,
		"samples": samples, "errors": _errors}, "\t", false, true))
	report.close()
	if not _errors.is_empty():
		quit(1)
	else:
		print("VNS_VISUAL_TRANSITIONS_ACCEPTED")
		_player.stage.command.emit("stop")
