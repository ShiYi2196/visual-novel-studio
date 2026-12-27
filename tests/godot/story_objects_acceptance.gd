extends SceneTree

const PlayerScene = preload("res://main.tscn")
const TextFormat = preload("res://ui_text_format.gd")

var _player: Node
var _directory := ""
var _errors: Array[String] = []
var _checks := 0
var _samples := []
var _last := {}
var _packets := 0


func _initialize() -> void:
	_run.call_deferred()


func _check(condition: bool, message: String) -> void:
	_checks += 1
	if not condition:
		_errors.append(message)
		push_error(message)


func _position(info: Dictionary) -> void:
	_packets += 1
	_last = info.duplicate(true)


func _watched(identity: String) -> Dictionary:
	for item: Dictionary in _last.get("componentWatch", {}).get("instances", []):
		if item.mountId == identity:
			return item
	return {}


func _watch_counter(suffix: String, base: int, count: int) -> void:
	var item := _watched("onstage_" + suffix)
	_check(item.get("active", false) and item.get("graphId") == "runtime_counter", suffix + " 未收到正确的组件身份或启用状态")
	var state: Dictionary = item.get("state", {})
	_check(state.size() == 3 and state.get("base") == base and state.get("count") == count, suffix + " 的私有状态不符")
	_check(item.get("timers", {}) == {"tick": count}, suffix + " 的定时次数不符")


func _key(code: Key) -> void:
	for down in [true, false]:
		var event := InputEventKey.new()
		event.keycode = code
		event.pressed = down
		root.push_input(event, true)


func _formats() -> void:
	_check(TextFormat.display(-1.25, {"decimals": 1}) == "-1.3", "负数中点舍入错误")
	_check(TextFormat.display(-0.001, {"zeroText": "零"}) == "0", "舍入至零不应保留负号或走零值分支")
	_check(TextFormat.display(0.425, {"number": "percent", "decimals": 0}) == "42%", "百分比舍入精度错误")
	_check(TextFormat.display(0.42, {"number": "percent", "decimals": 1, "trimZeros": false}) == "42.0%", "百分比未保留小数位")
	var options := {"prefix": "[", "suffix": "]", "zeroText": "零", "emptyText": "空", "falseText": "否"}
	_check(TextFormat.display(0, options) == "零" and TextFormat.display(false, options) == "[否]", "零值和开关分支混淆")
	_check(TextFormat.display("", options) == "空" and TextFormat.display("灯", options) == "[灯]", "空文本或前后缀错误")


func _has_ink(image: Image, bounds: Rect2) -> bool:
	var scale := Vector2(image.get_size()) / root.get_visible_rect().size
	var area := Rect2i(Rect2(bounds.position * scale, bounds.size * scale)).grow(-3)
	area = area.intersection(Rect2i(Vector2i.ZERO, image.get_size()))
	var bright := 0
	var dark := 0
	for row in range(area.position.y, area.end.y):
		for column in range(area.position.x, area.end.x):
			var light := image.get_pixel(column, row).get_luminance()
			if light > 0.7:
				bright += 1
			elif light < 0.3:
				dark += 1
			if bright >= 30 and dark >= 30:
				return true
	return false


func _check_progress_pixels(image: Image, bounds: Rect2, ratio: float) -> void:
	var scale := Vector2(image.get_size()) / root.get_visible_rect().size
	if not root.get_visible_rect().encloses(bounds) or not bounds.has_area():
		_check(false, "截图中进度条越界或没有尺寸")
		return
	for fraction: float in [.25, .45, .55, .75]:
		var point := Vector2i((bounds.position + bounds.size * Vector2(fraction, .5)) * scale)
		var filled := image.get_pixelv(point).get_luminance() > .5
		_check(filled == (fraction < ratio), "截图中进度条比例 %s 在 %s 处颜色错误" % [ratio, fraction])


