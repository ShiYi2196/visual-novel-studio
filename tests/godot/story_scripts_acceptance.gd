extends SceneTree

const PlayerScene = preload("res://main.tscn")
const Host = preload("res://story_components.gd")
const State = preload("res://story_state.gd")

var _player: Node
var _directory := ""
var _checks := 0
var _errors: Array[String] = []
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
	_check(root.visible and not image.is_empty(), "窗口没有显示 " + name)
	_check(image.save_png(_directory.path_join("scripts-%s.png" % name)) == OK, "截图失败 " + name)
	var story = _player.story
	_samples.append({"name": name, "home": story._variables.ledger_home_value, "scene": story._variables.ledger_scene_value,
		"waiting": story._waiting, "instances": story._components.snapshot()})


func _ledger(identity: String, base: int, last: int, messages: int, count: int) -> void:
	var story = _player.story
	var record: Dictionary = story._components.snapshot()[identity]
	var state: Dictionary = record.state
	_check(state.base == base and story._variables[identity + "_value"] == base + count, "同步函数或计数写入不符 " + identity)
	_check(state.history == [float(base), float(last), float(base), -1.0], "列表改写、循环或负半数取整不符 " + identity)
	_check(state.snapshot == [float(base), float(last), float(base)], "发送后又修改的列表影响了已发送的消息 " + identity)
	_check(state.pose == {"opacity": .5, "x": .25}, "变换操作错误 " + identity)
	_check(state.messages == messages and state.caption == "counter.ready=%d/true" % base, "消息串发、顺序或短路求值错误 " + identity)
	_check(record.timers.tick.count == count and state.count == count and is_equal_approx(state.elapsed, count * .5), "定时载荷错误 " + identity)
	_check(story._variables[identity + "_starts"] == 1 and story._variables[identity + "_exits"] == 0, "意外重放进入或离开 " + identity)


func _guard_cases(source: Dictionary) -> void:
	var sample := source.duplicate(true)
	sample.componentHost.instances = sample.componentHost.instances.filter(func(owner: Dictionary) -> bool: return owner.id == "ledger_home")
	for fault in ["版本", "入口", "授权", "绑定", "辅助函数", "消息", "列表", "除数", "未知操作", "循环", "执行预算", "数据预算"]:
		var book := sample.duplicate(true)
		var owner: Dictionary = book.componentHost.instances[0]
		var program: Dictionary = book.componentHost.scripts.script_ledger
		var body: Array = program.functions.arrive.body
		var expected := str(fault)
		match fault:
			"版本": owner.scriptVersion = 1
			"入口": owner.events[0].entry = "depart"
			"授权": owner.fields.current.access = "read"
			"绑定":
				owner.fields.current.id = "value_a"
				expected = "挂载授权"
			"辅助函数":
				program.contracts.clear()
				expected = "ledger_double"
			"消息": owner.emits.erase("ledger.rows")
			"列表":
				owner.itemTypes.history = "boolean"
				expected = "history"
			"除数": book.variables.ledger_divisor = 0.0
			"未知操作":
				body.back().expression.name = "unknownOperation"
				expected = "unknownOperation"
			"循环", "执行预算", "数据预算":
				var rows: Array = owner.inputs.rows
				rows.resize(1024 if fault == "数据预算" else 257)
				rows.fill(1.0)
				if fault == "执行预算":
					var loop: Dictionary = body.filter(func(statement: Dictionary) -> bool: return statement.kind == "for")[0]
					loop.body.append(loop.body[0].duplicate(true))
		var state := State.new()
		state.setup(book)
		state.restore(book.variables)
		var host := Host.new()
		host.setup(book, state)
		var issue := host.start()
		_check(issue.contains(expected) and issue.contains(owner.id), "失败原因或实例定位错误 %s %s" % [fault, issue])
		_check(state.variables == book.variables and host.snapshot().ledger_home.state == owner.state and host._messages.is_empty(),
			"失败的脚本事件提交了部分参数、私有状态或消息 " + fault)


