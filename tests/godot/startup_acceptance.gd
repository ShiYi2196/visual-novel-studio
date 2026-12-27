extends SceneTree

const PlayerScene = preload("res://main.tscn")
const Snapshot = preload("res://story_snapshot.gd")
const StoryState = preload("res://story_state.gd")
const WINDOW := Vector2i(1280, 720)
const INITIAL_RESULTS := {
	"listed_fare": 12, "paid_fare": 9, "port_closed": true, "bulletin": "待发布", "voyage_no": -1,
}
var _player: Node
var _output: String
var _plan: Dictionary
var _failed := false


func _initialize() -> void:
	_run.call_deferred()


func _check(ok: bool, message: String) -> void:
	if not ok and not _failed:
		_failed = true
		push_error(message)
		quit(1)


func _state(waiting: String, label: String) -> void:
	var story = _player.story
	var stage = _player.stage
	var starting := waiting.is_empty() or waiting in ["gamePage", "startupMenu"]
	_check(story._startup.active() == starting and story._waiting == waiting,
		label + " · 启动流程或等待状态错误，当前为 " + str(story._waiting))
	_check((stage._game_menu.reading_menu() == "title") == (waiting == "title"), label + " · 标题显示时机错误")
	_check(stage.dialogue_visible() == (waiting == "line"), label + " · 对白显示时机错误")
	_check(waiting.is_empty() or story._clips.is_empty(), label + " · 启动视频残留")
	_check(starting or stage._game_page == null, label + " · 启动页面残留")


func _dialogue(identity: String, expected: String) -> void:
	_state("line", identity)
	var story = _player.story
	_check(story._line.get("id") == identity, "剧情位置错误，应在 " + identity)
	var stage = _player.stage
	var body: RichTextLabel = stage._dialogue._body
	_check(not stage._transition.visible and stage.page_visible("line") and body.is_visible_in_tree()
		and stage.text_complete() and body.get_parsed_text().strip_edges() == expected,
		identity + " · 过渡后应完整显示剧情对白，实际为「%s」" % body.get_parsed_text())


func _results(label: String, expected: Dictionary) -> void:
	var variables: Dictionary = _player.story._variables
	for key: String in expected:
		var actual: Variant = variables.get(key)
		_check(StoryState.same_value_type(expected[key], actual) and actual == expected[key],
			"%s · 接收参数 %s 应为 %s，实际为 %s" % [label, key, var_to_str(expected[key]), var_to_str(actual)])


func _blueprint_wait(identity: String, remaining: float) -> void:
	var story = _player.story
	_state("", identity + " · 蓝图等待")
	_check(story._in_graph and story._startup.current.get("id") == identity and is_equal_approx(story._remaining, remaining),
		identity + " · 蓝图未按实参等待")
	if identity == "departure":
		var step: Dictionary = story._startup.current
		_check(step.get("inputs") == {"seconds": 0.5} and step.get("inputBindings") == {"depart": "port_closed"},
			"启航蓝图的固定输入或故事变量绑定被改写")
		_check(story._graph_context.get("inputs") == {"seconds": 0.5, "depart": true}, "启航蓝图未读取本局的封港状态")
	_results(identity + " · 等待期间", INITIAL_RESULTS)


func _departure_results(voyage: int) -> void:
	_results("第 %d 次启航" % voyage, {
		"listed_fare": 12, "paid_fare": 0, "port_closed": false, "bulletin": "", "voyage_no": voyage,
	})


func _line(identity: String, starts: int, voyage: int) -> void:
	_dialogue(identity, "启航准备完成。" if identity == "ready" else "灯塔已在身后。")
	var story = _player.story
	_check(story._variables.starts == starts and story._variables.coins == 10,
		identity + " · 初始化次数或本局金币错误 " + str(story._variables))
	_check(story._variables.page_shows == 2 + starts * 2, identity + " · 启动页面显示次数错误")
	_departure_results(voyage)


func _settle() -> void:
	await process_frame
	await process_frame
	await RenderingServer.frame_post_draw


func _shot(label: String, expected := Color.TRANSPARENT) -> PackedByteArray:
	await _settle()
	var image := root.get_texture().get_image()
	if image == null or image.get_size() != WINDOW or not root.visible or root.mode == Window.MODE_MINIMIZED:
		_check(false, label + " · 窗口不可见或截图尺寸错误")
		return PackedByteArray()
	_check(image.save_png(_output.path_join(label + ".png")) == OK, label + " · 截图写入失败")
	if expected.a > 0.0:
		var pixel := image.get_pixel(640, 360)
		var difference := pixel - expected
		_check(absf(difference.r) + absf(difference.g) + absf(difference.b) < 0.15, label + " · 画面颜色错误 " + pixel.to_html())
	return image.get_region(Rect2i(240, 180, 800, 360)).get_data()


