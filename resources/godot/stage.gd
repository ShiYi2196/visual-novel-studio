extends Control

signal command(action: String)
signal reading_changed(reading: Dictionary)
signal chosen(index: int)
signal interacted(port: String, instance: int)
signal interaction_refresh
signal confirmation_changed(active: bool)
signal replay(node_id: String, calls: Array)
signal typing_requested(asset_id: String, gain: float)
signal typing_stopped

const Assets = preload("stage_assets.gd")
const StageStyle = preload("stage_style.gd")
const Hud = preload("stage_hud.gd")
const StoryState = preload("story_state.gd")
const StagePage = preload("stage_page.gd")
const World = preload("stage_world.gd")
const SceneWorld = preload("scene_world.gd")
const SceneJoystick = preload("scene_joystick.gd")
const Visuals = preload("visuals.gd")
const Dialogue = preload("stage_dialogue.gd")
const Chapter = preload("stage_chapter.gd")
const Menu = preload("stage_menu.gd")
const GamePage = preload("stage_game_page.gd")
const GameMenu = preload("stage_game_menu.gd")
const StorySlots = preload("story_slots.gd")
const Confirmation = preload("stage_confirmation.gd")
const UiWait = preload("stage_ui_wait.gd")
const Interaction = preload("stage_interaction.gd")
const Transition = preload("stage_transition.gd")
const Toolbar = preload("stage_toolbar.gd")
const HistoryView = preload("stage_history.gd")

var _canvas: Vector2
var _assets: Assets
var _style: StageStyle
var _base_opacity := 1.0
var _frame: Control
var _drawing: Control
var _world: World
var _scene_world: SceneWorld
var _scene_joystick: SceneJoystick
var _exploring := false
var _visuals: Visuals
var _dialogue: Dialogue
var _dialogue_id := ""
var _pages: Dictionary
var _chapter: Chapter
var _menu: Menu
var _game_page: GamePage
var _game_overlays: Array[GamePage] = []
var _busy_game_overlays: Array[StoryState.PageInstance] = []
var _game_menu: GameMenu
var _custom_slots := false
var _menu_shortcut := ""
var _confirmation: Confirmation
var _ui_wait: UiWait
var _interaction: Interaction
var _transition: Transition
var _hud: Hud
var _hud_mode := ""
var _hud_interactive := false
var _story_state: StoryState
var _default_playback: StagePage
var _toolbar: Toolbar
var _history_view: HistoryView
var _paused := false
var _can_back := false
var _clean := false
var _hidden := false
var _startup := false
var _page_key := Callable()
var _embedded := false
var _release := false
var _reading := {}
var _missing: Array[String] = []
var _scene_missing: Array[String] = []
var _visual_missing: Array[String] = []
var _chapter_missing: Array[String] = []


func _init() -> void:
	process_mode = PROCESS_MODE_ALWAYS
	mouse_filter = MOUSE_FILTER_STOP
	clip_contents = true
	auto_translate_mode = AUTO_TRANSLATE_MODE_DISABLED


func _ready() -> void:
	set_anchors_and_offsets_preset(PRESET_FULL_RECT)
	resized.connect(_layout)
	_layout()


func setup(book: Dictionary, embedded: bool = false, shared_assets: Assets = null) -> void:
	_stop_images()
	_unbind_scene_world()
	hide_game_page()
	clear_game_overlays()
	_embedded = embedded
	_release = book.get("release", false)
	_startup = false
	_exploring = false
	_reading = {}
	_hud = null
	_hud_mode = ""
	_hud_interactive = false
	if _frame != null:
		remove_child(_frame)
		_frame.queue_free()
	_canvas = Vector2(maxf(float(book.width), 1.0), maxf(float(book.height), 1.0))
	_assets = shared_assets if shared_assets != null else Assets.new(book.get("assets", {}), book.get("stageText", {}), book.get("pageSpines", []))
	if book.has("sceneObjects"):
		_assets.set_meta(World.SCENE_OBJECTS, book.sceneObjects)
	_pages = book.get("ui", {})
	_style = StageStyle.new(_pages, _assets)
	_base_opacity = _style.opacity
	_style.opacity *= clampf(book.get("preferences", {}).get("dialogueOpacity", 1.0), 0.0, 1.0)
	theme = _style
	_frame = Control.new()
	_frame.mouse_filter = MOUSE_FILTER_IGNORE
	_frame.clip_contents = true
	add_child(_frame)
	_drawing = Control.new()
	_drawing.mouse_filter = MOUSE_FILTER_IGNORE
	_drawing.size = _canvas
	_drawing.texture_filter = TEXTURE_FILTER_LINEAR
	_frame.add_child(_drawing)
	_world = World.new(_canvas, _assets)
	_drawing.add_child(_world)
	_visuals = Visuals.new()
	_drawing.add_child(_visuals)
	var tracked := Visuals.tracked_objects(book.get("nodes", {}))
	_visuals.setup(_canvas, _assets, tracked)
	if not tracked.is_empty():
		_world.camera_changed.connect(_visuals.set_camera)
		_world.set_notify_local_transform(true)
		_visuals.set_camera(_world.get_transform())
	_chapter = Chapter.new(_style)
	_dialogue_id = ""
	_custom_slots = StorySlots.has_pages(book)
	_menu_shortcut = book.get("menuShortcut", "")
	_dialogue = Dialogue.new(_style, _assets, _pages.get("dialogue", {}), book.has("title") and not _custom_slots)
	_menu = Menu.new(_style, _assets, _pages.get("choice", {}), _release)
	_interaction = Interaction.new(_style, _canvas)
	_transition = Transition.new(_style, _assets, _canvas, tracked)
	_toolbar = Toolbar.new(_style, str(book.get("name", "剧情试玩")), _embedded or _release, book.has("title") or _custom_slots, not _menu_shortcut.is_empty())
	_game_menu = GameMenu.new(_style, _assets, book)
	_confirmation = Confirmation.new(_style, _assets, book)
	StagePage.context_for(_style).confirm = _confirmation.present
	_confirmation.active_changed.connect(confirmation_changed.emit)
	_confirmation.feedback.connect(notice)
	_confirmation.sound.connect(command.emit)
	_history_view = HistoryView.new(_style, _assets, book.get("recordPages", {}).get("history", {}))
	_ui_wait = UiWait.new(_style, not _embedded and not _release)
	_ui_wait.requested.connect(_request)
	for part in [_chapter, _transition, _dialogue, _menu, _interaction, _game_menu, _toolbar, _history_view, _confirmation, _ui_wait]:
		_frame.add_child(part)
	for overlay in [_game_menu, _history_view, _confirmation, _ui_wait]:
		overlay.visibility_changed.connect(_sync_game_page)
	_game_menu.requested.connect(_request)
	_game_menu.replay.connect(replay.emit)
	_game_menu.feedback.connect(notice)
	_history_view.dismissed.connect(_request.bind("history"))
	_history_view.requested.connect(_request)
	_history_view.feedback.connect(notice)
	_interaction.picked.connect(interacted.emit)
	_interaction.refresh_requested.connect(interaction_refresh.emit)
	_dialogue.advance_requested.connect(_advance)
	_dialogue.requested.connect(_dialogue_request)
	_dialogue.feedback.connect(notice)
	_dialogue.typing_requested.connect(typing_requested.emit)
	_dialogue.typing_stopped.connect(typing_stopped.emit)
	_menu.picked.connect(chosen.emit)
	_menu.requested.connect(_request)
	_menu.feedback.connect(notice)
	_toolbar.requested.connect(_request)
	_hidden = false
	_clean = false
	_missing.clear()
	_scene_missing = []
	_visual_missing.clear()
	_chapter_missing.clear()
	_layout()
	set_status(false, false)


