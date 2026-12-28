extends "res://story.gd"

# 同一路线向前播放时推进现有舞台。回拖、换句或编辑后从入口重放，
# 避免把上一帧的变量、定时器或播放头带进来。
const Stage = preload("res://stage.gd")
const Clip = preload("res://visual_clip.gd")
const Particles = preload("res://visual_particles.gd")
const Portrait = preload("res://stage_portrait.gd")
const SceneLayer = preload("res://scene_world_layer.gd")
var rasterizing_text := false
var _undo_draft: Callable
var _packet: Dictionary
var _path: Array
var _index := 0
var _visits := {}
var _reached := {}
var _problem := ""
var _outgoing := false


func sample(surface: SubViewport, book: Dictionary, packet: Dictionary, assets: Stage.Assets = null) -> Dictionary:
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
	return advance_to(packet)


func can_advance(packet: Dictionary) -> bool:
	if _broken or not _problem.is_empty() or not _reached.has("time") or packet.time < _reached.time:
		return false
	if _packet.get("completed", false) != packet.get("completed", false):
		return false
	if packet.get("completed", false) and packet.time != _reached.time:
		return false
	for key in ["book", "targetId", "lineId", "actionCount", "route", "transitionAt", "visibility"]:
		if _packet.get(key) != packet.get(key):
			return false
	return true


func advance_to(packet: Dictionary) -> Dictionary:
	# 松手、取消和下一次采样前统一还原，拖动量不会叠加到剧情状态。
	rasterizing_text = false
	if _undo_draft.is_valid():
		_undo_draft.call()
		_undo_draft = Callable()
	if _reached.get("time") != packet.time:
		_sample_at(packet.time)
	if _broken or not _problem.is_empty():
		return {"error": _problem if not _problem.is_empty() else "无法在指定时刻取得画面。"}
	if packet.has("draft"):
		_preview_draft(packet.draft)
	return _reached


func _sample_at(time: float) -> void:
	var seconds := _sample_time(time, _reached.get("time", 0.0))
	if _broken or not _problem.is_empty():
		return
	if _packet.get("completed", false):
		_stage.finish_text()
	_flush_updates(true)
	_advance_page_media(0.0)
	_apply_visibility(_stage, _packet.get("visibility", {}))
	_reached.time = seconds
	rasterizing_text = _has_text_emitter(_stage._visuals._roots.values())


func _has_text_emitter(clips: Array) -> bool:
	for clip: Clip in clips:
		if clip._particles != null and clip._particles.get_child_count() > 0:
			return true
		if not clip._layers.is_empty() and _has_text_emitter(clip._layers):
			return true
	return false


func _find_clip(root: Clip, id: String) -> Clip:
	if root == null or root.object.get("instanceId") == id:
		return root
	for layer: Clip in root._layers:
		var found := _find_clip(layer, id)
		if found != null:
			return found
	return null


func _preview_draft(draft: Dictionary) -> void:
	var point := Vector2(draft.x, draft.y)
	if draft.kind == "scene":
		_preview_group(draft, point)
		return
	if draft.kind == "actor":
		var actor: Portrait = _stage._world._portraits.get("stage:actor:" + draft.id)
		if actor != null:
			var origin := actor.position
			var stretch := actor._front.scale
			if draft.has("scale"):
				actor._front.scale = Vector2.ONE * float(draft.scale)
			actor.position = point * actor.size - actor._front.position - actor._front.pivot_offset
			_undo_draft = func():
				actor.position = origin
				actor._front.scale = stretch
		return
	if draft.kind == "text":
		var dialogue: Stage.Dialogue = _stage._dialogue
		if not dialogue._place.is_empty():
			var place := dialogue._place
			dialogue._place = {"x": draft.x, "y": draft.y, "width": draft.width}
			dialogue.layout()
			_undo_draft = func():
				dialogue._place = place
				dialogue.layout()
		return
	var clip := _find_clip(_stage._visuals._roots.get(draft.rootId), draft.instanceId)
	if clip == null:
		return
	if draft.kind == "emission":
		_preview_emission(clip, draft)
		return
	var position := clip.position
	var angle := clip.rotation
	var scale := clip.scale
	clip.position = (point + Vector2(clip._offset_x, 0.0)) * clip._canvas - clip.pivot_offset
	clip.rotation_degrees = draft.rotation
	clip.scale = Vector2(draft.scaleX, draft.scaleY)
	# 组合子对象所在的每层离屏纹理也要刷新。
	clip.surface_changed.emit()
	_undo_draft = func():
		clip.position = position
		clip.rotation = angle
		clip.scale = scale
		clip.surface_changed.emit()