func _check_text_pixels(area: Rect2i, color: Color, message: String) -> void:
	var image := root.get_texture().get_image()
	var sample := area.intersection(Rect2i(Vector2i.ZERO, image.get_size()))
	var painted := 0
	for row in range(sample.position.y, sample.end.y, 2):
		for column in range(sample.position.x, sample.end.x, 2):
			var difference := image.get_pixel(column, row) - color
			if absf(difference.r) + absf(difference.g) + absf(difference.b) < 0.35:
				painted += 1
				if painted >= 40:
					return
	_check(false, message)


func _key(code: Key) -> void:
	for down: bool in [true, false]:
		var event := InputEventKey.new()
		event.keycode = code
		event.pressed = down
		root.push_input(event, true)
	await _settle()


func _click(button: Button, caption: String) -> void:
	if button == null or not button.is_visible_in_tree() or button.disabled:
		_check(false, "缺少可点击的「%s」按钮" % caption)
		return
	var center := button.get_global_transform_with_canvas() * (button.size * 0.5)
	var motion := InputEventMouseMotion.new()
	motion.position = center
	motion.global_position = center
	root.push_input(motion, true)
	if root.gui_get_hovered_control() != button:
		_check(false, "「%s」按钮中心实际命中 %s" % [caption, root.gui_get_hovered_control()])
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


func _page(identity: String, shows: int) -> Button:
	_state("gamePage", identity)
	var story = _player.story
	var stage = _player.stage
	var step: Dictionary = story._startup.current
	var page = stage._game_page
	if step.get("id") != identity or page == null or not page.is_visible_in_tree():
		_check(false, "应显示启动页面 %s，当前步骤 %s" % [identity, step.get("id")])
		return null
	_check(stage.page_visible("gamePage") and not stage.ui_waiting() and page._paused == paused,
		identity + " · 页面可见性或暂停状态错误")
	_check(story._variables.page_shows == shows and story._history.is_empty(),
		identity + " · 显示事件次数错误或写入了剧情历史 " + str(story._variables))
	_check(page._local.get("pageId") == step.page.pageId and page._local.get("inputs") == step.page.inputs,
		identity + " · 启动页面身份或调用输入错误")
	var message: String = step.page.inputs.message
	var displayed := false
	for label: Label in page.find_children("*", "Label", true, false):
		if label.is_visible_in_tree() and label.text == message:
			var area := label.get_global_transform_with_canvas() * Rect2(Vector2.ZERO, label.size)
			displayed = area.has_area() and root.get_visible_rect().encloses(area) and label.get_line_count() <= label.get_visible_line_count()
			break
	_check(displayed, identity + " · 未完整显示输入文字「%s」" % message)
	var confirm := stage._game_page.get_node_or_null("StartupConfirm") as Button
	if identity == "departure_confirm":
		_check(confirm != null and confirm.text == "继续", "确认页缺少 StartupConfirm 继续按钮")
		return confirm
	_check(confirm == null or not confirm.is_visible_in_tree(), identity + " · 多余的继续按钮")
	return page.available_button("blueprint") if identity == "departure_log" else null


func _timed_pages() -> void:
	var story = _player.story
	await _shot("page-auto-close")
	_page("port_notice", 1)
	story.command("advance")
	await _key(KEY_ESCAPE)
	story.tick(0.875)
	_page("port_notice", 1)
	story.tick(0.125)
	await _shot("page-duration")
	_page("tide_notice", 2)
	story.tick(0.25)
	story.command("pause")
	story.command("advance")
	story.tick(3.0)
	await _shot("page-paused")
	_check(paused, "计时页未暂停")
	_page("tide_notice", 2)
	story.command("resume")
	story.tick(0.125)
	_page("tide_notice", 2)
	story.tick(0.125)
	_blueprint_wait("welcome", 0.25)
	var problem: String = story._state.write("voyage_no", 41)
	_check(problem.is_empty(), "设置已有航次失败 " + problem)
	story.tick(0.25)
	_state("title", "计时页和赠币蓝图完成后进入标题")
	_check(story._variables.page_shows == 2 and story._variables.coins == 8, "标题前页面或赠币蓝图执行次数错误")
	_results("标题前蓝图完成", {
		"listed_fare": 5, "paid_fare": 9, "port_closed": false, "bulletin": "港口开放", "voyage_no": 41,
	})


