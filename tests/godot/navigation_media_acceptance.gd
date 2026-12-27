extends "res://panel_media_acceptance.gd"

const RecordPage = preload("res://stage_record_page.gd")
const Flowchart = preload("res://stage_flowchart.gd")
const FlowMap = preload("res://stage_flow_map.gd")

var _role := ""
var _host: Control
var _page: StagePage
var _map: FlowMap
var _instance_id := 0
var _video: Node
var _spine: Node
var _channel := 0
var _origin: Dictionary
var _opening: PackedByteArray


func _skin(role: String) -> String:
	return "alternate" if role == "flowchart" else super._skin(role)


func _story_point() -> Dictionary:
	var story = _player.story
	var state = story._state
	return {"page": state.current_page, "node": story._node_id, "line": story._line.get("id"), "waiting": story._waiting,
		"values": state.page_values.duplicate(true), "properties": state.page_properties.overrides.duplicate(true),
		"timers": state.page_triggers.snapshot(), "history": story._history.size()}


func _released() -> bool:
	return _check(not is_instance_valid(_host) and not is_instance_valid(_page) and not is_instance_valid(_map)
		and not is_instance_valid(_video) and not is_instance_valid(_spine), _role + " 退出后残留页面、剧情图或播放器")


func _same_page() -> bool:
	var current := _menu.active_panel(false)
	return _check(current != null and current.get_instance_id() == _instance_id and _menu.reading_menu() == _role
		and is_instance_valid(_host) and _menu._panel == _host and is_instance_valid(_page) and _page.is_visible_in_tree()
		and current == _page.panel_instance and current.values.get("shows") == 1 and current.values.get("channel") == _channel
		and _page._videos.size() == 1 and _page._videos[0] == _video and _page._spines.size() == 1 and _page._spines[0] == _spine,
		_role + " 重建了页面或媒体，或本页事件归属错误") and _check(_story_point() == _origin, _role + " 改写了底层剧情或对白页状态")


func _capture(step: String) -> bool:
	var image := root.get_texture().get_image()
	var name := "panel-%s-%s.png" % [_role, step]
	return _check(image != null and image.get_size() == WINDOW and image.save_png(_directory.path_join(name)) == OK, "截图失败：" + name)


func _open_navigation(role: String, source: StagePage, step := "start") -> bool:
	_origin = _story_point()
	if not _released() or not _click(source, role):
		return false
	await _frames(6)
	_role = role
	_host = _menu._panel
	if role == "chapterSelect":
		_page = _host as RecordPage
		_channel = 1
	else:
		var chart := _host as Flowchart
		if not _check(chart != null and chart._map != null, "没有进入作者的分支图"):
			return false
		_map = chart._map
		_page = chart._page
		_channel = 5
	var current := _menu.active_panel(false)
	if not _check(_page != null and current != null and current.id == "ui:" + role and current.get_instance_id() != _instance_id
			and _page._videos.size() == 1 and _page._spines.size() == 1, role + " 未建立独立的页面及媒体实例"):
		return false
	_instance_id = current.get_instance_id()
	_video = _page._videos[0]
	_spine = _page._spines[0]
	var values := current.values
	var timers := current.triggers.snapshot()
	var clocks := _clocks(_page)
	if not _same_page() or not _readout(_page, _channel, "正在播放"):
		return false
	if not _check(values.get("ticks") == 0 and values.get("ended") == 0 and values.get("completed") == 0
			and values.get("position") == 0 and values.get("skin") == "" and values.get("spine_error") == ""
			and timers.size() == 1 and timers[0] > 1.5 and timers[0] < 2.0 and clocks.y > 0 and clocks.y < 0.4,
			role + " 初始化、显示事件或计时错误：%s / %s / %s" % [values, timers, clocks]):
		return false
	if _missing:
		return _check(values.get("failures") == 1 and values.get("video_error", "").contains("signal")
			and _page._videos[0].texture == null, role + " 视频缺失时没有单独报告失败")
	_opening = _shot(role, step, Color.RED)
	return _check(values.get("failures") == 0 and values.get("video_error") == "" and clocks.x > 0 and clocks.x < 0.4,
		role + " 视频起点或失败状态错误")


