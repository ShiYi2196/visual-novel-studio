extends Control

signal requested(action: String)
signal feedback(message: String)

const Assets = preload("stage_assets.gd")
const CornerBadge = preload("stage_corner_badge.gd")
const StageStyle = preload("stage_style.gd")
const UiContext = preload("stage_ui_context.gd")
const UiFrame = preload("stage_ui_frame.gd")
const UiLayout = preload("stage_ui_layout.gd")
const UiVideo = preload("stage_ui_video.gd")
const UiSpine = preload("stage_ui_spine.gd")
const UiAudio = preload("stage_ui_audio.gd")
const TextEffects = preload("stage_text_effects.gd")
const StoryRoute = preload("ui_story_route.gd")

var _assets: Assets
var _style: StageStyle
var _context: UiContext
var _local := {}
var panel_instance: UiContext.StoryState.PageInstance:
	get: return _local.get("panel")
var _panel_show: Array = []
var _items: Array[Dictionary] = []
var _videos: Array[UiVideo] = []
var _spines: Array[UiSpine] = []
var _audio_sources: UiAudio
var _media_paused := false
var _on_hud := false
var _media_owner: UiContext.StoryState.PageInstance
var _media_channel: UiContext.StoryState.PageProperties
var _pending_badges := {}
var _inputs: Dictionary = {}
var _faces: Dictionary = {}
var _tips: Array[Dictionary] = []
var _hovered := ""
var _pressed := ""
var _cancelled_press := ""
var _mode := ""
var _paused := false
var _parameters := {}
var _layouts: Array[UiLayout] = []
var _geometry := {}
var _uses_text_speed := false
var _text_speed: Variant


static func context_for(style: StageStyle) -> UiContext:
	if not style.has_meta(&"stage_ui_context"):
		style.set_meta(&"stage_ui_context", UiContext.new())
	return style.get_meta(&"stage_ui_context")


func _init(style: StageStyle, assets: Assets, data: Dictionary) -> void:
	_style = style
	_assets = assets
	_context = context_for(style)
	mouse_filter = MOUSE_FILTER_IGNORE
	texture_filter = TEXTURE_FILTER_LINEAR
	clip_contents = true
	size = Vector2(data.width, data.height)
	register_layout(data.get("layout", {}))


func register_layout(plan: Dictionary) -> void:
	if plan.is_empty():
		return
	var layout := UiLayout.new(plan, size)
	_layouts.append(layout)
	_geometry.merge(layout.nodes)
	for node: Dictionary in layout.nodes.values():
		for source: Dictionary in node.bindings.values():
			_track_source(source)


func set_inputs(page_id: String, values: Dictionary) -> void:
	_local.pageId = page_id
	_local.inputs = values.duplicate(true)
	if is_inside_tree():
		_update_bindings()


func _setup_panel(definition: Dictionary) -> void:
	process_mode = PROCESS_MODE_ALWAYS
	_local.panel = UiContext.StoryState.PageInstance.new(definition)
	set_inputs(panel_instance.id, definition.get("inputs", {}))
	panel_instance.changed.connect(_update_bindings)
	_panel_show = definition.get("onShow", [])
	_add_panel_background(definition)


func active_panel(include_paused: bool) -> UiContext.StoryState.PageInstance:
	if is_queued_for_deletion() or not is_visible_in_tree() or (_paused and not include_paused):
		return null
	return panel_instance


func panel_shown() -> void:
	if _panel_show.is_empty() or not _context.button_event.is_valid() or is_queued_for_deletion() or not is_visible_in_tree():
		return
	var entries := _panel_show
	_panel_show = []
	_context.button_event.call(panel_instance.id, entries, panel_instance)


func set_row(values: Dictionary) -> void:
	_local.row = values.duplicate()
	if is_inside_tree():
		_update_bindings()


func resize_canvas(area: Vector2) -> void:
	if size == area:
		return
	size = area
	for layout in _layouts:
		layout.resize_canvas(area)
	_update_bindings()


func _enter_tree() -> void:
	_context.changed.connect(_invalidate)
	_update_bindings()
	_bind_media()


func _bind_media() -> void:
	if not is_inside_tree():
		return
	var state := _context._state
	var page := _context.page_for(_local)
	if state == null or not _on_hud and page.id != _local.get("pageId"):
		return
	var channel := state.hud_properties if _on_hud else page.properties
	if _media_channel == channel:
		return
	_unbind_media()
	if _videos.is_empty() and _spines.is_empty() and channel.audio_sources.is_empty() and channel.motion == null:
		return
	_media_owner = null if _on_hud else page
	_media_channel = channel
	if channel.motion != null:
		channel.motion_changed.connect(_update_bindings)
		_update_bindings()
	reset_audio()
	for video in _videos:
		video.playback_event.connect(_media_event)
	for spine in _spines:
		spine.playback_event.connect(_media_event)
	if not channel.media_controls.is_empty() or not channel.audio_sources.is_empty():
		_media_channel.media_commands_ready.connect(_apply_media_commands)
		_apply_media_commands()


