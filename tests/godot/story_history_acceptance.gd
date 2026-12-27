extends SceneTree

const PlayerScene = preload("res://main.tscn")
const History = preload("res://stage_history.gd")
const HistoryRow = preload("res://stage_history_row.gd")
const VoiceProgress = preload("res://story_voice_progress.gd")
const COMMON := ["ticket", "wind", "caption"]
const WATERWAY := ["ticket", "wind", "caption", "boat"]
const WIND := "line:pier:wind"
const BOAT := "line:river:boat"

var _player: Node
var _view: History
var _custom := false
var _body: ScrollContainer:
	get: return _view.record_page.scroll if _custom else _view._body
var _close: Button:
	get: return _view.record_page.available_button("return") if _custom else _view._close
var _directory: String
var _lines := {}
var _failed := false


func _initialize() -> void:
	_run.call_deferred()


func _check(valid: bool, message: String) -> void:
	if not valid:
		_failed = true
		push_error(message)


func _key(code: Key) -> void:
	var event := InputEventKey.new()
	event.keycode = code
	event.pressed = true
	_player.stage._input(event)


func _click(point: Vector2) -> void:
	var motion := InputEventMouseMotion.new()
	motion.position = point
	motion.global_position = point
	root.push_input(motion, true)
	for down in [true, false]:
		var event := InputEventMouseButton.new()
		event.button_index = MOUSE_BUTTON_LEFT
		event.position = point
		event.global_position = point
		event.pressed = down
		root.push_input(event, true)


func _draw() -> void:
	await process_frame
	await process_frame
	await RenderingServer.frame_post_draw


func _reviewing(expected: bool) -> void:
	_check(_player.story._reviewing == expected and _view.visible == expected and _view.is_visible_in_tree() == expected,
		"回顾窗口和剧情状态应同时" + ("打开" if expected else "关闭"))


func _shot(label: String) -> void:
	await _draw()
	_reviewing(true)
	if _failed:
		return
	var viewport := root.get_visible_rect()
	if _close == null or _body == null:
		_check(false, "回顾页缺少返回按钮或滚动容器 " + label)
		return
	var button := _close.get_global_rect()
	_check(_close.is_visible_in_tree() and not _close.disabled and button.has_area() and viewport.encloses(button), "关闭按钮不可达 " + label)
	var bounds := _body.get_global_rect()
	_check(_body.is_visible_in_tree() and viewport.encloses(bounds) and bounds.size.x > viewport.size.x * 0.3
		and bounds.size.y > viewport.size.y * 0.2, "回顾正文被裁切或阅读区域过小 " + label)
	var image := root.get_texture().get_image()
	if not root.visible or image == null or image.is_empty() or image.get_size() != root.size:
		_check(false, "窗口不可见、截图为空或尺寸错误 " + label)
		return
	var prefix := "history-list-" if _custom else "history-"
	var saved := image.save_png(_directory.path_join(prefix + label + ".png"))
	_check(saved == OK, "无法保存回顾截图 " + label)
	var scale := Vector2(image.get_size()) / viewport.size
	var corner := Vector2i((bounds.position * scale).ceil())
	var extent := Vector2i((bounds.end * scale).floor()) - corner
	var area := Rect2i(corner, extent).grow(-2)
	area = area.intersection(Rect2i(Vector2i.ZERO, image.get_size()))
	var contrast := 0
	for row in range(area.position.y, area.end.y, 2):
		for column in range(area.position.x + 1, area.end.x - 16, 2):
			var previous := image.get_pixel(column - 1, row).get_luminance()
			if absf(image.get_pixel(column, row).get_luminance() - previous) > 0.2:
				contrast += 1
				if contrast >= 30:
					return
	_check(false, "截图正文区域没有足够清晰的文字轮廓 " + label)


func _finish(line_id: String) -> void:
	var story = _player.story
	_check(story._waiting == "line" and story._line.get("id") == line_id and _player.stage.dialogue_visible(), "应显示台词 " + line_id)
	_player.stage.finish_text()
	_check(_player.stage.text_complete(), "未能补全台词 " + line_id)


func _rows() -> Array:
	return _view.record_page._rows if _custom else _view._content.get_children()