func _continued(before: Vector2, remaining: float) -> bool:
	await _frames(3)
	if not _same_page():
		return false
	var delta := _clocks(_page) - before
	var timers := _page.panel_instance.triggers.snapshot()
	return _check(delta.x > 0 and delta.y > 0 and delta.x < 0.2 and delta.y < 0.2
		and timers.size() == 1 and timers[0] > 0 and timers[0] < remaining,
		_role + " 媒体或定时器没有从原进度继续") and _readout(_page, _channel, "已续播")


func _controls() -> bool:
	for shortcut: bool in [false, true]:
		var before := _clocks(_page)
		var remaining: float = _page.panel_instance.triggers.snapshot()[0]
		if shortcut:
			_key(KEY_K)
		elif not _click(_page, "blueprint"):
			return false
		await _frames(4)
		if not _same_page() or not _readout(_page, _channel, "已暂停") or not _check(_clocks(_page) == before, _role + " 按钮未暂停两种媒体"):
			return false
		_key(KEY_RIGHT)
		_channel += 1
		if not await _continued(before, remaining):
			return false
	return true


func _map_gesture(identity: String, drag := Vector2.ZERO) -> bool:
	for item: Dictionary in _map._canvas.nodes:
		if item.entry.id != identity:
			continue
		var center: Vector2 = _map._canvas.get_global_transform_with_canvas() * item.rect.get_center()
		var motion := InputEventMouseMotion.new()
		motion.position = center
		motion.global_position = center
		root.push_input(motion, true)
		if not _check(not item.locked and root.gui_get_hovered_control() == _map._viewport, "无法点中剧情图节点 " + identity):
			return false
		for down: bool in [true, false]:
			if not down and drag != Vector2.ZERO:
				var move := InputEventMouseMotion.new()
				move.position = center + drag
				move.global_position = move.position
				move.relative = drag
				move.button_mask = MOUSE_BUTTON_MASK_LEFT
				root.push_input(move, true)
			var event := InputEventMouseButton.new()
			event.position = center if down else center + drag
			event.global_position = event.position
			event.pressed = down
			event.button_index = MOUSE_BUTTON_LEFT
			event.button_mask = MOUSE_BUTTON_MASK_LEFT if down else 0
			root.push_input(event, true)
		return not _failed
	return _check(false, "剧情图缺少节点 " + identity)


func _cancel_replay() -> bool:
	var before := _clocks(_page)
	var current := _menu.active_panel(false)
	var timers := current.triggers.snapshot()
	var values := current.values.duplicate()
	var properties := current.properties.overrides.duplicate(true)
	var scroll := _map._scroll if _role == "flowchart" else Vector2.ZERO
	if _role == "chapterSelect":
		if not _click(_page, "recordRow"):
			return false
	elif not _map_gesture(_origin.node):
		return false
	await _frames(3)
	var dialog = _player.stage._confirmation
	if not _check(dialog.is_visible_in_tree() and dialog.message.contains("海峡值守") and _menu.active_panel(false) == null
			and _menu.active_panel(true) == current, _role + " 没有为目标打开重玩确认并暂停原页") or not _capture("confirm"):
		return false
	_key(KEY_K)
	_key(KEY_RIGHT)
	_key(KEY_PAGEDOWN)
	await _frames(96)
	if not _check(dialog.visible and is_instance_valid(_page) and _clocks(_page) == before and current.triggers.snapshot() == timers
			and (_role != "flowchart" or _map._scroll.is_equal_approx(scroll))
			and current.values == values and current.properties.overrides == properties and _story_point() == _origin,
			_role + " 重玩确认期间仍在播放、计时、响应按键或改变剧情"):
		return false
	if _role == "chapterSelect":
		if not _click(dialog._page, dialog._definition.get("cancelButtonAction", "confirmNo")):
			return false
	else:
		_key(KEY_ESCAPE)
	if not _check(not dialog.visible, "取消后仍显示重玩确认"):
		return false
	return await _continued(before, timers[0])


