extends SceneTree

const PlayerScene = preload("res://main.tscn")
const StageGamePage = preload("res://stage_game_page.gd")
const Snapshot = preload("res://story_snapshot.gd")

var _player: Node
var _folder := ""
var _plan: Dictionary
var _expected: Dictionary
var _failed := false
var _step := "启动"
var _pointer := Vector2.ZERO


func _initialize() -> void:
	_run.call_deferred()


func _check(valid: bool, message: String) -> void:
	if valid or _failed:
		return
	_failed = true
	push_error("剧情调用独立页面验收失败（%s）%s" % [_step, message])
	quit(1)


func _settle() -> void:
	await process_frame
	await process_frame
	await RenderingServer.frame_post_draw


func _capture(shot: String) -> void:
	if _failed:
		return
	var file := _folder.path_join("story-page-" + shot + ".png")
	var image := root.get_texture().get_image()
	_check(not image.is_empty() and image.save_png(file) == OK, "截图保存失败 " + file)


func _key(code: Key) -> void:
	if _failed:
		return
	_step = OS.get_keycode_string(code)
	for down: bool in [true, false]:
		var event := InputEventKey.new()
		event.keycode = code
		event.pressed = down
		root.push_input(event, true)
	await _settle()


func _area(control: Control) -> Rect2:
	var area := control.get_global_transform_with_canvas() * Rect2(Vector2.ZERO, control.size)
	_check(area.has_area() and root.get_visible_rect().encloses(area), "控件超出窗口 %s %s" % [control, area])
	return area


func _click(button: Button, action: String, point := Vector2.INF) -> void:
	_step = action
	if button == null or not button.is_visible_in_tree() or button.disabled:
		_check(false, "缺少可用按钮")
		return
	var center := _area(button).get_center() if point == Vector2.INF else point
	var motion := InputEventMouseMotion.new()
	motion.position = center
	motion.global_position = center
	motion.relative = center - _pointer
	_pointer = center
	root.push_input(motion, true)
	if root.gui_get_hovered_control() != button:
		_check(false, "按钮上的 %s 实际命中 %s" % [center, root.gui_get_hovered_control()])
		return
	for down: bool in [true, false]:
		var event := InputEventMouseButton.new()
		event.button_index = MOUSE_BUTTON_LEFT
		event.position = center
		event.global_position = center
		event.pressed = down
		event.button_mask = MOUSE_BUTTON_MASK_LEFT if down else 0
		root.push_input(event, true)
	await _settle()


func _press(action: String) -> void:
	if _failed:
		return
	var page: StageGamePage = _player.stage._game_page
	var item: Dictionary = page._inputs.get(_plan.buttons[action], {})
	var point := Vector2.INF
	if action == "add":
		if not item.has("badge") or not item.has("badge_origin"):
			_check(false, "复合按钮未绘制角标")
			return
		var rect: Rect2 = item.badge.get_global_transform_with_canvas() * item.badge.bounds
		var area := _area(item.button)
		_check(rect.has_area() and is_equal_approx(area.end.x, rect.end.x) and is_equal_approx(area.position.y, rect.position.y), "角标没有贴在按钮右上角")
		var screenshot := root.get_texture().get_image()
		var painted := 0
		var icon := 0
		for row in range(ceili(rect.position.y), floori(rect.end.y)):
			for column in range(ceili(rect.position.x), floori(rect.end.x)):
				var pixel := screenshot.get_pixel(column, row)
				if pixel.r > 0.75 and pixel.g < 0.4 and pixel.b < 0.5:
					painted += 1
				if pixel.r > 0.85 and pixel.g > 0.75 and pixel.b < 0.6:
					icon += 1
		_check(painted >= 16 and icon >= 8, "角标底色或灯标图片被遮挡 %s %s" % [painted, icon])
		point = rect.get_center()
	await _click(item.get("button"), _plan.captions[action], point)


func _save() -> void:
	await _key(KEY_F2)
	_check(_player.story.save_error.is_empty() and _player.stage._toolbar._notice.text.contains("已快存"),
		"快存失败 " + _player.story.save_error)


