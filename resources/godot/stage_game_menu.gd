extends Control

signal requested(action: String)
signal replay(node_id: String, calls: Array)
signal feedback(message: String)

const StageStyle = preload("stage_style.gd")
const Assets = preload("stage_assets.gd")
const StagePage = preload("stage_page.gd")
const StageRecordPage = preload("stage_record_page.gd")
const StoryState = preload("story_state.gd")
const TitleSpine = preload("stage_title_spine.gd")
const Gallery = preload("stage_gallery.gd")
const Preferences = preload("stage_preferences.gd")
const PreferencesPage = preload("stage_preferences_page.gd")
const StaffPage = preload("stage_staff_page.gd")
const PausePage = preload("stage_pause_page.gd")
const ChapterSelect = preload("stage_chapter_select.gd")
const Flowchart = preload("stage_flowchart.gd")

var _style: StageStyle
var _assets: Assets
var _book: Dictionary
var _title: StagePage
var _ending := false
var _gallery: Gallery
var _panel: Control
var _panel_parents: Array[Dictionary] = []
var panel_kind := ""
var _slots: Control
var _paused := false
var _confirm := ""
var _focus_target: Button
var _slot_message: Label
var _slot_confirm: Button
var _slot_cancel: Button
var _record_page: StageRecordPage
var _slot_bar: Panel
var _record_entries: Array = []
var _record_definition := {}
var _record_buttons: Array[Button] = []
var slot_mode := ""
var slot_page := 0
var _native_page_count := 1


func _init(style: StageStyle, assets: Assets, book: Dictionary) -> void:
	_style = style
	_assets = assets
	_book = book
	StagePage.context_for(style).configure(book)
	mouse_filter = MOUSE_FILTER_STOP
	clip_contents = true
	hide()


func bind_state(state: StoryState, matches: Callable) -> void:
	StagePage.context_for(_style).bind_state(state, matches)


func layout() -> void:
	size = _style.view
	if _title != null:
		StageStyle.place_page(_title, size)
	if in_gallery():
		_gallery.layout(size)
	if _panel != null:
		_panel.layout(size)
	if _slots != null:
		if _record_page != null:
			_record_page.layout(size)
			if _slot_bar != null:
				_slot_bar.scale = Vector2.ONE * minf(1.0, size.x / (_slot_bar.size.x + 32.0))
				_slot_bar.position = Vector2(size.x - _slot_bar.size.x * _slot_bar.scale.x - 12.0, 10.0)
		else:
			_slots.scale = Vector2.ONE * minf(size.x / 980.0, size.y / 580.0)
			_slots.position = (size - _slots.size * _slots.scale) * 0.5
	queue_redraw()


func _draw() -> void:
	if _title != null:
		var page: Dictionary = _book.title.ending if _ending else _book.title
		draw_rect(Rect2(Vector2.ZERO, size), StageStyle.paint(page.get("background"), _style.paper))
	if browsing():
		draw_rect(Rect2(Vector2.ZERO, size), Color("090f1ed9"))


func browsing() -> bool:
	return _slots != null or _panel != null


func _panel_page() -> StagePage:
	if _panel is Flowchart:
		return _panel._page
	return _panel as StagePage


func active_panel(include_paused: bool) -> StoryState.PageInstance:
	if _record_page != null:
		return _record_page.active_panel(include_paused)
	if in_gallery() and _gallery.record_page != null:
		return _gallery.record_page.active_panel(include_paused)
	var page := _panel_page()
	return page.active_panel(include_paused) if page != null else null


func scroll_at(event: InputEventMouseButton) -> bool:
	if _record_page != null:
		return not _confirm.is_empty() or _record_page.scroll_at(event)
	if in_gallery():
		return _gallery.scroll_at(event)
	var page := _panel_page()
	if page != null:
		if _panel is Flowchart and _panel._map.can_scroll(event):
			return false
		return page.scroll_at(event)
	return not browsing() and not in_gallery() and _title != null and _title.scroll_at(event)


func in_gallery() -> bool:
	return _gallery != null


func has_title() -> bool:
	return _book.has("title")


func reading_menu() -> String:
	if not visible:
		return ""
	if _panel != null:
		return panel_kind
	if _slots != null:
		return "slots"
	if in_gallery():
		return "gallery"
	if _title != null:
		return "ending" if _ending else "title"
	return ""


