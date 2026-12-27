extends "res://startup_acceptance.gd"

const LINES := {
	"departure": "汽笛响起，渡船启航。",
	"buoy": "船头经过红色航标。",
	"island": "远处的海岛露出了轮廓。",
}


func _menu(kind: String, identity: String) -> void:
	_state("startupMenu", identity)
	var story = _player.story
	var menu = _player.stage._game_menu
	var expected := "slots" if kind == "load" else kind
	var step: Dictionary = story._startup.current
	_check(step.get("kind") == "menu" and step.get("menu") == kind and step.get("id") == identity
		and story._startup.to_title == (kind != "load"), identity + " · 菜单来源或执行顺序错误 " + str(step))
	_check(menu.is_visible_in_tree() and menu.reading_menu() == expected and menu._title == null
		and menu.in_gallery() == (kind == "gallery") and _player.stage._game_page == null,
		identity + " · 实际显示的菜单为 " + menu.reading_menu())
	_check(paused and story._browsing and not story._manual and not story._reviewing
		and story._history.is_empty() and not story._startup.can_skip(), identity + " · 菜单未独占输入或已推进剧情")


func _heading(caption: String) -> void:
	for label: Label in _player.stage._game_menu.find_children("*", "Label", true, false):
		if label.is_visible_in_tree() and label.text.begins_with(caption):
			var area := label.get_global_transform_with_canvas() * Rect2(Vector2.ZERO, label.size)
			_check(root.get_visible_rect().encloses(area), caption + " · 菜单标题超出窗口")
			_check_text_pixels(Rect2i(area), Color("#f2f6ff"), caption + " · 截图中缺少菜单标题")
			return
	_check(false, "缺少可见的菜单标题「%s」" % caption)


func _save_hashes() -> Array[String]:
	var quick: String = _player.story._book.quickSave.file
	var hashes: Array[String] = []
	for file: String in [quick, quick + ".slot-01"]:
		hashes.append(FileAccess.get_sha256(file) if FileAccess.file_exists(file) else "")
	return hashes


func _blocked_inputs(label: String) -> void:
	var story = _player.story
	var before := _save_hashes()
	var step: Dictionary = story._startup.current
	for code in [KEY_F2, KEY_S, KEY_A]:
		await _key(code)
		_check(story._startup.active() and is_same(story._startup.current, step) and story._history.is_empty()
			and story._reading.mode.is_empty() and story.save_error.is_empty() and _save_hashes() == before,
			label + " · 按下 %s 后误保存、快进或离开了当前步骤" % OS.get_keycode_string(code))


func _title(departures: int) -> void:
	_state("title", "返回标题")
	var story = _player.story
	var menu = _player.stage._game_menu
	_check(not paused and not story._browsing and not menu.browsing() and not menu.in_gallery()
		and story._open_panel.is_empty() and story._record_mode.is_empty() and story._startup.current.is_empty()
		and not _player.stage._transition.visible and not story._cover_wait and story._startup.source.is_empty(),
		"返回标题后菜单、暂停或转场仍未清理")
	_check(story._variables.departures == departures and story._history.is_empty() and _menu_button("start") != null,
		"标题页缺少开始游戏按钮、残留剧情历史或重复执行了启航蓝图")


