extends SceneTree

const Assets = preload("res://stage_assets.gd")
const StageStyle = preload("res://stage_style.gd")
const Dialogue = preload("res://stage_dialogue.gd")
const Flowchart = preload("res://stage_flowchart.gd")
const StoryState = preload("res://story_state.gd")
const TitleSpine = preload("res://stage_title_spine.gd")


class PageAssets extends Assets:
	var indicator := ImageTexture.create_from_image(Image.create_empty(24, 12, false, Image.FORMAT_RGBA8))
	var reads := 0

	func _init() -> void:
		super({})

	func image(asset_id: String) -> Texture2D:
		reads += 1
		return indicator if asset_id == "next" else null


var _assets := PageAssets.new()
var _style := StageStyle.new({}, _assets)
var _failures := 0


func _initialize() -> void:
	_run.call_deferred()


func _check(ok: bool, message: String) -> void:
	if not ok:
		push_error(message)
		_failures += 1


func _frame(width: int, height: int) -> Dictionary:
	return {"width": width, "height": height, "matrix": [1, 0, 0, 1, 0, 0],
		"clip": {"x": 0, "y": 0, "width": width, "height": height}}


func _dialogue() -> void:
	var layer := {"id": "words", "kind": "text", "binding": "dialogue", "style": {"fontSize": 20}, "frame": _frame(480, 120)}
	var dialogue := Dialogue.new(_style, _assets, {"width": 960, "height": 540, "layers": [layer],
		"indicator": {"assetId": "next", "width": 24}})
	dialogue.theme = _style
	root.add_child(dialogue)
	dialogue.set_can_advance(true)
	var text := "河畔的灯火照着小船。".repeat(24)
	dialogue.say({"text": text, "duration": 8.0, "fontSize": 20, "textMotion": {"runs": [], "waveLength": 20}}, false)
	dialogue.set_process(false)
	dialogue._process(4.0)
	var body := dialogue._body
	var panel := dialogue._page.body
	var lines := body.get_line_count()
	var shown := body.visible_characters
	var motion := dialogue._rich_text.motion
	panel.size = Vector2(200, 80)
	_check(body.size == panel.size and body.get_line_count() > lines, "正文未随面板重新换行")
	_check(shown > 0 and shown == body.visible_characters and dialogue._shown == shown and not dialogue.complete(), "逐字进度丢失")
	_check(dialogue._rich_text.motion == motion and motion.elapsed == 4.0 and dialogue._elapsed == 4.0, "文字动画重新开始")
	var bar := body.get_v_scroll_bar()
	_check(bar.value > 0 and dialogue._rich_text._indicator_id.is_empty(), "逐字滚动或继续提示时机错误")
	dialogue.finish_text()
	var finished_lines := body.get_line_count()
	bar.value = (bar.max_value - bar.page) * 0.5
	var progress := bar.value / (bar.max_value - bar.page)
	panel.size = Vector2(960, 540)
	panel.size = Vector2(160, 64)
	_check(body.get_line_count() > finished_lines and is_equal_approx(bar.value, roundf((bar.max_value - bar.page) * progress)), "正文滚动进度丢失")
	_check(dialogue._rich_text._indicator_id == "next" and body.get_parsed_text() == text + " ", "句末继续提示丢失或重复")
	bar.value = bar.max_value
	panel.size = Vector2(250, 110)
	_check(is_equal_approx(bar.value + bar.page, bar.max_value), "阅读到末尾后继续提示被滚出视口")
	var surface := dialogue.get_theme_stylebox("panel")
	dialogue.clear(true)
	dialogue.say({"text": "下一句"}, true)
	_check(_assets.reads == 1 and body.get_parsed_text() == "下一句 ", "同一继续图标重复取图或下一句没有显示图标")
	_check(dialogue.get_theme_stylebox("panel") == surface, "相邻台词重新创建了透明底板")
	dialogue._page.indicator = {"assetId": "missing", "width": 24}
	dialogue.clear(true)
	dialogue.say({"text": "换图"}, true)
	_check(_assets.reads == 2 and body.get_parsed_text() == "换图", "更换不可用图标后仍然显示上一张图")
	dialogue._page.indicator = {"assetId": "next", "width": 12}
	dialogue.clear(true)
	dialogue.say({"text": "恢复"}, true)
	_check(_assets.reads == 3 and dialogue._rich_text._indicator_size == Vector2i(12, 6), "图标恢复未重新计算大小")
	dialogue.clear()
	_check(dialogue._rich_text._indicator_texture == null, "关闭对白后仍持有继续图标")
	dialogue.say({"text": "屏幕文字", "place": {"x": 0.5, "y": 0.5, "width": 0.5}}, true)
	var screen_rect := body.get_rect()
	panel.size = Vector2(320, 80)
	_check(body.get_rect() == screen_rect, "正文面板影响了屏幕定位文字")
	dialogue.free()
	var basic := Dialogue.new(_style, _assets)
	root.add_child(basic)
	basic.say({"text": "第一句"}, true)
	var paper := basic.get_theme_stylebox("panel")
	basic.clear(true)
	basic.say({"text": "第二句"}, true)
	_check(basic.get_theme_stylebox("panel") == paper, "相同样式的对白底板没有复用")
	var saved := _style.opacity
	_style.opacity = 0.2
	basic.layout()
	_check(basic.get_theme_stylebox("panel") != paper and is_equal_approx(basic._paper.bg_color.a, 0.2), "复用对白框后透明度更新失效")
	_style.opacity = saved
	basic.free()


