extends SceneTree

const Assets = preload("res://stage_assets.gd")
const StageStyle = preload("res://stage_style.gd")
const GameMenu = preload("res://stage_game_menu.gd")
const Confirmation = preload("res://stage_confirmation.gd")
const Dialogue = preload("res://stage_dialogue_page.gd")
const Choice = preload("res://stage_choice.gd")
const Page = preload("res://stage_page.gd")
const Menu = preload("res://stage_menu.gd")
const StoryState = preload("res://story_state.gd")
const FRAME := {"width": 200, "height": 40, "matrix": [1, 0, 0, 1, 10, 20],
	"clip": {"x": 0, "y": 0, "width": 200, "height": 40}}
const LEVEL := {"base": {"kind": "variable", "variableId": "level"}, "parameters": ["level"], "initial": 0.25}
const READY := {"base": {"kind": "variable", "variableId": "ready"}, "parameters": ["ready"], "initial": true}
const STYLE := {"fontSize": 20, "textColor": "#ffffff", "hoverTextColor": "#ff0000"}

var _failures := 0
var _events: Array[String] = []
var _messages: Array[String] = []
var _state := StoryState.new()
var _assets := Assets.new({})


class PageAssets extends Assets:
	var design := GradientTexture1D.new()
	var alternate := GradientTexture1D.new()

	func _init() -> void:
		super({})

	func image(asset_id: String) -> Texture2D:
		match asset_id:
			"design": return design
			"alternate": return alternate
		return null


func _initialize() -> void:
	_run.call_deferred()


func _check(ok: bool, label: String) -> void:
	if not ok:
		push_error(label)
		_failures += 1


func _matches(condition: Dictionary) -> bool:
	return _state.variables[condition.variableId] > condition.value


func _layer(id: String, kind: String, fields: Dictionary = {}) -> Dictionary:
	return {"id": id, "kind": kind, "frame": FRAME, "style": STYLE, "text": id}.merged(fields, true)


func _check_confirmation() -> void:
	var style := StageStyle.new({}, _assets)
	style.resize(Vector2(960, 540), 1.0)
	var cropped := FRAME.merged({"clip": FRAME.clip.merged({"width": 100}, true)}, true)
	var layers := [_layer("question", "text", {"frame": cropped}), _layer("yes", "button", {"button": {"action": "confirmYes"}}),
		_layer("no", "button", {"button": {"action": "confirmNo"}})]
	var page := {"escape": false, "backdrop": true, "content": ["question"], "layers": layers, "labels": [{"id": "question", "input": "prompt"}]}
	var book := {"release": true, "width": 960, "height": 540, "ui": {"confirmations": [page]}}
	var overlay := Confirmation.new(style, _assets, book)
	root.add_child(overlay)
	var call := {"page": 0, "message": "继续吗？", "inputs": {"prompt": "继续吗？"}}
	var replies: Array[String] = []
	var accept := func(): replies.append("yes")
	overlay.present(call, accept)
	_check(overlay.visible and overlay._page._items[0].label.text == call.message, "自定义文字端口没有显示调用输入")
	overlay.key_pressed(KEY_ESCAPE)
	_check(overlay.visible, "页面停用 Esc 后仍可退出")
	var click := InputEventMouseButton.new()
	click.button_index = MOUSE_BUTTON_LEFT
	click.pressed = true
	click.position = Vector2(30, 30)
	overlay._gui_input(click)
	_check(overlay.visible, "点击弹窗正文不应触发背景取消")
	click.position = Vector2(160, 30)
	overlay._gui_input(click)
	_check(not overlay.visible and replies.is_empty(), "点击已裁掉的正文区域应按背景取消操作")
	overlay.present(call, accept)
	overlay.key_pressed(KEY_ENTER)
	_check(not overlay.visible and replies.is_empty(), "默认焦点应留在取消按钮")
	overlay.present(call, accept)
	overlay.present(call, func(): replies.append("duplicate"))
	overlay.key_pressed(KEY_TAB)
	overlay.key_pressed(KEY_ENTER)
	_check(not overlay.visible and replies == ["yes"], "键盘确定只应恢复最初的操作一次")
	overlay.present(call, accept)
	overlay.set_paused(true)
	overlay._answer("confirmYes")
	_check(overlay.visible and replies.size() == 1, "暂停时不应提交确认")
	overlay.discard()
	overlay.set_paused(false)
	overlay._answer("confirmYes")
	_check(replies.size() == 1, "重启后旧确认请求不应执行")
	overlay.free()


func _menu(book: Dictionary, style: StageStyle) -> GameMenu:
	style.resize(Vector2(960, 540), 1.0)
	var menu := GameMenu.new(style, _assets, book)
	menu.requested.connect(func(action: String): _events.append(action))
	menu.feedback.connect(func(message: String): _messages.append(message))
	root.add_child(menu)
	menu.show_title()
	return menu