func _before_title() -> void:
	var story = _player.story
	var stage = _player.stage
	await _settle()
	_menu("preferences", "settings")
	if _failed:
		return
	var toggle: Button = stage._game_menu._panel.control_for("skipAll")
	_check(not story._state.preferences.skipAll, "首次启动应默认关闭跳过未读内容")
	await _click(toggle, "跳过未读内容")
	_check(story._state.preferences.skipAll and toggle.button_pressed, "点击开关后玩家设置未生效")
	await _blocked_inputs("设置")
	await _shot("menu-preferences")
	_heading("玩家设置")
	await _click(_menu_button("closePreferences"), "返回")
	_menu("flowchart", "routes")
	_check(stage._transition.is_visible_in_tree(), "关闭设置后缺少到流程图的叠化")
	var start := await _shot("menu-dissolve-start")
	_check_text_pixels(Rect2i(200, 250, 880, 230), Color("#f2f6ff"), "叠化首帧未保留设置面板文字")
	await _blocked_inputs("菜单间叠化")
	story.tick(0.125)
	_check(stage._transition.is_visible_in_tree(), "菜单间叠化被提前跳过")
	var middle := await _shot("menu-dissolve-middle")
	story.tick(0.125)
	var finish := await _shot("menu-flowchart")
	_menu("flowchart", "routes")
	_check(not stage._transition.visible and start != finish and middle != start and middle != finish,
		"设置到流程图的叠化缺少中间画面或未正常结束")
	_heading("剧情流程图")
	if _failed:
		return
	var body: RichTextLabel = stage._game_menu._panel._body
	_check(body.is_visible_in_tree() and body.get_parsed_text().contains("还没有可显示的剧情节点"), "首次开场的流程图应显示未探索状态")
	await _key(KEY_ESCAPE)
	_menu("gallery", "pictures")
	await _blocked_inputs("画廊")
	await _shot("menu-gallery")
	var gallery = stage._game_menu._gallery.record_page
	_check(gallery != null and gallery._rows.size() == 1, "开场画廊应显示作品设计的画廊网格")
	if _failed:
		return
	await _click(gallery._rows[0].button, "航道色标")
	await _shot("menu-gallery-detail")
	_check_text_pixels(Rect2i(320, 210, 240, 100), Color("#f0412d"), "画廊大图左上方缺少红色色标")
	_check_text_pixels(Rect2i(720, 396, 240, 96), Color("#28dc2d"), "画廊大图右下方缺少绿色色标")
	await _key(KEY_ESCAPE)
	_menu("gallery", "pictures")
	_check(gallery._rows[0].button.is_visible_in_tree(), "大图按 Esc 后应先回到画廊列表")
	await _key(KEY_F5)
	_menu("preferences", "settings")
	if _failed:
		return
	var restored: Button = stage._game_menu._panel.control_for("skipAll")
	_check(restored != null and restored.button_pressed and not stage._transition.visible,
		"画廊中重开应重新显示设置并保留玩家选择")
	await _shot("menu-restart-preferences")
	await _key(KEY_ESCAPE)
	story.tick(0.25)
	_menu("flowchart", "routes")
	await _key(KEY_ESCAPE)
	_menu("gallery", "pictures")
	await _click(_menu_button("galleryBack"), "返回")
	_title(0)
	await _shot("menu-title")


func _open_load(has_saves: bool) -> void:
	await _click(_menu_button("start"), "开始游戏")
	_check_load(has_saves)


func _check_load(has_saves: bool) -> void:
	_menu("load", "resume")
	var story = _player.story
	_check(story._record_mode == "load" and story._record_from_title, "开场存读档页应处于只读模式")
	for button: Button in _player.stage._game_menu.find_children("*", "Button", true, false):
		var action: String = button.get_meta("action", "")
		if button.is_visible_in_tree():
			_check(action not in ["save", "quickSave", "recordMode:save", "title"] and not action.begins_with("save:"),
				"开场读档页出现了额外操作 " + action)
	for action in ["loadQuick", "load:1"]:
		var read := _menu_button(action)
		_check(read != null and read.disabled == (not has_saves), "读档按钮的可用状态错误 " + action)
	_check(_menu_button("slots") != null, "读档页缺少返回按钮")


func _story_position(identity: String) -> void:
	_dialogue(identity, LINES[identity])
	var story = _player.story
	_check(story._variables.departures == 1 and story._state.preferences.skipAll and story._reading.mode.is_empty(),
		identity + " · 启航蓝图次数、玩家设置或阅读模式错误")
	_check(not paused and not story._browsing and not _player.stage._game_menu.visible
		and story._record_mode.is_empty() and story._pages.frames.is_empty() and story._pages.jump.is_empty(),
		identity + " · 进入剧情后仍有菜单、暂停或页面返回点")


func _empty_load() -> void:
	var story = _player.story
	await _open_load(false)
	await _shot("menu-load-empty")
	_heading("读取存档")
	await _key(KEY_F3)
	await _blocked_inputs("空档列表")
	story.tick(3.0)
	_menu("load", "resume")
	_check(_save_hashes() == ["", ""] and story._variables.departures == 0, "无档时产生了存档或提前启航")
	await _click(_menu_button("slots"), "返回")
	story.tick(0.375)
	_state("", "关闭读档页后的色幕")
	_check(not paused and not story._browsing and not _player.stage._game_menu.visible and story._cover_wait
		and _player.stage._transition.is_visible_in_tree(), "返回后应关闭读档页并播放完成连线的色幕")
	await _blocked_inputs("启航色幕")
	await _key(KEY_SPACE)
	await _shot("menu-transition", Color.CYAN)
	_check(story._variables.departures == 0 and story._cover_wait, "色幕未结束就执行了启航蓝图")
	story.tick(0.375)
	await _shot("menu-departure")
	_story_position("departure")