func _flowchart(custom: bool) -> void:
	var group := {"id": "group", "viewId": "inside", "x": 60, "y": 60, "width": 180, "height": 60}
	var graph := {"views": [{"id": "", "width": 1600, "height": 960, "nodes": [group], "edges": []},
		{"id": "inside", "width": 1800, "height": 960, "nodes": [], "edges": []}],
		"line": {}, "lockUnread": false, "vertical": false, "verticalBar": true, "controls": true, "showProgress": true,
		"controlsRect": {"x": 24, "y": 316, "width": 616, "height": 38},
		"viewport": {"x": 16, "y": 0, "width": 584, "height": 292}, "scrollbar": {"x": 16, "y": 300, "width": 584, "height": 16}}
	if custom:
		graph.relativeViewport = {"x": 0.125, "y": 0.25, "width": 0.75, "height": 0.5}
		graph.scrollStyle = {"rect": {"x": 0.25, "y": 0.75, "width": 0.5, "height": 0.0625}}
	var layer := {"id": "flow", "kind": "flowchart", "style": {}, "frame": _frame(640, 360), "graph": graph}
	var page := {"width": 960, "height": 540, "layers": [layer]}
	var chart := Flowchart.new(_style, _assets, StoryState.new(), {"flowchart": {"page": page}}, [])
	root.add_child(chart)
	var board := chart._map
	board._move_to(Vector2(110, 90))
	board._enter(group)
	board._zoom_by(0.2)
	board._move_to(Vector2(320, 180))
	board.size = Vector2(3000, 3000)
	_check(board._scroll == Vector2.ZERO, "视口大于画布时仍有偏移")
	board.size = Vector2(800, 480)
	var viewport := Rect2(100, 120, 576, 196) if custom else Rect2(16, 0, 744, 412)
	var rail := Rect2(200, 360, 400, 30) if custom else Rect2(16, 420, 744, 16)
	_check(board._viewport.get_rect() == viewport and board._main.get_rect() == rail, "流程图视口或主滚动条位置错误")
	_check(board._side.position == viewport.position + Vector2(viewport.size.x + 8, 0) and board._side.size.y == viewport.size.y, "侧滚动条尺寸错误")
	_check(board._back.position == viewport.position + Vector2(8, 4) and board._row.position.y == (316 if custom else 436), "浏览按钮没有跟随视口")
	_check(board._view_id == "inside" and is_equal_approx(board._zoom, 1.2) and board._scroll == Vector2(320, 180), "子图、缩放或滚动位置丢失")
	_check(board._canvas.visible_area.size.is_equal_approx(viewport.size / board._zoom) and board._main._page == viewport.size.x, "画布裁剪范围或翻页容量错误")
	var keys: Array[int] = []
	var page_key := func(key: Key) -> bool:
		keys.append(key)
		return key == KEY_RIGHT
	var owner := chart._page.active_panel(false)
	chart.paused = true
	chart.key_pressed(KEY_RIGHT, page_key)
	_check(keys.is_empty() and chart._page.active_panel(false) == null and chart._page.active_panel(true) == owner, "弹窗遮挡时仍向背景图分派按键或丢失页面实例")
	chart.paused = false
	chart.key_pressed(KEY_RIGHT, page_key)
	_check(keys == [KEY_RIGHT] and board._scroll == Vector2(320, 180), "流程图没有优先处理作者绑定的按键")
	chart.key_pressed(KEY_LEFT, page_key)
	_check(keys == [KEY_RIGHT, KEY_LEFT] and board._scroll == Vector2(256, 180), "未绑定的方向键没有交给玩家剧情图")
	chart.key_pressed(KEY_ESCAPE, page_key)
	_check(keys.size() == 2 and owner != null and chart._page.active_panel(false) == owner, "返回父图不应触发本页按键或重建页面")
	_check(board._view_id.is_empty() and board._scroll == Vector2(110, 90), "返回父图时丢失浏览位置")
	chart.free()


func _spine(source: Dictionary, expected: Vector2) -> void:
	var spine := TitleSpine.new()
	spine.size = Vector2(200, 100)
	spine.setup({"file": "res://project.godot", "frames": [[], []], "textures": [], "duration": 1.0,
		"speed": 1.0, "loop": true, "resize": source.merged({"width": 200, "height": 100})})
	root.add_child(spine)
	spine._process(0.75)
	spine.size = Vector2(150, 250)
	_check((spine._mesh_transform * Vector2(120, 60)).is_equal_approx(expected), "标题骨骼的比例或原点错误")
	spine.size = Vector2(200, 100)
	_check(spine._mesh_transform.is_equal_approx(Transform2D.IDENTITY) and spine._time == 0.75 and spine._index == 1, "骨骼尺寸还原后动画发生跳变")
	spine.free()


func _run() -> void:
	_style.resize(Vector2(960, 540), 1.0)
	_dialogue()
	_flowchart(false)
	_flowchart(true)
	_spine({"boundsWidth": 100, "boundsHeight": 100}, Vector2(105, 140))
	_spine({"originX": 0.25, "originY": 0.8}, Vector2(107.5, 180))
	print("宿主尺寸联动失败数 ", _failures)
	quit(1 if _failures else 0)
