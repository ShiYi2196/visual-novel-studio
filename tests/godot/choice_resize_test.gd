extends SceneTree

const Assets = preload("res://stage_assets.gd")
const StageStyle = preload("res://stage_style.gd")
const Page = preload("res://stage_page.gd")
const Menu = preload("res://stage_menu.gd")
const DESIGN := Vector2(1024, 512)
const FRAME := {"matrix": [1, 0, 0, 1, 0, 0], "width": 320, "height": 258,
	"clip": {"x": 0, "y": 0, "width": 320, "height": 258}}

var _failures := 0


class ChoiceAssets extends Assets:
	var paper := GradientTexture2D.new()

	func _init() -> void:
		super({})
		paper.gradient = Gradient.new()
		paper.width = 100
		paper.height = 100

	func image(asset_id: String) -> Texture2D:
		return paper if asset_id == "paper" else null


func _initialize() -> void:
	_run.call_deferred()


func _check(ok: bool, message: String) -> void:
	if not ok:
		push_error(message)
		_failures += 1


func _source(identity: String, initial: float) -> Dictionary:
	return {"base": {"kind": "variable", "variableId": identity}, "parameters": [identity], "initial": initial}


func _menu(rules: Dictionary, bindings := {}) -> Menu:
	var assets := ChoiceAssets.new()
	var style := StageStyle.new({}, assets)
	style.resize(DESIGN, 1.0)
	var values := {"x": 0, "y": 0, "width": FRAME.width / DESIGN.x, "height": FRAME.height / DESIGN.y}
	var answers := {"id": "ui:choice/answers", "rank": 0, "values": values,
		"bindings": {"width": _source("width", values.width), "height": _source("height", values.height)}}
	var prompt := {"id": "ui:say/prompt", "rank": 0, "values": values.merged({"y": 0.75, "height": 0.25}, true),
		"bindings": {"width": _source("promptWidth", values.width)}}
	var narration := {"id": "prompt", "kind": "text", "style": {"fontSize": 20}, "prompt": true,
		"frame": FRAME.merged({"layoutId": prompt.id})}
	var layout := {"capacity": 3, "overflow": false, "itemWidth": 320, "itemHeight": 80, "gap": 9,
		"fontSize": 20, "caption": {"x": -31, "y": 20, "width": 351, "height": 60}}
	if rules.has("itemHeight"):
		layout = {"capacity": 5, "overflow": false, "itemWidth": 320, "itemHeight": 48, "gap": 0,
			"fontSize": 36, "caption": {"x": 12, "y": 6, "width": 296, "height": 36}}
	var list := {"id": "answers", "frame": FRAME.merged({"layoutId": answers.id}), "style": {"fontSize": rules.fontSize}, "bindings": bindings,
		"skin": {"idle": "paper", "fit": "cover"}, "reflow": rules, "layouts": [layout]}
	var menu := Menu.new(style, assets, {"width": DESIGN.x, "height": DESIGN.y, "before": [], "after": [], "list": list,
		"layout": {"nodes": [answers]}, "narrationLayout": {"nodes": [prompt]}, "narration": [narration]})
	menu.theme = style
	root.add_child(menu)
	menu.offer("请选择", ["同名选项", "同名选项", "同名选项"])
	return menu


func _resize(menu: Menu, area: Vector2) -> void:
	var context := Page.context_for(menu._style)
	context.variables.width = area.x / DESIGN.x
	context.variables.height = area.y / DESIGN.y
	context.changed.emit("height")
	await process_frame
	await process_frame


