extends RefCounted

const Machine = preload("res://blueprint_vm.gd")
const Audio = preload("res://audio.gd")
const StageBinding = preload("res://blueprint_stage.gd")
const Trace = preload("res://trace.gd")
const Snapshot = preload("res://story_snapshot.gd")
const StorySlots = preload("res://story_slots.gd")
const StoryState = preload("res://story_state.gd")
const StoryComponents = preload("res://story_components.gd")
const UiEvent = preload("res://ui_event.gd")
const PageStack = preload("res://story_page_stack.gd")
const PageCall = preload("res://story_page_call.gd")
const DialogueTiming = preload("res://dialogue_timing.gd")
const Interaction = preload("res://story_interaction.gd")
const FlowTransition = preload("res://story_transition.gd")
const Startup = preload("res://story_startup.gd")
const Motion = preload("res://story_motion.gd")
const ImagePlan = preload("res://story_image_plan.gd")
const Visuals = preload("res://story_visuals.gd")
const Timeline = preload("res://story_timeline.gd")
const StageCues = preload("res://stage_cues.gd")
const CueGraph = preload("res://story_cue_graph.gd")
const SceneWorld = preload("res://scene_world.gd")
const SceneEvents = preload("res://scene_trigger_events.gd")
const CHECKPOINTS := Snapshot.CHECKPOINTS
const WATCH_INTERVAL := 0.1
enum Destination { TITLE, DIRECT_TITLE, STORY, NEW_GAME_PREVIEW }

signal changed(position: Dictionary)
signal failed(message: String)
signal pause_changed(paused: bool)
signal browsing_changed(browsing: bool)

var trace := Trace.new()
var save_error := ""
var _machine := Machine.new()
var _book: Dictionary
var _stage: Control
var _audio: Node
var _state := StoryState.new()
var _components := StoryComponents.new()
var _watch_delay := 0.0
var _player_flush_delay := -1.0
var _last_position := {}
var _variables: Dictionary:
	get: return _state.variables
var _scene: Dictionary
var _scene_id := ""
var _scene_world := SceneWorld.new()
var _world_changed := false
var _node_id := ""
var _line_index := 0
var _line: Dictionary = {}
var _stack: Array = []
var _pages := PageStack.new()
var _dialogue_id := ""
var _driving := false
var _snapshots := Snapshot.new()
var _history: Array:
	get: return _snapshots.history
var _slots := StorySlots.new()
var _quick_save := _slots.quick
var _slot_thumbnail: Image
var _record_mode := ""
var _record_page := 0
var _record_from_title := false
var _record_deletions := {}
var _delete_request := {}
var _browsing := false
var _open_panel := ""
var _reading := _state.reading
var _interaction := Interaction.new()
var _project_area := Callable()
var _refresh_dialogue := Callable()
var _flow := FlowTransition.new()
var _startup := Startup.new()
var _timeline := Timeline.new()
var _cues := _timeline.cues
var _motion := Motion.new(_cues)
var _cover_wait := false
var _choices: Array = []
var _node_prepared := false
var _actions: Array = []
var _action_index := 0
var _line_exit_wait := 0.0
var _line_cast_start := 0
var _pending_line_actors := {}
var _waiting := ""
var _remaining := 0.0
var _exit_elapsed := -1.0
var _in_graph := false
var _graph_context := {}
var _dialogue_graphs := {}
var _page_call := {}
var _detached_pages := {}
var _detached_tasks := {}
var _detached_lifecycle_lock := false
var _seeking := false
var _manual := false
var _reviewing := false
var _ui_task: UiEvent
var _ui_resume: Callable
var _ui_origin := {}
var _resuming_page := false
var _button_dispatching := false
var _chapter: Dictionary = {}
var _chapter_elapsed := 0.0
var _broken := false
var _clips: Array = []
var _visuals := Visuals.new()


func setup(book: Dictionary, stage: Control, audio: Node) -> void:
	_cancel_ui()
	_clear_detached_pages()
	_book = book
	_dialogue_graphs.clear()
	_visuals.setup(book.get("assets", {}))
	_slot_thumbnail = null
	save_error = ""
	_stage = stage
	_project_area = Callable(stage, "object_area") if stage.has_method("object_area") else Callable()
	if stage.has_signal("interaction_refresh") and not stage.is_connected("interaction_refresh", _refresh_interaction):
		stage.connect("interaction_refresh", _refresh_interaction)
	if stage.has_signal("confirmation_changed") and not stage.is_connected("confirmation_changed", _confirmation_changed):
		stage.connect("confirmation_changed", _confirmation_changed)
	if stage.has_signal("replay") and not stage.is_connected("replay", _flow_replay):
		stage.connect("replay", _flow_replay)
	if is_instance_valid(_audio) and _audio.has_signal("heard") and _audio.is_connected("heard", _remember_audio):
		_audio.disconnect("heard", _remember_audio)
	_audio = audio
	if _audio.has_signal("heard"):
		_audio.connect("heard", _remember_audio)
	if not _motion.failed.is_connected(_fail):
		_motion.failed.connect(_fail)
	if not _visuals.failed.is_connected(_fail):
		_visuals.failed.connect(_fail)
	_slots.setup(book)
	if stage.has_method("update_automatic_thumbnail") and not _slots.automatic_thumbnail_ready.is_connected(stage.update_automatic_thumbnail):
		_slots.automatic_thumbnail_ready.connect(stage.update_automatic_thumbnail)
	_state.setup(book)
	_scene_world.setup(book)
	if not _scene_world.changed.is_connected(_watch_world):
		_scene_world.changed.connect(_watch_world)
	if stage.has_method("bind_scene_world"):
		stage.bind_scene_world(_scene_world)
	if stage.has_method("bind_ui_events"):
		stage.bind_ui_events(_ui_click, _write_ui_parameter)
	if stage.has_method("bind_ui_keys"):
		stage.bind_ui_keys(_ui_key)
	if stage.has_method("bind_button_events"):
		stage.bind_button_events(_button_event)
	if stage.has_method("bind_hud"):
		_refresh_dialogue = stage.bind_hud(book.get("hud", {}), _state, _matches)
	else:
		_refresh_dialogue = Callable()
	_components.setup(book, _state)
	if not _state.preferences_changed.is_connected(_apply_preferences):
		_state.preferences_changed.connect(_apply_preferences)
	_apply_preferences(true, false, true)
	trace.setup(book)
	restart()
	if not _state.player_notice.is_empty():
		_stage.notice(_state.player_notice)
	elif not _quick_save.notice.is_empty():
		_stage.notice(_quick_save.notice)


func _apply_preferences(audio: bool, reading: bool, opacity: bool) -> void:
	if audio:
		_audio.apply_preferences(_state.preferences)
	if opacity:
		_stage.set_dialogue_opacity(_state.preferences.get("dialogueOpacity", 1.0))
	if reading:
		_reading.apply_preferences(_state.preferences)
		if _waiting == "line":
			_reading.refresh_skip(_node_id, _line.id)
			_status()


func _configure_machine() -> void:
	_machine.configure(_book.programs, _variables, [] if _seeking else trace.points, _state.write,
		_state.read_preference, _state.write_preference, _book.get("pageCalls", {}))
	_machine.tables = _state.tables


func restart() -> void:
	if _book.has("title") and not _book.get("release", false) and _book.get("startup", {}).get("entry") == "newGame":
		_reset(Destination.NEW_GAME_PREVIEW)
	else:
		_reset(Destination.TITLE if _book.has("title") else Destination.STORY)


func _flow_replay(identity: String, calls: Array) -> void:
	if _open_panel not in ["flowchart", "chapterSelect"] or not _browsing or _manual or trace.paused or _broken:
		return
	if _open_panel == "chapterSelect" and (not calls.is_empty() or not _state.can_select_chapter(identity, "" if _waiting == "title" else _node_id)):
		_stage.notice("当前章节尚不可进入，已保留原进度。")
		return
	if not _book.nodes.has(identity) or calls.size() > 32:
		_stage.notice("当前试玩起点无法进入这段剧情，已保留原进度。")
		return
	var frames := []
	for index in calls.size():
		var frame: Dictionary = _book.nodes.get(calls[index], {})
		var child: String = calls[index + 1] if index + 1 < calls.size() else identity
		if frame.get("kind") != "call" or not _book.nodes.has(frame.get("target")) or (frame.has("members") and child not in frame.members):
			_stage.notice("无法还原这条子剧情路线，已保留原进度。")
			return
		frames.append(frame)
	if _startup.active() and _startup.to_title:
		_state.complete_intro(_book.startup)
		_flush_player()
	_reset(Destination.STORY, identity, frames)


func _reset(destination: Destination, replay_id := "", frames: Array = [], game: Dictionary = {}) -> void:
	var to_title := destination in [Destination.TITLE, Destination.DIRECT_TITLE]
	_cancel_ui()
	_clear_detached_pages()
	if _waiting == "gamePage":
		_stage.hide_game_page()
	_close_history()
	_close_slots()
	_last_position = {}
	_watch_delay = 0.0
	_components.begin_tick()
	var problem := _components.stop() if destination != Destination.STORY or not replay_id.is_empty() else _components.finish_story()
	if not problem.is_empty():
		_fail(problem)
		return
	_manual = false
	_exit_elapsed = -1.0
	_broken = false
	_history.clear()
	_choices = []
	_reading.stop()
	_stack = frames.duplicate()
	_pages.clear()
	_page_call = {}
	_select_dialogue()
	_resuming_page = false
	_waiting = ""
	_state.interface_visible = true
	_state.tables.restore({})
	_state.restore(game.get("values", _book.variables))
	_scene_world.restore({})
	_scene = _motion.initial_scene()
	_scene_id = ""
	_node_id = game.get("entryId", _book.entryId) if replay_id.is_empty() else replay_id
	_line_index = 0
	_clear_line()
	_cues.reset()
	_timeline.begin()
	_remaining = 0.0
	_in_graph = false
	_graph_context = {}
	_clear_chapter()
	_clips = []
	_stage.visuals([])
	_flow.restore(_stage)
	_cover_wait = false
	_seeking = replay_id.is_empty() and (_book.has("lineId") or _book.has("interactionId"))
	trace.reset()
	_configure_machine()
	_stage.clear_dialogue()
	_stage.present(_scene)
	_audio.clear()
	if not _reset_ui_playback():
		return
	var startup: Dictionary = _book.get("startup", {})
	var steps := []
	if _book.has("title"):
		if destination == Destination.TITLE and _state.should_play_intro(startup):
			steps = startup.beforeTitle
		elif not to_title and replay_id.is_empty():
			steps = startup.get("beforeNewGame", [])
		_stage.hide_title()
	_startup.begin(steps, to_title, game)
	if _startup.active():
		_prepare_images()
		_status()
		_drive()
	else:
		_enter_destination(to_title)


func _enter_destination(to_title: bool, intro_completed := false) -> void:
	if to_title:
		_waiting = "title"
		var title: Dictionary = _book.title
		if not _ui_show(title):
			return
		_stage.show_title()
		_prepare_images()
		if title.has("musicId"):
			_audio.play("music", title.musicId, title.get("loop", true), title.get("fade", 0.0))
		if intro_completed:
			_state.complete_intro(_book.startup)
		_flush_player()
		_status()
		_position(true)
		return
	for frame: Dictionary in _stack:
		_state.visit_node(frame.id)
	var problem := _components.start()
	if not problem.is_empty():
		_fail(problem)
		return
	_status()
	_drive()


func _reset_ui_playback() -> bool:
	var hud: Dictionary = _book.get("hud", {})
	_state.hud_properties.setup(hud)
	if _stage.has_method("bind_ui_audio"):
		_stage.bind_ui_audio(_audio)
	if hud.has("onShow"):
		var changed_keys: Array[String] = []
		var problem := UiEvent.new(null, true).execute(_state, _book.get("uiEvents", {}), hud.onShow, changed_keys)
		if not problem.is_empty():
			_fail("常驻画布显示事件未完成，" + problem)
			return false
	return true


func _clear_startup_stage() -> void:
	_cues.reset()
	_timeline.begin()
	_clear_chapter()
	_stage.clear_dialogue()
	_clips = []
	_stage.visuals([])
	_scene = _motion.initial_scene()
	_stage.present(_scene)
	if _audio is Audio:
		_audio.clear(true)
	else:
		_audio.clear()
	_state.interface_visible = true


func _advance_startup() -> void:
	var step := _startup.take()
	if step.get("kind") == "transition":
		_flow.leave_frame(step.transition, _capture_frame() if _startup.source.is_empty() else _startup.source)
		_startup.source = {}
		_cover_wait = _flow.flush(_stage, false, false, _capture_frame)
		if _cover_wait:
			_status()
		return
	if step.is_empty():
		var title := _startup.to_title
		_clear_startup_stage()
		_startup.begin([], false)
		_enter_destination(title, true)
		return
	if _startup.showing_video or step.kind == "video":
		_clear_startup_stage()
	_startup.showing_video = step.kind == "video"
	match step.kind:
		"blueprint": _execute(step)
		"menu":
			_waiting = "startupMenu"
			_open_menu(step.menu, true)
		"page":
			_waiting = "gamePage"
			if not _ui_show(step.page):
				return
			_show_game_page()
			_position(true)
		"video":
			var video := Startup.video_action(_book, step)
			if video.is_empty():
				_fail("启动视频缺少画面尺寸或播放时长，请重新导入视频。")
				return
			_execute(video)
			_remaining = video.duration
		_: _fail("启动流程包含无法执行的步骤。")
	_status()