func reset_audio() -> void:
	if _audio_sources != null:
		_audio_sources.release()
		_audio_sources.queue_free()
		_audio_sources = null
	if _media_channel == null or _media_channel.audio_sources.is_empty() or not _context.audio is UiAudio.Audio:
		return
	_audio_sources = UiAudio.new()
	_audio_sources.failed.connect(feedback.emit)
	add_child(_audio_sources)
	_audio_sources.set_paused(_media_paused and not _on_hud)
	_audio_sources.setup(_context.audio, _media_channel.audio_sources)


func _ready() -> void:
	set_process(_uses_text_speed)


func _exit_tree() -> void:
	_context.changed.disconnect(_invalidate)
	_unbind_media()


func _unbind_media() -> void:
	if _media_channel == null:
		return
	if _media_channel.media_commands_ready.is_connected(_apply_media_commands):
		_media_channel.media_commands_ready.disconnect(_apply_media_commands)
	if _media_channel.motion_changed.is_connected(_update_bindings):
		_media_channel.motion_changed.disconnect(_update_bindings)
	for video in _videos:
		video.playback_event.disconnect(_media_event)
		video.discard_pending_event()
	for spine in _spines:
		spine.playback_event.disconnect(_media_event)
		spine.discard_pending_event()
	_media_channel = null
	_media_owner = null
	reset_audio()


func _owns_media() -> bool:
	return not is_queued_for_deletion() and _media_channel != null and (_on_hud or _media_owner == _context.page_for(_local))


func _apply_media_commands() -> void:
	if not _owns_media():
		return
	var commands := _media_channel.media_commands
	if _audio_sources != null:
		_audio_sources.apply_commands(commands)
	for video in _videos:
		video.apply_commands(commands)
	for spine in _spines:
		spine.apply_commands(commands)
	commands.clear()


func _media_active() -> bool:
	return is_visible_in_tree() and _owns_media()


func _media_event(handlers: Array, snapshot: Dictionary) -> void:
	if not _media_active():
		return
	var entries := []
	for handler in handlers:
		entries.append({"entry": handler, "inputs": snapshot})
	_run_events(entries, Callable(), {"mediaActive": _media_active})


func _invalidate(identity: String) -> void:
	if identity.is_empty() or _parameters.has(identity):
		_update_bindings()


func _process(_delta: float) -> void:
	if _text_speed != _context.preferences.get("textSpeed"):
		_update_bindings()


func _frame(frame: Dictionary, control: Control, fit_clip := false) -> UiFrame:
	var origin := UiFrame.new(frame, control, fit_clip)
	add_child(origin)
	return origin


func _surface(asset_id: String, fill: Color, area: Vector2, fit: String, borders: Dictionary, brightness := 1.0, fallback := "", texture: Texture2D = null) -> StyleBox:
	if texture == null and not asset_id.is_empty():
		texture = _assets.image(asset_id)
	if texture == null and not asset_id.is_empty() and not fallback.is_empty() and asset_id != fallback:
		texture = _assets.image(fallback)
	if texture == null:
		var solid := StyleBoxFlat.new()
		solid.bg_color = fill
		return solid
	var surface := StyleBoxTexture.new()
	surface.texture = texture
	surface.modulate_color = Color(brightness, brightness, brightness)
	var source := texture.get_size()
	var ratio := area / source
	match fit:
		"cover":
			var crop := area / maxf(ratio.x, ratio.y)
			surface.region_rect = Rect2((source - crop) * 0.5, crop)
		"contain":
			var margin := (source * minf(ratio.x, ratio.y) - area) * 0.5
			surface.expand_margin_left = margin.x
			surface.expand_margin_right = margin.x
			surface.expand_margin_top = margin.y
			surface.expand_margin_bottom = margin.y
		"nineSlice":
			var left := minf(borders.get("left", 12), source.x - 1.0)
			var top := minf(borders.get("top", 12), source.y - 1.0)
			var right := minf(borders.get("right", 12), source.x - left - 1.0)
			var bottom := minf(borders.get("bottom", 12), source.y - top - 1.0)
			var horizontal := minf(1.0, area.x / maxf(1.0, left + right))
			var vertical := minf(1.0, area.y / maxf(1.0, top + bottom))
			surface.texture_margin_left = floorf(left * horizontal)
			surface.texture_margin_right = floorf(right * horizontal)
			surface.texture_margin_top = floorf(top * vertical)
			surface.texture_margin_bottom = floorf(bottom * vertical)
	for side in [SIDE_LEFT, SIDE_TOP, SIDE_RIGHT, SIDE_BOTTOM]:
		surface.set_content_margin(side, 0.0)
	return surface


func _label_style(label: Label, style: Dictionary, pixels: int, state: String) -> void:
	var ink := StageStyle.paint(style.get("textColor"), _style.ink)
	var text_state := "hover" if state == "pressed" else state
	label.add_theme_color_override("font_color", StageStyle.paint(style.get(text_state + "TextColor"), ink))
	label.add_theme_font_size_override("font_size", clampi(pixels, 1, 2048))
	TextEffects.new(style).apply_to(label)
	label.horizontal_alignment = TextEffects.alignment(style.get("align", "left"))


func _label(parent: Control, text: String, rect: Rect2, style: Dictionary, centered: bool) -> Label:
	var label := Label.new()
	label.mouse_filter = MOUSE_FILTER_IGNORE
	label.clip_text = true
	label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	label.vertical_alignment = VERTICAL_ALIGNMENT_CENTER if centered else VERTICAL_ALIGNMENT_TOP
	label.add_theme_font_override("font", _assets.font(style.get("fontAssetId", "")))
	label.position = rect.position
	label.size = rect.size
	label.text = text
	parent.add_child(label)
	return label


