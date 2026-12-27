extends SceneTree

const Story = preload("res://story.gd")
const StoryState = preload("res://story_state.gd")
const Snapshot = preload("res://story_snapshot.gd")
const StageSnapshot = preload("res://story_stage_snapshot.gd")
const SaveFile = preload("res://story_save_file.gd")
const Audio = preload("res://audio.gd")
const Routes = preload("res://story_routes.gd")
const FILE := "user://progress.vnsq"
const SIGNATURE := "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
const LIMIT := {"min": 0, "max": 1}

class Stage extends Routes.MockStage:
	signal replay(node_id: String, calls: Array)

	var message := ""
	var slots := []
	var showing_title := false
	var interaction := 0

	func notice(value: String) -> void:
		message = value

	func show_title(_ending := false) -> void:
		showing_title = true

	func hide_title() -> void:
		showing_title = false

	func show_slots(entries: Array, _at_title: bool) -> void:
		slots = entries

	func show_panel(_kind: String, _state: StoryState, _history: Array, _audio: Node = null, _current_node_id := "") -> void:
		pass

	func return_to_panel() -> String:
		return ""

	func hide_slots() -> void:
		slots = []

	func interact(_node: Dictionary, _available: Array, _remaining: float, serial: int) -> void:
		interaction = serial

	func countdown(_seconds: float) -> void:
		pass


var _stage := Stage.new()
var _story := Story.new()
var _audio := Audio.new()
var _failures: Array[String] = []
var _positions := 0


func _initialize() -> void:
	_run.call_deferred()


func _check(valid: bool, message: String) -> void:
	if not valid:
		_failures.append(message)
		push_error(message)


func _book() -> Dictionary:
	var components: Dictionary = JSON.parse_string(FileAccess.get_file_as_string("res://components.json"))
	var increment := {"kind": "storyCue", "command": {"operation": "set", "variableId": "points", "mode": "add", "value": 1}}
	var schedule := {"kind": "linePerformance", "hold": 0.0, "cues": [
		{"at": 0.25, "action": increment}, {"at": 0.65, "action": {"kind": "lineText"}}, {"at": 0.75, "action": increment}]}
	var camera := {"kind": "camera", "x": 1.0, "y": 0.0, "zoom": 1.0, "rotation": 0.0,
		"duration": 2.0, "transitionDuration": 2.0, "easing": "linear", "wait": false}
	var panel := {"kind": "visual", "instanceId": "panel", "content": "solid", "width": 1.0, "height": 1.0, "layer": 0,
		"duration": 2.0, "wait": false, "keyframes": [{"x": 0.5, "y": 0.5, "scale": 1.0, "rotation": 0.0,
			"opacity": 0.25, "easing": "linear", "duration": 2.0}]}
	var allowed := {"kind": "compare", "variableId": "allowed", "operator": "eq", "value": true}
	var opening := {"id": "first", "speaker": "", "text": "开场", "actions": [
		{"kind": "background", "assetId": "street", "transition": "none", "duration": 0.0, "wait": false},
		{"kind": "unlock", "assetId": "bonus"}]}
	var timed := {"id": "timed", "speaker": "", "text": "计时", "actions": [camera, panel, schedule]}
	return {
		"release": true, "quickSave": {"file": FILE, "signature": SIGNATURE}, "entryId": "opening", "title": {}, "flowchart": {},
		"assets": {"street": {"kind": "image"}, "bonus": {"kind": "image"}}, "programs": {}, "scenes": {"room": []}, "nodes": {
			"opening": {"kind": "passage", "lines": [opening], "sceneId": "room", "next": "visit"},
			"visit": {"id": "visit", "kind": "call", "target": "inside", "next": "choice"},
			"inside": {"kind": "passage", "lines": [timed], "sceneId": "room", "next": "return"},
			"return": {"kind": "return"},
			"choice": {"kind": "choice", "prompt": "继续？", "choices": [{"id": "go", "text": "好", "target": "gate", "condition": allowed}]},
			"gate": {"kind": "interaction", "sceneId": "room", "timeoutSeconds": 5.0, "timeout": "end",
				"hotspots": [{"id": "door", "condition": allowed, "target": "end"}]},
			"end": {"kind": "end"}},
		"variables": components.variables.merged({"points": 0, "opacity": 0.9, "music": 0.5, "allowed": true, "enabled": true}),
		"playerVariableIds": ["music", "allowed"],
		"preferences": {"dialogueOpacity": 0.9, "musicVolume": 0.5, "ambientVolume": 0.7, "textSpeed": 25.0,
			"characterVolume": 1.0, "characterVolumes": {}, "skipAll": false},
		"settingBindings": [
			{"key": "musicVolume", "identity": "musicVolume", "name": "音乐", "parameterId": "music", "limit": LIMIT},
			{"key": "dialogueOpacity", "identity": "dialogueOpacity", "name": "透明度", "parameterId": "opacity", "limit": LIMIT},
			{"key": "ambientVolume", "identity": "ambientVolume", "name": "环境音", "activeId": "enabled", "constant": 0.7, "fallback": 0.4, "limit": LIMIT}],
		"sessionPreferences": {
			"ambientVolume": {"key": "ambientVolume", "name": "环境音", "activeId": "enabled", "writable": true, "limit": LIMIT},
			"textSpeed": {"key": "textSpeed", "name": "文字速度", "writable": true, "limit": {"min": 0}},
			"characterVolume:guest": {"key": "characterVolume", "characterId": "guest", "name": "角色音量", "writable": true, "limit": LIMIT}},
		"componentHost": components.componentHost}


