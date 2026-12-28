extends "stage_panel_page.gd"

const StoryState = preload("story_state.gd")
const QUESTIONS := {
	"resetPreferences": "恢复全部初始设置吗？",
	"quit": "确定要退出游戏吗？",
	"mainMenu": "返回标题将放弃未保存的进度，确定返回吗？",
}

var _state: StoryState
var _settings: Array[Dictionary] = []
var _confirmation: Dictionary
var _has_title: bool
var _audio: Node
var _voice_parts: Dictionary
var _pages := {}
var _playing := ""


func _init(style: StageStyle, assets: Assets, state: StoryState, book: Dictionary, audio: Node = null, definition: Dictionary = {}) -> void:
	var page: Dictionary = book.preferencesPage if definition.is_empty() else definition
	super(style, assets, page)
	_state = state
	_audio = audio
	_voice_parts = page.get("voiceParts", {})
	_confirmation = page.get("confirmation", {})
	_has_title = book.has("title")
	for layer: Dictionary in page.layers:
		var item := add_layer(layer, "", layer.kind == "button")
		if page.controls.has(layer.id):
			_add_control(item, page.controls[layer.id])


func set_reading(mode: String, locked: bool) -> void:
	if not _playing.is_empty() and is_instance_valid(_audio):
		_audio.pause_audition(locked)
	super(mode, locked)


func stop_sample() -> void:
	if not _playing.is_empty() and is_instance_valid(_audio):
		_audio.stop_audition()
	_playing = ""


func _exit_tree() -> void:
	stop_sample()
	super._exit_tree()


func _sample_ended() -> void:
	_playing = ""
	_update_bindings()


func control_for(identity: String) -> Control:
	for item in _settings:
		if item.slot.get("identity") == identity or item.slot.get("parameterId") == identity:
			return item.control
	return null


func _add_control(item: Dictionary, slot: Dictionary) -> void:
	var tile: Panel = item.node
	var layer: Dictionary = item.layer
	var control: Control
	if slot.has("options"):
		control = _choice(slot, layer)
	elif slot.has("range"):
		control = _slider(slot, item, tile)
	else:
		var toggle := CheckButton.new()
		toggle.text = slot.caption
		toggle.toggled.connect(_write.bind(item))
		control = toggle
	item.slot = slot
	item.control = control
	_settings.append(item)
	if slot.has("parameterId"):
		_parameters[slot.parameterId] = true
	control.set_meta("component_id", layer.id)
	control.set_meta("preference", slot.get("identity", slot.get("parameterId", "")))
	control.accessibility_name = slot.caption
	control.mouse_default_cursor_shape = CURSOR_POINTING_HAND
	if control is Button:
		control.add_theme_font_override("font", _assets.font(layer.style.get("fontAssetId", "")))
		control.add_theme_font_size_override("font_size", roundi(layer.style.fontSize))
		for state in ["font_color", "font_hover_color", "font_pressed_color", "font_focus_color"]:
			control.add_theme_color_override(state, StageStyle.paint(layer.style.textColor, _style.ink))
	tile.add_child(control)
	control.set_anchors_and_offsets_preset(PRESET_FULL_RECT)
	if control is HSlider:
		control.offset_top = item.get("title_height", 0.0)
		control.offset_right = -item.get("readout_width", 0.0)
		control.value_changed.connect(_slide.bind(item))
	elif control is OptionButton:
		control.item_selected.connect(_select.bind(item))


