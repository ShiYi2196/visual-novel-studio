extends SceneTree

const PlayerScene = preload("res://main.tscn")
const PREFIX := "story-flow-transition"
const KEYS := {"advance": KEY_SPACE, "pause": KEY_F6, "resume": KEY_F6, "save": KEY_F2, "load": KEY_F3,
	"back": KEY_BACKSPACE, "skip": KEY_S, "second": KEY_2}

var _player: Node
var _directory: String
var _probes: Dictionary
var _last := {}
var _ports: Array[String] = []
var _errors: Array[String] = []
var _moment := "启动"


func _initialize() -> void:
	_run.call_deferred()


func _check(ok: bool, message: String) -> void:
	if not ok:
		_errors.append(_moment + "：" + message)
		push_error(_errors.back())


func _position(info: Dictionary) -> void:
	_last = {"nodeId": info.nodeId, "lineId": info.get("lineId"), "hotspots": info.get("hotspots", [])}


func _press(code: Key) -> void:
	for down in [true, false]:
		var event := InputEventKey.new()
		event.keycode = code
		event.pressed = down
		root.push_input(event, true)


func _click(point: Dictionary) -> void:
	for down in [true, false]:
		var event := InputEventMouseButton.new()
		event.position = Vector2(point.x, point.y) * root.get_visible_rect().size
		event.global_position = event.position
		event.button_index = MOUSE_BUTTON_LEFT
		event.pressed = down
		root.push_input(event, true)


func _draw_frame() -> void:
	await process_frame
	await RenderingServer.frame_post_draw


func _advance(step: Dictionary) -> void:
	_ports.clear()
	if step.has("key"):
		_press(KEYS[step.key])
	if step.has("click"):
		_click(step.click)
	if step.has("tick"):
		_player.story.tick(step.tick)
	if step.has("width"):
		var target := Vector2i(int(step.width), roundi(step.width * 9.0 / 16.0))
		root.size = target
		await _draw_frame()
		_check(root.size == target, "窗口没有切换到指定尺寸：%s / %s" % [root.size, target])
	await _draw_frame()


func _capture(label: String) -> Dictionary:
	var image := root.get_texture().get_image()
	var file := "%s-%s.png" % [PREFIX, label]
	_check(root.visible and not image.is_empty() and image.get_size() == root.size, "窗口不可见、截图为空或尺寸不符：" + file)
	if image.is_empty():
		return {}
	_check(image.save_png(_directory.path_join(file)) == OK, "截图保存失败：" + file)
	var colors := {}
	for marker in _probes:
		var point: Dictionary = _probes[marker]
		var pixel := Vector2i(Vector2(image.get_size()) * Vector2(point.x, point.y))
		colors[marker] = "#" + image.get_pixelv(pixel).to_html(false)
	return {"file": file, "rgb": colors}


func _stage_only(label: String) -> Dictionary:
	_press(KEY_H)
	_press(KEY_F8)
	await _draw_frame()
	_check(not _player.stage.dialogue_visible(), "隐藏当前对白失败")
	var picture := _capture(label + "-bare")
	_press(KEY_F8)
	_press(KEY_H)
	await _draw_frame()
	_check(_player.stage.dialogue_visible(), "还原当前对白失败")
	return picture


func _flow(step: Dictionary) -> Dictionary:
	var state: Dictionary = _player.story._flow.snapshot()
	var cover: Dictionary = state.cover
	var expected: Dictionary = step.get("cover", {})
	var waiting: bool = _player.story._cover_wait
	var visible: bool = _player.stage._transition.is_visible_in_tree()
	var blocking: bool = expected.get("mode") == "color" and step.elapsed < expected.outDuration + expected.hold
	_check(waiting == blocking, "只有经过颜色的淡出及停留阶段应阻塞剧情")
	_check(visible == (not expected.is_empty()), "过渡层可见性不符：" + str(visible))
	_check(cover.is_empty() == expected.is_empty(), "过渡未启动或完成后仍有残留：" + str(cover.get("mode")))
	var fields := {}
	for field in ["mode", "duration", "color", "outDuration", "hold", "inDuration"]:
		if cover.has(field):
			fields[field] = cover[field]
	for field in expected:
		_check(fields.get(field) == expected[field], "过渡 %s 应为 %s，实际 %s" % [field, expected[field], fields.get(field)])
	if not expected.is_empty():
		_check(is_equal_approx(state.elapsed, step.elapsed), "手动时钟应为 %s 秒，实际 %s 秒" % [step.elapsed, state.elapsed])
	return {"cover": fields, "elapsed": state.elapsed, "waiting": waiting, "visible": visible}