func _intro(policy: String, revision := "1") -> Dictionary:
	return {"entry": "launch", "repeat": policy, "revision": revision,
		"beforeTitle": [{"id": "intro", "kind": "video", "assetId": "opening", "allowSkip": true}], "beforeNewGame": []}


func _intro_policies(state: StoryState) -> void:
	var snapshot := state.snapshot()
	for policy in ["launch", "title", "profile", "version"]:
		var startup := _intro(policy)
		var empty := startup.merged({"beforeTitle": [], "beforeNewGame": startup.beforeTitle}, true)
		_check(not state.should_play_intro(empty), "新游戏前步骤触发了标题前流程 " + policy)
		state.complete_intro(empty)
		for entry in ["title", "newGame"]:
			startup.entry = entry
			_check(state.should_play_intro(startup) == (policy == "title"), "返回标题时策略错误 " + entry + " " + policy)
			state.complete_intro(startup)
		startup.entry = "launch"
		_check(state.should_play_intro(startup), "跳过的流程占用了首次播放 " + policy)
		_check(state.should_play_intro(startup), "未完成的流程无法重试 " + policy)
	state.complete_intro(_intro("launch"))
	state.complete_intro(_intro("title"))
	_check(not state.should_play_intro(_intro("launch")) and state.should_play_intro(_intro("title")), "返回标题时未区分启动和标题策略")
	var flushed := state.flush_player()
	_check(flushed and not FileAccess.file_exists(FILE + ".player"), "查询、跳过或仅本次启动的流程写入了玩家档")
	state.complete_intro(_intro("profile"))
	state.complete_intro(_intro("version"))
	state.complete_intro(_intro("version", "2"))
	flushed = state.flush_player()
	_check(flushed and FileAccess.file_exists(FILE + ".player"), "仅完成标题前流程时未保存玩家档")
	state.complete_intro(_intro("profile"))
	state.complete_intro(_intro("version"))
	_check(not state._player_dirty and not state.should_play_intro(_intro("profile", "2"))
		and not state.should_play_intro(_intro("version")), "重复完成或回到已看版本再次记录了首次播放")
	_check(state.snapshot() == snapshot, "标题前记录进入了剧情快照")


func _save() -> void:
	_check(_stage.showing_title and not FileAccess.file_exists(FILE), "临时项目应从空白标题开始")
	_intro_policies(_story._state)
	_story.command("start")
	_check(_story._state.unlocked_assets.has("bonus") and _story._state.presented_images.has("street"), "开场未记录显式解锁与背景展示")
	_check(_story._state.write("opacity", 0.3).is_empty(), "无法修改剧情透明度")
	_story.command("advance")
	_story.tick(0.4)
	_story.command("save")
	_check(_story.save_error.is_empty() and _story._variables.points == 1, "快存未停在两个触发点之间")
	_check(_story._variables.message_sum == 30 and _story._variables.value_a == 10, "常驻组件未按预期进入")
	_story.tick(0.5)
	_check(_story._state.write("opacity", 0.8).is_empty(), "无法再次修改剧情透明度")
	_story.command("slots")
	_check(_stage.slots.size() == 6 and _stage.slots[0].available and not _stage.slots[2].available, "槽位目录错误")
	_story.command("save:2")
	_check(not _story._browsing and _story._variables.points == 2, "普通存档未停在第二个触发点之后")
	var state := _story._state
	_check(not state.commit_blueprint_outputs({"coins": "points", "bad": "music"}, {"coins": 56, "bad": "错误"}).is_empty(), "开场结果类型错误未被拦截")
	_check(not state.commit_blueprint_outputs({"coins": "points", "bonus": "points"}, {"coins": 5, "bonus": 9}).is_empty(), "同一步骤不能向相同参数写入两个结果")
	_check(state.commit_blueprint_outputs({"absent": "points"}, {}).is_empty() and state.variables.points == 2, "开场结果无值或整批失败时不应改动原参数")
	_check(state.commit_variables({"music": 0.125}).is_empty(), "组件写入本机设置失败")
	_check(state.write_preference("textSpeed", 0.0).is_empty(), "无法保留零值")
	_check(state.write_preference("characterVolume:guest", 0.25).is_empty(), "无法写入单独角色音量")
	_check(state.write("enabled", false).is_empty(), "无法停用固定音量")
	_check(state.write_preference("ambientVolume", 0.2).is_empty(), "无法设置停用期间的音量")
	_check(state.write("enabled", true).is_empty(), "无法启用固定音量")
	_check(state.preferences.ambientVolume == 0.7, "启用时没有恢复固定音量")
	_story.shutdown()
	for suffix in ["", ".slot-02", ".player"]:
		_check(FileAccess.file_exists(FILE + suffix), "缺少独立数据文件 " + suffix)


