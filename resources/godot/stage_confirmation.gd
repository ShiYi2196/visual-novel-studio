extends Control

signal active_changed(active: bool)
signal feedback(message: String)
signal sound(action: String)

const StagePage = preload("stage_page.gd")
const StageStyle = preload("stage_style.gd")
const Assets = preload("stage_assets.gd")
const DEFAULT_RESULTS := {"confirmYes": "confirm", "confirmNo": "cancel"}

var message := ""
var _style: StageStyle
var _assets: Assets
var _book: Dictionary
var _page: StagePage
var _definition: Dictionary
var _resume: Callable
var _focus: Control
var _paused := false
var _result_aware := false
var _question := false


func _init(style: StageStyle, assets: Assets, book: Dictionary) -> void:
	_style = style
	_assets = assets
	_book = book
	mouse_filter = MOUSE_FILTER_STOP
	clip_contents = true
	hide()


func layout() -> void:
	size = _style.view
	if _page != null:
		StageStyle.place_page(_page, size)


static func _binary_question(definition: Dictionary) -> bool:
	var results: Dictionary = definition.get("resultActions", DEFAULT_RESULTS)
	var accept: String = results.get(definition.get("acceptButtonAction", "confirmYes"), "")
	var cancel: String = results.get(definition.get("cancelButtonAction", "confirmNo"), "")
	if accept.is_empty() or cancel.is_empty() or accept == cancel:
		return false
	for result: String in results.values():
		if result != accept and result != cancel:
			return false
	return true


func _delete_prompt(prompt: Dictionary, system: Dictionary) -> Dictionary:
	var context := StagePage.context_for(_style)
	var local := {"system": system}
	if prompt.has("when"):
		var selected: Variant = context.evaluate(prompt.when, "", local)
		if not selected is bool:
			return {}
		if not selected:
			prompt = prompt.fallback
	var values: Variant = context.evaluate_inputs(prompt.sources, "", local)
	if values == null:
		return {}
	var inputs: Dictionary = prompt.inputs.duplicate(true)
	var message_id: String = prompt.get("messageInputId", "")
	if message_id.is_empty() or not prompt.definition.has("messageLayers"):
		return {}
	inputs[message_id] = prompt.get("message", system.message)
	inputs.merge(values, true)
	if not inputs[message_id] is String or inputs[message_id].strip_edges().is_empty():
		return {}
	return {"definition": prompt.definition, "inputs": inputs, "messageInputId": message_id, "message": inputs[message_id]}


func _message_visible() -> bool:
	if not _definition.has("messageLayers"):
		return true
	for item: Dictionary in _page._items:
		if item.layer.id not in _definition.messageLayers or not item.has("label"):
			continue
		var label: Label = item.label
		if label.is_visible_in_tree() and not label.text.strip_edges().is_empty() and label.get_theme_color("font_color").a > 0.0:
			return true
	return false


func present(call: Dictionary, resume: Callable, question := false) -> bool:
	if visible or _paused or not resume.is_valid():
		return false
	var definition: Dictionary
	if question and call.has("deleteConfirmation"):
		call = _delete_prompt(call.deleteConfirmation, call.system)
		if call.is_empty():
			return false
		definition = call.definition
	else:
		var pages: Array = _book.get("ui", {}).get("confirmations", [])
		var index := int(call.get("page", -1))
		if index < 0 or index >= pages.size():
			if not question:
				feedback.emit("没有找到确认页面，操作已取消。")
			return false
		definition = pages[index]
	if not call.get("inputs") is Dictionary or (question and not _binary_question(definition)):
		return false
	var inputs := {}
	for label: Dictionary in definition.get("labels", []):
		if not call.inputs.has(label.input):
			return false
		inputs[label.id] = call.inputs[label.input]
	_definition = definition
	message = call.get("message", "")
	_result_aware = call.get("resultAware", false)
	_question = question
	_focus = get_viewport().gui_get_focus_owner()
	_resume = resume
	_page = StagePage.new(_style, _assets, _book)
	if _definition.has("pageId"):
		_page.set_inputs(_definition.pageId, call.inputs)
		_page._local.messageId = call.get("messageInputId", "")
	_page.register_layout(_definition.get("layout", {}))
	_page.requested.connect(_answer)
	for layer: Dictionary in _definition.get("layers", []):
		var source := layer.merged({"text": inputs[layer.id], "fitCaption": true}, true) if inputs.has(layer.id) else layer
		_page.add_layer(source, "", true)
	add_child(_page)
	layout()
	show()
	var cancel := _page.available_button(_definition.get("cancelButtonAction", "confirmNo"))
	if cancel == null or _page.available_button(_definition.get("acceptButtonAction", "confirmYes")) == null or not _message_visible():
		discard()
		if not question:
			feedback.emit("确认页面的确定或取消按钮不可用，操作已取消。")
		return false
	active_changed.emit(true)
	cancel.grab_focus()
	return true


