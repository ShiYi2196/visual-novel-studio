extends Panel

signal closed
signal requested(action: String)
signal feedback(message: String)

const StageStyle = preload("stage_style.gd")
const Assets = preload("stage_assets.gd")
const RecordPage = preload("stage_record_page.gd")
const AudioCollection = preload("stage_audio_collection.gd")
const PAGE_SIZE := 8
const CANVAS := Vector2(1120, 630)

var paused := false:
	set(value):
		paused = value
		if record_page != null:
			record_page.set_reading(section, value or _selected >= 0)
		if _back != null:
			_back.disabled = value
		if _detail_layer != null:
			for child in _detail_layer.get_children():
				if child is Button:
					child.disabled = value or child.get_meta("unavailable", false)
var _style: StageStyle
var _assets: Assets
var _rows: Array
var _definition: Dictionary
var _pages: Dictionary
var _audio: Node
var section := "gallery"
var playing_id: String:
	get: return (record_page as AudioCollection).playing_id if record_page is AudioCollection else ""
var record_page: RecordPage
var _back: Button
var _page := 0
var _page_count := 1
var page_index: int:
	get: return _page
var page_count: int:
	get: return _page_count
var _selected := -1
var _variant := 0
var _unlocked := 0
var detail_image: TextureRect
var _detail_layer: Control
var _detail_back: Button
var _detail_texture_id := ""


func _init(style: StageStyle, assets: Assets, rows: Array, definition: Dictionary = {}) -> void:
	_style = style
	_assets = assets
	_rows = rows
	_definition = definition
	size = CANVAS
	add_theme_stylebox_override("panel", style.surface(Color("131d30"), Color("435069")))
	_page_count = maxi(1, ceili(float(rows.size()) / _page_size()))
	for row: Dictionary in rows:
		if not row.get("images", []).is_empty():
			_unlocked += 1


func configure_collections(pages: Dictionary, initial: String, audio: Node) -> void:
	_pages = pages
	_audio = audio
	section = initial
	_definition = pages.get(section, {})


func _switch_collection(target: String) -> void:
	if target == section:
		_go_to_page(0)
		return
	if not _pages.has(target) and (target != "gallery" or _rows.is_empty()):
		return
	if record_page != null:
		remove_child(record_page)
		record_page.queue_free()
		record_page = null
	if _back != null:
		remove_child(_back)
		_back.queue_free()
		_back = null
	section = target
	_definition = _pages.get(section, {})
	_page = 0
	_page_count = maxi(1, ceili(float(_rows.size()) / _page_size()))
	if _definition.is_empty():
		size = CANVAS
	open()
	layout(_style.view)


func _audio_page_changed(index: int, count: int) -> void:
	_page = index
	_page_count = count


func _uses_record_page() -> bool:
	return not _definition.is_empty()


func layout(area: Vector2 = Vector2.ZERO) -> void:
	if _uses_record_page():
		if area == Vector2.ZERO:
			area = _style.view
		size = area
		if record_page != null:
			record_page.layout(area)
		if _back != null:
			_back.position = Vector2(area.x - 132, 12)
		if _detail_layer != null:
			var ratio := minf(area.x / CANVAS.x, area.y / CANVAS.y)
			_detail_layer.scale = Vector2.ONE * ratio
			_detail_layer.position = (area - CANVAS * ratio) * 0.5
			if detail_image != null and ratio > 0:
				detail_image.size = area / ratio
				detail_image.position = -_detail_layer.position / ratio
		return
	scale = Vector2.ONE * minf(area.x / 1190.0, area.y / 690.0)
	position = (area - size * scale) * 0.5


func _label(caption: String, area: Rect2, points: int, color: Color) -> Label:
	var label := Label.new()
	label.mouse_filter = MOUSE_FILTER_IGNORE
	label.position = area.position
	label.size = area.size
	label.text = caption
	label.clip_text = true
	label.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	label.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	label.add_theme_font_override("font", _style.system)
	label.add_theme_font_size_override("font_size", points)
	label.add_theme_color_override("font_color", color)
	add_child(label)
	return label