func _load() -> void:
	var state := _story._state
	_check(state.should_play_intro(_intro("launch")) and not state.should_play_intro(_intro("profile")), "冷启动未区分本次启动与玩家资料首次")
	_check(not state.should_play_intro(_intro("version")) and not state.should_play_intro(_intro("version", "2"))
		and state.should_play_intro(_intro("version", "3")), "跨进程未按版本分别记住标题前流程")
	state.complete_intro(_intro("launch"))
	state.complete_intro(_intro("version", "3"))
	_check(_stage.showing_title and state.variables.music == 0.125 and state.preferences.musicVolume == 0.125, "本机参数未跨进程生效")
	_check(state.preferences.textSpeed == 0.0 and state.read_preference("characterVolume:guest") == 0.25, "玩家选项未跨进程恢复")
	_check(state.unlocked_assets.has("bonus") and state.presented_images.has("street"), "收藏未恢复")
	_check(state.visited_nodes.has("visit") and state.visited_nodes.has("inside") and not state.visited_nodes.has("choice"), "到达记录未与已读台词分开恢复")
	_check(_story._reading.is_read("opening", "first") and not _story._reading.is_read("inside", "timed"), "已读范围错误")
	_check(state.write("enabled", false).is_empty(), "无法切换到备用音量")
	_check(state.preferences.ambientVolume == 0.2, "备用音量没有跨进程保留")
	_story.command("load")
	_check(_story._waiting == "line" and _story._line.id == "timed" and _story._stack.size() == 1, "快存未恢复调用栈和台词")
	_check(_stage.pending.is_empty() and is_equal_approx(_story._scene.camera.x, 0.2) and is_equal_approx(_story._clips[0].elapsed, 0.4), "快存提前显示了台词或丢失了舞台时钟")
	_check(state.variables.points == 1 and state.preferences.dialogueOpacity == 0.3 and state.preferences.ambientVolume == 0.7, "剧情设置未回滚")
	_check(state.variables.music == 0.125 and state.preferences.textSpeed == 0.0, "快存覆盖了玩家设置")
	_check(state.variables.message_sum == 30 and state.variables.value_a == 10, "读取快存重发了常驻组件的进入消息")
	_check(_story._scene.background == "street", "未恢复开场背景")
	_story.tick(0.2)
	_check(state.variables.points == 1 and _stage.pending.is_empty(), "读档重放了已执行的指令或提前显示文字")
	_check(state.variables.value_a == 11 and state.variables.message_sum == 30, "常驻计时器没有从已保存的进度续跑")
	_story.tick(0.2)
	_check(state.variables.points == 2 and _stage.pending.get("id") == "timed" and is_equal_approx(_story._scene.camera.x, 0.4), "待执行指令没有按原时钟接续")
	_story.command("back")
	_check(_story._line.id == "first" and _story._reading.can_skip and state.variables.points == 0, "回退没有恢复开场")
	_story.command("slots")
	_story.command("load:2")
	_story.tick(1.0)
	_check(not state.should_play_intro(_intro("launch")) and not state.should_play_intro(_intro("version", "3")), "快存、回退或普通读档回滚了标题前记录")
	_check(state.variables.points == 2 and state.preferences.dialogueOpacity == 0.8 and state.variables.music == 0.125, "普通档重复触发或恢复了错误作用域")
	_check(state.variables.message_sum == 30 and state.variables.value_a == 13, "普通档恢复后组件重复进入或计时错误")
	_story.command("advance")
	_check(_story._waiting == "choice" and _story._stack.is_empty(), "调用没有返回选择节点")
	_story.command("slots")
	_story.command("save:3")
	_story.choose(0)
	var serial := _stage.interaction
	_check(_story._interaction.available.size() == 1, "互动初始条件错误")
	await process_frame
	await process_frame
	_story.tick(1.25)
	_check(is_equal_approx(_story._interaction.remaining, 3.75), "互动计时没有推进")
	_story.command("save")
	_check(state.write("allowed", false).is_empty(), "本机开关写入失败")
	_story.command("slots")
	_story.command("load:3")
	_check(_story._browsing and _story._waiting == "interaction" and _stage.interaction == serial, "没有可选项时破坏了原互动")
	_story.command("slots")
	_story.command("load")
	_check(_stage.interaction > serial and is_equal_approx(_story._interaction.remaining, 3.75) and not state.variables.allowed, "互动实例或玩家开关恢复错误")
	_check(_story._interaction.available.is_empty() and _story._interaction.statuses[0].status == "condition", "互动沿用了过期的玩家条件")
	_story.interact("cancel", serial)
	_check(_story._waiting == "interaction", "过期互动实例完成了当前互动")
	await process_frame
	_story.tick(0.25)
	_check(is_equal_approx(_story._interaction.remaining, 3.5), "恢复后的倒计时没有接续")
	_story.shutdown()


func _write_records(records: Array) -> void:
	var payload := PackedByteArray()
	for record in records:
		var bytes: PackedByteArray = record if record is PackedByteArray else var_to_bytes(record)
		var offset := payload.size()
		payload.resize(offset + 4)
		payload.encode_u32(offset, bytes.size())
		payload.append_array(bytes)
	var file := SaveFile.new(FILE, "VNSQ1", SIGNATURE.hex_decode())
	_check(file.write(payload), "无法写入隔离坏档夹具")