func _images() -> void:
	var assets := PageAssets.new()
	var style := StageStyle.new({}, assets)
	var source := {"base": {"kind": "variable", "variableId": "picture"}, "parameters": ["picture"], "initial": ""}
	var bound := _layer("bound", "image", {"assetId": "design", "bindings": {"image": source}})
	var legacy := _layer("legacy", "image", {"assetId": "design", "bindings": {"image": source.merged({"fallbackImage": true})}})
	var page := Dialogue.new(style, assets, {"width": 960, "height": 540, "layers": [bound, legacy]}, false)
	root.add_child(page)
	page.update_opacity({"picture": ""}, 1.0)
	_check(page._items[0].surfaces.idle is StyleBoxFlat and page._items[1].surfaces.idle.texture == assets.design, "显式清空与素材参数的默认图片混淆")
	page.update_opacity({"picture": "alternate"}, 1.0)
	_check(page._items[0].surfaces.idle.texture == assets.alternate, "换图没有刷新状态皮肤")
	page.update_opacity({"picture": "missing"}, 1.0)
	_check(page._items[0].surfaces.idle.texture == assets.design, "缺图未退回设计图片")
	page.free()


func _movement(distance: float) -> Dictionary:
	var source := LEVEL.merged({"modifiers": [{"kind": "number", "operation": "multiply", "value": distance / 960.0},
		{"kind": "number", "operation": "add", "value": (10.0 - distance * 0.25) / 960.0}]})
	return {"nodes": [{"id": "moving", "rank": 0, "values": {"x": 0.0, "y": 20.0 / 540.0, "width": 200.0 / 960.0, "height": 40.0 / 540.0},
		"bindings": {"x": source}}]}


func _moving_choice(style: StageStyle, list: Dictionary) -> void:
	var frame := FRAME.merged({"layoutId": "moving"})
	var data := {"width": 960, "height": 540, "layout": _movement(2000), "narration": [], "before": [], "list": list.merged({"frame": frame}, true), "after": []}
	var menu := Menu.new(style, _assets, data)
	var picks: Array[int] = []
	menu.picked.connect(func(index: int): picks.append(index))
	root.add_child(menu)
	menu.offer("", ["继续"])
	_state.write("level", 0.75)
	_check(not menu.key_pressed(KEY_1) and not menu.key_pressed(KEY_DOWN), "列表移出画布后仍拦截键盘")
	menu._pick(0)
	_check(picks.is_empty(), "列表不可见时仍能选择剧情分支")
	_state.write("level", 0.25)
	_check(menu.key_pressed(KEY_1) and picks == [0], "列表恢复后数字键没有重新启用")
	menu.free()


func _layout_edges() -> void:
	var style := StageStyle.new({}, _assets)
	var context := Page.context_for(style)
	context.variables = {"level": 0.5, "ready": true}
	var plan := {"nodes": [
		{"id": "outer", "rank": 0, "values": {"x": 0, "y": 0, "width": 1, "height": 1, "scroll": "both"}, "bindings": {"scrollX": LEVEL}},
		{"id": "inner", "rank": 1, "parent": "outer", "values": {"x": 0, "y": 0, "width": 0.5, "height": 0.5, "scroll": "vertical"}},
		{"id": "background", "rank": 2, "parent": "inner", "background": true, "values": {"x": 0, "y": 0, "width": 1, "height": 1}},
		{"id": "action", "rank": 3, "parent": "inner", "values": {"x": 0, "y": -0.25, "width": 0, "height": 1.5}, "bindings": {"width": LEVEL}},
		{"id": "tail", "rank": 4, "parent": "outer", "values": {"x": 1.5, "y": 1.5, "width": 0.25, "height": 0.25}},
	]}
	var page := Page.new(style, _assets, {"width": 400, "height": 200, "layout": plan})
	var item := page.add_layer(_layer("action", "button", {"frame": FRAME.merged({"layoutId": "action"}), "button": {"action": "start"}}), "", true)
	var events: Array[String] = []
	page.requested.connect(func(action: String): events.append(action))
	root.add_child(page)
	var wheel := InputEventMouseButton.new()
	wheel.position = Vector2(30, 30)
	wheel.button_index = MOUSE_BUTTON_WHEEL_DOWN
	var inner: Dictionary = page._geometry.inner
	var outer: Dictionary = page._geometry.outer
	var backdrop: Transform2D = page._geometry.background.matrix
	_check(inner.minimum.y == -25 and inner.maximum.y == 25 and outer.scroll.x == 0.5, "负向溢出或绑定初始偏移不符")
	_check(page.scroll_at(wheel) and inner.scroll.y == 25 and outer.scroll.y == 0, "滚轮没有优先交给内层容器")
	_check(page._geometry.background.matrix == backdrop and item.origin.position.y == -50, "背景随前景一起滚动")
	_check(page.scroll_at(wheel) and outer.scroll.y == 40, "内层到底后外层没有接手")
	wheel.shift_pressed = true
	_check(not page.scroll_at(wheel) and outer.scroll.x == 0.5, "滚轮改写了跟随参数的轴")
	wheel.shift_pressed = false
	page.set_reading("", true)
	_check(not page.scroll_at(wheel) and not page.activate_first("start"), "暂停仍可滚动或操作")
	page.set_reading("", false)
	item.button.grab_focus()
	var click := InputEventMouseButton.new()
	click.button_index = MOUSE_BUTTON_LEFT
	click.position = Vector2(30, 30)
	click.pressed = true
	root.push_input(click, true)
	_check(page._pressed == "action", "重排测试没有按下目标按钮")
	context.variables.level = 0.75
	context.changed.emit("level")
	click.pressed = false
	root.push_input(click, true)
	_check(events.is_empty() and page._pressed.is_empty(), "重排后旧的按下事件仍被提交")
	context.variables.level = 0
	context.changed.emit("level")
	_check(not item.origin.visible and item.button.disabled and not item.button.has_focus() and not page.activate_first("start"), "零宽度按钮仍可操作")
	context.variables.level = 0.75
	context.changed.emit("level")
	_check(item.node.size == Vector2(150, 150) and item.button.size == item.node.size and item.label.size == item.node.size, "零宽度恢复未同时刷新文本和输入区域")
	_check(page.activate_first("start") and events == ["start"], "重新显示后未恢复键盘输入")
	page.free()