func set_paused(paused: bool) -> void:
	_paused = paused
	if _page != null:
		_page.set_reading("", paused)


func discard() -> void:
	hide()
	_resume = Callable()
	_focus = null
	message = ""
	_result_aware = false
	_question = false
	_definition = {}
	if _page != null:
		remove_child(_page)
		_page.queue_free()
		_page = null


func dismiss() -> void:
	if not visible:
		return
	var focus := _focus
	discard()
	active_changed.emit(false)
	if is_instance_valid(focus) and focus.is_visible_in_tree() and focus.focus_mode != FOCUS_NONE:
		focus.grab_focus()


func _answer(action: String) -> void:
	if not visible or _paused:
		return
	if action.begins_with("sound:"):
		sound.emit(action)
		return
	var result_actions: Dictionary = _definition.get("resultActions", DEFAULT_RESULTS)
	if not result_actions.has(action):
		return
	var result_id: String = result_actions[action]
	var accepted: bool = result_id == result_actions.get(_definition.get("acceptButtonAction", "confirmYes")) and _message_visible()
	var reply: Variant = result_id
	var sources: Dictionary = _definition.get("resultSources", {}).get(result_id, {})
	if not sources.is_empty():
		var local := _page._local.duplicate()
		local.planInputs = _definition.resultInputs[result_id]
		var tooltip: String = _page._inputs[_page._hovered].button.accessibility_name if not _page._hovered.is_empty() else ""
		var outputs: Variant = _page._context.evaluate_inputs(sources, tooltip, local)
		if outputs == null:
			feedback.emit("无法读取本次弹窗结果，请重新选择。")
			return
		reply = {"actionId": result_id, "outputs": outputs}
	var result_aware := _result_aware
	var question := _question
	var resume := _resume
	dismiss()
	if resume.is_valid():
		if question:
			resume.call(accepted)
		elif result_aware:
			resume.call(reply)
		elif accepted:
			resume.call()


func _move_focus(direction: int) -> void:
	var actions: Dictionary = _definition.get("resultActions", DEFAULT_RESULTS)
	var buttons: Array[Button] = []
	for item: Dictionary in _page._inputs.values():
		var button: Button = item.button
		if actions.has(item.layer.button.action) and button.is_visible_in_tree() and not button.disabled:
			buttons.append(button)
	if not buttons.is_empty():
		var index := buttons.find(get_viewport().gui_get_focus_owner())
		buttons[posmod(index + direction, buttons.size())].grab_focus()


func key_pressed(key: Key) -> bool:
	if _paused or not visible or _page == null:
		return true
	if key == KEY_ESCAPE:
		if _definition.escape:
			_answer(_definition.get("cancelButtonAction", "confirmNo"))
		return true
	if _page.shortcut(key):
		return true
	if key in [KEY_TAB, KEY_LEFT, KEY_RIGHT, KEY_UP, KEY_DOWN]:
		_move_focus(-1 if key in [KEY_LEFT, KEY_UP] else 1)
	elif key in [KEY_ENTER, KEY_KP_ENTER, KEY_SPACE]:
		var focused := get_viewport().gui_get_focus_owner()
		if focused is Button and _page.is_ancestor_of(focused) and not focused.disabled:
			_page.activate(focused.get_meta("component_id"))
	return true


func _input(event: InputEvent) -> void:
	if not is_visible_in_tree() or not event is InputEventMouseButton or event.button_index != MOUSE_BUTTON_RIGHT or not event.pressed:
		return
	get_viewport().set_input_as_handled()
	key_pressed(KEY_ESCAPE)


func _gui_input(event: InputEvent) -> void:
	if not event is InputEventMouseButton or event.button_index != MOUSE_BUTTON_LEFT or not event.pressed:
		return
	accept_event()
	if not _definition.backdrop or _paused:
		return
	if not _page.content_contains(_definition.content, get_global_transform() * event.position):
		_answer(_definition.get("cancelButtonAction", "confirmNo"))