# clip_text 以完整行计算可见行数。固定框连一行也放不下时，只收紧行框，保留字号、换行宽度和省略号。
func _fit_first_line(label: Label, style: Dictionary, height: float) -> void:
	var font := _assets.font(style.get("fontAssetId", ""))
	var pixels := label.get_theme_font_size("font_size")
	var excess := ceili(font.get_height(pixels)) - maxi(1, floori(height))
	var current := label.get_theme_font("font")
	if excess <= 0:
		if current != font:
			label.add_theme_font_override("font", font)
		return
	var top := ceili(excess * 0.5) if label.vertical_alignment == VERTICAL_ALIGNMENT_CENTER else 0
	var bottom := mini(excess - top, floori(font.get_descent(pixels)))
	if current is FontVariation and current.base_font == font and current.spacing_top == bottom - excess and current.spacing_bottom == -bottom:
		return
	var compact := FontVariation.new()
	compact.base_font = font
	compact.spacing_top = bottom - excess
	compact.spacing_bottom = -bottom
	label.add_theme_font_override("font", compact)


static func _fit_caption(label: Label) -> void:
	if label.autowrap_mode == TextServer.AUTOWRAP_OFF:
		var font := label.get_theme_font("font")
		var points := label.get_theme_font_size("font_size")
		var minimum := 1
		while minimum < points:
			var current := ceili((minimum + points) * 0.5)
			if font.get_height(current) <= label.size.y and font.get_string_size(label.text, HORIZONTAL_ALIGNMENT_LEFT, -1, current).x <= label.size.x:
				minimum = current
			else:
				points = current - 1
		label.add_theme_font_size_override("font_size", minimum)
		return
	if label.get_line_height() <= label.size.y and label.get_line_count() <= label.get_visible_line_count():
		return
	var high := label.get_theme_font_size("font_size")
	var low := 1
	while low < high:
		var trial := ceili((high + low) * 0.5)
		label.add_theme_font_size_override("font_size", trial)
		if label.get_line_height() <= label.size.y and label.get_line_count() <= label.get_visible_line_count():
			low = trial
		else:
			high = trial - 1
	label.add_theme_font_size_override("font_size", low)


func _add_panel_background(definition: Dictionary) -> void:
	var paper := ColorRect.new()
	paper.color = StageStyle.paint(definition.get("background"), _style.paper)
	paper.modulate.a = definition.get("backgroundOpacity", 1.0)
	paper.mouse_filter = MOUSE_FILTER_IGNORE
	add_child(paper)
	move_child(paper, 0)
	paper.set_anchors_and_offsets_preset(PRESET_FULL_RECT)
	if definition.has("backgroundId"):
		var image := Panel.new()
		image.mouse_filter = MOUSE_FILTER_IGNORE
		image.add_theme_stylebox_override("panel", _surface(definition.backgroundId, Color.TRANSPARENT, size, "cover", {}))
		paper.add_child(image)
		image.set_anchors_and_offsets_preset(PRESET_FULL_RECT)


func _tile(layer: Dictionary) -> Dictionary:
	var tile := Panel.new()
	tile.mouse_filter = MOUSE_FILTER_IGNORE
	tile.add_theme_stylebox_override("panel", StyleBoxEmpty.new())
	return _track(layer, tile, _frame(layer.frame, tile))


func _caption(tile: Panel, layer: Dictionary, text: String, centered := false) -> Label:
	var inset: Dictionary = layer.get("inset", {})
	var padding := Vector2(inset.get("x", 0), inset.get("y", 0))
	var area := Rect2(padding, (tile.size - padding * 2.0).max(Vector2.ONE))
	return _label(tile, text, area, layer.style, centered or not inset.is_empty() and not layer.get("prompt", false))


func _track_source(source: Dictionary) -> void:
	for identity: String in source.get("parameters", []):
		_parameters[identity] = true
	_uses_text_speed = _uses_text_speed or source.get("usesTextSpeed", false)


func _track(layer: Dictionary, node: Control, origin: UiFrame) -> Dictionary:
	var item := {"layer": layer, "node": node, "origin": origin, "bound": {}, "state": "", "surfaces": {}}
	for source: Dictionary in layer.get("bindings", {}).values():
		_track_source(source)
	for gate: Dictionary in layer.get("gates", []):
		_track_source(gate)
	for source: Dictionary in layer.get("opacity", []):
		if source.has("parameterId"):
			_parameters[source.parameterId] = true
		elif source.has("source"):
			_track_source(source.source)
	if layer.frame.has("layoutId"):
		item.layout_id = layer.frame.layoutId
		item.area = node.size
	_items.append(item)
	if _pending_badges.has(layer.id):
		move_child(_pending_badges[layer.id], -1)
		_pending_badges.erase(layer.id)
	return item


func mount_layer(layer: Dictionary, content: Control) -> void:
	var slot := _tile(layer)
	slot.content = content
	content.size = slot.node.size
	slot.node.add_child(content)