func prepare_images(targets: Array[String]) -> void:
	set_process(_assets.prepare_images(targets))


func _process(_delta: float) -> void:
	if _assets == null or not _assets.advance_images():
		set_process(false)


func _stop_images() -> void:
	set_process(false)
	if _assets != null:
		_assets.stop_images()


func _exit_tree() -> void:
	_stop_images()
	if _scene_world != null:
		_scene_world.clear_input()


func _notification(what: int) -> void:
	if _scene_world == null:
		return
	match what:
		NOTIFICATION_WM_WINDOW_FOCUS_OUT, NOTIFICATION_APPLICATION_FOCUS_OUT:
			_scene_world.set_focused(false)
		NOTIFICATION_WM_WINDOW_FOCUS_IN:
			_scene_world.set_focused(true)
		NOTIFICATION_APPLICATION_FOCUS_IN:
			if is_inside_tree() and get_window().has_focus():
				_scene_world.set_focused(true)
		NOTIFICATION_VISIBILITY_CHANGED:
			if not is_visible_in_tree():
				_scene_world.clear_input()
		_: return
	_sync_scene_joystick()


func _unbind_scene_world() -> void:
	if _scene_world != null:
		Input.joy_connection_changed.disconnect(_joy_connection_changed)
		_scene_world.changed.disconnect(_refresh_scene_world)
		_frame.remove_child(_scene_joystick)
		_scene_joystick.queue_free()
		_scene_joystick = null
		_scene_world.clear_input()
		_scene_world = null


func bind_scene_world(world: SceneWorld) -> void:
	_unbind_scene_world()
	if not _assets.has_meta(World.SCENE_OBJECTS):
		return
	_scene_world = world
	_scene_world.set_focused(not is_inside_tree() or DisplayServer.get_name() == "headless" or get_window().has_focus())
	_scene_joystick = SceneJoystick.new()
	_scene_joystick.moved.connect(_scene_world.set_pointer)
	_scene_joystick.menu_requested.connect(_open_shortcut_menu)
	_frame.add_child(_scene_joystick)
	_frame.move_child(_scene_joystick, _dialogue.get_index())
	Input.joy_connection_changed.connect(_joy_connection_changed)
	_scene_world.changed.connect(_refresh_scene_world)
	_refresh_scene_world()
	_sync_scene_joystick()


func _joy_connection_changed(device: int, connected: bool) -> void:
	if not connected:
		_scene_world.disconnect_gamepad(device)


func _sync_scene_joystick() -> void:
	if _scene_joystick == null:
		return
	var mode := _scene_world.pointer_mode()
	var enabled := mode == "always" or (mode == "auto" and DisplayServer.is_touchscreen_available())
	if (not enabled or not _scene_world.can_control() or _paused or _scene_input_blocked()
			or _clean or not is_visible_in_tree() or (not _exploring and (not _dialogue._has_line or not _dialogue.visible))):
		_scene_joystick.hide()
		return
	if _exploring:
		_scene_joystick.place(_frame.size, 0.0, true)
		return
	var dialogue_top := _dialogue.position.y
	if _dialogue._page != null and _dialogue._page.visible:
		dialogue_top = (_frame.get_global_transform().affine_inverse() * _dialogue._body.global_position).y
	_scene_joystick.place(_frame.size, dialogue_top)


func _refresh_scene_world() -> void:
	var previous := _world._scene_layer
	var missing := _world.show_scene_world(_scene_world.snapshot())
	if previous != _world._scene_layer:
		_scene_joystick.hide()
		_sync_scene_joystick()
	if _scene_missing != missing:
		_scene_missing = missing
		_report()


func bind_ui_events(dispatch: Callable, write_parameter: Callable) -> void:
	var context := StagePage.context_for(_style)
	context.dispatch = dispatch
	context.write_parameter = write_parameter


func bind_ui_keys(dispatch: Callable) -> void:
	_page_key = dispatch