func _hud_values(image: Image = null) -> Dictionary:
	var hud: Control = _player.stage._hud
	var values := {}
	if hud == null:
		return values
	_check(hud._items.size() == _player.story._book.hud.layers.size(), "常驻画布未加载全部图层")
	for entry: Dictionary in hud._items:
		var item: Dictionary = entry.layer
		var tile: Control = entry.node
		if tile == null:
			_check(false, "找不到常驻组件：" + item.id)
			continue
		if item.kind == "image":
			values.image = tile.is_visible_in_tree()
			if image != null and values.image:
				var face: Panel = entry.face
				var surface := face.get_theme_stylebox("panel") as StyleBoxTexture
				_check(surface != null and surface.texture != null and face.is_visible_in_tree(), "条件图片未加载")
		elif item.kind == "progress" and tile.is_visible_in_tree() and tile.size.x > 0.0:
			var fill: Panel = tile.get_child(0)
			var ratio := fill.size.x / tile.size.x
			values.progress = ratio
			_check(fill.is_visible_in_tree() == (ratio > 0.0), "进度条填充层显隐错误")
			if image != null:
				_check_progress_pixels(image, tile.get_global_rect(), ratio)
		elif item.kind == "text" and tile.is_visible_in_tree():
			var caption: Label = tile.get_child(0)
			values[item.bindings.text.parameters[0]] = caption.text
			if image != null:
				var bounds := tile.get_global_rect()
				_check(root.get_visible_rect().encloses(bounds) and caption.get_line_count() == 1 and _has_ink(image, bounds),
					"截图中常驻文字被遮挡、换行或越界：" + caption.text)
	return values


func _check_hud(visits: int, lit: bool) -> void:
	var values := _hud_values()
	_check(values.get("link_visits") == "王生入席次数　%d" % visits, "入席次数显示错误：" + str(values))
	_check(values.get("link_lit") == "夜宴灯火　" + ("开启" if lit else "关闭"), "灯火显示错误：" + str(values))
	_check(values.get("link_notice") == ("提示　灯已亮" if lit else null), "条件文字未跟随点灯开关：" + str(values))
	_check(values.get("image") == (lit and visits == 1), "图片未同时遵守显示开关和入席条件")
	_check(is_equal_approx(values.get("progress", -1.0), clampf(visits / 2.0, 0.0, 1.0)), "入席进度错误：" + str(values))


func _check_progress_modifiers() -> void:
	var hud = _player.stage._hud
	var item := {"initial": .25, "base": {"kind": "variable", "variableId": "link_visits"}, "modifiers": [
		{"kind": "number", "operation": "add", "value": 3},
		{"kind": "number", "operation": "subtract", "value": 1},
		{"kind": "number", "operation": "multiply", "value": 4},
		{"kind": "clamp", "min": 0, "max": 6},
		{"kind": "number", "operation": "divide", "value": 8},
	]}
	var progress: Dictionary = hud._items.filter(func(entry): return entry.layer.kind == "progress").front()
	var before: Dictionary = progress.bound
	var design: Dictionary = progress.layer
	progress.layer = design.merged({"value": .25}, true)
	progress.bound = {}
	_check_progress_fill(hud, progress, .25, "未绑定进度条未使用设计值")
	progress.bound = {"value": hud._context.read(item)}
	_check_progress_fill(hud, progress, .75, "进度条修改器未依次应用")
	item.modifiers = [{"kind": "number", "operation": "add", "value": 2}]
	progress.bound = {"value": hud._context.read(item)}
	_check_progress_fill(hud, progress, 1.0, "进度条超出上限")
	item.modifiers = [{"kind": "number", "operation": "subtract", "value": 2}]
	progress.bound = {"value": hud._context.read(item)}
	_check_progress_fill(hud, progress, 0.0, "进度条低于下限")
	progress.layer = design
	progress.bound = before
	progress.state = ""
	hud._paint(progress, "idle")


func _check_progress_fill(hud: Control, progress: Dictionary, expected: float, label: String) -> void:
	progress.state = ""
	hud._paint(progress, "idle")
	_check(is_equal_approx(progress.face.size.x / progress.node.size.x, expected) and progress.face.visible == (expected > 0.0), label)


