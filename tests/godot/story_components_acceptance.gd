extends SceneTree

const PlayerScene = preload("res://main.tscn")
const Host = preload("res://story_components.gd")
const State = preload("res://story_state.gd")
const Machine = preload("res://blueprint_vm.gd")
const Snapshot = preload("res://story_snapshot.gd")
const ComponentValue = preload("res://component_value.gd")

var _player: Node
var _directory := ""
var _errors: Array[String] = []
var _checks := 0
var _samples := []


func _initialize() -> void:
	_run.call_deferred()


func _check(condition: bool, message: String) -> void:
	_checks += 1
	if not condition:
		_errors.append(message)
		push_error(message)


func _shot(name: String) -> void:
	await process_frame
	await RenderingServer.frame_post_draw
	var image := root.get_texture().get_image()
	_check(root.visible and not image.is_empty(), "真实窗口未显示 " + name)
	_check(image.save_png(_directory.path_join("components-%s.png" % name)) == OK, "截图失败 " + name)
	var story = _player.story
	_samples.append({"name": name, "line": story._line.get("id", ""), "waiting": story._waiting,
		"variables": story._variables.duplicate(), "instances": story._components.snapshot()})


func _counter(suffix: String, base: int, count: int, elapsed: float) -> void:
	var story = _player.story
	var record: Dictionary = story._components.snapshot()["counter_" + suffix]
	_check(record.state.base == base and record.state.count == count, "实例状态串值 " + suffix)
	_check(is_equal_approx(record.state.elapsed, count * .5), "计时事件载荷不符 " + suffix)
	_check(record.timers.tick.count == count and is_equal_approx(record.timers.tick.elapsed, elapsed), "计时余量不符 " + suffix)
	_check(story._variables["value_" + suffix] == base + count, "没有写回对应挂载的参数 " + suffix)


func _lists(first: Array, second: Array, scene: Array) -> void:
	var story = _player.story
	var instances: Dictionary = story._components.snapshot()
	_check(story._variables.list_starts == 3 and story._variables.list_spare == 0, "变量引用列表未按授权目标写入或重复执行了进入事件")
	_check(instances.parcel_a.state.rows == first and instances.parcel_b.state.rows == second, "共用定义的两个清单状态串值")
	_check(instances.scene_parcel.state.rows == scene, "场景清单状态不符")
	for identity in ["parcel_a", "parcel_b", "scene_parcel"]:
		_check(instances[identity].state.poses == [{"x": .25, "opacity": .5}], "界面变换列表未恢复 " + identity)
	for identity in ["parcel_box", "scene_box"]:
		var received: Dictionary = instances[identity].state
		var expected := [10.0] if identity == "parcel_box" else [3.0]
		var sender := "post_b" if identity == "parcel_box" else "scene_post"
		_check(received.rows == expected and received.direct == expected, "消息字段与事件引脚值不一致或跨宿主串发 " + identity)
		_check(received.source == sender and received.reference == sender, "发送对象与组件引用不一致 " + identity)
		_check(received.fallback == [9.0], "可选列表遇到其他类型的消息时未恢复默认值 " + identity)
	_check(story._components._messages.is_empty(), "清单消息未完成交付")


func _damaged_history() -> void:
	var story = _player.story
	var original: Dictionary = story._components.snapshot()
	var history: Array = story._snapshots.for_save(story).duplicate(true)
	_check(Snapshot.valid_history(story._book, history), "合法的清单存档未通过校验")
	var saved: Dictionary = history.back().components
	saved.parcel_a.state.poses[0].opacity = 2.0
	_check(not Snapshot.valid_history(story._book, history), "接受了越界的界面变换列表")
	saved.parcel_a.state.poses[0].opacity = .5
	var oversized := []
	oversized.resize(1025)
	oversized.fill(1.0)
	for invalid in [[true], ["1"], [[1]], [INF], [{"x": .5}], oversized]:
		saved.scene_parcel.state.rows = invalid
		var problem: String = story._snapshots.restore(story, history, true)
		_check(problem.contains("损坏") and story._components.snapshot() == original, "非法的在场清单覆盖了当前进度")