func _button(action: String, text: String, area: Rect2, disabled: bool = false) -> Button:
	var button := Button.new()
	button.set_meta("action", action)
	button.position = area.position
	button.size = area.size
	button.text = text
	button.disabled = disabled or paused
	button.set_meta("unavailable", disabled)
	button.mouse_default_cursor_shape = CURSOR_ARROW if button.disabled else CURSOR_POINTING_HAND
	button.add_theme_font_override("font", _style.system)
	button.add_theme_font_size_override("font_size", 18)
	button.add_theme_color_override("font_color", StageStyle.BRIGHT)
	button.add_theme_color_override("font_disabled_color", Color(StageStyle.MUTED, 0.62))
	button.add_theme_stylebox_override("normal", _style.box(Color("293750"), 8))
	button.add_theme_stylebox_override("disabled", _style.box(Color("1d293e"), 8))
	button.add_theme_stylebox_override("hover", _style.box(Color("354660"), 8, _style.accent))
	button.add_theme_stylebox_override("focus", _style.box(Color.TRANSPARENT, 8, _style.accent))
	button.pressed.connect(_activate_legacy.bind(action))
	add_child(button)
	return button


func _image(texture: Texture2D, area: Rect2, thumbnail: bool) -> TextureRect:
	var display := TextureRect.new()
	display.texture = texture
	display.mouse_filter = MOUSE_FILTER_IGNORE
	display.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	display.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_COVERED if thumbnail else TextureRect.STRETCH_KEEP_ASPECT_CENTERED
	display.position = area.position
	display.size = area.size
	add_child(display)
	return display


func _count() -> int:
	return _rows[_selected].images.size() if _selected >= 0 else _page_count


func open() -> void:
	if _uses_record_page():
		_open_records()
	else:
		_open_legacy()


func _open_legacy() -> void:
	for child in get_children():
		remove_child(child)
		child.queue_free()
	var viewing := _selected >= 0
	var back := _button("galleryBack", "返回  Esc", Rect2(968, 24, 120, 44))
	var current := _variant if viewing else _page
	if viewing:
		var row: Dictionary = _rows[_selected]
		_label(row.name, Rect2(34, 22, 870, 48), 25, StageStyle.BRIGHT)
		var texture := _assets.image(row.images[_variant])
		if texture != null:
			_image(texture, Rect2(32, 80, 1056, 456), false)
		else:
			_label("图片无法读取", Rect2(484, 250, 300, 48), 20, StageStyle.MUTED)
	else:
		_label("图片收藏", Rect2(34, 22, 155, 48), 28, StageStyle.BRIGHT)
		_label("已解锁  %d / %d" % [_unlocked, _rows.size()], Rect2(194, 25, 500, 44), 18, StageStyle.MUTED)
		for index in range(_page * PAGE_SIZE, mini((_page + 1) * PAGE_SIZE, _rows.size())):
			var row: Dictionary = _rows[index]
			var offset := Vector2(32 + (index % 4) * 268, 92 + floori(float(index % PAGE_SIZE) / 4) * 222)
			var locked: bool = row.images.is_empty()
			var texture: Texture2D = null if locked else _assets.image(row.images[0])
			var caption := "未解锁" if locked else ("图片不可用" if texture == null else "")
			var button := _button("image:%d" % index, caption, Rect2(offset, Vector2(252, 204)), texture == null)
			if texture != null:
				button.accessibility_name = row.name
				button.tooltip_text = row.name
				_image(texture, Rect2(offset + Vector2(6, 6), Vector2(240, 148)), true)
				_label(row.name, Rect2(offset + Vector2(12, 156), Vector2(228, 44)), 17, StageStyle.BRIGHT)
	_label("已解锁的图片" if not viewing else "图片收藏", Rect2(34, 548, 372, 48), 17, StageStyle.MUTED)
	if _count() > 1:
		_button("previous", "上一张" if viewing else "上一页", Rect2(728, 550, 112, 44), current == 0)
		_label("%d / %d" % [current + 1, _count()], Rect2(874, 550, 96, 44), 18, StageStyle.BRIGHT)
		_button("next", "下一张" if viewing else "下一页", Rect2(976, 550, 112, 44), current + 1 == _count())
	back.grab_focus()


