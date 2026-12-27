extends SceneTree

const PlayerScene = preload("res://main.tscn")

var _player: Node
var _directory: String
var _failed := false


func _initialize() -> void:
	_run.call_deferred()


func _check(ok: bool, detail: String) -> void:
	if not ok:
		_failed = true
		push_error(detail)


func _shot(name: String) -> void:
	await RenderingServer.frame_post_draw
	var image := root.get_texture().get_image()
	_check(image.save_png(_directory.path_join(name + ".png")) == OK, "保存画面失败")
	_check(_player.stage._toolbar._warning.is_empty(), "媒体加载失败")
	var sample := image.get_region(Rect2i(image.get_width() / 8, image.get_height() / 8, image.get_width() * 3 / 4, image.get_height() * 3 / 4))
	sample.resize(100, 60, Image.INTERPOLATE_BILINEAR)
	var low := 1.0
	var high := 0.0
	for row in sample.get_height():
		for column in sample.get_width():
			var value := sample.get_pixel(column, row).get_luminance()
			low = minf(low, value)
			high = maxf(high, value)
	_check(high - low > 0.12, name + " 画面空白")


func _run() -> void:
	_directory = OS.get_cmdline_user_args()[0].replace("\\", "/").get_base_dir()
	_player = PlayerScene.instantiate()
	root.add_child(_player)
	var story = _player.story
	if story._book.entryId == "ai_ending_shelter":
		await create_timer(1.8).timeout
		_check(story._clips.size() == 2, "结局底色或文字图层缺失")
		await _shot("ending")
		await create_timer(2.4).timeout
		_check(story._waiting == "end" and story._clips.is_empty(), "结局未收束")
	else:
		await create_timer(2.2).timeout
		_check(story._node_id == "ai_title_one" and story._clips.size() == 1, "未进入章节演出")
		await _shot("chapter")
		_player.stage.command.emit("pause")
		var remaining: float = story._remaining
		await create_timer(0.3, true).timeout
		_check(paused and remaining == story._remaining, "暂停后章节时间仍在推进")
		_player.stage.command.emit("resume")
		for frame in 650:
			if story._waiting == "line":
				break
			await process_frame
		_check(story._node_id == "opening" and story._line.get("id") == "opening_line_1", "章节未进入正文")
		_check(story._clips.is_empty(), "章节演出未清除")
		_check(_player._audio.snapshot().get("music", {}).get("assetId") == "ai_story_music_wine", "正文音乐未播放")
		_player.stage.finish_text()
		await create_timer(0.5).timeout
		await _shot("opening")
	if _failed:
		quit(1)
	else:
		print("VNS_VISUAL_ACCEPTED")
		_player.stage.command.emit("stop")