func _skip_startup_step() -> void:
	if not _startup.can_skip() or _manual or _broken or trace.paused or _cover_wait or _driving:
		return
	if _waiting == "gamePage":
		_close_game_page(false, _state.page_values)
		return
	var step := _startup.current
	_components.begin_tick()
	for iteration in 4096:
		_tick_timeline(_remaining, false, true)
		if _broken or trace.paused or _manual or not is_same(_startup.current, step):
			return
	_fail("跳过启动步骤时的执行次数超过限制，请检查蓝图循环。")


func shutdown() -> void:
	_cancel_ui()
	var problem := _components.stop()
	_flush_player()
	if not problem.is_empty():
		_fail(problem)
	else:
		_flush_updates(true)


func _flush_player() -> void:
	_player_flush_delay = -1.0
	if not _state.flush_player():
		_stage.notice(_state.player_notice)


func _status() -> void:
	var stopped := _manual or trace.paused
	var paused := stopped or _reviewing
	_scene_world.set_enabled(_can_move())
	if paused:
		_flush_updates(true)
	pause_changed.emit(paused)
	if _audio is Audio:
		_audio.set_ui_paused(stopped)
	var can_back := _history.size() > (1 if _waiting in CHECKPOINTS else 0)
	_stage.set_status(stopped, can_back, "蓝图断点 · 在编辑器中单步或继续" if trace.paused else "")
	if _startup.active():
		_stage.set_reading("", "startupPage" if _waiting == "gamePage" else "startup", _startup.can_skip(), false)
	else:
		_stage.set_reading(_reading.mode, _waiting, _reading.can_skip, not _slots.quick_history.is_empty())
	if not _detached_pages.is_empty():
		_sync_detached_focus()


func _flush_updates(force_timers: bool = false) -> void:
	if _refresh_dialogue.is_valid():
		_refresh_dialogue.call()
	var due := force_timers or _watch_delay <= 0.0
	if not _broken and ((_book.has("componentHost") and _components.watch_due(due)) or (due and _world_changed)):
		_position()


func _watch_world() -> void:
	_world_changed = not _book.get("release", false)


func _position(force: bool = false) -> void:
	var watching := _book.has("componentHost")
	if _seeking or (_node_id.is_empty() and not (watching and _waiting == "end")):
		return
	var info := {"nodeId": _node_id, "variables": _variables}
	if _node_id.is_empty():
		info.nodeId = _last_position.get("nodeId", _book.entryId)
		if _last_position.has("lineId"):
			info.lineId = _last_position.lineId
	if _line.has("id"):
		info.lineId = _line.id
	elif not _page_call.is_empty():
		info.lineId = _page_call.lineId
	if _waiting == "interaction":
		info.hotspots = _interaction.statuses
	if _book.has("sceneObjects") and not _book.get("release", false):
		var world := _scene_world.snapshot()
		if not world.is_empty():
			info.sceneWorld = world
		_world_changed = false
		_watch_delay = WATCH_INTERVAL
	if watching:
		info.componentWatch = _components.watch()
		_watch_delay = WATCH_INTERVAL
		if not force and info == _last_position:
			return
		info.variables = _variables.duplicate()
		_last_position = info
	changed.emit(info)


func _fail(message: String) -> void:
	if _broken:
		return
	_cancel_ui()
	if _waiting == "gamePage":
		_stage.hide_game_page()
	_broken = true
	_stage.ended(message, true)
	failed.emit(message)


func _matches(condition: Dictionary, values: Dictionary = _variables) -> bool:
	match condition.get("kind", ""):
		"": return true
		"not": return not _matches(condition.condition, values)
		"all", "any":
			var all_required: bool = condition.kind == "all"
			for item in condition.conditions:
				if _matches(item, values) != all_required:
					return not all_required
			return all_required
		"compare":
			var left: Variant = values[condition.variableId]
			var right: Variant = condition.value
			match condition.operator:
				"eq": return left == right
				"ne": return left != right
				"gt": return float(left) > float(right)
				"gte": return float(left) >= float(right)
				"lt": return float(left) < float(right)
				"lte": return float(left) <= float(right)
	return false


func _route(target: String, port: String = "next", source: String = _node_id) -> void:
	while not _stack.is_empty():
		var frame: Dictionary = _stack.back()
		if not frame.has("members") or target in frame.members:
			break
		_stack.pop_back()
		source = frame.id
		port = "next"
		target = frame.get("next", "")
	if not _seeking and not target.is_empty():
		_flow.queue(_book, source, port)
	_node_id = target
	_line_index = 0
	_clear_line()
	_reconcile_detached_pages()


func _reconcile_detached_pages() -> void:
	for page_id in _detached_pages.keys():
		var item: Dictionary = _detached_pages.get(page_id, {})
		if item.is_empty():
			continue
		var lifetime: String = item.page.opening.lifetime
		if (lifetime == "owner" and item.ownerNode != _node_id) or (lifetime == "scene" and item.ownerScene != _scene_id):
			_close_detached_page(false, item.panel, "", "", true)


func _clear_line() -> void:
	_line = {}
	_node_prepared = false
	_actions = []
	_action_index = 0
	_line_exit_wait = 0.0
	_line_cast_start = 0
	_pending_line_actors.clear()


func _prepare_images() -> void:
	if not _stage.has_method("prepare_images"):
		return
	var targets: Array[String] = []
	if not _broken and not _seeking and not _startup.active() and _reading.mode != "skip":
		if _waiting == "title" and _book.get("startup", {}).get("beforeNewGame", []).is_empty():
			targets = ImagePlan.upcoming(_book, _book.entryId, 0, "", true)
		elif _cover_wait:
			targets = ImagePlan.upcoming(_book, _node_id, _line_index, _scene_id, _stack.is_empty())
		elif (_waiting == "line" or (_waiting.is_empty() and _line.get("silent", false))) and not _line.get("finish", false) and not _in_graph and not _cues.has_line():
			targets = ImagePlan.upcoming(_book, _node_id, _line_index + 1, _scene_id, _stack.is_empty())
	_stage.prepare_images(targets)


func _save() -> void:
	_snapshots.checkpoint(self)
	if _waiting == "choice" and not _seeking and (_slots.has_automatic("save") or _slots.has_automatic("load")):
		var finish := _slots.save_automatic(_snapshots.for_save(self))
		if not finish.is_valid():
			_stage.notice(_slots.notice)
		elif _stage.has_method("capture_automatic_thumbnail"):
			_stage.capture_automatic_thumbnail(_capture_frame(), finish)
	_prepare_images()
	_flush_player()
	_status()


func _remember_audio(asset_id: String) -> void:
	if not _seeking:
		_state.hear_audio(asset_id)


func _history_voice(action: String) -> void:
	if _manual or trace.paused or _broken:
		return
	if action.begins_with("sound:"):
		_audio.play("sound", action.trim_prefix("sound:"))
		return
	if not action.begins_with("voiceFavorite:") and not action.begins_with("voiceReplay:"):
		return
	var identity := action.substr(action.find(":") + 1)
	if identity.is_empty():
		return
	for line: Dictionary in _snapshots.dialogue(self):
		if line.get("favoriteId", "") != identity:
			continue
		if action.begins_with("voiceReplay:"):
			if _audio.audition(line.voiceId, true, line.get("speakerId", "")):
				_state.hear_audio(line.voiceId)
			else:
				_stage.notice("这句语音暂时无法播放。")
		elif _state.toggle_voice_favorite(identity):
			_flush_player()
		else:
			_stage.notice("收藏未修改，请先移除部分已收藏语音。")
		return


func _open_history() -> void:
	if _manual or trace.paused or _broken or _seeking:
		return
	_reviewing = true
	_stage.show_history(_snapshots.dialogue(self))
	_status()


func _close_history() -> void:
	if _reviewing:
		if _audio.has_method("stop_audition"):
			_audio.stop_audition()
		_reviewing = false
		_stage.hide_history()


func _restore(candidate: Array, slot: int = -1) -> void:
	if candidate.is_empty():
		return
	var leaving_intro := _waiting == "startupMenu" and _startup.to_title
	_cancel_ui()
	var problem := _snapshots.restore(self, candidate, slot >= 0 or slot == StorySlots.AUTOMATIC)
	if not problem.is_empty():
		_stage.notice(problem)
		return
	if leaving_intro:
		_state.complete_intro(_book.startup)
	var state: Dictionary = _history.back()
	if _waiting == "choice":
		_offer()
	elif _waiting == "gamePage":
		_show_game_page()
	elif _waiting == "interaction":
		_interaction.begin(_book.nodes[_node_id], _scene.actors, _matches)
		_interaction.remaining = state.interaction.remaining
		_show_interaction()
	elif _waiting == "line":
		_reading.open_line(_node_id, _line.id)
		if _timeline.text_shown:
			_stage.say(_line, true)
			if state.dialogueClock > 0.0:
				_stage.restore_dialogue_clock(state.dialogueClock)
			if _exit_elapsed >= 0.0:
				_stage.text_exit(_exit_elapsed)
	_prepare_images()
	_status()
	if _refresh_dialogue.is_valid():
		_refresh_dialogue.call()
	_position(true)
	if not _snapshots.table_notice.is_empty():
		_stage.notice(_snapshots.table_notice)
	elif slot == StorySlots.AUTOMATIC:
		_stage.notice("已读取自动存档")
	elif slot >= 0:
		_stage.notice("已读取快存" if slot == 0 else "已读取存档 %02d" % slot)
	_flush_player()


func _offer(refresh: bool = false) -> void:
	var node: Dictionary = _book.nodes[_node_id]
	var previous := _choices
	_choices = []
	var labels: Array = []
	for choice in node.choices:
		if _matches(choice.get("condition", {})):
			_choices.append(choice)
			labels.append(choice.text)
	if _choices.is_empty():
		_fail("当前选择没有可用的选项。")
		return
	if refresh and previous == _choices:
		return
	_stage.offer(node.prompt, labels, refresh)


func choose(index: int) -> void:
	if _ui_task != null or _manual or _reviewing or _browsing or trace.paused or _broken or _waiting != "choice" or index < 0 or index >= _choices.size():
		return
	_components.begin_tick()
	_waiting = ""
	_stage.clear_dialogue()
	_status()
	_route(_choices[index].get("target", ""), _choices[index].id)
	_state.open_page({})
	_drive()


func _show_interaction() -> void:
	_interaction.refresh(_scene.actors, _clips, _project_area)
	_stage.interact(_book.nodes[_node_id], _interaction.available, _interaction.remaining, _interaction.instance)


func _current_page() -> Dictionary:
	if _startup.active():
		return _startup.current.page
	return _book.nodes[_node_id].page if _page_call.is_empty() else PageCall.page(_book, _page_call)


func _show_game_page() -> void:
	if _startup.active():
		_stage.show_game_page(_current_page(), _close_game_page.bind(_state.page_values), _startup.current.completion == "confirm")
		return
	var node: Dictionary = _book.nodes[_node_id]
	_state.page_bindings = node.get("outputs", [])
	_stage.show_game_page(_current_page(), _close_game_page.bind(_state.page_values))


func _detached_page(panel: StoryState.PageInstance) -> Dictionary:
	for page_id in _detached_pages:
		var item: Dictionary = _detached_pages[page_id]
		if is_same(item.panel, panel):
			return item
	return {}


func _detached_call(panel: StoryState.PageInstance) -> StoryState.PageCall:
	var item := _detached_page(panel)
	if item.is_empty():
		return null
	return StoryState.PageCall.new(item.page.inputs, item.outputs)


func _detached_answer(page: Dictionary, reason: String) -> Dictionary:
	var answer := {"result": "", "reason": reason}
	for key in page.get("outputs", {}):
		answer["out_" + key] = page.outputs[key]
	return answer


func _show_detached_page(request: Dictionary) -> Dictionary:
	var page := PageCall.page(_book, request)
	if page.is_empty() or page.get("opening", {}).get("wait", true) or page.opening.get("presentation") != "overlay":
		return {"error": "显示后继续只支持有效的非等待覆盖页。"}
	if _waiting == "gamePage" and _current_page().get("pageId") == page.pageId:
		return _detached_answer(page, "alreadyOpen")
	var existing: Dictionary = _detached_pages.get(page.pageId, {})
	if not existing.is_empty():
		_stage.raise_game_overlay(existing.panel)
		return _detached_answer(page, "alreadyOpen")
	if _detached_pages.size() >= 64:
		return {"error": "同时打开的剧情覆盖页不能超过 64 个。"}
	var panel := StoryState.PageInstance.new(page)
	var item := {"key": request.key, "inputs": request.inputs.duplicate(true), "page": page, "panel": panel,
		"ownerNode": _node_id, "ownerScene": _scene_id, "remaining": float(page.opening.autoClose), "outputs": page.outputs.duplicate(true),
		"focused": false, "closing": false}
	_detached_pages[page.pageId] = item
	if not _stage.show_game_overlay(page, panel, _close_detached_page.bind(panel), false):
		_detached_pages.erase(page.pageId)
		return {"error": "覆盖页无法加入当前舞台。"}
	_start_detached_lifecycle(panel, "created", "", "", _finish_detached_creation.bind(panel))
	return _detached_answer(page, "shown")