func bind_button_events(dispatch: Callable) -> void:
	StagePage.context_for(_style).button_event = dispatch


func page_visible(waiting: String) -> bool:
	if _confirmation.visible or _history_view.visible or _interaction.visible:
		return false
	if _game_page != null:
		return waiting == "gamePage" and _game_page.visible and not _game_menu.visible
	match waiting:
		"title": return _game_menu.reading_menu() == "title"
		"end": return _game_menu.reading_menu() == "ending"
		"choice": return not _game_menu.visible and _menu.visible
		"line": return not _game_menu.visible and not _menu.visible and not _hidden and _dialogue.visible and _dialogue._has_line
	return false


func _page_shortcut(key: Key) -> bool:
	return not _paused and _page_key.is_valid() and _page_key.call(StagePage.shortcut_name(key))


func ui_waiting() -> bool:
	return _ui_wait != null and _ui_wait.visible


func set_ui_waiting(active: bool) -> void:
	if active:
		_toolbar.clear_notice()
	_ui_wait.set_waiting(active)
	_toolbar.visible = not _clean and not active


func show_ui_question(definition: Dictionary, done: Callable) -> bool:
	if _confirmation == null or ui_waiting():
		return false
	return _confirmation.present(definition, done, true)


func hide_ui_question() -> void:
	if _confirmation != null and _confirmation._question:
		_confirmation.dismiss()


func bind_ui_audio(audio: Node) -> void:
	StagePage.context_for(_style).audio = audio
	if _hud != null:
		_hud.reset_audio()
		_hud._update_bindings()


func _sync_default_playback(page: Dictionary) -> void:
	if _default_playback != null:
		remove_child(_default_playback)
		_default_playback.queue_free()
		_default_playback = null
	if not page.has("audioSources") or not (is_same(page, _pages.get("dialogueEvents")) or is_same(page, _pages.get("choiceEvents"))):
		return
	_default_playback = StagePage.new(_style, _assets, {"width": 0, "height": 0})
	_default_playback.set_inputs(page.pageId, {})
	_default_playback.feedback.connect(notice)
	add_child(_default_playback)


func bind_hud(data: Dictionary, state: StoryState, matches: Callable) -> Callable:
	if _story_state != null and _story_state.interface_changed.is_connected(_sync_interface):
		_story_state.interface_changed.disconnect(_sync_interface)
	if _story_state != null and _story_state.page_opened.is_connected(_sync_default_playback):
		_story_state.page_opened.disconnect(_sync_default_playback)
	_story_state = state
	state.interface_changed.connect(_sync_interface)
	if _pages.get("dialogueEvents", {}).has("audioSources") or _pages.get("choiceEvents", {}).has("audioSources"):
		state.page_opened.connect(_sync_default_playback)
	_dialogue.bind_state(state)
	_game_menu.bind_state(state, matches)
	_sync_interface()
	if _hud != null:
		_frame.remove_child(_hud)
		_hud.queue_free()
		_hud = null
	if not data.is_empty():
		_hud = Hud.new(_style, _assets, data)
		_hud.requested.connect(_request)
		_hud.feedback.connect(notice)
		_hud.scale = _drawing.scale
		_frame.add_child(_hud)
		var foreground: Control = _dialogue if _scene_joystick == null else _scene_joystick
		_frame.move_child(_hud, foreground.get_index())
		_sync_interface()
	_report()
	return _dialogue.update_page if _dialogue._page != null or not _pages.get("dialogues", {}).is_empty() else Callable()


func hud_active() -> bool:
	return hud_visible() and _hud_interactive and not _paused and not _scene_input_blocked()


func hud_visible() -> bool:
	return _hud != null and _hud.is_visible_in_tree()


func _sync_hud() -> void:
	if _hud != null:
		_hud.set_reading(_hud_mode, not hud_active())


func _draw() -> void:
	draw_rect(Rect2(Vector2.ZERO, size), Color.BLACK)


func _layout() -> void:
	if _frame == null:
		return
	var available := size if size.x > 0.0 and size.y > 0.0 else _canvas
	var ratio := StageStyle.fit_ratio(available, _canvas)
	var fitted := _canvas * ratio
	var ui_scale := minf(1.0, StageStyle.fit_ratio(fitted, Vector2(960, 540)))
	_frame.size = fitted / ui_scale
	StageStyle.place_page(_frame, available)
	_drawing.scale = Vector2.ONE * (ratio / ui_scale)
	if _hud != null:
		_hud.scale = _drawing.scale
	_style.resize(_frame.size, ratio / ui_scale)
	if _game_page != null:
		StageStyle.place_page(_game_page, _frame.size)
	for overlay: GamePage in _game_overlays:
		StageStyle.place_page(overlay, _frame.size)
	_game_menu.layout()
	_confirmation.layout()
	_ui_wait.layout()
	_toolbar.layout()
	if _history_view.visible:
		_history_view.layout()
	if _dialogue.has_panel():
		_dialogue.layout()
	_sync_scene_joystick()
	if _menu.visible:
		_menu.layout()
	if _interaction.visible:
		interaction_refresh.emit()
		_interaction.layout()
	if _chapter.visible:
		_chapter.layout()
	queue_redraw()


func present(scene: Dictionary, change: Dictionary = {}) -> void:
	if change.get("kind") == "sample":
		_world.sample(scene, change)
		return
	var missing := _world.present(scene, change if _missing.is_empty() else {})
	if _missing != missing:
		_missing = missing
		_report()


func visuals(items: Array) -> void:
	var mix := 1.0
	if _story_state != null:
		mix = -1.0 if _story_state.reading.mode == "skip" else clampf(_story_state.preferences.get("masterVolume", 1.0), 0.0, 1.0)
	var missing := _visuals.present(items, mix)
	if missing != _visual_missing:
		_visual_missing = missing
		_report()


