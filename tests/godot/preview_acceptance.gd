extends SceneTree

const PlayerScene = preload("res://main.tscn")

var _player: Node
var _root_dir: String
var _last: Dictionary = {}
var _failed := false


func _initialize() -> void:
	_run.call_deferred()


func _check(ok: bool, detail: String) -> void:
	if not ok:
		_failed = true
		push_error(detail)


func _shot(name: String) -> void:
	await create_timer(0.35).timeout
	await RenderingServer.frame_post_draw
	var image := root.get_texture().get_image()
	_check(image.save_png(_root_dir.path_join(name + ".png")) == OK, "无法保存验收截图")


func _advance() -> void:
	_player.stage.finish_text()
	_player.stage.command.emit("advance")


func _key(code: Key) -> void:
	var event := InputEventKey.new()
	event.keycode = code
	event.pressed = true
	_player.stage._input(event)


func _check_embedded_controls() -> void:
	var stage := preload("res://stage.gd").new()
	root.add_child(stage)
	stage.setup(_player.story._book, true)
	var changes: Array[Dictionary] = []
	var requests: Array[String] = []
	stage.reading_changed.connect(func(state: Dictionary): changes.append(state))
	stage.command.connect(func(action: String): requests.append(action))
	stage.set_reading("", "line", false, false)
	stage.set_reading("", "line", false, false)
	_check(not stage._notice.label.visible and stage._notice.mouse_filter == Control.MOUSE_FILTER_IGNORE, "内嵌画面出现提示或拦截了玩家点击")
	_check(changes.size() == 1 and changes[0].canSave and not changes[0].canSkip, "阅读状态重复上报或初始快进状态错误")
	_check(not stage.reading_command("back") and not stage.reading_command("skip"), "误接受不可用的操作")
	_check(stage.reading_command("save") and stage.reading_command("auto"), "对白不能暂存或自动播放")
	stage.set_status(true, true)
	_check(not stage._notice.label.visible and not stage._dialogue._hint.text.contains("F6"), "暂停时在画面内显示了调试提示")
	stage.set_reading("", "", true, true)
	_check(not stage.reading_command("load") and not stage.reading_command("back"), "读取或回退跳过了暂停中的蓝图")
	_check(stage.reading_command("clean") and changes.back().clean and not changes[0].clean, "纯净模式回包覆盖了旧快照")
	stage.set_status(true, true)
	_check(stage._clean and not stage._notice.visible, "暂停状态刷新打断了纯净模式")
	stage.set_status(false, true)
	stage.set_reading("", "interaction", true, true)
	_check(not stage.reading_command("auto") and not stage.reading_command("skip"), "互动允许了自动播放或快进")
	_check(stage.reading_command("back") and stage.reading_command("load"), "互动无法回退或读取")
	var event := InputEventKey.new()
	event.pressed = true
	event.keycode = KEY_F5
	stage._input(event)
	event.shift_pressed = true
	event.keycode = KEY_F1
	stage._input(event)
	_check(requests == ["save", "auto", "back", "load", "restartEditor", "focusEditor"], "内嵌阅读控制或焦点快捷键未按顺序传递")
	var scene: Dictionary = _player.story._motion.copy_scene(_player.story._scene)
	var warnings: Array[String] = []
	stage.asset_warning.connect(func(message: String): warnings.append(message))
	stage.reading_command("clean")
	scene.background = "missing_backdrop"
	stage.present(scene)
	stage.present(scene, {"kind": "camera"})
	_check(stage._missing == ["missing_backdrop"] and stage._asset_warning.contains("missing_backdrop"), "局部刷新清掉了未解决的缺图提示")
	_check(warnings.size() == 1 and warnings[0].contains("missing_backdrop") and not stage._notice.label.visible, "缺图应只向编辑器上报一次，不能遮住画面")
	scene.background = _player.story._scene.background
	stage.present(scene, {"kind": "shake"})
	_check(stage._missing.is_empty() and stage._asset_warning.is_empty(), "缺图恢复后没有重新核对舞台")
	stage.queue_free()


