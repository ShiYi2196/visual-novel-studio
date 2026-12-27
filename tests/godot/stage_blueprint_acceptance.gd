extends SceneTree

const PlayerScene = preload("res://main.tscn")
const KEYS := {"advance": KEY_SPACE, "resume": KEY_F6, "pause": KEY_F6, "back": KEY_BACKSPACE, "save": KEY_F2, "load": KEY_F3}
const POSE := ["x", "y", "scale", "rotation", "opacity"]

var _player: Node
var _plan: Dictionary
var _last := {}
var _site := {}
var _calls: Array[Dictionary] = []
var _nodes: Array[String] = []
var _steady_sprites := {}
var _errors: Array[String] = []
var _moment := "启动"


func _initialize() -> void:
	_run.call_deferred()


func _check(ok: bool, message: String) -> void:
	if not ok:
		_errors.append(_moment + "：" + message)
		push_error(_errors.back())


func _trace(packet: Dictionary) -> void:
	_site = packet.get("site", {})
	for entry: Dictionary in packet.entries:
		if entry.kind == "event":
			var invocation := {"graphId": entry.graphId, "invocationId": entry.invocationId, "inputs": []}
			var story = _player.story
			var action: Dictionary = story._graph_context
			var command: Dictionary = story._actions[story._action_index - 1]
			if command.has("inputBindings"):
				invocation.fixedInputs = command.get("inputs", {}).duplicate()
				invocation.inputBindings = command.inputBindings.duplicate()
				invocation.snapshot = action.get("inputs", {}).duplicate()
			if action.has("outputs"):
				invocation.outputs = action.outputs.duplicate()
			_calls.append(invocation)
		if entry.kind == "node":
			_check(_player.story._remaining == 0.0, "等待结束之前执行了后继节点")
			_nodes.append(entry.nodeId)
		if entry.kind == "input":
			_check(entry.sourceGraphId == entry.graphId and entry.sourcePinId == "value" and entry.available, "输入来源不正确")
			_calls.back().inputs.append({"nodeId": entry.nodeId, "pinId": entry.pinId, "sourceNodeId": entry.sourceNodeId, "value": entry.value})
		if entry.kind in ["node", "input", "write"]:
			_check(entry.invocationId == _calls.back().invocationId and entry.graphId == _calls.back().graphId, "执行轨迹串入其他调用")
	if packet.phase == "paused":
		_check(packet.reason == "breakpoint" and _site.get("entry") == "exec_in", "未在执行入口命中断点")
		_check(_site.get("graphId") == _calls.back().graphId and _site.get("invocationId") == _calls.back().invocationId, "断点未指向当前调用")


func _key(action: String) -> void:
	if action in ["advance", "save"]:
		_player.stage.finish_text()
	for down in [true, false]:
		var event := InputEventKey.new()
		event.keycode = KEYS[action]
		event.pressed = down
		root.push_input(event, true)
	if action == "save":
		var story = _player.story
		_check(story.save_error.is_empty() and not story._quick_save.temporary() and FileAccess.file_exists(story._book.quickSave.file),
			"未写入快存文件 " + story.save_error)


func _compare(label: String, actual: Dictionary, expected: Dictionary, tolerance: float = 0.00001) -> void:
	for field in expected:
		var value: Variant = actual.get(field)
		var matches: bool = value == expected[field]
		if value is float or value is int:
			matches = absf(float(value) - float(expected[field])) <= tolerance
		_check(matches, "%s.%s 期望 %s，实际 %s" % [label, field, expected[field], value])


func _cast(group: Dictionary) -> Dictionary:
	var result := {}
	for identifier in group:
		var actor: Dictionary = group[identifier]
		var pose := {"assetId": actor.assetId}
		for field in POSE:
			pose[field] = actor[field]
		result[identifier] = pose
	return result


func _portraits() -> Dictionary:
	var world = _player.stage._world
	var poses := {}
	for identifier in world._portraits:
		var sprite: TextureRect = world._portraits[identifier]._front
		_check(sprite.is_visible_in_tree() and sprite.texture != null, "立绘未挂载：" + identifier)
		var anchor: Vector2 = (sprite.position + sprite.pivot_offset) / world.size
		poses[identifier] = {"x": anchor.x, "y": anchor.y, "scale": sprite.scale.x, "scaleY": sprite.scale.y,
			"rotation": sprite.rotation_degrees, "opacity": sprite.modulate.a}
		if _plan.scenario == "hideOthers":
			var area: Rect2 = _player.stage.object_area({"objectTarget": {"kind": "actor"}, "objectId": identifier})
			poses[identifier].onScreen = area.has_area()
	return poses


