extends "stage_audio_record_page.gd"

signal closed
signal replay(node_id: String, calls: Array)

const StoryState = preload("story_state.gd")

var _state: StoryState
var _definition: Dictionary
var _current_node_id: String
var _from_title: bool
var _page_size: int
var _finished := false
var paused: bool:
	get: return _paused
	set(value):
		set_reading("", value)
		scroll.mouse_behavior_recursive = MOUSE_BEHAVIOR_DISABLED if value else MOUSE_BEHAVIOR_INHERITED
		scroll.focus_behavior_recursive = FOCUS_BEHAVIOR_DISABLED if value else FOCUS_BEHAVIOR_INHERITED


func _init(style: StageStyle, assets: Assets, state: StoryState, book: Dictionary, current_node_id: String, from_title: bool) -> void:
	var definition: Dictionary = book.chapterSelectPage
	super(style, assets, definition)
	mouse_filter = MOUSE_FILTER_STOP
	mouse_force_pass_scroll_events = false
	_state = state
	_definition = definition
	_current_node_id = "" if from_title else current_node_id
	_from_title = from_title
	var entries: Array = definition.entries
	_page_size = maxi(1, int(definition.get("pageSize", entries.size())))
	_count = maxi(1, ceili(float(entries.size()) / _page_size))
	activated.connect(_select)
	var focus_node: String = book.entryId if from_title else _current_node_id
	var initial := 0
	for index in entries.size():
		if focus_node in entries[index].members:
			initial = index
			break
	_show_page(floori(float(initial) / _page_size), initial % _page_size)


func _record(entry: Dictionary) -> Dictionary:
	var enabled := _state.can_select_chapter(entry.get("nodeId", ""), _current_node_id)
	var caption := "未解锁章节"
	var current := false
	if enabled:
		caption = entry.name
		if _definition.showProgress:
			current = _current_node_id in entry.members
			if current:
				caption += " · 当前"
			else:
				for identity: String in entry.members:
					if _state.visited_nodes.has(identity):
						caption += " · 已读"
						break
	elif not entry.has("nodeId") and not _definition.lockUnread:
		caption = entry.name + " · 暂无内容"
	return {"id": entry.id, "name": caption, "enabled": enabled, "selected": current, "values": {}}


func _create_row(data: Dictionary, record: Dictionary) -> RecordRow:
	var row := RecordRow.new(_style, _assets, data, record)
	var layer: Dictionary = data.item.duplicate()
	layer.text = record.name
	layer.button = layer.button.merged({"disabled": not record.enabled, "tooltip": record.name}, true)
	if record.selected:
		layer.bindings = layer.get("bindings", {}).merged({"selected": {"base": {"kind": "literal", "value": true}, "initial": true}})
	row.add_layer(layer, "", true)
	row._connect_button(layer.id)
	row.button.set_meta("chapter_id", record.id)
	return row


func _show_page(index: int, focus_index := 0) -> void:
	var entries: Array = _definition.entries
	var first := index * _page_size
	var records: Array[Dictionary] = []
	for position_index in range(first, mini(entries.size(), first + _page_size)):
		records.append(_record(entries[position_index]))
	_index = index
	_footer.visible = _count > 1
	if _footer.visible:
		_build_navigation()
	display(records, index, _count)
	_focus_entry.call_deferred(index, focus_index)


func _focus_entry(index: int, preferred: int) -> void:
	if _paused or _finished or not is_visible_in_tree() or index != _index:
		return
	for offset in _rows.size():
		var button := _rows[(preferred + offset) % _rows.size()].button
		if not button.disabled and button.is_visible_in_tree():
			button.grab_focus()
			return
	var back := available_button("return")
	if back != null:
		back.grab_focus()


func _page_button(target: int, arrow: bool, area: Vector2) -> Button:
	var button := super._page_button(target, arrow, area)
	button.mouse_entered.connect(_page_sound.bind(button, "hoverSoundId"))
	button.button_down.connect(_page_sound.bind(button, "clickSoundId"))
	return button


func _page_sound(button: Button, field: String) -> void:
	if not _paused and not button.disabled and button.is_visible_in_tree() and _collection.sounds.has(field):
		requested.emit("sound:" + _collection.sounds[field])


func _jump(target: int, _action: String) -> void:
	if _paused or _finished or not scroll.is_visible_in_tree() or not _list_item.bound.get("enabled", true):
		return
	if target >= 0 and target < _count and target != _index:
		_show_page(target)


func _can_select(entry: Dictionary, button: Button) -> bool:
	if _paused or _finished or not is_visible_in_tree() or not is_instance_valid(button):
		return false
	return (button.is_visible_in_tree() and not button.disabled and button.get_meta("chapter_id") == entry.id
		and _state.can_select_chapter(entry.get("nodeId", ""), _current_node_id))


func _select(index: int) -> void:
	if index < 0 or index >= _rows.size():
		return
	var button := _rows[index].button
	var entry: Dictionary = _definition.entries[_index * _page_size + index]
	if _from_title or not _definition.confirmJump:
		_accept(entry, button)
		return
	if not _can_select(entry, button):
		return
	if not _definition.has("confirmation") or not _context.confirm.is_valid():
		feedback.emit("重玩确认框不可用，已保留当前进度。")
		return
	var prompt: Dictionary = _definition.confirmation.duplicate(true)
	var title: String = entry.name
	if title.length() > 20:
		title = title.left(19) + "…"
	prompt.message = "从「%s」重新开始？未保存的进度会丢失。" % title
	prompt.inputs[prompt.input] = prompt.message
	_context.confirm.call(prompt, _accept.bind(entry, button))


func _accept(entry: Dictionary, button: Button) -> void:
	if _can_select(entry, button):
		_finished = true
		replay.emit(entry.nodeId, [])


func _dispatch(action: String) -> void:
	if _paused or _finished or not is_visible_in_tree():
		return
	match action:
		"return", "close":
			_finished = true
			closed.emit()
		"previousPage": _turn(-1)
		"nextPage": _turn(1)


func key_pressed(key: Key, page_key := Callable()) -> bool:
	if _paused or _finished or not is_visible_in_tree():
		return true
	if key == KEY_ESCAPE:
		_dispatch("return")
		return true
	return super.key_pressed(key, page_key)
