extends SceneTree

const Assets = preload("res://stage_assets.gd")
const Style = preload("res://stage_style.gd")
const Page = preload("res://stage_page.gd")
const Choice = preload("res://stage_choice.gd")
const Hud = preload("res://stage_hud.gd")
const VisualText = preload("res://visual_text.gd")
const VisualParticles = preload("res://visual_particles.gd")
const Surface = preload("res://text_surface.gd")
const Dialogue = preload("res://stage_dialogue.gd")
const WORDS := "夜雨初歇，江上月明"
const NAMES := ["页面文字", "剧情选项", "常驻参数", "舞台文字", "对白正文"]
const SIZE := Vector2(880, 560)
const FACE := Vector2(648, 100)
const LOOK := {"fontSize": 44, "fontAssetId": "song", "align": "center", "textColor": "#ffffff", "background": "#00000000",
	"shadowX": 3, "shadowY": 5, "shadowSpread": 4, "shadowBlur": 14, "shadowOpacity": 0.9, "shadowColor": "#000000",
	"outlineWidth": 1, "outlineColor": "#283040", "outlineOpacity": 0.8, "borderWidth": 0, "radius": 0}

var _folder: String
var _style: Style
var _assets: Assets
var _canvas: Control
var _dialogue: Dialogue
var _caption: Label
var _errors: Array[String] = []


func _initialize() -> void:
	_run.call_deferred()


func _check(condition: bool, message: String) -> void:
	if not condition:
		_errors.append(message)
		push_error(message)


func _row(index: int) -> Vector2:
	return Vector2(196, 6 + 112 * index)


func _frame(index: int, height := FACE.y) -> Dictionary:
	var point := _row(index)
	return {"width": FACE.x, "height": height, "clip": {"x": 0, "y": 0, "width": FACE.x, "height": height},
		"matrix": [1, 0, 0, 1, point.x, point.y + (18 if index == 4 else 0)]}


func _build(look: Dictionary, caption_height := FACE.y) -> void:
	if _canvas != null:
		_canvas.free()
	_canvas = Control.new()
	_canvas.size = SIZE
	_canvas.theme = _style
	root.add_child(_canvas)
	var background := ColorRect.new()
	background.size = SIZE
	background.color = Color("78828b")
	_canvas.add_child(background)
	for index in NAMES.size():
		var label := Label.new()
		label.text = NAMES[index]
		label.add_theme_font_size_override("font_size", 21)
		label.add_theme_color_override("font_color", Color("e4ebf2"))
		label.position = Vector2(36, _row(index).y)
		label.size = Vector2(150, FACE.y)
		label.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
		_canvas.add_child(label)
	var board := {"width": SIZE.x, "height": SIZE.y}
	var context := Page.context_for(_style)
	context.variables = {"amount": look.shadowOpacity}
	var follow := {"shadowOpacity": {"base": {"kind": "variable", "variableId": "amount"}, "initial": 1.0, "parameters": ["amount"]}}
	var page := Page.new(_style, _assets, board)
	var layer := {"id": "words", "kind": "text", "frame": _frame(0, caption_height), "style": look, "text": WORDS, "bindings": follow}
	_caption = page.add_layer(layer, "", true).label
	_canvas.add_child(page)
	var option := Button.new()
	option.text = WORDS
	var options: Array[Button] = [option]
	var frame := _frame(1, caption_height)
	var layout := {"itemWidth": FACE.x, "itemHeight": caption_height, "capacity": 1, "gap": 0, "fontSize": look.fontSize, "caption": frame.clip}
	var list := {"id": "options", "style": look, "frame": frame, "layouts": [layout]}
	_canvas.add_child(Choice.new(_style, _assets, board.merged({"before": [], "after": [], "list": list}), "", options))
	var hud := {"id": "score", "kind": "text", "frame": _frame(2, caption_height), "style": look, "text": WORDS}
	_canvas.add_child(Hud.new(_style, _assets, board.merged({"layers": [hud]})))
	var visual := TextureRect.new()
	visual.position = _row(3)
	visual.size = FACE
	_canvas.add_child(visual)
	var surface := Surface.new_surface(visual)
	Surface.resize(surface, FACE, FACE)
	VisualText.paint(surface, FACE, {"text": WORDS, "fontAssetId": "song", "fontSize": 44, "textEffects": look}, _assets)
	visual.texture = surface.get_texture()
	var body := layer.merged({"binding": "dialogue", "frame": _frame(4)}, true)
	_dialogue = Dialogue.new(_style, _assets, board.merged({"layers": [body]}))
	_canvas.add_child(_dialogue)
	_dialogue.say({"text": WORDS, "fontSize": 44, "align": "center", "fontAssetId": "song", "textColor": look.textColor}, true)