func _finish_detached_creation(success: bool, _task: UiEvent, panel: StoryState.PageInstance) -> void:
	var item := _detached_page(panel)
	if item.is_empty():
		return
	if not success:
		_stage.notice("页面创建事件未完成，已继续显示页面。")
	if _stage.has_method("trigger_game_overlay"):
		_stage.trigger_game_overlay(panel)
	_sync_detached_focus()


func _close_detached_page(cancelled: bool, panel: StoryState.PageInstance, result := "", reason := "", force := false) -> void:
	var item := _detached_page(panel)
	if item.is_empty() or item.get("closing", false) and not force:
		return
	if _detached_tasks.has(panel.id):
		var pending: Dictionary = _detached_tasks[panel.id]
		if not pending.task.question.is_empty():
			_stage.hide_ui_question()
		pending.task.cancel()
		_detached_tasks.erase(panel.id)
		if pending.get("kind") == "lifecycle":
			_detached_lifecycle_lock = false
		_stage.set_game_overlay_busy(panel, false)
	item.closing = true
	var close_result := result if not result.is_empty() else ("取消" if cancelled else "完成")
	var close_reason := reason if not reason.is_empty() else ("cancelled" if cancelled else "completed")
	if force:
		item.focused = false
		_finish_detached_page(panel, close_result, close_reason)
	else:
		_start_detached_lifecycle(panel, "closeRequested", close_result, close_reason,
			_finish_detached_close_request.bind(panel, close_result, close_reason), true)


func _finish_detached_close_request(allowed: bool, task: UiEvent, panel: StoryState.PageInstance, result: String, reason: String) -> void:
	var item := _detached_page(panel)
	if item.is_empty():
		return
	if not allowed or task != null and task.page_call != null and task.page_call.prevented:
		item.closing = false
		_sync_detached_focus()
		return
	_finish_detached_page(panel, result, reason)


func _finish_detached_page(panel: StoryState.PageInstance, result: String, reason: String) -> void:
	var item := _detached_page(panel)
	if item.is_empty():
		return
	if item.get("focused", false):
		item.focused = false
		_start_detached_lifecycle(panel, "focusLost", "", "", _finish_detached_page_after_focus.bind(panel, result, reason))
		return
	_finish_detached_page_after_focus(true, null, panel, result, reason)


func _finish_detached_page_after_focus(_success: bool, _task: UiEvent, panel: StoryState.PageInstance, result: String, reason: String) -> void:
	var item := _detached_page(panel)
	if item.is_empty():
		return
	_stage.hide_game_overlay(panel)
	_start_detached_lifecycle(panel, "closed", result, reason, _finish_detached_closed.bind(panel))


func _finish_detached_closed(_success: bool, _task: UiEvent, panel: StoryState.PageInstance) -> void:
	var item := _detached_page(panel)
	if item.is_empty():
		return
	_detached_pages.erase(item.page.pageId)
	_sync_detached_focus()


func _lifecycle_entries(item: Dictionary, phase: String, result: String, reason: String) -> Array:
	var entries := []
	var inputs := {"page:result": result, "page:reason": reason}
	for key: String in item.outputs:
		inputs["page:out_" + key] = item.outputs[key]
	for entry: Variant in item.page.get("lifecycle", {}).get(phase, []):
		if entry is int or entry is float and entry == int(entry):
			var index := int(entry)
			var programs: Array = _book.get("uiEvents", {}).get("entries", [])
			if index < 0 or index >= programs.size():
				continue
			var provided := {}
			for pin: Dictionary in programs[index].get("exposedInputs", []):
				if inputs.has(pin.id):
					provided[pin.id] = inputs[pin.id]
			entries.append({"entry": index, "inputs": provided})
	return entries


func _store_lifecycle_call(task: UiEvent, panel: StoryState.PageInstance) -> void:
	var item := _detached_page(panel)
	if item.is_empty() or task.page_call == null:
		return
	item.outputs = task.page_call.outputs.duplicate(true)


func _start_detached_lifecycle(panel: StoryState.PageInstance, phase: String, result: String, reason: String, done: Callable, allow_wait := false) -> void:
	var item := _detached_page(panel)
	if item.is_empty() or phase != "closed" and (_detached_lifecycle_lock or not _detached_tasks.is_empty()):
		done.call(false, null)
		return
	var entries := _lifecycle_entries(item, phase, result, reason)
	if entries.is_empty():
		done.call(true, null)
		return
	var call := _detached_call(panel)
	call.result = result
	call.reason = reason
	call.close_requested = phase == "closeRequested"
	var task := UiEvent.new(panel, false, call)
	var changed_keys: Array[String] = []
	var problem := task.execute(_state, _book.get("uiEvents", {}), entries, changed_keys, allow_wait)
	if not problem.is_empty():
		_finish_ui(problem, changed_keys, false, true)
		done.call(false, task)
		return
	if not task.waiting():
		var success := _finish_ui("", changed_keys, false, true)
		if success:
			_store_lifecycle_call(task, panel)
		done.call(success, task)
		return
	_detached_tasks[panel.id] = {"task": task, "panel": panel, "kind": "lifecycle", "done": done}
	_detached_lifecycle_lock = true
	_stage.set_game_overlay_busy(panel, true)
	if not task.question.is_empty() and not _stage.show_ui_question(task.question, _answer_detached_ui.bind(panel, task)):
		_finish_detached_event(_detached_tasks[panel.id], "确认框无法打开，已取消本次操作。", [])


func _sync_detached_focus() -> void:
	if _detached_lifecycle_lock:
		return
	var target: StoryState.PageInstance = null
	for page_id in _detached_pages.keys():
		var item: Dictionary = _detached_pages[page_id]
		if item.get("closing", false):
			continue
		var panel: StoryState.PageInstance = item.panel
		if _stage.game_overlay_presented(panel) and _stage.game_overlay_accepts(panel):
			target = panel
	for page_id in _detached_pages.keys():
		var item: Dictionary = _detached_pages[page_id]
		if item.get("closing", false) or _detached_tasks.has(item.panel.id):
			continue
		var focused: bool = item.get("focused", false)
		var desired: bool = is_same(item.panel, target)
		if focused == desired:
			continue
		item.focused = desired
		_start_detached_lifecycle(item.panel, "focusGained" if desired else "focusLost", "", "", _ignore_detached_lifecycle)
		return


func _ignore_detached_lifecycle(_success: bool, _task: UiEvent) -> void:
	return


func _clear_detached_pages() -> void:
	_detached_lifecycle_lock = true
	for page_id in _detached_tasks:
		var pending: Dictionary = _detached_tasks[page_id]
		if not pending.task.question.is_empty():
			_stage.hide_ui_question()
		pending.task.cancel()
	_detached_tasks.clear()
	if _stage != null and _stage.has_method("hide_game_overlay"):
		for page_id in _detached_pages:
			var item: Dictionary = _detached_pages[page_id]
			item.closing = true
			_stage.hide_game_overlay(item.panel)
			_start_detached_lifecycle(item.panel, "closed", "", "parentClosed", _finish_detached_closed.bind(item.panel))
	_detached_pages.clear()
	_detached_lifecycle_lock = false


func _detached_snapshot() -> Array:
	var saved := []
	for page_id in _detached_pages:
		var item: Dictionary = _detached_pages[page_id]
		var panel: StoryState.PageInstance = item.panel
		saved.append({"key": item.key, "inputs": item.inputs.duplicate(true), "remaining": item.remaining,
			"ownerNode": item.ownerNode, "ownerScene": item.ownerScene, "values": panel.values.duplicate(true),
			"timers": panel.triggers.snapshot(), "properties": panel.properties.overrides.duplicate(true),
			"outputs": item.outputs.duplicate(true)})
	return saved


func _restore_detached_pages(saved: Array) -> void:
	for item: Dictionary in saved:
		var request := {"key": item.key, "inputs": item.inputs}
		var page := PageCall.page(_book, request)
		if page.is_empty():
			_fail("存档中的覆盖页已不存在。")
			return
		var panel := StoryState.PageInstance.new(page, item.values, item.timers, item.properties)
		_detached_pages[page.pageId] = {"key": item.key, "inputs": item.inputs.duplicate(true), "page": page, "panel": panel,
			"ownerNode": item.ownerNode, "ownerScene": item.ownerScene, "remaining": item.remaining, "outputs": item.outputs.duplicate(true)}
		if not _stage.show_game_overlay(page, panel, _close_detached_page.bind(panel), false):
			_fail("存档中的覆盖页无法恢复。")
			return


func _select_dialogue() -> void:
	_dialogue_id = PageStack.dialogue_id(_book, _pages.frames, _pages.jump)
	if _stage.has_method("select_dialogue"):
		_stage.select_dialogue(_dialogue_id)


func _enter_page_story(index: int, origin: Dictionary, event: Dictionary = {}) -> void:
	if _waiting != "gamePage" or not _state.is_game_page:
		_stage.notice("原游戏页已关闭，无法进入剧情。")
		return
	var request := PageStack.target(_book, PageStack.location(self, index))
	if request.get("mode") == "call" and _stack.size() + _pages.depth() >= PageStack.MAX_DEPTH:
		_stage.notice("剧情调用超过 32 层，请检查页面是否反复调用自身。")
		return
	var from_startup := _startup.active()
	var leaving_intro: bool = _startup.to_title if from_startup else _pages.in_intro()
	var playback := _pages.push(self, index, origin, event)
	if playback.is_empty():
		_stage.notice("剧情入口或返回操作已失效，已保留当前页面。")
		return
	_page_call = {}
	_components.begin_tick()
	_reading.stop()
	_resuming_page = false
	_waiting = ""
	if leaving_intro and playback.mode == "jump":
		_state.complete_intro(_book.startup)
		_flush_player()
	if from_startup:
		var source: Dictionary = _stage.capture_startup_page() if playback.has("transition") else {}
		_startup.begin([], false)
		_flow.restore(_stage)
		_clear_startup_stage()
		_flow.leave_frame({}, source)
	_stage.hide_game_page()
	_state.open_page({})
	_stack = []
	_select_dialogue()
	_route(playback.target, "", "")
	if playback.has("transition"):
		_scene_id = ""
		_flow.defer_scene(playback.transition)
	if from_startup:
		_enter_destination(false)
		return
	_status()
	_drive()


func _return_to_game_page() -> void:
	var frame: Dictionary = _pages.frames.pop_back()
	_pages.returning = false
	_page_call = frame.get("pageCall", {}).duplicate()
	var page := PageStack.source_page(_book, frame)
	var route := PageStack.StoryRoute.resolve(page, frame.origin, _state.tables.definitions)
	_reading.stop()
	_select_dialogue()
	_clear_line()
	if frame.has("startup"):
		if not SceneEvents.enter(self, ""):
			return
		_startup.resume_page(_book, frame)
		_component_result(_components.stop() if _startup.to_title else _components.finish_story())
		if _broken:
			return
		if not Snapshot.StageState.restore_sound(_audio, frame.stage.sound):
			_fail("无法恢复开场页面的声音。")
			return
		Snapshot.restore_stage(self, frame.stage)
		_history.clear()
		_scene_id = ""
		_node_id = _startup.entry_id(_book)
	else:
		_audio.stop("voice")
		_stage.clear_dialogue()
		_node_id = frame.node
		if _scene_id != _book.nodes[frame.node].sceneId:
			_enter_scene(_book.nodes[frame.node].sceneId)
	if _broken:
		return
	if route.is_empty() or not _state.restore_page(page, frame.values, frame.timers, frame.properties, frame.outputs):
		_fail("无法恢复调用剧情的游戏页。")
		return
	_stack = frame.stack.map(func(identity: String): return _book.nodes[identity])
	_line_index = _page_call.get("index", 0)
	_node_prepared = not _startup.active()
	_choices = []
	_waiting = "gamePage"
	_show_game_page()
	_status()
	_resuming_page = true
	var continuation: Callable = _stage.game_page_return(frame.origin, route)
	if not frame.event.is_empty():
		var saved: Dictionary = frame.event.merged({"playback": frame.playback})
		if not _ui_click(route.entries, continuation, frame.origin, saved):
			_checkpoint_return()
			return
	if continuation.is_valid():
		continuation.call()
	_checkpoint_return()


func _checkpoint_return() -> void:
	if _resuming_page and _ui_task == null:
		_resuming_page = false
		if _waiting == "gamePage" and not _broken:
			_position(true)
			if _startup.active():
				_flush_player()
			else:
				_save()