func _list_guards(source: Dictionary) -> void:
	var book := source.duplicate(true)
	var config: Dictionary = book.componentHost
	config.instances = config.instances.filter(func(owner: Dictionary) -> bool:
		return owner.id in ["parcel_a", "parcel_box", "scene_parcel", "scene_box"])
	var state := State.new()
	state.setup(book)
	state.restore(book.variables)
	var host := Host.new()
	var damaged := book.duplicate(true)
	var owner: Dictionary = damaged.componentHost.instances[0]
	owner.state.poses = []
	owner.itemTypes.poses = "number"
	host.setup(damaged, state)
	var issue := host.start()
	_check(issue.contains("poses") and issue.contains("第 1 项"), "未定位组件清单写入中的错误项")
	_check(state.variables == book.variables and host.snapshot().parcel_a.state == owner.state and host._messages.is_empty(),
		"后置清单写入失败遗留了参数、私有状态或待发消息")
	damaged = book.duplicate(true)
	damaged.componentHost.instances[0].inputs.rows = [1.0, -2.0]
	host.setup(damaged, state)
	issue = host.start()
	_check(issue.contains("清单") and issue.contains("第 2 项") and state.variables == book.variables, "挂载列表未检查逐项范围")
	for name in ["parcel.host", "parcel.rows"]:
		damaged = book.duplicate(true)
		for block: Dictionary in damaged.componentHost.programs.parcel_sender.blocks:
			for statement: Dictionary in block.statements:
				if statement.get("effectId") == "sendComponentMessage" and statement.args[0].value == name:
					statement.args[1] = {"kind": "const", "dataType": statement.valueType, "value": "错误 引用" if name == "parcel.host" else [[1.0]]}
		host.setup(damaged, state)
		issue = host.start()
		_check(issue.contains(name) and state.variables == book.variables and host._messages.is_empty(), "非法消息载荷没有撤销本次事件 " + name)
	_check(ComponentValue.matches("a9_".repeat(21) + "b", "variable"), "应接受 64 位小写标识")
	_check(ComponentValue.matches("", "asset") and not ComponentValue.matches("", "variable"), "可空资源与必填变量的标识规则混用")
	for invalid_id in ["_name", "1name", "Name", "name\n", "äbc", "id-1", "a".repeat(65)]:
		_check(not ComponentValue.matches(invalid_id, "component"), "误接受非法组件标识 " + invalid_id)
	for color in ["#abc123", "#ABcd12EF"]:
		_check(ComponentValue.input_problem(color, {"type": "color"}, {}).is_empty(), "误拒绝颜色 " + color)
	for invalid_color in ["#000", "000000", "#-12345", "#12345Z", "#123456\n"]:
		_check(not ComponentValue.input_problem(invalid_color, {"type": "color"}, {}).is_empty(), "误接受非法颜色 " + invalid_color)
	_check(ComponentValue.message_problem([1.0, true, "文字", {"opacity": .5}], "list").is_empty(), "误拒绝混合消息列表")
	for invalid in [[null], [[1]], [{"other": 1}], [{"width": -1}], [NAN], ["🌙".repeat(16385)]]:
		_check(ComponentValue.message_problem(invalid, "list").contains("第 1 项"), "非法列表消息未定位到错误的列表项")
	damaged = book.duplicate(true)
	damaged.componentHost.instances[1].inputRules.incoming.maxItems = 1
	host.setup(damaged, state)
	issue = host.start()
	_check(issue.contains("来件") and issue.contains("最多 1 项") and host._messages.is_empty(), "接收端用默认值掩盖了超长列表")
	_check(host.snapshot().parcel_box.state == config.instances[1].state, "接收失败遗留了部分状态")
	state.restore(book.variables)
	damaged = book.duplicate(true)
	damaged.componentHost.instances[1].receives.clear()
	host.setup(damaged, state)
	issue = host.start()
	_check(issue.contains("订阅能力") and host._messages.is_empty(), "未授权的接收者读到了消息")
	state.restore(book.variables)
	host.setup(book, state)
	var started := host.start()
	var entered := host.enter_scene(config.instances[2].target.sceneId)
	_check(started.is_empty() and entered.is_empty(), "清单组件无法启动或进入场景")
	var copy := host.snapshot()
	copy.parcel_a.state.poses[0].x = 8.0
	_check(host.snapshot().parcel_a.state.poses[0].x == .25, "外部快照修改了运行实例")
	var elapsed := host.tick(1.0)
	var left := host.finish_story()
	_check(elapsed.is_empty() and left.is_empty() and not host.snapshot().has("scene_parcel"), "离场后清单未释放")
	entered = host.enter_scene(config.instances[2].target.sceneId)
	var fresh := host.snapshot()
	_check(entered.is_empty() and fresh.scene_parcel.state.rows == [3.0] and fresh.parcel_a.state.rows == [4.0, 5.0], "重新进场继承了旧清单或覆盖了常驻状态")