func _confirm_departure(starts: int) -> Button:
	var story = _player.story
	_check(story._variables.starts == starts and story._variables.coins == 10, "启航确认前初始化未完成")
	_departure_results(starts)
	story.command("advance")
	if starts == 2:
		story.command("load")
	story.tick(4.0)
	var before: PackedByteArray
	if starts == 1:
		before = await _shot("page-confirm")
	else:
		await _settle()
	var confirm := _page("departure_confirm", starts * 2 + 1)
	await _click(confirm, "继续")
	if starts == 1:
		story.tick(0.125)
		_check(_player.stage._transition.is_visible_in_tree(), "确认后缺少页面间叠化")
		var blending := await _shot("page-dissolve")
		story.tick(0.125)
		var after := await _shot("page-close")
		_check(before != after and blending != before and blending != after, "叠化画面未呈现两次不同的页面输入")
	story.tick(4.0)
	_check(not _player.stage._transition.visible, "确认页叠化未结束")
	await _settle()
	return _page("departure_log", starts * 2 + 2)


func _reveal_story(starts: int, dissolve := false) -> void:
	var story = _player.story
	var stage = _player.stage
	_check(stage._game_page == null and stage._transition.is_visible_in_tree(), "日志关闭后未进入过渡")
	if starts == 1 or dissolve:
		await _shot("page-dissolve-start" if dissolve else "page-color-start")
		_check_text_pixels(Rect2i(240, 288, 800, 87), Color("#ffda87"), "过渡首帧缺少离场页面的金色航行提示")
	if dissolve:
		story.tick(0.125)
		_check(stage._transition.is_visible_in_tree() and stage.dialogue_visible(), "页面叠化时未显示目标剧情")
		await _shot("page-dissolve-story")
		story.tick(0.125)
	else:
		story.tick(0.375)
		_check(story._startup.active() and stage._transition.is_visible_in_tree()
			and not stage.dialogue_visible(), "离开启航须知时应先显示色幕")
		if starts == 1:
			await _shot("page-transition", Color.MAGENTA)
		story.tick(0.375)
	await _shot("ready" if starts == 1 else "page-skipped-%d" % starts)
	_line("ready", starts, starts)
	var body: RichTextLabel = stage._dialogue._body
	_check_text_pixels(Rect2i(body.get_global_rect()), Color.WHITE, "过渡后截图中缺少首句对白文字")


func _interrupted_departures() -> void:
	var story = _player.story
	story._book.startup.repeat = "launch"
	story.restart()
	story.command("start")
	story.tick(0.25)
	story.command("advance")
	_blueprint_wait("departure", 0.5)
	if _failed:
		return
	var inputs: Dictionary = story._startup.current.inputs
	await _key(KEY_F5)
	story.tick(1.0)
	_state("title", "初始化等待中重开")
	_check(not story._in_graph and story._variables.coins == 7 and story._variables.page_shows == 10,
		"重开后仍继续了旧蓝图或进入了启航确认页")
	_results("中断蓝图后重开", INITIAL_RESULTS)

	story.command("start")
	story.tick(0.25)
	var seconds: float = inputs.seconds
	inputs.seconds = -1.0
	var failures: Array[String] = []
	var capture := func(message: String) -> void: failures.append(message)
	story.failed.disconnect(_player._error)
	story.failed.connect(capture)
	story.command("advance")
	story.failed.disconnect(capture)
	story.failed.connect(_player._error)
	inputs.seconds = seconds
	_check(story._broken and failures.size() == 1 and failures[0].contains("等待时长不能为负数"),
		"应在蓝图写入输出后的等待节点失败，实际为 " + str(failures))
	_check(story._variables.starts == 6 and story._variables.coins == 7 and story._variables.page_shows == 10,
		"等待失败前后执行的蓝图节点或页面顺序错误")
	_results("蓝图执行失败", INITIAL_RESULTS)
	story.restart()
	_state("title", "蓝图失败后重开")


