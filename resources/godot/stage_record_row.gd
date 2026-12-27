extends "stage_page.gd"

signal height_changed

var button: Button
var thumbnail: Texture2D
var _name := ""
var _root_id: String
var _growing: Dictionary
var _growth: Array[String] = []
var _extent: float
var _design := Vector2.ZERO
var _fitting := false
var _collection: Dictionary


func _init(style: StageStyle, assets: Assets, data: Dictionary, record: Dictionary) -> void:
	super(style, assets, data)
	set_row(record.values)
	_name = record.get("name", "")
	thumbnail = record.get("thumbnail")
	_collection = data.get("collection", {})
	if not _collection.is_empty():
		if _collection.has("cells"):
			_build_cell(data, record)
		return
	for identity: String in _geometry:
		if _geometry[identity].parent.is_empty():
			_root_id = identity
			break
	var prefix := _root_id.trim_suffix(data.id)
	for identity: String in data.growth:
		if _geometry.has(prefix + identity):
			_growth.append(prefix + identity)
	_extent = data.extent
	for layer: Dictionary in data.layers:
		var growing: bool = layer.id == data.get("growing")
		if layer.get("thumbnail", false) and thumbnail != null:
			layer = layer.merged({"assetId": "", "runtimeTexture": thumbnail,
				"style": layer.style.merged({"imageFit": data.thumbnailFit}, true)}, true)
		if layer.has("button") and not record.get("enabled", true):
			layer = layer.merged({"button": layer.button.merged({"disabled": true}, true)}, true)
		if growing and layer.kind == "button" and not layer.has("inset"):
			layer = layer.merged({"inset": {"x": 8, "y": 4}})
		var item := add_layer(layer, "", true)
		if growing and item.has("label"):
			item.growing = true
			_growing = item
	if not data.has("buttonId"):
		return
	_connect_button(data.buttonId)


func _connect_button(identity: String) -> void:
	button = _inputs[identity].button
	button.mouse_force_pass_scroll_events = true
	button.focus_entered.connect(_focus_changed)
	button.focus_exited.connect(_focus_changed)


func _slot_fields(record: Dictionary, automatic: bool) -> Dictionary:
	var values: Dictionary = record.values
	var label := str(values.get("saveSlotLabel", ""))
	var number := label
	if automatic:
		number = "自动"
	elif _collection.fixedAutoSlot and label.is_valid_int():
		number = "No. %d" % label.to_int()
	var available := bool(record.get("available", not values.get("saveSlotEmpty", true)))
	var stamp := str(record.get("time", values.get("saveSlotTime", ""))) if available else ""
	var chapter := str(record.get("chapter", "")) if available else ""
	var caption := stamp if available else "空存档"
	if record.get("unreadable", false):
		caption = str(record.get("summary", "存档无法读取"))
	elif available and _collection.story:
		caption = str(record.get("summary", stamp))
		if not _collection.chapter and not chapter.is_empty():
			caption = chapter + "\n\n" + caption
	return {"label": number, "number": number, "chapter": chapter, "caption": caption, "date": stamp}


func _build_cell(data: Dictionary, record: Dictionary) -> void:
	var values: Dictionary = record.values
	var locked := bool(values.get("galleryLocked", false))
	var automatic := bool(record.get("automatic", false))
	var slot: bool = _collection.kind == "saveSlots"
	var filled := bool(record.get("available", not values.get("saveSlotEmpty", true)))
	var empty_image: bool = slot and not filled and _collection.emptyImage and not record.get("unreadable", false)
	var enabled := bool(record.get("enabled", false)) and not locked
	var fields := _slot_fields(record, automatic) if slot else {"title": values.get("galleryTitle", _name)}
	var visible_parts := {"locked": locked, "unlocked": not locked, "empty": empty_image, "content": not empty_image,
		"thumbnail": not locked and (thumbnail != null or automatic and filled) and not empty_image,
		"placeholder": not locked and thumbnail == null and not empty_image,
		"action": filled or (_collection.get("mode") == "save" and not automatic)}
	for source: Dictionary in data.layers:
		if not visible_parts.get(source.get("when", ""), true):
			continue
		var layer := source.duplicate()
		if layer.has("field"):
			layer.text = fields[layer.field]
		if layer.has("button"):
			layer.button = layer.button.merged({"disabled": not enabled, "tooltip": _name}, true)
			if locked and layer.style.get("disabledBackground") == null:
				layer.style = layer.style.merged({"background": "#00000000"}, true)
		if layer.get("thumbnail", false):
			layer.runtimeTexture = thumbnail
		if automatic and (layer.has("button") or layer.get("when") == "action"):
			var skin: Dictionary = _collection.get("automaticSkin" if layer.has("button") else "automaticAction", {})
			if not skin.is_empty():
				layer.states = skin
				layer.borders = skin.get("borders", {})
				layer.brightness = skin.get("brightness", {})
				layer.style = layer.style.merged({"imageFit": skin.get("fit", "stretch")}, true)
			if not layer.has("button"):
				layer.text = "" if skin.get("hideText", false) else "读取存档"
		var item := add_layer(layer, "", true)
		if layer.get("field") in ["chapter", "caption"] and item.node.size.y > layer.style.fontSize * 2:
			item.label.vertical_alignment = VERTICAL_ALIGNMENT_TOP
	if slot and filled and enabled and not automatic and record.has("deleteAction") and _collection.get("showDelete", false):
		var deletion: Dictionary = _collection.deleteButton.duplicate()
		deletion.button = deletion.button.merged({"tooltip": "删除存档 %02d" % record.slot}, true)
		add_layer(deletion, "", true)
	_connect_button(data.buttonId)