func _check_visual_budget() -> void:
	var visuals := preload("res://story_visuals.gd").new()
	var problems: Array[String] = []
	visuals.failed.connect(func(message: String): problems.append(message))
	var clips := []
	var prop := {"instanceId": "note", "content": "group", "persistent": true, "duration": 1.0, "nodeCount": 256,
		"particleCount": 4096, "visualTransitions": {"replace": {"mode": "move", "duration": 1.0}}}
	for index in 4:
		visuals.show(clips, prop.merged({"text": str(index)}), false)
		visuals.tick(clips, 0.1, false)
	var snapshot: Array = visuals.snapshot(clips)
	visuals.show(clips, prop.merged({"text": "超限"}), false)
	_check(problems.size() == 1 and problems[0].contains("粒子") and snapshot == clips, "计入替换残影，超限后保留原画面")
	visuals.tick(clips, 0.3, false)
	_check(snapshot[0].replace.elapsed == 0.1, "继续播放不改动暂存的过渡时钟")
	clips.clear()
	prop.particleCount = 0
	for index in 17:
		visuals.show(clips, prop.merged({"instanceId": str(index)}, true), false)
	_check(problems.size() == 2 and problems[1].contains("4096") and clips.size() == 16, "累计组合子对象预算")
	clips.clear()
	for index in 10:
		visuals.show(clips, prop.merged({"text": str(index)}), false)
		visuals.tick(clips, 0.1, false)
	_check(problems.size() == 3 and problems[2].contains("8 层") and clips[0].object.text == "8", "连续替换超出冻结层数预算")


func _check_motion_clock() -> void:
	var story = _player.story
	var stage = _player.stage
	var book: Dictionary = story._book.duplicate(true)
	var passage: Dictionary = {}
	for node_id in book.nodes:
		var node: Dictionary = book.nodes[node_id]
		if node.kind == "passage" and not node.lines.is_empty() and node.lines[0].id == "rain":
			passage = node
			book.entryId = node_id
			break
	_check(not passage.is_empty(), "缺少用于检查过渡的开场段落")
	if passage.is_empty():
		return
	var base: Dictionary = passage.lines[0].actions.filter(func(item: Dictionary): return item.kind == "show")[0]
	var backdrop: Dictionary = passage.lines[0].actions.filter(func(item: Dictionary): return item.kind == "background")[0]
	backdrop.merge({"transition": "dissolve", "duration": 2.0, "wait": false}, true)
	var identifier: String = base.id
	var change := base.duplicate(true)
	change.actor.x = 0.8
	change.merge({"rules": {"expression": {"mode": "fade", "duration": 1.0}}, "wait": false}, true)
	var leave := {"kind": "hide", "id": identifier, "inheritExit": false, "transition": "move", "duration": 2.0, "wait": false}
	var return_pose := base.duplicate(true)
	return_pose.actor.x = 0.3
	return_pose.merge({"rules": {"enter": {"mode": "move", "duration": 2.0}}, "wait": true}, true)
	passage.lines = [
		{"id": "before", "text": "开始", "actions": [backdrop, base]},
		{"id": "expression", "text": "更新立绘", "actions": [change]},
		{"id": "leave", "text": "离开", "actions": [leave]},
		{"id": "return", "text": "重新入场", "actions": [return_pose]},
		{"id": "after", "text": "接续", "actions": []},
	]
	book.scenes[passage.sceneId] = []
	story.setup(book, stage, _player._audio)
	_advance()
	story.tick(0.25)
	var portrait = stage._world._portraits[identifier]
	_check(portrait._front.modulate.a == 0.0 and is_equal_approx(portrait._outgoing.modulate.a, 0.5), "换表情没有先淡出旧立绘")
	_check(is_equal_approx(stage._world._background._progress, 0.125), "背景变化未跟随剧情时间")
	story.command("save")
	story.tick(0.5)
	_check(is_equal_approx(portrait._front.modulate.a, 0.5) and portrait._outgoing.modulate.a == 0.0, "换表情没有在后半段淡入")
	story.tick(0.25)
	_check(portrait._outgoing == null and portrait._front.modulate.a == 1.0, "过渡结束后仍有旧立绘")
	story.command("load")
	_check(is_equal_approx(stage._world._background._progress, 0.125) and is_equal_approx(portrait._outgoing.modulate.a, 0.5), "暂存没有恢复过渡进度")
	story.tick(0.75)
	_advance()
	story.tick(0.5)
	_check(not story._scene.actors.has(identifier) and story._scene.departing.has(identifier), "离场中仍可作为在场角色")
	_check(is_equal_approx(portrait._front.modulate.a, 0.75), "离场中立绘透明度错误")
	_advance()
	_check(story._remaining == 2.0 and story._scene.departing.is_empty(), "同一实例重入没有替换旧离场")
	story.command("advance")
	_check(story._waiting == "line" and story._scene.actors[identifier].x == 0.3 and portrait._front.modulate.a == 1.0, "跳过等待没有落到入场终点")
	story.tick(3.0)
	_check(story._scene.actors.has(identifier) and stage._world._portraits.has(identifier), "被替换的离场删除了新角色")
	story.restart()
	story.command("skip")
	for index in 3:
		story.tick(0.11)
	_check(story._line.id == "return" and story._reading.mode.is_empty() and story._remaining == 2.0, "快进已读进入未读台词时跳过了新演出")
	book.lineId = "after"
	story.setup(book, stage, _player._audio)
	_check(story._line.id == "after" and story._waiting == "line" and story._scene.actors[identifier].x == 0.3, "从本句开始没有还原前文姿势")
	_check(story._motion.snapshot().actors.is_empty() and not story._scene.has("backdrop"), "从本句开始时重播了前文过渡")
	book.erase("lineId")
	_check_line_continuity(book, passage, base)
	_check_first_batch(book, passage, base)
	_check_cross_passage_continuity(book, passage, base)