func _hud_controls() -> void:
	var stage = _player.stage
	var hud: Control = stage._hud
	if hud == null:
		_check(false, "常驻画布未挂载")
		return
	_check(hud.get_parent() == stage._frame and hud.get_global_rect().is_equal_approx(stage._drawing.get_global_rect()), "画布没有独立于镜头或缩放不一致")
	_check(hud.mouse_filter == Control.MOUSE_FILTER_IGNORE, "画布拦截了输入")
	for part: Control in hud.find_children("*", "Control", true, false):
		_check(part.mouse_filter == Control.MOUSE_FILTER_IGNORE, "画布组件拦截了输入：" + str(part.name))
	_key(KEY_H)
	_check(not hud.is_visible_in_tree(), "隐藏对白后画布未隐藏")
	_key(KEY_F8)
	_key(KEY_H)
	_check(not hud.is_visible_in_tree(), "纯净模式下恢复对白误显示画布")
	_key(KEY_F8)
	_check(hud.is_visible_in_tree(), "退出纯净模式未恢复画布")


func _links(visits: int, lit: bool, ticks: int, banquet: bool = true) -> void:
	var story = _player.story
	var line: String = story._line.get("id", "结束")
	var variables: Dictionary = _last.get("variables", {})
	_check(story._variables.get("link_visits") == visits and variables.get("link_visits") == visits, "%s 王生入席次数应为 %d" % [line, visits])
	_check(story._variables.get("link_lit") == lit and variables.get("link_lit") == lit, "%s 夜宴灯火应为 %s" % [line, lit])
	_check_hud(visits, lit)
	for event in ["show", "timer", "hide"]:
		var sender := _watched("link_send_" + event)
		var receiver := _watched("link_receive_" + event)
		_check(sender.is_empty() == (ticks < 0), "%s 王生联动发送端挂载错误 %s" % [line, event])
		_check(receiver.is_empty() == (not banquet), "%s 夜宴联动接收端挂载错误 %s" % [line, event])
		if event == "timer" and ticks >= 0:
			_check(sender.get("timers", {}).values() == [ticks], "%s 联动定时次数应为 %d" % [line, ticks])


func _shot(name: String) -> void:
	await process_frame
	await RenderingServer.frame_post_draw
	var image := root.get_texture().get_image()
	_check(root.visible and not image.is_empty(), "真实窗口没有画面 " + name)
	_check(image.save_png(_directory.path_join("objects-%s.png" % name)) == OK, "截图失败 " + name)
	var story = _player.story
	_samples.append({"name": name, "line": story._line.get("id", ""), "variables": story._variables.duplicate(),
		"instances": story._components.snapshot(), "componentWatch": _last.get("componentWatch", {}), "hud": _hud_values(image)})


func _counter(suffix: String, value: int, exits: int) -> void:
	var story = _player.story
	var current = story._variables["current_" + suffix]
	var left = story._variables["exits_" + suffix]
	_check(current == value, "%s 当前值应为 %s，实际为 %s" % [suffix, value, current])
	_check(left == exits, "%s 离开次数应为 %s，实际为 %s" % [suffix, exits, left])
	_check(story._components.snapshot().has("onstage_" + suffix) == (value != 0), suffix + " 的实例在场状态不符")


func _advance(line: String, through_hud: bool = false) -> void:
	var story = _player.story
	if through_hud:
		var hud: Control = _player.stage._hud
		var captions: Array = hud.find_children("*", "Label", true, false) if hud != null else []
		if captions.is_empty():
			_check(false, "没有可用于点击穿透检查的常驻文字")
			return
		var caption: Label = captions.front()
		for down in [true, false]:
			var click := InputEventMouseButton.new()
			click.button_index = MOUSE_BUTTON_LEFT
			click.position = caption.get_global_rect().get_center()
			click.global_position = click.position
			click.pressed = down
			root.push_input(click, true)
	else:
		story.command("advance")
	_check(story._waiting == "line" and story._line.get("id") == line, "没有到达 " + line)