func _capture_scene_world(frame: Dictionary) -> void:
	if _scene_world != null and frame.has("scene") and not frame.scene.has("sceneWorld"):
		frame.scene.sceneWorld = _scene_world.snapshot()


func transition(info: Dictionary) -> void:
	if info.has("frame"):
		_capture_scene_world(info.frame)
	if _startup and not info.is_empty() and _transition.get_index() < _game_menu.get_index():
		_frame.move_child(_transition, _game_menu.get_index())
	elif info.is_empty() and _transition.get_index() > _game_menu.get_index():
		_frame.move_child(_transition, _chapter.get_index() + 1)
	_transition.play(info)


func _report() -> void:
	var missing := _missing + _scene_missing + _visual_missing + _chapter_missing
	if _hud != null:
		missing.append_array(_hud.missing)
	_toolbar.warn("素材未能读取  ·  " + "、".join(missing) if not missing.is_empty() else "")


func set_dialogue_opacity(value: float) -> void:
	_dialogue.update_page()
	var opacity := _base_opacity * clampf(value, 0.0, 1.0)
	if _style.opacity == opacity:
		return
	_style.opacity = opacity
	if _dialogue.has_panel():
		_dialogue.layout()


func select_dialogue(page_id: String) -> void:
	var page: Dictionary = _pages.get("dialogues", {}).get(page_id, {})
	if page_id.is_empty() or page.is_empty():
		page_id = ""
		page = _pages.get("dialogue", {})
	if _dialogue_id == page_id:
		return
	_dialogue_id = page_id
	var previous := _dialogue._page
	_dialogue.set_page(page)
	if previous != null and _confirmation.visible and _confirmation._resume.get_object() == previous:
		_confirmation.dismiss()


func say(line: Dictionary, instant: bool = false) -> void:
	if not _dialogue._holding:
		clear_dialogue()
	_dialogue.say(line, instant)
	_sync_interface()


func offer(prompt: String, labels: Array, refresh: bool = false) -> void:
	if refresh and _menu._choice != null:
		_menu.replace_options(labels)
		return
	clear_dialogue()
	_menu.offer(prompt, labels)
	if _menu._choice != null:
		_dialogue.offer(prompt)
		_sync_interface()


func interact(node: Dictionary, hotspots: Array, remaining: float, instance: int) -> void:
	if _interaction.is_current(instance):
		_interaction.update_areas(node, hotspots)
		return
	clear_dialogue()
	_interaction.display(node, hotspots, remaining, instance)


func object_area(hotspot: Dictionary) -> Rect2:
	var target: Dictionary = hotspot.objectTarget
	var to_view := _interaction.get_global_transform().affine_inverse()
	match target.kind:
		"actor": return _world.actor_bounds(hotspot.objectId, to_view, _style.view)
		"visual": return _visuals.object_bounds(target.instanceId, to_view, _style.view)
		"scene": return _world.scene_object_bounds(target.sceneId, target.entityId, to_view, _style.view)
	return Rect2()


func countdown(remaining: float) -> void:
	_interaction.countdown(remaining)


func chapter(info: Dictionary) -> void:
	if info.get("wait", true):
		clear_dialogue()
	_chapter_missing = _chapter.display(info, _assets)
	_report()


func seek_chapter(elapsed: float) -> void:
	_chapter.seek(elapsed)


func clear_chapter() -> void:
	if _chapter.visible:
		_chapter.clear()
		_chapter_missing.clear()
		_report()


func clear_dialogue(keep_panel: bool = false, next_speaker: String = "") -> void:
	hide_game_page()
	_hidden = false
	_dialogue.clear(keep_panel, next_speaker)
	_sync_interface()
	_menu.clear()
	_interaction.clear()
	if not _chapter.parallel:
		clear_chapter()


func finish_text() -> bool:
	return _dialogue.finish_text()


func text_exit(elapsed: float) -> void:
	_dialogue.text_exit(elapsed)


func dialogue_clock() -> float:
	return _dialogue.motion_clock()


func restore_dialogue_clock(elapsed: float) -> void:
	_dialogue.restore_motion_clock(elapsed)


func text_complete() -> bool:
	return _dialogue.complete()


func dialogue_visible() -> bool:
	return _dialogue.visible


func show_history(lines: Array) -> void:
	_history_view.display(lines)
	_cover_reading_for_history(true)


func hide_history() -> void:
	_cover_reading_for_history(false)
	_history_view.dismiss()


func _cover_reading_for_history(covered: bool) -> void:
	_toolbar.show_menu(covered or _startup or _game_menu.visible)
	if _history_view.record_page == null:
		return
	for layer in [_dialogue, _menu, _interaction, _game_page, _hud]:
		if layer != null:
			layer.modulate.a = 0.0 if covered else 1.0
	for overlay: GamePage in _game_overlays:
		overlay.modulate.a = 0.0 if covered else 1.0


func show_game_page(page: Dictionary, cancel: Callable, confirm := false) -> void:
	clear_dialogue()
	if _game_menu.visible and not _game_menu.browsing():
		hide_title()
	_game_page = GamePage.new(_style, _assets, _canvas, page, cancel, confirm)
	_game_page.requested.connect(_dialogue_request)
	_game_page.feedback.connect(notice)
	StageStyle.place_page(_game_page, _frame.size)
	_frame.add_child(_game_page)
	_frame.move_child(_game_page, maxi(0, _game_menu.get_index() - _game_overlays.size()))
	_sync_game_page()


func _sync_game_page() -> void:
	_sync_hud()
	if _scene_world != null and (_paused or _scene_input_blocked()):
		_scene_world.clear_input()
	_sync_scene_joystick()
	if _game_page != null:
		_game_page.set_reading("", _paused or ui_waiting() or _confirmation.visible or _history_view.visible or _has_blocking_game_overlay() or not page_visible("gamePage"))
	for overlay: GamePage in _game_overlays:
		overlay.set_reading("", _paused or ui_waiting() or _confirmation.visible or _history_view.visible or _game_menu.visible or _interaction.visible or _menu.visible or _startup or _detached_overlay_busy(overlay.panel_instance) or not game_overlay_accepts(overlay.panel_instance))