func set_paused(value: bool) -> void:
	_paused = value
	if in_gallery():
		_gallery.paused = value
	if _record_page != null:
		_record_page.set_reading(slot_mode, value or not _confirm.is_empty())
	if _slot_bar != null:
		for item in _slot_bar.get_children():
			if item is Button:
				item.disabled = value
	if _panel != null:
		_panel.paused = value
	if _title != null:
		_title.modulate.a = 0.6 if value else 1.0
		_title.set_reading("", value)
		_title.pause_media(value or not _title.visible)


func _place(parent: Control, control: Control, area: Rect2) -> void:
	control.position = area.position
	control.size = area.size
	control.mouse_filter = MOUSE_FILTER_IGNORE
	parent.add_child(control)


func _label(parent: Control, caption: String, area: Rect2, points: int, color: Color) -> Label:
	var label := Label.new()
	label.text = caption
	label.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	label.clip_text = true
	label.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	label.add_theme_font_override("font", _style.system)
	label.add_theme_font_size_override("font_size", points)
	label.add_theme_color_override("font_color", color)
	_place(parent, label, area)
	return label


func _button(parent: Control, action: String, caption: String, area: Rect2) -> Button:
	var button := Button.new()
	button.set_meta("action", action)
	button.text = caption
	button.clip_text = true
	button.mouse_default_cursor_shape = CURSOR_POINTING_HAND
	button.add_theme_font_override("font", _style.system)
	button.add_theme_font_size_override("font_size", 17)
	button.add_theme_color_override("font_color", StageStyle.BRIGHT)
	button.add_theme_color_override("font_hover_color", Color.WHITE)
	button.add_theme_color_override("font_disabled_color", Color(StageStyle.MUTED, 0.45))
	for state in ["normal", "hover", "pressed", "disabled"]:
		var fill := Color("2a354a") if state == "normal" else Color("20293a")
		if state in ["hover", "pressed"]:
			fill = fill.lerp(_style.accent, 0.35 if state == "hover" else 0.5)
		button.add_theme_stylebox_override(state, _style.box(fill, 7))
	button.add_theme_stylebox_override("focus", _style.box(Color.TRANSPARENT, 7, Color(_style.accent, 0.85)))
	_place(parent, button, area)
	button.mouse_filter = MOUSE_FILTER_STOP
	button.pressed.connect(_activate.bind(button))
	return button


func _title_action(action: String) -> void:
	if _paused or browsing() or in_gallery():
		return
	match action:
		"load": requested.emit("slots")
		"quit": requested.emit("stop")
		"return", "mainMenu": requested.emit("title")
		_: requested.emit(action)


func show_title(ending: bool = false) -> void:
	hide_gallery()
	if _title != null and ending != _ending:
		hide_title()
	if _title != null:
		return
	_ending = ending
	var page: Dictionary = _book.title.ending if _ending else _book.title
	_title = StagePage.new(_style, _assets, _book)
	_title.set_inputs(page.get("pageId", ""), {})
	_title.register_layout(page.get("layout", {}))
	var canvas := Vector2(_book.width, _book.height)
	_title.requested.connect(_title_action)
	_title.feedback.connect(feedback.emit)
	for item: Dictionary in page.items:
		if item.kind == "spine" and not item.has("spineIndex"):
			if item.has("animationData"):
				var spine := TitleSpine.new()
				spine.mouse_filter = MOUSE_FILTER_IGNORE
				_title.mount_layer(item, spine)
				spine.setup(item.animationData)
		else:
			_title.add_layer(item, "", true)
	if not _ending and not _title.has_buttons():
		var scale_unit := minf(canvas.x / 960.0, canvas.y / 540.0)
		var panel := Control.new()
		_place(_title, panel, Rect2((canvas - Vector2(900, 420) * scale_unit) * 0.5, Vector2(900, 420)))
		panel.scale = Vector2.ONE * scale_unit
		_label(panel, _book.name, Rect2(0, 35, 900, 96), 42, _style.ink).horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
		var offset := 170
		for entry in [["start", "开始游戏"], ["load", "读取存档"], ["quit", "退出游戏"]]:
			var button := _button(panel, entry[0], entry[1], Rect2(325, offset, 250, 50))
			if entry[0] == "start":
				_focus_target = button
			offset += 64
	_title.set_reading("", _paused)
	_title.pause_media(_paused)
	add_child(_title)
	show()
	layout()