func _record_values(row: Dictionary, locked: bool) -> Dictionary:
	var variant_count: int = row.get("images", []).size()
	return {"galleryTitle": "未解锁" if locked else str(row.get("name", "")),
		"galleryLocked": locked, "galleryVariantCount": variant_count}


func _records() -> Array:
	var result: Array = []
	var lock_id: String = str(_definition.get("lockedAssetId", ""))
	var lock_texture: Texture2D
	var first := _page * _page_size()
	for index in range(first, mini(first + _page_size(), _rows.size())):
		var row: Dictionary = _rows[index]
		var images: Array = row.get("images", [])
		var locked := images.is_empty()
		var thumbnail: Texture2D
		if locked:
			if lock_texture == null and not lock_id.is_empty():
				lock_texture = _assets.image(lock_id)
			thumbnail = lock_texture
		else:
			var thumbnail_id := str(row.get("thumbnailAssetId", ""))
			if not thumbnail_id.is_empty() and thumbnail_id != images[0]:
				thumbnail = _assets.image(thumbnail_id)
			if thumbnail == null:
				thumbnail = _assets.image(images[0])
		var title := "未解锁" if locked else str(row.get("name", ""))
		result.append({"values": _record_values(row, locked), "enabled": not locked, "thumbnail": thumbnail, "name": title})
	return result


func _gallery_setting(key: String, legacy_key: String, fallback: Variant) -> Variant:
	var gallery: Variant = _definition.get("gallery", {})
	if gallery is Dictionary and gallery.has(key):
		return gallery[key]
	return _definition.get(legacy_key, fallback)


func _open_records() -> void:
	if record_page == null:
		if section == "gallery":
			record_page = RecordPage.new(_style, _assets, _definition)
			record_page.activated.connect(_activate_record)
		else:
			var collection := AudioCollection.new(_style, _assets, _definition, _audio, _pages.get("voiceConfirmation", {}))
			collection.page_changed.connect(_audio_page_changed)
			record_page = collection
		record_page.requested.connect(_record_requested)
		record_page.feedback.connect(feedback.emit)
		add_child(record_page)
	_page = clampi(_page, 0, _page_count - 1)
	if record_page is AudioCollection:
		(record_page as AudioCollection).show_page(_page)
	else:
		record_page.display(_records(), _page, _page_count)
	record_page.set_reading(section, paused)
	record_page.show()
	if _selected >= 0:
		_open_detail()
	else:
		_clear_detail()
		record_page.panel_shown()
		var return_button := record_page.available_button("return")
		if return_button == null and _back == null:
			_back = _button("galleryBack", "返回  Esc", Rect2(0, 0, 120, 40))
		if _back != null:
			_back.visible = return_button == null
		layout(_style.view)
		(return_button if return_button != null else _back).grab_focus()


func _page_size() -> int:
	return maxi(1, int(_definition.pageSize)) if _definition.get("pageSize") != null else PAGE_SIZE


func _activate_record(index: int) -> void:
	if paused or _selected >= 0 or record_page == null or not record_page.is_visible_in_tree() or index < 0 or index >= _page_size():
		return
	var row_index := _page * _page_size() + index
	if row_index < 0 or row_index >= _rows.size() or _rows[row_index].get("images", []).is_empty():
		return
	_selected = row_index
	_variant = 0
	_open_detail()


func _record_requested(action: String) -> void:
	if paused or not visible or _selected >= 0:
		return
	match action:
		"return": closed.emit()
		"gallery", "music", "voiceCollection": _switch_collection(action)
		"previousPage": _go_to_page(_page - 1)
		"nextPage": _go_to_page(_page + 1)
		_:
			if action.begins_with("sound:"):
				requested.emit(action)
			elif action.begins_with("recordPage:"):
				var number := action.trim_prefix("recordPage:")
				if number.is_valid_int():
					_go_to_page(number.to_int())


func _go_to_page(index: int) -> void:
	if index < 0 or index >= _page_count or index == _page:
		return
	_page = index
	_open_records()
	for button in record_page._page_buttons:
		if button.get_meta("action") == "recordPage:%d" % index and not button.disabled:
			button.grab_focus()
			break


