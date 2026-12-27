extends "stage_record_row.gd"

var identity: String
var _caption_label: Label
var _favorite: Button
var _selected := false
var _enabled := false
var _can_favorite := false


func _init(style: StageStyle, assets: Assets, data: Dictionary, record: Dictionary) -> void:
	super(style, assets, data, record)
	identity = record.id
	_enabled = record.enabled
	_selected = record.selected
	var appearance: Dictionary = _collection.caption
	var voice := _collection.has("favorite")
	var actor := "语音" if voice else "音乐"
	button = _control("recordRow", _collection.get("skin", {}), Rect2(Vector2.ZERO, size), _selected)
	button.accessibility_name = "播放" + actor + " · " + _name if _enabled else "未解锁" + actor
	button.tooltip_text = button.accessibility_name
	button.pressed.connect(_request.bind("recordRow", button))
	var rect := Rect2(8, 0, maxf(1.0, size.x - 16), size.y)
	if voice:
		rect = _bounds(_collection.captionRect)
	if voice or not _collection.get("skin", {}).get("hideText", false):
		_caption_label = _label(button, _name, rect, appearance, true)
		_label_style(_caption_label, appearance, roundi(appearance.fontSize), "idle" if _enabled else "disabled")
		_caption_label.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
		if _collection.get("singleLine", false):
			_caption_label.autowrap_mode = TextServer.AUTOWRAP_OFF
	if voice:
		_can_favorite = record.canFavorite
		var skin: Dictionary = _collection.get("favoriteSkin", {})
		_favorite = _control("voiceFavorite", skin, _bounds(_collection.favorite), record.favorite and not record.removing)
		_favorite.accessibility_name = ("取消收藏" if record.favorite else "收藏语音") + " · " + _name
		_favorite.tooltip_text = _favorite.accessibility_name
		if not skin.get("hideText", false):
			_favorite.text = "移除" if record.removing else ("已收藏" if record.favorite else "收藏")
			_favorite.add_theme_font_override("font", _style.system)
			_favorite.add_theme_font_size_override("font_size", clampi(floori(_favorite.size.x / 3.5), 1, 18))
		_favorite.pressed.connect(_request.bind("voiceFavorite", _favorite))
	set_reading("", false)


static func _bounds(rect: Dictionary) -> Rect2:
	return Rect2(rect.x, rect.y, rect.width, rect.height)


func _control(action: String, skin: Dictionary, area: Rect2, selected: bool) -> Button:
	var control := Button.new()
	control.set_meta("action", action)
	control.position = area.position
	control.size = area.size
	control.clip_text = true
	control.clip_contents = true
	control.mouse_default_cursor_shape = CURSOR_POINTING_HAND
	control.add_theme_stylebox_override("focus", _style.box(Color.TRANSPARENT, 3, _style.accent))
	for state: String in ["idle", "hover", "pressed", "disabled", "selected"]:
		var fill := StageStyle.paint(_collection.caption.get("background"), Color("283133"))
		if state != "idle":
			fill = StageStyle.paint(_collection.caption.get(state + "Background"), Color("393e3b") if state == "disabled" else _style.accent)
		var face := _image_surface({"skin": skin}, {}, state, area.size, fill)
		if state == "selected":
			control.set_meta("selected_face", face)
		else:
			control.add_theme_stylebox_override("normal" if state == "idle" else state, face)
	control.set_meta("idle_face", control.get_theme_stylebox("normal"))
	if selected:
		control.add_theme_stylebox_override("normal", control.get_meta("selected_face"))
	control.mouse_entered.connect(_sound.bind("hoverSoundId", control))
	add_child(control)
	return control


func select_playing(value: bool) -> void:
	if value == _selected:
		return
	_selected = value
	button.add_theme_stylebox_override("normal", button.get_meta("selected_face" if value else "idle_face"))
	if _caption_label != null:
		var style: Dictionary = _collection.caption
		_label_style(_caption_label, style, roundi(style.fontSize), "selected" if value else "idle")


func _sound(key: String, control: Button) -> void:
	if not control.disabled and _collection.sounds.has(key):
		requested.emit("sound:" + _collection.sounds[key])


func _request(action: String, control: Button) -> void:
	if _paused or control.disabled or not control.is_visible_in_tree():
		return
	_sound("clickSoundId", control)
	requested.emit(action)


func set_reading(mode: String, paused: bool) -> void:
	super.set_reading(mode, paused)
	button.disabled = paused or not _enabled
	if _favorite != null:
		_favorite.disabled = paused or not _can_favorite