func _reject(records: Array, label: String) -> void:
	var before := Snapshot.capture(_story)
	var history := _story._history.duplicate(true)
	var read := _story._reading.progress().duplicate(true)
	var positions := _positions
	_write_records(records)
	_stage.message = ""
	_story.command("load")
	_check(_stage.message.contains("损坏"), label + " 未提示损坏")
	_check(Snapshot.capture(_story) == before and _story._history == history, label + " 部分恢复了运行状态")
	_check(_positions == positions and _story._reading.progress() == read, label + " 发布了位置或污染已读记录")


func _page_properties() -> void:
	var page := {"pageProperties": {
		"opacity:sign": {"name": "不透明度", "componentId": "sign", "initial": 1.0, "min": 0.0, "max": 1.0},
		"text:sign": {"name": "文字", "componentId": "sign", "initial": "当前提示"},
		"textColor:sign": {"name": "颜色", "componentId": "sign", "initial": "#ffffff", "color": true},
		"align:sign": {"name": "对齐", "componentId": "sign", "initial": "left", "options": ["left", "center", "right"]},
		"enabled:record": {"name": "允许操作", "componentId": "record", "initial": true, "parameterId": "open"},
		"visible:record": {"name": "显示", "componentId": "record", "initial": true, "parameterId": "open"},
	}}
	var values := {"open": false}
	var write_parameter := func(identity: String, value: Variant) -> String:
		values[identity] = value
		return ""
	var properties := StoryState.PageProperties.new()
	properties.setup(page)
	_check(properties.read("enabled:record", values) == false, "组件属性未读取当前参数")
	_check(not properties.write({"enabled:record": true, "visible:record": false}, write_parameter).is_empty() and not values.open, "同一批属性向同一参数写入了冲突值")
	_check(properties.write({"enabled:record": true, "visible:record": true}, write_parameter).is_empty() and values.open and properties.overrides.is_empty(), "同步属性没有写回来源参数")
	_check(not properties.write({"text:sign": "部分更新", "opacity:sign": -1.0}, write_parameter).is_empty() and properties.overrides.is_empty(), "存在无效值的属性组出现部分提交")
	var assigned := {"text:sign": "正在值守", "textColor:sign": "#aaeedd88", "opacity:sign": 0.5}
	_check(properties.write(assigned, write_parameter).is_empty() and StoryState.PageProperties.valid(page, properties.overrides), "没有接受有效的组件属性快照")
	_check(properties.write("text:sign", write_parameter).is_empty() and properties.read("text:sign", values) == "当前提示" and properties.read("opacity:sign", values) == 0.5, "单项重置误改了其他属性")
	for invalid in [null, [], {"unknown:sign": true}, {"enabled:record": true}, {"opacity:sign": INF}, {"textColor:sign": "#ff000z"}, {"align:sign": "outside"}, {"text:sign": 0}]:
		_check(not StoryState.PageProperties.valid(page, invalid), "接受了损坏的组件属性快照 " + str(invalid))


func _page_results() -> void:
	var defaults := {"text": "", "count": 0, "done": false, "frame": {"opacity": 1.0}}
	var call := StoryState.PageCall.new({"cost": 4}, defaults)
	_check(call.write(["page", {"text": "暂存", "count": 2}]).is_empty(), "本页没能暂存结果")
	_check(call.outputs.text == "暂存" and defaults.text == "", "暂存结果污染了原声明")
	for invalid in [{"done": 0}, {"frame": {"width": -1}}, {"count": NAN}, {"gone": ""}, {"text": "部分写入", "count": true}]:
		_check(not call.write(["page", invalid]).is_empty() and call.outputs.text == "暂存", "无效结果出现部分提交")
	var changes := {"score": 11}
	var bindings := [{"id": "count", "variableId": "score"}]
	_check(call.write(["page", {}, "完成", "cancelled"]).is_empty() and call.port == "cancel", "取消被当作完成")
	_check(call.collect(bindings, changes).is_empty() and changes.score == 11, "取消回写了暂存值")
	_check(not call.write(["page", {}, "success", "completed"]).is_empty(), "接受了重复关闭")
	call = StoryState.PageCall.new({}, defaults)
	_check(call.write(["page", {"count": 0}, "failure", "completed"]).is_empty() and call.port == "failure", "失败分支不正确")
	_check(call.collect(bindings, changes).is_empty() and changes.score == 0, "失败没有返回零值")
	var stable := Snapshot.capture(_story)
	var broken := stable.duplicate(true)
	broken.pageOutputs = {"extra": false}
	_check(not Snapshot.valid_history(_story._book, [broken]), "接受了不属于当前页的结果")
	_check(not _story._snapshots.restore(_story, [broken], true).is_empty() and Snapshot.capture(_story) == stable, "读取无效页面结果改变了剧情状态")