func show_thumbnail(texture: Texture2D) -> void:
	thumbnail = texture
	for item: Dictionary in _items:
		if item.layer.get("thumbnail", false):
			item.layer.runtimeTexture = texture
		elif item.layer.get("when") == "placeholder":
			item.node.hide()
	_refresh(button.get_meta("component_id"))


func _paint(item: Dictionary, state: String) -> void:
	if item.layer.get("overlay", false):
		item.node.visible = state in ["hover", "pressed", "selected"]
	super._paint(item, state)


func _focus_changed() -> void:
	_hover(button.get_meta("component_id"), button.has_focus() or button.is_hovered())


func _hover(id: String, entered: bool) -> void:
	if entered == (_hovered == id) or (not entered and button.has_focus() and not button.disabled and id == button.get_meta("component_id")):
		return
	super._hover(id, entered)


func fit(area: Vector2) -> void:
	if _design == area:
		return
	_design = area
	_update_bindings()


func _render_at(area: Vector2) -> void:
	if size == area:
		super._update_bindings()
	else:
		resize_canvas(area)


func _update_bindings() -> void:
	if not _collection.is_empty() or _fitting or _design == Vector2.ZERO:
		super._update_bindings()
		return
	var previous := size
	var shown := visible
	_fitting = true
	_render_at(_design)
	visible = _geometry[_root_id].shown
	if visible:
		_fit_height()
	if button != null and button.accessibility_name.is_empty():
		button.accessibility_name = _growing.label.text if not _growing.is_empty() else _name
	_fitting = false
	if previous != size or shown != visible:
		height_changed.emit()


func _extra_height() -> float:
	if _growing.is_empty() or _growth.is_empty() or not _growing.origin.visible:
		return 0.0
	var label: Label = _growing.label
	var lines := label.get_line_count()
	var height := maxi(0, lines - 1) * label.get_theme_constant("line_spacing")
	for index in lines:
		height += label.get_line_height(index)
	return maxf(0.0, height + 2.0 * label.position.y - _growing.node.size.y)


func _fit_height() -> void:
	var original := {}
	var extra := _extra_height()
	if extra > 0.5:
		var heights := {}
		for identity in _growth:
			heights[identity] = _geometry[identity].outer.size.y + extra
		_resize_parts(heights, original)
	var root: Dictionary = _geometry[_root_id]
	var bottom := 0.0
	var has_content := false
	for identity: String in root.children:
		var child: Dictionary = _geometry[identity]
		if child.background:
			continue
		has_content = true
		if child.shown:
			var bounds: Rect2 = child.local * child.overflow
			bottom = maxf(bottom, bounds.end.y)
	var target := maxf(1.0, bottom + _design.y * (1.0 - _extent))
	if has_content and absf(target - root.outer.size.y) > 0.5:
		_resize_parts({_root_id: target}, original)
	if not original.is_empty() or size != root.outer.size:
		_render_at(root.outer.size)
		for identity: String in original:
			_geometry[identity].values = original[identity].values
			_geometry[identity].bindings = original[identity].bindings
		_layouts[0]._dirty = true


func _resize_parts(heights: Dictionary, original: Dictionary) -> void:
	var root: Dictionary = _geometry[_root_id]
	for identity: String in _geometry:
		var node: Dictionary = _geometry[identity]
		if identity == _root_id or not (heights.has(identity) or (heights.has(node.parent) and not node.background)):
			continue
		if not original.has(identity):
			original[identity] = {"values": node.values, "bindings": node.bindings}
			node.values = node.values.duplicate()
			node.bindings = {}
		var parent: Dictionary = _geometry[node.parent]
		var area: Vector2 = parent.outer.size
		area.y = heights.get(node.parent, area.y)
		var basis := area.y if node.background else UiLayout._content(area, parent.values).size.y
		basis = maxf(0.000001, basis)
		var values: Dictionary = node.values
		if not node.background:
			values.y = (values.y + values.anchorY) * parent.content.size.y / basis - values.anchorY
		values.height = heights.get(identity, node.outer.size.y) / basis
	var layout := _layouts[0]
	layout.resize_canvas(Vector2(_design.x, heights.get(_root_id, root.outer.size.y)))
	layout._dirty = true
	layout.update(_context, _local)