func _labels(container: Node) -> Dictionary:
	var labels := {}
	for label: Label in container.find_children("*", "Label", true, false):
		if not label.is_visible_in_tree() or label.text.is_empty():
			continue
		_check(label.get_line_count() <= label.get_visible_line_count(), "文字被裁切「%s」" % label.text)
		labels[label.text] = _area(label)
	return labels


func _state(waiting: String, node_id: String, index: int) -> void:
	var story = _player.story
	var stage = _player.stage
	_check(story._waiting == waiting and story._node_id == node_id and story._line_index == index,
		"应停在 %s / %s / %d，实际 %s / %s / %d" % [waiting, node_id, index, story._waiting, story._node_id, story._line_index])
	_check(not paused and not stage.ui_waiting() and not stage._confirmation.visible and stage.page_visible(waiting),
		"当前界面不可交互 " + waiting)
	for key: String in _expected:
		var actual: Variant = story._variables.get(key)
		_check(actual == _expected[key], "作品参数 %s 应为 %s，实际 %s" % [key, _expected[key], actual])


func _page(route: String, count: int) -> void:
	if _failed:
		return
	var index := 0 if route == "direct" else 1
	_state("gamePage", _plan.callId, index)
	var story = _player.story
	var stage = _player.stage
	var page: StageGamePage = stage._game_page
	if page == null or not page.is_visible_in_tree():
		_check(false, "交接簿未显示")
		return
	var passage: Dictionary = story._book.nodes[_plan.callId]
	_check(passage.kind == "passage" and passage.lines[index].id == "line_" + route, "调用位置已离开原段落台词")
	var point := Snapshot.capture(story)
	_check(point.has("pageCall") and point.pageCall != null, "快照缺少页面调用续执行信息")
	_check(not stage.dialogue_visible() and not stage._menu.visible and not page._paused, "交接簿被对白、选项或等待层遮挡")
	var inputs: Dictionary = _plan.inputs[route]
	_check(page._local.get("pageId") == _plan.pageId and page._local.get("inputs") == inputs, "页面身份或入口参数错误")
	_check(story._state.page_values.get("count") == count, "当前灯数错误 %s" % [story._state.page_values])
	var draft: float = _plan.defaultLamps if count == inputs.base else inputs.base
	_check(story._state.page_outputs.get("lamps") == draft, "暂存灯数错误 %s" % [story._state.page_outputs])
	var labels := _labels(page)
	var status := "%s · 原有 %d 盏 · 当前 %d 盏" % [inputs.title, inputs.base, count]
	_check(labels.has(_plan.title) and labels.has(status), "交接簿应显示「%s」，实际 %s" % [status, labels.keys()])
	for action: String in _plan.buttons:
		var button: Button = page._inputs.get(_plan.buttons[action], {}).get("button")
		var caption: String = _plan.captions[action]
		_check(button != null and button.is_visible_in_tree() and not button.disabled and labels.has(caption)
			and labels[caption].has_point(_area(button).get_center()), "按钮与可见文字不对应「%s」" % caption)


func _line(key: String, node_id: String, index := 0) -> void:
	if _failed:
		return
	_state("line", node_id, index)
	var stage = _player.stage
	var story = _player.story
	_check(story._line.get("id") == "line_" + key and stage._game_page == null and story._state.page_outputs.is_empty(),
		"台词位置错误或来源页面仍在前台 " + key)
	var body: RichTextLabel = stage._dialogue._body
	_check(body.is_visible_in_tree() and stage.text_complete() and body.get_parsed_text() == _plan.lines[key],
		"应显示「%s」，实际「%s」" % [_plan.lines[key], body.get_parsed_text()])
	_area(body)
	_check(body.get_content_height() <= body.size.y, "对白超出正文区域 " + key)
	if _expected.resumed == 1:
		var receipt := "西岬回执 · %s · %s · 灯数 %d" % [_expected.result, _expected.reason, _expected.lamps]
		_check(_labels(stage._dialogue).has(receipt), "对白页缺少回执「%s」" % receipt)