func _page_timers() -> void:
	var timers := StoryState.PageTriggers.new()
	var page := {"timers": [
		{"entry": 1, "interval": 0.5, "repeat": true},
		{"entry": 2, "interval": 0.25, "repeat": true},
		{"entry": 3, "interval": 0.5, "repeat": false},
	]}
	var calls := []
	var dispatch := func(entry: int) -> bool:
		calls.append(entry)
		return entry != 1
	timers.setup(page)
	timers.begin_frame()
	_check(timers.advance(0.875, dispatch), "正常的定时事件超过了单帧上限")
	_check(calls == [2, 1, 2, 3, 2], "定时事件未按实际到期时间和声明顺序执行")
	var saved := timers.snapshot()
	_check(saved == [-1.0, 0.125, -1.0] and StoryState.PageTriggers.valid(page, saved), "单次和失败的定时事件未独立停用")
	timers.setup(page, saved)
	timers.advance(0.125, dispatch)
	_check(calls == [2, 1, 2, 3, 2, 2] and saved[1] == 0.125, "恢复后的计时修改了原快照或重复触发")
	for invalid in [null, {}, [], [0.5], [-1.0, 0.5, -1.0], [-1.0, 0.0, -1.0], [-1.0, -0.5, -1.0], [-1.0, NAN, -1.0], [-1.0, INF, -1.0], [-1.0, true, -1.0]]:
		_check(not StoryState.PageTriggers.valid(page, invalid), "接受了无效的计时快照 " + str(invalid))
	var stable := Snapshot.capture(_story)
	var broken := stable.duplicate(true)
	broken.pageTimers = [0.5]
	_check(not Snapshot.valid_history(_story._book, [broken]), "没有定时器的页面接受了额外计时快照")
	_check(not _story._snapshots.restore(_story, [broken], true).is_empty() and Snapshot.capture(_story) == stable, "损坏的计时快照改变了剧情状态")
	page.timers[1].interval = 0.000001
	calls.clear()
	timers.setup(page)
	timers.begin_frame()
	_check(not timers.advance(0.5, dispatch) and calls.size() == StoryState.PageTriggers.MAX_PER_FRAME, "过密定时事件未受单帧限制")
	_check(calls.has(3) and timers.snapshot()[1] == -1.0, "超限定时器阻塞了其他事件")


func _damaged() -> void:
	var source := _story._slots.read(2)
	_check(source.size() == 2, "缺少第二槽位的两条历史")
	if source.size() != 2:
		return
	var current: Dictionary = bytes_to_var(Snapshot.encode(source.back()))
	var older: Dictionary = bytes_to_var(Snapshot.encode(source.front()))
	var interaction: Dictionary = bytes_to_var(Snapshot.encode(_story._slots.quick_history.back()))
	_story.command("start")
	_page_timers()
	_page_properties()
	_page_results()
	_story._reading.restore_progress({})
	var raw := var_to_bytes(current)
	_reject([raw.slice(0, 3), older], "截断记录")
	raw.append(1)
	_reject([raw, older], "记录尾部夹带多余字节")
	for key in ["node", "lineId", "index", "sceneId", "scene", "exitElapsed", "dialogueClock", "variables", "components", "stack", "waiting", "sound", "flow", "motion", "timeline", "clips", "interaction"]:
		var missing := current.duplicate(true)
		missing.erase(key)
		_reject([missing, older], "缺少 " + key)
	for field in [["variables", "points"], ["scene", "actors"], ["motion", "camera"], ["timeline", "cues"], ["flow", "elapsed"], ["components", "counter_a"]]:
		var missing := current.duplicate(true)
		missing[field[0]].erase(field[1])
		_reject([missing, older], "缺少嵌套字段 " + field[1])
	var bad := current.duplicate(true)
	bad.stack = ["opening"]
	_reject([bad, older], "调用栈类型错误")
	bad = current.duplicate(true)
	bad.variables.opacity = 2.0
	_reject([bad, older], "绑定超出范围")
	bad = current.duplicate(true)
	bad.variables.music = 1.0
	_reject([bad, older], "剧情记录夹带本机参数")
	bad = current.duplicate(true)
	bad.timeline.cues.lineCount = 1
	_reject([bad, older], "待执行队列数量错误")
	bad = current.duplicate(true)
	bad.timeline.text = false
	_reject([bad, older], "未显示的台词没有文字触发点")
	bad = current.duplicate(true)
	bad.timeline.cues.lineCount = 1
	bad.timeline.cues.queue = [{"at": 0.25, "order": 1, "owner": "", "action": _story._book.nodes.inside.lines[0].actions[-1].cues[0].action}]
	_reject([bad, older], "已触发指令重复入队")
	bad = current.duplicate(true)
	bad.motion.camera.target.erase("zoom")
	_reject([bad, older], "镜头终点缺失缩放")
	bad = current.duplicate(true)
	bad.clips[0].object.keyframes[0].erase("duration")
	_reject([bad, older], "道具帧缺失时长")
	bad = current.duplicate(true)
	bad.sound = {"music": {"position": 1.0}}
	_reject([bad, older], "音频缺失字段")
	bad = current.duplicate(true)
	bad.components.counter_a.state.count = "1"
	_reject([bad, older], "组件状态类型错误")
	bad = current.duplicate(true)
	bad.components.counter_a.timers.tick.count += 1
	_reject([bad, older], "组件计时与事件次数不匹配")
	bad = interaction.duplicate(true)
	bad.timeline.text = true
	_reject([bad, older], "互动夹带台词显示状态")
	interaction.interaction.remaining = 0.0
	_reject([interaction, older], "限时互动倒计时已失效")
	interaction.interaction.erase("remaining")
	_reject([interaction, older], "互动倒计时缺失")
	older.timeline.cues.erase("order")
	_reject([current, older], "更早的回退点损坏")
	var previous := FileAccess.get_file_as_bytes(FILE + ".slot-02")
	source.front().erase("sceneId")
	var written := _story._slots.write(2, source)
	_check(not written and FileAccess.get_file_as_bytes(FILE + ".slot-02") == previous, "坏快照覆盖了正常档")
	_story.command("slots")
	_check(_stage.slots[0].get("unreadable", false) and _stage.slots[2].available, "坏档影响了其他槽位")
	_story.command("load:2")
	_check(not _story._browsing and _story._variables.points == 2 and _story._reading.is_read("opening", "first"), "拒绝坏档后无法读取正常档")
	var trimmed := Snapshot.new()
	for index in Snapshot.MAX_HISTORY + 2:
		_story._state.write("points", index)
		trimmed.checkpoint(_story)
	_check(trimmed.history.size() == Snapshot.MAX_HISTORY and trimmed.history.front().variables.points == 2, "未保留最近的 150 个回退点")
	_story.shutdown()