func _choice(slot: Dictionary, layer: Dictionary) -> OptionButton:
	var selector: Dictionary = slot.get("selector", {})
	var choice := OptionButton.new()
	choice.fit_to_longest_item = false
	choice.clip_text = true
	choice.alignment = TextEffects.alignment(layer.style.get("align", "center"))
	for option: Dictionary in slot.options:
		choice.add_item(option.label)
	if layer.has("assetId"):
		for state in ["normal", "hover", "pressed", "disabled"]:
			choice.add_theme_stylebox_override(state, StyleBoxEmpty.new())
	if selector.has("arrowId"):
		var arrow := _icon(selector.arrowId, Vector2i.ONE * maxi(1, roundi(layer.frame.height * 0.7)))
		if arrow != null:
			choice.add_theme_icon_override("arrow", arrow)
	var popup := choice.get_popup()
	popup.add_theme_font_override("font", _assets.font(layer.style.get("fontAssetId", "")))
	var pixels := roundi(selector.get("itemFontSize", layer.style.fontSize))
	popup.add_theme_font_size_override("font_size", pixels)
	popup.add_theme_constant_override("v_separation", maxi(0, roundi(selector.get("itemHeight", pixels + 8)) - pixels))
	popup.add_theme_color_override("font_color", StageStyle.paint(selector.get("itemTextColor"), StageStyle.BRIGHT))
	if selector.has("popupBackgroundId"):
		popup.add_theme_stylebox_override("panel", _surface(selector.popupBackgroundId, StageStyle.CHROME, size, "stretch", {}))
	var skin: Dictionary = selector.get("itemSkin", {})
	if skin.has("hover") or skin.has("idle"):
		popup.add_theme_stylebox_override("hover", _surface(skin.get("hover", skin.get("idle")), _style.accent, size, "stretch", {}))
	return choice


func _icon(asset_id: String, extent: Vector2i) -> Texture2D:
	var texture := _assets.image(asset_id)
	if texture == null or texture.get_size() == Vector2(extent):
		return texture
	var image := texture.get_image()
	if image == null or image.is_empty():
		return texture
	image.resize(clampi(extent.x, 1, 1024), clampi(extent.y, 1, 1024), Image.INTERPOLATE_BILINEAR)
	return ImageTexture.create_from_image(image)


func _slider(slot: Dictionary, item: Dictionary, tile: Panel) -> HSlider:
	var layer: Dictionary = item.layer
	var slider := HSlider.new()
	var skin: Dictionary = slot.slider
	slider.scrollable = false
	slider.step = 0.0
	slider.min_value = slot.travel.start
	slider.max_value = slot.travel.start + slot.travel.span
	if skin.get("reverse", false):
		slider.layout_direction = LAYOUT_DIRECTION_RTL
	var heading := 0.0
	if skin.get("showLabel", true):
		heading = minf(floorf(tile.size.y * 0.45), 32.0)
		var title := _label(tile, slot.caption, Rect2(0, 0, tile.size.x, heading), layer.style, true)
		_label_style(title, layer.style, mini(roundi(layer.style.fontSize), maxi(1, floori(heading * 0.75))), "idle")
		title.autowrap_mode = TextServer.AUTOWRAP_OFF
		title.ready.connect(_fit_caption.bind(title), CONNECT_ONE_SHOT)
		item.title_height = heading
	if skin.get("showPercentage", false):
		var width := floorf(tile.size.x * 0.25)
		item.readout_width = width + clampf(tile.size.x - width - 32.0, 0.0, 8.0)
		var label := _label(tile, "", Rect2(tile.size.x - width, heading, width, tile.size.y - heading), layer.style, true)
		_label_style(label, layer.style, maxi(1, floori(minf(layer.style.fontSize, width / 4.0))), "idle")
		item.readout = label
	var thumb := Vector2i(maxi(1, roundi(minf(tile.size.x, skin.get("thumbWidth", 26)))), maxi(1, roundi(minf(tile.size.y - heading, skin.get("thumbHeight", 26)))))
	var height := minf(thumb.y, skin.get("trackHeight", 12.0))
	var track := _surface(skin.get("trackId", ""), StageStyle.paint(skin.get("trackColor"), Color("515c60")), tile.size, "stretch", {})
	var fill := _surface(skin.get("fillId", ""), StageStyle.paint(skin.get("fillColor"), Color.TRANSPARENT if skin.has("trackId") else _style.accent), tile.size, "stretch", {})
	for surface: StyleBox in [track, fill]:
		surface.set_content_margin(SIDE_TOP, height * 0.5)
		surface.set_content_margin(SIDE_BOTTOM, height * 0.5)
	slider.add_theme_stylebox_override("slider", track)
	slider.add_theme_stylebox_override("grabber_area", fill)
	slider.add_theme_stylebox_override("grabber_area_highlight", fill)
	var handle: Dictionary = skin.get("thumb", {})
	var idle: Texture2D
	if handle.has("idle"):
		idle = _icon(handle.idle, thumb)
	else:
		var image := Image.create(mini(thumb.x, 1024), mini(thumb.y, 1024), false, Image.FORMAT_RGBA8)
		image.fill(StageStyle.paint(skin.get("thumbColor"), Color("eef1ef")))
		idle = ImageTexture.create_from_image(image)
	if idle != null:
		slider.add_theme_icon_override("grabber", idle)
		slider.add_theme_icon_override("grabber_highlight", _icon(handle.hover, thumb) if handle.has("hover") else idle)
		slider.add_theme_icon_override("grabber_disabled", _icon(handle.disabled, thumb) if handle.has("disabled") else idle)
		if handle.has("pressed"):
			var pressed := _icon(handle.pressed, thumb)
			var hover := slider.get_theme_icon("grabber_highlight")
			slider.drag_started.connect(slider.add_theme_icon_override.bind("grabber_highlight", pressed))
			slider.drag_ended.connect(slider.add_theme_icon_override.bind("grabber_highlight", hover).unbind(1))
	return slider