func _choose(index: int, shot := "") -> void:
	if _failed:
		return
	_state("choice", "decision", 0)
	var menu = _player.stage._menu
	if menu._options.size() != _plan.options.size():
		_check(false, "日志选项数量错误")
		return
	for position in _plan.options.size():
		var option: Button = menu._options[position]
		_check(option.is_visible_in_tree() and not option.disabled and option.text.ends_with(_plan.options[position]),
			"日志选项不可用或文字错误 " + option.text)
	if not shot.is_empty():
		_capture(shot)
	if not _failed:
		await _click(menu._options[index], _plan.options[index])


func _receipt(result: String, reason: String, lamps: int) -> void:
	_expected.merge({"t1": 2, "resumed": 1, "result": result, "reason": reason, "lamps": lamps}, true)
	_line("nested", _plan.callId, 1)


func _reject_invalid_calls(nested_story: bool) -> void:
	if _failed:
		return
	var story = _player.story
	paused = true
	var stable := Snapshot.capture(story)
	var call: Dictionary = stable.pageStack[0].pageCall if nested_story else stable.pageCall
	var variants := [{"lineId": "missing"}, {"key": "unknown"}, {"index": -1}, {"action": 0}, {"elapsed": -0.5},
		{"inputs": call.inputs.merged({"base": "错误"}, true)}, {"inputs": call.inputs.merged({"base": 99}, true)}]
	for change: Dictionary in [{"visits": 0}, {"graphId": "missing"}, {"choices": [true]}, {"state": {"unrelated": true}}, {"locals": {"bad": 1}}]:
		var machine: Dictionary = call.machine.duplicate(true)
		machine.frames[-1].merge(change, true)
		variants.append({"machine": machine})
	for change: Dictionary in variants:
		var damaged := stable.duplicate(true)
		var invalid: Dictionary = damaged.pageStack[0].pageCall if nested_story else damaged.pageCall
		invalid.merge(change, true)
		_check(Snapshot.decode(story._book, Snapshot.encode(damaged)).is_empty(), "损坏的页面调用仍能读入 " + str(change.keys()))
		_check(not story._snapshots.restore(story, [damaged], true).is_empty(), "错误的页面调用仍能还原")
		_check(Snapshot.capture(story) == stable, "坏档改变了当前进度")
	paused = false


func _open_pages() -> void:
	_line("opening", "opening")
	_capture("opening")
	await _key(KEY_ENTER)
	_expected.merge({"t0": 1, "shows": 1}, true)
	_page("direct", 2)
	_capture("direct")
	await _press("add")
	_page("direct", 3)
	await _press("close")
	_expected.t1 = 1
	_line("direct", _plan.callId)
	_capture("first-return")
	await _key(KEY_SPACE)
	_expected.merge({"t0": 2, "shows": 2, "entered": 1}, true)
	_page("nested", 5)
	_capture("nested")
	await _press("add")
	_page("nested", 6)
	_capture("edited")
	_reject_invalid_calls(false)
	var saved := _expected.duplicate()
	await _save()
	await _press("add")
	_page("nested", 7)
	await _press("defer")
	_receipt("暂缓", "cancelled", int(_plan.defaultLamps))
	_capture("deferred")
	await _key(KEY_F3)
	_expected = saved
	_page("nested", 6)
	_capture("loaded")


func _read_log() -> void:
	await _press("read")
	_expected.opened = 1
	_line("log", "log")
	await _key(KEY_SPACE)
	_line("reminder", "log", 1)
	_capture("log")
	_reject_invalid_calls(true)
	await _save()
	await _key(KEY_SPACE)
	await _choose(0, "choice")
	_expected.merge({"notes": 1, "returned": 1}, true)
	_page("nested", 6)
	_capture("returned")
	await _press("add")
	_page("nested", 7)
	await _key(KEY_F3)
	_expected.merge({"notes": 0, "returned": 0}, true)
	_line("reminder", "log", 1)
	_capture("log-loaded")
	await _key(KEY_SPACE)
	await _choose(1)
	_expected.returned = 1
	_page("nested", 6)
	await _key(KEY_BACKSPACE)
	_expected.returned = 0
	await _choose(0, "reselect")
	_expected.merge({"notes": 1, "returned": 1}, true)
	_page("nested", 6)