func _check_first_batch(book: Dictionary, passage: Dictionary, base: Dictionary) -> void:
	var story = _player.story
	var stage = _player.stage
	var left := base.duplicate(true)
	left.wait = true
	left.rules = {"enter": {"mode": "dissolve", "duration": 0.5}}
	left.actor.lifetime = "line"
	left.actor.x = 0.3
	var right := left.duplicate(true)
	right.id += "_right"
	right.actor.x = 0.7
	right.rules.enter.duration = 0.25
	var leave := {"kind": "hide", "id": left.id, "inheritExit": false, "transition": "move", "duration": 0.25, "wait": true}
	passage.lines = [
		{"id": "pair_start", "text": "两人一同出现", "actions": [left, right]},
		{"id": "pair_repeat", "text": "两人仍在原处", "actions": [right, left]},
		{"id": "pair_delayed", "text": "右边的人稍后重入", "actions": [{"kind": "linePerformance", "hold": 0.5,
			"cues": [{"at": 0.0, "action": left}, {"at": 0.25, "action": right}]}]},
		{"id": "pair_hide", "text": "左边的人离开了", "actions": [{"kind": "linePerformance", "hold": 0.25,
			"cues": [{"at": 0.0, "action": leave}, {"at": 0.0, "action": right}]}]},
		{"id": "pair_hidden", "text": "隐藏界面", "actions": [{"kind": "linePerformance", "hold": 0.25,
			"cues": [{"at": 0.0, "action": right}, {"at": 0.0, "action": {"kind": "hideInterface"}}]}]},
	]
	story.setup(book, stage, _player._audio)
	var cast: Dictionary = stage._world._portraits
	_check(story._remaining == 0.5 and cast.has(left.id) and cast.has(right.id), "首条指令开始的两人入场没有并行")
	if not cast.has(left.id) or not cast.has(right.id):
		return
	story.tick(0.25)
	_check(is_equal_approx(cast[left.id]._front.modulate.a, 0.5) and cast[right.id]._front.modulate.a == 1.0,
		"同时入场的两名角色未按各自时长绘制")
	story.tick(0.25)
	_check(story._waiting == "line" and stage.page_visible("line"), "首句台词未在最长过渡结束时出现")
	_advance()
	_check(story._remaining == 0.0 and story._line.id == "pair_repeat" and stage.page_visible("line"), "反序续显不应重播或空等")
	var original = cast[left.id]
	_advance()
	_check(cast.get(left.id) == original and original._front.modulate.a == 1.0 and not cast.has(right.id),
		"零秒续显与延迟重新入场未按时刻区分")
	story.tick(0.25)
	_check(cast.has(right.id) and cast[right.id]._front.modulate.a == 0.0 and stage._dialogue._holding,
		"延迟显示没有从入场起点开始，或等待期间丢失底板")
	story.tick(0.25)
	var retained = cast[right.id]
	_advance()
	story.tick(0.125)
	_check(story._scene.departing.has(left.id) and is_equal_approx(story._scene.departing[left.id].x, 0.375)
		and cast.get(right.id) == retained and retained._front.modulate.a == 1.0, "显式移动退场或同刻的第二个续显被自动退场覆盖")
	story.tick(0.125)
	_check(not cast.has(left.id) and stage.page_visible("line"), "显式退场没有准时结束")
	_advance()
	_check(not stage.dialogue_visible() and not stage._dialogue._holding and cast.get(right.id) == retained,
		"零秒隐藏界面未生效，或错误清除了续显立绘")


