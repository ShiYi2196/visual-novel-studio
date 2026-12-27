extends "res://panel_media_acceptance.gd"

const RecordPage = preload("res://stage_record_page.gd")
const PAGE_IDS := {"history": "ui:history", "save": "ui:save", "load": "ui:save", "gallery": "ui:gallery",
	"music": "ui:musicRoom", "voiceCollection": "ui:voiceCollection"}

var _role := ""
var _record: RecordPage
var _video: Node
var _spine: Node
var _instance_id := 0
var _opening: PackedByteArray
var _origin: Dictionary
var _dialogue_properties: Dictionary


func _skin(role: String) -> String:
	return "alternate" if role in ["save", "load", "music"] else super._skin(role)


func _story_point() -> Dictionary:
	var story = _player.story
	var state = story._state
	return {"page": state.current_page, "line": story._line.get("id", ""), "waiting": story._waiting,
		"variables": state.page_values.duplicate(true), "properties": state.page_properties.overrides.duplicate(true),
		"timers": state.page_triggers.snapshot()}


func _current_record() -> RecordPage:
	if _role == "history":
		return _player.story._stage._history_view.record_page
	if _role in ["save", "load"]:
		return _menu._record_page if _menu.slot_mode == _role else null
	return _menu._gallery.record_page if _menu.in_gallery() and _menu._gallery.section == _role else null


func _released() -> bool:
	return _check(not is_instance_valid(_record) and not is_instance_valid(_video) and not is_instance_valid(_spine),
		_role + " 退出后没有释放页面、视频或骨骼")


func _same_record() -> bool:
	return _check(is_instance_valid(_record) and _record == _current_record() and _record.is_visible_in_tree()
		and _record.panel_instance != null and _record.panel_instance.get_instance_id() == _instance_id
		and _player.story._stage.active_panel(true) == _record.panel_instance
		and _record._videos.size() == 1 and _record._videos[0] == _video
		and _record._spines.size() == 1 and _record._spines[0] == _spine,
		_role + " 丢失了原页面实例、前台归属或播放器") and _check(_story_point() == _origin, _role + " 改写了底层剧情或页面状态")


func _enter_record(role: String) -> bool:
	await _frames(6)
	if not _released():
		return false
	_role = role
	_record = _current_record()
	if not _check(_record != null and _record.panel_instance != null and _record.panel_instance.id == PAGE_IDS[role]
			and _record.panel_instance.get_instance_id() != _instance_id and not _record._rows.is_empty()
			and _record._videos.size() == 1 and _record._spines.size() == 1, role + " 没有新建带名单和媒体的作者页面"):
		return false
	_instance_id = _record.panel_instance.get_instance_id()
	_video = _record._videos[0]
	_spine = _record._spines[0]
	if not _same_record():
		return false
	var values := _record.panel_instance.values
	var timers := _record.panel_instance.triggers.snapshot()
	var initial := _clocks(_record)
	if not _check(values.get("shows") == 1 and values.get("ticks") == 0 and values.get("ended") == 0 and values.get("completed") == 0
			and values.get("skin") == "" and values.get("position") == 0 and timers.size() == 1 and timers[0] > 1.5 and timers[0] < 2.0
			and initial.x > 0 and initial.x < 0.4 and initial.y > 0 and initial.y < 0.4,
			role + " 显示事件、计时器或媒体起点错误：%s / %s / %s" % [values, timers, initial]):
		return false
	_opening = _shot(role, "start", Color.RED)
	if not _readout(_record, 1, "正在播放") or not _click(_record, "blueprint", "暂停播放"):
		return false
	await _frames(5)
	if not _check(_clocks(_record) == initial, role + " 点击按钮没有同时暂停视频和骨骼") or not _readout(_record, 1, "已暂停"):
		return false
	_key(KEY_K)
	return await _continued(initial, timers[0])