func _finish() -> void:
	var before_close := _expected.duplicate()
	await _key(KEY_ESCAPE)
	_receipt("取消", "cancelled", int(_plan.defaultLamps))
	await _key(KEY_SPACE)
	_line("cancelled", "cancelled")
	_capture("cancelled")
	await _key(KEY_BACKSPACE)
	_line("nested", _plan.callId, 1)
	await _key(KEY_BACKSPACE)
	_expected = before_close
	_page("nested", 6)
	_capture("rollback")
	await _press("close")
	_receipt("已登记", "completed", 6)
	_capture("completed")
	await _key(KEY_SPACE)
	_line("accepted", "accepted")
	_capture("accepted")


func _seek() -> void:
	_player.set_process(false)
	_expected.merge({"t0": 2, "t1": 1, "shows": 1, "entered": 1}, true)
	_page("nested", 5)
	await _key(KEY_ESCAPE)
	_page("nested", 5)
	_player.story.tick(1.5)
	_capture("seek")
	await _save()
	_player.story.tick(1.0)
	await _key(KEY_F3)
	_player.story.tick(0.75)
	_page("nested", 5)
	_player.story.tick(0.85)
	await _settle()
	_receipt("完成", "completed", int(_plan.defaultLamps))
	_capture("auto-close")


func _detached_page() -> StageGamePage:
	if _player.stage._game_overlays.is_empty():
		return null
	return _player.stage._game_overlays.back()


func _detached_click(action: String) -> void:
	var page := _detached_page()
	if page == null:
		_check(false, "显示后继续的覆盖页未显示")
		return
	var item: Dictionary = page._inputs.get(_plan.buttons[action], {})
	await _click(item.get("button"), _plan.captions[action])