func _check_exit_branch(source: Dictionary, suffix: String) -> void:
	var story = _player.story
	var book := source.duplicate(true)
	for identifier: String in book.nodes:
		var passage: Dictionary = book.nodes[identifier]
		if passage.kind != "passage" or passage.lines.is_empty() or passage.lines[0].id != "banquet":
			continue
		book.entryId = identifier
		passage.lines.resize(1)
		for action: Dictionary in passage.lines[0].actions:
			if suffix == "first" and action.kind == "show":
				action.actor.lifetime = "line"
			if suffix == "note" and action.kind == "visual":
				action.lifetime = "line"
		passage.next = "guard_exit"
		book.nodes.guard_exit = {"kind": "condition", "sceneId": passage.sceneId, "yes": "has_left", "no": "has_not_left",
			"condition": {"kind": "compare", "variableId": "exits_" + suffix, "operator": "eq", "value": 1}}
		for target: String in ["has_left", "has_not_left"]:
			book.nodes[target] = {"kind": "passage", "sceneId": passage.sceneId,
				"lines": [{"id": target, "text": "离场确认", "actions": []}]}
		story.setup(book, _player.stage, _player._audio)
		_player.stage.finish_text()
		_advance("has_left")
		_counter(suffix, 0, 1)
		story.shutdown()
		return
	_check(false, "未找到检查退场分支用的夜宴段落")


func _watch_cases(source: Dictionary) -> void:
	var story = _player.story
	var book := source.duplicate(true)
	var host: Dictionary = book.componentHost
	var counter: Dictionary = {}
	for owner: Dictionary in host.instances:
		if owner.id == "onstage_first":
			counter = owner
	if counter.is_empty():
		_check(false, "缺少计时验收实例")
		return
	counter.erase("target")
	counter.activeId = "watch_active"
	book.variables[counter.activeId] = true
	_check(book.variables.keys().all(func(identity): return identity is String), "观察夹具的参数标识须与剧情 JSON 一样为字符串")
	for block: Dictionary in host.programs.runtime_counter.blocks:
		for statement: Dictionary in block.statements.duplicate():
			if statement.get("effectId") == "writeState" and statement.args[0].value.begins_with("variable:"):
				block.statements.erase(statement)
	counter.events = [{"id": "tick", "event": "timer", "entry": "counter_timer", "interval": .01}]
	host.instances = [counter]
	story.setup(book, _player.stage, _player._audio)
	var initial: Dictionary = story._variables.duplicate()
	var before := _packets
	story.tick(.5)
	_check(_packets == before + 1 and story._variables == initial, "仅私有状态变化时应合并时间片发送一次")
	_watch_counter("first", 0, 50)
	story.command("save")
	_check(story.save_error.is_empty(), "私有计时器快存失败：" + story.save_error)
	before = _packets
	for frame in 5:
		story.tick(.01)
	_check(_packets == before, "高频计时逐帧发包")
	story.command("pause")
	_watch_counter("first", 0, 55)
	story.tick(1.0)
	_check(_packets == before + 1, "暂停未及时刷新或重复发包")
	story.command("resume")
	story.command("load")
	_watch_counter("first", 0, 50)
	_check(_packets == before + 2, "读档没有恰好刷新一次")
	_check(story._state.write("watch_active", false).is_empty(), "无法停用观察实例")
	story.tick(.01)
	_check(_watched("onstage_first").get("active") == false, "观察值未跟随实际开关")
	before = _packets
	story.tick(.5)
	_check(_packets == before, "停用实例仍发送计时包")
	story.shutdown()
	await _watch_limits(book, counter)