func _automatic_height() -> void:
	var menu := _menu({"fontSize": 20, "gapY": 9.9, "caption": {"x": -0.1, "y": 0.25, "width": 1.3, "height": 0.9}},
		{"fontSize": _source("font", 20)})
	var picks: Array[int] = []
	menu.picked.connect(func(index: int): picks.append(index))
	var choice := menu._choice
	var last := menu._options[2]
	var caption := choice._captions[last]
	var bar := choice.scroll.get_v_scroll_bar()
	await process_frame
	_check(choice.scroll.size == Vector2(320, 258) and last.size == Vector2(320, 80), "初始列表应使用裁剪后的宽高")
	_check(last.position.y == 178 and not bar.visible, "刚好容纳三项时出现滚动条或间距错误")
	var context := Page.context_for(menu._style)
	var initial_face: StyleBox = choice._option_faces.idle
	context.variables.promptWidth = 0.25
	context.changed.emit("promptWidth")
	_check(choice._items[0].label.size == Vector2(256, 128) and choice._items[0].label.text == "请选择", "提示语未按对白页独立重排")
	_check(choice._option_faces.idle == initial_face, "单独调整提示语时重复生成了列表皮肤")
	last.grab_focus()
	await _resize(menu, Vector2(218, 100))
	_check(choice._layout.capacity == 2 and bar.visible and bar.page == 100 and bar.max_value == 150, "缩小时容量或滚动范围错误")
	_check(last.size == Vector2(200, 44) and last.position.y == 106, "溢出时应留出 18 像素并按可选项数重排行高")
	_check(caption.get_rect() == Rect2(-19, 11, 219, 33), "负字框坐标截断或右下边界裁剪错误")
	_check(last.has_focus() and choice.scroll.scroll_vertical == 50, "缩小时末项焦点没有滚入视口")
	var face := last.get_theme_stylebox("normal") as StyleBoxTexture
	_check(face != null and face.region_rect.size.is_equal_approx(Vector2(100, 22)), "焦点皮肤沿用了旧裁剪尺寸")
	context.variables.font = 40
	context.changed.emit("font")
	await process_frame
	await process_frame
	_check(choice._layout.capacity == 1 and last.size == Vector2(200, 64) and last.position.y == 146, "单独更新字号未重新计算行高和容量")
	_check(caption.get_theme_font_size("font_size") == 40 and caption.size.y == 48, "新字号或字框高度错误")
	_check(choice.scroll.scroll_vertical == 110 and bar.max_value == 210, "字体增大后焦点被遮挡，偏移 %s，上限 %s，可见长度 %s，焦点 %s" % [choice.scroll.scroll_vertical, bar.max_value, bar.page, last.has_focus()])
	await _resize(menu, Vector2(320, 258))
	_check(not bar.visible and choice.scroll.scroll_vertical == 0 and last.size == Vector2(320, 80), "放大后未回收滚动条占宽和偏移")
	_check(last == menu._options[2] and caption == choice._captions[last] and last.has_focus(), "重排替换了按钮、字框或焦点")
	_check(caption.get_rect() == Rect2(-31, 20, 351, 60), "往返重排累积了字框取整误差")
	menu.key_pressed(KEY_ENTER)
	_check(picks == [2], "同名选项重排后未按原始索引提交一次")
	menu.free()


func _fixed_height() -> void:
	var menu := _menu({"fontSize": 56, "gapY": 0, "itemHeight": 48.8})
	var choice := menu._choice
	var last := menu._options[2]
	var caption := choice._captions[last]
	await _resize(menu, Vector2(130, 40))
	_check(last.size == Vector2(112, 48) and last.position.y == 96, "固定行高或零间距错误")
	_check(caption.get_rect() == Rect2(12, 6, 88, 36) and caption.get_theme_font_size("font_size") == 28, "默认边距或列表高度对字号的限制错误")
	choice.scroll.scroll_vertical = 104
	await _resize(menu, Vector2(160, 120))
	_check(choice.scroll.scroll_vertical == 24 and caption.get_theme_font_size("font_size") == 36, "无焦点时偏移或字号未按当前尺寸限制")
	await _resize(menu, Vector2(160, 144))
	_check(last.size == Vector2(160, 48) and caption.size == Vector2(136, 36), "固定行高列表恢复后默认字框未扩展")
	menu.free()


func _run() -> void:
	await _automatic_height()
	await _fixed_height()
	print("选项重排失败数 %d" % _failures)
	quit(0 if _failures == 0 else 1)
