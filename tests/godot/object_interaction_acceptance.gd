extends SceneTree

const PlayerScene = preload("res://main.tscn")
const WANG_EVENT := {"nodeId": "opening", "lineId": "opening_line_7", "actionIndex": 0}
const NOTE_EVENT := {"nodeId": "opening", "lineId": "opening_line_8", "actionIndex": 0}

var _last: Dictionary = {}
var _packet: Dictionary = {}
var _failed := false


func _initialize() -> void:
	_run.call_deferred()


func _check(ok: bool, message: String) -> void:
	if not ok:
		_failed = true
		push_error(message)


func _check_events(variables: Dictionary, moment: String, wang: int = 1, note: int = 1, total: int = 7) -> void:
	_check(variables.get("ai_wang_shows") == wang, "%s，王生出场事件应执行 %d 次" % [moment, wang])
	_check(variables.get("ai_note_shows") == note, "%s，字条显示事件应执行 %d 次" % [moment, note])
	var actual: Variant = variables.get("object_event_total")
	_check(actual == total, "%s，对象事件累计值应为 %d，实际为 %s" % [moment, total, str(actual)])


func _key(code: Key) -> void:
	for down in [true, false]:
		var event := InputEventKey.new()
		event.keycode = code
		event.pressed = down
		root.push_input(event, true)


func _click(point: Vector2) -> void:
	for down in [true, false]:
		var event := InputEventMouseButton.new()
		event.button_index = MOUSE_BUTTON_LEFT
		event.pressed = down
		event.position = point * root.get_visible_rect().size
		event.global_position = event.position
		root.push_input(event, true)


func _check_trace(graph_id: String, source: Dictionary = {}) -> void:
	var records: Array = _packet.entries.duplicate()
	_check(_packet.has("site") == paused, "暂停点与试玩状态不一致")
	if _packet.has("site"):
		records.append(_packet.site)
	_check(not records.is_empty(), "没有收到蓝图暂停点或轨迹")
	for record: Dictionary in records:
		_check(record.stack.size() == 1 and record.stack[0].graphId == graph_id and record.stack[0].id == record.invocationId, "蓝图调用根帧错误")
		if source.is_empty():
			_check(not record.stack[0].has("objectEvent"), "普通点击图不应携带对象事件来源")
		else:
			_check(record.stack[0].get("objectEvent") == source, "暂停点或轨迹未指向原始指令：" + str(source))


func _check_event_breakpoints(player: Node, point: Dictionary) -> void:
	var story = player.story
	story.debug({"action": "breakpoints", "breakpoints": story.trace.points + [point]}, 1)
	_key(KEY_F5)
	_check(not _packet.has("site") and _packet.entries.is_empty(), "重启后仍有上次对象事件的调试记录")
	story.tick(5.0)
	_check(paused and story.trace.paused, "王生出场未命中共享图断点")
	_check_trace(point.graphId, WANG_EVENT)
	_key(KEY_F6)
	_check_trace(point.graphId, WANG_EVENT)
	_key(KEY_F2)
	player.stage.finish_text()
	_key(KEY_SPACE)
	_check(paused and story.trace.paused, "字条显示未命中共享图断点")
	_check_trace(point.graphId, NOTE_EVENT)
	var before_clear := _packet
	story.debug({"action": "clear"}, 2)
	_check(_packet.generation > before_clear.generation and _packet.entries.is_empty(), "清空轨迹后仍有旧记录")
	_check(paused and _packet.revision == before_clear.revision + 1 and _packet.get("site") == before_clear.get("site"), "清空轨迹时不得中断暂停或改变调用帧")
	_check_trace(point.graphId, NOTE_EVENT)
	_key(KEY_F6)
	_check_trace(point.graphId, NOTE_EVENT)
	_check_events(story._variables, "两个对象事件分别继续后")
	for key in [KEY_BACKSPACE, KEY_F3]:
		_key(key)
		_check(not paused and not _packet.has("site") and _packet.entries.is_empty(), "回退或读档未清除对象事件调试记录")
		_check_events(story._variables, "回退或读档至王生本句", 1, 0, 2)
		_key(KEY_SPACE)
		_check(paused and story.trace.paused, "回退或读档后重放字条未暂停")
		_check_trace(point.graphId, NOTE_EVENT)
		_key(KEY_F6)
		_check_events(story._variables, "重放字条后")