func set_game_overlay_busy(panel: StoryState.PageInstance, busy: bool) -> void:
	if busy and not _busy_game_overlays.has(panel):
		_busy_game_overlays.append(panel)
	elif not busy:
		_busy_game_overlays.erase(panel)
	for overlay: GamePage in _game_overlays:
		if overlay.panel_instance == panel:
			overlay.set_reading("", _paused or ui_waiting() or _confirmation.visible or busy or not game_overlay_accepts(panel))
			return


func _detached_overlay_busy(panel: StoryState.PageInstance) -> bool:
	return panel in _busy_game_overlays


func show_game_overlay(page: Dictionary, panel: StoryState.PageInstance, cancel: Callable, trigger_show := true) -> bool:
	if _frame == null or panel == null:
		return false
	var overlay := GamePage.new(_style, _assets, _canvas, page, cancel, false, panel, Callable(self, "_overlay_key").bind(panel))
	overlay.requested.connect(_dialogue_request)
	overlay.feedback.connect(notice)
	StageStyle.place_page(overlay, _frame.size)
	_frame.add_child(overlay)
	_frame.move_child(overlay, _game_menu.get_index())
	_game_overlays.append(overlay)
	_sync_game_page()
	if trigger_show:
		overlay.panel_shown()
	return true


func trigger_game_overlay(panel: StoryState.PageInstance) -> void:
	for overlay: GamePage in _game_overlays:
		if overlay.panel_instance == panel and overlay.visible and not overlay.is_queued_for_deletion():
			overlay.panel_shown()
			return


func _overlay_key(key: Key, panel: StoryState.PageInstance) -> bool:
	return _page_key.is_valid() and _page_key.call(StagePage.shortcut_name(key), panel)


func hide_game_overlay(panel: StoryState.PageInstance) -> void:
	for index in range(_game_overlays.size() - 1, -1, -1):
		var overlay := _game_overlays[index]
		if overlay.panel_instance != panel:
			continue
		overlay.reset_hover()
		_frame.remove_child(overlay)
		overlay.queue_free()
		_game_overlays.remove_at(index)
		_busy_game_overlays.erase(panel)
		break
	_sync_game_page()


func clear_game_overlays() -> void:
	for overlay: GamePage in _game_overlays:
		overlay.reset_hover()
		if is_instance_valid(_frame) and overlay.get_parent() == _frame:
			_frame.remove_child(overlay)
		overlay.queue_free()
	_game_overlays.clear()
	_busy_game_overlays.clear()


func raise_game_overlay(panel: StoryState.PageInstance) -> void:
	for overlay: GamePage in _game_overlays:
		if overlay.panel_instance == panel and overlay.get_parent() == _frame:
			_frame.move_child(overlay, maxi(0, _game_menu.get_index() - 1))
			_game_overlays.erase(overlay)
			_game_overlays.append(overlay)
			return


func has_game_overlay(panel: StoryState.PageInstance) -> bool:
	return _game_overlays.any(func(overlay: GamePage): return overlay.panel_instance == panel and overlay.visible and not overlay.is_queued_for_deletion())


func game_overlay_accepts(panel: StoryState.PageInstance) -> bool:
	if _paused:
		return false
	for index in _game_overlays.size():
		var overlay := _game_overlays[index]
		if overlay.panel_instance == panel:
			if overlay.input_mode() == "none":
				return false
			for upper in range(index + 1, _game_overlays.size()):
				if _game_overlays[upper].input_mode() != "none":
					return false
			return true
	return false


func game_overlay_presented(panel: StoryState.PageInstance) -> bool:
	if _paused or _confirmation.visible or _history_view.visible or _game_menu.visible or _interaction.visible or _menu.visible or _startup:
		return false
	for index in _game_overlays.size():
		var overlay := _game_overlays[index]
		if overlay.panel_instance != panel:
			continue
		if not overlay.visible or overlay.is_queued_for_deletion():
			return false
		for upper in range(index + 1, _game_overlays.size()):
			if _game_overlays[upper].input_mode() != "none":
				return false
		return true
	return false


func _has_blocking_game_overlay() -> bool:
	return _game_overlays.any(func(overlay: GamePage): return overlay.visible and overlay.input_mode() == "block")


func _top_game_overlay() -> GamePage:
	for index in range(_game_overlays.size() - 1, -1, -1):
		var overlay := _game_overlays[index]
		if overlay.visible and overlay.input_mode() != "none":
			return overlay
	return null


func game_page_return(origin: Dictionary, route: Dictionary) -> Callable:
	return _game_page.story_return(origin, route) if _game_page != null else Callable()


func hide_game_page() -> void:
	if _game_page == null:
		return
	var page := _game_page
	_game_page = null
	page.reset_hover()
	_frame.remove_child(page)
	page.queue_free()
	if ui_waiting() or _confirmation._question:
		_request("cancelUi")
		if ui_waiting():
			set_ui_waiting(false)
		hide_ui_question()
	elif _confirmation.visible and _confirmation._resume.get_object() == page:
		_confirmation.dismiss()


func show_title(ending: bool = false) -> void:
	hide_game_page()
	_set_clean(false)
	if _hud != null:
		_hud.hide()
	_game_menu.show_title(ending)
	_toolbar.show_menu(true)


func hide_title() -> void:
	_game_menu.hide_title()
	_toolbar.show_menu(false)
	_sync_interface()


func show_gallery(rows: Array, pages: Dictionary, section: String, audio: Node) -> void:
	_game_menu.show_gallery(rows, pages, section, audio)