func _invalid_startup_saves() -> void:
	var story = _player.story
	var stable := Snapshot.capture(story)
	var original := stable.duplicate(true)
	_check(stable.get("pageStack", []).size() == 1 and Snapshot.valid_history(story._book, [stable]),
		"调用中的开场页面快照应有效并保留一个返回帧")
	if _failed:
		return
	var changes := {"index": 1, "stepId": "route_notice", "startup": "beforeNewGame", "pageRemaining": -0.5}
	for field: String in changes:
		var invalid := stable.duplicate(true)
		invalid.pageStack[0][field] = changes[field]
		_check(not Snapshot.valid_history(story._book, [invalid]), "错误的开场返回帧仍通过存档校验 · " + field)
		_check(stable == original and Snapshot.capture(story) == original, "坏档校验改写了原快照或当前进度 · " + field)


func _story_button(identity: String) -> void:
	if _failed:
		return
	var page = _player.stage._game_page
	var button: Button = page._inputs.get(_plan[identity], {}).get("button") if page != null else null
	var captions := {"read": "查阅灯塔日志", "jump": "直接驶向外海", "close": "关闭"}
	await _click(button, captions[identity])


func _story_line(node_id: String, identity: String) -> void:
	_dialogue(identity, _plan.lines[identity])
	var story = _player.story
	var pages = story._pages
	_check(story._node_id == node_id and not _player.stage.ui_waiting(), identity + " · 剧情目标错误或仍有页面等待")
	_check(story._variables.receipt == 0, identity + " · 点击后续步骤提前执行或新局沿用了日志结果")
	if node_id == "harbor_log":
		_check(pages.frames.size() == 1 and pages.jump.is_empty(), identity + " · 开场调用应只保留一个页面返回帧")
		if _failed:
			return
		var frame: Dictionary = pages.frames[0]
		_check(frame.get("startup") == "beforeTitle" and frame.get("stepId") == "log_notice" and frame.get("index") == 0
			and frame.origin.button == _plan.read and not frame.event.is_empty() and frame.values.stamps == 1
			and is_equal_approx(frame.get("pageRemaining", 0.0), 1.25), identity + " · 日志来源、蓝图返回点、印章或计时错误")
	elif node_id == "open_sea":
		_check(pages.frames.is_empty() and pages.jump.get("startup") == "beforeNewGame" and pages.jump.get("stepId") == "route_notice",
			identity + " · 直接跳转应保留新游戏前的来源且没有页面返回帧")


func _quick_roundtrip(node_id: String, first: String, last: String) -> void:
	if _failed:
		return
	_story_line(node_id, first)
	await _key(KEY_F2)
	_check(_player.story.save_error.is_empty() and _player.stage._toolbar._notice.text.contains("已快存"),
		first + " · 快存失败 " + _player.story.save_error)
	await _key(KEY_SPACE)
	_story_line(node_id, last)
	await _key(KEY_F3)
	_check(_player.stage._toolbar._notice.text.contains("已读取快存"), first + " · 快读未成功")
	_story_line(node_id, first)
	await _shot("story-loaded-" + node_id)
	await _key(KEY_SPACE)
	_story_line(node_id, last)


func _finish_log() -> void:
	await _key(KEY_SPACE)
	_page("log_notice", 1)
	var story = _player.story
	_check(story._startup.to_title and is_equal_approx(story._startup.page_remaining, 1.25), "返回开场后应继续原页面的剩余计时")
	_check(story._pages.frames.is_empty() and story._pages.jump.is_empty() and story._state.page_id == _plan.pageId,
		"日志结束后应弹出返回帧并恢复原开场页面")
	_check(story._state.page_values.get("stamps") == 2 and story._variables.receipt == 2,
		"应恢复原印章，先续执行蓝图再由按钮后续步骤领取两枚印章")


func _read_log() -> void:
	var story = _player.story
	var stage = _player.stage
	await _shot("story-before-title")
	_page("log_notice", 1)
	story.tick(0.75)
	await _story_button("read")
	_state("line", "标题前调用日志")
	_check(stage._transition.is_visible_in_tree(), "进入日志时缺少叠化")
	var start := await _shot("story-dissolve-start")
	_check_text_pixels(Rect2i(240, 288, 800, 87), Color("#ffda87"), "进入剧情的叠化首帧缺少原开场页面提示")
	story.tick(0.125)
	var middle := await _shot("story-dissolve-middle")
	story.tick(0.125)
	var finish := await _shot("story-log")
	_check(start != finish and middle != start and middle != finish, "开场页面到剧情的叠化缺少中间画面")
	story.tick(3.0)
	_story_line("harbor_log", "log_open")
	_invalid_startup_saves()
	await _quick_roundtrip("harbor_log", "log_open", "log_end")
	await _finish_log()
	await _shot("story-returned")
	_check(story._variables.completed == 0, "日志返回时提前执行了页面之后的开场步骤")
	await _story_button("close")
	_state("title", "关闭日志页")
	_check(story._variables.completed == 1 and story._variables.receipt == 2, "关闭后应只执行一次标题前后续步骤")
	await _shot("story-title")
	await _key(KEY_F3)
	_story_line("harbor_log", "log_open")
	await _key(KEY_SPACE)
	_story_line("harbor_log", "log_end")
	await _finish_log()
	story.tick(1.125)
	_page("log_notice", 1)
	story.tick(0.125)
	await _settle()
	_state("title", "读档后日志页剩余计时到期")
	_check(story._variables.completed == 2, "计时关闭后应继续标题前后续步骤")