func _close_game_page(cancelled: bool, owner: Dictionary) -> void:
	if _waiting != "gamePage" or not is_same(owner, _state.page_values) or _ui_task != null or _manual or _reviewing or _browsing or trace.paused or _broken:
		return
	_state.page_completion = {"result": "取消" if cancelled else "", "reason": "cancelled" if cancelled else "completed"}
	_leave_game_page("cancel")


func _leave_game_page(port: String) -> void:
	_components.begin_tick()
	_resuming_page = false
	if _startup.active():
		var cancelled: bool = _state.page_completion.get("reason") == "cancelled" or _state.page_completion.get("result") in ["cancel", "取消"]
		if cancelled and _startup.current.cancel == "title":
			_reset(Destination.DIRECT_TITLE)
			return
		if _startup.has_transition():
			_startup.source = _stage.capture_startup_page()
	_waiting = ""
	_stage.hide_game_page()
	if _startup.active():
		_state.open_page({})
		_drive()
		return
	if not _page_call.is_empty():
		PageCall.finish(self, _state.page_completion.result, _state.page_completion.reason)
		_status()
		_drive()
		return
	_state.open_page({})
	_status()
	_route(_book.nodes[_node_id].get(port, ""), port)
	_drive()


func _refresh_interaction() -> void:
	if _waiting != "interaction" or _broken:
		return
	var previous := _interaction.statuses
	if not _interaction.refresh(_scene.actors, _clips, _project_area):
		return
	_stage.interact(_book.nodes[_node_id], _interaction.available, _interaction.remaining, _interaction.instance)
	if not is_same(previous, _interaction.statuses):
		_position()


func interact(port: String, instance: int) -> void:
	if _ui_task != null or _manual or _reviewing or _browsing or trace.paused or _broken or _waiting != "interaction" or instance != _interaction.instance:
		return
	_components.begin_tick()
	_refresh_interaction()
	var target: Variant = _interaction.pick(_book.nodes[_node_id], port, instance)
	if target is String:
		_leave_interaction(port, target)


func _leave_interaction(port: String, target: String) -> void:
	_waiting = ""
	_stage.clear_dialogue()
	_status()
	_route(target, port)
	_drive()


func _advance_handoff(node: Dictionary) -> bool:
	var following: Dictionary = {}
	if node.get("sceneId", _scene_id) == _scene_id and _flow.continues_dialogue():
		match node.get("kind", ""):
			"passage":
				if _line_index >= node.lines.size():
					return true
				var next_line: Dictionary = node.lines[_line_index]
				if not next_line.get("silent", false):
					following = next_line
			"start", "jump", "call", "return":
				return true
			"set", "condition":
				if not _components.has_line_exit_events(_scene.actors, _clips):
					return true
	if not _seeking:
		_stage.clear_dialogue(_continue_panel(following), following.get("speaker", ""))
	_line_exit_wait = _expire_line_objects(false, following)
	return false


func _graph_effect(action: Dictionary) -> StageBinding.DialogueEffect:
	return StageBinding.dialogue_effect(_book, action.blueprintId, _dialogue_graphs)


func _data_call(action: Dictionary) -> bool:
	return action.kind == "blueprint" and _graph_effect(action) == StageBinding.DialogueEffect.DATA


func _cast_start(actions: Array) -> int:
	for index in actions.size():
		var action: Dictionary = actions[index]
		if _data_call(action) or StageBinding.accompanies_cast(action):
			continue
		return index if _opens_cast(action) else 0
	return 0


func _opens_cast(action: Dictionary) -> bool:
	if action.kind != "linePerformance":
		return action.kind in ["show", "hide"] or (action.kind == "blueprint" and _graph_effect(action) == StageBinding.DialogueEffect.CAST)
	for cue: Dictionary in action.cues:
		if cue.at > StageCues.EPSILON:
			break
		if _opens_cast(cue.action):
			return true
	return false


func _panel_action(action: Dictionary) -> bool:
	match action.kind:
		"blueprint": return _graph_effect(action) != StageBinding.DialogueEffect.BOUNDARY
		"visual": return not action.get("transitionWait", false) and (action.get("persistent", false) or not action.get("wait", false))
		"hideVisual": return not action.get("wait", true)
		"storyCue": return action.command.operation == "set"
		"linePerformance":
			for cue: Dictionary in action.cues:
				if not _panel_action(cue.action):
					return false
			return true
	return StageBinding.accompanies_cast(action) or action.kind in ["show", "hide", "animate", "playActorMotion",
		"camera", "shake", "startDialogue", "lineText", "lineVoice"]


func _continue_panel(following: Dictionary) -> bool:
	if following.is_empty() or following.has("place"):
		return false
	for action: Dictionary in following.actions:
		if not _panel_action(action):
			return false
	return true


func _expire_line_objects(entering_interaction: bool = false, following: Dictionary = {}) -> float:
	var changed_visuals := Visuals.expire(_clips, _seeking)
	if changed_visuals and not _seeking:
		_stage.visuals(Visuals.layers(_clips))
	var updates := {}
	var actions: Array = following.get("actions", [])
	var timed := actions.any(func(item: Dictionary) -> bool: return item.kind == "linePerformance")
	var displays: Array[Dictionary] = []
	var between_lines := not following.is_empty() and not timed
	var defer_cast := false
	_line_cast_start = _cast_start(actions)
	for index in range(_line_cast_start, actions.size()):
		var action: Dictionary = actions[index]
		if _data_call(action):
			continue
		if action.kind not in ["show", "hide"]:
			defer_cast = _opens_cast(action)
			if displays.is_empty() and action.kind == "background":
				between_lines = false
			break
		displays.append(action)
	var end := Motion.display_batch_end(displays, 0, _scene.actors, timed)
	for index in end:
		updates[displays[index].id] = true
	var retiring: Array[String] = []
	for identifier in _scene.actors.keys():
		var actor: Dictionary = _scene.actors[identifier]
		if actor.get("lifetime", "") == "line":
			if _line.get("silent", false):
				actor.carried = true
				continue
			if updates.has(identifier) or (entering_interaction and actor.get("carried", false)):
				continue
			if defer_cast and end == displays.size():
				_pending_line_actors[identifier] = true
			else:
				retiring.append(identifier)
	if changed_visuals and retiring.is_empty():
		_sync_stage_objects()
	return _depart_line_actors(retiring, between_lines, between_lines or not updates.is_empty())


func _depart_line_actors(identifiers: Array, blocking: bool, apply_rule: bool) -> float:
	if identifiers.is_empty():
		return 0.0
	var wait := 0.0
	for identifier: String in identifiers:
		var actor: Dictionary = _scene.actors.get(identifier, {})
		var duration := _motion.depart(_scene, identifier, {}, _seeking, apply_rule)
		if blocking and actor.get("exitWait", true):
			wait = maxf(wait, duration)
	if not _seeking:
		_stage.present(_scene, {"kind": "cast", "ids": identifiers})
	_sync_stage_objects()
	return wait


func _settle_line_actors() -> void:
	if _remaining <= 0.0 and _cues.until_held_call() <= StageCues.EPSILON:
		if _in_graph:
			return
		if _action_index < _actions.size():
			var action: Dictionary = _actions[_action_index]
			if _opens_cast(action) or _data_call(action) or StageBinding.accompanies_cast(action):
				return
	var retiring := _pending_line_actors.keys()
	_pending_line_actors.clear()
	var wait := _depart_line_actors(retiring, not _timeline.active, true)
	if _seeking:
		_dispatch_cues(wait)
	else:
		_remaining = maxf(_remaining, wait)


func _capture_frame() -> Dictionary:
	var frame := {"scene": _motion.copy_scene(_scene), "layers": Visuals.layers(Visuals.snapshot(_clips))}
	if _book.has("sceneObjects"):
		frame.scene.sceneWorld = _scene_world.snapshot()
	if not _chapter.is_empty():
		frame.chapter = _chapter
	return frame


func _finish_line() -> bool:
	var spoken: bool = not _line.get("silent", false)
	var handoff: bool = spoken and not _line.get("finish", false) and not _line.has("endTransition")
	if spoken and not handoff and not _seeking:
		_stage.clear_dialogue()
	_state.open_page({})
	_exit_elapsed = -1.0
	if not _seeking:
		var node: Dictionary = _book.nodes[_node_id]
		var exits: bool = node.kind == "chapterTitle" or _line_index + 1 >= node.lines.size()
		var fallback: Dictionary = _line.get("endTransition", {})
		if exits or not fallback.is_empty():
			_flow.leave_frame(fallback, _capture_frame())
	if not _parallel_chapter():
		_chapter = {}
	if not handoff:
		_expire_line_objects()
		if _broken:
			return false
	_timeline.begin()
	_line_index += 1
	if _line.get("finish", false):
		if _pages.in_intro():
			_state.complete_intro(_book.startup)
		_pages.clear()
		_node_id = ""
	_clear_line()
	_waiting = ""
	return handoff


func _write_slot(slot: int) -> void:
	var candidate := _snapshots.for_save(self)
	if candidate.is_empty():
		save_error = "当前剧情位置无法快存。"
		return
	var saved := _slots.write(slot, candidate, _slot_thumbnail)
	save_error = "" if saved else _slots.notice
	if saved:
		_dismiss_menu()
	_stage.notice(_slots.notice)
	_flush_player()


func _read_slot(slot: int) -> void:
	var candidate := _slots.read(slot)
	if candidate.is_empty():
		_stage.notice(_slots.notice if not _slots.notice.is_empty() else "存档已不存在")
		_status()
		return
	_restore(candidate, slot)


func _confirmation_changed(active: bool) -> void:
	if _open_panel in ["flowchart", "preferences", "voiceSettings", "staff", "gallery", "pause", "chapterSelect"]:
		_status()
		return
	_open_panel = "confirmation" if active else ""
	if not _record_mode.is_empty() or _reviewing:
		_status()
		return
	_browsing = active
	browsing_changed.emit(active)
	_status()


func _open_menu(kind: String, read_only: bool) -> void:
	_reading.stop()
	if kind == "pause" and StorySlots.has_pages(_book):
		_slot_thumbnail = _stage.capture_slot_thumbnail()
	_browsing = true
	browsing_changed.emit(true)
	if kind in ["load", "save"]:
		_show_slots_page(kind, 0, read_only)
	elif kind in ["gallery", "music", "voiceCollection"]:
		_open_panel = "gallery"
		var rows := _state.gallery_rows(_book.title.get("gallery", []), _matches)
		_stage.show_gallery(rows, _book.get("recordPages", {}), kind, _audio)
	else:
		_show_panel(kind)


func _active_panel(include_paused := false) -> StoryState.PageInstance:
	if not (_browsing or _reviewing) or not _stage.has_method("active_panel"):
		return null
	return _stage.active_panel(include_paused)


func _show_panel(kind: String) -> void:
	_open_panel = kind
	_stage.show_panel(kind, _state, _history, _audio, _node_id)


func _clear_record_state() -> void:
	_record_deletions.clear()
	_delete_request = {}
	_record_mode = ""
	_record_page = 0
	_record_from_title = false


func _close_slots() -> void:
	_slot_thumbnail = null
	_clear_record_state()
	if _browsing:
		if _open_panel in ["preferences", "voiceSettings"]:
			_flush_player()
		if _open_panel == "gallery":
			_stage.hide_gallery()
			_flush_player()
		else:
			_stage.hide_slots()
		_open_panel = ""
		_browsing = false
		browsing_changed.emit(false)


func _dismiss_menu() -> void:
	var opening := _waiting == "startupMenu"
	var settings := _open_panel in ["preferences", "voiceSettings"]
	var parent: String = _stage.return_to_panel() if _browsing else ""
	if parent.is_empty():
		if opening and _startup.has_transition():
			_startup.source = _stage.capture_startup_page()
		_close_slots()
	else:
		_clear_record_state()
		_open_panel = parent
		if settings:
			_flush_player()
	if settings:
		_refresh_conditions()
		_flush_updates()
		_position(true)
	if opening and parent.is_empty():
		_waiting = ""
		_drive()
	else:
		_status()


func _show_slots_page(mode: String, page_index: int, from_title: bool) -> void:
	var definition := _slots.page_definition(mode, page_index)
	_delete_request = {}
	_record_deletions.clear()
	_record_mode = mode
	_record_page = page_index
	_record_from_title = from_title
	if definition.get("custom", false):
		var entries := _slots.entries(mode, page_index, from_title)
		for entry: Dictionary in entries:
			if entry.has("deleteAction"):
				_record_deletions[entry.deleteAction] = entry.duplicate()
		_stage.show_slots(entries, from_title, definition)
	elif StorySlots.has_pages(_book) or _book.has("pausePage") or _book.get("menuShortcut") in ["save", "load"]:
		_stage.show_slots(_slots.entries("", page_index), from_title, definition)
	else:
		_stage.show_slots(_slots.entries(), from_title)