func _reject_player(profile: SaveFile, broken: Dictionary, label: String) -> void:
	var damaged := var_to_bytes(broken)
	var saved := profile.write(damaged)
	_check(saved, "写入玩家数据夹具失败")
	var state := StoryState.new()
	state.setup(_book())
	_check(not state.player_notice.is_empty() and state.variables.music == 0.5 and state.preferences.textSpeed == 25.0
		and state.unlocked_assets.is_empty() and state.presented_images.is_empty() and state.reading.progress().is_empty(), "损坏玩家数据被部分应用 " + label)
	_check(state.should_play_intro(_intro("profile")) and state.should_play_intro(_intro("version")), "损坏玩家数据跳过了标题前流程 " + label)
	state.complete_intro(_intro("profile"))
	state.unlock("after-load")
	state.reading.mark_read("opening", "first")
	state.write("music", 0.75)
	state.flush_player()
	_check(profile.read() == damaged, "继续游玩覆盖了损坏的玩家文件 " + label)


func _replay() -> void:
	var book := _book()
	book.erase("release")
	book.erase("quickSave")
	book.nodes.again = {"id": "again", "kind": "call", "target": "inside", "next": "opening", "members": ["inside", "return"]}
	book.nodes.outer = {"id": "outer", "kind": "call", "target": "visit", "next": "opening", "members": ["visit", "choice"]}
	_story.setup(book, _stage, _audio)
	_story.command("start")
	_story._state.write("points", 7)
	_story._state.write("music", 0.2)
	_story.command("save")
	_stage.replay.emit("inside", ["visit"])
	_check(_story._node_id == "opening", "关闭流程图后仍可触发重玩")
	_story.command("flowchart")
	_stage.replay.emit("opening", ["again"])
	_stage.replay.emit("inside", ["missing"])
	_stage.replay.emit("missing", [])
	_check(_story._browsing and _story._variables.points == 7 and _story._node_id == "opening", "失效路线修改了原局进度")
	_stage.replay.emit("inside", ["outer", "visit"])
	_check(not _story._browsing and _story._history.size() == 1 and _story._stack.size() == 2 and _story._variables.points == 0, "重玩未建立新局和嵌套调用栈")
	_check(_story._variables.music == 0.2 and _story._state.unlocked_assets.has("bonus"), "重玩清除了玩家参数或解锁记录")
	_story.tick(1.0)
	_story.command("advance")
	_check(_story._node_id == "choice" and _story._stack.size() == 1, "重玩没有回到第一处调用的后续")
	_story.command("flowchart")
	_stage.replay.emit("inside", ["again"])
	_check(_story._stack.size() == 1 and _story._stack[0].id == "again", "第二个入口沿用了上次调用栈")
	_story.command("slots")
	_story.command("save:1")
	_story.command("load")
	_check(_story._variables.points == 7 and _story._node_id == "opening" and _story._stack.is_empty(), "重玩覆盖了原局快存")
	_story.command("slots")
	_story.command("load:1")
	_story.tick(1.0)
	_story.command("advance")
	_check(_story._node_id == "opening" and _story._stack.is_empty(), "重玩读档后未返回第二处调用的后续")
	_startup_menu_routes(book)
	_story.shutdown()
	_new_game_preview()