func _turn_chapters() -> bool:
	var chapters := _page as RecordPage
	for index: int in [1, 0]:
		var before := _clocks(_page)
		var remaining: float = _page.panel_instance.triggers.snapshot()[0]
		_key(KEY_PAGEDOWN if index == 1 else KEY_PAGEUP)
		if not await _continued(before, remaining):
			return false
		if not _check(chapters._index == index and chapters._count == 2 and chapters._rows.size() == 1, "章节翻页后页码或行数错误"):
			return false
		var button := chapters._rows[0].button
		if index == 1:
			if not _check(button.disabled and button.get_meta("chapter_id") == "voyage" and button.accessibility_name == "未解锁章节",
					"未读章节可以选择或泄露了标题") or not _capture("locked"):
				return false
		elif not _check(not button.disabled and button.accessibility_name.contains("海峡值守 · 当前"), "翻回首页后当前章节标识错误"):
			return false
	if not await _cancel_replay():
		return false
	return _check(chapters._index == 0, "确认期间误翻章节")


func _browse_map() -> bool:
	if not _check(_map._view_id.is_empty() and _map._scroll.x == 0 and _map._main._maximum > 0,
			"已绑定的右方向键误滚动剧情图或剧情图没有可滚动区域"):
		return false
	var before := _clocks(_page)
	var remaining: float = _page.panel_instance.triggers.snapshot()[0]
	if not _map_gesture("harbor", Vector2(-48, 0)) or not await _continued(before, remaining):
		return false
	var scroll := _map._scroll
	if not _check(scroll.x > 0 and _map._view_id.is_empty(), "剧情图拖动没有滚动或误进分组"):
		return false
	before = _clocks(_page)
	remaining = _page.panel_instance.triggers.snapshot()[0]
	if not _map_gesture("harbor") or not await _continued(before, remaining):
		return false
	if not _check(_map._view_id == "harbor" and _map._canvas.nodes.size() == 2 and _map._back.is_visible_in_tree(), "没有进入港内航线分组"):
		return false
	if not _capture("group") or not await _cancel_replay() or not _check(_map._view_id == "harbor", "取消重玩时误退分组"):
		return false
	before = _clocks(_page)
	remaining = _page.panel_instance.triggers.snapshot()[0]
	_key(KEY_ESCAPE)
	if not await _continued(before, remaining):
		return false
	return _check(_map._view_id.is_empty() and _map._scroll.is_equal_approx(scroll), "退出分组没有恢复原图位置")


func _finish_media() -> bool:
	await _frames(ceili((1.35 - _clocks(_page).x) * 30.0))
	if not _same_page():
		return false
	var moving := _shot(_role, "moving", Color.GREEN)
	var values := _page.panel_instance.values
	if not _check(moving != _opening and values.ticks == 0 and values.completed == 0 and values.ended == 0,
			_role + " 骨骼画面未变化或事件提前触发"):
		return false
	await _frames(ceili((2.6 - _clocks(_page).x) * 30.0))
	if not _same_page() or not _readout(_page, _channel, "校时完成"):
		return false
	_shot(_role, "timed", Color.BLUE)
	if not _check(values.ticks == 1 and values.completed == 1 and values.skin == _skin(_role) and values.ended == 0,
			_role + " 定时事件或骨骼完成快照错误：%s" % values):
		return false
	await _frames(22)
	return _same_page() and _check(values.ticks == 1 and values.completed == 1 and values.ended == 1 and values.failures == 0
		and absf(values.position - 3.0) < 0.1 and _page._videos[0].texture == null, _role + " 结束快照、触发次数或视频释放错误：%s" % values)


func _visit_navigation(role: String, source: StagePage) -> bool:
	if not await _open_navigation(role, source) or not await _controls():
		return false
	if role == "chapterSelect":
		if not _check(not source.is_visible_in_tree() and source.active_panel(false) == null, "章节选择没有挂起暂停菜单"):
			return false
		if not await _turn_chapters():
			return false
	elif not await _browse_map():
		return false
	if not await _finish_media() or not _click(_page, "return"):
		return false
	await _frames(3)
	return _released()


func _from_pause() -> bool:
	_key(KEY_ESCAPE)
	await _frames(6)
	var parent := _active("pause")
	if parent == null:
		return false
	var before := _clocks(parent)
	var timers := parent.panel_instance.triggers.snapshot()
	var video := parent._videos[0]
	var spine := parent._spines[0]
	if not await _visit_navigation("chapterSelect", parent):
		return false
	if not _check(is_instance_valid(parent) and _active("pause") == parent and _menu.active_panel(false) == parent.panel_instance
			and parent._videos[0] == video and parent._spines[0] == spine and _story_point() == _origin, "章节返回后未恢复原暂停菜单"):
		return false
	var delta := _clocks(parent) - before
	var elapsed: float = timers[0] - parent.panel_instance.triggers.snapshot()[0]
	return _check(delta.x > 0 and delta.y > 0 and delta.x < 0.2 and delta.y < 0.2 and elapsed > 0 and elapsed < 0.2,
		"暂停菜单在子页期间仍在播放或返回时丢失进度") and _readout(parent, 10, "正在播放")