func _can_delete_slot(slot: int) -> bool:
	return _browsing and _open_panel.is_empty() and not _manual and not trace.paused and not _broken \
		and not _record_from_title and not _startup.active() and _waiting in CHECKPOINTS and not _history.is_empty() \
		and _slots.can_delete(_record_mode, _record_page, slot)


func _ask_delete_slot(action: String) -> void:
	if not _delete_request.is_empty() or not _record_deletions.has(action):
		return
	var entry: Dictionary = _record_deletions[action]
	if not _can_delete_slot(entry.slot):
		return
	if not _slots.current(entry):
		_stage.notice(StorySlots.QuickSave.CHANGED)
		_show_slots_page(_record_mode, _record_page, _record_from_title)
		return
	var index: int = entry.slot - _record_page * _slots.page_size(_record_mode)
	var page := str(_record_page + 1)
	var system := {"operation": "deleteSave", "slot": "%s-%d" % [page, index], "slotPage": page,
		"slotName": str(index), "slotIndex": index, "slotTime": entry.time, "slotTitle": entry.summary,
		"slotOccupied": true, "message": "确定删除第 %s 页的存档 %02d 吗？删除后无法恢复。" % [page, entry.slot]}
	var collection: Dictionary = _book.recordPages[_record_mode].row.collection
	var question := {"deleteConfirmation": collection.deleteConfirmation, "system": system}
	_delete_request = {"mode": _record_mode, "page": _record_page, "slot": entry.slot, "revision": entry.revision}
	if not _stage.show_ui_question(question, _answer_delete_slot.bind(_delete_request)):
		_delete_request = {}
		_stage.notice("删除确认页面不可用，已取消操作")


func _answer_delete_slot(accepted: bool, request: Dictionary) -> void:
	if not is_same(request, _delete_request):
		return
	_delete_request = {}
	if not accepted or request.mode != _record_mode or request.page != _record_page or not _can_delete_slot(request.slot):
		return
	_slots.delete_manual(_record_mode, _record_page, request.slot, request.revision)
	_stage.notice(_slots.notice)
	_show_slots_page(_record_mode, _record_page, _record_from_title)


func _menu_command(action: String) -> void:
	if _manual or trace.paused or _broken:
		return
	var subpage := action in ["voiceSettings", "staff"]
	if (subpage or action == "chapterSelect") and not _book.has(action + "Page"):
		return
	if not _open_panel.is_empty():
		if (_open_panel == "preferences" and subpage) or (_open_panel == "pause" and (subpage or action in ["preferences", "chapterSelect"])):
			_show_panel(action)
			_status()
		elif _open_panel == "pause" and action in ["recordMode:save", "recordMode:load", "slots"] and not _history.is_empty():
			_open_panel = ""
			_show_slots_page("load" if action == "recordMode:load" else "save", 0, false)
			_status()
		elif action == ("closeGallery" if _open_panel == "gallery" else "closePanel"):
			_dismiss_menu()
		elif _open_panel in ["preferences", "pause"] and action == "title" and _book.has("title"):
			if _waiting == "startupMenu" and _startup.to_title:
				_state.complete_intro(_book.startup)
			_reset(Destination.DIRECT_TITLE)
		elif action.begins_with("sound:"):
			_audio.play("sound", action.trim_prefix("sound:"))
		return
	if subpage or action in ["preferences", "flowchart", "chapterSelect", "pauseMenu"]:
		if _browsing or (_waiting != "title" and _waiting not in CHECKPOINTS) or (action == "flowchart" and not _book.has("flowchart")):
			return
		if action == "pauseMenu" and (not _book.has("pausePage") or _waiting == "title"):
			return
		_open_menu("pause" if action == "pauseMenu" else action, _waiting == "title")
		_status()
		return
	if action == "slots" or (not _browsing and action in ["recordMode:save", "recordMode:load"]):
		if _browsing:
			_dismiss_menu()
			return
		elif _waiting == "title" or (_waiting in CHECKPOINTS and not _history.is_empty()):
			var from_title := _waiting == "title"
			var mode := "load" if from_title else "save"
			if not from_title and action.begins_with("recordMode:"):
				mode = action.trim_prefix("recordMode:")
			if not from_title and StorySlots.has_pages(_book):
				_slot_thumbnail = _stage.capture_slot_thumbnail()
			_open_menu(mode, from_title)
		_status()
	elif _browsing:
		if action == "title" and _waiting != "startupMenu":
			_reset(Destination.TITLE)
		elif action == "loadQuick":
			_read_slot(0)
		elif action in ["save", "quickSave"] and not _record_from_title:
			_write_slot(0)
		elif action == "load":
			_read_slot(0)
		elif action.begins_with("recordMode:"):
			var mode := action.trim_prefix("recordMode:")
			if mode in ["save", "load"] and not (_record_from_title and mode == "save"):
				_show_slots_page(mode, 0, _record_from_title)
		elif action.begins_with("recordPage:"):
			var page_text := action.trim_prefix("recordPage:")
			if page_text.is_valid_int():
				var page_index := page_text.to_int()
				if _record_mode in ["save", "load"] and page_index >= 0 and page_index < _slots.page_count(_record_mode):
					_show_slots_page(_record_mode, page_index, _record_from_title)
		elif action.begins_with("recordDelete:"):
			_ask_delete_slot(action)
		elif action.begins_with("recordSave:") or action.begins_with("recordLoad:"):
			var parts := action.split(":", true, 2)
			if parts.size() == 3 and parts[1].is_valid_int():
				var entry := {"slot": parts[1].to_int(), "revision": parts[2]}
				var expected_mode := "load" if parts[0] == "recordLoad" else "save"
				if entry.slot == StorySlots.AUTOMATIC:
					if parts[0] != "recordLoad":
						return
					expected_mode = _record_mode
				if _record_mode != expected_mode or not _slots.includes_slot(_record_mode, _record_page, entry.slot):
					return
				if not _slots.current(entry):
					_stage.notice("存档内容已变化，请重新选择")
					_show_slots_page(_record_mode, _record_page, _record_from_title)
				elif parts[0] == "recordLoad" and (_record_from_title or _waiting in CHECKPOINTS):
					_read_slot(entry.slot)
				elif parts[0] == "recordSave" and not _record_from_title and _waiting in CHECKPOINTS and not _history.is_empty():
					_write_slot(entry.slot)
				else:
					_stage.notice("当前位置不能执行此存档操作")
		elif action.begins_with("load:") or action.begins_with("save:"):
			var number := action.substr(5)
			if not number.is_valid_int() or not _slots.includes_slot("", _record_page, number.to_int()):
				return
			if _book.get("recordPages", {}).has(_record_mode):
				return
			if action.begins_with("load:"):
				_read_slot(number.to_int())
			elif not _record_from_title and not _book.get("recordPages", {}).has("save") and _waiting in CHECKPOINTS and not _history.is_empty():
				_write_slot(number.to_int())
	elif _waiting == "title":
		if action == "start" or action.begins_with("start:"):
			Startup.start_button(self, action)
		elif (action == "gallery" and _book.title.has("gallery")) or (action in ["music", "voiceCollection"] and _book.get("recordPages", {}).has(action)):
			_open_menu(action, true)
			_status()
		elif action == "load":
			_read_slot(0)
		elif action.begins_with("sound:"):
			_audio.play("sound", action.trim_prefix("sound:"))


func command(action: String) -> void:
	if _ui_task != null and action not in ["pause", "resume", "restart"]:
		if action == "cancelUi":
			_cancel_ui()
			_checkpoint_return()
			_status()
		elif action.begins_with("sound:") and not _manual and not _ui_task.question.is_empty():
			_audio.play("sound", action.trim_prefix("sound:"))
		return
	if _open_panel == "confirmation" and action not in ["pause", "resume", "restart"]:
		if action.begins_with("sound:") and not _manual:
			_audio.play("sound", action.trim_prefix("sound:"))
		return
	if _startup.active() and action not in ["pause", "resume", "restart"]:
		if _waiting == "startupMenu":
			_menu_command(action)
		elif action == "advance":
			_skip_startup_step()
		elif _waiting == "gamePage" and action.begins_with("sound:") and not _ui_blocked():
			_audio.play("sound", action.trim_prefix("sound:"))
		return
	if _waiting == "end" and _book.get("title", {}).has("ending") and action not in ["pause", "resume", "restart"]:
		if not _manual and not _broken:
			if action == "start" or action.begins_with("start:"):
				Startup.start_button(self, action)
			elif action == "title":
				_reset(Destination.TITLE)
			elif action.begins_with("sound:"):
				_audio.play("sound", action.trim_prefix("sound:"))
		return
	if _reviewing and action not in ["history", "pause", "resume", "restart"]:
		_history_voice(action)
		return
	var record_action: bool = action in ["recordMode:save", "recordMode:load"] or (action == "slots" and (
		StorySlots.has_pages(_book) or _waiting in ["gamePage", "exploration"] or _book.get("menuShortcut") in ["save", "load"]))
	if (_browsing or record_action or action in ["preferences", "flowchart", "voiceSettings", "staff", "pauseMenu", "chapterSelect"] or (_book.has("title") and (_waiting == "title" or action == "slots"))) and action not in ["pause", "resume", "restart"]:
		_menu_command(action)
		return
	if action.begins_with("sound:"):
		if _waiting in ["line", "choice", "gamePage", "exploration"] and not _manual and not trace.paused and not _broken:
			_audio.play("sound", action.trim_prefix("sound:"))
		return
	match action:
		"history":
			if _reviewing:
				_close_history()
				_status()
			else:
				_open_history()
		"pause", "resume":
			if _ui_task == null and _open_panel != "confirmation":
				_close_history()
			_manual = action == "pause"
			_status()
		"restart": restart()
		"back": _restore(_snapshots.previous(_waiting))
		"save": _write_slot(0)
		"load": _read_slot(0)
		"auto", "skip":
			if _waiting == "line":
				if action == "skip" and not _reading.can_skip:
					_stage.notice("当前台词尚未读过 · 仅快进已读内容")
					return
				_reading.toggle(action)
				if _reading.mode == "skip":
					_flow.tick(_stage, 0.0, true)
				_status()
		"advance":
			if _manual or trace.paused or _broken or _cover_wait or _waiting == "exploration":
				return
			_components.begin_tick()
			if _timeline.text_shown and _stage.finish_text():
				return
			if not _line.get("silent", false) and (_timeline.holding or (_timeline.timed_text and not _timeline.text_shown)):
				return
			if _remaining > 0.0:
				if _line.get("clickSkip", true):
					_tick_timeline(_remaining, false, true)
					_flush_updates()
				return
			if _waiting != "line" or not _timeline.text_shown:
				return
			_reading.stop()
			_next_line()


func _next_line() -> void:
	if _exit_elapsed < 0.0 and _reading.mode != "skip" and _line.get("textMotion", {}).has("exit"):
		_exit_elapsed = 0.0
		_cues.cancel("")
		_stage.text_exit(0.0)
		_status()
		return
	_snapshots.remember_dialogue(self, true)
	if not _reading.sustain:
		_audio.stop("voice")
	var handoff := _finish_line()
	if _broken:
		return
	_status()
	_drive(handoff)


func tick(delta: float) -> void:
	_scene_world.set_enabled(_can_move())
	if _player_flush_delay >= 0.0:
		_player_flush_delay -= delta
		if _player_flush_delay <= 0.0:
			_flush_player()
	if not _manual and not trace.paused and not _broken:
		_tick_detached_pages(delta)
		_tick_detached_events(delta)
	if _ui_task != null:
		_tick_ui(delta)
		return
	if _manual or trace.paused or _broken:
		return
	if _browsing or _reviewing:
		if _waiting == "startupMenu":
			_flow.tick(_stage, delta)
		var panel := _active_panel()
		if panel != null:
			panel.properties.advance_motion(delta)
		if panel != null and panel.triggers.has_timers():
			panel.triggers.begin_frame()
			_advance_timers(delta, panel)
		return
	if _state.hud_properties.motion != null and _stage.has_method("hud_visible") and _stage.hud_visible():
		_state.hud_properties.advance_motion(delta)
	_state.page_triggers.begin_frame()
	if _waiting == "title":
		_flow.tick(_stage, delta)
		_tick_page(delta)
		return
	var skipping: bool = _reading.mode == "skip" and _line.get("clickSkip", true) and delta > 0.0
	_watch_delay = maxf(0.0, _watch_delay - delta)
	_components.begin_tick()
	if not skipping:
		var exits: Array = _book.nodes[_node_id].exits if _waiting == "exploration" else []
		for changes in _scene_world.tick(delta, exits):
			if not SceneEvents.dispatch(self, changes):
				return
			var route := _scene_world.entered_exit(exits, changes)
			if not route.is_empty():
				_waiting = ""
				_status()
				_route(route.target, route.id)
				_drive()
				return
			_position()
	_tick_timeline(delta, skipping, false)
	_flush_updates()


func _can_move() -> bool:
	var moving := _waiting == "exploration" or (_waiting == "line" and _scene_world.dialogue_movement())
	return moving and _reading.mode.is_empty() and _exit_elapsed < 0.0 and not _cover_wait \
		and _ui_task == null and not (_manual or _reviewing or _browsing or trace.paused or _broken or _seeking)