func _save_and_restart() -> void:
	var story = _player.story
	await _key(KEY_F2)
	_check(story.save_error.is_empty() and not _save_hashes()[0].is_empty(), "首句快存失败 " + story.save_error)
	await _key(KEY_SPACE)
	_story_position("buoy")
	await _key(KEY_F4)
	await _click(_menu_button("save:1"), "保存到存档 01")
	_story_position("buoy")
	var saved := _save_hashes()
	_check(story.save_error.is_empty() and not saved[1].is_empty(), "第二句普通存档失败 " + story.save_error)
	await _key(KEY_F5)
	_title(1)
	await _open_load(true)
	await _shot("menu-load-available")
	_heading("读取存档")
	await _blocked_inputs("已有存档的读档页")
	_menu("load", "resume")
	await _key(KEY_F5)
	_title(1)
	await _shot("menu-restart")
	await _open_load(true)
	await _key(KEY_ESCAPE)
	story.tick(0.375)
	await _shot("menu-escape-transition", Color.CYAN)
	_check(story._cover_wait and story._startup.active(), "读档页按 Esc 应沿完成连线继续")
	await _blocked_inputs("已有存档时的启航色幕")
	await _key(KEY_F5)
	story.tick(3.0)
	_title(1)
	_check(_save_hashes() == saved, "重开或菜单输入改写了原存档")


func _load_and_advance(action: String, identity: String, following: String) -> void:
	await _open_load(true)
	await _click(_menu_button(action), "读取存档")
	_story_position(identity)
	_player.story.tick(3.0)
	await _shot("menu-loaded-" + identity)
	_story_position(identity)
	await _key(KEY_SPACE)
	_story_position(following)


func _new_game_preview() -> void:
	var story = _player.story
	await _settle()
	_check_load(false)
	_check(_save_hashes() == ["", ""] and story._variables.departures == 0, "新游戏试玩沿用了启动试玩存档或提前执行了蓝图")
	await _shot("new-game-only-load")
	await _key(KEY_ESCAPE)
	story.tick(0.375)
	await _shot("new-game-only-transition", Color.CYAN)
	story.tick(0.375)
	await _shot("new-game-only-story")
	_dialogue("departure", LINES.departure)
	_check(story._variables.departures == 1, "新游戏起点未执行开局蓝图")
	await _key(KEY_F2)
	await _key(KEY_SPACE)
	_dialogue("buoy", LINES.buoy)
	await _key(KEY_F4)
	await _click(_menu_button("save:1"), "保存到存档 01")
	var saved := _save_hashes()
	_check(not saved.has(""), "新游戏起点未能单独保存快存和普通档")
	await _key(KEY_F5)
	_check_load(true)
	await _click(_menu_button("load:1"), "新游戏读取普通档")
	_dialogue("buoy", LINES.buoy)
	_check(story._variables.departures == 1, "新游戏前读档多执行了一次初始化")
	await _key(KEY_F4)
	await _click(_menu_button("title"), "返回标题")
	_check(story._waiting == "line" and story._browsing, "确认前不能放弃当前剧情")
	await _click(_menu_button("confirm"), "确认返回标题")
	_title(1)
	await _shot("new-game-only-title")
	await _open_load(true)
	await _key(KEY_F5)
	_check_load(true)
	await _click(_menu_button("loadQuick"), "新游戏读取快存")
	_dialogue("departure", LINES.departure)
	_check(story._variables.departures == 1 and _save_hashes() == saved, "回标题或重跑覆盖了存档或重复初始化")


func _run() -> void:
	if _prepare_player("menus/profile").is_empty():
		return
	if _player.story._book.startup.entry == "newGame":
		await _new_game_preview()
		if not _failed:
			print("VNS_NEW_GAME_PREVIEW_ACCEPTED")
			_player.stage.command.emit("stop")
		return
	await _before_title()
	if not _failed:
		await _empty_load()
	if not _failed:
		await _save_and_restart()
	if not _failed:
		await _load_and_advance("load:1", "buoy", "island")
	if not _failed:
		await _key(KEY_F5)
		_title(1)
		await _load_and_advance("loadQuick", "departure", "buoy")
	if not _failed:
		print("VNS_STARTUP_MENUS_ACCEPTED")
		_player.stage.command.emit("stop")