func _check_cross_passage_continuity(book: Dictionary, passage: Dictionary, base: Dictionary) -> void:
	var story = _player.story
	var stage = _player.stage
	var identifier: String = base.id
	var first := base.duplicate(true)
	first.actor.lifetime = "line"
	first.wait = false
	first.rules = {"enter": {"mode": "none"}}
	var second := first.duplicate(true)
	var next_id := "cross_passage"
	passage.lines = [{"id": "cross_before", "text": "上一段的最后一句", "actions": [first]}]
	passage.next = next_id
	book.transitions[book.entryId] = {}
	book.nodes[next_id] = {"kind": "passage", "sceneId": passage.sceneId, "next": "",
		"lines": [{"id": "cross_after", "text": "下一段的第一句", "actions": [second]}]}
	story.setup(book, stage, _player._audio)
	_check(story._line.id == "cross_before" and stage.page_visible("line"), "跨段测试没有停在上一段对白")
	var hides: Array[bool] = []
	var hidden := func() -> void: hides.append(true)
	stage._dialogue.hidden.connect(hidden)
	var original = stage._world._portraits[identifier]
	_advance()
	_check(story._line.id == "cross_after" and stage.page_visible("line") and stage.dialogue_visible(), "同场景跨段落换句时对话栏闪烁")
	_check(hides.is_empty() and stage._world._portraits.get(identifier) == original, "跨段落续显时先清空了对话或角色")
	passage.next = "cross_call"
	book.nodes.cross_call = {"id": "cross_call", "kind": "call", "target": "cross_empty", "next": next_id}
	book.nodes.cross_empty = {"kind": "passage", "sceneId": passage.sceneId, "next": "cross_jump", "lines": []}
	book.nodes.cross_jump = {"kind": "jump", "target": "cross_return"}
	book.nodes.cross_return = {"kind": "return"}
	story.setup(book, stage, _player._audio)
	hides.clear()
	original = stage._world._portraits[identifier]
	_advance()
	_check(story._line.get("id") == "cross_after" and story._stack.is_empty(), "空段落经过调用和返回时目标或返回栈错误")
	_check(hides.is_empty() and stage._world._portraits.get(identifier) == original, "空段落或调用返回切断了同场景续显")
	story.command("back")
	_check(story._line.get("id") == "cross_before" and story._stack.is_empty(), "跨段推进产生了多余的回退记录")
	book.transitions.cross_call = {"next": {"mode": "color", "color": "#000000", "outDuration": 0.25, "hold": 0.0, "inDuration": 0.25}}
	hides.clear()
	_advance()
	_check(story._cover_wait and not stage.dialogue_visible() and not hides.is_empty(), "返回连线的过渡被对白续接忽略")
	story.tick(0.5)
	_check(story._line.get("id") == "cross_after" and stage.page_visible("line"), "跨段转场结束后没有恢复对白")
	book.transitions.erase("cross_call")
	book.nodes[next_id].sceneId = "cross_other"
	book.scenes.cross_other = []
	story.setup(book, stage, _player._audio)
	hides.clear()
	_advance()
	_check(not hides.is_empty() and story._scene_id == "cross_other" and story._line.get("id") == "cross_after", "跨场景时错误保留了对白栏")
	stage._dialogue.hidden.disconnect(hidden)