func _sync_stage_objects() -> void:
	if not _startup.active() and not _broken and _waiting != "end" and _components.has_story_objects():
		_component_result(_components.sync_stage(_scene.actors, _clips))


func _component_result(problem: String) -> void:
	if not problem.is_empty():
		_fail(problem)
		return
	if _components.changed:
		_refresh_conditions()


func _refresh_conditions() -> void:
	if _waiting == "choice":
		_offer(true)
	elif _waiting == "interaction" and _interaction.refresh_conditions(_book.nodes[_node_id], _scene.actors, _matches):
		_show_interaction()


func _ui_show(page: Dictionary) -> bool:
	_state.open_page(page)
	if not page.has("onShow"):
		return true
	var changed_keys: Array[String] = []
	var problem := UiEvent.new().execute(_state, _book.get("uiEvents", {}), page.onShow, changed_keys)
	if not problem.is_empty():
		_fail("页面显示事件未完成，" + problem)
		return false
	return true


func _page_active() -> bool:
	if _seeking or _waiting not in ["title", "line", "choice", "gamePage", "end"]:
		return false
	if _waiting == "line" and (not _timeline.text_shown or _exit_elapsed >= 0.0):
		return false
	return not _stage.has_method("page_visible") or _stage.page_visible(_waiting)


func _ui_key(shortcut: String, requested_panel: StoryState.PageInstance = null) -> bool:
	var panel := requested_panel if requested_panel != null else _active_panel()
	if panel == null and not _page_active():
		return false
	var triggers := _state.page_triggers if panel == null else panel.triggers
	var events := triggers.key_events(shortcut)
	if events.is_empty():
		return false
	var origin := {"key": shortcut}
	if panel != null:
		origin.panel = panel
		if not _detached_page(panel).is_empty():
			origin.detached = true
	_ui_click(events, Callable(), origin)
	return true


func _button_event(page_id: String, entries: Array, panel: StoryState.PageInstance = null) -> bool:
	if _button_dispatching or _ui_blocked(panel):
		return false
	var on_hud: bool = panel == null and not page_id.is_empty() and _state.hud_id == page_id
	var detached := not _detached_page(panel).is_empty() if panel != null else false
	if panel != null:
		if panel.id != page_id or detached and not _stage.has_game_overlay(panel):
			return false
	elif on_hud:
		if _seeking or _waiting not in ["line", "exploration"] or not _stage.hud_active():
			return false
	elif _state.page_id != page_id or not _page_active():
		return false
	_button_dispatching = true
	var changed_keys: Array[String] = []
	var task := UiEvent.new(panel, on_hud, _detached_call(panel) if detached else null)
	var problem := task.execute(_state, _book.get("uiEvents", {}), entries, changed_keys, detached)
	var origin := {"panel": panel, "detached": true} if detached else {"panel": panel, "hud": on_hud}
	if detached:
		var detached_success := _start_detached_event(task, panel, problem, changed_keys)
		_button_dispatching = false
		return detached_success
	var success := _complete_ui_task(task, origin, problem, changed_keys)
	_button_dispatching = false
	return success


func _timer_event(entry: int, changed: Array[String], panel: StoryState.PageInstance, detached := false) -> bool:
	if panel == null and not _state.page_result.is_empty():
		return false
	var keys: Array[String] = []
	var task := UiEvent.new(panel, false, _detached_call(panel) if detached else null)
	var problem := task.execute(_state, _book.get("uiEvents", {}), [entry], keys, detached)
	if not problem.is_empty():
		_stage.notice("本页的定时事件已停用，" + problem)
		return false
	if detached:
		return _start_detached_event(task, panel, problem, keys)
	changed.append_array(keys)
	return true


func _advance_timers(delta: float, panel: StoryState.PageInstance = null, detached := false) -> bool:
	var owner := _state.current_page
	var triggers := owner.triggers if panel == null else panel.triggers
	var changed: Array[String] = []
	if not triggers.advance(delta, _timer_event.bind(changed, panel, detached)):
		_stage.notice("本帧的页面定时事件过多，已停用超限事件。请增大触发间隔。")
	return _finish_ui("", changed, true, detached) and (not detached or not _detached_page(panel).is_empty()) and (detached or owner == _state.current_page)


func _tick_page(delta: float) -> void:
	var startup_timer := _startup.active() and _waiting == "gamePage" and _startup.page_remaining > 0.0
	if not startup_timer and _page_call.is_empty() and not _state.page_triggers.has_timers() and _state.page_properties.motion == null:
		return
	if not _page_active():
		return
	var close := false
	if startup_timer:
		delta = minf(delta, _startup.page_remaining)
		_startup.page_remaining -= delta
		close = _startup.page_remaining <= 1.0e-9
	elif not _page_call.is_empty():
		var duration: float = _current_page().opening.autoClose
		if duration > 0.0:
			delta = minf(delta, duration - _page_call.elapsed)
			_page_call.elapsed += delta
			close = _page_call.elapsed >= duration - 1.0e-9
	_state.page_properties.advance_motion(delta)
	if _state.page_triggers.has_timers() and not _advance_timers(delta):
		return
	if close:
		_state.page_completion = {"result": "完成", "reason": "completed"}
		_leave_game_page("success")


func _tick_detached_pages(delta: float) -> void:
	_sync_detached_focus()
	if _browsing or _reviewing or _detached_lifecycle_lock:
		return
	for page_id in _detached_pages.keys():
		var item: Dictionary = _detached_pages.get(page_id, {})
		if item.is_empty():
			continue
		var lifetime: String = item.page.opening.lifetime
		if (lifetime == "owner" and item.ownerNode != _node_id) or (lifetime == "scene" and item.ownerScene != _scene_id):
			_close_detached_page(false, item.panel)
			continue
		var panel: StoryState.PageInstance = item.panel
		if not _stage.game_overlay_presented(panel):
			continue
		if _detached_tasks.has(panel.id):
			continue
		if panel.properties.motion != null:
			panel.properties.advance_motion(delta)
		if not _detached_tasks.has(panel.id) and panel.triggers.has_timers():
			panel.triggers.begin_frame()
			if not _advance_timers(delta, panel, true) or _detached_page(panel).is_empty():
				continue
			if _detached_tasks.has(panel.id):
				continue
		if item.remaining > 0.0:
			item.remaining = maxf(0.0, item.remaining - delta)
			if item.remaining <= 1.0e-9:
				_close_detached_page(false, panel)


func _ui_blocked(panel: StoryState.PageInstance = null) -> bool:
	if _ui_task != null or _manual or trace.paused or _broken or _seeking:
		return true
	if _detached_lifecycle_lock:
		return true
	if panel == null:
		return _browsing or _reviewing
	if not _detached_page(panel).is_empty():
		return not _stage.has_game_overlay(panel) or _detached_tasks.has(panel.id)
	return panel != _active_panel()


func _write_ui_parameter(identity: String, value: Variant, panel: StoryState.PageInstance = null) -> bool:
	if _ui_blocked(panel):
		return false
	var changed_keys: Array[String] = []
	var problem := _state.commit_variables({identity: value}, changed_keys)
	return _finish_ui(problem, changed_keys)


func _ui_click(events: Array, continuation: Callable, origin: Dictionary = {}, returning: Dictionary = {}) -> bool:
	var panel: StoryState.PageInstance = origin.get("panel")
	if _ui_blocked(panel):
		return false
	if events.is_empty() and panel == null and _waiting == "gamePage":
		var route := PageStack.StoryRoute.resolve(_current_page(), origin, _state.tables.definitions)
		_enter_page_story(route.get("playback", -1), origin)
		return false
	var changed_keys: Array[String] = []
	var detached: bool = origin.get("detached", false) or panel != null and not _detached_page(panel).is_empty()
	if detached and not origin.get("detached", false):
		origin = origin.duplicate()
		origin.detached = true
	var task := UiEvent.new(panel, origin.get("hud", false), _detached_call(panel) if detached else null)
	events = PageStack.StoryRoute.row_events(events, origin)
	var problem := task.execute(_state, _book.get("uiEvents", {}), events, changed_keys, true, returning)
	if detached:
		return _start_detached_event(task, panel, problem, changed_keys)
	if task.waiting():
		_ui_task = task
		_ui_resume = continuation
		_ui_origin = origin
		_present_ui_wait()
		return false
	return _complete_ui_task(task, origin, problem, changed_keys)


func _complete_ui_task(task: UiEvent, origin: Dictionary, problem: String, changed_keys: Array[String]) -> bool:
	var detached: bool = origin.get("detached", false)
	if not _finish_ui(problem, changed_keys, false, detached):
		return false
	if detached:
		_store_detached_call(task, origin.panel)
		return not _broken
	if task.playback >= 0:
		_enter_page_story(task.playback, origin, task.suspended)
		return false
	return true


func _start_detached_event(task: UiEvent, panel: StoryState.PageInstance, problem: String, changed_keys: Array[String]) -> bool:
	if not problem.is_empty():
		_stage.notice("界面操作已取消，" + problem)
		return false
	if _detached_lifecycle_lock:
		task.cancel()
		return false
	if not task.waiting():
		if _finish_ui("", changed_keys, false, true):
			_store_detached_call(task, panel)
		return true
	if _detached_tasks.has(panel.id):
		task.cancel()
		return false
	var pending := {"task": task, "panel": panel, "kind": "event"}
	_detached_tasks[panel.id] = pending
	_stage.set_game_overlay_busy(panel, true)
	if not task.question.is_empty() and not _stage.show_ui_question(task.question, _answer_detached_ui.bind(panel, task)):
		_finish_detached_event(pending, "确认框无法打开，已取消本次操作。", [])
	return true


func _tick_detached_events(delta: float) -> void:
	if _ui_task != null or _manual or trace.paused or _browsing or _reviewing:
		return
	for page_id in _detached_tasks.keys():
		var pending: Dictionary = _detached_tasks.get(page_id, {})
		if pending.is_empty() or not pending.task.question.is_empty() or _detached_page(pending.panel).is_empty():
			continue
		var changed_keys: Array[String] = []
		var problem: String = pending.task.advance(delta, changed_keys)
		if pending.task.waiting():
			if not pending.task.question.is_empty() and not _stage.show_ui_question(pending.task.question, _answer_detached_ui.bind(pending.panel, pending.task)):
				_finish_detached_event(pending, "确认框无法打开，已取消本次操作。", [])
			continue
		_finish_detached_event(pending, problem, changed_keys)


func _answer_detached_ui(accepted: bool, panel: StoryState.PageInstance, task: UiEvent) -> void:
	var pending: Dictionary = _detached_tasks.get(panel.id, {})
	if pending.get("task") != task:
		return
	var changed_keys: Array[String] = []
	var problem: String = task.advance(0.0, changed_keys, accepted)
	if not task.waiting():
		_finish_detached_event(pending, problem, changed_keys)
	elif not task.question.is_empty():
		_stage.show_ui_question(task.question, _answer_detached_ui.bind(panel, task))


func _finish_detached_event(pending: Dictionary, problem: String, changed_keys: Array[String]) -> void:
	var panel: StoryState.PageInstance = pending.panel
	if _detached_tasks.get(panel.id, {}).get("task") != pending.task:
		return
	_detached_tasks.erase(panel.id)
	if pending.get("kind") == "lifecycle":
		_detached_lifecycle_lock = false
	_stage.set_game_overlay_busy(panel, false)
	var success := not _detached_page(panel).is_empty() and _finish_ui(problem, changed_keys, false, true)
	if success:
		_store_detached_call(pending.task, panel)
	if pending.get("kind") == "lifecycle":
		pending.done.call(success, pending.task)


func _store_detached_call(task: UiEvent, panel: StoryState.PageInstance) -> void:
	var item := _detached_page(panel)
	if item.is_empty() or task.page_call == null:
		return
	item.outputs = task.page_call.outputs.duplicate(true)
	if not task.page_call.port.is_empty():
		_close_detached_page(task.page_call.reason == "cancelled", panel)


func _present_ui_wait() -> void:
	if _ui_task.question.is_empty():
		_stage.set_ui_waiting(true)
	else:
		_stage.set_ui_waiting(false)
		if not _stage.show_ui_question(_ui_task.question, _answer_ui.bind(_ui_task)):
			_cancel_ui()
			_stage.notice("确认框无法打开，已取消本次操作。")
	_status()


func _answer_ui(accepted: bool, owner: UiEvent) -> void:
	if _ui_task == owner and not owner.question.is_empty():
		_tick_ui(0.0, accepted)


func _cancel_ui() -> void:
	if _ui_task == null:
		return
	var asking := not _ui_task.question.is_empty()
	_ui_task.cancel()
	_ui_task = null
	_ui_resume = Callable()
	_ui_origin = {}
	if asking:
		_stage.hide_ui_question()
	_stage.set_ui_waiting(false)