func _detail_button(action: String, caption: String, area: Rect2, disabled := false) -> Button:
	var button := Button.new()
	button.position = area.position
	button.size = area.size
	button.text = caption
	button.disabled = disabled or paused
	button.set_meta("unavailable", disabled)
	button.focus_mode = FOCUS_ALL
	button.mouse_default_cursor_shape = CURSOR_POINTING_HAND
	button.add_theme_font_override("font", _style.system)
	button.add_theme_font_size_override("font_size", 18)
	button.add_theme_color_override("font_color", StageStyle.BRIGHT)
	button.add_theme_color_override("font_disabled_color", Color(StageStyle.MUTED, 0.62))
	button.add_theme_stylebox_override("normal", _style.box(Color("293750"), 8))
	button.add_theme_stylebox_override("disabled", _style.box(Color("1d293e"), 8))
	button.add_theme_stylebox_override("hover", _style.box(Color("354660"), 8, _style.accent))
	button.add_theme_stylebox_override("focus", _style.box(Color.TRANSPARENT, 8, _style.accent))
	button.pressed.connect(_detail_action.bind(action))
	_detail_layer.add_child(button)
	return button


func _clear_detail() -> void:
	if detail_image != null:
		detail_image.texture = null
	if _detail_layer != null:
		remove_child(_detail_layer)
		_detail_layer.queue_free()
		_detail_layer = null
	_detail_back = null
	detail_image = null
	_detail_texture_id = ""


func _open_detail() -> void:
	_clear_detail()
	if _selected < 0 or _selected >= _rows.size():
		return
	_detail_layer = Control.new()
	_detail_layer.mouse_filter = MOUSE_FILTER_STOP
	_detail_layer.set_anchors_and_offsets_preset(PRESET_TOP_LEFT)
	_detail_layer.size = CANVAS
	_detail_layer.gui_input.connect(_detail_input)
	add_child(_detail_layer)
	var shade := ColorRect.new()
	shade.color = Color("080c13f5")
	shade.mouse_filter = MOUSE_FILTER_IGNORE
	shade.set_anchors_and_offsets_preset(PRESET_FULL_RECT)
	_detail_layer.add_child(shade)
	var row: Dictionary = _rows[_selected]
	var images: Array = row.get("images", [])
	if images.is_empty():
		_detail_action("back")
		return
	_variant = clampi(_variant, 0, images.size() - 1)
	var active_image_id := str(images[_variant])
	_detail_texture_id = active_image_id
	var image_texture := _assets.image(active_image_id)
	if image_texture != null:
		detail_image = TextureRect.new()
		detail_image.name = "DetailImage"
		detail_image.texture = image_texture
		detail_image.mouse_filter = MOUSE_FILTER_IGNORE
		detail_image.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
		detail_image.stretch_mode = _detail_fit()
		detail_image.size = CANVAS
		_detail_layer.add_child(detail_image)
	else:
		_detail_label("图片无法读取", Rect2(384, 280, 352, 48), 20, StageStyle.MUTED)
	var show_controls: bool = _gallery_setting("showControls", "galleryShowControls", true)
	if show_controls:
		_detail_label(str(row.get("name", "")), Rect2(34, 22, 870, 48), 25, StageStyle.BRIGHT)
		_detail_back = _detail_button("back", "返回  Esc", Rect2(968, 24, 120, 44))
		if images.size() > 1:
			_detail_button("previous", "上一张", Rect2(728, 550, 112, 44), _variant == 0)
			_detail_label("%d / %d" % [_variant + 1, images.size()], Rect2(874, 550, 96, 44), 18, StageStyle.BRIGHT)
			_detail_button("next", "下一张", Rect2(976, 550, 112, 44))
	_detail_layer.show()
	record_page.set_reading(section, true)
	record_page.hide()
	if _back != null:
		_back.hide()
	layout(_style.view)
	if show_controls:
		_detail_back.grab_focus()


func _detail_fit() -> TextureRect.StretchMode:
	match _gallery_setting("fit", "galleryFit", "contain"):
		"cover": return TextureRect.STRETCH_KEEP_ASPECT_COVERED
		"stretch": return TextureRect.STRETCH_SCALE
		_: return TextureRect.STRETCH_KEEP_ASPECT_CENTERED


