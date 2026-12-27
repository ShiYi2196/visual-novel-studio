extends SceneTree

const PlayerScene = preload("res://main.tscn")
const KEYS := {"advance": KEY_SPACE, "pause": KEY_F6, "resume": KEY_F6, "save": KEY_F2, "load": KEY_F3, "back": KEY_BACKSPACE, "skip": KEY_S}
const ALIGNMENTS := {"left": HORIZONTAL_ALIGNMENT_LEFT, "center": HORIZONTAL_ALIGNMENT_CENTER, "right": HORIZONTAL_ALIGNMENT_RIGHT}

var _player: Node
var _body: RichTextLabel
var _directory: String
var _plan: Dictionary
var _last := {}
var _fonts := {}
var _started: Array[Dictionary] = []
var _errors: Array[String] = []
var _moment := "启动"


func _initialize() -> void:
	_run.call_deferred()


func _check(ok: bool, message: String) -> void:
	if not ok:
		_errors.append(_moment + "：" + message)
		push_error(_errors.back())


func _position(info: Dictionary) -> void:
	_last = {"nodeId": info.get("nodeId"), "lineId": info.get("lineId")}


func _typing_started(asset_id: String, linear_gain: float) -> void:
	_started.append({"assetId": asset_id, "gain": linear_gain})


func _key(action: String) -> void:
	for down in [true, false]:
		if action == "click":
			var click := InputEventMouseButton.new()
			click.position = _body.get_global_rect().get_center()
			click.global_position = click.position
			click.button_index = MOUSE_BUTTON_LEFT
			click.pressed = down
			root.push_input(click, true)
		else:
			var event := InputEventKey.new()
			event.keycode = KEYS[action]
			event.pressed = down
			root.push_input(event, true)


func _advance(step: Dictionary) -> void:
	if step.has("key"):
		_key(step.key)
	var dialogue = _player.stage._dialogue
	dialogue.set_process(false)
	if step.has("tick"):
		dialogue._process(step.tick)
	if step.has("width"):
		var target := Vector2i(int(step.width), roundi(step.width * 9.0 / 16.0))
		root.size = target
		await process_frame
		await RenderingServer.frame_post_draw
		_check(root.size == target, "窗口未切换到指定尺寸：%s / %s" % [root.size, target])
	if step.get("decode", false):
		var source := _player._audio.get_node_or_null("TypingSound") as AudioStreamPlayer
		var deadline := Time.get_ticks_msec() + 2000
		while is_instance_valid(source) and Time.get_ticks_msec() < deadline:
			if source.playing and source.has_stream_playback() and source.get_playback_position() > 0.0:
				break
			await process_frame
	await process_frame
	await RenderingServer.frame_post_draw


func _audio_sample(step: Dictionary) -> Dictionary:
	var audio: Node = _player._audio
	var source := audio.get_node_or_null("TypingSound") as AudioStreamPlayer
	var playing := source != null and source.playing
	var active := source != null and source.has_stream_playback()
	var frozen := active and source.stream_paused
	var position := source.get_playback_position() if active else 0.0
	var gain := source.volume_linear if source != null else 0.0
	_check(_started.size() == int(step.has("gain")), "本次推进的打字音漏播或重播：" + str(_started))
	_check(audio.snapshot().is_empty(), "打字音进入了普通音频快照")
	for child in audio.get_children():
		if child is AudioStreamPlayer and child != source:
			_check(not child.has_stream_playback(), "发现专用节点以外的打字音：" + str(child.name))
	if step.has("gain"):
		if _started.size() == 1:
			_check(_started[0].assetId == _plan.soundId and is_equal_approx(_started[0].gain, step.gain), "打字音信号的素材或混音增益错误")
		_check(playing and active and not frozen and source.stream is AudioStreamWAV, "TypingSound 未实际播放测试音频")
		_check(is_equal_approx(gain, step.gain), "播放器线性增益错误，期望 %s，实际 %s" % [step.gain, gain])
	if step.get("decode", false):
		_check(position > 0.0, "打字音解码播放位置未推进")
	if step.get("paused", false):
		_check(not active or frozen, "暂停后打字音仍在播放")
	if step.get("stopped", false):
		_check(not playing and not active, "不应残留打字音播放实例")
	return {"started": _started.duplicate(), "playing": playing, "paused": frozen, "position": position, "gain": gain}


func _appearance(line: Dictionary) -> Dictionary:
	var size := _body.get_theme_font_size("normal_font_size")
	var color := _body.get_theme_color("default_color")
	var face := _body.get_theme_font("normal_font")
	var variation := face as FontVariation
	var bold := variation != null and variation.variation_embolden > 0.0
	var italic := variation != null and variation.variation_transform.x.y > 0.0 and is_zero_approx(variation.variation_transform.y.x)
	var base := variation.base_font if variation != null else face
	var expected_size := roundi(line["size"] * root.get_visible_rect().size.x / 1280.0)
	_check(color.is_equal_approx(Color(line.color)) and size == expected_size, "正文颜色或字号错误：%s / %d，期望 %d" % [color, size, expected_size])
	_check(_body.horizontal_alignment == ALIGNMENTS[line.align], "正文对齐方式不符：" + line.align)
	_check(bold == line.bold and italic == line.italic, "粗斜体错误：%s / %s" % [bold, italic])
	if line.font.is_empty():
		_check(base == _player.stage.theme.default_font, "没有恢复主题默认字体")
	elif base is FontFile:
		if not _fonts.has(line.font):
			var hash := HashingContext.new()
			hash.start(HashingContext.HASH_SHA256)
			hash.update(base.data)
			_check(hash.finish().hex_encode() == _plan.fontHashes[line.font], "实际字体数据不是指定的哀鸿素材副本：" + line.font)
			for character in "江上月":
				_check(base.has_char(character.unicode_at(0)), "指定字库缺少对照字：" + character)
			_fonts[line.font] = base
		_check(base == _fonts[line.font] or base.data == _fonts[line.font].data, "字体切换后使用了错误的字库")
	else:
		_check(false, "指定的字体回退成了系统字体：" + line.font)
	return {"font": base.get_font_name(), "size": size, "color": color.to_html(false), "align": _body.horizontal_alignment,
		"bold": bold, "italic": italic}