func _run() -> void:
	_layout_edges()
	_images()
	var text := _layer("caption", "text", {"bindings": {"text": {"initial": "", "parameters": ["ready"], "base": {"kind": "template",
		"parts": [{"kind": "content", "binding": "title"}, " / ", {"kind": "variable", "variableId": "ready"}]}}},
		"opacity": [{"player": true}], "frame": FRAME.merged({"layoutId": "moving"})})
	var unsupported := _layer("options", "button", {"button": {"action": "unsupported", "tooltip": "选项"}})
	var icon := _layer("icon", "text", {"actionOwner": "options", "owner": "options"})
	var start := _layer("begin", "button", {"button": {"action": "start"}, "bindings": {"enabled": READY}})
	var ending := {"items": [icon, unsupported, _layer("home", "button", {"button": {"action": "mainMenu"}})]}
	var book := {"width": 960, "height": 540, "name": "航线", "release": true,
		"variables": {"level": 0.25, "ready": true}, "preferences": {"dialogueOpacity": 0.5, "textSpeed": 25},
		"title": {"items": [text, icon, unsupported, start], "layout": _movement(100), "ending": ending}}
	var style := StageStyle.new({}, _assets)
	var dialogue := Dialogue.new(style, _assets, {"width": 960, "height": 540, "layout": _movement(100), "layers": [text, icon, unsupported,
		_layer("words", "text", {"binding": "dialogue"}), _layer("name", "text", {"binding": "speaker"}),
		_layer("reading", "button", {"button": {"action": "auto", "tooltip": "自动"}, "bindings": {"enabled": READY, "selected": {
			"condition": {"kind": "compare", "variableId": "level", "operator": "gt", "value": 0.5}, "parameters": ["level"], "initial": false}}}),
		_layer("save", "button", {"button": {"action": "save"}}),
		_layer("previous", "button", {"button": {"action": "rollback"}}),
		_layer("hint", "text", {"bindings": {"text": {"usesTooltip": true, "initial": "提示：", "base": {"kind": "template",
			"parts": ["提示：", {"kind": "content", "binding": "tooltip"}]}}}}),
		_layer("speed", "text", {"bindings": {"text": {"usesTextSpeed": true, "initial": "25", "format": {"version": 1},
			"base": {"kind": "preference", "key": "textSpeed"}}}})]}, true)
	dialogue.requested.connect(func(action: String): _events.append(action))
	dialogue.feedback.connect(func(message: String): _messages.append(message))
	var menu := _menu(book, style)
	root.add_child(dialogue)
	_state.setup({"variables": book.variables, "preferences": book.preferences})
	menu.bind_state(_state, _matches)
	var option := Button.new()
	option.text = "继续"
	var options: Array[Button] = [option]
	var list := {"id": "answers", "frame": FRAME, "style": STYLE, "skin": {}, "layouts": [{"capacity": 1,
		"gap": 0, "itemWidth": 200, "itemHeight": 40, "fontSize": 20, "caption": FRAME.clip}]}
	_moving_choice(style, list)
	var choice := Choice.new(style, _assets, {"width": 960, "height": 540, "layout": _movement(100), "narration": [], "before": [text],
		"list": list, "after": [_layer("bar", "progress", {"bindings": {"value": LEVEL}, "gates": [READY]})]}, "", options)
	root.add_child(choice)
	var title := menu._title
	for page in [title, dialogue]:
		_check(not page._items[1].node.is_visible_in_tree() and not page._inputs.options.button.is_visible_in_tree(), "发布态未同时隐藏不可用按钮及其附属层")
		page.activate("options")
		_check(not page.activate_first("unsupported"), "发布态不能通过键盘激活无效操作")
	_check(_events.is_empty() and _messages.is_empty(), "发布态不能发出试玩提示或操作")
	_check(title.activate_first("start"), "标题开始按钮未就绪")
	dialogue.activate("save")
	_check(_events == ["start", "slots"], "正文存档未沿用正式标题的存读档入口")
	dialogue.activate("previous")
	_check(_events == ["start", "slots", "back"], "正文回退没有送入剧情历史")
	var reading: Dictionary = dialogue._inputs.reading
	dialogue._hover("reading", true)
	_check(reading.state == "hover" and reading.label.get_theme_color("font_color") == Color.RED, "按钮未应用悬停样式")
	_check(dialogue._tips[0].label.text == "提示：自动", "文字模板未收到按钮提示")
	dialogue._press("reading", true)
	_check(reading.state == "pressed", "按钮未显示按下状态")
	dialogue._hover("save", true)
	dialogue.reset_hover()
	dialogue._clicked("reading")
	_check(reading.state == "idle" and dialogue._inputs.save.state == "idle" and _events == ["start", "slots", "back"],
		"换句没有分别清理按下和悬停的按钮，或触发了旧点击")
	_state.preferences.textSpeed = 50
	dialogue._process(0.0)
	_check(dialogue._items.back().label.text == "50" and dialogue._tips[0].label.text == "提示：", "文字速度或离开提示后未刷新")
	_state.write("level", 0.75)
	_check(reading.state == "selected" and choice._items[2].face.size.x == 150, "条件与进度没有随参数更新")
	_state.write("ready", false)
	_check(reading.button.disabled and not title.activate_first("start") and not choice._items[2].origin.visible, "禁用或显隐未同步")
	_state.preferences.dialogueOpacity = 0.75
	_state.preferences_changed.emit(false, false, true)
	for page in [title, dialogue, choice]:
		var caption: Dictionary = page._items[0]
		_check(caption.label.text == "航线 / 否" and caption.origin.position.x == 60 and caption.node.modulate.a == 0.75, "跨页文字、坐标或偏好更新不同步")
	_check(_state.restore(book.variables.duplicate()), "无法恢复初始变量")
	_check(not reading.button.disabled and reading.state == "idle" and choice._items[2].origin.visible, "恢复存档后仍在读取旧变量")
	_check(dialogue.body != null and dialogue.speaker != null and option.find_children("*", "Label", true, false).size() == 1, "正文或选项承载节点不完整")
	menu.show_slots([], true)
	_check(not menu._slot_message.text.contains("试玩"), "发布存档页仍包含试玩提示")
	menu.hide_slots()
	var preview := _menu(book.merged({"release": false}, true), StageStyle.new({}, _assets))
	preview._title.activate("options")
	_check(_messages.size() == 1 and _messages[0].contains("暂不支持"), "独立试玩舞台缺少操作诊断")
	_check(not title._inputs.options.button.is_visible_in_tree(), "不同舞台共享了发布标记")
	menu.show_title(true)
	_check(not title.is_inside_tree() and not menu._title._items[0].origin.visible, "结束页未替换标题或仍有无效按钮装饰")
	menu.set_paused(true)
	_check(not menu._title.activate_first("mainMenu"), "暂停中仍能操作结束页")
	menu.set_paused(false)
	_check(menu._title.activate_first("mainMenu") and _events.back() == "title", "结束页返回标题的分发不正确")
	_check(menu.key_pressed(KEY_ESCAPE) and _events.back() == "title", "结束页 Esc 应返回标题而非重新试玩")
	menu.show_title()
	_check(menu._title.activate_first("start") and _events.back() == "start", "结束页返回后开始操作失效")
	var standard := _menu(book.merged({"title": {"items": []}}, true), StageStyle.new({}, _assets))
	_events.clear()
	_check(standard._focus_target != null and standard.key_pressed(KEY_ENTER) and _events == ["start"], "默认标题的键盘入口失效")
	for page in [standard, preview, choice, dialogue, menu]:
		page.free()
	_check_confirmation()
	await process_frame
	_check(root.get_child_count() == 0, "测试结束后有未释放的页面")
	print("通用页面运行失败数 %d" % _failures)
	quit(0 if _failures == 0 else 1)