func _resized_item(item: Dictionary) -> void:
	item.state = ""
	item.surfaces.clear()
	for field in ["face", "button", "content"]:
		if item.has(field):
			item[field].size = item.node.size
	if item.has("label"):
		var label: Label = item.label
		label.size = (item.node.size - label.position * 2.0).max(Vector2.ONE)


static func _can_scroll(bar: ScrollBar, distance: float) -> bool:
	return (distance < 0.0 and bar.value > bar.min_value) or (distance > 0.0 and bar.value + bar.page < bar.max_value)


func scroll_at(event: InputEventMouseButton) -> bool:
	if _paused or _layouts.is_empty() or not is_visible_in_tree():
		return false
	var horizontal := event.shift_pressed or event.button_index in [MOUSE_BUTTON_WHEEL_LEFT, MOUSE_BUTTON_WHEEL_RIGHT]
	var direction := -1.0 if event.button_index in [MOUSE_BUTTON_WHEEL_LEFT, MOUSE_BUTTON_WHEEL_UP] else 1.0
	var distance := direction * 40.0 * (event.factor if event.factor > 0.0 else 1.0)
	var point := get_global_transform_with_canvas().affine_inverse() * event.position
	var delta := Vector2(distance, 0.0) if horizontal else Vector2(0.0, distance)
	var hovered := get_viewport().gui_get_hovered_control()
	while hovered != null and is_ancestor_of(hovered):
		if hovered is ScrollContainer and _can_scroll(hovered.get_h_scroll_bar() if horizontal else hovered.get_v_scroll_bar(), distance):
			return false
		if hovered is RichTextLabel and not horizontal and _can_scroll(hovered.get_v_scroll_bar(), distance):
			return false
		hovered = hovered.get_parent_control()
	for layout in _layouts:
		if layout.scroll_at(point, delta):
			_update_bindings()
			return true
	return false


func has_buttons() -> bool:
	return not _inputs.is_empty()


static func shortcut_name(key: Key) -> String:
	match key:
		KEY_ENTER, KEY_KP_ENTER: return "RETURN"
		KEY_ESCAPE: return "ESCAPE"
		KEY_SPACE: return "SPACE"
		KEY_UP: return "UP"
		KEY_DOWN: return "DOWN"
		KEY_LEFT: return "LEFT"
		KEY_RIGHT: return "RIGHT"
	return OS.get_keycode_string(key).to_upper()


func shortcut(key: Key) -> bool:
	if _paused or not is_visible_in_tree():
		return false
	var letter := shortcut_name(key)
	for id: String in _inputs:
		var item: Dictionary = _inputs[id]
		var data: Dictionary = item.layer.button
		if data.get("shortcut") == letter and data.action != "unsupported" and item.button.is_visible_in_tree() and not item.button.disabled:
			activate(id)
			return true
	return false


func activate_first(action: String) -> bool:
	var button := available_button(action)
	if button == null:
		return false
	activate(button.get_meta("component_id"))
	return true


func available_button(action: String) -> Button:
	for item: Dictionary in _inputs.values():
		if item.layer.button.action == action and item.button.is_visible_in_tree() and not item.button.disabled:
			return item.button
	return null


func content_contains(ids: Array, point: Vector2) -> bool:
	for item: Dictionary in _items:
		var node: Control = item.node
		if item.layer.id in ids and node.is_visible_in_tree() and item.origin.contains(point):
			return true
	return false


func _mount_media(item: Dictionary) -> void:
	var layer: Dictionary = item.layer
	var tile: Panel = item.node
	if layer.kind == "spine":
		var spine := UiSpine.new()
		spine.mouse_filter = MOUSE_FILTER_IGNORE
		spine.size = tile.size
		spine.failed.connect(feedback.emit)
		tile.add_child(spine)
		spine.configure(layer, _assets.page_spines, _assets.spine_sources)
		item.content = spine
		_spines.append(spine)
	else:
		var video := UiVideo.new(_assets, layer)
		_videos.append(video)
		video.failed.connect(feedback.emit)
		tile.add_child(video)
		video.set_anchors_and_offsets_preset(PRESET_FULL_RECT)
		if item.bound.has("video"):
			video.set_asset(str(item.bound.video), str(layer.get("videoFallbackId", "")))
		item.content = video


func add_layer(layer: Dictionary, prompt := "", focusable := false) -> Dictionary:
	if layer.get("thumbnail", false):
		layer = layer.duplicate()
	var item := _tile(layer)
	var tile: Panel = item.node
	var kind: String = layer.get("kind", "text")
	var binding: String = layer.get("binding", "")
	var input_id: String = layer.get("owner", layer.get("id", ""))
	if layer.has("states") or layer.has("owner") or kind == "button":
		_faces.get_or_add(input_id, []).append(item)
	if kind in ["spine", "video"]:
		_mount_media(item)
	elif kind == "progress" or kind == "image" and layer.get("tableRepeat", {}).has("fieldId") or layer.has("assetId") or layer.has("states") or layer.get("thumbnail", false) or layer.get("bindings", {}).has("image"):
		var face := Panel.new()
		face.mouse_filter = MOUSE_FILTER_IGNORE
		face.size = tile.size
		tile.add_child(face)
		item.face = face
	if kind == "button":
		_add_button(item, focusable)
	elif kind == "text" and (binding != "dialogue" or layer.get("prompt", false)):
		var caption: String = prompt if layer.get("prompt", false) else layer.get("text", "")
		item.label = _caption(tile, layer, caption, focusable or binding == "tooltip")
		if binding == "tooltip" or layer.get("bindings", {}).get("text", {}).get("usesTooltip", false):
			_tips.append(item)
			if binding == "tooltip":
				tile.hide()
	if layer.has("badge"):
		var badge := CornerBadge.new(layer.badge, _assets)
		item.badge = badge
		if layer.badge.has("after"):
			item.badge_origin = _frame(layer.frame, badge)
			_pending_badges[layer.badge.after] = item.badge_origin
		else:
			tile.add_child(badge)
			badge.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	return item