func _new_game_preview() -> void:
	var book := _book()
	book.erase("release")
	book.erase("quickSave")
	book.nodes.opening.next = "end"
	book.startup = {"entry": "newGame", "beforeTitle": [], "beforeNewGame": [], "repeat": "launch", "revision": "1"}
	_story.setup(book, _stage, _audio)
	_check(not _stage.showing_title and _story._waiting == "line" and _story._line.id == "first", "空开场的新游戏没有直达首句")
	_story._state.write("points", 9)
	_story._state.write("music", 0.2)
	_story.command("restart")
	_check(_story._waiting == "line" and _story._variables.points == 0 and _story._variables.music == 0.2,
		"重跑新游戏没有重置本局变量或清除了持久参数")
	_story.command("advance")
	_check(_stage.showing_title and _story._waiting == "title", "无结束页时应回到标题而不是循环开局")
	book.title.ending = {}
	_story.command("start")
	_story.command("advance")
	_check(_story._waiting == "end", "新游戏入口跳过了结束页")
	_story.command("title")
	_check(_story._waiting == "title", "结束页返回标题时重复开局")
	book.startup.repeat = "title"
	book.startup.beforeTitle = [{"kind": "menu", "id": "settings", "menu": "preferences"}]
	_story.command("restart")
	_check(_story._waiting == "line", "从新游戏重跑时不应先执行标题前步骤")
	_story.command("slots")
	_story.command("title")
	_check(_story._waiting == "startupMenu" and _story._open_panel == "preferences", "从存读档页回标题时没有应用每次进入标题策略")
	_story.command("closePanel")
	_check(_story._waiting == "title" and not _story._browsing, "片头完成后未进入标题")
	_story.shutdown()


func _startup_menu_routes(book: Dictionary) -> void:
	var routes := {"kind": "menu", "id": "routes", "menu": "flowchart"}
	var load_page := {"kind": "menu", "id": "archive", "menu": "load"}
	book.startup = _intro("launch")
	book.startup.beforeTitle = [routes, load_page]
	book.startup.beforeNewGame = [load_page]
	_story.restart()
	_stage.replay.emit("missing", [])
	_check(_story._waiting == "startupMenu" and _story._open_panel == "flowchart"
		and _story._state.should_play_intro(book.startup), "无效重玩错误结束了开场")
	_stage.replay.emit("inside", ["again"])
	_check(not _story._startup.active() and not _story._browsing and _story._node_id == "inside"
		and _story._stack.size() == 1 and not _story._state.should_play_intro(book.startup), "开场重玩未跳过读档菜单或遗漏返回路线")
	_story.restart()
	_check(_story._waiting == "title", "重玩后返回标题再次打开了片头菜单")
	book.startup = _intro("version", "read")
	book.startup.beforeTitle = [load_page, routes]
	_story.restart()
	_story.command("save")
	_story.command("quickSave")
	_story.command("recordMode:save")
	_story.command("save:1")
	_story._restore([{}], 0)
	_check(_story._record_mode == "load" and _story._waiting == "startupMenu" and _story._browsing
		and _story._state.should_play_intro(book.startup), "读档失败没有保留开场菜单和重试机会")
	_story.command("loadQuick")
	_check(_story._variables.points == 7 and not _story._startup.active() and not _story._browsing
		and not _story._state.should_play_intro(book.startup), "标题前读档未保留快存或执行了多余的流程步骤")
	_story.restart()
	_check(_story._waiting == "title", "读档成功后返回标题又弹出了读档菜单")


func _intro_records(profile: SaveFile, options: Dictionary) -> void:
	var legacy := options.duplicate()
	legacy.erase("introProfile")
	legacy.erase("introVersions")
	var written := profile.write(var_to_bytes(legacy))
	_check(written, "写入旧玩家档夹具失败")
	var state := StoryState.new()
	state.setup(_book())
	_check(state.player_notice.is_empty() and state.variables.music == 0.125 and state.unlocked_assets.has("bonus")
		and state.should_play_intro(_intro("profile")) and state.should_play_intro(_intro("version")), "旧玩家档未保留进度或误记首次播放")
	var versions := []
	for index in StoryState.MAX_INTRO_REVISIONS + 1:
		versions.append(str(index))
		state.complete_intro(_intro("version", str(index)))
	var flushed := state.flush_player()
	state.setup(_book())
	_check(flushed and state.player_notice.is_empty() and state.should_play_intro(_intro("version", "0"))
		and not state.should_play_intro(_intro("version", "1")) and not state.should_play_intro(_intro("version", versions.back()))
		and state.should_play_intro(_intro("profile")), "版本记录超限后未按完成顺序保留最近版本，或影响了资料首次")
	_reject_player(profile, options.merged({"introProfile": 1}, true), "标题前首次标记类型错误")
	for invalid in [null, {}, [1], ["1", "1"], ["长".repeat(121)], versions]:
		_reject_player(profile, options.merged({"introVersions": invalid}, true), "标题前版本记录无效 " + str(invalid))


