extends "stage_page.gd"

signal body_style_changed(style: Dictionary)

var speaker: Label
var body: Panel
var body_style: Dictionary
var indicator: Dictionary
var _full_game: bool
var _prompt := false
var _line_active := false
var _media_slots: Array[Dictionary] = []


func _init(style: StageStyle, assets: Assets, data: Dictionary, full_game: bool) -> void:
	super(style, assets, data)
	set_inputs(data.get("pageId", ""), {})
	_full_game = full_game
	indicator = data.get("indicator", {})
	for layer: Dictionary in data.layers:
		var item := add_layer(layer)
		match layer.get("binding", ""):
			"dialogue":
				body = item.node
				body_style = layer.style
			"speaker": speaker = item.label


func _mount_media(item: Dictionary) -> void:
	item.node.hide()
	_media_slots.append(item)


func _bind_media() -> void:
	if _line_active:
		super._bind_media()


func _button_visible(data: Dictionary) -> bool:
	if _prompt and (data.action == "blueprint" or data.has("events") or data.has("beforeConfirmation") or data.has("triggers") or data.has("clickPlan")):
		return false
	return super._button_visible(data)


func begin_line(prompt: bool) -> void:
	if _prompt != prompt:
		_prompt = prompt
		_update_bindings()
	if prompt:
		return
	_line_active = true
	for slot in _media_slots:
		if not slot.has("content"):
			super._mount_media(slot)
			slot.node.show()
	_bind_media()
	pause_media(_paused)


func end_line(keep_panel: bool) -> void:
	_line_active = false
	if _media_channel == null and _videos.is_empty() and _spines.is_empty():
		return
	_unbind_media()
	if keep_panel:
		pause_media(true)
		return
	for slot in _media_slots:
		slot.node.hide()
		slot.node.remove_child(slot.content)
		slot.content.queue_free()
		slot.erase("content")
	_videos.clear()
	_spines.clear()


func _paint(item: Dictionary, state: String) -> void:
	super(item, state)
	if item.node == body:
		var resolved: Dictionary = item.layer.style.merged(item.bound, true)
		if resolved != body_style:
			body_style = resolved
			body_style_changed.emit(body_style)


func _dispatch(action: String) -> void:
	if action == "rollback":
		requested.emit("back")
	else:
		requested.emit("slots" if _full_game and action in ["save", "load"] else action)


func update_opacity(values: Dictionary, player: float) -> void:
	_context.update_dialogue(values, player)