func _add_button(item: Dictionary, focusable: bool) -> void:
	var layer: Dictionary = item.layer
	var data: Dictionary = layer.button
	var button := UiFrame.FrameButton.new()
	button.set_meta("action", data.action)
	button.set_meta("component_id", layer.id)
	button.size = item.node.size
	button.focus_mode = FOCUS_ALL if focusable else FOCUS_NONE
	button.mouse_default_cursor_shape = CURSOR_POINTING_HAND
	for state in ["normal", "hover", "pressed", "hover_pressed", "disabled", "focus"]:
		button.add_theme_stylebox_override(state, StyleBoxEmpty.new())
	if focusable:
		var focus := StyleBoxFlat.new()
		focus.draw_center = false
		focus.set_border_width_all(2)
		focus.border_color = _style.accent
		button.add_theme_stylebox_override("focus", focus)
	item.node.add_child(button)
	if not data.get("hideText", false):
		item.label = _caption(item.node, layer, layer.get("text", ""), true)
	item.button = button
	_inputs[layer.id] = item
	# 翻页会复用按钮，信号触发时才读取当前行的稳定 ID。
	button.mouse_entered.connect(func() -> void: _hover(layer.id, true))
	button.mouse_exited.connect(func() -> void: _hover(layer.id, false))
	button.button_down.connect(func() -> void: _press(layer.id, true))
	button.button_up.connect(func() -> void: _press(layer.id, false))
	button.pressed.connect(func() -> void: _clicked(layer.id))


func _button_visible(data: Dictionary) -> bool:
	return not _context.release or data.action != "unsupported"


func _update_placement(item: Dictionary) -> void:
	var layer: Dictionary = item.layer
	var input_id: String = layer.get("actionOwner", layer.get("owner", layer.get("id", "")))
	var shown := _button_visible(_inputs[input_id].layer.button) if _inputs.has(input_id) else not (_context.release and layer.has("actionOwner"))
	for gate: Dictionary in layer.get("gates", []):
		if _context.read(gate, "", _local) != true:
			shown = false
			break
	var alpha := float(layer.get("style", {}).get("opacity", 1.0))
	for source: Dictionary in layer.get("opacity", []):
		var factor: Variant = _context.preferences.get("dialogueOpacity", 1.0)
		if source.has("source"):
			factor = _context.read(source.source, "", _local)
		elif source.has("parameterId"):
			var value: Variant = _context.variables.get(source.parameterId, source.get("initial", 1.0))
			factor = float(value) * source.factor if value is int or value is float else 1.0
		if factor is float or factor is int:
			alpha *= clampf(factor, 0.0, 1.0)
	item.node.modulate.a = alpha
	if item.has("layout_id"):
		shown = item.origin.place(_geometry.get(item.layout_id, {})) and shown
		if item.origin.moved and item.has("button") and _pressed == item.layer.id:
			_cancelled_press = _pressed
			item.button.disabled = true
			_pressed = ""
		if is_inside_tree() and item.area != item.node.size:
			item.area = item.node.size
			_resized_item(item)
	item.origin.visible = shown and alpha > 0.0 and not item.get("table_hidden", false)
	if item.has("badge_origin"):
		item.badge.modulate.a = alpha
		item.badge_origin.visible = item.origin.visible
		if item.has("layout_id"):
			item.badge_origin.place(_geometry.get(item.layout_id, {}))


func _update_bindings() -> void:
	_text_speed = _context.preferences.get("textSpeed")
	for layout in _layouts:
		layout.update(_context, _local)
	for item: Dictionary in _items:
		_update_placement(item)
		var values := {}
		var bindings: Dictionary = item.layer.get("bindings", {})
		for key: String in bindings:
			values[key] = _context.read(bindings[key], "", _local)
		if item.layer.has("tableRow") and item.layer.tableRepeat.has("fieldId"):
			var key := "image" if item.layer.kind == "image" else "text"
			values[key] = _context._state.tables.display(item.layer.tableRow, item.layer.tableRepeat.fieldId)
		if item.has("table_text"):
			values.text = item.table_text
		if item.get("table_disabled", false):
			values.enabled = false
		if item.get("content") is UiVideo and values.has("video"):
			var video: UiVideo = item.content
			video.set_asset(str(values.video), str(item.layer.get("videoFallbackId", "")))
		if item.layer.get("style", {}).get("playerOpacity", false):
			values.paperOpacity = _context.dialogue_opacity * clampf(_context.preferences.get("dialogueOpacity", 1.0), 0.0, 1.0)
		if item.bound != values:
			item.bound = values
			item.state = ""
			item.surfaces.clear()
		if item.has("button"):
			var data: Dictionary = item.layer.button
			var button: Button = item.button
			button.disabled = _paused or not item.origin.visible or data.get("disabled", false) or not values.get("enabled", true)
			button.accessibility_name = values.get("tooltip", data.get("tooltip", ""))
			button.tooltip_text = button.accessibility_name if _tips.is_empty() else ""
			if button.disabled:
				if button.has_focus():
					button.release_focus()
				if _hovered == item.layer.id:
					_hovered = ""
				if _pressed == item.layer.id:
					_cancelled_press = _pressed
					_pressed = ""
		if item.node is Panel:
			var input_id: String = item.layer.get("owner", item.layer.get("id", ""))
			if not _inputs.has(input_id):
				_paint(item, "idle")
	for id: String in _inputs:
		_refresh(id)
	_update_tips()