func hide_title() -> void:
	hide_gallery()
	if _title != null:
		remove_child(_title)
		_title.queue_free()
		_title = null
		_focus_target = null
	hide()


func _activate(button: Button) -> void:
	if _paused or not button.is_visible_in_tree() or button.disabled:
		return
	var action: String = button.get_meta("action")
	match action:
		"start", "quit", "load": _title_action(action)
		"confirm":
			if not _confirm.is_empty():
				requested.emit(_confirm)
		"cancel": key_pressed(KEY_ESCAPE)
		_:
			if button.has_meta("confirm"):
				_confirm = action
				if _record_page != null:
					_record_confirmation(true, button.get_meta("confirm"))
				else:
					_slot_message.text = button.get_meta("confirm")
					_slot_confirm.show()
				_slot_confirm.grab_focus()
			else:
				requested.emit(action)


func show_gallery(rows: Array, pages: Dictionary, section: String, audio: Node) -> void:
	if in_gallery() or browsing():
		return
	if _title != null:
		_title.reset_hover()
		_title.hide()
	show()
	_gallery = Gallery.new(_style, _assets, rows, pages.get("gallery", {}))
	_gallery.configure_collections(pages, section, audio)
	_gallery.paused = _paused
	add_child(_gallery)
	_gallery.closed.connect(requested.emit.bind("closeGallery"))
	_gallery.requested.connect(requested.emit)
	_gallery.feedback.connect(feedback.emit)
	_gallery.layout(size)
	_gallery.open()


func hide_gallery() -> void:
	if not in_gallery():
		return
	remove_child(_gallery)
	_gallery.queue_free()
	_gallery = null
	if _title != null:
		_title.show()
	else:
		hide()


func _suspend_panel() -> void:
	var focused := get_viewport().gui_get_focus_owner()
	if focused != null and not _panel.is_ancestor_of(focused):
		focused = null
	_panel_parents.append({"panel": _panel, "kind": panel_kind, "focus": focused})
	if _panel is PreferencesPage:
		_panel.stop_sample()
	_panel.paused = true
	_panel.hide()
	_panel = null
	panel_kind = ""


func show_panel(kind: String, state: StoryState, history: Array, startup := false, audio: Node = null, current_node_id := "") -> void:
	if (panel_kind == "preferences" and kind in ["voiceSettings", "staff"]) or (panel_kind == "pause" and kind in ["preferences", "voiceSettings", "staff", "chapterSelect"]):
		_suspend_panel()
	elif browsing() or in_gallery():
		return
	if _title != null:
		_title.reset_hover()
		_title.hide()
	panel_kind = kind
	if kind == "pause":
		_panel = PausePage.new(_style, _assets, _book.pausePage)
	elif kind == "chapterSelect":
		var chapters := ChapterSelect.new(_style, _assets, state, _book, current_node_id, _title != null)
		chapters.replay.connect(replay.emit)
		_panel = chapters
	elif kind == "staff":
		_panel = StaffPage.new(_style, _assets, _book.staffPage)
	elif kind in ["preferences", "voiceSettings"]:
		var definition: Dictionary = _book.get(kind + "Page", {})
		if definition.has("layers"):
			_panel = PreferencesPage.new(_style, _assets, state, _book, audio, definition)
		else:
			_panel = Preferences.new(_style, state, _book, kind == "voiceSettings")
	elif kind == "flowchart":
		var chart := Flowchart.new(_style, _assets, state, _book, history, startup or _title != null)
		chart.replay.connect(replay.emit)
		_panel = chart
	_panel.paused = _paused
	if _panel is StagePage or _panel is Flowchart:
		_panel.requested.connect(requested.emit)
		_panel.feedback.connect(feedback.emit)
	_panel.connect("closed", requested.emit.bind("closePanel"))
	add_child(_panel)
	show()
	layout()
	var page := _panel_page()
	if page != null:
		page.panel_shown()


func return_to_panel() -> String:
	if _panel_parents.is_empty():
		return ""
	_clear_current_panel()
	var parent: Dictionary = _panel_parents.pop_back()
	_panel = parent.panel
	panel_kind = parent.kind
	_panel.show()
	_panel.paused = _paused
	layout()
	if is_instance_valid(parent.focus) and parent.focus.is_visible_in_tree() and parent.focus.focus_mode != FOCUS_NONE:
		parent.focus.grab_focus()
	return panel_kind