func _detached_open(exercise_interaction := true, allow_noninteractive := false) -> void:
	_line("opening", "opening")
	await _key(KEY_ENTER)
	_expected.merge({"t0": 1, "t1": 1, "shows": 1}, true)
	if _plan.route == "detached-lifecycle":
		_expected.merge({"lifecycle_created": 1, "lifecycle_focus_gained": 1}, true)
	_state("line", _plan.callId, 0)
	var page := _detached_page()
	_check(page != null and page.panel_instance.id == _plan.pageId and (allow_noninteractive or not page._paused), "覆盖页没有创建独立、可交互的页面实例")
	if page == null:
		return
	_check(page._local.get("inputs") == _plan.inputs.direct and page._local.get("panel") == page.panel_instance, "覆盖页输入或页面实例身份不正确")
	_check(page.panel_instance.values.get("count") == 2, "页面初始状态没有保留")
	_check(_labels(page).has(_plan.title) and _labels(page).has("东堤灯塔 · 原有 2 盏 · 当前 2 盏"), "覆盖页没有显示本次调用输入")
	var snapshot := Snapshot.capture(_player.story)
	_check(snapshot.get("detachedPages", []).size() == 1, "故事快照缺少独立覆盖页")
	var decoded := Snapshot.decode(_player.story._book, Snapshot.encode(snapshot))
	_check(not decoded.is_empty() and decoded.detachedPages[0].values == page.panel_instance.values, "覆盖页状态未通过存档编码和验证")
	var call: Dictionary = _player.story._detached_pages[_plan.pageId]
	var repeated: Dictionary = _player.story._show_detached_page({"key": call.key, "inputs": call.inputs})
	_check(repeated.get("reason") == "alreadyOpen" and _player.stage._game_overlays.size() == 1, "重复打开没有复用既有覆盖页")
	if not exercise_interaction:
		return
	_capture("detached-open")
	var commands: Array[String] = []
	_player.stage.command.connect(func(action: String): commands.append(action))
	await _save()
	_check("save" in commands, "F2 没有向故事发送快存命令 " + str(commands))
	commands.clear()
	var saved_page: Dictionary = _player.story._slots.quick_history.back().get("detachedPages", []).front()
	_check(saved_page.get("values", {}).get("count") == 2, "快存应保存灯数 2，实际 %s" % saved_page.get("values", {}).get("count"))
	await _detached_click("add")
	page = _detached_page()
	_check(page != null and page.panel_instance.values.get("count") == 3 and _player.story._waiting == "line", "页面操作没有更新独立实例或意外挂起剧情")
	var readback: Array = _player.story._slots.read(0)
	_check(not readback.is_empty() and readback.back().get("detachedPages", []).front().get("values", {}).get("count") == 2,
		"快存文件回读灯数错误 %s" % (readback.back().get("detachedPages", []).front().get("values", {}) if not readback.is_empty() else {}))
	await _key(KEY_ESCAPE)
	_check(_detached_page() != null and _player.story._waiting == "line", "禁止 Esc 的覆盖页被误关闭")
	commands.clear()
	await _key(KEY_F6)
	_check(not _player.stage._paused, "继续游戏后暂停标志没有清除")
	commands.clear()
	await _key(KEY_F3)
	_check("load" in commands, "F3 没有向故事发送读档命令 " + str(commands))
	page = _detached_page()
	_check(page != null, "快存快读后覆盖页实例没有恢复")
	if page != null:
		_check(page.panel_instance.values.get("count") == 2, "快存快读没有恢复覆盖页数值")
	_check(_player.story._waiting == "line", "快存快读后剧情位置应为 line，实际 %s / %s / %s" % [_player.story._waiting, _player.story._node_id, _player.story._line_index])
	await _capture("detached-loaded")
	await _detached_click("close")
	_check(_detached_page() == null and _player.story._waiting == "line", "关闭覆盖页重新挂起或推进了原剧情")
	await _capture("detached-closed")


func _detached_none() -> void:
	_player.set_process(false)
	await _detached_open(false, true)
	if _failed:
		return
	var page := _detached_page()
	if page == null:
		return
	_check(page.input_mode() == "none" and page._paused, "输入穿透覆盖页允许了控件操作")
	var call: Dictionary = _player.story._detached_pages[_plan.pageId]
	_check(is_equal_approx(call.remaining, 3.0), "临时提示的初始剩余时间错误")
	_capture("detached-none-open")
	_player.story.tick(1.25)
	await _save()
	_check(is_equal_approx(call.remaining, 1.75), "手动计时期间快存改变了剩余时间")
	_player.story.tick(1.65)
	_check(_detached_page() != null, "自动关闭提前触发")
	await _key(KEY_F3)
	page = _detached_page()
	_check(page != null and is_equal_approx(_player.story._detached_pages[_plan.pageId].remaining, 1.75), "读档没有恢复自动关闭剩余时间")
	_player.story.tick(1.65)
	_check(_detached_page() != null, "恢复后的自动关闭提前触发")
	_player.story.tick(0.1)
	_check(_detached_page() == null and _player.story._waiting == "line", "自动关闭没有释放覆盖页或影响故事续播")
	await _settle()
	_capture("detached-none-closed")


func _detached_owner() -> void:
	await _detached_open(false, true)
	if _failed:
		return
	await _key(KEY_SPACE)
	_expected.merge({"t0": 2, "t1": 2, "entered": 1, "resumed": 1,
		"result": "", "reason": "alreadyOpen", "lamps": _plan.defaultLamps}, true)
	_state("line", _plan.callId, 1)
	_check(_detached_page() != null, "同一剧情段落下一句提前关闭了页面")
	await _capture("detached-owner-open")
	await _key(KEY_SPACE)
	_state("line", "cancelled", 0)
	_check(_detached_page() == null, "打开者离开后未关闭 owner 生命周期页面")
	await _capture("detached-owner-closed")