func _isolation() -> void:
	var profile := SaveFile.new(FILE + ".player", "VNSP1", FILE.sha256_buffer())
	var original := profile.read()
	var options: Dictionary = bytes_to_var(original)
	var destination := ProjectSettings.globalize_path(FILE + ".player")
	var moved := DirAccess.rename_absolute(destination, destination + ".previous")
	_check(moved == OK and profile.read() == original, "中断写入后未使用上一次完整玩家文件")
	var recovered := profile.write(original)
	_check(recovered and not FileAccess.file_exists(destination + ".previous"), "无法从中断写入中恢复")
	var updated := _book()
	updated.quickSave.signature = "a".repeat(64)
	_story.setup(updated, _stage, _audio)
	_story.command("slots")
	_check(_stage.slots[2].get("unreadable", false) and _stage.slots[2].summary.contains("变更"), "更换剧情签名后仍可读取旧进度")
	_check(_story._state.variables.music == 0.125 and _story._state.unlocked_assets.has("bonus"), "更新剧情覆盖了本机设置和解锁")
	_story.command("slots")
	_story.shutdown()
	var preview := _book()
	preview.erase("release")
	preview.sessionId = "preview"
	preview.debug = false
	_story.setup(preview, _stage, _audio)
	_check(_story._state.variables.music == 0.5 and _story._state.unlocked_assets.is_empty(), "试玩读取了发布数据")
	_check(_story._state.should_play_intro(_intro("profile")) and _story._state.should_play_intro(_intro("version")), "试玩沿用了发布版的标题前记录")
	_story._state.complete_intro(_intro("profile"))
	_story._state.complete_intro(_intro("version"))
	_story.command("start")
	_check(not _story._state.should_play_intro(_intro("profile")) and not _story._state.should_play_intro(_intro("version")), "新游戏清除了本次试玩的标题前记录")
	_story.command("save")
	_check(not _story.save_error.is_empty(), "试玩写入了发布路径")
	_story._state.unlock("preview")
	_story.shutdown()
	_check(profile.read() == original, "试玩覆盖了正式玩家数据")
	preview.erase("quickSave")
	_story.setup(preview, _stage, _audio)
	_check(_story._state.should_play_intro(_intro("profile")) and _story._state.should_play_intro(_intro("version")), "标题前记录跨试玩会话泄漏")
	_story.command("start")
	_story.command("save")
	_story.command("advance")
	_story.command("load")
	_check(_story.save_error.is_empty() and _story._line.get("id") == "first", "无路径试玩未恢复临时档")
	_story.shutdown()
	_story.setup(preview, _stage, _audio)
	_check(_story._slots.quick_history.is_empty(), "临时档跨试玩会话泄漏")
	_story.shutdown()
	var external := _book()
	external.quickSave.file = ProjectSettings.globalize_path("user://outside.vnsq")
	_story.setup(external, _stage, _audio)
	_story.command("start")
	_story.command("save")
	_story._state.unlock("outside")
	_story.shutdown()
	_check(not FileAccess.file_exists(external.quickSave.file) and not FileAccess.file_exists(external.quickSave.file + ".player"), "发布模式接受了绝对路径")
	external.quickSave.file = "user://../outside.vnsq"
	_check(SaveFile.release_path(external).is_empty(), "发布路径允许跳出用户目录")
	external.quickSave.file = FILE
	external.quickSave.signature = "x".repeat(64)
	_check(SaveFile.release_path(external).is_empty(), "接受了非十六进制签名")
	for key in ["variables", "options", "unlocked", "presented", "read"]:
		var broken := options.duplicate(true)
		broken.erase(key)
		_reject_player(profile, broken, key)
	var invalid := options.duplicate(true)
	invalid.variables.music = INF
	_reject_player(profile, invalid, "本机音量不是有限值")
	invalid = options.duplicate(true)
	invalid.options.textSpeed = -1.0
	_reject_player(profile, invalid, "玩家文字速度越界")
	invalid = options.duplicate(true)
	invalid.read = {"opening": {"first": 1}}
	_reject_player(profile, invalid, "已读值类型错误")
	invalid = options.duplicate(true)
	invalid.visited = {"visit": 1}
	_reject_player(profile, invalid, "到达记录类型错误")
	_intro_records(profile, options)


func _run() -> void:
	var cue := {"kind": "hide", "id": "actor"}
	_check(StageSnapshot.valid_motion_cue({}, cue), "回退点应允许继承离场动作")
	cue.motion = false
	_check(StageSnapshot.valid_motion_cue({}, cue), "回退点应允许明确关闭离场动作")
	for invalid in [true, null, 0, "false", {}]:
		cue.motion = invalid
		_check(not StageSnapshot.valid_motion_cue({}, cue), "回退点不应接受损坏的离场动作")
	var args := OS.get_cmdline_user_args()
	var directory := ProjectSettings.globalize_path("user://").replace("\\", "/").trim_suffix("/")
	var profile := args[1].replace("\\", "/").trim_suffix("/") if args.size() > 1 else ""
	if args.size() != 3 or not args[2].begins_with("vns-state-") or not directory.begins_with(profile + "/") or directory.get_file() != args[2]:
		push_error("状态验收仅能在临时用户目录运行")
		quit(1)
		return
	root.add_child(_audio)
	_audio.setup({})
	_story.failed.connect(func(message: String): _check(false, message))
	_audio.failed.connect(func(message: String): _check(false, message))
	_story.changed.connect(func(_info: Dictionary): _positions += 1)
	if args[0] not in ["isolation", "replay"]:
		_story.setup(_book(), _stage, _audio)
	match args[0]:
		"save": _save()
		"load": await _load()
		"damaged": _damaged()
		"isolation": _isolation()
		"replay": _replay()
		_: _check(false, "未知验收模式")
	_check(_stage.failure.is_empty(), _stage.failure)
	_stage.free()
	_audio.free()
	if _failures.is_empty():
		print("VNS_STATE_ACCEPTED ", args[0])
	quit(0 if _failures.is_empty() else 1)