func _reenter(book: Dictionary) -> void:
	var state := State.new()
	state.setup(book)
	state.restore(book.variables)
	var host := Host.new()
	host.setup(book, state)
	var scene_id: String = book.componentHost.instances.filter(func(item: Dictionary) -> bool: return item.id == "ledger_scene")[0].target.sceneId
	var issue := host.start()
	_check(issue.is_empty(), issue)
	for attempt in 2:
		issue = host.enter_scene(scene_id)
		_check(issue.is_empty() and state.variables.ledger_scene_starts == attempt + 1, "进入次数不符 " + issue)
		var initial: Dictionary = host.snapshot().ledger_scene
		_check(initial.state.count == 0 and initial.timers.tick.count == 0 and initial.state.messages == 14, "场景继承了旧脚本状态")
		issue = host.tick(.5)
		_check(issue.is_empty() and state.variables.ledger_scene_value == 15, "场景计时未开始 " + issue)
		issue = host.enter_scene(scene_id)
		_check(issue.is_empty() and state.variables.ledger_scene_starts == attempt + 1, "同场景重复进入触发脚本")
		issue = host.finish_story()
		_check(issue.is_empty() and not host.snapshot().has("ledger_scene") and state.variables.ledger_scene_exits == attempt + 1, "场景脚本未清理")
	_check(host.snapshot().ledger_home.state.count == 2 and state.variables.ledger_home_starts == 1, "场景重入重置了常驻脚本")
	issue = host.stop()
	_check(issue.is_empty() and state.variables.ledger_home_exits == 1 and state.variables.ledger_scene_exits == 2, "退出顺序或次数错误 " + issue)


func _play() -> void:
	var story = _player.story
	var book: Dictionary = story._book
	var original := book.duplicate(true)
	_check(story._line.id == "component_line_1", "脚本夹具未到达首句")
	_check(story._variables.message_sum == 36 and story._variables.message_last == 6, "蓝图未接收脚本发出的消息")
	_ledger("ledger_home", 6, 2, 36, 0)
	_ledger("ledger_scene", 14, 4, 14, 0)
	await _shot("first")
	story.tick(.75)
	story.command("advance")
	story.command("save")
	_check(story._line.id == "component_line_2" and story.save_error.is_empty(), "脚本状态快存失败 " + story.save_error)
	story.command("pause")
	story.tick(1.0)
	story.command("resume")
	_ledger("ledger_home", 6, 2, 36, 1)
	_ledger("ledger_scene", 14, 4, 14, 1)
	var issue: String = story._state.write("active_b", false)
	_check(issue.is_empty(), "无法停用常驻脚本 " + issue)
	story.tick(.5)
	_ledger("ledger_home", 6, 2, 36, 1)
	_ledger("ledger_scene", 14, 4, 14, 2)
	issue = story._state.write("active_b", true)
	_check(issue.is_empty(), "无法恢复常驻脚本 " + issue)
	story.command("advance")
	_check(story._waiting == "choice" and story._choices.size() == 1, "脚本计时前错误显示选项")
	story.tick(.25)
	_ledger("ledger_home", 6, 2, 36, 2)
	_ledger("ledger_scene", 14, 4, 14, 3)
	_check(story._choices.size() == 2, "脚本未刷新当前剧情条件")
	await _shot("choice")
	story.choose(1)
	_check(story._line.id == "component_line_3", "脚本解锁的选项不能进入后文")
	story.command("back")
	_check(story._waiting == "choice" and story._choices.size() == 1, "回退未恢复脚本触发前的选择")
	_ledger("ledger_home", 6, 2, 36, 1)
	_ledger("ledger_scene", 14, 4, 14, 2)
	story.command("load")
	_check(story._line.id == "component_line_2" and story._variables.message_sum == 36, "读档错误重放脚本")
	_ledger("ledger_home", 6, 2, 36, 1)
	_ledger("ledger_scene", 14, 4, 14, 1)
	await _shot("restored")
	story.tick(.25)
	_ledger("ledger_home", 6, 2, 36, 2)
	_ledger("ledger_scene", 14, 4, 14, 2)
	story.shutdown()
	story.shutdown()
	_check(story._variables.ledger_home_exits == 1 and story._variables.ledger_scene_exits == 1, "退出脚本没有恰好执行一次")
	_check(story._components.snapshot().is_empty() and book == original, "关闭后仍有脚本实例或编译数据被修改")
	_guard_cases(book)
	_reenter(book)


func _run() -> void:
	_directory = OS.get_cmdline_user_args()[0].replace("\\", "/").get_base_dir()
	_player = PlayerScene.instantiate()
	_player.story.failed.connect(func(message: String): _check(false, message))
	root.add_child(_player)
	_player.set_process(false)
	if _errors.is_empty():
		await _play()
	var report := FileAccess.open(_directory.path_join("scripts-report.json"), FileAccess.WRITE)
	report.store_string(JSON.stringify({"checks": _checks, "samples": _samples, "errors": _errors}, "\t", false, true))
	report.close()
	if _errors.is_empty():
		print("VNS_SCRIPTS_ACCEPTED")
		_player.stage.command.emit("stop")
	else:
		quit(1)