func _detached_lifecycle() -> void:
	await _detached_open(false, true)
	if _failed:
		return
	var page := _detached_page()
	_check(page != null and page.input_mode() == "controls", "生命周期覆盖页没有使用透传输入模式")
	_check(_player.story._variables.get("lifecycle_created") == 1 and _player.story._variables.get("lifecycle_focus_gained") == 1, "页面创建或首次获得焦点事件没有执行")
	await _capture("detached-lifecycle-open")
	await _key(KEY_SPACE)
	_check(_detached_page() != null and _player.story._waiting == "line", "仅本层控件模式没有把未处理按键传给底层对白")
	await _key(KEY_F6)
	_check(_player.story._variables.get("lifecycle_focus_lost") == 1, "菜单遮挡没有触发页面失焦事件")
	await _capture("detached-lifecycle-blurred")
	await _key(KEY_F6)
	_check(_player.story._variables.get("lifecycle_focus_gained") == 2, "取消菜单遮挡没有触发页面重新获得焦点事件")
	await _capture("detached-lifecycle-focused")
	await _detached_click("close")
	_check(_detached_page() != null and _player.story._detached_tasks.size() == 1, "等待中的关闭请求没有保留页面任务")
	_player.story.command("save")
	_check(not _player.story.save_error.is_empty() and _detached_page() != null, "页面事件等待期间快存没有拒绝保存")
	await create_timer(0.5).timeout
	await _settle()
	_check(_detached_page() == null and _player.story._variables.get("lifecycle_close_requested") == 1 and _player.story._variables.get("lifecycle_closed") == 1, "关闭请求或关闭完成生命周期没有执行")
	_check(_player.story._variables.get("lifecycle_focus_lost") == 2, "关闭前没有触发页面失焦事件")
	await _capture("detached-lifecycle-closed")


func _loop() -> void:
	_player.set_process(false)
	_line("opening", "opening")
	await _key(KEY_ENTER)
	_expected.merge({"t0": 1, "round": 1000, "shows": 1}, true)
	_page("direct", 2)
	await _press("add")
	await _press("close")
	_expected.shows = 2
	_page("direct", 2)
	await _press("defer")
	_expected.shows = 3
	_page("direct", 2)
	var snapshot := Snapshot.capture(_player.story)
	var frame: Dictionary = snapshot.pageCall.machine.frames.back()
	_check(frame.choices.size() > 1000 and frame.visits == 3, "长循环的分支和页面调用次数不符")
	var answer: Dictionary = frame.locals["page:" + _plan.secondId]
	_check(answer.reason == "cancelled" and answer.out_lamps == _plan.defaultLamps, "同一循环体内未保留上次关闭结果")
	_check(frame.locals["page:" + _plan.showId].out_lamps == 3, "已完成的调用没有保留结果")
	var damaged := snapshot.duplicate(true)
	damaged.pageCall.machine.steps = 5
	_check(Snapshot.decode(_player.story._book, Snapshot.encode(damaged)).is_empty(), "读档遍历超过实际执行步数")
	damaged = snapshot.duplicate(true)
	damaged.pageCall.machine.frames.back().locals["page:" + _plan.secondId].out_lamps = 99
	_check(Snapshot.decode(_player.story._book, Snapshot.encode(damaged)).is_empty(), "取消后的伪造结果未被拒绝")
	await _save()
	await _press("add")
	_page("direct", 3)
	await _key(KEY_F3)
	_page("direct", 2)
	_capture("loop-loaded")
	await _press("close")
	_expected.t1 = 1
	_line("direct", _plan.callId)
	await _key(KEY_SPACE)
	_expected.merge({"t0": 2, "entered": 1, "shows": 4}, true)
	_page("nested", 5)
	await _press("close")
	_expected.shows = 5
	_page("nested", 5)
	await _save()
	await _key(KEY_F3)
	_page("nested", 5)
	await _press("close")
	_receipt("", "", int(_plan.defaultLamps))
	_capture("branch-defaults")