func _check_line_continuity(book: Dictionary, passage: Dictionary, base: Dictionary) -> void:
	var story = _player.story
	var stage = _player.stage
	var identifier: String = base.id
	var first := base.duplicate(true)
	first.actor.lifetime = "line"
	first.rules = {"enter": {"mode": "none"}, "expression": {"mode": "dissolve", "duration": 0.5},
		"exit": {"mode": "dissolve", "duration": 0.5}}
	first.wait = true
	var changed := first.duplicate(true)
	changed.actor.x += 0.1
	changed.actor.rotation = 5.0
	var next_actor := first.duplicate(true)
	next_actor.id = identifier + "_other"
	next_actor.rules.enter = {"mode": "dissolve", "duration": 0.5}
	passage.lines = [
		{"id": "hold_first", "speaker": "小雨", "text": "上一句", "actions": [first]},
		{"id": "hold_repeat", "text": "同一张立绘", "actions": [first]},
		{"id": "hold_update", "text": "站位改变", "actions": [changed]},
		{"id": "hold_another", "text": "另一位", "actions": [next_actor]},
		{"id": "hold_pause", "text": "显式停顿", "actions": [{"kind": "pause", "seconds": 0.5}, next_actor]},
		{"id": "hold_hidden", "text": "隐藏界面", "actions": [{"kind": "hideInterface"}, first]},
		{"id": "hold_show", "text": "恢复界面", "actions": [{"kind": "showInterface"}]},
		{"id": "hold_silent", "silent": true, "text": "", "actions": [next_actor]},
		{"id": "hold_done", "text": "继续", "actions": []},
	]
	story.setup(book, stage, _player._audio)
	var panel = stage._dialogue
	var portrait = stage._world._portraits[identifier]
	_advance()
	_check(stage.page_visible("line") and panel._body.text == "同一张立绘" and not panel._holding and story._remaining == 0.0,
		"同姿态续显仍在等待没有播放的入场或更新过渡")
	_check(stage._world._portraits[identifier] == portrait and portrait._front.modulate.a == 1.0 and portrait._outgoing == null,
		"连续显示相同立绘时重复离场或渐变")
	story.command("save")
	_advance()
	story.tick(0.25)
	_check(stage.dialogue_visible() and not stage.page_visible("line") and not story._timeline.text_shown,
		"连续台词在立绘等待时丢失对话栏或提前开放交互")
	_check(panel._body.text.is_empty() and panel._speaker.text.is_empty() and not panel._hint.visible, "过渡期间残留上句内容")
	_check(portrait._outgoing != null and portrait._outgoing.material != null and panel.visible, "不同姿态的连续立绘没有按更新过渡混合")
	story.command("pause")
	story.tick(1.0)
	_check(story._remaining == 0.25 and panel.visible, "暂停改变了对话栏或等待时长")
	story.command("resume")
	story.command("load")
	_check(stage.page_visible("line") and story._line.id == "hold_repeat" and panel._body.text == "同一张立绘", "在两句间读档遗留空对话栏")
	_advance()
	story.tick(0.5)
	_check(stage.page_visible("line") and panel._body.text == "站位改变" and not panel._holding, "新台词未按时接续")
	_advance()
	story.tick(0.25)
	_check(not story._scene.actors.has(identifier) and story._scene.departing.has(identifier) and panel.visible, "仅本句立绘没有按离场过渡退出")
	story.tick(0.25)
	_check(not stage._world._portraits.has(identifier), "离场后的立绘仍可见")
	_advance()
	_check(not stage.dialogue_visible() and story._scene.departing.has(next_actor.id), "显式停顿前未进入退场过渡")
	story.tick(0.5)
	_check(not stage._world._portraits.has(next_actor.id) and story._remaining == 0.5, "退场等待挤占了显式停顿")
	story.tick(0.5)
	story.tick(0.5)
	_advance()
	story.tick(0.5)
	_check(not stage.dialogue_visible() and not panel._holding, "保留底板覆盖了显式隐藏界面")
	_advance()
	story.tick(0.5)
	_check(stage.page_visible("line"), "恢复界面后对话栏没有重新显示")
	_advance()
	_check(not stage.dialogue_visible() and not panel._holding, "无对白演出错误沿用上句底板")
	story.tick(0.5)
	_check(stage.page_visible("line") and story._line.id == "hold_done", "无对白演出后未恢复台词")