func show_slots(entries: Array, from_title: bool, definition: Dictionary = {}) -> void:
	if panel_kind == "pause":
		_suspend_panel()
	_confirm = ""
	if _record_page != null and definition.get("custom", false) and slot_mode == definition.mode \
			and _record_definition.fromTitle == from_title and _record_page.panel_instance.id == definition.get("pageId", ""):
		_display_records(entries, from_title, definition)
		return
	if _slots != null:
		remove_child(_slots)
		_slots.queue_free()
		_slots = null
		_clear_record_page()
	if definition.get("custom", false):
		_show_record_page(entries, from_title, definition)
		return
	_clear_record_page()
	if _title != null:
		_title.reset_hover()
		_title.hide()
	_slots = Panel.new()
	_slots.add_theme_stylebox_override("panel", _style.surface(Color("131d30"), Color("435069")))
	_place(self, _slots, Rect2(0, 0, 874, 512))
	var read_only: bool = from_title or definition.get("mode") == "load" or _book.get("recordPages", {}).has("save")
	_label(_slots, "读取存档" if read_only else "存读档", Rect2(32, 18, 184, 44), 26, StageStyle.BRIGHT)
	slot_page = int(definition.get("pageIndex", 0))
	_native_page_count = int(definition.get("pageCount", 1))
	if _native_page_count > 1:
		_button(_slots, "recordPage:%d" % (slot_page - 1), "上一页", Rect2(210, 22, 80, 38)).disabled = slot_page == 0
		_label(_slots, "%d / %d" % [slot_page + 1, _native_page_count], Rect2(294, 22, 92, 38), 15, StageStyle.MUTED).horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
		_button(_slots, "recordPage:%d" % (slot_page + 1), "下一页", Rect2(390, 22, 80, 38)).disabled = slot_page + 1 == _native_page_count
	if not from_title and not definition.is_empty():
		var saving: bool = definition.mode == "save"
		_button(_slots, "recordMode:load" if saving else "recordMode:save", "切换到读取" if saving else "切换到保存", Rect2(480, 22, 110, 38))
	if not from_title and _book.has("title"):
		var home := _button(_slots, "title", "返回标题", Rect2(600, 22, 112, 38))
		home.set_meta("confirm", "返回标题将放弃未保存的进度，确定返回吗？")
	var back := _button(_slots, "slots", "返回  Esc", Rect2(726, 22, 116, 38))
	var first: Button
	var top := 78
	for entry: Dictionary in entries:
		var index: int = entry.slot
		var panel := ColorRect.new()
		panel.color = Color("1d2a40") if index % 2 == 0 else Color("19253a")
		_place(_slots, panel, Rect2(28, top, 818, 56))
		_label(_slots, "快存" if index == 0 else "存档 %02d" % index, Rect2(44, top, 94, 56), 17, StageStyle.BRIGHT)
		var caption := _label(_slots, entry.summary, Rect2(140, top, 304 if not from_title else 406, 56), 17, StageStyle.MUTED)
		caption.mouse_filter = MOUSE_FILTER_STOP
		caption.tooltip_text = entry.summary
		_label(_slots, entry.time, Rect2(453 if not from_title else 555, top, 174, 56), 15, StageStyle.MUTED)
		if index > 0 and not read_only:
			var save := _button(_slots, "save:%d" % index, "保存", Rect2(636, top + 9, 92, 38))
			if entry.available or entry.get("unreadable", false):
				save.set_meta("confirm", "将覆盖存档 %02d 中的进度，确定保存吗？" % index)
			if first == null:
				first = save
		var read := _button(_slots, "loadQuick" if index == 0 else "load:%d" % index, "读取", Rect2(740, top + 9, 92, 38))
		read.disabled = not entry.available
		if not from_title:
			read.set_meta("confirm", "读取将替换当前进度，确定读取吗？")
		elif first == null and entry.available:
			first = read
		top += 62
	var message := "本机存档" if _book.get("release", false) else "本机试玩存档 · 与正式游戏存档分开保存"
	_slot_message = _label(_slots, message, Rect2(36, 453, 680, 40), 16, StageStyle.MUTED)
	_slot_confirm = _button(_slots, "confirm", "确定", Rect2(740, 452, 92, 38))
	_slot_confirm.hide()
	show()
	layout()
	(first if first != null else back).grab_focus()


