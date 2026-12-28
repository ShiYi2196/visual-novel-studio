extends "res://story.gd"

# 同一路线向前播放时推进现有舞台。回拖、换句或编辑后从入口重放，
# 避免把上一帧的变量、定时器或播放头带进来。
const Stage = preload("res://stage.gd")
var _packet: Dictionary
var _path: Array
var _index := 0
var _visits := {}
var _reached := {}
var _problem := ""
var _outgoing := false


func sample(surface: SubViewport, book: Dictionary, packet: Dictionary, assets: Stage.Assets) -> Dictionary:
	_packet = packet
	_path = packet.route.nodes
	if _path.is_empty() or _path.front() != book.entryId or _path.back() != packet.targetId:
		return {"error": "预览路径与剧情起点或目标不一致。"}
	surface.size = Vector2i(book.width, book.height)
	var stage := Stage.new()
	stage.process_mode = Node.PROCESS_MODE_DISABLED
	surface.add_child(stage)
	stage.setup(book, true, assets)
	var audio := Audio.new()
	surface.add_child(audio)
	audio.setup(book.assets, book.get("preferences", {}))
	audio.process_mode = Node.PROCESS_MODE_DISABLED
	failed.connect(_record_error)
	audio.failed.connect(_record_error)
	setup(book, stage, audio)
	_follow_route()
	if _reached.is_empty() or _broken or not _problem.is_empty():
		return {"error": _problem if not _problem.is_empty() else "当前路线无法抵达所选剧情。"}
	return advance_to(packet.time)


func can_advance(packet: Dictionary) -> bool:
	if _broken or not _problem.is_empty() or not _reached.has("time") or packet.time < _reached.time:
		return false
	if _packet.get("completed", false) or packet.get("completed", false):
		return false
	for key in ["book", "targetId", "lineId", "actionCount", "route", "transitionAt", "visibility"]:
		if _packet.get(key) != packet.get(key):
			return false
	return true


func advance_to(time: float) -> Dictionary:
	var seconds := _sample_time(time, _reached.get("time", 0.0))
	if _broken or not _problem.is_empty():
		return {"error": _problem if not _problem.is_empty() else "无法在指定时刻取得画面。"}
	if _packet.get("completed", false):
		_stage.finish_text()
	_flush_updates(true)
	_advance_page_media(0.0)
	_apply_visibility(_stage, _packet.get("visibility", {}))
	_reached.time = seconds
	return _reached


func dispose() -> void:
	if is_instance_valid(_stage):
		shutdown()
		_stage.free()
	if is_instance_valid(_audio):
		_audio.free()


func _record_error(message: String) -> void:
	_problem = message.left(500)


# 设计画布不写存档，也不为尚未选中的下一句预取图片。
func _save() -> void:
	_status()


func _prepare_images() -> void:
	pass


func _route(target: String, port: String = "next", source: String = _node_id) -> void:
	super(target, port, source)
	if not _reached.is_empty():
		_outgoing = true
		return
	_index += 1
	if _index >= _path.size() or _node_id != _path[_index]:
		_fail("剧情分支已变化，无法沿选定路径抵达目标。")


func _prepare_node(node: Dictionary, has_line: bool) -> void:
	super(node, has_line)
	if _broken or _index != _path.size() - 1 or not _reached.is_empty():
		return
	if _packet.has("lineId") and _line.get("id") != _packet.lineId:
		return
	if has_line or node.kind in ["choice", "interaction", "exploration", "gamePage"]:
		# 过渡属于出发句的时间轴，抵达目标时不能继续覆盖新句的零时刻。
		_flow.tick(_stage, 0.0, true)
		_reached = {"reachedNode": _node_id}
		if _line.has("id"):
			_reached.reachedLine = _line.id


func _finish_line() -> bool:
	# 非等待的静默句可能在 setup 内同步结束，先停在过期、退场和换句之前。
	if not _reached.is_empty() and not _outgoing:
		# 等待结束时播放器先清空对话层。定位到本句末帧仍要显示本章的标题。
		if not _chapter.is_empty() and not _parallel_chapter() and not _stage._chapter.visible:
			_display_chapter(_chapter, _chapter_elapsed)
		_waiting = "sample"
		return false
	return super()


func _display_chapter(action: Dictionary, elapsed: float = 0.0) -> void:
	super(action, elapsed)
	_stage.seek_chapter(elapsed)


func _advance_stage(delta: float, skipping: bool = false, jumped: bool = false) -> void:
	# 让对白与等待章节也使用分片时钟，延迟触发的对白从实际出现时算起。
	_advance_page_media(delta)
	if _timeline.text_shown:
		_stage._dialogue._process(delta)
	if not _chapter.is_empty() and not _parallel_chapter():
		_chapter_elapsed += delta
		_stage.seek_chapter(_chapter_elapsed)
	super(delta, skipping, jumped)