func _run() -> void:
	_root_dir = OS.get_cmdline_user_args()[0].replace("\\", "/").get_base_dir()
	_player = PlayerScene.instantiate()
	_player.story.changed.connect(func(info: Dictionary): _last = info.duplicate(true))
	root.add_child(_player)
	await create_timer(1.5).timeout
	_check(_last.get("lineId") == "rain", "开局台词错误")
	_key(KEY_S)
	_check(_player.story._reading.mode.is_empty(), "错误跳过未读台词")
	_advance()
	await create_timer(0.45).timeout
	_check(_last.get("lineId") == "river", "第二句定位错误")
	_check(not _player.stage._notice.label.visible, "上一句的临时提示未清除")
	_check(_last.variables.favor == 3, "蓝图未写入好感度")
	_player.stage.finish_text()
	await _shot("dialogue")
	_player.stage.command.emit("pause")
	_check(paused, "未暂停")
	await _shot("paused")
	_player.stage.command.emit("resume")
	_check(not paused, "未恢复")
	_advance()
	_check(_last.nodeId == "where", "未进入选择")
	await _shot("choice")
	_key(KEY_F2)
	_player.stage.chosen.emit(0)
	_check(_last.lineId == "bank" and _last.variables.favor == 5, "第一条分支或赋值出错")
	_player.stage.command.emit("back")
	_check(_last.nodeId == "where" and _last.variables.favor == 3, "回退没有恢复变量和选择")
	_player.stage.chosen.emit(1)
	_check(_last.lineId == "books", "第二条分支错误")
	_key(KEY_F3)
	_check(_last.nodeId == "where" and _last.variables.favor == 3, "读取没有恢复选择和变量")
	_key(KEY_1)
	_check(_last.lineId == "bank" and _last.variables.favor == 5, "读取后无法重新选择")
	_player.stage.command.emit("edit")
	_check(paused, "返回编辑前未暂停")
	_player.stage.command.emit("restart")
	_check(not paused and _last.lineId == "rain" and _last.variables.favor == 0, "重新开始丢失入口或未重置状态")
	_key(KEY_S)
	_check(_player.story._reading.mode == "skip", "无法快进已读内容")
	_key(KEY_H)
	_player.story.tick(1.0)
	_check(_last.lineId == "rain", "隐藏对话框时意外翻页")
	_key(KEY_H)
	await create_timer(0.6).timeout
	_check(_last.nodeId == "where" and _player.story._reading.mode.is_empty(), "已读快进没有停在选择处")
	_key(KEY_2)
	_key(KEY_F2)
	_key(KEY_F5)
	_key(KEY_F3)
	_check(_last.lineId == "books", "回到起点意外覆盖了手动暂存")
	_key(KEY_F5)
	_player.stage.finish_text()
	_key(KEY_A)
	_key(KEY_F6)
	_player.story.tick(45.0)
	_check(paused and _last.lineId == "rain", "暂停时自动播放仍在推进")
	_key(KEY_F6)
	_player.story.tick(45.0)
	_check(_last.lineId == "river", "自动播放一次翻过多句或未推进")
	_player.stage.finish_text()
	_player.story.tick(45.0)
	_check(_last.lineId == "river", "自动播放未等待语音结束")
	_player._audio.stop("voice")
	_player.story.tick(45.0)
	_check(_last.nodeId == "where" and _player.story._reading.mode.is_empty(), "自动播放没有在选择前停止")
	var graph: Dictionary = _player.story._book.programs.values()[0]
	var point := {"graphId": graph.graphId, "nodeId": graph.blocks[1].statements[0].originId.trim_prefix("origin:")}
	_player.story.debug({"action": "breakpoints", "breakpoints": [point]}, 1)
	_key(KEY_F5)
	_advance()
	_check(paused and _player.story.trace.paused, "没有停在脚本断点")
	_key(KEY_F6)
	_check(not paused and _last.lineId == "river" and _last.variables.favor == 3, "游戏窗口 F6 未继续蓝图")
	_check_embedded_controls()
	_check_visual_budget()
	_check_motion_clock()
	if _failed:
		quit(1)
	else:
		print("VNS_PLAY_ACCEPTED")
		_player.stage.command.emit("stop")