func _check_cast(step: Dictionary) -> void:
	var story = _player.story
	var world = _player.stage._world
	var scene: Dictionary = story._scene
	_check(scene.background == _plan.backgroundId and world._background.is_visible_in_tree()
		and world._background._current == _player.stage._assets.image(_plan.backgroundId),
		"故事场景或屏幕背景错误")
	_check(world._cast.get_child_count() == step.actors.size() + step.get("departing", {}).size(), "实际角色图层数量错误")
	_check(scene.actors.get(_plan.persistentId, {}).get("lifetime") == "persistent", "持久角色丢失或显示范围改变")
	for identifier: String in step.get("steady", []):
		var portrait = world._portraits.get(identifier)
		_check(portrait != null and scene.actors.has(identifier), "续显角色消失：" + identifier)
		if portrait == null or not scene.actors.has(identifier):
			continue
		var sprite: TextureRect = portrait._front
		var original_id: int = _steady_sprites.get_or_add(identifier, sprite.get_instance_id())
		_check(original_id == sprite.get_instance_id(), "续显立绘被重建：" + identifier)
		_check(not story._motion._actors.has(identifier) and not scene.actors[identifier].has("previous") and portrait._outgoing == null,
			"续显角色重复入场或出现过渡层：" + identifier)


func _caption() -> float:
	var clips: Array = _player.story._clips
	var layers: Dictionary = _player.stage._visuals._clips
	_check(clips.size() == layers.size() and clips.size() <= 1, "字幕和渲染层数量不一致")
	if clips.is_empty():
		return 0.0
	var item: Dictionary = clips[0]
	var layer: TextureRect = layers.get(item.serial)
	_check(item.object.instanceId == _plan.get("captionId") and layer != null, "字幕实例不正确")
	if layer == null:
		return 0.0
	_check(layer.is_visible_in_tree() and layer.texture != null, "字幕未显示")
	return layer.modulate.a


func _sample(step: Dictionary) -> Dictionary:
	var story = _player.story
	var scene: Dictionary = story._scene
	var world: Control = _player.stage._world
	var results := {}
	for identifier in step.results:
		results[identifier] = story._variables.get(identifier)
	return {"lineId": _last.get("lineId", ""), "waiting": story._waiting, "remaining": story._remaining,
		"unlocked": story._state.unlocked_assets.keys(), "results": results,
		"paused": paused, "debugPaused": story.trace.paused, "site": _site, "nodes": _nodes.duplicate(),
		"position": story._variables.get(_plan.variableId) if _plan.scenario == "stage" else null, "background": scene.background,
		"actors": _cast(scene.actors), "departing": _cast(scene.departing),
		"portraits": _portraits(), "caption": _caption(), "camera": scene.camera.duplicate(),
		"shake": {"x": scene.shake.x, "y": scene.shake.y}, "world": {"x": world.position.x, "y": world.position.y,
		"scaleX": world.scale.x, "scaleY": world.scale.y, "rotation": world.rotation_degrees}}