func _watch_limits(book: Dictionary, counter: Dictionary) -> void:
	var story = _player.story
	counter.state = {"text": "🌙".repeat(65), "complex": {}, "flag": false, "base": 0, "count": 0, "elapsed": 0, "seven": 7, "eight": 8, "nine": 9}
	for index in 8:
		counter.events.append({"id": "extra_%d" % index, "event": "timer", "entry": "counter_timer", "interval": 1.0})
	for index in 48:
		var extra := counter.duplicate(true)
		extra.id = "mount_%d" % index
		extra.hostId = "host_%d" % index
		book.componentHost.instances.append(extra)
	story.setup(book, _player.stage, _player._audio)
	var watch: Dictionary = _last.get("componentWatch", {})
	var items: Array = watch.get("instances", [])
	_check(watch.get("total") == 49 and items.size() == 48 and items.back().mountId == "mount_46", "实例总数、顺序或截断不正确")
	var item := _watched("onstage_first")
	var state: Dictionary = item.get("state", {})
	_check(item.get("clipped", false) and state.get("text") == "🌙".repeat(64) and state.get("flag") == false, "字符串截断或开关值错误")
	_check(not state.has("complex") and state.has("eight") and not state.has("nine") and item.get("timers", {}).size() == 8, "观察字段超出限制")
	story.shutdown()
	book.erase("componentHost")
	story.setup(book, _player.stage, _player._audio)
	_check(_last.get("lineId") == "banquet" and not _last.has("componentWatch"), "无组件工程附加了观察包")
	_check_hud(0, false)
	story.command("save")
	_check(story.save_error.is_empty(), "无组件画布快存失败：" + story.save_error)
	var before := _packets
	_check(story._state.write("link_lit", true).is_empty(), "写入灯火失败")
	story.tick(0.0)
	_check_hud(0, true)
	_check(story._state.write("link_visits", 1).is_empty(), "写入入席次数失败")
	story.tick(0.0)
	_check_hud(1, true)
	_check(_packets == before, "刷新常驻画布意外附加了位置包")
	story.command("load")
	_check(story._variables.link_visits == 0 and not story._variables.link_lit, "读档未恢复画布绑定的剧情参数")
	_check_hud(0, false)
	_check_progress_modifiers()
	await _shot("zero")
	book.erase("hud")
	story.setup(book, _player.stage, _player._audio)
	_check(_player.stage._hud == null, "无常驻画布的工程残留旧控件")