func _continued(before: Vector2, remaining: float) -> bool:
	await _frames(3)
	if not _same_record():
		return false
	var progress := _clocks(_record) - before
	var timers := _record.panel_instance.triggers.snapshot()
	return _check(progress.x > 0 and progress.x < 0.2 and progress.y > 0 and progress.y < 0.2
		and timers.size() == 1 and timers[0] > 0 and timers[0] < remaining and _record.panel_instance.values.shows == 1,
		_role + " 没有从原进度续播或重新触发了显示事件") and _readout(_record, 2, "已续播")


func _turn_pages() -> bool:
	for index: int in [1, 0]:
		var before := _clocks(_record)
		var remaining: float = _record.panel_instance.triggers.snapshot()[0]
		_key(KEY_PAGEDOWN if index == 1 else KEY_PAGEUP)
		if not await _continued(before, remaining):
			return false
		if _role == "gallery":
			if not _check(_menu._gallery.page_index == index and _record._rows.size() == 1 and _record._rows[0].thumbnail != null
					and _record._rows[0]._name == ["港口", "海湾"][index], "画廊没有切换到对应图片"):
				return false
		elif not _check(_menu.slot_page == index and _record._rows.size() == 2 and _menu._record_entries[0].automatic
				and _menu._record_entries[1].slot == index + 1,
				_role + " 翻页没有更新槽位"):
			return false
	return true


func _capture_record(step: String) -> bool:
	var image := root.get_texture().get_image()
	var name := "panel-%s-%s.png" % [_role, step]
	return _check(image != null and image.get_size() == WINDOW and image.save_png(_directory.path_join(name)) == OK, "截图失败：" + name)


func _covered() -> bool:
	var before := _clocks(_record)
	var timers := _record.panel_instance.triggers.snapshot()
	var values := _record.panel_instance.values.duplicate()
	if not _click(_record, "recordRow"):
		return false
	await _frames(3)
	if _role == "gallery":
		var detail := _menu._gallery.detail_image
		if not _check(detail != null and detail.is_visible_in_tree() and detail.texture != null and not _record.visible, "点击画廊条目没有打开详情"):
			return false
	else:
		if not _check(_menu._slot_confirm.is_visible_in_tree() and _menu._confirm.begins_with("recordSave:1:"), "重复保存没有询问是否覆盖"):
			return false
		_key(KEY_PAGEDOWN)
	if not _capture_record("covered"):
		return false
	_key(KEY_K)
	await _frames(96)
	if not _check(is_instance_valid(_record) and _clocks(_record) == before and _record.panel_instance.triggers.snapshot() == timers
			and _record.panel_instance.values == values and _record._index == 0 and _story_point() == _origin,
			_role + " 在详情或确认期间仍推进媒体、定时器或响应了按键"):
		return false
	_key(KEY_ESCAPE)
	return await _continued(before, timers[0])


func _finish_media(channel := 2) -> bool:
	await _frames(ceili((1.4 - _clocks(_record).x) * 30.0))
	if not _same_record():
		return false
	var moving := _shot(_role, "moving", Color.GREEN)
	var values := _record.panel_instance.values
	if not _check(moving != _opening and values.ticks == 0 and values.completed == 0 and values.ended == 0,
			_role + " 骨骼画面没有变化或提前触发了事件"):
		return false
	await _frames(ceili((2.6 - _clocks(_record).x) * 30.0))
	if not _same_record() or not _readout(_record, channel, "校时完成"):
		return false
	_shot(_role, "timed", Color.BLUE)
	if not _check(values.ticks == 1 and values.completed == 1 and values.skin == _skin(_role) and values.ended == 0,
			_role + " 定时事件、骨骼完成次数或皮肤快照错误：%s" % values):
		return false
	await _frames(22)
	return _same_record() and _check(values.shows == 1 and values.ticks == 1 and values.completed == 1 and values.ended == 1
		and absf(values.position - 3.0) < 0.1 and _record._videos[0].texture == null,
		_role + " 视频未释放、事件重复或结束位置错误：%s" % values)