func _paint(item: Dictionary, state: String) -> void:
	if item.layer.get("thumbnail", false) and item.get("texture") != item.layer.get("runtimeTexture"):
		item.texture = item.layer.get("runtimeTexture")
		item.surfaces.clear()
		item.state = ""
	if item.state == state:
		return
	item.state = state
	var layer: Dictionary = item.layer
	var style: Dictionary = layer.style.merged(item.bound, true)
	var tile: Panel = item.node
	var background := StageStyle.paint(style.get("background"), Color.TRANSPARENT)
	if state in ["selected", "pressed"]:
		background = StageStyle.paint(style.get("hoverBackground"), background)
	background = StageStyle.paint(style.get(state + "Background"), background)
	background.a *= style.get("paperOpacity", 1.0)
	var fill := StyleBoxFlat.new()
	fill.bg_color = background
	var limit := floori(minf(tile.size.x, tile.size.y) / 2.0)
	fill.set_corner_radius_all(clampi(roundi(style.get("radius", 0)), 0, limit))
	fill.set_border_width_all(clampi(roundi(style.get("borderWidth", 0)), 0, limit))
	fill.border_color = StageStyle.paint(style.get("borderColor"), Color.BLACK)
	tile.add_theme_stylebox_override("panel", fill)
	if item.has("face"):
		if layer.get("kind") == "progress":
			var progress := StyleBoxFlat.new()
			progress.bg_color = StageStyle.paint(style.get("selectedBackground"), _style.accent)
			progress.set_corner_radius_all(fill.corner_radius_top_left)
			var ratio := clampf(style.get("value", layer.get("value", 0)), 0.0, 1.0)
			item.face.size.x = tile.size.x * ratio
			item.face.visible = ratio > 0.0
			item.face.add_theme_stylebox_override("panel", progress)
		else:
			if not item.surfaces.has(state):
				item.surfaces[state] = _image_surface(layer, style, state, tile.size)
			item.face.add_theme_stylebox_override("panel", item.surfaces[state])
	if item.has("label"):
		var label: Label = item.label
		if item.bound.has("text"):
			label.text = str(item.bound.text)
		_label_style(label, style, roundi(style.get("fontSize", 28)), state)
		if label.clip_text and not item.get("growing", false) and not layer.get("fitCaption", false):
			_fit_first_line(label, style, label.size.y)
		if layer.get("fitCaption", false) and not label.text.is_empty():
			if layer.has("inset"):
				label.autowrap_mode = TextServer.AUTOWRAP_OFF
			if label.is_inside_tree():
				_fit_caption(label)
			else:
				var fit := _fit_caption.bind(label)
				if not label.ready.is_connected(fit):
					label.ready.connect(fit, CONNECT_ONE_SHOT)


func _image_surface(layer: Dictionary, style: Dictionary, state: String, area: Vector2, fill := Color.TRANSPARENT) -> StyleBox:
	var states: Dictionary = layer.get("states", layer.get("skin", {}))
	var idle: String = style.get("image", style.get("idleImage", layer.get("assetId", states.get("idle", ""))))
	if idle.is_empty() and layer.get("bindings", {}).get("image", {}).get("fallbackImage", false):
		idle = layer.get("assetId", "")
	var image := idle
	if state in ["hover", "pressed", "selected"]:
		image = style.get("hoverImage", states.get("hover", idle))
	if state != "idle":
		image = style.get(state + "Image", states.get(state, image))
	if image.is_empty():
		image = idle
	var brightness: float = layer.get("brightness", states.get("brightness", {})).get(state, 1.0)
	var fallback: String = states.get(state, layer.get("assetId", states.get("idle", "")))
	return _surface(image, fill, area, style.get("imageFit", states.get("fit", "stretch")), layer.get("borders", states.get("borders", {})), brightness, fallback, layer.get("runtimeTexture"))


func _refresh(id: String) -> void:
	var item: Dictionary = _inputs[id]
	var state := "idle"
	if item.button.disabled:
		state = "disabled"
	elif _pressed == id and (_hovered == id or item.button.has_focus()):
		state = "pressed"
	elif _hovered == id:
		state = "hover"
	elif item.bound.get("selected", _mode == item.layer.button.action):
		state = "selected"
	for face: Dictionary in _faces.get(id, []):
		_paint(face, state)