func _expect_lines(expected: Array) -> void:
	_reviewing(true)
	if _failed:
		return
	var rows := _rows()
	var empty: Label = _view.record_page._empty if _custom else _view._empty
	_check(empty.is_visible_in_tree() == expected.is_empty() and not empty.text.is_empty(), "回顾空状态显示错误")
	_check(rows.size() == expected.size(), "回顾台词缺失、重复或混入其他路线 %d / %d" % [rows.size(), expected.size()])
	var story = _player.story
	var projected: Array = story._snapshots.dialogue(story)
	_check(projected.size() == expected.size(), "回顾快照条数与实际路线不符")
	if _failed:
		return
	for index in expected.size():
		var line_id: String = expected[index]
		var line: Dictionary = _lines[line_id]
		var row: HistoryRow = rows[index]
		var item: Dictionary = projected[index]
		_check(item.id == line_id and row._dialogue.is_visible_in_tree() and row._dialogue.text == line.text, "回顾顺序或正文错误 " + line_id)
		var speaker := row._speaker.text if row._speaker != null else ""
		var expected_speaker: String = line.speaker if _custom or not line.speaker.is_empty() else "旁白"
		_check(speaker == expected_speaker, "回顾说话人错误 " + line_id)
		var voiced := line.has("voiceId")
		_check((row._favorite != null) == voiced and (row._replay != null) == voiced, "重播和收藏按钮应只出现在有声台词上 " + line_id)
		_check(not line.has("favoriteId") and not line.has("favorite"), "回顾改写了剧本原句 " + line_id)
		if not voiced:
			_check(not item.has("favoriteId") and not item.has("favorite"), "无声台词带有收藏标记 " + line_id)
			continue
		var identity := WIND if line_id == "wind" else BOAT
		var selected: bool = identity in story._state.voice_favorites
		_check(item.get("favoriteId") == identity and is_same(item.get("favorite"), selected), "快照收藏标记错误 " + line_id)
		_check(row._favorite != null and row._favorite.button_pressed == selected, "收藏按钮状态错误 " + line_id)
	for point: Dictionary in story._history:
		_check(not point.line.has("favoriteId") and not point.line.has("favorite"), "回顾改写了历史回退点")
	_check(not story._line.has("favoriteId") and not story._line.has("favorite"), "回顾改写了当前台词")


func _check_interaction() -> void:
	var story = _player.story
	_check(story._waiting == "interaction" and story._node_id == "landing", "没有从指定互动起播")
	story.tick(1.25)
	var remaining: float = story._interaction.remaining
	_check(is_equal_approx(remaining, 6.75), "互动倒计时未开始")
	_key(KEY_L)
	await _shot("empty")
	_expect_lines([])
	_key(KEY_1)
	_click(root.get_visible_rect().get_center())
	story.interact("lamp", story._interaction.instance)
	story.tick(12.0)
	_reviewing(true)
	_check(story._waiting == "interaction" and story._interaction.remaining == remaining, "回顾期间触发了热点或扣除了互动时间")
	_key(KEY_ESCAPE)
	_reviewing(false)
	await process_frame
	story.tick(0.75)
	_check(not paused and story._waiting == "interaction" and is_equal_approx(story._interaction.remaining, 6.0), "Esc 取消了互动或倒计时未接续")
	_key(KEY_1)
	_finish("ticket")


func _wait_music(source: AudioStreamPlayer, start: float) -> void:
	var deadline := Time.get_ticks_msec() + 2500
	while is_instance_valid(source) and Time.get_ticks_msec() < deadline:
		if source.playing and not source.stream_paused and source.get_playback_position() > start + 0.02:
			return
		await process_frame
	_check(false, "音乐没有起播或关闭回顾后未续播")


func _wait_reading(replay: bool) -> void:
	var deadline := Time.get_ticks_msec() + 2500
	while Time.get_ticks_msec() < deadline:
		for source: AudioStreamPlayer in _player.find_children("*", "AudioStreamPlayer", true, false):
			if source.stream == null or not is_equal_approx(source.stream.get_length(), 1.5):
				continue
			if source.playing and not source.stream_paused and source.get_playback_position() > 0.02:
				_check(paused == replay, "重播语音改变了剧情暂停状态")
				return
		await process_frame
	_check(false, "回顾中语音没有真正重播" if replay else "剧情中语音没有真正起播")