func _check_line_events(player: Node) -> void:
	var story = player.story
	var book: Dictionary = story._book.duplicate()
	var hotspots: Array = book.nodes[book.interactionId].hotspots
	var note_id: String = hotspots[1].objectTarget.instanceId
	var writes: Array[String] = []
	var calls: Array[Dictionary] = []
	var observe := func(packet: Dictionary) -> void:
		for entry: Dictionary in packet.entries:
			if entry.kind != "write":
				continue
			if entry.variableId == "object_event_total":
				calls.append(entry)
				writes.append(entry.variableId)
			elif entry.variableId == "ai_wang_shows":
				_check(story._scene.actors.has(hotspots[0].objectId) and story._remaining == 0.0, "王生出场事件早于立绘入场完成")
				writes.append(entry.variableId)
			elif entry.variableId == "ai_note_shows":
				_check(story._clips.any(func(clip: Dictionary): return clip.object.instanceId == note_id), "字条事件早于视觉对象显示")
				writes.append(entry.variableId)
	story.trace.packet_ready.connect(observe)
	book.erase("interactionId")
	book.lineId = "opening_line_7"
	story.setup(book, player.stage, player._audio)
	_check(_last.get("lineId") == "opening_line_7" and story._remaining > 0.0, "从王生台词开始时未等待立绘入场")
	_check_events(story._variables, "王生入场过渡中", 0, 0, 0)
	for frame in 120:
		if story._waiting == "line":
			break
		await process_frame
	_check(story._waiting == "line" and _last.get("lineId") == "opening_line_7", "王生入场后没有停在本句")
	_check_events(_last.variables, "王生入场后、字条显示前", 1, 0, 2)
	player.stage.finish_text()
	_key(KEY_SPACE)
	_check(story._waiting == "line" and _last.get("lineId") == "opening_line_8", "字条显示后没有停在本句")
	_check_events(_last.variables, "字条显示后、进入互动前")
	story.trace.packet_ready.disconnect(observe)
	_check(writes == ["object_event_total", "ai_wang_shows", "object_event_total", "ai_note_shows"], "逐行播放时两次对象事件的写入顺序或次数错误")
	if calls.size() != 2:
		return
	_check(calls[0].graphId == calls[1].graphId and calls[0].nodeId == calls[1].nodeId and calls[0].invocationId != calls[1].invocationId, "王生与字条应分别调用同一蓝图的累计节点")
	_check(calls[0].stack[0].get("objectEvent") == WANG_EVENT and calls[1].stack[0].get("objectEvent") == NOTE_EVENT, "共享图历史记录没有区分王生和字条")
	_check_event_breakpoints(player, {"graphId": calls[0].graphId, "nodeId": calls[0].nodeId})