func _reenter_navigation(role: String) -> bool:
	if not await _open_navigation(role, _player.stage._dialogue._page, "reopened"):
		return false
	if role == "chapterSelect":
		_key(KEY_ESCAPE)
		await _frames(4)
		if not _released() or not _dialogue():
			return false
		_key(KEY_SPACE)
	else:
		if not _map_gesture("offshore"):
			return false
		await _frames(3)
		var dialog = _player.stage._confirmation
		if not _check(dialog.visible and dialog.message.contains("驶向外海") and _story_point() == _origin, "重开后没有确认正确的重玩目标"):
			return false
		if not _click(dialog._page, dialog._definition.get("acceptButtonAction", "confirmYes")):
			return false
	await _frames(6)
	if not _released() or not _check(_menu.active_panel(false) == null and _menu._panel_parents.is_empty()
			and _menu.reading_menu().is_empty() and _player.stage.page_visible("line") and _player.story._node_id == "offshore"
			and _player.story._line.get("id") == "depart", role + " 返回或重玩后没有进入外海对白"):
		return false
	return _readout(_player.stage._dialogue._page, 70, "待确认")


func _normal_case(role: String) -> bool:
	if role == "chapterSelect":
		if not await _from_pause():
			return false
	else:
		if not await _visit_navigation(role, _player.stage._dialogue._page) or not _dialogue():
			return false
		_key(KEY_ESCAPE)
		await _frames(6)
	var parent := _active("pause")
	_dialogue_timers = _player.story._state.page_triggers.snapshot()
	if parent == null or not _check(_dialogue_timers.size() == 1 and _dialogue_timers[0] > 0 and _dialogue_timers[0] < 3.0,
			"存档前对白定时器未运行或已被导航页替换"):
		return false
	if not await _save(parent) or not _check(_player.story._state.page_properties.overrides == _origin.properties,
			"保存时导航页属性覆盖了原对白属性"):
		return false
	_key(KEY_ESCAPE)
	await _frames(4)
	if not _dialogue() or not await _reenter_navigation(role):
		return false
	return await _load_saved_dialogue()


func _missing_case() -> bool:
	for role: String in ["chapterSelect", "flowchart"]:
		if not await _open_navigation(role, _player.stage._dialogue._page):
			return false
		_key(KEY_X)
		await _frames(6)
		if not _same_page():
			return false
		var values := _page.panel_instance.values
		if not _check(values.failures == 2 and not values.spine_error.is_empty() and values.video_error.contains("signal")
				and values.ended == 0 and values.completed == 0, role + " 失败事件重复、快照串页或误派发完成事件：%s" % values):
			return false
		_key(KEY_ESCAPE)
		await _frames(4)
		if not _released() or not _dialogue():
			return false
	return true


func _run() -> void:
	var args := OS.get_cmdline_user_args()
	var scenario := OS.get_environment("VNS_NAVIGATION_MEDIA_CASE")
	if not _check(args.size() == 1 and DisplayServer.get_name() != "headless" and scenario in ["chapterSelect", "flowchart", "missing"],
			"需要真实窗口、导航验收场景和唯一的剧情文件参数"):
		return
	_directory = args[0].replace("\\", "/").get_base_dir()
	var profile := _directory.get_base_dir().path_join("profile")
	if not _check(ProjectSettings.globalize_path("user://").replace("\\", "/").begins_with(profile + "/"), "用户目录没有隔离"):
		return
	_missing = scenario == "missing"
	_player = PlayerScene.instantiate()
	_player.story.failed.connect(_fail)
	root.add_child(_player)
	root.size = WINDOW
	root.move_to_center()
	await _frames(8)
	_menu = _player.story._stage._game_menu
	_key(KEY_K)
	await _frames(3)
	if not _dialogue():
		return
	if _missing:
		if not await _missing_case():
			return
	elif not await _normal_case(scenario):
		return
	print("VNS_NAVIGATION_MEDIA_ACCEPTED " + scenario)
	_player.stage.command.emit("stop")