func _capture(name: String) -> Dictionary:
	var image := root.get_texture().get_image()
	_check(root.visible and not image.is_empty() and image.get_size() == root.size, "窗口不可见、截图为空或尺寸不符")
	if image.is_empty():
		return {}
	var file := "story-dialogue-%s.png" % name
	_check(image.save_png(_directory.path_join(file)) == OK, "无法保存对白截图：" + file)
	var bounds := _body.get_global_rect()
	var scale := Vector2(image.get_size()) / root.get_visible_rect().size
	var corner := Vector2i((bounds.position * scale).ceil())
	var extent := Vector2i((bounds.end * scale).floor()) - corner
	_check(extent.x > 0 and extent.y > 0 and Rect2i(Vector2i.ZERO, image.get_size()).encloses(Rect2i(corner, extent)), "正文区超出窗口")
	return {"file": file, "windowWidth": root.size.x, "windowHeight": root.size.y,
		"left": corner.x, "top": corner.y, "width": extent.x, "height": extent.y}


func _sample(step: Dictionary) -> Dictionary:
	var line: Dictionary = _plan.lines[step.lineId]
	var stage = _player.stage
	var text := _body.get_parsed_text()
	var count := _body.visible_characters
	var shown := text if count == -1 else text.left(count)
	var complete: bool = stage.text_complete()
	var lines := _body.get_line_count()
	_check(_last.get("nodeId") == _plan.nodeId and _last.get("lineId") == step.lineId, "剧情位置错误：" + str(_last))
	_check(stage.dialogue_visible() and _body.is_visible_in_tree(), "窗口没有显示正文")
	_check(not _player.is_processing() and not stage._dialogue.is_processing(), "实机自动时钟干扰手动采样")
	_check(stage._missing.is_empty() and stage._visual_missing.is_empty(), "舞台素材缺失")
	_check(text == line.text and _body.get_total_character_count() == text.length(), "正文或码点数错误：" + text)
	_check(shown == step.get("visible", line.text), "可见前缀不符，期望「%s」，实际「%s」" % [step.get("visible", line.text), shown])
	_check(complete != step.has("visible"), "补全状态与逐字或句尾停顿不符")
	_check(paused == step.get("paused", false), "窗口暂停状态不符")
	var mode: String = _player.story._reading.mode
	_check(mode == ("skip" if step.get("skipping", false) else ""), "快进状态不符：" + mode)
	_check(lines == 1 + text.count("\n") and _body.get_content_height() <= _body.size.y, "正文换行错误或内容被裁切")
	var actual := {"position": _last, "text": text, "visible": shown, "count": count, "complete": complete, "paused": paused,
		"mode": mode, "lines": lines, "appearance": _appearance(line), "audio": _audio_sample(step)}
	if step.has("shot"):
		actual.frame = _capture(step.shot)
	return actual


func _run() -> void:
	if DisplayServer.get_name() == "headless":
		push_error("对白展示验收必须启动真实 Godot 窗口")
		quit(1)
		return
	_directory = OS.get_cmdline_user_args()[0].replace("\\", "/").get_base_dir()
	_plan = JSON.parse_string(FileAccess.get_file_as_string(_directory.path_join("story-dialogue-plan.json")))
	_player = PlayerScene.instantiate()
	_player.story.changed.connect(_position)
	_player.story.failed.connect(func(message: String): _check(false, message))
	_player._audio.failed.connect(func(message: String): _check(false, message))
	_player._audio.typing_started.connect(_typing_started)
	root.add_child(_player)
	_player.set_process(false)
	_body = _player.stage._dialogue._body
	var samples := []
	for step: Dictionary in _plan.steps:
		_moment = "第 %d 步 %s，%s，推进 %s 秒" % [samples.size() + 1, step.lineId, step.get("key", "采样"), step.get("tick", 0)]
		await _advance(step)
		samples.append({"expected": step, "actual": _sample(step)})
		_started.clear()
		if not _errors.is_empty():
			break
	var report := FileAccess.open(_directory.path_join("story-dialogue-report.json"), FileAccess.WRITE)
	if report == null:
		push_error("无法写入对白展示验收记录")
		quit(1)
		return
	report.store_string(JSON.stringify({"display": DisplayServer.get_name(), "samples": samples, "errors": _errors}, "\t", false, true))
	report.close()
	if not _errors.is_empty():
		quit(1)
	else:
		print("VNS_STORY_DIALOGUE_ACCEPTED")
		_player.stage.command.emit("stop")