func hide_gallery() -> void:
	_game_menu.hide_gallery()


func capture_automatic_thumbnail(frame: Dictionary, done: Callable) -> void:
	if is_inside_tree() and DisplayServer.get_name() != "headless":
		_capture_scene_world(frame)
		_transition.thumbnail.call_deferred(frame, StorySlots.QuickSave.THUMBNAIL_EDGE, done)


func update_automatic_thumbnail(revision: String, image: Image) -> void:
	_game_menu.update_automatic_thumbnail(revision, image)


func capture_slot_thumbnail() -> Image:
	if not is_inside_tree() or DisplayServer.get_name() == "headless":
		return null
	var viewport := get_viewport()
	if viewport == null or viewport.get_texture() == null:
		return null
	var toolbar_visible := _toolbar.visible
	var transition_visible := _transition.visible
	_toolbar.hide()
	_transition.hide()
	RenderingServer.force_draw(false)
	var frame := viewport.get_texture().get_image()
	_transition.visible = transition_visible
	_toolbar.visible = toolbar_visible
	return frame


func capture_startup_page() -> Dictionary:
	if not is_inside_tree() or DisplayServer.get_name() == "headless":
		return {}
	var viewport := get_viewport()
	var image := viewport.get_texture().get_image()
	if image == null or image.is_empty():
		return {}
	var ratio := Vector2(image.get_size()) / viewport.get_visible_rect().size
	var area := _frame.get_global_rect()
	var crop := Rect2i((area.position * ratio).round(), (area.size * ratio).round()).intersection(Rect2i(Vector2i.ZERO, image.get_size()))
	if not crop.has_area():
		return {}
	return {"startupPage": ImageTexture.create_from_image(image.get_region(crop))}


func show_slots(entries: Array, from_title: bool, definition: Dictionary = {}) -> void:
	_game_menu.show_slots(entries, from_title, definition)
	_lock_reading()


func show_panel(kind: String, state: StoryState, history: Array, audio: Node = null, current_node_id := "") -> void:
	_game_menu.show_panel(kind, state, history, _startup, audio, current_node_id)
	_lock_reading()


func active_panel(include_paused: bool) -> StoryState.PageInstance:
	if _history_view.visible:
		var page := _history_view.record_page
		return page.active_panel(include_paused) if page != null else null
	return _game_menu.active_panel(include_paused)


func return_to_panel() -> String:
	return _game_menu.return_to_panel()


func _lock_reading() -> void:
	_toolbar.show_menu(true)
	_dialogue.set_paused(true)
	_menu.set_paused(true)
	_interaction.set_paused(true)


func hide_slots() -> void:
	_confirmation.discard()
	_game_menu.hide_slots()
	_toolbar.show_menu(_startup or _game_menu.visible)


func set_reading(mode: String, waiting: String, can_skip: bool, can_load: bool) -> void:
	_exploring = waiting == "exploration"
	_hud_mode = mode
	_hud_interactive = _exploring or waiting == "line"
	var starting := waiting in ["startup", "startupPage"]
	if starting != _startup:
		_startup = starting
		_toolbar.show_menu(_startup or _game_menu.visible)
		_sync_interface()
	if waiting not in ["gamePage", "startupPage"]:
		hide_game_page()
	_dialogue.set_can_advance(waiting == "line")
	_dialogue.set_reading(mode)
	_toolbar.set_reading(mode, waiting, can_skip, can_load)
	_sync_hud()
	_sync_scene_joystick()
	if not _embedded:
		return
	var menu := "confirmation" if _confirmation.visible else _game_menu.reading_menu()
	if ui_waiting():
		menu = "uiWait"
	elif _startup and menu.is_empty():
		menu = waiting
	var in_story := menu.is_empty()
	var in_line := in_story and waiting == "line"
	var next := {
		"mode": mode, "clean": _clean, "reviewing": _history_view.visible,
		"canBack": in_story and _can_back, "canAuto": in_line, "canSkip": (in_line or _startup) and can_skip,
		"canSave": in_story and waiting in ["line", "choice", "interaction", "gamePage", "exploration"],
		"canLoad": can_load and (in_story or menu == "title"),
	}
	if not in_story:
		next.menu = menu
	if _custom_slots or _game_menu.has_title() or waiting == "gamePage" or _exploring or not in_story:
		next.canSlots = next.canSave or menu in ["title", "slots"]
	if next != _reading:
		_reading = next
		reading_changed.emit(_reading)


func reading_command(action: String) -> bool:
	if not _embedded or _reading.is_empty() or _confirmation.visible or ui_waiting():
		return false
	if _startup and (action != "slots" or _game_menu.reading_menu() != "slots"):
		return false
	if _history_view.visible and action != "history":
		return false
	if _paused and not _history_view.visible and action != "clean":
		return false
	var allowed := {"back": _reading.canBack, "auto": _reading.canAuto, "skip": _reading.canSkip,
		"save": _reading.canSave, "load": _reading.canLoad, "slots": _reading.get("canSlots", false),
		"clean": not _game_menu.visible, "history": not _game_menu.visible}
	if not allowed.get(action, false):
		return false
	_request(action)
	return true


func notice(message: String) -> void:
	_toolbar.notice(message)


func ended(message: String, failed: bool = false) -> void:
	clear_dialogue()
	clear_chapter()
	_menu.ended(message, failed)


func set_status(stopped: bool, can_back: bool, detail: String = "") -> void:
	var paused := stopped or _history_view.visible
	_paused = stopped
	_can_back = can_back
	_ui_wait.set_paused(stopped)
	_confirmation.set_paused(stopped)
	_history_view.set_paused(stopped or _confirmation.visible or ui_waiting())
	_game_menu.set_paused(paused or _confirmation.visible or ui_waiting())
	_sync_game_page()
	var locked := paused or _game_menu.browsing() or _confirmation.visible or ui_waiting()
	if _hud != null:
		_hud.pause_media(locked)
	if _default_playback != null:
		_default_playback.pause_media(locked)
	_dialogue.set_paused(locked)
	_menu.set_paused(locked)
	_interaction.set_paused(locked)
	_toolbar.set_status(paused, can_back, detail)
	if paused and not detail.is_empty():
		_set_clean(false)