func _show_record_page(entries: Array, from_title: bool, definition: Dictionary) -> void:
	if _title != null:
		_title.reset_hover()
		_title.hide()
	_slots = Control.new()
	_slots.mouse_filter = MOUSE_FILTER_STOP
	add_child(_slots)
	_slots.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	show()
	_record_page = StageRecordPage.new(_style, _assets, definition)
	_record_page.activated.connect(_record_activated)
	_record_page.delete_requested.connect(_record_activated.bind(true))
	_record_page.requested.connect(_record_requested)
	_record_page.feedback.connect(feedback.emit)
	_slots.add_child(_record_page)
	_display_records(entries, from_title, definition)


func _display_records(entries: Array, from_title: bool, definition: Dictionary) -> void:
	_record_entries = entries.duplicate()
	_record_definition = definition.merged({"fromTitle": from_title}, true)
	slot_mode = definition.mode
	slot_page = definition.pageIndex
	_record_page.display(_record_entries, slot_page, definition.pageCount)
	_record_page.set_reading(slot_mode, _paused)
	_record_page.panel_shown()
	if _slot_bar == null:
		_record_bar(from_title)
	else:
		_record_confirmation(false)
	var rows: Array = _record_page._rows
	if not rows.is_empty() and rows[0].button is Button and not rows[0].button.disabled and rows[0].button.is_visible_in_tree():
		rows[0].button.grab_focus()
	else:
		for item in _slot_bar.get_children():
			if item is Button and item.is_visible_in_tree() and not item.disabled:
				item.grab_focus()
				break


func update_automatic_thumbnail(revision: String, image: Image) -> void:
	if _record_page == null or _record_entries.is_empty() or _record_page._rows.is_empty():
		return
	var entry: Dictionary = _record_entries.front()
	if entry.get("automatic", false) and entry.revision == revision:
		entry.thumbnail = ImageTexture.create_from_image(image)
		_record_page._rows[0].show_thumbnail(entry.thumbnail)


func _record_bar(from_title: bool) -> void:
	if _slot_bar != null:
		_slot_bar.queue_free()
	_slot_bar = Panel.new()
	_slot_bar.size = Vector2(1, 46)
	_slot_bar.add_theme_stylebox_override("panel", _style.surface(Color("131d30"), Color("435069")))
	add_child(_slot_bar)
	_record_buttons.clear()
	var offset := 6.0
	if _record_page.available_button("return") == null:
		_record_buttons.append(_button(_slot_bar, "slots", "返回标题" if from_title and _title != null else "返回  Esc", Rect2(offset, 4, 100, 38)))
		offset += 106.0
	if not from_title and _book.has("title"):
		var back := _button(_slot_bar, "title", "返回标题", Rect2(offset, 4, 96, 38))
		back.set_meta("confirm", "返回标题将放弃未保存的进度，确定返回吗？")
		_record_buttons.append(back)
		offset += 102.0
	if not from_title:
		var target := "load" if slot_mode == "save" else "save"
		_record_buttons.append(_button(_slot_bar, "recordMode:" + target, "切换到保存" if target == "save" else "切换到读取", Rect2(offset, 4, 116, 38)))
		offset += 122.0
		_record_buttons.append(_button(_slot_bar, "quickSave", "快存", Rect2(offset, 4, 76, 38)))
		offset += 82.0
	_slot_bar.set_meta("width", offset)
	_slot_message = _label(_slot_bar, "", Rect2(12, 4, 348, 38), 15, StageStyle.BRIGHT)
	_slot_confirm = _button(_slot_bar, "confirm", "确定", Rect2(364, 4, 78, 38))
	_slot_cancel = _button(_slot_bar, "cancel", "取消", Rect2(448, 4, 78, 38))
	_record_confirmation(false)


func _record_confirmation(active: bool, message := "") -> void:
	if _slot_bar == null or _record_page == null:
		return
	_slot_message.text = message
	_slot_bar.visible = active or not _record_buttons.is_empty()
	_slot_message.visible = active
	_slot_confirm.visible = active
	_slot_cancel.visible = active
	_slot_bar.size.x = 532.0 if active else float(_slot_bar.get_meta("width"))
	_record_page.set_reading(slot_mode, active or _paused)
	for button in _record_buttons:
		button.visible = not active
	layout()