func _run() -> void:
	var projection = load("res://stage_projection.gd")
	var square := Rect2(-50, -50, 100, 100)
	var view := Vector2(1000, 500)
	var outside: Rect2 = projection.clipped_bounds(Transform2D(PI / 4.0, Vector2(-60, -60)), square, view)
	var partial: Rect2 = projection.clipped_bounds(Transform2D(PI / 4.0, Vector2(-25, -25)), square, view)
	_check(not outside.has_area() and partial.position == Vector2.ZERO and absf(partial.size.x - 20.71) < .02, "旋转后画面角落的点击范围错误")
	var player = PlayerScene.instantiate()
	player.story.changed.connect(func(info: Dictionary): _last = info.duplicate(true))
	player.story.trace.packet_ready.connect(func(packet: Dictionary): _packet = packet)
	root.add_child(player)
	var story = player.story
	await create_timer(0.7).timeout
	var statuses: Array = _last.get("hotspots", [])
	_check(story._waiting == "interaction" and statuses.size() == 3, "《哀鸿》开场没有进入点选对象互动")
	if _failed:
		quit(1)
		return
	_check(statuses[0].status == "available" and statuses[1].status == "available" and statuses[2].status == "object", "留场角色、视觉对象或已离场角色的状态不正确")
	var inspection: Dictionary = story._book.nodes[_last.nodeId]
	var note_flag: String = inspection.hotspots[1].condition.variableId
	_check_events(_last.variables, "从互动入口还原开场后")
	_check(_last.variables.ai_caution == 0, "点击前执行了王生的点击蓝图")
	_check(_last.variables[note_flag] == false and _last.variables.note_score == 3, "尚未查看字条就执行了示例蓝图")
	await RenderingServer.frame_post_draw
	var output := OS.get_cmdline_user_args()[0].replace("\\", "/").get_base_dir()
	_check(root.get_texture().get_image().save_png(output.path_join("aihong-objects.png")) == OK, "无法保存《哀鸿》截图")
	_key(KEY_F2)
	story.interact("gone", story._interaction.instance)
	_click(Vector2(.50, .27))
	_click(Vector2(.50, .61))
	_click(Vector2(.73, .31))
	_check(story._waiting == "interaction" and not paused, "旧手绘位置或已离场角色仍可点击")
	_click(Vector2(.25, .48))
	_check(paused and story.trace.paused and _last.variables.ai_caution == 0, "点击王生未命中蓝图断点")
	var click_point: Dictionary = story.trace.points[0]
	_check_trace(click_point.graphId)
	var defaults: Dictionary = story._book.programs[click_point.graphId].get("inputDefaults", {})
	_check(defaults.get("click_value") == 11, "王生点击蓝图的「本次分数」默认值应为 11")
	_check_events(_last.variables, "点击王生的赋值断点处")
	_key(KEY_F6)
	_check_trace(click_point.graphId)
	_check(_packet.entries.any(func(entry: Dictionary):
		return entry.kind == "input" and entry.nodeId == click_point.nodeId and entry.pinId == "value" and entry.value == 8
	), "王生点击蓝图的赋值节点未收到「本次分数」8")
	_check(_last.get("lineId") == "ai_friend_reply" and _last.variables.ai_caution == 8, "蓝图赋值或后续剧情错误")
	_check(_last.variables[note_flag] == false and _last.variables.note_score == 3, "点选王生也执行了字条示例")
	_check_events(_last.variables, "点击王生后")
	_key(KEY_BACKSPACE)
	_check(story._waiting == "interaction" and _last.variables.ai_caution == 0, "回退没有恢复原变量与互动")
	_check_events(_last.variables, "回退至互动后")
	root.size = Vector2i(960, 540)
	await create_timer(.55).timeout
	_check_events(story._variables, "回退并缩放后")
	_click(Vector2(.73, .53))
	_check(_last.get("lineId") == "ai_note_reply" and _last.variables.ai_caution == 0, "小窗口点击字条没有走独立分支")
	_check(_last.variables[note_flag] == true and _last.variables.note_score == 5, "点击字条未记录开关，或隐藏字条后没有按增量加分")
	_check_events(_last.variables, "点击字条后")
	player.stage.finish_text()
	_key(KEY_SPACE)
	_check(story._waiting == "interaction" and _last.hotspots[1].status == "condition" and _last.hotspots[0].status == "available", "再次进入时字条仍可点击或王生不可点")
	story.interact(inspection.hotspots[1].id, story._interaction.instance)
	_check(story._waiting == "interaction" and _last.variables.note_score == 5, "同一条线索被重复计分")
	_key(KEY_F3)
	_check(story._waiting == "interaction" and _last.get("hotspots", []) == statuses and _last.variables.ai_caution == 0, "读档没有恢复在场对象与点击前的变量")
	_check(_last.variables[note_flag] == false and _last.variables.note_score == 3, "读档未恢复查看字条之前的开关和计数")
	_check_events(_last.variables, "读档回到互动后")
	_key(KEY_2)
	_check(_last.get("lineId") == "ai_note_reply" and _last.variables.ai_caution == 0, "读档后数字键未走字条独立分支")
	_check(_last.variables[note_flag] == true and _last.variables.note_score == 5, "读档后数字键选择的开关或分数错误")
	_check_events(_last.variables, "读档后用数字键选择字条时")
	player.stage.finish_text()
	_key(KEY_SPACE)
	_check(story._waiting == "interaction" and _last.hotspots[1].status == "condition", "读档再点击字条后没有更新条件")
	_key(KEY_ESCAPE)
	_check(story._waiting == "choice" and _last.nodeId == "ai_choice_wine", "未接回《哀鸿》原本的酒席选择")
	_check_events(_last.variables, "回到酒席选择时")
	await _check_line_events(player)
	if _failed:
		quit(1)
	else:
		print("VNS_OBJECT_INTERACTION_ACCEPTED")
		player.stage.command.emit("stop")