func _reentry() -> void:
	_player.set_process(false)
	await _key(KEY_ENTER)
	_expected.merge({"t0": 1, "shows": 1}, true)
	_page("direct", 2)
	await _press("add")
	await _press("read")
	_expected.merge({"opened": 1, "inner": "alreadyOpen", "inner_lamps": _plan.defaultLamps}, true)
	_line("log", "log")
	_capture("reentry")
	await _key(KEY_SPACE)
	_line("reminder", "log", 1)
	await _key(KEY_SPACE)
	await _choose(0)
	var story = _player.story
	_check(story._resuming_page and story._ui_task != null, "返回交接簿时没有等待")
	await _key(KEY_ESCAPE)
	_expected.notes = 1
	_page("direct", 3)
	_check(not story._resuming_page and story._history[-2].waiting == "choice" and story._history[-1].waiting == "gamePage", "取消返回等待后回退点错误")
	_capture("cancel-wait")
	await _save()
	await _key(KEY_F3)
	_page("direct", 3)
	await _key(KEY_BACKSPACE)
	_expected.notes = 0
	await _choose(1)
	story.tick(10.5)
	await _settle()
	_expected.returned = 1
	_page("direct", 3)
	await _press("close")
	_expected.t1 = 1
	_line("direct", _plan.callId)


func _timing() -> void:
	var story = _player.story
	_expected.merge({"t0": 2, "t1": 1, "shows": 1, "entered": 1}, true)
	_page("nested", 5)
	_check(story._page_call.elapsed == 0.0, "页面在手动计时前已经推进")
	story.tick(2.5)
	_check(story._page_call.elapsed == 2.5 and story._state.page_triggers.snapshot() == [0.25, 0.5, 0.75], "快存前页面时钟或定时器状态错误")
	await _save()
	var before := _expected.duplicate()
	for slices: Array in [[0.9], [0.25, 0.25], [0.15, 0.15, 0.2]]:
		await _key(KEY_F3)
		_expected = before.duplicate()
		_check(story._page_call.elapsed == 2.5 and story._state.page_triggers.snapshot() == [0.25, 0.5, 0.75], "读档未精确恢复页面时钟与定时器")
		_page("nested", 5)
		for duration: float in slices:
			story.tick(duration)
		await _settle()
		_expected.timer_hits = 2
		_receipt("完成", "completed", 8)
	_capture("timer-deadline")


func _run() -> void:
	var args := OS.get_cmdline_user_args()
	if args.size() != 1 or DisplayServer.get_name() == "headless":
		_check(false, "需要真实 Godot 窗口和唯一的剧情文件参数")
		return
	_folder = args[0].replace("\\", "/").get_base_dir()
	var plan: Variant = JSON.parse_string(FileAccess.get_file_as_string(_folder.path_join("story-page.json")))
	if not plan is Dictionary or not plan.has_all(["pageId", "callId", "inputs", "buttons", "captions", "title", "lines", "options", "initial", "defaultLamps"]):
		_check(false, "剧情调用页面验收索引无效")
		return
	_plan = plan
	_expected = _plan.initial.duplicate()
	_player = PlayerScene.instantiate()
	_player.story.failed.connect(func(message: String): _check(false, message))
	root.add_child(_player)
	if _plan.seek:
		_player.set_process(false)
	await _settle()
	_check(root.visible, "游戏窗口不可见")
	if _failed:
		return
	match _plan.route:
		"seek": await _seek()
		"loop": await _loop()
		"reentry": await _reentry()
		"timing": await _timing()
		"detached": await _detached_open()
		"detached-none": await _detached_none()
		"detached-owner": await _detached_owner()
		"detached-lifecycle": await _detached_lifecycle()
		"normal":
			await _open_pages()
			if not _failed:
				await _read_log()
			if not _failed:
				await _finish()
		_: _check(false, "缺少页面路线")
	if not _failed:
		print("VNS_STORY_PAGE_ACCEPTED " + _plan.route)
		_player.stage.command.emit("stop")