func _check_voice() -> void:
	if _failed:
		return
	var story = _player.story
	var state = story._state
	var row: HistoryRow = _rows()[1]
	var favorite := row._favorite
	var replay := row._replay
	var original_scroll := _body.scroll_vertical
	var viewport := _body.get_global_rect()
	_check(viewport.encloses(favorite.get_global_rect()) and viewport.encloses(replay.get_global_rect())
		and not favorite.get_global_rect().intersects(replay.get_global_rect()), "收藏或重播按钮重叠、超出可见范围")
	_check(not row._dialogue.get_global_rect().intersects(favorite.get_global_rect()), "收藏按钮遮挡了正文")
	_check(favorite.tooltip_text == "收藏语音" and state.heard_audio.has("reading"), "初次收藏提示错误或播放后未记录已听")
	story.command("voiceFavorite:" + BOAT)
	story.command("voiceFavorite:reading")
	_check(state.voice_favorites.is_empty(), "回顾接受了尚未出现的同音频台词或普通音频 ID")
	_view.set_paused(true)
	_check(favorite.disabled and replay.disabled, "暂停回顾时语音按钮仍可用")
	_click(favorite.get_global_rect().get_center())
	_view.set_paused(false)
	_check(state.voice_favorites.is_empty() and not favorite.disabled and not replay.disabled, "暂停中误收藏或恢复后按钮仍停用")
	_click(favorite.get_global_rect().get_center())
	await _shot("favorite")
	_check(state.voice_favorites == [WIND] and favorite.button_pressed and favorite.tooltip_text == "取消收藏",
		"点击收藏后未按台词身份登记或没有更新提示")
	_check(favorite.has_focus() and _rows()[1] == row and _body.scroll_vertical == original_scroll, "收藏重建了回顾、丢失焦点或改变了滚动位置")
	if _custom:
		_check(favorite.get_theme_stylebox("pressed") is StyleBoxTexture, "收藏选中态没有使用专用皮肤")
	_expect_lines(COMMON)
	if _failed:
		return
	_key(KEY_ENTER)
	_check(state.voice_favorites.is_empty() and not favorite.button_pressed and favorite.tooltip_text == "收藏语音",
		"键盘取消收藏没有即时更新按钮")
	_click(favorite.get_global_rect().get_center())
	_click(replay.get_global_rect().get_center())
	await _wait_reading(true)
	_check(state.voice_favorites == [WIND] and story._line.id == "caption", "语音重播修改了收藏或推进了当前台词")
	_expect_lines(COMMON)


func _check_clocks() -> void:
	var story = _player.story
	var sources: Array = _player._audio._sources("music")
	if sources.size() != 1:
		_check(false, "缺少用于验证暂停的音乐播放器")
		return
	var source: AudioStreamPlayer = sources[0]
	await _wait_music(source, 0.0)
	_key(KEY_A)
	story.tick(0.25)
	var camera: Dictionary = story._motion.snapshot().camera
	_check(story._reading.mode == "auto" and camera.get("elapsed") == 0.25, "自动翻页或镜头没有开始计时")
	_key(KEY_L)
	await _draw()
	_expect_lines(["ticket"])
	var frozen: float = _player._audio.snapshot().get("music", {}).get("position", -1.0)
	_check(frozen > 0.0 and source.stream_paused, "打开回顾未暂停正在播放的音乐")
	if not _custom:
		_key(KEY_SPACE)
	_key(KEY_S)
	_key(KEY_BACKSPACE)
	_click(_body.get_global_rect().get_center())
	story.command("advance")
	story.tick(6.0)
	await create_timer(0.15, true).timeout
	_reviewing(true)
	_check(story._line.get("id") == "ticket" and story._reading.mode == "auto" and story._motion.snapshot().camera == camera,
		"回顾期间输入误推进、自动翻页或镜头仍在移动")
	_check(is_instance_valid(source) and source.stream_paused and _player._audio.snapshot().get("music", {}).get("position") == frozen,
		"回顾期间音乐播放头发生变化")
	if _failed:
		return
	_key(KEY_L)
	_reviewing(false)
	await _wait_music(source, frozen)
	story.tick(0.5)
	_check(story._line.get("id") == "ticket" and story._motion.snapshot().camera.get("elapsed") == 0.75, "镜头未接续或提前翻页")
	story.tick(0.25)
	_finish("wind")
	await _wait_reading(false)
	_key(KEY_SPACE)
	_finish("caption")
	story.command("history")
	await _shot("dialogue")
	_expect_lines(COMMON)
	await _check_voice()
	story.command("history")
	_reviewing(false)