func _record_activated(index: int, deleting := false) -> void:
	if _paused or not _confirm.is_empty() or _record_page == null or index < 0 or index >= _record_entries.size():
		return
	var entry: Dictionary = _record_entries[index]
	if not entry.get("enabled", false):
		return
	if deleting:
		if not _record_definition.fromTitle and entry.has("deleteAction") and entry.available and entry.slot > 0:
			requested.emit(entry.deleteAction)
		return
	var loading: bool = slot_mode == "load" or entry.get("automatic", false)
	var action := "recordLoad:%d:%s" % [entry.slot, entry.revision] if loading else "recordSave:%d:%s" % [entry.slot, entry.revision]
	if loading and not bool(_record_definition.get("fromTitle", false)):
		_confirm = action
		_record_confirmation(true, "读取将替换当前进度，确定读取吗？")
		_slot_confirm.grab_focus()
		return
	if not loading and (entry.available or entry.get("unreadable", false)):
		_confirm = action
		_record_confirmation(true, "将覆盖存档 %02d 中的进度，确定保存吗？" % entry.slot)
		_slot_confirm.grab_focus()
		return
	requested.emit(action)


func _record_requested(action: String) -> void:
	if _paused or not _confirm.is_empty():
		return
	if action.begins_with("sound:") or action.begins_with("recordPage:"):
		requested.emit(action)
	elif action == "return":
		requested.emit("slots")
	elif action in ["save", "load"]:
		requested.emit("recordMode:" + action)
	elif action in ["previousPage", "nextPage"]:
		var page_index := slot_page + (-1 if action == "previousPage" else 1)
		requested.emit("recordPage:%d" % page_index)


func _clear_record_page() -> void:
	if _slot_bar != null:
		remove_child(_slot_bar)
		_slot_bar.queue_free()
		_slot_bar = null
	_record_page = null
	_record_buttons.clear()
	_record_entries.clear()
	_record_definition.clear()
	slot_mode = ""
	slot_page = 0
	_native_page_count = 1


func _clear_current_panel() -> void:
	_confirm = ""
	if _panel != null:
		remove_child(_panel)
		_panel.queue_free()
		_panel = null
		panel_kind = ""
	elif _slots != null:
		remove_child(_slots)
		_slots.queue_free()
		_slots = null
		_clear_record_page()


func hide_slots() -> void:
	if not browsing():
		return
	_clear_current_panel()
	for parent: Dictionary in _panel_parents:
		remove_child(parent.panel)
		parent.panel.queue_free()
	_panel_parents.clear()
	if _title != null:
		_title.show()
		queue_redraw()
	else:
		hide()


func key_pressed(key: Key, page_key := Callable()) -> bool:
	if in_gallery():
		return _gallery.key_pressed(key, page_key)
	if _panel != null:
		return _panel.key_pressed(key, page_key)
	if not browsing() and _title != null and _title.shortcut(key):
		return true
	if not browsing() and not _paused and page_key.is_valid() and page_key.call(key):
		return true
	if _ending and key == KEY_ESCAPE and _title != null and not _paused:
		requested.emit("title")
		return true
	if _record_page != null and key != KEY_ESCAPE:
		if not _confirm.is_empty():
			if key in [KEY_ENTER, KEY_KP_ENTER, KEY_SPACE]:
				_activate(_slot_cancel if _slot_cancel.has_focus() else _slot_confirm)
			return key != KEY_TAB
		return _record_page.key_pressed(key, page_key)
	if _slots != null and _native_page_count > 1 and key in [KEY_PAGEUP, KEY_PAGEDOWN]:
		if not _paused and _confirm.is_empty():
			requested.emit("recordPage:%d" % (slot_page + (-1 if key == KEY_PAGEUP else 1)))
		return true
	if key == KEY_ESCAPE and browsing():
		if _confirm.is_empty():
			requested.emit("slots")
		else:
			_confirm = ""
			if _record_page != null:
				_record_confirmation(false)
			else:
				_slot_confirm.hide()
				_slot_message.text = "操作已取消"
		return true
	if key in [KEY_ENTER, KEY_KP_ENTER, KEY_SPACE] and not browsing() and get_viewport().gui_get_focus_owner() == null and _title != null:
		if _focus_target != null:
			_activate(_focus_target)
			return true
		return _title.activate_first("start")
	return false