func _set_clean(clean: bool) -> void:
	_clean = clean
	_toolbar.visible = not clean
	_sync_interface()
	_dialogue.set_clean(clean)
	if _embedded and not _reading.is_empty() and _reading.clean != clean:
		_reading = _reading.duplicate()
		_reading.clean = clean
		reading_changed.emit(_reading)


func _sync_interface() -> void:
	var shown := not _hidden and (_story_state == null or _story_state.interface_visible)
	if not shown and _dialogue.visible and _dialogue._page != null:
		_dialogue._page.reset_hover()
	_dialogue.visible = shown and _dialogue.has_panel()
	_sync_scene_joystick()
	if _hud != null:
		_hud.visible = shown and not _startup and not _clean and _game_menu._title == null
		_sync_hud()


func _toggle_dialogue() -> void:
	if _hidden or _dialogue.visible:
		_hidden = not _hidden
		_sync_interface()


func _dialogue_request(action: String) -> void:
	if action == "pause":
		_request("pauseMenu")
	else:
		_request("recordMode:" + action if _custom_slots and action in ["save", "load"] else action)


func _request(action: String) -> void:
	if ui_waiting() and action not in ["cancelUi", "pause", "restart", "restartEditor", "focusEditor", "stop"]:
		return
	if _embedded and _paused and action in ["back", "auto", "skip", "save", "load", "quickSave", "loadQuick"]:
		return
	match action:
		"clean": _set_clean(not _clean)
		"hideInterface": _toggle_dialogue()
		"pause": command.emit("resume" if _paused else "pause")
		"back":
			if _can_back:
				command.emit("back")
		_: command.emit(action)


func _advance() -> void:
	if _exploring or _game_page != null or _has_blocking_game_overlay() or _history_view.visible or _game_menu.visible or _confirmation.visible or ui_waiting():
		return
	if _hidden:
		_toggle_dialogue()
		return
	if _paused or _menu.visible or _interaction.visible or finish_text():
		return
	command.emit("advance")


func _gui_input(event: InputEvent) -> void:
	if _frame == null or not event is InputEventMouseButton:
		return
	if not Rect2(_frame.position, _frame.size * _frame.scale).has_point(event.position):
		return
	if event.pressed and event.button_index == MOUSE_BUTTON_LEFT:
		accept_event()
		_advance()


func _scroll_page(event: InputEventMouseButton) -> bool:
	if ui_waiting() or event.ctrl_pressed or event.meta_pressed or event.alt_pressed:
		return false
	if _confirmation.visible:
		return _confirmation._page != null and _confirmation._page.scroll_at(event)
	if _history_view.visible:
		return _history_view.scroll_at(event)
	if _paused:
		return false
	if _game_menu.visible:
		return _game_menu.scroll_at(event)
	for index in range(_game_overlays.size() - 1, -1, -1):
		var overlay := _game_overlays[index]
		match overlay.input_mode():
			"block":
				overlay.scroll_at(event)
				return true
			"controls":
				if overlay.scroll_at(event):
					return true
	if _game_page != null:
		return _game_page.scroll_at(event)
	if _menu.visible:
		return _menu._choice != null and _menu._choice.scroll_at(event)
	return not _interaction.visible and page_visible("line") and _dialogue._page != null and _dialogue._page.scroll_at(event)


func _open_shortcut_menu() -> bool:
	if _paused or _startup or ui_waiting() or _game_menu.visible or _confirmation.visible or _history_view.visible:
		return false
	if not (_exploring or page_visible("line") or page_visible("choice")):
		return false
	match _menu_shortcut:
		"":
			if not _exploring:
				return false
			_request("slots")
		"pause": _request("pauseMenu")
		"preferences": _request("preferences")
		"save", "load": _request("recordMode:" + _menu_shortcut)
		_: return false
	return true


func _scene_input_blocked() -> bool:
	return _startup or _game_page != null or _has_blocking_game_overlay() or _game_menu.visible or _history_view.visible \
		or _confirmation.visible or ui_waiting() or _menu.visible or _interaction.visible