func _update_placement(item: Dictionary) -> void:
	super._update_placement(item)
	var part: Dictionary = _voice_parts.get(item.layer.id, {})
	if part.is_empty():
		return
	var page_index: int = _pages.get(part.owner, 0)
	if part.has("page") and part.page != page_index:
		item.origin.hide()
		if item.has("badge_origin"):
			item.badge_origin.hide()
	elif part.get("pageLabel", false) and item.has("label"):
		item.label.text = "%d / %d" % [page_index + 1, part.pages]


func _update_bindings() -> void:
	super._update_bindings()
	for item in _settings:
		_update_control(item)
	for item: Dictionary in _inputs.values():
		var data: Dictionary = item.layer.button
		var part: Dictionary = _voice_parts.get(item.layer.id, {})
		if not part.is_empty():
			var page_index: int = _pages.get(part.owner, 0)
			match data.action:
				"previousPage": item.button.disabled = item.button.disabled or page_index == 0
				"nextPage": item.button.disabled = item.button.disabled or page_index + 1 >= part.pages
				"voiceSample": item.bound.selected = _playing == item.layer.id
				"voiceSampleStop": item.button.disabled = item.button.disabled or _voice_parts.get(_playing, {}).get("owner") != part.owner
		elif data.has("preferenceWrite"):
			var target: Dictionary = data.preferenceWrite
			item.button.disabled = item.button.disabled or not _state.menu_preference_writable(target.identity)
			item.bound.selected = _state.read_menu_preference(target.identity) == target.value
		elif not _has_title and data.action == "mainMenu":
			item.button.disabled = true
		else:
			continue
		_refresh(item.layer.id)


func _update_control(item: Dictionary) -> void:
	var slot: Dictionary = item.slot
	var direct := slot.has("parameterId")
	var value: Variant = _state.variables.get(slot.parameterId) if direct else _state.read_menu_preference(slot.identity)
	var editable: bool = not paused and item.origin.visible and not slot.disabled and not slot.readOnly and item.bound.get("enabled", true)
	_display_control(item, value, editable and (direct or _state.menu_preference_writable(slot.identity)))


func _display_control(item: Dictionary, value: Variant, editable: bool) -> void:
	var slot: Dictionary = item.slot
	var control: Control = item.control
	control.focus_mode = FOCUS_ALL if editable else FOCUS_NONE
	control.modulate.a = 1.0 if editable else 0.55
	if control is HSlider:
		control.editable = editable and slot.travel.span > 0
		control.set_value_no_signal(control.max_value if slot.travel.instant and value == 0.0 else value)
		if item.has("readout"):
			item.readout.text = str(snappedf(float(value) * 100.0, 0.001)).trim_suffix(".0") + "%"
	elif control is OptionButton:
		control.disabled = not editable
		if not editable:
			control.get_popup().hide()
		control.select(-1)
		for index in slot.options.size():
			if slot.options[index].value == value:
				control.select(index)
				break
	else:
		control.disabled = not editable
		control.set_pressed_no_signal(value)