func _sample(step: Dictionary, line: Dictionary) -> Dictionary:
	var stage = _player.stage
	var text: String = line.get("text", "")
	var shown := ""
	for body: RichTextLabel in stage.find_children("*", "RichTextLabel", true, false):
		if body.is_visible_in_tree():
			var content := body.get_parsed_text()
			shown += content if body.visible_characters < 0 else content.left(body.visible_characters)
	_check(not _player.is_processing(), "实机自动剧情时钟没有关闭")
	_check(paused == step.get("paused", false), "暂停状态不符")
	_check(_last.get("nodeId") == step.node, "剧情位置不符：" + str(_last))
	if not line.is_empty():
		_check(_last.get("lineId") == line.id, "台词定位不符：" + str(_last))
	if line.has("background"):
		_check(_player.story._scene.background == line.background, "舞台背景与编辑预演不一致：%s / %s" % [_player.story._scene.background, line.background])
	_check(stage.dialogue_visible() == (not text.is_empty()) and stage.text_complete() and shown == text,
		"即时对白应为「%s」，实际「%s」" % [text, shown])
	var expected_ports := [step.port] if step.has("port") else []
	_check(_ports == expected_ports, "互动应提交 %s，实际 %s" % [expected_ports, _ports])
	if step.node == "inspect":
		_check(_last.hotspots == [{"id": "wait_here", "status": "available"}, {"id": "take", "status": "available"}], "切换前引航灯不可点击")
	if step.node == "search":
		_check(_last.hotspots == [{"id": "echo", "status": "object"}, {"id": "sail", "status": "available"}], "旧灯残影进入了新舞台的可点击对象")
	return {"position": _last, "text": shown, "ports": _ports.duplicate(), "paused": paused, "flow": _flow(step),
		"width": root.size.x, "height": root.size.y}


func _prepared_id(identity: String) -> int:
	var assets = _player.stage._assets
	for frame in 120:
		if assets._prepared.has(identity):
			return assets._prepared[identity].get_instance_id()
		await process_frame
	_check(false, "下一处背景没有在阅读时准备好：" + identity)
	return 0


func _check_transition_images(source_id: int, target_id: int) -> void:
	var stage = _player.stage
	var overlay = stage._transition
	_check(stage._world._background._current.get_instance_id() == target_id, "新背景没有复用预读纹理")
	_check(overlay._surface != null and overlay._retained.is_empty(), "旧画面尚未接手或留下临时强引用")
	if overlay._surface != null:
		var frozen = overlay._surface.get_child(0).get_child(0)
		_check(frozen._background._current.get_instance_id() == source_id, "生成旧场景时重新读取了背景")


func _run() -> void:
	if DisplayServer.get_name() == "headless":
		push_error("剧情过渡验收必须启动真实 Godot 窗口")
		quit(1)
		return
	_directory = OS.get_cmdline_user_args()[0].replace("\\", "/").get_base_dir()
	var plan: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(_directory.path_join(PREFIX + "-plan.json")))
	_probes = plan.probes
	_player = PlayerScene.instantiate()
	_player.story.changed.connect(_position)
	_player.story.failed.connect(func(message: String): _check(false, message))
	_player.stage.interacted.connect(func(port: String, _instance: int): _ports.append(port))
	root.add_child(_player)
	_player.set_process(false)
	_player.stage._toolbar.toggle_pin()
	var samples := []
	var port_id := 0
	for step: Dictionary in plan.steps:
		_moment = "第 %d 步 %s，%s，推进 %s 秒" % [samples.size() + 1, step.node, step.get("key", step.get("click", "采样")), step.get("tick", 0)]
		var frame_name: String = step.get("frame", {}).get("name", "")
		var source_id := 0
		var target_id := 0
		if frame_name == "live-click":
			port_id = _player.stage._assets.resident_image("green").get_instance_id()
		if frame_name in ["start", "jump"]:
			source_id = _player.stage._world._background._current.get_instance_id()
			target_id = await _prepared_id("blue" if frame_name == "start" else "green")
			if frame_name == "jump":
				_check(port_id != 0 and target_id == port_id, "过渡层销毁后丢失了即将再次使用的港口背景")
		if frame_name == "options":
			_check(_player.stage._assets._pending.is_empty() and _player.stage._assets._prepared.is_empty(), "尚未选择路线就开始预读分支背景")
		await _advance(step)
		if target_id != 0:
			_check_transition_images(source_id, target_id)
		var actual := _sample(step, plan.lines.get(step.node, {}))
		if step.has("frame"):
			actual.picture = _capture(step.frame.name)
			if step.frame.get("bare", false):
				actual.bare = await _stage_only(step.frame.name)
		samples.append({"expected": step, "actual": actual})
		if not _errors.is_empty():
			break
	var report := FileAccess.open(_directory.path_join(PREFIX + "-report.json"), FileAccess.WRITE)
	if report == null:
		push_error("无法保存剧情过渡验收记录")
		quit(1)
		return
	report.store_string(JSON.stringify({"display": DisplayServer.get_name(), "samples": samples, "errors": _errors}, "\t", false, true))
	report.close()
	if not _errors.is_empty():
		quit(1)
	else:
		print("VNS_STORY_FLOW_TRANSITION_ACCEPTED")
		_player.stage.command.emit("stop")