func _input(event: InputEvent) -> void:
	if _frame == null or not is_visible_in_tree():
		return
	if event is InputEventJoypadMotion or event is InputEventJoypadButton:
		if _scene_world != null and not _paused and not _scene_input_blocked() and _scene_world.handle_gamepad(event):
			get_viewport().set_input_as_handled()
		return
	if event is InputEventMouseMotion:
		if not _embedded and not _release and not _confirmation.visible and not _history_view.visible:
			_toolbar.track_pointer(event.position)
		return
	if event is InputEventMouseButton and event.pressed and event.button_index == MOUSE_BUTTON_RIGHT:
		if _paused or ui_waiting() or _confirmation.visible or _history_view.visible:
			return
		if _startup and _game_page != null and page_visible("gamePage"):
			get_viewport().set_input_as_handled()
			_game_page.cancel_page()
		elif _top_game_overlay() != null and _top_game_overlay().cancel_page():
			get_viewport().set_input_as_handled()
		elif _game_menu.browsing() or _game_menu.in_gallery():
			if _game_menu.key_pressed(KEY_ESCAPE):
				get_viewport().set_input_as_handled()
		elif _open_shortcut_menu():
			get_viewport().set_input_as_handled()
		return
	if event is InputEventMouseButton and event.pressed and event.button_index in [MOUSE_BUTTON_WHEEL_LEFT, MOUSE_BUTTON_WHEEL_RIGHT, MOUSE_BUTTON_WHEEL_UP, MOUSE_BUTTON_WHEEL_DOWN]:
		if _scroll_page(event):
			get_viewport().set_input_as_handled()
		return
	if not event is InputEventKey:
		return
	if event.pressed and not event.echo and not event.ctrl_pressed and not event.meta_pressed and not event.alt_pressed and not event.shift_pressed:
		if event.keycode in [KEY_F2, KEY_F3] and (not _game_menu.visible or _game_menu.reading_menu() in ["title", "slots"]):
			if not _paused and _game_menu._confirm.is_empty():
				_request("save" if event.keycode == KEY_F2 else "load")
			get_viewport().set_input_as_handled()
			return
	if event.pressed and not event.echo and not event.ctrl_pressed and not event.meta_pressed and not event.alt_pressed:
		if event.keycode not in [KEY_F2, KEY_F3, KEY_F4, KEY_F5, KEY_F6, KEY_F8]:
			for index in range(_game_overlays.size() - 1, -1, -1):
				var layer := _game_overlays[index]
				if not layer.visible or layer.input_mode() == "none":
					continue
				if layer.key_pressed(event.keycode, _page_shortcut) or layer.input_mode() == "block":
					get_viewport().set_input_as_handled()
					return
	if _scene_world != null and not _scene_input_blocked() and event.keycode not in [KEY_F2, KEY_F3, KEY_F4, KEY_F5, KEY_F6, KEY_F8] and _scene_world.handle_key(event):
		get_viewport().set_input_as_handled()
		return
	if not event.pressed or event.echo or event.ctrl_pressed or event.meta_pressed or event.alt_pressed:
		return
	var key: Key = event.keycode
	if _release and key in [KEY_F5, KEY_F6]:
		return
	if _embedded and key == KEY_F1 and event.shift_pressed:
		_request("focusEditor")
		get_viewport().set_input_as_handled()
		return
	if key == KEY_F8 and event.shift_pressed and not _embedded and not _release and not _confirmation.visible and not _history_view.visible:
		_toolbar.toggle_pin()
		get_viewport().set_input_as_handled()
		return
	if key == KEY_ESCAPE and event.shift_pressed and not _release and not _confirmation.visible and not _history_view.visible:
		_request("edit")
		get_viewport().set_input_as_handled()
		return
	if event.shift_pressed and key != KEY_F5:
		return
	if _startup and _game_page == null and not _game_menu.visible and key not in [KEY_SPACE, KEY_ENTER, KEY_KP_ENTER, KEY_F5, KEY_F6, KEY_ESCAPE]:
		return
	if ui_waiting() and key not in [KEY_F5, KEY_F6]:
		if key == KEY_ESCAPE:
			_request("cancelUi")
		get_viewport().set_input_as_handled()
		return
	if _confirmation.visible and key not in [KEY_F5, KEY_F6]:
		_confirmation.key_pressed(key)
		get_viewport().set_input_as_handled()
		return
	if _startup and _game_page != null and key not in [KEY_F5, KEY_F6]:
		if not _paused and not _game_page.key_pressed(key, _page_shortcut) and key == KEY_SPACE:
			_request("advance")
		get_viewport().set_input_as_handled()
		return
	if _history_view.visible and key == KEY_F6 and (_paused or _confirmation.visible or ui_waiting()):
		_request("pause")
		get_viewport().set_input_as_handled()
		return
	if _history_view.visible and key != KEY_F5:
		_history_view.key_pressed(key, _page_shortcut)
		get_viewport().set_input_as_handled()
		return
	if _game_menu.in_gallery() and key not in [KEY_F5, KEY_F6]:
		if _game_menu.key_pressed(key, _page_shortcut):
			get_viewport().set_input_as_handled()
		return
	if _game_menu.visible and key not in [KEY_F5, KEY_F6, KEY_F4, KEY_F8]:
		if _game_menu.key_pressed(key, _page_shortcut):
			get_viewport().set_input_as_handled()
			return
		if _game_menu.browsing() or key != KEY_ESCAPE:
			return
	if _game_page != null and key not in [KEY_F4, KEY_F5, KEY_F6, KEY_F8]:
		if _game_page.key_pressed(key, _page_shortcut):
			get_viewport().set_input_as_handled()
			return
		if key not in [KEY_BACKSPACE, KEY_L]:
			return
	if _interaction.visible and _interaction.key_pressed(key):
		get_viewport().set_input_as_handled()
		return
	if _menu.visible and _menu.key_pressed(key, _page_shortcut):
		get_viewport().set_input_as_handled()
		return
	if page_visible("line"):
		if (_dialogue._page != null and _dialogue._page.shortcut(key)) or _page_shortcut(key):
			get_viewport().set_input_as_handled()
			return
	if hud_active() and _hud.shortcut(key):
		get_viewport().set_input_as_handled()
		return
	match key:
		KEY_F5: _request("stop" if event.shift_pressed else ("restartEditor" if _embedded else "restart"))
		KEY_F6: _request("pause")
		KEY_F4:
			if not _exploring and _game_page == null and not _custom_slots and not _game_menu.has_title():
				return
			_request("slots")
		KEY_A: _request("auto")
		KEY_S: _request("skip")
		KEY_ESCAPE:
			if not _open_shortcut_menu():
				_request("slots" if _release else "edit")
		KEY_BACKSPACE: _request("back")
		KEY_F8: _set_clean(not _clean)
		KEY_H: _toggle_dialogue()
		KEY_L: _request("history")
		KEY_PAGEUP, KEY_PAGEDOWN:
			if page_visible("line"):
				_dialogue.scroll_page(-1 if key == KEY_PAGEUP else 1)
		KEY_SPACE, KEY_ENTER, KEY_KP_ENTER:
			if _menu.visible:
				return
			_advance()
		_:
			return
	get_viewport().set_input_as_handled()