func _slide(value: float, item: Dictionary) -> void:
	var slot: Dictionary = item.slot
	var control: HSlider = item.control
	if value >= control.max_value:
		value = 0.0 if slot.travel.instant else slot.range.max
	else:
		value = clampf(control.min_value + snappedf(value - control.min_value, slot.range.step), control.min_value, slot.range.max)
	_write(value, item)


func _select(index: int, item: Dictionary) -> void:
	if index >= 0 and index < item.slot.options.size():
		_write(item.slot.options[index].value, item)


func _write(value: Variant, item: Dictionary) -> void:
	var slot: Dictionary = item.slot
	if paused or not is_visible_in_tree() or item.control.focus_mode == FOCUS_NONE or not item.control.is_visible_in_tree():
		return
	var problem := _state.write(slot.parameterId, value) if slot.has("parameterId") else _state.write_menu_preference(slot.identity, value)
	if not problem.is_empty():
		feedback.emit(problem)
	_update_control(item)


func _after_events(id: String, local: Dictionary) -> void:
	var data: Dictionary = _inputs[id].layer.button
	if _voice_parts.has(id) and data.action in ["voiceSample", "voiceSampleStop", "previousPage", "nextPage"]:
		if not _can_activate(id):
			return
		var part: Dictionary = _voice_parts[id]
		if data.action == "voiceSample":
			stop_sample()
			if is_instance_valid(_audio) and part.has("assetId") and _audio.audition(part.assetId, true, part.speakerId, _sample_ended):
				_playing = id
			else:
				feedback.emit("试听音频无法播放，请检查样音资源。")
		else:
			if _voice_parts.get(_playing, {}).get("owner") == part.owner:
				stop_sample()
			if data.action != "voiceSampleStop":
				var step := 1 if data.action == "nextPage" else -1
				_pages[part.owner] = clampi(_pages.get(part.owner, 0) + step, 0, part.pages - 1)
		_update_bindings()
		return
	if not data.has("preferenceWrite"):
		super._after_events(id, local)
		return
	if _can_activate(id):
		var target: Dictionary = data.preferenceWrite
		var problem := _state.write_menu_preference(target.identity, target.value)
		if not problem.is_empty():
			feedback.emit(problem)


func _dispatch(action: String) -> void:
	if paused or not is_visible_in_tree():
		return
	if action in ["return", "close", "preferences"]:
		closed.emit()
	elif action in ["voiceSettings", "staff"]:
		requested.emit(action)
	elif QUESTIONS.has(action):
		if _confirmation.is_empty() or not _context.confirm.is_valid():
			feedback.emit("确认页面不可用，操作已取消。")
			return
		var call_data := _confirmation.duplicate(true)
		call_data.message = QUESTIONS[action]
		call_data.inputs[call_data.input] = call_data.message
		_context.confirm.call(call_data, _confirmed.bind(action))


func _confirmed(action: String) -> void:
	if paused or not is_visible_in_tree():
		return
	match action:
		"quit": requested.emit("stop")
		"mainMenu": requested.emit("title")
		"resetPreferences":
			var problem := _state.reset_menu_preferences()
			if not problem.is_empty():
				feedback.emit(problem)


func key_pressed(key: Key, page_key := Callable()) -> bool:
	if paused or not is_visible_in_tree():
		return true
	var current := get_viewport().gui_get_focus_owner()
	if current is OptionButton and current.get_popup().visible:
		return false
	if current is HSlider and key in [KEY_LEFT, KEY_RIGHT, KEY_HOME, KEY_END]:
		for item in _settings:
			if current == item.control and current.editable:
				var sign := -1 if key == KEY_LEFT else 1
				if current.is_layout_rtl():
					sign *= -1
				if key in [KEY_HOME, KEY_END]:
					current.value = current.min_value if key == KEY_HOME else current.max_value
				else:
					current.value += sign * item.slot.range.step
				return true
	return super(key, page_key)