func _ui_owner_active(continuation: Callable) -> bool:
	if _ui_origin.get("detached", false):
		return not _detached_page(_ui_origin.panel).is_empty() and _stage.has_game_overlay(_ui_origin.panel)
	if _ui_origin.has("panel") and _ui_origin.panel != _active_panel(true):
		return false
	if continuation.is_null():
		if _ui_origin.get("hud", false):
			return _stage.hud_visible()
		if _ui_origin.has("mediaActive"):
			var active: Callable = _ui_origin.mediaActive
			return active.is_valid() and active.call()
		return _ui_origin.has("panel") or _page_active()
	if not continuation.is_valid():
		return false
	var page := continuation.get_object() as Control
	return is_instance_valid(page) and not page.is_queued_for_deletion() and page.is_visible_in_tree()


func _tick_ui(delta: float, answer: Variant = null) -> void:
	if not _ui_task.question.is_empty() and answer == null:
		return
	if not _ui_owner_active(_ui_resume):
		_cancel_ui()
		_status()
		return
	if _manual or trace.paused:
		return
	var changed_keys: Array[String] = []
	var problem := _ui_task.advance(delta, changed_keys, answer)
	if _ui_task.waiting():
		if answer != null or not _ui_task.question.is_empty():
			_present_ui_wait()
		return
	var continuation := _ui_resume
	var origin := _ui_origin
	var task := _ui_task
	_cancel_ui()
	_status()
	if _complete_ui_task(task, origin, problem, changed_keys) and continuation.is_valid() and _ui_owner_active(continuation):
		continuation.call()
	_checkpoint_return()


func _finish_ui(problem: String, changed_keys: Array[String], timed := false, detached := false) -> bool:
	if not problem.is_empty():
		_stage.notice("界面操作已取消，" + problem)
		return false
	if not detached and not _browsing and not _reviewing and _waiting == "gamePage" and not _state.page_result.is_empty():
		_flush_player()
		_leave_game_page(_state.page_result)
		return false
	if not changed_keys.is_empty():
		_refresh_conditions()
		_flush_updates()
		_position(true)
		if not timed:
			_flush_player()
		elif _player_flush_delay < 0.0:
			_player_flush_delay = 0.5
	return not _broken


func _tick_timeline(delta: float, skipping: bool, jumped: bool) -> void:
	var left := delta
	for iteration in 4096:
		var slice := left
		if _exit_elapsed >= 0.0 and not skipping:
			slice = minf(slice, maxf(0.0, _line.textMotion.exit.total - _exit_elapsed))
		if _cover_wait and not skipping:
			slice = minf(slice, _flow.until_reveal())
		if _waiting == "interaction" and _components.has_story_objects():
			slice = minf(slice, _interaction.until_timeout())
		if _remaining > 0.0 and not skipping and (_startup.active() or _line.has("endTransition") or _components.has_story_objects()):
			slice = minf(slice, _remaining)
		if (_timeline.active or _cues.pending()) and not skipping:
			slice = minf(slice, _cues.until_next())
			if _remaining > 0.0:
				slice = minf(slice, _remaining)
		if not _startup.active() and not jumped and not _seeking and _waiting != "end" and _book.has("componentHost"):
			slice = minf(slice, _components.next_interval(_clips))
			_component_result(_components.tick(slice))
			if _broken:
				return
		if not jumped and (not _startup.active() or _waiting == "gamePage"):
			var previous_page := _state.page_values
			_tick_page(slice)
			if _broken or not is_same(previous_page, _state.page_values):
				return
		_tick_slice(slice, skipping, jumped)
		left -= slice
		if left <= StageCues.EPSILON or _manual or _reviewing or _waiting == "title" or trace.paused or _broken:
			return
		skipping = skipping and _reading.mode == "skip" and _line.get("clickSkip", true)
	_fail("本句演出在一帧中推进超过 4096 步，请检查时间轴和剧情跳转。")


func _tick_slice(delta: float, skipping: bool, jumped: bool) -> void:
	var line_pending := _cues.has_line()
	_advance_stage(delta, skipping, jumped)
	if _broken:
		return
	if _cues.pending():
		if _dispatch_cues(delta, skipping):
			if _timeline.paused_call != null and _waiting.is_empty():
				_remaining = maxf(0.0, _remaining - delta)
			_drive()
			return
		if skipping:
			_advance_stage(0.0, true)
			if _broken:
				return
	if not _pending_line_actors.is_empty():
		_settle_line_actors()
		if _broken:
			return
	_cover_wait = _flow.tick(_stage, delta, skipping)
	if _cover_wait:
		return
	if _exit_elapsed >= 0.0:
		_exit_elapsed += delta
		if skipping or _exit_elapsed + StageCues.EPSILON >= _line.textMotion.exit.total:
			_next_line()
		else:
			_stage.text_exit(_exit_elapsed)
		return
	if _waiting == "interaction":
		if _interaction.tick(delta):
			_leave_interaction("timeout", _book.nodes[_node_id].get("timeout", ""))
		else:
			_refresh_interaction()
			if _interaction.remaining > 0.0:
				_stage.countdown(_interaction.remaining)
		return
	if _waiting == "line" and (not line_pending or skipping) and _reading.advance(delta, _stage, _audio):
		_next_line()
		return
	if not _waiting.is_empty():
		return
	_remaining = 0.0 if skipping else maxf(0.0, _remaining - delta)
	if _remaining > 0.000000000001:
		return
	_remaining = 0.0
	_timeline.holding = false
	if not _chapter.is_empty() and not _parallel_chapter():
		if not _timeline.text_shown:
			_stage.clear_dialogue()
		if not _line.get("silent", false) or _action_index < _actions.size():
			_chapter = {}
	_drive()


func _parallel_chapter() -> bool:
	return not _chapter.get("wait", true)


func _clear_chapter() -> void:
	if _parallel_chapter():
		_stage.clear_chapter()
	_chapter = {}
	_chapter_elapsed = 0.0


func _display_chapter(action: Dictionary, elapsed: float = 0.0) -> void:
	_chapter = action
	_chapter_elapsed = elapsed
	_stage.chapter(action)
	if elapsed > 0.0:
		_stage.seek_chapter(elapsed)


func _advance_stage(delta: float, skipping: bool = false, jumped: bool = false) -> void:
	if _parallel_chapter():
		_chapter_elapsed += delta
		if skipping or _chapter_elapsed + StageCues.EPSILON >= _chapter.duration:
			_clear_chapter()
		else:
			_stage.seek_chapter(_chapter_elapsed)
	_audio.advance_stage(delta, skipping, jumped)
	var changes := _motion.tick(_scene, delta, skipping)
	if not changes.is_empty():
		_stage.present(_scene, changes)
	if _clips.is_empty():
		return
	if _startup.showing_video:
		if _cover_wait:
			return
		if delta >= _remaining:
			delta = maxf(0.0, _remaining - 0.00001)
			_clips[0].frozen = true
	var expired := Visuals.tick(_clips, delta, skipping)
	_stage.visuals(Visuals.layers(_clips))
	if expired:
		_sync_stage_objects()


func _show_line() -> void:
	if _seeking or _timeline.text_shown or _line.get("silent", false):
		return
	if not _ui_show(StoryState.story_page(_book, "dialogue", _dialogue_id)):
		return
	var timed := DialogueTiming.at_speed(_line, _state.preferences.get("textSpeed", 35.0))
	if timed.has("error"):
		_fail(timed.error)
		return
	_line = timed
	_timeline.text_shown = true
	_stage.say(_line)


func _play_voice() -> void:
	if _seeking or _timeline.voice_started:
		return
	_timeline.voice_started = true
	if _line.has("voiceId"):
		_audio.play_voice(_line.voiceId, _line.get("speakerId", ""))


func _default_dialogue() -> void:
	if not _timeline.timed_text:
		_show_line()
	if not _timeline.timed_voice:
		_play_voice()


func _route_cue(target: String) -> void:
	_snapshots.remember_dialogue(self)
	if _waiting == "gamePage":
		_stage.hide_game_page()
		_page_call = {}
	_state.open_page({})
	_exit_elapsed = -1.0
	if _in_graph:
		_configure_machine()
		_in_graph = false
		_graph_context = {}
	if not _parallel_chapter():
		_chapter = {}
	_remaining = 0.0
	if not _reading.sustain:
		_audio.stop("voice")
	_stage.clear_dialogue()
	_expire_line_objects()
	if _broken:
		return
	_timeline.begin()
	_waiting = ""
	_route(target, "cue")
	_status()


func _dispatch_cues(delta: float, drain: bool = false) -> bool:
	var left := delta
	for step in 4096:
		if not _cues.pending():
			return false
		var delay := _cues.until_next()
		if not drain and delay > left + StageCues.EPSILON:
			_cues.advance(left)
			return false
		_cues.advance(delay)
		left = maxf(0.0, left - delay)
		var action := _cues.take_next()
		if action.kind in ["blueprint", "cueResume"]:
			if action.has("task"):
				action.task.advance(self, action.task.machine.resume())
			else:
				CueGraph.new().start(self, action)
			if _broken or trace.paused:
				return true
			continue
		if action.kind == "storyCue" and action.command.operation == "route":
			if not _seeking:
				_route_cue(action.command.targetId)
				return true
			_cues.cancel("")
			continue
		var wait := _remaining
		_apply(action)
		_remaining = wait
		if _broken:
			return true
	if _cues.pending() and (drain or _cues.until_next() <= left + StageCues.EPSILON):
		_fail("一次推进中触发的演出超过 4096 条，请检查角色动画和本句演出。")
	_cues.advance(left)
	return _broken


func _display_batch(end: int) -> void:
	var wait := _line_exit_wait
	_line_exit_wait = 0.0
	var changed := {}
	while _action_index < end:
		var action: Dictionary = _actions[_action_index]
		_action_index += 1
		_apply(action, true)
		if _broken:
			return
		wait = maxf(wait, _remaining)
		_remaining = 0.0
		var cue_due := _cues.until_next() <= StageCues.EPSILON
		if not _seeking:
			changed[action.id] = true
			if _action_index == end or cue_due:
				_stage.present(_scene, {"kind": "cast", "ids": changed.keys()})
				changed.clear()
		if cue_due and _dispatch_cues(0.0):
			return
	if _seeking:
		_dispatch_cues(wait)
	else:
		_remaining = wait


func _execute(action: Dictionary, from_blueprint := false) -> void:
	var duration := _apply(action)
	if _broken:
		return
	if from_blueprint:
		_machine.track_stage_time(duration, _remaining)
	var elapsed := 0.0
	if _seeking:
		elapsed = _remaining
		_remaining = 0.0
	if _cues.pending():
		_dispatch_cues(elapsed)


func _blueprint_stage(effect: Dictionary) -> void:
	var step := StageBinding.stage_effect(effect, _book.stageActions, _graph_context)
	if step.has("error"):
		_fail(step.error)
	elif not step.get("skip", false):
		_execute(step.action, true)


func debug(request: Dictionary, revision: int) -> void:
	trace.acknowledgement = revision
	var action: String = request.action
	if action == "breakpoints":
		trace.points = request.breakpoints
	if action == "clear":
		trace.clear_history()
	if action in ["clear", "breakpoints"]:
		_cues.debug_calls(action, trace.points)
	var task: CueGraph = _timeline.paused_call
	if task != null:
		if action in ["clear", "breakpoints"]:
			_machine.debug(action, trace.points)
			if action == "clear":
				task.context.loss = 0
		var packet := task.machine.debug(action, trace.points)
		if action in ["continue", "stepInto", "stepOver", "stepOut"]:
			_components.begin_tick()
			_manual = false
			_timeline.paused_call = null
			task.advance(self, packet)
			_status()
			tick(0.0)
		else:
			trace.report(packet, task.context)
			_status()
		return
	var result := _machine.debug(action, trace.points)
	if action in ["continue", "stepInto", "stepOver", "stepOut"] and _in_graph and trace.paused:
		_components.begin_tick()
		_manual = false
		_graph_result(result)
		_status()
		tick(0.0)
	else:
		trace.report(result)
		_status()


func _graph_result(result: Dictionary) -> void:
	if not _seeking:
		trace.report(result)
	match result.status:
		"failed": _fail(result.message)
		"completed":
			_in_graph = false
			var finished := _graph_context
			_graph_context = {}
			if finished.has("outputs") and (not _startup.active() or is_same(finished.get("startupStep", finished), _startup.current)):
				var problem := _state.commit_blueprint_outputs(finished.outputs, result.outputs)
				if not problem.is_empty():
					_fail("蓝图接收结果失败：" + problem)
		"paused":
			_position()
			_status()
		"waiting":
			if result.has("page"):
				if _seeking:
					_machine.skip_page()
				else:
					PageCall.begin(self, result.page)
			elif _seeking:
				_dispatch_cues(result.seconds)
			else:
				_remaining = float(result.seconds)
		"running":
			if not result.has("effect"):
				return
			_blueprint_stage(result.effect)