func _advance_page_media(delta: float) -> void:
	# 界面媒体会显式启用自己的处理模式，不能只暂停舞台根节点。
	var pages := [_stage._hud, _stage._dialogue._page, _stage._menu._choice, _stage._game_page]
	pages.append_array(_stage._game_overlays)
	for page in pages:
		if not is_instance_valid(page) or page.is_queued_for_deletion():
			continue
		for items in [page._videos, page._spines]:
			for media in items:
				media.process_mode = Node.PROCESS_MODE_DISABLED
				if delta > 0.0 and not page._media_paused and media.is_processing() and media.is_visible_in_tree():
					media._process(delta)


func _step_limit() -> float:
	var step := _cues.until_next()
	if _remaining > 0.0:
		step = minf(step, _remaining)
	if _cover_wait:
		step = minf(step, _flow.until_reveal())
	if _exit_elapsed >= 0.0:
		step = minf(step, maxf(0.0, _line.textMotion.exit.total - _exit_elapsed))
	return step


func _step(seconds: float) -> void:
	_components.begin_tick()
	_state.page_triggers.begin_frame()
	if _state.hud_properties.motion != null and _stage.hud_visible():
		_state.hud_properties.advance_motion(seconds)
	_tick_timeline(seconds, false, false)


func _follow_route() -> void:
	for iteration in 16384:
		if not _reached.is_empty() or _broken or not _problem.is_empty():
			return
		match _waiting:
			"choice", "interaction", "exploration", "gamePage":
				_take_branch()
				continue
			"line":
				var via_cue: bool = _packet.route.cueExits.get(str(_index)) == _line.id
				if not via_cue and _exit_elapsed < 0.0 and _timeline.text_shown:
					_stage.finish_text()
					_next_line()
					continue
			"end", "title": return
		var step := _step_limit()
		if not is_finite(step):
			return
		_step(step)
	_fail("设计画布重放超出步数限制，请检查剧情循环。")


func _take_branch() -> void:
	var visit := int(_visits.get(_node_id, 0))
	_visits[_node_id] = visit + 1
	var key := "%s:%d" % [_node_id, visit]
	var port: String = _packet.route.decisions.get(key, "")
	var node: Dictionary = _book.nodes[_node_id]
	var previous := _index
	match _waiting:
		"choice":
			for index in _choices.size():
				if _choices[index].id == port:
					choose(index)
					break
		"interaction":
			if port == "timeout" and _interaction.remaining > 0.0:
				# 实际播放器会跳过进入热区的首个引擎帧，离屏重放在同一帧内完成。
				_step(_interaction.remaining)
				if _index == previous and not _broken:
					_leave_interaction(port, node.get(port, ""))
			elif port == "cancel" or port.begins_with("hotspot:"):
				interact(port.trim_prefix("hotspot:"), _interaction.instance)
		"exploration":
			for exit: Dictionary in node.exits:
				if exit.id == port:
					_waiting = ""
					_route(exit.target, port)
					_drive()
					break
		"gamePage":
			if _page_call.is_empty() and port in ["success", "failure", "cancel"] and node.has(port):
				_leave_game_page(port)
	if previous == _index and not _broken:
		_fail("指定的预览分支当前不可用。")


func _sample_time(seconds: float, elapsed: float) -> float:
	var boundary := float(_packet.get("transitionAt", INF))
	for iteration in 16384:
		if _broken:
			return elapsed
		if not _outgoing and elapsed + StageCues.EPSILON >= boundary and _line.get("silent", false):
			_outgoing = true
			_remaining = 0.0
			_drive(_finish_line())
		if seconds - elapsed <= StageCues.EPSILON:
			return elapsed
		var step := minf(seconds - elapsed, _step_limit())
		if not _outgoing and boundary > elapsed:
			step = minf(step, boundary - elapsed)
		_step(step)
		elapsed += step
	_fail("演出取帧超出步数限制，请检查触发点和等待时间。")
	return elapsed


func _apply_visibility(stage: Stage, options: Dictionary) -> void:
	stage._toolbar.hide()
	if not options.get("interface", true):
		_state.interface_visible = false
		stage._chapter.hide()
		stage._menu.hide()
		stage._interaction.hide()
	if stage._hud != null and not options.get("hud", true):
		stage._hud.hide()
	var world := stage._world
	world._background.visible = options.get("background", true)
	if world._scene_layer != null and not options.get("interface", true) and not world._background.visible:
		world._scene_layer.hide()
	world._cast.visible = options.get("actors", true)
	for actor: String in options.get("hiddenActors", []):
		var id := "stage:actor:" + actor
		if world._portraits.has(id):
			world._portraits[id].hide()
	stage._visuals.visible = options.get("visualObjects", true)
	var hidden: Array = options.get("hiddenVisualObjects", [])
	if not hidden.is_empty():
		_hide_visuals(stage._visuals._clips.values(), hidden)


func _hide_visuals(clips: Array, hidden: Array) -> void:
	for clip in clips:
		if clip.object.get("instanceId") in hidden:
			clip.hide()
		elif not clip._layers.is_empty():
			_hide_visuals(clip._layers, hidden)