func _verify(actual: Dictionary, step: Dictionary) -> void:
	var remaining := float(step.get("remaining", 0))
	var stopped := step.has("breakpoint")
	var waiting := "line" if remaining == 0.0 and not stopped else ""
	_check(actual.lineId == step.lineId and actual.waiting == waiting, "台词或等待状态错误：%s / %s" % [actual.lineId, actual.waiting])
	var holding: bool = waiting.is_empty() and step.lineId in ["departure", "replace"]
	_check(_player.stage.dialogue_visible() == (waiting == "line" or holding) and _player.stage._dialogue._holding == holding,
		"对话底板与蓝图等待状态不一致")
	_check(_player.stage.page_visible("line") == (waiting == "line"), "蓝图等待期间开放了对白交互")
	_check(actual.paused == (stopped or step.get("paused", false)) and actual.debugPaused == stopped, "暂停类型错误")
	_check(actual.site.get("nodeId") == step.get("breakpoint"), "断点位置错误：" + str(actual.site))
	var expected_nodes: Array = [step.node] if step.has("node") else step.get("nodes", [])
	_check(actual.nodes == expected_nodes, "节点执行次数或顺序错误：期望 %s，实际 %s" % [expected_nodes, actual.nodes])
	_check(actual.results == step.results, "剧情蓝图输入来源或接收结果错误：期望 %s，实际 %s" % [step.results, actual.results])
	if _player.story._in_graph and not _calls.is_empty() and _calls.back().has("snapshot"):
		var inputs: Dictionary = _player.story._graph_context.get("inputs", {})
		_check(inputs == _calls.back().snapshot, "等待期间调用输入发生变化：" + str(inputs))
	if waiting == "line":
		_compare("对白位置上报的故事参数", _last.get("variables", {}), step.results)
	_compare("剧情", actual, {"remaining": remaining, "caption": step.get("caption", 0)})
	if _plan.scenario == "hideOthers":
		_check_cast(step)
	else:
		_compare("剧情", actual, {"position": step.position})
	var shake: Dictionary = step.get("shake", {"x": 0, "y": 0})
	_compare("镜头", actual.camera, {"x": 0, "y": 0, "zoom": step.zoom, "rotation": 0})
	_compare("震动", actual.shake, shake)
	_compare("实际画布", actual.world, {"x": shake.x, "y": shake.y, "scaleX": step.zoom, "scaleY": step.zoom, "rotation": 0})
	_check(actual.portraits.size() == step.actors.size() + step.get("departing", {}).size(), "立绘数量错误")
	for group in ["actors", "departing"]:
		var cast: Dictionary = step.get(group, {})
		_check(actual[group].size() == cast.size(), group + " 角色数量错误")
		for identifier in cast:
			var pose: Dictionary = cast[identifier]
			_compare(identifier, actual[group].get(identifier, {}), pose)
			var sprite_pose := pose.duplicate()
			sprite_pose.erase("assetId")
			sprite_pose.scaleY = pose.scale
			if _plan.scenario == "hideOthers":
				sprite_pose.onScreen = pose.opacity > 0.0
			_compare("立绘 " + identifier, actual.portraits.get(identifier, {}), sprite_pose)
			if actual.portraits.has(identifier):
				var sprite: TextureRect = _player.stage._world._portraits[identifier]._front
				_check(sprite.texture == _player.stage._assets.image(pose.assetId), "说话人的实际立绘错误：" + identifier)
	_check(not _player.is_processing() and _player.stage._missing.is_empty() and _player.stage._visual_missing.is_empty(), "自动时钟开启或舞台缺少图片")


func _run() -> void:
	if DisplayServer.get_name() == "headless":
		push_error("蓝图舞台验收必须启动真实 Godot 窗口")
		quit(1)
		return
	var directory := OS.get_cmdline_user_args()[0].replace("\\", "/").get_base_dir()
	_plan = JSON.parse_string(FileAccess.get_file_as_string(directory.path_join("stage-blueprint-plan.json")))
	_player = PlayerScene.instantiate()
	_player.story.changed.connect(func(info: Dictionary): _last = info.duplicate(true))
	_player.story.failed.connect(func(message: String): _check(false, message))
	_player.story.trace.packet_ready.connect(_trace)
	root.add_child(_player)
	_player.set_process(false)
	await process_frame
	await RenderingServer.frame_post_draw
	var samples := []
	for step: Dictionary in _plan.steps:
		_moment = "第 %d 步 %s" % [samples.size() + 1, step.lineId]
		if step.has("key"):
			_key(step.key)
		if step.has("tick"):
			_player.story.tick(step.tick)
		if step.has("writeVariables"):
			_check(_player.story._in_graph and _player.story._remaining > 0.0, "修改输入来源时蓝图应仍在等待")
			for identifier: String in step.writeVariables:
				var problem: String = _player.story._state.write(identifier, step.writeVariables[identifier])
				_check(problem.is_empty(), "等待期间修改输入来源失败：" + identifier + " " + problem)
		if step.has("shot"):
			_player.stage.finish_text()
		if step.has("shot") or step.has("steady"):
			await process_frame
			await RenderingServer.frame_post_draw
		if step.has("shot"):
			var image := root.get_texture().get_image()
			_check(root.visible and not image.is_empty(), "窗口不可见或渲染结果为空")
			_check(image.save_png(directory.path_join("stage-blueprint-%s.png" % step.shot)) == OK, "无法保存蓝图舞台截图")
		var actual := _sample(step)
		samples.append({"expected": step, "actual": actual})
		_verify(actual, step)
		_nodes.clear()
		if not _errors.is_empty():
			break
	var report := FileAccess.open(directory.path_join("stage-blueprint-report.json"), FileAccess.WRITE)
	report.store_string(JSON.stringify({"display": DisplayServer.get_name(), "window": {"width": root.size.x, "height": root.size.y},
		"calls": _calls, "samples": samples, "errors": _errors}, "\t", false, true))
	report.close()
	if not _errors.is_empty():
		quit(1)
	else:
		print("VNS_STAGE_BLUEPRINT_ACCEPTED")
		_player.stage.command.emit("stop")