func _check_routes() -> void:
	var story = _player.story
	_key(KEY_SPACE)
	_check(story._waiting == "choice" and story._node_id == "route", "未进入岔路选择")
	_key(KEY_L)
	_key(KEY_1)
	story.choose(0)
	_expect_lines(COMMON)
	_check(story._waiting == "choice", "回顾期间误选了路线")
	_key(KEY_ESCAPE)
	_reviewing(false)
	_key(KEY_1)
	_finish("boat")
	_key(KEY_F2)
	_key(KEY_L)
	await _draw()
	_expect_lines(WATERWAY)
	if _failed:
		return
	var boat: HistoryRow = _rows().back()
	_click(boat._favorite.get_global_rect().get_center())
	_check(story._state.voice_favorites == [WIND, BOAT] and boat._favorite.button_pressed, "同音频的当前句与历史句未能独立收藏")
	_key(KEY_ESCAPE)
	_key(KEY_BACKSPACE)
	_check(story._waiting == "choice" and story._node_id == "route", "未回退至岔路")
	_key(KEY_L)
	_expect_lines(COMMON)
	story.command("voiceFavorite:" + BOAT)
	_check(story._state.voice_favorites == [WIND, BOAT], "回退后移除了当前回顾以外的收藏")
	_key(KEY_L)
	_key(KEY_BACKSPACE)
	_finish("caption")
	_key(KEY_BACKSPACE)
	_finish("wind")
	_key(KEY_L)
	_expect_lines(["ticket", "wind"])
	_key(KEY_ESCAPE)
	_key(KEY_SPACE)
	_finish("caption")
	_key(KEY_SPACE)
	_check(story._waiting == "choice", "重读字幕后未返回岔路")
	_key(KEY_2)
	_finish("shore")
	_key(KEY_L)
	_key(KEY_F3)
	await _shot("shore")
	_expect_lines(COMMON + ["shore"])
	_check(story._line.get("id") == "shore", "读取快捷键穿透回顾改变了路线")
	_key(KEY_ESCAPE)
	_key(KEY_F3)
	_finish("boat")
	_key(KEY_L)
	await _shot("loaded")
	_expect_lines(WATERWAY)
	_check(story._state.voice_favorites == [WIND, BOAT], "读档回滚了玩家收藏或改变了顺序")
	if _failed:
		return
	var wind: HistoryRow = _rows()[1]
	_click(wind._favorite.get_global_rect().get_center())
	_check(story._state.voice_favorites == [BOAT] and _rows().back()._favorite.button_pressed,
		"移除历史句影响了共用同一音频的当前句")
	_click(_close.get_global_rect().get_center())
	_reviewing(false)
	_finish("boat")


func _check_breakpoint() -> void:
	var story = _player.story
	_key(KEY_SPACE)
	_check(paused and story.trace.paused and story._variables.stamp == 0 and story._line.get("id") == "seal", "未在验票赋值前命中断点")
	if _failed:
		return
	for keyboard in [true, false]:
		if keyboard:
			_key(KEY_L)
		else:
			story.command("history")
		_key(KEY_SPACE)
		story.tick(5.0)
		if story._reviewing:
			_key(KEY_BACKSPACE)
			_key(KEY_F3)
			_expect_lines(WATERWAY)
			_key(KEY_ESCAPE)
		_reviewing(false)
		var trigger := "快捷键" if keyboard else "剧情命令"
		_check(paused and story.trace.paused and story._variables.stamp == 0 and story._line.get("id") == "seal", trigger + "触发回顾时越过了蓝图断点")
		if _failed:
			return
	_key(KEY_F6)
	_check(not paused and not story.trace.paused and story._variables.stamp == 1, "明确继续后未执行验票蓝图")
	var dialogue = _player.stage._dialogue
	dialogue.set_process(false)
	dialogue._process(0.5)
	_check(not _player.stage.text_complete(), "未进入逐字显示阶段")
	_key(KEY_L)
	dialogue._process(5.0)
	_check(not _player.stage.text_complete(), "回顾期间仍在打字")
	_expect_lines(WATERWAY)
	_key(KEY_ESCAPE)
	_reviewing(false)