func _review_wait() -> bool:
	for cancel: bool in [true, false]:
		var before := _clocks(_record)
		var timers := _record.panel_instance.triggers.snapshot()
		if not _click(_record, "blueprint", "复核记录"):
			return false
		await _frames(10)
		if not _same_record() or not _check(_player.stage.ui_waiting() and _player.story._ui_task != null
				and _record.panel_instance.values.channel == 2 and _clocks(_record) == before
				and _record.panel_instance.triggers.snapshot() == timers, "回顾等待未启动、提前提交或未冻结播放"):
			return false
		if cancel:
			if not _capture_record("waiting"):
				return false
			_key(KEY_ESCAPE)
		await _frames(18 if cancel else 10)
		if not _same_record() or not _check(not _player.stage.ui_waiting() and _player.story._ui_task == null
				and _player.story._reviewing and _clocks(_record).x > before.x and _clocks(_record).y > before.y,
				"取消或完成等待后没有恢复回顾页"):
			return false
		var channel := 2 if cancel else 3
		if not _check(_record.panel_instance.values.get("channel") == channel, "回顾等待取消后误提交或完成后未提交") \
				or not _readout(_record, channel, "已续播" if cancel else "记录已复核"):
			return false
	return true


func _review() -> bool:
	_origin = _story_point()
	var stage = _player.stage
	var original = stage._dialogue._page
	_key(KEY_L)
	if not await _enter_record("history"):
		return false
	if not _check(not stage._toolbar._strip.is_visible_in_tree() and stage._dialogue.modulate.a == 0.0
			and stage._drawing.modulate.a == 1.0, "透明回顾页透出了原对白或试玩工具栏，或遮掉了场景"):
		return false
	if not _check(_record._rows.size() == 1 and _record._rows[0]._local.row.historyDialogue == _player.story._line.text, "回顾没有显示当前对白"):
		return false
	if not await _review_wait() or not await _finish_media(3) or not _click(_record, "return"):
		return false
	await _frames(3)
	return _released() and _check(stage.active_panel(true) == null and not stage._toolbar._menu
		and stage._dialogue.modulate.a == 1.0 and stage._dialogue._page == original, "关闭回顾后没有恢复原对白和工具栏") and _dialogue()


func _dialogue_progress(values: Dictionary, properties: Dictionary, timers: Array) -> bool:
	return _check(values.size() == 1 and values.get("channel") == 71 and not properties.is_empty() and properties == _dialogue_properties
		and timers.size() == 1 and is_equal_approx(timers[0], _dialogue_timers[0]),
		"存读档混入了记录页状态或丢失对白进度：%s / %s / %s" % [values, properties, timers])


func _save_from_pause() -> bool:
	_origin = _story_point()
	_dialogue_timers = _origin.timers
	_dialogue_properties = _origin.properties
	if not _check(_dialogue_timers.size() == 1 and _dialogue_timers[0] > 0 and _dialogue_timers[0] < 3.0
			and not _dialogue_properties.is_empty(), "存档前缺少对白的计时余量或属性覆盖"):
		return false
	_key(KEY_ESCAPE)
	await _frames(6)
	var parent := _active("pause")
	if parent == null:
		return false
	var before := _clocks(parent)
	if not _click(parent, "save") or not await _enter_record("save") or not await _turn_pages() or not await _finish_media():
		return false
	if not _check(_clocks(parent) == before and not parent.is_visible_in_tree(), "存档列表没有暂停底层菜单") or not _click(_record, "recordRow"):
		return false
	await _frames(3)
	if not _released() or not _check(_active("pause") == parent and _player.stage.active_panel(true) == parent.panel_instance
			and _clocks(parent).x > before.x and _clocks(parent).y > before.y and _story_point() == _origin, "保存后没有恢复原暂停菜单"):
		return false
	var saved: Array = _player.story._slots.read(1)
	if not _check(saved.size() == 1 and saved[0].line.id == "watch", "未能从手动槽读回首句"):
		return false
	var values: Dictionary = saved[0].get("pageValues", {})
	var properties: Dictionary = saved[0].get("pageProperties", {})
	var timers: Array = saved[0].get("pageTimers", [])
	if not _dialogue_progress(values, properties, timers) or not _readout(parent, 10, "正在播放"):
		return false
	_key(KEY_ESCAPE)
	await _frames(3)
	return _dialogue()