func _play() -> void:
	var story = _player.story
	_formats()
	_check(story._line.get("id") == "banquet", "没有进入夜宴")
	_counter("scene", 1, 0)
	_counter("first", 10, 0)
	_counter("note", 30, 0)
	_counter("second", 0, 0)
	_counter("yard", 0, 0)
	_check(_last.get("componentWatch", {}).get("total") == 10 and _watched("onstage_second").is_empty(), "初始观察列表包含未入场实例")
	_links(1, false, 0)
	_watch_counter("first", 10, 0)
	_watch_counter("note", 30, 0)
	_check(story._variables.message_sum == 41, "场景入口或角色、道具消息漏收")
	await _shot("first")
	_hud_controls()
	var before := _packets
	story.tick(.25)
	_check(_packets == before, "只有计时余量变化时重复发包")
	story.tick(.5)
	_check(_packets == before + 1, "同一时刻多个组件计时没有合并发包")
	_watch_counter("first", 10, 1)
	_counter("first", 11, 0)
	_counter("note", 31, 0)
	_advance("reflection", true)
	_links(1, false, 0)
	_watch_counter("second", 20, 0)
	_check(_last.get("componentWatch", {}).get("total") == 11, "角色重复显示后实例基数错误")
	var ordered := []
	for item: Dictionary in _last.get("componentWatch", {}).get("instances", []):
		ordered.append(item.mountId)
	_check(ordered == ["onstage_listener", "onstage_scene", "link_receive_show", "link_receive_timer", "link_receive_hide",
		"onstage_first", "link_send_show", "link_send_timer", "link_send_hide", "onstage_second", "onstage_note"], "观察列表没有按宿主表排列")
	_counter("first", 11, 0)
	_counter("second", 20, 0)
	_counter("note", 31, 0)
	_check(story._variables.message_sum == 61, "更新表情或字条重复发出了进入事件")
	await _shot("reflection")
	story.command("save")
	_check(story.save_error.is_empty(), "在场组件快存失败：" + story.save_error)
	before = _packets
	story.command("pause")
	story.tick(2.0)
	story.command("resume")
	story.command("history")
	story.tick(2.0)
	story.command("history")
	_check(_packets == before, "暂停或回顾期间重复发送了观察包")
	_links(1, false, 0)
	_counter("second", 20, 0)
	story.tick(.25)
	_links(1, true, 1)
	_counter("first", 12, 0)
	_counter("second", 20, 0)
	_advance("parting")
	_links(1, false, -1)
	_check(_watched("onstage_first").is_empty() and _watched("onstage_note").is_empty(), "退场后仍保留角色或道具")
	_counter("first", 0, 1)
	_counter("note", 0, 1)
	story.tick(1.0)
	_links(1, false, -1)
	_counter("first", 0, 1)
	_counter("second", 22, 0)
	story.command("back")
	_links(1, false, 0)
	_watch_counter("first", 10, 1)
	_check(story._line.get("id") == "reflection" and story._variables.message_sum == 61, "回退重新发送了进入消息")
	_counter("first", 11, 0)
	_counter("note", 31, 0)
	story.tick(.25)
	_links(1, true, 1)
	before = _packets
	story.command("load")
	_check(_packets == before + 1, "读档没有恰好刷新一次")
	_links(1, false, 0)
	_watch_counter("note", 30, 1)
	_check(story._variables.message_sum == 61, "读档重新发送了进入消息")
	_counter("second", 20, 0)
	story.tick(.25)
	_links(1, true, 1)
	_counter("first", 12, 0)
	_counter("note", 32, 0)
	await _shot("restored")
	_advance("parting")
	_links(1, false, -1)
	_advance("return_once")
	_links(2, false, 0)
	story.command("back")
	_check(story._line.get("id") == "parting", "回退没有恢复离席时的画布和剧情")
	_links(1, false, -1)
	_advance("return_once")
	_links(2, false, 0)
	_counter("first", 10, 1)
	_counter("note", 30, 1)
	_check(story._variables.message_sum == 101, "重新入场时没有重建组件或消息订阅")
	story.tick(.55)
	_links(2, false, 0)
	_counter("first", 11, 1)
	_counter("note", 31, 1)
	story.tick(.45)
	_links(2, true, 1)
	_check(_watched("onstage_note").is_empty(), "道具自然到期未从观察列表移除")
	_counter("note", 0, 2)
	_advance("empty")
	_links(2, false, -1)
	_counter("first", 0, 2)
	_counter("second", 22, 0)
	_counter("scene", 5, 0)
	_advance("courtyard_first")
	_links(2, false, -1, false)
	_counter("scene", 0, 1)
	_counter("yard", 40, 0)
	_counter("second", 0, 1)
	_advance("courtyard_last")
	_links(2, false, 0, false)
	_counter("first", 10, 2)
	_check(story._variables.message_sum == 101, "离开的场景仍收到消息")
	await _shot("courtyard")
	story.tick(1.0)
	_links(2, false, 1, false)
	story.command("advance")
	_links(2, false, -1, false)
	_check(story._waiting == "end" and _last.get("componentWatch", {}).get("total") == 0, "剧情结束后仍显示在场实例")
	_key(KEY_F5)
	_links(1, false, 0)
	_check(story._variables.message_sum == 41, "重新开始没有重建剧情实例")
	_counter("first", 10, 0)
	_counter("note", 30, 0)
	story.shutdown()
	before = _packets
	story.shutdown()
	_check(_packets == before and _last.get("componentWatch", {}).get("total") == 0, "关闭未清空观察包或重复发包")
	_counter("scene", 0, 1)
	_counter("first", 0, 1)
	_counter("note", 0, 1)
	_check(story._components.snapshot().is_empty(), "关闭后仍有在场组件")
	var source: Dictionary = story._book
	_check_exit_branch(source, "first")
	_check_exit_branch(source, "note")
	await _watch_cases(source)


func _run() -> void:
	_directory = OS.get_cmdline_user_args()[0].replace("\\", "/").get_base_dir()
	_player = PlayerScene.instantiate()
	_player.story.changed.connect(_position)
	_player.story.failed.connect(func(message: String): _check(false, message))
	root.add_child(_player)
	_player.set_process(false)
	if _errors.is_empty():
		await _play()
	var report := FileAccess.open(_directory.path_join("objects-report.json"), FileAccess.WRITE)
	report.store_string(JSON.stringify({"checks": _checks, "samples": _samples, "errors": _errors}, "\t", false, true))
	report.close()
	if _errors.is_empty():
		print("VNS_OBJECTS_ACCEPTED")
		_player.stage.command.emit("stop")
	else:
		quit(1)