func _apply(action: Dictionary, defer_presentation: bool = false) -> float:
	var track := int(action.get("track", 1))
	var music: String = action.get("channel", "music" if track == 1 else "music:%d" % track)
	match action.kind:
		"hideInterface", "showInterface":
			_state.interface_visible = action.kind == "showInterface"
			return 0.0
		"unlock":
			var problem := _state.unlock(action.assetId)
			if not problem.is_empty():
				_fail(problem)
			return 0.0
		"linePerformance":
			if not _cues.schedule(action.cues):
				_fail("舞台触发队列超过 1024 条或时刻超出可用范围。")
				return 0.0
			_remaining = action.hold
			_timeline.holding = not _seeking and _remaining > 0.0
			return 0.0
		"startDialogue": _default_dialogue()
		"lineText": _show_line()
		"lineVoice": _play_voice()
		"visual", "hideVisual":
			var timing := _visuals.show(_clips, action, _seeking, _state.preferences.get("textSpeed", 35.0)) if action.kind == "visual" else Visuals.hide(_clips, action, _seeking)
			_sync_stage_objects()
			if _broken:
				return 0.0
			if not _seeking:
				_stage.visuals(Visuals.layers(_clips))
				_remaining = timing.wait
			elif action.get("wait", false):
				_remaining = timing.wait if action.kind == "visual" else action.get("duration", 0.0)
			return timing.duration
		"background", "camera", "shake", "show", "hide", "animate", "playActorMotion":
			if action.kind == "background" or action.get("hideOthers", false):
				_pending_line_actors.clear()
			elif action.kind in ["show", "hide"]:
				_pending_line_actors.erase(action.id)
			var duration := _motion.apply(_scene, action, _seeking)
			var exit_duration := 0.0
			var change := action
			if action.kind == "background":
				_state.present_image(action.assetId)
			elif action.kind == "show":
				_state.present_image(action.actor.assetId)
				if action.get("hideOthers", false):
					var changed: Array[String] = [action.id]
					exit_duration = _motion.depart_others(_scene, action.id, _seeking, changed)
					change = {"kind": "cast", "ids": changed}
			if action.kind == "background" and not _clips.is_empty():
				_clips.clear()
				if not _seeking:
					_stage.visuals([])
			if action.kind in ["show", "hide", "background"]:
				_sync_stage_objects()
			if _broken:
				return 0.0
			if not _seeking and not defer_presentation:
				_stage.present(_scene, change)
			if action.get("wait", false):
				_remaining = maxf(duration, exit_duration)
			return maxf(duration + float(action.get("afterDuration", 0.0)), exit_duration)
		"pause":
			_remaining = float(action.seconds)
			return 0.0
		"music":
			if not str(action.assetId).is_empty():
				_audio.play(music, action.assetId, action.loop, 0.0 if _seeking else action.fade)
			return float(action.fade)
		"musicVolume":
			_audio.set_track_volume(music, action.volume, 0.0 if _seeking else action.fade)
			return float(action.fade)
		"audioClip":
			var duration: float = action.duration if _seeking else _audio.play_clip(action)
			if action.wait:
				_remaining = duration
			return duration
		"stopMusic":
			_audio.stop(music, 0.0 if _seeking else action.fade)
			return float(action.fade)
		"sound":
			var loop: bool = action.get("loop", false)
			if not str(action.assetId).is_empty() and (not _seeking or loop):
				_audio.play(action.get("channel", "sound"), action.assetId, loop)
			return 0.0
		"chapter":
			if _seeking:
				return float(action.duration)
			if action.duration <= 0.0:
				_clear_chapter()
				return 0.0
			_display_chapter(action)
			if action.has("soundId"):
				_audio.play("sound", action.soundId)
			if not _parallel_chapter():
				_timeline.text_shown = false
				_remaining = action.duration
			return float(action.duration)
		"blueprint":
			if not StageBinding.valid_transitions(action.get("actorTransitions", {})):
				_fail("剧情调用的角色过渡无效。")
				return 0.0
			_graph_context = action
			if action.has("inputBindings"):
				var inputs: Dictionary = action.get("inputs", {}).duplicate()
				for pin: String in action.inputBindings:
					var source: String = action.inputBindings[pin]
					if inputs.has(pin) or not _variables.has(source):
						_fail("无法读取蓝图输入「%s」的故事参数。" % pin)
						return 0.0
					inputs[pin] = _variables[source]
				_graph_context = action.duplicate()
				_graph_context.inputs = inputs
				if _startup.active():
					_graph_context.startupStep = action
			_in_graph = true
			trace.begin()
			_graph_result(_machine.start(action.blueprintId, _graph_context.get("inputs", {}), action.get("objectEvent", {})))
			return 0.0
		"storyCue":
			var item: Dictionary = action.command
			var previous: Variant = _variables[item.variableId]
			var value: Variant = item.value
			match item.mode:
				"add": value = previous + item.value
				"subtract": value = previous - item.value
			var problem := _state.write(item.variableId, value)
			if not problem.is_empty():
				_fail(problem)
				return 0.0
			_position()
			return 0.0
		_:
			_fail("未知演出指令。")
	return 0.0


func _enter_scene(scene_id: String) -> void:
	if not SceneEvents.enter(self, scene_id):
		return
	_component_result(_components.enter_scene(scene_id))
	_scene_id = scene_id
	_reconcile_detached_pages()


func _prepare_scene(scene_id: String) -> void:
	_enter_scene(scene_id)
	if _broken:
		return
	_actions.append_array(_book.scenes.get(scene_id, []))


func _finish_seek() -> void:
	_dispatch_cues(0.0, true)
	if _broken:
		return
	_seeking = false
	_configure_machine()
	_stage.present(_scene)
	_stage.visuals(Visuals.layers(_clips))


func _prepare_line(node: Dictionary) -> void:
	if node.kind == "chapterTitle":
		_line = {"silent": true, "clickSkip": node.get("clickSkip", false)}
		if node.has("endTransition"):
			_line.endTransition = node.endTransition
		_actions.append(node.chapter)
	else:
		_line = PageStack.line_style(_book, node.lines[_line_index], _dialogue_id)
		_timeline.begin(_line)
		_actions.append_array(_line.actions)
		if _reading.mode == "skip" and not _line.get("silent", false) and not _reading.is_read(_node_id, _line.id):
			_reading.stop()
			_status()
	if _seeking and _book.has("lineId") and _line.get("id", "") == _book.lineId:
		_finish_seek()
		if _broken:
			return
	_position()


func _prepare_node(node: Dictionary, has_line: bool) -> void:
	_node_prepared = true
	if _book.has("flowchart") or _book.has("chapterSelectPage"):
		_state.visit_node(_node_id)
	if _seeking and node.kind == "interaction" and _book.get("interactionId") == _node_id:
		_finish_seek()
		if _broken:
			return
	if node.has("sceneId") and _scene_id != node.sceneId:
		_prepare_scene(node.sceneId)
		if _broken:
			return
	if has_line:
		_prepare_line(node)
	elif node.kind in ["interaction", "gamePage", "exploration"]:
		_line = {"clickSkip": false}
		_reading.stop()
		_audio.stop("voice")
		_position()


func _open_interaction(node: Dictionary) -> void:
	_expire_line_objects(true)
	if _broken:
		return
	_line = {}
	_choices = []
	_waiting = "interaction"
	_interaction.begin(node, _scene.actors, _matches)
	_show_interaction()
	_position()
	_save()


func _drive(handoff: bool = false) -> void:
	if _driving:
		return
	_driving = true
	_drive_nodes(handoff)
	_driving = false
	if _cover_wait or _waiting == "end" or (_waiting.is_empty() and _line.get("silent", false) and _remaining > 0.0):
		_prepare_images()
	_flush_updates()


func _drive_nodes(handoff: bool) -> void:
	for step in 4096:
		if not _pending_line_actors.is_empty() and not trace.paused and not _broken:
			_settle_line_actors()
		if _broken or _manual or _reviewing or trace.paused or _remaining > 0.0 or _cover_wait or not _waiting.is_empty():
			return
		if handoff:
			handoff = _advance_handoff(_book.nodes.get(_node_id, {}))
			if _broken:
				return
		if _cues.until_next() <= StageCues.EPSILON and _dispatch_cues(0.0):
			continue
		var held := _cues.until_held_call()
		if held > StageCues.EPSILON:
			if _seeking:
				_dispatch_cues(held)
				continue
			_timeline.holding = true
			_remaining = held
			return
		if _in_graph:
			_graph_result(_machine.resume())
			continue
		if _startup.active():
			_advance_startup()
			continue
		if _node_id.is_empty():
			var returning := _pages.will_return(_book)
			_cover_wait = _flow.flush(_stage, not returning, _reading.mode == "skip", _capture_frame)
			if _cover_wait:
				return
			if returning:
				_return_to_game_page()
				continue
			if not SceneEvents.enter(self, ""):
				return
			if _book.has("title") and not _book.title.has("ending"):
				_reset(Destination.TITLE)
				continue
			var problem := _components.finish_story()
			if not problem.is_empty():
				_fail(problem)
				return
			_reading.stop()
			_clear_chapter()
			_waiting = "end"
			if _book.has("title"):
				_flush_player()
				_stage.clear_dialogue()
				if not _ui_show(_book.title.ending):
					return
				_stage.show_title(true)
			else:
				_stage.ended("剧情已结束")
			_status()
			return
		if not _book.nodes.has(_node_id):
			_fail("找不到目标剧情。")
			return
		var node: Dictionary = _book.nodes[_node_id]
		var has_line: bool = (node.kind == "chapterTitle" and _line_index == 0) or (node.kind == "passage" and _line_index < node.lines.size())
		if not _node_prepared:
			if has_line or node.kind in ["choice", "interaction", "gamePage", "exploration"]:
				_cover_wait = _flow.flush(_stage, false, _reading.mode == "skip", _capture_frame)
				if _cover_wait:
					return
			_prepare_node(node, has_line)
			if _broken:
				return
		var has_action := _action_index < _actions.size()
		var exit_pending := _line_exit_wait > 0.0 and _action_index >= _line_cast_start and not (has_action and _data_call(_actions[_action_index]))
		if exit_pending or (has_action and _actions[_action_index].kind in ["show", "hide"]):
			var end := Motion.display_batch_end(_actions, _action_index, _scene.actors, _timeline.active)
			if _line_exit_wait > 0.0 or end > _action_index + 1:
				_display_batch(end)
				continue
		if has_action:
			_action_index += 1
			_execute(_actions[_action_index - 1])
			continue
		match node.kind:
			"passage", "chapterTitle":
				if not has_line:
					_route(node.get("next", ""))
					continue
				if _seeking and _cues.pending():
					_dispatch_cues(_cues.until_line_end(), not _line.get("silent", false))
					if _cues.has_line():
						continue
				_default_dialogue()
				if _broken:
					return
				if _line.get("silent", false) and _cues.has_line():
					_remaining = _cues.until_line_end()
					return
				if _seeking or _line.get("silent", false):
					handoff = _finish_line()
					continue
				_waiting = "line"
				_reading.open_line(_node_id, _line.id)
				_position()
				_save()
				return
			"interaction":
				_open_interaction(node)
				return
			"exploration":
				_expire_line_objects()
				if _broken:
					return
				_stage.clear_dialogue()
				_state.open_page({})
				_line = {}
				_choices = []
				_waiting = "exploration"
				_position()
				_save()
				return
			"gamePage":
				_expire_line_objects()
				if _broken:
					return
				_line = {}
				_choices = []
				_waiting = "gamePage"
				if not _ui_show(node.page):
					return
				_show_game_page()
				_position()
				_save()
				return
			"choice":
				_waiting = "choice"
				_reading.stop()
				if not _ui_show(StoryState.story_page(_book, "choice")):
					return
				_offer()
				if _broken:
					return
				_position()
				_save()
				return
			"start": _route(node.get("next", ""))
			"condition":
				var branch := "yes" if _matches(node.condition) else "no"
				_route(node.get(branch, ""), branch)
			"set":
				if _matches(node.get("when", {})):
					var value: Variant = _variables[node.variableId] + node.value if node.operation == "add" else node.value
					var problem := _state.write(node.variableId, value)
					if not problem.is_empty():
						_fail(problem)
						return
				_route(node.get("next", ""))
			"jump":
				var transition: Dictionary = node.get("transition", {})
				_route(node.get("target", ""), "target")
				if not transition.is_empty():
					_scene_id = ""
					if not _seeking:
						_flow.defer_scene(transition)
			"call":
				if _stack.size() + _pages.depth() >= PageStack.MAX_DEPTH:
					_fail("剧情调用超过 32 层。")
					return
				_stack.append(node)
				_route(node.get("target", ""), "target")
			"return":
				_pages.returning = _stack.is_empty() and not _pages.frames.is_empty()
				var frame: Dictionary = {} if _stack.is_empty() else _stack.pop_back()
				_route(frame.get("next", ""), "next", frame.get("id", ""))
			"end":
				_node_id = ""
				_reconcile_detached_pages()
			_:
				_fail("无法执行此剧情节点。")
				return
	_fail("剧情自动推进超过 4096 步，请检查循环连接。")