func _preview_group(draft: Dictionary, center: Vector2) -> void:
	var layer: SceneLayer = _stage._world._scene_layer
	if layer == null or not layer._items_by_id.has(draft.id):
		return
	# 布置视图使用作品像素。所有子级应用同一个世界变换，保持局部坐标和绘制顺序。
	var root: SceneLayer.Item = layer._items_by_id[draft.id]
	var target := Transform2D(deg_to_rad(draft.rotation), Vector2.ONE * float(draft.scale), 0.0, center)
	var change := target * root.pose.affine_inverse()
	var original := {root: root.pose}
	root.pose = target
	for id: String in draft.children:
		var item: SceneLayer.Item = layer._items_by_id.get(id)
		if item != null and not original.has(item):
			original[item] = item.pose
			item.pose = change * item.pose
	layer.queue_redraw()
	_undo_draft = func():
		for item: SceneLayer.Item in original:
			item.pose = original[item]
		layer.queue_redraw()


func _preview_emission(clip: Clip, draft: Dictionary) -> void:
	if clip._particles == null:
		return
	var region := clip._particles._region
	if region.size == Vector2(draft.width, draft.height):
		var origin := clip._particles.position
		clip._particles.position = origin + (Vector2(draft.x, draft.y) - region.position) * clip.size
		clip._refresh()
		_undo_draft = func():
			clip._particles.position = origin
			clip._refresh()
		return
	var data := clip.object.duplicate()
	var key := "glyphParticles" if data.has("glyphParticles") else "particles"
	var bounds := {"x": draft.x, "y": draft.y, "width": draft.width, "height": draft.height}
	data[key] = data[key].merged({"rect": bounds}, true)
	var emitter := Particles.new()
	var source: Texture2D
	if key == "glyphParticles" and data[key].get("source") != "text":
		source = _stage._assets.image(data[key].assetId)
	clip.surface.add_child(emitter)
	# 字形取样后，先让粒子的 queue_redraw 生效，再更新一次性离屏纹理。
	emitter.glyph_ready.connect(clip._refresh, CONNECT_DEFERRED)
	emitter.setup(data, clip.size, _stage._assets, source)
	emitter.seek(clip._elapsed)
	rasterizing_text = emitter.get_child_count() > 0
	clip._particles.hide()
	clip._refresh()
	_undo_draft = func():
		emitter.free()
		clip._particles.show()
		clip._refresh()


func dispose() -> void:
	_undo_draft = Callable()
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
	if _packet.route.get("reference", false) and _index == _path.size() - 2:
		# 手选的段落可以在调用域中。直达本次互动，不沿原来的返回地址和转场离开。
		_stack.clear()
		target = _packet.targetId
		port = "reference"
	super(target, port, source)
	if not _reached.is_empty():
		_outgoing = true
		return
	_index += 1
	if _index >= _path.size() or _node_id != _path[_index]:
		_fail("剧情分支已变化，无法沿选定路径抵达目标。")


func _prepare_scene(scene_id: String) -> void:
	if _packet.route.get("reference", false) and _index == _path.size() - 1:
		# 互动实体取自当前场景，布景与立绘由参考段落决定，跳过目标的入场演出。
		_enter_scene(scene_id)
	else:
		super(scene_id)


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
	elif not options.get("interactionHints", true):
		# 编辑器接管可拖动的热区。仅隐藏自身绘制的框与名称，子节点仍显示提示面板。
		stage._interaction.self_modulate.a = 0.0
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