func _menu_button(action: String) -> Button:
	for button: Button in _player.stage._game_menu.find_children("*", "Button", true, false):
		if button.get_meta("action", "") == action and button.is_visible_in_tree():
			return button
	return null


func _start_game(shows: int) -> void:
	await _click(_menu_button("start"), "开始游戏")
	if _failed:
		return
	_page("route_notice", shows)
	_check(not _player.story._startup.to_title and _player.story._state.page_values.get("stamps") == 0,
		"新游戏前应以初始页面变量打开航线选择")


func _change_course() -> void:
	var story = _player.story
	await _start_game(2)
	await _shot("story-before-new-game")
	await _story_button("jump")
	await _quick_roundtrip("open_sea", "sea_open", "sea_end")
	_check(story._variables.completed == 2, "直接跳转执行了点击或开场的后续步骤")
	await _key(KEY_SPACE)
	_state("title", "外海剧情结束后返回标题")
	_check(story._variables.completed == 2 and story._variables.page_shows == 2, "跳转结束后又恢复了开场流程")
	await _start_game(3)
	await _story_button("close")
	_dialogue("ordinary", _plan.lines.ordinary)
	_check(story._variables.completed == 3 and story._pages.frames.is_empty() and story._pages.jump.is_empty(),
		"正常关闭航线页应执行剩余开场步骤并进入默认剧情")
	await _shot("story-default")
	await _key(KEY_F3)
	_story_line("open_sea", "sea_open")
	await _key(KEY_SPACE)
	_story_line("open_sea", "sea_end")
	await _key(KEY_SPACE)
	_state("title", "从默认剧情快读外海存档后结束")
	_check(story._variables.completed == 3 and story._variables.page_shows == 3, "快读跳转存档后重复执行了开场流程")


func _prepare_player(profile_directory := "profile") -> String:
	var args := OS.get_cmdline_user_args()
	if args.size() != 1 or DisplayServer.get_name() == "headless":
		_check(false, "启动验收需要真实 Godot 窗口和隔离剧情文件")
		return ""
	var session := args[0].replace("\\", "/").get_base_dir()
	var scratch := session.get_base_dir()
	var profile := OS.get_environment("APPDATA").replace("\\", "/")
	var user_dir := ProjectSettings.globalize_path("user://").replace("\\", "/")
	if profile != scratch.path_join(profile_directory) or not user_dir.begins_with(profile + "/"):
		_check(false, "Godot 用户目录应位于本次隔离工程内")
		return ""
	_output = scratch.get_base_dir()
	_player = PlayerScene.instantiate()
	root.add_child(_player)
	_player.set_process(false)
	root.size = WINDOW
	root.move_to_center()
	return session