func _detail_label(caption: String, area: Rect2, points: int, color: Color) -> Label:
	var label := Label.new()
	label.mouse_filter = MOUSE_FILTER_IGNORE
	label.position = area.position
	label.size = area.size
	label.text = caption
	label.clip_text = true
	label.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	label.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	label.add_theme_font_override("font", _style.system)
	label.add_theme_font_size_override("font_size", points)
	label.add_theme_color_override("font_color", color)
	label.add_theme_color_override("font_outline_color", Color("080c13"))
	label.add_theme_constant_override("outline_size", 4)
	_detail_layer.add_child(label)
	return label


func _detail_action(action: String) -> void:
	if paused or _selected < 0:
		return
	if action == "back":
		var index := _selected - _page * _page_size()
		_selected = -1
		_clear_detail()
		record_page.show()
		record_page.set_reading(section, paused)
		layout(_style.view)
		var focus := record_page.available_button("return")
		if focus == null and _back != null:
			_back.show()
			focus = _back
		if index >= 0 and index < record_page._rows.size():
			var row := record_page._rows[index]
			if row.button != null and row.button.is_visible_in_tree() and not row.button.disabled:
				focus = row.button
		if focus != null:
			focus.grab_focus()
	elif action == "previous":
		if _variant > 0:
			_variant -= 1
			_open_detail()
	elif action == "next":
		_advance_detail()


func _advance_detail() -> void:
	var variants: Array = _rows[_selected].get("images", [])
	if _variant + 1 < variants.size():
		_variant += 1
		_open_detail()
	elif _gallery_setting("endAction", "galleryEndAction", "close") == "loop" and not variants.is_empty():
		_variant = 0
		_open_detail()
	else:
		_detail_action("back")


func _detail_input(event: InputEvent) -> void:
	if paused or not event is InputEventMouseButton or not event.pressed:
		return
	if event.button_index == MOUSE_BUTTON_LEFT:
		_advance_detail()
	elif event.button_index == MOUSE_BUTTON_RIGHT:
		_detail_action("back")


func _activate_legacy(action: String) -> void:
	if paused:
		return
	if action == "galleryBack":
		if _selected < 0:
			closed.emit()
			return
		_selected = -1
	elif action.begins_with("image:"):
		_selected = action.get_slice(":", 1).to_int()
		_variant = 0
	else:
		var next := (_page if _selected < 0 else _variant) + (1 if action == "next" else -1)
		if next < 0 or next >= _count():
			return
		if _selected < 0:
			_page = next
		else:
			_variant = next
	open()


func _gui_input(event: InputEvent) -> void:
	if paused or not _uses_record_page() or not visible:
		return
	if not event is InputEventMouseButton or not event.pressed:
		return
	if _selected >= 0 and event.button_index in [MOUSE_BUTTON_LEFT, MOUSE_BUTTON_RIGHT]:
		accept_event()
		_detail_input(event)
	elif event.button_index == MOUSE_BUTTON_RIGHT:
		accept_event()
		closed.emit()


func key_pressed(key: Key, page_key := Callable()) -> bool:
	if paused:
		return true
	if _uses_record_page():
		if key == KEY_ESCAPE:
			if _selected >= 0:
				_detail_action("back")
			else:
				closed.emit()
			return true
		if _selected >= 0:
			match key:
				KEY_PAGEUP, KEY_LEFT: _detail_action("previous")
				KEY_PAGEDOWN, KEY_RIGHT, KEY_ENTER, KEY_KP_ENTER, KEY_SPACE: _detail_action("next")
				_: return false
			return true
		if key in [KEY_PAGEUP, KEY_PAGEDOWN]:
			_record_requested("previousPage" if key == KEY_PAGEUP else "nextPage")
			return true
		return record_page.key_pressed(key, page_key)
	match key:
		KEY_ESCAPE: _activate_legacy("galleryBack")
		KEY_PAGEUP: _activate_legacy("previous")
		KEY_PAGEDOWN: _activate_legacy("next")
		_: return false
	return true


func scroll_at(event: InputEventMouseButton) -> bool:
	if paused or not _uses_record_page() or _selected >= 0:
		return false
	return record_page.scroll_at(event)