func _capture(shot: String) -> Image:
	await process_frame
	await RenderingServer.frame_post_draw
	var picture := root.get_texture().get_image()
	if not shot.is_empty():
		_check(picture.save_png(_folder.path_join("text-effects-" + shot + ".png")) == OK, "无法保存" + shot)
	return picture


func _measure(before: Image, after: Image, index: int) -> Vector3i:
	var point := Vector2i(_row(index))
	var counts := Vector3i.ZERO
	for row in range(point.y, point.y + int(FACE.y)):
		for column in range(point.x, point.x + int(FACE.x)):
			var original := before.get_pixel(column, row)
			var current := after.get_pixel(column, row)
			if original.r > 0.95 and current.r > 0.95:
				counts.x += 1
			var loss := original.r - current.r
			if loss > 0.18:
				counts.y += 1
			elif loss > 0.02:
				counts.z += 1
	return counts


func _check_compact_labels() -> void:
	var look := LOOK.merged({"fontSize": 25, "shadowOpacity": 0.0}, true)
	_build(look)
	var reference := await _capture("")
	_build(look, 36.0)
	var small := await _capture("")
	_check(_caption.size.y == 36 and _caption.get_theme_font_size("font_size") == 25, "矮框改变了控件高度或字号")
	for index in 3:
		var area := Rect2i(Vector2i(_row(index)), Vector2i(int(FACE.x), 36))
		var actual := small.get_region(area)
		if index != 2:
			area.position.y += 32
		var expected := reference.get_region(area)
		_check(_measure(small, small, index).x > 100 and actual.get_data() == expected.get_data(),
			NAMES[index] + " 矮框首行丢失或未按原字号对齐")


func _check_crop(text: Dictionary, short: Vector2) -> void:
	var tall := short + Vector2(0, 96)
	var offsets := {"top": 0, "center": 48, "bottom": 96}
	for align: String in offsets:
		text.textVerticalAlign = align
		var reference := Surface.new_surface(root)
		var title := Surface.new_surface(root)
		Surface.resize(reference, tall, tall)
		Surface.resize(title, short, short)
		var original := VisualText.paint(reference, tall, text, _assets)
		var clipped := VisualText.paint(title, short, text, _assets)
		if text.has("textPlanId"):
			original.seek(1.5)
			clipped.seek(1.5)
		await RenderingServer.frame_post_draw
		var area := Rect2i(Vector2i(0, offsets[align]), Vector2i(short))
		var expected := reference.get_texture().get_image().get_region(area)
		var actual := title.get_texture().get_image()
		_check(actual.get_used_rect().has_area() and actual.get_data() == expected.get_data(),
			"舞台文字应按原字号和对齐方式裁切：%s %s" % [text, align])
		reference.queue_free()
		title.queue_free()


func _check_title_text() -> void:
	var text := {"text": "- 琼 -", "fontAssetId": "song", "fontSize": 26}
	var short := Vector2(160, 36)
	await _check_crop(text, short)
	var narrow := {"text": "天明", "fontAssetId": "song", "fontSize": 26}
	await _check_crop(narrow, Vector2(22, 40))
	await _check_crop(narrow.merged({"textPlanId": "dawn", "textSpeed": 35.0}), Vector2(22, 40))
	var emitter := VisualParticles.new()
	root.add_child(emitter)
	text.textVerticalAlign = "center"
	text.glyphParticles = {"source": "text", "count": 200}
	emitter.setup(text, short, _assets, null)
	await RenderingServer.frame_post_draw
	await process_frame
	_check(emitter._glyphs.size() == 200, "章节文字框过矮时丢失字形粒子")
	emitter.queue_free()