func _guard_cases(book: Dictionary) -> void:
	var state := State.new()
	state.setup(book)
	state.restore(book.variables)
	var host := Host.new()
	var damaged := book.duplicate(true)
	damaged.componentHost.instances[0].emits.clear()
	host.setup(damaged, state)
	var issue := host.start()
	_check(issue.contains("甲钟塔") and issue.contains("消息"), "未拒绝未授权的消息")
	_check(state.variables == book.variables and host.snapshot().counter_a.state.base == 0, "失败事件遗留了部分参数或实例写入")
	damaged = book.duplicate(true)
	damaged.componentHost.instances[0].fields.current.access = "read"
	host.setup(damaged, state)
	_check(host.start().contains("授权") and state.variables == book.variables, "只读字段被写入")
	damaged = book.duplicate(true)
	damaged.componentHost.instances[0].events[0].entry = "missing"
	host.setup(damaged, state)
	_check(host.start().contains("入口") and state.variables == book.variables, "失效入口回退到了首个事件")
	damaged = book.duplicate(true)
	damaged.componentHost.instances = damaged.componentHost.instances.slice(0, 3)
	damaged.componentHost.instances[0].receives["counter.ready"] = "number"
	damaged.componentHost.instances[0].events.append({"id": "loop", "event": "message", "message": "counter.ready", "entry": "counter_show"})
	damaged.componentHost.messageBudget = 4
	host.setup(damaged, state)
	_check(host.start().contains("消息连锁") and host._messages.is_empty(), "循环发送未在预算内停止")
	var machine := Machine.new()
	machine.configure(book.componentHost.programs, state.variables, [])
	var rejected := machine.start("runtime_counter", book.componentHost.instances[0].inputs)
	_check(rejected.status == "failed" and rejected.message.contains("未挂载"), "剧情执行器借用了组件私有状态")
	state.restore(book.variables)
	_check(state.write("active_b", false).is_empty(), "无法预设乙停用")
	host.setup(book, state)
	_check(host.start().is_empty() and state.variables.message_sum == 10, "初始停用的实例执行了启动事件")
	_check(host.snapshot().counter_b.state.base == 0 and state.variables.value_b == 0, "停用实例修改了初始值")
	_check(host.stop().is_empty() and state.variables.exits_a == 1 and state.variables.exits_b == 0, "停用对象错误执行退出事件")
	_check(host.snapshot().is_empty(), "退出后仍有实例")