func _switch_and_load() -> bool:
	_key(KEY_SPACE)
	await _frames(5)
	if not _check(_player.story._line.get("id") == "depart", "关闭菜单后没有推进到下一句"):
		return false
	_origin = _story_point()
	_key(KEY_F4)
	if not await _enter_record("save") or not await _covered():
		return false
	if not _click(_menu._slot_bar, "recordMode:load") or not await _enter_record("load") or not await _turn_pages():
		return false
	if not await _finish_media() or not _click(_record, "recordRow"):
		return false
	await _frames(2)
	if not _check(_menu._slot_confirm.is_visible_in_tree() and _menu._confirm.begins_with("recordLoad:1:"), "未确认读取手动槽 1") \
			or not _click(_menu._slot_bar, "confirm"):
		return false
	var state = _player.story._state
	if not _dialogue_progress(state.page_values, state.page_properties.overrides, state.page_triggers.snapshot()):
		return false
	await _frames(4)
	if not _released() or not _dialogue() or not _check(_player.stage.active_panel(true) == null, "读档后仍持有记录页实例"):
		return false
	await _frames(ceili(_dialogue_timers[0] * 30.0))
	return _readout(_player.stage._dialogue._page, 71, "航道复核完成")


func _collections() -> bool:
	for step in range(2):
		_key(KEY_SPACE)
		await _frames(5)
	if not _check(_menu.reading_menu() == "title", "读档后没有正常结束剧情并返回标题"):
		return false
	_origin = _story_point()
	if not _click(_menu._title, "gallery") or not await _enter_record("gallery"):
		return false
	if not await _turn_pages() or not await _covered() or not await _finish_media():
		return false
	if not _click(_record, "music") or not await _enter_record("music"):
		return false
	if not _check(_record._rows[0]._name == "潮声" and not _record._rows[0].button.disabled, "音乐列表未显示已解锁的曲目"):
		return false
	if not await _finish_media() or not _click(_record, "voiceCollection") or not await _enter_record("voiceCollection"):
		return false
	var before := _clocks(_record)
	var remaining: float = _record.panel_instance.triggers.snapshot()[0]
	var row := _record._rows[0]
	if not _click(_record, "voiceFavorite") or not await _continued(before, remaining):
		return false
	if not _check(not is_instance_valid(row) and _player.story._state.voice_favorites == ["reading"] and _record._rows[0]._name == "航道通报",
			"语音收藏未刷新对应条目") or not await _finish_media():
		return false
	_key(KEY_ESCAPE)
	await _frames(4)
	return _released() and _check(_menu.reading_menu() == "title" and _player.stage.active_panel(true) == null
		and _player.story._state.current_page == _origin.page, "关闭收藏后未恢复原标题页")


func _run() -> void:
	var args := OS.get_cmdline_user_args()
	if not _check(args.size() == 1 and DisplayServer.get_name() != "headless", "需要真实窗口和唯一的剧情文件参数"):
		return
	_directory = args[0].replace("\\", "/").get_base_dir()
	var profile := _directory.get_base_dir().path_join("profile")
	if not _check(ProjectSettings.globalize_path("user://").replace("\\", "/").begins_with(profile + "/"), "用户目录没有隔离"):
		return
	_player = PlayerScene.instantiate()
	_player.story.failed.connect(_fail)
	root.add_child(_player)
	root.size = WINDOW
	root.move_to_center()
	await _frames(8)
	_menu = _player.story._stage._game_menu
	if not _click(_menu._title, "start"):
		return
	await _frames(5)
	_key(KEY_K)
	await _frames(3)
	if not _dialogue() or not await _review() or not await _save_from_pause():
		return
	if not await _switch_and_load() or not await _collections():
		return
	print("VNS_RECORD_MEDIA_ACCEPTED")
	_player.stage.command.emit("stop")