func _run() -> void:
	_folder = OS.get_cmdline_user_args()[0].replace("\\", "/").get_base_dir()
	root.size = Vector2i(SIZE)
	root.content_scale_size = root.size
	var plan := {"text": "天明", "duration": 1.0, "textMotion": {"runs": [], "starts": [0.0, 0.5]}}
	_assets = Assets.new({"song": {"kind": "font", "path": _folder.path_join("song.otf")}}, {"dawn": plan})
	await _check_title_text()
	_style = Style.new({"fontAssetId": "song"}, _assets)
	_style.resize(SIZE, 1.0)
	await _check_compact_labels()
	_build(LOOK.merged({"shadowOpacity": 0.0}, true))
	var none := await _capture("off")
	_check(not _caption.has_node("TextShadow") and not _dialogue._body.has_node("TextShadow"), "未开启阴影时创建了离屏层")
	_build(LOOK)
	var soft := await _capture("on")
	var stable := await _capture("")
	_check(soft.get_data() == stable.get_data(), "静态文字首帧和下一帧不一致")
	for index in NAMES.size():
		var counts := _measure(none, soft, index)
		_check(counts.x > 700 and counts.y > 1100 and counts.z > 1200, NAMES[index] + " 正文、深色衬底或柔边缺失 " + str(counts))
	var context := Page.context_for(_style)
	context.variables.amount = 0.0
	context.changed.emit("amount")
	var disabled := await _capture("")
	for index in [0, 4]:
		var region := Rect2i(Vector2i(_row(index)), Vector2i(FACE))
		_check(disabled.get_region(region).get_data() == none.get_region(region).get_data(), NAMES[index] + " 动态关闭后留有残影")
	_check(not _caption.has_node("TextShadow") and not _dialogue._body.has_node("TextShadow"), "动态关闭后未移除缓存")
	context.variables.amount = 0.9
	context.changed.emit("amount")
	var restored := await _capture("")
	_check(soft.get_data() == restored.get_data(), "重新开启后画面没有恢复")
	var backing = _dialogue._body.get_node("TextShadow")
	var mask_id: int = backing._mask.get_instance_id()
	var surface_id: int = backing._shadow.source.get_instance_id()
	_dialogue.clear(true)
	_dialogue.layout()
	var held := await _capture("held")
	_check(not backing.visible and backing._mask.get_parsed_text().is_empty(), "保留底板期间仍显示旧文字阴影")
	var band := Rect2i(196, 472, 640, 84)
	var empty := held.get_region(band)
	var background := empty.get_pixel(0, 0)
	var flat := Image.create_empty(empty.get_width(), empty.get_height(), false, empty.get_format())
	flat.fill(background)
	_check(flat.get_data() == empty.get_data(), "等待新台词时画面残留旧文字或阴影")
	_dialogue.say({"text": WORDS, "fontSize": 44, "align": "center", "fontAssetId": "song", "textColor": LOOK.textColor}, true)
	var reused := await _capture("reused")
	_check(reused.get_data() == restored.get_data(), "复用阴影后首帧与初次渲染不一致")
	_check(backing.visible and backing._mask.get_instance_id() == mask_id and backing._shadow.source.get_instance_id() == surface_id,
		"同规格换句时重建了阴影遮罩或离屏纹理")
	var line := {"text": "山雨\n初霁", "fontSize": 24, "align": "center", "fontAssetId": "song", "duration": 4.0,
		"textRuns": [{"start": 3, "end": 5, "sizeScale": 1.3, "color": "#ffe280"}]}
	_dialogue.say(line, false)
	_dialogue.set_process(false)
	_dialogue._process(2.1)
	var partial := await _capture("partial")
	_dialogue.say({"text": "山雨", "fontSize": 24, "align": "center", "fontAssetId": "song"}, true)
	var prefix := await _capture("")
	_check(partial.get_data() == prefix.get_data(), "换行前泄漏后文字影或首行排版发生变化")
	_dialogue.say(line, true)
	var full := await _capture("full")
	var lower := Rect2i(196, 525, 648, 28)
	_check(partial.get_region(lower).get_data() != full.get_region(lower).get_data(), "第二行没有按进度显示")
	_dialogue.clear(true)
	_dialogue.say(line.merged({"textEffects": {"shadowBlur": 4.0}}), true)
	await _capture("")
	_check(backing._shadow.source.get_instance_id() != surface_id, "阴影模糊变化没有使离屏缓存失效")
	_dialogue.say(line.merged({"textEffects": {"shadowOpacity": 0.0}}), true)
	await _capture("")
	_check(not _dialogue._body.has_node("TextShadow"), "逐句关闭未覆盖页面样式")
	_canvas.free()
	if _errors.is_empty():
		print("VNS_TEXT_EFFECTS_ACCEPTED")
	quit(0 if _errors.is_empty() else 1)