func _update_tips() -> void:
	var tooltip: String = _inputs[_hovered].button.accessibility_name if not _hovered.is_empty() else ""
	for item: Dictionary in _tips:
		var source: Dictionary = item.layer.get("bindings", {}).get("text", {})
		item.label.text = tooltip if source.is_empty() else str(_context.read(source, tooltip, _local))
		if item.layer.get("binding") == "tooltip":
			item.node.visible = not tooltip.is_empty()


func _button_event(id: String, trigger: String) -> bool:
	if not _can_activate(id):
		return false
	var triggers: Dictionary = _inputs[id].layer.button.get("triggers", {})
	var events: Array = triggers.get("handlers", {}).get(trigger, [])
	if events.is_empty():
		return true
	events = StoryRoute.row_events(events, _inputs[id].layer)
	if not _context.button_event.is_valid() or not _context.button_event.call(triggers.pageId, events, panel_instance):
		return false
	return _can_activate(id)


func _hover(id: String, entered: bool) -> void:
	var item: Dictionary = _inputs[id]
	if entered:
		if _hovered == id or not _can_activate(id):
			return
		var previous := _hovered
		_hovered = id
		if not previous.is_empty() and previous != id:
			_refresh(previous)
			_button_event(previous, "unhover")
		if item.layer.button.has("hoverSoundId"):
			requested.emit("sound:" + item.layer.button.hoverSoundId)
	elif _hovered == id:
		_hovered = ""
	else:
		return
	_update_tips()
	_refresh(id)
	_button_event(id, "hover" if entered else "unhover")


func _press(id: String, down: bool) -> void:
	if down:
		if _pressed == id or not _can_activate(id):
			return
		_cancelled_press = ""
	elif _pressed != id:
		return
	_pressed = id if down else ""
	_refresh(id)
	if not _button_event(id, "press" if down else "release"):
		_cancelled_press = id


func _can_activate(id: String) -> bool:
	if _paused or not _inputs.has(id) or not is_visible_in_tree():
		return false
	var button: Button = _inputs[id].button
	return not button.disabled and button.is_visible_in_tree()


func activate(id: String) -> void:
	if not _can_activate(id) or not _pressed.is_empty():
		return
	_press(id, true)
	_clicked(id)


func _clicked(id: String) -> void:
	if _pressed == id:
		_press(id, false)
	if _cancelled_press == id or not _can_activate(id):
		return
	var item: Dictionary = _inputs[id]
	var data: Dictionary = item.layer.button
	if data.action == "unsupported":
		if not _context.release:
			feedback.emit("Godot 试玩暂不支持「%s」" % item.button.accessibility_name)
		return
	if data.has("clickSoundId"):
		requested.emit("sound:" + data.clickSoundId)
	var local := {}
	if data.has("clickPlan"):
		local = _local.duplicate(true)
		local.tooltip = _inputs[_hovered].button.accessibility_name if not _hovered.is_empty() else ""
		local.choices = []
	if data.has("beforeConfirmation") and not _run_events(data.beforeConfirmation, _after_prefix.bind(id, local), _origin(id, local, "beforeConfirmation")):
		return
	_after_prefix(id, local)


func _after_prefix(id: String, local: Dictionary) -> void:
	if not _inputs.has(id):
		return
	var data: Dictionary = _inputs[id].layer.button
	if data.has("confirmation"):
		if _context.confirm.is_valid():
			_context.confirm.call(data.confirmation, _perform.bind(id, local))
		else:
			feedback.emit("确认页面尚未就绪，操作已取消。")
		return
	_perform(id, local)


func _perform(id: String, local: Dictionary) -> void:
	if not _can_activate(id):
		return
	var data: Dictionary = _inputs[id].layer.button
	if data.has("events") and not _run_events(data.events, _after_events.bind(id, local), _origin(id, local, "events")):
		return
	_after_events(id, local)


func _after_events(id: String, local: Dictionary) -> void:
	var data: Dictionary = _inputs[id].layer.button
	if data.has("clickPlan"):
		_run_steps(id, local, [StoryRoute.plan_frame(data.clickPlan)])
		return
	if data.action != "blueprint":
		_dispatch_button(data)


func _dispatch_button(data: Dictionary) -> void:
	if data.action == "start" and data.has("newGame"):
		var index: Variant = data.newGame
		if not (index is int or index is float) or not is_finite(index) or index < 0 or index != int(index):
			feedback.emit("新游戏入口无效，已取消本次操作。")
			return
		_dispatch("start:%d" % int(index))
	else:
		_dispatch(data.action)


func _begin_dialog(id: String, local: Dictionary, frames: Array, step: Dictionary) -> void:
	if not _context.confirm.is_valid():
		feedback.emit("确认页面尚未就绪，操作已取消。")
		return
	var values: Variant = _context.evaluate_inputs(step.inputs, local.tooltip, local)
	if values == null:
		feedback.emit("无法读取本次弹窗输入，操作已取消。")
		return
	var call_data: Dictionary = step.confirmation.duplicate(true)
	call_data.inputs.merge(values, true)
	if call_data.has("messageInputId"):
		call_data.message = call_data.inputs[call_data.messageInputId]
	call_data.resultAware = true
	_context.confirm.call(call_data, _resume_dialog.bind(id, local, frames, step))


func _resume_dialog(reply: Variant, id: String, local: Dictionary, frames: Array, step: Dictionary) -> void:
	if _can_activate(id) and StoryRoute.select(frames, step, reply):
		local.choices.append(reply)
		_run_steps(id, local, frames)