func _run() -> void:
	var session := _prepare_player()
	if session.is_empty():
		return
	var story = _player.story
	var plan_file := session.path_join("startup-story.json")
	if FileAccess.file_exists(plan_file):
		var plan: Variant = JSON.parse_string(FileAccess.get_file_as_string(plan_file))
		if not plan is Dictionary or not plan.has_all(["pageId", "read", "jump", "close", "lines"]):
			_check(false, "开场页剧情验收索引无效")
			return
		_plan = plan
		await _read_log()
		if not _failed:
			await _change_course()
		if not _failed:
			print("VNS_STARTUP_STORY_ACCEPTED")
			_player.stage.command.emit("stop")
		return
	var duration: float = story._book.assets.intro.video.duration
	var first := await _shot("intro")
	_state("", "标题前视频")
	var frame_size: Vector2 = Vector2(story._book.width, story._book.height)
	var clip: Dictionary = story._clips[0].object
	_check(is_equal_approx(clip.width * frame_size.x / (clip.height * frame_size.y), 1.5), "开场视频应保持原画比例")
	for action in ["start", "save", "back", "auto", "skip", "slots", "history", "load"]:
		story.command(action)
		_state("", "启动中应忽略其他命令")
		_check(not story._browsing and not story._reviewing and story._history.is_empty(), "启动时打开了菜单或记录了剧情进度")
	_check(not _player.is_processing() and is_equal_approx(story._remaining, duration), "开场视频时钟应从零开始")
	story.command("advance")
	story.tick(0.5)
	var playing := await _shot("locked")
	_state("", "禁止跳过")
	_check(playing != first and is_equal_approx(story._remaining, duration - 0.5), "禁跳视频应随时钟继续播放")
	story.command("pause")
	story.command("advance")
	story.tick(duration + 1.0)
	var frozen := await _shot("paused")
	_check(paused and frozen == playing and is_equal_approx(story._remaining, duration - 0.5), "暂停后视频画面或时钟变化")
	story.command("resume")
	story.tick(duration - 0.5)
	story.tick(0.5)
	_state("", "视频间过渡")
	await _shot("transition", Color.GREEN)
	story.tick(0.5)
	_state("", "可跳过视频")
	await _shot("skippable", Color.BLUE)
	story.command("advance")
	await _timed_pages()
	await _shot("title")

	for starts in [1, 2]:
		story.command("start")
		_check(_player.stage._transition.is_visible_in_tree(), "新游戏入口未开始叠化")
		story.tick(0.25)
		_state("", "新游戏视频")
		_check(story._variables.starts == starts - 1 and story._variables.coins == 7, "新局未重置或初始化提前执行")
		_results("开始新游戏", INITIAL_RESULTS)
		await _shot("new-game-%d" % starts, Color.BLUE)
		story.command("advance")
		_check(story._variables.starts == starts, "初始化蓝图未记录开局次数")
		_blueprint_wait("departure", 0.5)
		story.command("advance")
		story.tick(0.25)
		_blueprint_wait("departure", 0.25)
		_check(story._variables.coins == 7, "等待结束前已发放金币")
		story.tick(0.25)
		var close_button := await _confirm_departure(starts)
		if starts == 1:
			await _click(close_button, "关闭")
		else:
			await _key(KEY_SPACE)
		await _reveal_story(starts)
		if starts == 1:
			story.command("advance")
			_line("saved", starts, starts)
			story.command("save")
			_check(story.save_error.is_empty(), "快存失败 " + story.save_error)
		story.restart()
		_state("title", "返回标题时应跳过开场视频")
		_check(story._variables.coins == 7, "返回标题时重复执行了标题前蓝图或未清空本局金币")
		_results("重开返回标题", INITIAL_RESULTS)

	story.command("load")
	_line("saved", 2, 1)
	story.tick(4.0)
	_line("saved", 2, 1)
	await _shot("loaded")
	story.restart()
	var steps: Array = story._book.startup.beforeNewGame
	for step: Dictionary in steps:
		if step.kind == "blueprint":
			step.allowSkip = true
	var color_exit: Dictionary = steps.back().transition
	steps.back().transition = steps.front().transition
	story.command("start")
	story.command("advance")
	_check(story._variables.coins == 7 and story._variables.starts == 3, "跳过视频不应连带跳过后面的蓝图")
	_blueprint_wait("departure", 0.5)
	story.command("advance")
	await _confirm_departure(3)
	story.command("advance")
	await _reveal_story(3, true)
	steps.back().transition = color_exit

	story.restart()
	story.command("start")
	story.command("advance")
	story.tick(0.5)
	await _confirm_departure(4)
	story._book.startup.repeat = "title"
	await _key(KEY_ESCAPE)
	_state("title", "取消后应直接返回标题")
	_check(not _player.stage._transition.visible, "取消时播放了继续出口的色幕")
	story.tick(4.0)
	_state("title", "取消后应停留在标题")
	_check(story._variables.page_shows == 10 and story._variables.starts == 4, "取消后重复执行了开场页面或初始化")
	_results("取消启航返回标题", INITIAL_RESULTS)
	await _shot("page-cancel-title")
	story.restart()
	_state("", "每次进入标题")
	var repeated := await _shot("repeat-title")
	_check(first == repeated, "每次进入标题应从开场第一帧重播")
	if not _failed:
		await _interrupted_departures()
	if not _failed:
		print("VNS_STARTUP_ACCEPTED")
		_player.stage.command.emit("stop")