func _check_scroll() -> void:
	var expected := WATERWAY.duplicate()
	for line: Dictionary in _player.story._book.nodes.letters.lines:
		if line.id != "seal":
			_key(KEY_SPACE)
		_finish(line.id)
		expected.append(line.id)
	_key(KEY_L)
	await _shot("long")
	_expect_lines(expected)
	root.size = Vector2i(896, 504)
	await _draw()
	var bar := _body.get_v_scroll_bar()
	_check(bar.is_visible_in_tree() and bar.page > 0 and bar.max_value > bar.page, "缩放后长对白没有形成可滚动区域")
	if bar.value < bar.page:
		_key(KEY_PAGEDOWN)
	await _shot("small")
	var before := bar.value
	_key(KEY_PAGEUP)
	await _shot("page-up")
	_check(bar.value < before, "PageUp 没有向前翻阅回顾")
	var earlier := bar.value
	_key(KEY_PAGEDOWN)
	_check(bar.value > earlier, "PageDown 没有向后翻阅回顾")
	_expect_lines(expected)
	if _failed:
		return
	_key(KEY_HOME)
	_key(KEY_DOWN)
	await _draw()
	var scrolled := _body.scroll_vertical
	var wind: HistoryRow = _rows()[1]
	_click(wind._favorite.get_global_rect().get_center())
	await _draw()
	_check(scrolled > 0 and _body.scroll_vertical == scrolled and wind._favorite.has_focus()
		and _player.story._state.voice_favorites == [BOAT, WIND], "小窗口收藏没有保留翻阅位置、焦点或重新收藏的顺序")
	_click(_close.get_global_rect().get_center())
	_reviewing(false)
	_finish("home")
	_key(KEY_F5)
	_key(KEY_L)
	_expect_lines([])
	_check(_player.story._state.voice_favorites == [BOAT, WIND] and _player.story._state.heard_audio.has("reading"),
		"重开剧情清除了玩家收藏或已听记录")
	_key(KEY_ESCAPE)
	_reviewing(false)


func _check_repeat() -> void:
	_key(KEY_1)
	for identity in COMMON:
		_finish(identity)
		_key(KEY_SPACE)
	_key(KEY_3)
	_finish("ticket")
	_key(KEY_SPACE)
	_finish("wind")
	_key(KEY_L)
	await _draw()
	_expect_lines(COMMON + ["ticket", "wind"])
	if _failed:
		return
	var state = _player.story._state
	var earlier: HistoryRow = _rows()[1]
	var latest: HistoryRow = _rows().back()
	_click(latest._favorite.get_global_rect().get_center())
	_check(not earlier._favorite.button_pressed and not latest._favorite.button_pressed and state.voice_favorites == [BOAT],
		"重复经过同一句时，取消收藏没有同步全部按钮")
	var favorites: Array = state.voice_favorites
	var full := []
	for index in VoiceProgress.StoryState.MAX_VOICE_FAVORITES:
		full.append("voice_%d" % index)
	state.voice_favorites = full
	_click(latest._favorite.get_global_rect().get_center())
	_check(not earlier._favorite.button_pressed and not latest._favorite.button_pressed and WIND not in state.voice_favorites,
		"收藏达到上限时按钮误报成功")
	state.voice_favorites = favorites
	_key(KEY_ENTER)
	_check(earlier._favorite.button_pressed and latest._favorite.button_pressed and state.voice_favorites == [BOAT, WIND],
		"重新收藏没有同步同一句的多次记录")
	_key(KEY_ESCAPE)
	_reviewing(false)


func _run() -> void:
	if DisplayServer.get_name() == "headless":
		push_error("对白回顾验收需要真实 Godot 窗口")
		quit(1)
		return
	_directory = OS.get_cmdline_user_args()[0].replace("\\", "/").get_base_dir()
	_player = PlayerScene.instantiate()
	_player.story.failed.connect(func(message: String): _check(false, message))
	_player._audio.failed.connect(func(message: String): _check(false, message))
	_player.stage.command.connect(func(action: String): _check(action != "edit", "Esc 关闭回顾时误返回编辑器"))
	root.add_child(_player)
	_player.set_process(false)
	root.size = Vector2i(1280, 720)
	await _draw()
	_view = _player.stage.get("_history_view") as History
	_custom = _player.story._book.get("recordPages", {}).has("history")
	if _view == null or _player.story.get("_reviewing") == null:
		push_error("缺少对白回顾控件或剧情回顾状态")
		quit(1)
		return
	for node: Dictionary in _player.story._book.nodes.values():
		if node.kind == "passage":
			for line: Dictionary in node.lines:
				_lines[line.id] = line
	if not _custom:
		VoiceProgress.run(_directory, _check)
	_reviewing(false)
	await _check_interaction()
	if not _failed:
		await _check_clocks()
	if not _failed:
		await _check_routes()
	if not _failed:
		_check_breakpoint()
	if not _failed:
		await _check_scroll()
	if not _failed:
		await _check_repeat()
	if _failed:
		quit(1)
	else:
		print("VNS_HISTORY_ACCEPTED")
		_player.stage.command.emit("stop")