func _play() -> void:
	var story = _player.story
	var book: Dictionary = story._book
	var original := book.duplicate(true)
	_check(story._line.id == "component_line_1", "没有进入第一句")
	_check(story._variables.message_sum == 30 and story._variables.message_last == 20, "启动消息没有按挂载顺序交付")
	_check(story._components.snapshot().size() == 9 and story._components._messages.is_empty(), "启动实例或队列不符")
	_lists([1.0, 2.0], [10.0], [3.0])
	var clock: String = book.componentHost.instances[3].fields.seconds.id
	_check(story._variables[clock] == 0, "自动创建的计时器初值不符")
	_counter("a", 10, 0, 0.0)
	_counter("b", 20, 0, 0.0)
	await _shot("first")
	story.tick(.75)
	_counter("a", 10, 1, .75)
	_counter("b", 20, 1, .75)
	story.command("advance")
	_check(story._line.id == "component_line_2", "切换对白失败")
	story.command("save")
	_check(story.save_error.is_empty(), "带列表状态的快存失败：" + story.save_error)
	_damaged_history()
	story.command("pause")
	story.tick(3.0)
	story.command("resume")
	story.command("history")
	_check(story._reviewing, "未进入回顾")
	story.tick(1.0)
	story.command("history")
	_counter("a", 10, 1, .75)
	_check(story._variables[clock] == 0, "暂停或回顾期间计时器继续运行")
	_check(story._state.write("active_b", false).is_empty(), "乙无法停用")
	story.tick(1.0)
	_counter("a", 10, 3, 1.75)
	_counter("b", 20, 1, .75)
	_check(story._variables[clock] == 1, "一秒后没有写入计时秒数")
	_lists([4.0, 5.0], [4.0, 5.0], [4.0, 5.0])
	_check(story._state.write("active_b", true).is_empty(), "乙无法重新启用")
	story.command("advance")
	_check(story._waiting == "choice" and story._choices.size() == 1, "定时前错误显示选项")
	story.tick(.25)
	_counter("a", 10, 4, 2.0)
	_counter("b", 20, 2, 1.0)
	_check(story._variables[clock] == 2, "第二秒没有更新计时秒数")
	_lists([], [], [])
	_check(story._choices.size() == 2, "计时事件未刷新当前选项")
	await _shot("choice")
	story.choose(1)
	_check(story._line.id == "component_line_3", "新增选项不能进入后文")
	story.command("back")
	_check(story._waiting == "choice" and story._choices.size() == 1, "回退没有恢复定时前的选择")
	_counter("a", 10, 3, 1.75)
	_check(story._variables[clock] == 1, "回退未恢复计时秒数")
	_lists([4.0, 5.0], [4.0, 5.0], [4.0, 5.0])
	story.command("load")
	_check(story._line.id == "component_line_2" and story._variables.message_sum == 30, "读档重发启动消息或位置不符")
	_counter("a", 10, 1, .75)
	_counter("b", 20, 1, .75)
	_check(story._variables[clock] == 0, "读档未恢复计时秒数")
	_lists([1.0, 2.0], [10.0], [3.0])
	await _shot("restored")
	story.tick(.25)
	_counter("b", 20, 2, 1.0)
	_check(story._variables[clock] == 1, "读档后计时余量丢失")
	_lists([4.0, 5.0], [4.0, 5.0], [4.0, 5.0])
	story.command("restart")
	_check(story._variables.message_sum == 0 and story._components.snapshot().counter_a.state.count == 2, "重新开始错误地重新挂载了常驻实例")
	story.tick(.5)
	_counter("a", 10, 3, 1.5)
	story.shutdown()
	story.shutdown()
	_check(story._variables.exits_a == 1 and story._variables.exits_b == 1, "退出事件没有恰好执行一次")
	_check(story._variables.value_a == 0 and story._variables.value_b == 0 and story._components.snapshot().is_empty(), "退出未释放所有实例")
	_check(original == book, "运行修改了编译快照")
	_guard_cases(book)
	_list_guards(book)
	story.setup(book, _player.stage, _player._audio)
	_counter("a", 10, 0, 0.0)
	_check(story._variables.message_sum == 30 and story._variables.exits_a == 0, "新会话保留了旧实例")


func _run() -> void:
	_directory = OS.get_cmdline_user_args()[0].replace("\\", "/").get_base_dir()
	_player = PlayerScene.instantiate()
	_player.story.failed.connect(func(message: String): _check(false, message))
	root.add_child(_player)
	_player.set_process(false)
	if _errors.is_empty():
		await _play()
	var report := FileAccess.open(_directory.path_join("components-report.json"), FileAccess.WRITE)
	report.store_string(JSON.stringify({"checks": _checks, "samples": _samples, "errors": _errors}, "\t", false, true))
	report.close()
	if _errors.is_empty():
		print("VNS_COMPONENTS_ACCEPTED")
		_player.stage.command.emit("stop")
	else:
		quit(1)
