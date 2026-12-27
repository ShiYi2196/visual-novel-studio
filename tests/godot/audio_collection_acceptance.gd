extends SceneTree

const PlayerScene = preload("res://main.tscn")

var _player: Node
var _folder: String
var _failed := false


func _initialize() -> void:
	_run.call_deferred()


func _check(ok: bool, message: String) -> bool:
	if not ok and not _failed:
		_failed = true
		push_error(message)
		_capture("failure")
		quit(1)
	return ok


func _capture(label: String) -> void:
	var image := root.get_texture().get_image()
	_check(image.save_png(_folder.path_join("audio-collection-" + label + ".png")) == OK, "截图失败")


func _settle() -> void:
	await process_frame
	await process_frame
	await RenderingServer.frame_post_draw


func _key(code: Key) -> void:
	var event := InputEventKey.new()
	event.keycode = code
	event.pressed = true
	_player.stage._input(event)
	await _settle()


func _click(button: Button) -> void:
	if not _check(button != null and button.is_visible_in_tree() and not button.disabled, "按钮被禁用或隐藏"):
		return
	var point := button.get_global_transform_with_canvas() * (button.size * 0.5)
	var motion := InputEventMouseMotion.new()
	motion.position = point
	motion.global_position = point
	root.push_input(motion, true)
	for pressed: bool in [true, false]:
		var event := InputEventMouseButton.new()
		event.position = point
		event.global_position = point
		event.button_index = MOUSE_BUTTON_LEFT
		event.pressed = pressed
		root.push_input(event, true)
	await _settle()


func _run() -> void:
	_folder = OS.get_cmdline_user_args()[0].get_base_dir()
	_player = PlayerScene.instantiate()
	root.add_child(_player)
	root.size = Vector2i(1280, 720)
	await _settle()
	var menu = _player.stage._game_menu
	var story = _player.story
	var state = story._state
	var audio = _player._audio
	await _click(menu._title.available_button("start"))
	for index in 2:
		_player.stage.finish_text()
		await _key(KEY_L)
		var rows: Array = _player.stage._history_view._content.get_children()
		if not _check(rows.size() == index + 1 and rows.back()._favorite != null, "有声对白未显示收藏按钮"):
			return
		await _click(rows.back()._favorite)
		await _key(KEY_ESCAPE)
		await _key(KEY_SPACE)
	if not _check(story._waiting == "title" and state.voice_favorites.size() == 2, "两句共用音频没有分别收藏"):
		return
	await _click(menu._title.available_button("voiceCollection"))
	var page = menu._gallery.record_page
	if not _check(page._rows.size() == 2 and page._rows[1]._name.contains("船笛"), "收藏条目顺序或内容有误"):
		return
	await _click(page._rows[1].button)
	await create_timer(0.13).timeout
	_check(audio._audition != null and audio._audition.get_playback_position() > 0 and audio._audition.mix_bus == "voice", "语音没有实际播放")
	_capture("voices")
	await _click(page._stop)
	_check(audio._audition == null, "停止试听无效")
	await _click(page._filter)
	_check(page._rows.size() == 3, "切换全部语音失败")
	await _click(page._filter)
	await _click(page._rows[0]._favorite)
	var confirmation = _player.stage._confirmation
	if not _check(confirmation.visible and confirmation.message == "移除本句收藏吗？", "移除收藏缺少确认"):
		return
	_capture("confirm")
	await _key(KEY_ESCAPE)
	_check(not confirmation.visible and page._rows.size() == 2 and state.voice_favorites.size() == 2, "取消后收藏丢失")
	await _click(page._rows[0]._favorite)
	await _click(confirmation._page.available_button(confirmation._definition.get("acceptButtonAction", "confirmYes")))
	_check(page._rows.size() == 1 and page._rows[0]._name.contains("船笛") and state.voice_favorites.size() == 1, "移除一条影响了同源语音")
	await _click(page.available_button("return"))
	await _click(menu._title.available_button("music"))
	page = menu._gallery.record_page
	await _click(page._rows[0].button)
	await create_timer(0.13).timeout
	_check(audio._audition != null and audio._audition.mix_bus == "music" and audio._audition.get_playback_position() > 0, "音乐没有实际播放")
	if page._collection.get("managed", false):
		_check(page._rows.size() == 3 and page._rows[0]._name == "傍晚的渡口" and page.playing_id == "dusk", "托管列表没有按曲目播放")
		_capture("managed")
		await _click(page.available_button("nextPage"))
		_check(page._rows.size() == 1 and page._rows[0]._name == "入夜", "托管列表没有翻页")
		await _click(page.available_button("previousPage"))
		_check(page._rows.size() == 3 and page.playing_id == "dusk", "翻页丢失当前播放状态")
	else:
		await _click(page.available_button("musicPlayPause"))
		_check(audio._audition.stream_paused, "播放暂停按钮无效")
		await _click(page.available_button("musicPlayPause"))
		_check(not audio._audition.stream_paused, "未恢复音乐")
		_capture("music")
	await _click(page.available_button("musicStop"))
	_check(audio._audition == null and menu._gallery.playing_id.is_empty(), "停止音乐失败")
	await _key(KEY_ESCAPE)
	_check(menu.reading_menu() == "title", "未回到标题")
	if not _failed:
		print("VNS_AUDIO_COLLECTION_ACCEPTED")
		_player.stage.command.emit("stop")