func _origin(id: String, local: Dictionary, phase: String, step: String = "") -> Dictionary:
	return {}


func _write_parameter(identity: String, value: Variant) -> bool:
	if not _context.write_parameter.is_valid():
		feedback.emit("无法写入作品参数，操作已取消。")
		return false
	return _context.write_parameter.call(identity, value, panel_instance)


func _run_steps(id: String, local: Dictionary, frames: Array) -> void:
	while not frames.is_empty():
		if not _can_activate(id) or is_queued_for_deletion():
			return
		var frame: Dictionary = frames.back()
		local.stepOutputs = frame.outputs
		local.planInputs = frame.inputs
		if frame.has("capture"):
			var returned: Variant = frame.capture.get("outputs")
			if not StoryRoute.remember_event(frame, frame.steps[frame.cursor - 1], returned):
				feedback.emit("本次蓝图返回的结果无效，操作已取消。")
				return
			frame.erase("capture")
			local.choices.append(returned)
		if frame.cursor >= frame.steps.size():
			frames.pop_back()
			if frame.has("returns"):
				var outputs: Variant = _context.evaluate_inputs(frame.returns, local.tooltip, local)
				if outputs == null:
					feedback.emit("无法读取本次点击操作的输出，操作已取消。")
					return
				if not frames.is_empty():
					frames.back().outputs[frame.stepId] = outputs
					local.choices.append(outputs)
			continue
		var step: Dictionary = frame.steps[frame.cursor]
		frame.cursor += 1
		match step.kind:
			"setVariable":
				var value: Variant = _context.evaluate(step.value, local.tooltip, local)
				if not StoryRoute.remember_write(frames, step, value):
					feedback.emit("无法写入作品参数，操作已取消。")
					return
				if not _write_parameter(step.variableId, value):
					return
				local.choices.append(value)
			"sound":
				var sound: Variant = _context.evaluate(step.asset, local.tooltip, local)
				if not sound is String or sound not in step.assetIds:
					feedback.emit("无法取得指定音效，操作已取消。")
					return
				requested.emit("sound:" + sound)
			"story":
				_run_events([], Callable(), _origin(id, local, "steps", step.id))
				return
			"dialog":
				_begin_dialog(id, local, frames, step)
				return
			"plan":
				var arguments: Variant = _context.evaluate_inputs(step.inputs, local.tooltip, local)
				if arguments == null:
					feedback.emit("无法读取本次步骤预设的输入，操作已取消。")
					return
				local.choices.append(arguments)
				frames.append(StoryRoute.plan_frame(step.plan, arguments, step.id))
			"events":
				var entries: Array = []
				for event: Dictionary in step.events:
					var entry := {"entry": event.entry}
					if event.has("inputs"):
						var values: Variant = _context.evaluate_inputs(event.inputs, local.tooltip, local)
						if values == null:
							feedback.emit("无法读取本次蓝图输入，操作已取消。")
							return
						entry.inputs = values
					if step.has("outputTypes"):
						frame.capture = {}
						entry.capture = frame.capture
					entries.append(entry)
				if not _run_events(entries, _run_steps.bind(id, local, frames), _origin(id, local, "steps", step.id)):
					return
			"condition":
				var selected: Variant = _context.evaluate(step.value, local.tooltip, local)
				if not selected is bool:
					feedback.emit("无法读取点击条件，操作已取消。")
					return
				if not StoryRoute.select(frames, step, selected):
					return
				local.choices.append(selected)
			"builtin":
				_dispatch_button(step)
				if step.action == "start":
					return
			_:
				return


func _run_events(entries: Array, continuation: Callable, origin: Dictionary = {}) -> bool:
	if not _context.dispatch.is_valid():
		feedback.emit("当前界面事件尚未就绪。")
		return false
	if _on_hud:
		return _context.dispatch.call(entries, continuation, {"hud": true})
	if panel_instance != null:
		return _context.dispatch.call(entries, continuation, origin.merged({"panel": panel_instance}))
	if not origin.is_empty():
		return _context.dispatch.call(entries, continuation, origin)
	return _context.dispatch.call(entries, continuation)


func _dispatch(action: String) -> void:
	requested.emit(action)


func pause_media(paused: bool) -> void:
	_media_paused = paused
	if _audio_sources != null and not _on_hud:
		_audio_sources.set_paused(paused)
	var playback_mode := PROCESS_MODE_ALWAYS if panel_instance != null else PROCESS_MODE_PAUSABLE
	for video in _videos:
		video.process_mode = playback_mode
		video.set_paused(paused)
	for spine in _spines:
		spine.process_mode = PROCESS_MODE_DISABLED if paused else playback_mode


func set_reading(mode: String, paused: bool) -> void:
	if panel_instance != null:
		pause_media(paused)
	if mode == _mode and paused == _paused:
		return
	_mode = mode
	_paused = paused
	if paused:
		reset_hover()
	_update_bindings()


func reset_hover() -> void:
	var pressed := _pressed
	var hovered := _hovered
	if not pressed.is_empty():
		_cancelled_press = pressed
	_pressed = ""
	_hovered = ""
	if not hovered.is_empty():
		_update_tips()
		_refresh(hovered)
	if pressed != hovered and not pressed.is_empty():
		_refresh(pressed)
