extends SceneTree

const RuntimeAudio = preload("res://audio.gd")
const UiAudio = preload("res://stage_ui_audio.gd")
const 混音偏好 := {"masterVolume": 0.5, "musicVolume": 0.8, "voiceVolume": 0.4, "soundVolume": 0.2}

var _audio: RuntimeAudio
var _failures := 0
var _messages: Array[String] = []


func _initialize() -> void:
	_run.call_deferred()


func _check(condition: bool, label: String) -> void:
	if not condition:
		_failures += 1
		push_error(label)


func _write_wave(path: String, 秒数: float = 0.25) -> Error:
	var wave := AudioStreamWAV.new()
	wave.format = AudioStreamWAV.FORMAT_16_BITS
	wave.mix_rate = 24000
	var 帧数 := roundi(wave.mix_rate * 秒数)
	var samples := PackedByteArray()
	samples.resize(帧数 * 2)
	for frame in 帧数:
		samples.encode_s16(frame * 2, roundi(300.0 * sin(TAU * frame / 60.0)))
	wave.data = samples
	return wave.save_to_wav(path)


func _run() -> void:
	var fixture := FileAccess.create_temp(FileAccess.WRITE, "vns-audio", "wav")
	var 长音频 := FileAccess.create_temp(FileAccess.WRITE, "vns-clip", "wav")
	if fixture == null or 长音频 == null:
		push_error("无法创建临时音频文件。")
		quit(1)
		return
	var path := fixture.get_path_absolute()
	var 长音频路径 := 长音频.get_path_absolute()
	fixture.close()
	长音频.close()
	if _write_wave(path) != OK or _write_wave(长音频路径, 16.0) != OK:
		push_error("无法生成测试音频。")
		quit(1)
		return
	root.process_mode = Node.PROCESS_MODE_ALWAYS
	_audio = RuntimeAudio.new()
	root.add_child(_audio)
	_audio.failed.connect(func(message: String) -> void: _messages.append(message))
	var assets := {
		"theme": {"path": path, "kind": "audio"},
		"next": {"path": path, "kind": "audio"},
		"长音频": {"path": 长音频路径, "kind": "audio"},
		"image": {"path": path, "kind": "image"},
		"relative": {"path": path.get_file(), "kind": "audio"},
	}
	var files := OS.get_cmdline_user_args()
	for index in files.size():
		assets["fixture%d" % index] = {"path": files[index], "kind": "audio"}
	_audio.setup(assets)
	await _channels()
	await _mixing(assets)
	await _角色音量(assets)
	await _rollback(assets)
	await _completion()
	await _轨道曲线(assets)
	await _片段裁剪与重播(assets)
	await _短音频自然结束(assets)
	await _分类隔离与跳过(assets)
	await _暂停与读档(assets)
	await _打字音(assets)
	await _收藏试听(assets)
	await _ui_sources(assets)
	_audio.setup(assets)
	for index in files.size():
		_audio.play("music", "fixture%d" % index, true)
		await create_timer(0.1).timeout
		var track: Dictionary = _audio.snapshot().get("music", {})
		_check(track.get("position", 0.0) > 0.0, "解码播放 " + files[index].get_file())
		_audio.clear()
	_check(_messages.is_empty(), "素材播放与释放无报错 " + str(_messages))
	_audio.queue_free()
	await create_timer(0.25).timeout
	fixture = null
	长音频 = null
	_check(not FileAccess.file_exists(path), "临时 WAV 已释放")
	_check(not FileAccess.file_exists(长音频路径), "片段测试的临时 WAV 已释放")
	print("音频运行时失败数 %d" % _failures)
	quit(0 if _failures == 0 else 1)


func _ui_sources(assets: Dictionary) -> void:
	_audio.setup(assets, 混音偏好)
	var page := UiAudio.new()
	var errors: Array[String] = []
	page.failed.connect(func(message: String) -> void: errors.append(message))
	root.add_child(page)
	var source := {"assetId": "长音频", "mixer": "music", "volume": 0.5, "loop": true, "autoplay": true, "fadeIn": 0.0, "fadeOut": 0.0}
	page.setup(_audio, {"main": source.merged({"background": true}), "local": source})
	await process_frame
	var main: RuntimeAudio.Source = page._players.main
	var local: RuntimeAudio.Source = page._players.local
	_check(main != local and _audio.snapshot().is_empty(), "普通界面音源独立于默认背景源和剧情快照")
	_audio.clear(true)
	_check(main.playing and local.playing, "开场切段不能销毁常驻音源")
	_audio.play("music", "长音频", true)
	_check(page._players.main == main and _audio.snapshot().get("music", {}).get("assetId") == "长音频", "剧情音乐复用相同配置的默认音源并接管存档")
	page.apply_commands([{"componentId": "local", "operation": "playAudio", "assetId": "missing", "value": true}])
	_check(errors.size() == 1 and page._players.local == local and local.playing, "换音失败不打断原音源")
	page.set_paused(true)
	_audio.set_ui_paused(true)
	page.set_paused(false)
	_check(main.stream_paused and local.stream_paused, "解除页面暂停不覆盖全局暂停")
	page.apply_commands([{"componentId": "local", "operation": "pauseAudio", "value": true}])
	_audio.set_ui_paused(false)
	_check(not main.stream_paused and local.stream_paused, "恢复运行时保留单个音源的手动暂停")
	_audio.play("music", "next", true)
	var next: RuntimeAudio.Source = page._players.main
	_check(next != main and is_equal_approx(next.volume_linear, 0.2), "背景源跟踪切歌并叠加音乐分组音量")
	page.queue_free()
	await process_frame
	_check(not is_instance_valid(local) and is_instance_valid(next) and next.playing and is_equal_approx(next.volume_linear, 0.4), "页面释放仅移除本页声音并恢复剧情音量")
	_audio.clear()


func _check_volume(channel: String, expected: float, count: int = 1) -> void:
	var sources := _audio._sources(channel)
	_check(sources.size() == count, "%s 应有 %d 个播放器" % [channel, count])
	for source in sources:
		_check(is_equal_approx(source.volume_linear, expected), "%s 实际音量 %f，预期 %f" % [channel, source.volume_linear, expected])


func _收藏试听(assets: Dictionary) -> void:
	_audio.setup(assets, 混音偏好)
	var heard: Array[String] = []
	var remember := func(identity: String) -> void: heard.append(identity)
	_audio.heard.connect(remember)
	_audio.play("music", "长音频", true)
	await create_timer(0.12).timeout
	var background := _audio._sources("music")[0]
	var position := background.get_playback_position()
	_check(_audio.audition("theme", false, ""), "试听音乐未启动")
	_audio.pause_audition(true)
	await create_timer(0.08).timeout
	_check(background.stream_paused and _audio._audition.stream_paused, "暂停试听时背景音乐不应恢复")
	_check(heard == ["长音频"] and _audio.snapshot().music.assetId == "长音频", "试听覆盖剧情快照或误解锁曲目")
	_audio.pause_audition(false)
	_audio.stop_audition()
	_check(not background.stream_paused and background.playing and absf(background.get_playback_position() - position) < 0.06,
		"停止试听后未恢复原来的背景音乐位置")
	paused = true
	_check(_audio.audition("next", true, "hero"), "暂停剧情时语音无法试听")
	_audio.apply_preferences(混音偏好.merged({"characterVolumes": {"hero": 0.25}}))
	_check(is_equal_approx(_audio._audition.volume_linear, 0.05) and not _audio.is_playing_voice(), "试听音量未跟随角色或参与了剧情语音等待")
	await create_timer(0.48).timeout
	_check(_audio._audition == null and background.stream_paused and heard == ["长音频"], "语音试听结束后有残留、误解锁或提前恢复了剧情")
	paused = false
	_audio.heard.disconnect(remember)
	_audio.clear()


func _打字音(assets: Dictionary) -> void:
	_audio.setup(assets, 混音偏好)
	var events := []
	_audio.typing_started.connect(func(asset_id: String, gain: float): events.append([asset_id, gain]))
	_audio.play_typing("theme", 0.0)
	_audio.play_typing("theme", NAN)
	_check(events.is_empty(), "静音和非法增益不启动音源")
	_audio.play_typing("theme", 0.7)
	var source := _audio.get_node_or_null("TypingSound") as AudioStreamPlayer
	_check(source != null and source.playing and is_equal_approx(source.volume_linear, 0.07), "打字音使用音效和主音量")
	_check(_audio.snapshot().is_empty(), "瞬时字音不进存档")
	_audio.play("sound", "长音频")
	_audio.play("voice", "长音频")
	_audio.play_typing("长音频", 0.8)
	_check(source == _audio.get_node_or_null("TypingSound") and events.size() == 2, "换音源时复用单一打字音播放器")
	_check(_audio._sources("sound").size() == 1 and _audio.is_playing_voice(), "打字音不抢普通音效和配音")
	var playback: AudioStreamPlayback = source.get_stream_playback() if source != null else null
	_audio.apply_preferences({"soundVolume": 0.0})
	_check(source != null and source.playing and is_zero_approx(source.volume_linear), "音效静音时在播字音继续计时")
	paused = true
	_audio.apply_preferences({"masterVolume": 0.8, "soundVolume": 0.5})
	_check(source != null and source.stream_paused and source.get_stream_playback() == playback
		and is_equal_approx(source.volume_linear, 0.32), "暂停重混沿用字音播放实例和原始音量")
	_check_volume("sound", 0.4)
	_audio.play_typing("next", 0.8)
	_check(events.size() == 2, "重混和暂停期间没有新字音事件")
	paused = false
	_audio.restore(_audio.snapshot())
	_check(source != null and not source.playing and _audio.is_playing_voice(), "读档停止字音但还原配音")
	_audio.clear()
	await process_frame
	_check(_audio.get_child_count() == 0, "换工程时释放打字音播放器")


func _channels() -> void:
	for channel in ["music", "music:2", "music:19", "voice", "sound", "sound", "ambient"]:
		_audio.play(channel, "theme", true)
	_check_volume("music:2", 1.0)
	var state := _audio.snapshot()
	_check(state.has_all(["music", "music:2", "music:19", "voice", "ambient"]), "多通道独立播放")
	_check(state.get("sound", []).size() == 2, "音效可以叠播")
	_audio.stop("music")
	state = _audio.snapshot()
	_check(not state.has("music") and state.has_all(["music:2", "music:19"]), "music 只停止第一轨")
	_audio.play("music", "theme", true)
	_audio.stop("music:*", 0.08)
	state = _audio.snapshot()
	for channel in ["music", "music:2", "music:19"]:
		_check(state.get(channel, {}).get("stopping", false), "全轨淡出覆盖 " + channel)
	_audio.play("music:2", "next", true)
	await create_timer(0.15).timeout
	state = _audio.snapshot()
	_check(not state.has("music") and not state.has("music:19"), "旧音乐淡出结束")
	_check(state.get("music:2", {}).get("assetId") == "next", "替换后的音乐不受旧淡出影响")
	_audio.stop("music:*")
	state = _audio.snapshot()
	_check(state.size() == 3 and state.has_all(["voice", "sound", "ambient"]), "全轨停止保留其他通道")
	_audio.stop("sound")
	_check(not _audio.snapshot().has("sound"), "停止所有叠播音效")
	_check(_audio.is_playing_voice(), "停止其他通道不影响语音等待")
	_audio.clear()
	_check(not _audio.is_playing_voice(), "清理后立即结束语音等待")
	await process_frame
	_check(_audio.get_child_count() == 0 and _messages.is_empty(), "通道清理释放播放器且没有报错")


func _mixing(assets: Dictionary) -> void:
	_audio.setup(assets, {
		"masterVolume": 0.5, "musicVolume": 0.8, "ambientVolume": 0.6,
		"voiceVolume": 0.4, "soundVolume": 0.2,
	})
	for channel in ["music", "music:2", "ambient", "sound", "sound", "voice"]:
		_audio.play(channel, "theme", true)
	_check_volume("music", 0.4)
	_check_volume("music:2", 0.4)
	_check_volume("ambient", 0.3)
	_check_volume("voice", 0.2)
	_check_volume("sound", 0.1, 2)
	_audio.apply_preferences({"masterVolume": 0.8, "musicVolume": 0.25, "ambientVolume": 0.25,
		"soundVolume": 0.75, "voiceVolume": 0.5, "characterVolume": 0.1})
	_check_volume("music", 0.2)
	_check_volume("music:2", 0.2)
	_check_volume("ambient", 0.2)
	_check_volume("sound", 0.6, 2)
	_check_volume("voice", 0.4)
	var saved := _audio.snapshot()
	_check(saved.get("voice", {}).get("gain") == 1.0 and not saved.voice.has("speakerId"), "普通语音只保存自身增益")
	_audio.setup(assets, {"voiceVolume": 0})
	_check(not _audio.is_playing_voice(), "重新设置后旧语音不再参与等待")
	_audio.restore(saved)
	_check_volume("voice", 0.0)
	_check_volume("music:2", 1.0)
	_check(_audio.is_playing_voice(), "静音语音恢复后仍在播放")
	_audio.stop("voice", 0.08)
	_check(_audio.is_playing_voice(), "语音淡出期间继续等待")
	await create_timer(0.15).timeout
	_check(not _audio.is_playing_voice(), "语音淡出结束后不再等待")
	_audio.clear()
	await process_frame
	_check(_audio.get_child_count() == 0, "更换偏好和恢复后释放全部播放器")


func _角色音量(素材: Dictionary) -> void:
	var 初始 := 混音偏好.merged({"characterVolume": 0.6, "characterVolumes": {"hero": 0.25, "other": 0}})
	_audio.setup(素材, 初始)
	_audio.play_clip(_片段动作("同素材片段", "voice"))
	_audio.play_voice("长音频", "other")
	_check_volume("voice", 0.0)
	_check(_audio.is_playing_voice(), "角色音量为零仍等待对白语音")
	_audio.play_voice("长音频", "hero")
	_check_volume("voice", 0.2 * 0.25)
	_检查片段("同素材片段", 0.8, 0.2)
	_audio.stop("voice", 4.0)
	await create_timer(0.08).timeout
	paused = true
	var 冻结 := _audio.snapshot()
	var 语音: Dictionary = 冻结.get("voice", {})
	if 语音.get("speakerId") != "hero" or not 语音.get("stopping", false):
		_check(false, "淡出语音保存播放时的角色 ID")
		paused = false
		return
	var 播放实例: AudioStreamPlayback = _audio._sources("voice")[0].get_stream_playback()
	var 消息数 := _messages.size()
	_audio.play_voice("next", " hero")
	_check(_messages.size() == 消息数 + 1 and _audio.snapshot() == 冻结 and _audio._sources("voice")[0].get_stream_playback() == 播放实例,
		"非法角色 ID 报错并保留原语音播放实例和淡出进度")
	_messages.resize(消息数)
	var 存档: Dictionary = JSON.parse_string(JSON.stringify(冻结, "", false, true))
	var 停用 := {"masterVolume": 0.8, "voiceVolume": 0.5, "characterVolume": 0.7, "characterVolumes": {"other": 0.1}}
	_audio.apply_preferences(停用)
	_check_volume("voice", 语音.gain * 0.4 * 0.7)
	_检查片段("同素材片段", 0.8, 0.4)
	var 启用 := 停用.merged({"characterVolumes": {"hero": 0.5}}, true)
	_audio.apply_preferences(启用)
	_audio.apply_preferences(启用)
	_check_volume("voice", 语音.gain * 0.4 * 0.5)
	_check(_audio.snapshot() == 冻结 and _audio._sources("voice")[0].get_stream_playback() == 播放实例,
		"角色停用再启用沿用原播放实例、角色和淡出进度")
	_audio.restore(存档)
	_check_volume("voice", 语音.gain * 0.4 * 0.5)
	_check(_audio.snapshot().get("voice") == 存档.voice, "读档沿用当前角色音量并保留原始包络")
	for 错值 in [null, 1, false, " hero", "a".repeat(65)]:
		_检查拒绝读档({"voice": 语音.merged({"speakerId": 错值}, true)}, "非法角色 ID " + str(错值))
	_检查拒绝读档({"ambient": 语音}, "环境音快照携带角色 ID")
	for 错值 in [NAN, INF, -0.1, 1.1, true, "0.4"]:
		_audio.apply_preferences({"characterVolume": 0.3, "characterVolumes": {"hero": 错值}})
		_check_volume("voice", 语音.gain * 0.3)
	_audio.apply_preferences({"masterVolume": NAN, "characterVolume": INF, "characterVolumes": []})
	_check_volume("voice", 语音.gain)
	_audio.apply_preferences(初始)
	存档.voice.erase("speakerId")
	_audio.restore(存档)
	_check_volume("voice", 语音.gain * 0.2)
	_check(not _audio.snapshot().voice.has("speakerId"), "无角色的旧快照按普通语音恢复")
	paused = false
	_audio.play_voice("长音频", "")
	_check_volume("voice", 0.2 * 0.6)
	_audio.restore(_audio.snapshot())
	_check_volume("voice", 0.2 * 0.6)
	_audio.apply_preferences(初始.merged({"characterVolumes": {"": 0.1}}, true))
	_check_volume("voice", 0.2 * 0.1)
	_audio.play_voice("长音频", "other")
	_check_volume("voice", 0.2 * 0.6)
	_audio.play("voice", "长音频")
	_check_volume("voice", 0.2)
	_audio.clear()
	await process_frame
	_check(_messages.is_empty(), "角色音量切换与读档无意外报错 " + str(_messages))


func _rollback(assets: Dictionary) -> void:
	_audio.setup(assets, {"masterVolume": 0.5, "musicVolume": 0.8, "ambientVolume": 0.6})
	_audio.play("music", "theme", true, 1.0)
	_audio.play("ambient", "theme", true)
	_audio.stop("ambient", 1.0)
	await create_timer(0.08).timeout
	paused = true
	await create_timer(0.06).timeout
	var frozen := _audio.snapshot()
	var saved: Dictionary = JSON.parse_string(JSON.stringify(frozen, "", false, true))
	if not saved.has_all(["music", "ambient"]):
		_check(false, "暂停时应保留两个通道")
		paused = false
		return
	_check(saved.music.gain > 0.0 and saved.music.gain < 1.0 and saved.ambient.stopping, "保存渐变中间态")
	_check(is_equal_approx(saved.music.gain, 1.0 - saved.music.remaining), "淡入快照保留独立增益")
	_check(is_equal_approx(saved.ambient.gain, saved.ambient.remaining), "淡出快照保留独立增益")
	_check_volume("music", saved.music.gain * 0.4)
	_check_volume("ambient", saved.ambient.gain * 0.3)
	_audio.apply_preferences({"masterVolume": 0.75, "musicVolume": 0.4, "ambientVolume": 0.8})
	_check_volume("music", saved.music.gain * 0.3)
	_check_volume("ambient", saved.ambient.gain * 0.6)
	await create_timer(0.06).timeout
	_check(_audio.snapshot() == frozen, "暂停重混保留播放位置和淡入淡出进度")
	_audio.stop("music:*")
	_check(not _audio.snapshot().has("music") and _audio.snapshot().has("ambient"), "暂停时可立即停止全部音乐")
	_audio.setup(assets, {"masterVolume": 0.8, "ambientVolume": 0.25})
	_audio.restore(saved)
	await create_timer(0.06).timeout
	var restored := _audio.snapshot()
	_check_volume("music", saved.music.gain * 0.8)
	_check_volume("ambient", saved.ambient.gain * 0.2)
	_check(restored.get("music", {}).get("remaining") == saved.music.remaining, "暂停中回退冻结淡入")
	_check(restored.get("ambient", {}).get("gain") == saved.ambient.gain, "暂停中回退冻结淡出")
	var offset: float = restored.get("music", {}).get("position", -1.0) - saved.music.position
	_check(restored.has("music") and absf(wrapf(offset, -0.125, 0.125)) < 0.06, "恢复播放位置")
	_check(_messages.is_empty(), "正常回退无报错")
	var invalid := saved.duplicate(true)
	invalid.ambient.assetId = "absent"
	_audio.restore(invalid)
	_audio.play("music", "image")
	_audio.play("music", "relative")
	_audio.play("music:*", "theme")
	_audio.stop("music:1")
	_check(_messages.size() == 5 and _audio.snapshot() == restored, "拒绝非法请求且保持原播放")
	_messages.clear()
	paused = false
	await create_timer(0.06).timeout
	var resumed := _audio.snapshot()
	_check(resumed.get("music", {}).get("gain", 0.0) > saved.music.gain, "恢复时继续淡入")
	_check(resumed.get("ambient", {}).get("gain", 1.0) < saved.ambient.gain, "恢复时继续淡出")
	_check_volume("music", resumed.get("music", {}).get("gain", 0.0) * 0.8)
	_check_volume("ambient", resumed.get("ambient", {}).get("gain", 0.0) * 0.2)
	_audio.setup(assets)
	await process_frame


func _completion() -> void:
	_audio.play("sound", "theme")
	_audio.play("music", "theme", true)
	_check_volume("music", 1.0)
	_check(not _audio.is_playing_voice(), "音乐与音效不触发语音等待")
	_audio.play("voice", "theme", true)
	paused = true
	await process_frame
	_check(_audio.is_playing_voice(), "暂停中的语音仍需等待")
	_audio.stop("voice")
	_check(not _audio.is_playing_voice(), "暂停中停止语音立即解除等待")
	paused = false
	_audio.play("voice", "theme")
	_check(_audio.is_playing_voice(), "同帧重新播放语音后恢复等待")
	_check(_audio.snapshot().has_all(["music", "sound", "voice"]), "相同文件同时循环与单次播放")
	var deadline := Time.get_ticks_msec() + 2500
	while _audio.get_child_count() > 1 and Time.get_ticks_msec() < deadline:
		await process_frame
	var state := _audio.snapshot()
	_check(not _audio.is_playing_voice() and not state.has("voice"), "语音自然结束后解除等待")
	_check(state.has("music") and not state.has("sound") and _audio.get_child_count() == 1, "自然结束只释放单次播放")
	_audio.restore({})
	await process_frame
	_check(_audio.snapshot().is_empty() and _audio.get_child_count() == 0, "空快照清除全部播放")


func _检查轨道(通道: String, 预期: float) -> void:
	var 轨道: Dictionary = _audio.snapshot().get("tracks", {}).get(通道, {})
	_check(is_equal_approx(轨道.get("volume", -1.0), 预期), "%s 轨道音量应为 %f，实际 %s" % [通道, 预期, 轨道])
	for 音源 in _audio._sources(通道):
		_check(is_equal_approx(音源.track_gain, 预期), 通道 + " 播放器沿用当前轨道音量")


func _轨道曲线(素材: Dictionary) -> void:
	_audio.setup(素材, 混音偏好)
	_audio.set_track_volume("music", 0.2, 4.0)
	_audio.set_track_volume("music:2", 0.2)
	_audio.set_track_volume("music:2", 0.8, 2.0)
	_audio.advance_stage(1.0)
	var 空轨 := _audio.snapshot()
	_check(空轨.size() == 1 and 空轨.has("tracks") and _audio.get_child_count() == 0, "空轨只记录曲线，不创建播放器")
	_检查轨道("music", 0.8)
	_检查轨道("music:2", 0.5)
	_audio.play("music", "theme", true, 4.0)
	_audio.play("music:2", "theme", true)
	_check_volume("music:2", 0.5 * 0.4)
	var 截止 := Time.get_ticks_msec() + 2500
	while _audio.snapshot().get("music", {}).get("gain", 0.0) == 0.0 and Time.get_ticks_msec() < 截止:
		await process_frame
	var 播放中 := _audio.snapshot()
	var 源增益: float = 播放中.get("music", {}).get("gain", 0.0)
	_check(源增益 > 0.0 and 源增益 < 1.0 and 播放中.get("tracks") == 空轨.get("tracks"), "普通淡入自动推进，轨道只随舞台推进")
	_check_volume("music", 源增益 * 0.8 * 0.4)
	var 播放实例: AudioStreamPlayback = _audio._sources("music")[0].get_stream_playback()
	_audio.apply_preferences({"masterVolume": 0.6, "musicVolume": 0.5})
	_check_volume("music", 源增益 * 0.8 * 0.3)
	_check_volume("music:2", 0.5 * 0.3)
	_check(_audio._sources("music")[0].get_stream_playback() == 播放实例 and _audio.snapshot().get("tracks") == 空轨.tracks,
		"重混保留淡入播放实例和两条轨道的渐变进度")
	_audio.advance_stage(0.5)
	_检查轨道("music", 0.7)
	_check_volume("music", 源增益 * 0.7 * 0.3)
	_audio.apply_preferences(混音偏好)
	_audio.play("music:2", "长音频", true)
	_check(_audio.snapshot().get("music:2", {}).get("assetId") == "长音频", "第二轨在渐变中换曲")
	_检查轨道("music:2", 0.65)
	_check_volume("music:2", 0.65 * 0.4)
	_audio.advance_stage(0.5)
	_检查轨道("music", 0.6)
	_检查轨道("music:2", 0.8)
	_audio.stop("music")
	_audio.set_track_volume("music", 0.4, 2.0)
	_audio.advance_stage(1.0)
	_audio.play("music", "next", true)
	_检查轨道("music", 0.5)
	_check_volume("music:2", 0.8 * 0.4)
	_audio.set_track_volume("music:2", 0.25)
	_check_volume("music:2", 0.25 * 0.4)
	_check_volume("music", 0.5 * 0.4)
	_audio.clear()
	await process_frame
	_check(_audio.snapshot().is_empty() and _audio.get_child_count() == 0, "清理移除播放器和空轨曲线")


func _片段动作(编号: String, 分类: String) -> Dictionary:
	return {
		"kind": "audioClip", "instanceId": 编号, "assetId": "长音频", "bus": 分类,
		"offset": 4.0, "duration": 8.0, "volume": 0.8, "fadeIn": 0.0, "fadeOut": 0.0, "wait": false,
	}


func _检查片段(编号: String, 增益: float, 偏好: float) -> void:
	var 片段 = _audio._clips.get(编号)
	if not is_instance_valid(片段):
		_check(false, 编号 + " 缺少片段播放器")
		return
	_check(片段.instance_id == 编号 and 片段.stream is AudioStreamWAV and 片段.has_stream_playback(), 编号 + " 持有真实 WAV 播放实例")
	_check(片段.stream_paused == paused and (paused or 片段.playing), 编号 + " 播放器跟随场景暂停与恢复")
	_check(is_equal_approx(片段.gain, 增益) and is_equal_approx(片段.mix_gain, 偏好), 编号 + " 片段包络与偏好独立")
	_check(is_equal_approx(片段.volume_linear, 增益 * 偏好), "%s 片段实际音量 %f，预期 %f" % [编号, 片段.volume_linear, 增益 * 偏好])


func _检查播放头(编号: String, 起点: float) -> void:
	var 播放器: AudioStreamPlayer = _audio._clips.get(编号)
	var 开始 := Time.get_ticks_msec()
	var 位置 := -1.0
	while is_instance_valid(播放器) and Time.get_ticks_msec() - 开始 < 2000:
		if 播放器.playing:
			位置 = 播放器.get_playback_position()
			if 位置 > 起点:
				break
		await process_frame
	var 耗时 := (Time.get_ticks_msec() - 开始) / 1000.0
	_check(位置 > 起点 and 位置 <= 起点 + 耗时 + 0.5, "%s 播放头应从 %f 秒开始前进，实际 %f 秒" % [编号, 起点, 位置])


func _片段裁剪与重播(素材: Dictionary) -> void:
	_audio.setup(素材, 混音偏好)
	var 动作 := _片段动作("独奏", "sound")
	动作.duration = 15.0
	动作.fadeIn = 8.0
	动作.fadeOut = 12.0
	var 秒数 := _audio.play_clip(动作)
	_check(is_equal_approx(秒数, 12.0), "非等待片段按解码后的素材尾部截短并返回秒数")
	_检查片段("独奏", 0.0, 0.1)
	await _检查播放头("独奏", 4.0)
	var 初始 := {"assetId": "长音频", "bus": "sound", "offset": 4.0, "duration": 12.0,
		"elapsed": 0.0, "volume": 0.8, "fadeIn": 8.0, "fadeOut": 12.0}
	_check(_audio.snapshot() == {"clips": {"独奏": 初始}}, "真实播放不自动推进片段时钟，快照仅保存裁剪参数与进度")
	var 原片段: AudioStreamPlayer = _audio._clips.get("独奏")
	var 步进前 := 原片段.get_playback_position() if is_instance_valid(原片段) else -1.0
	_audio.advance_stage(3.0)
	await _检查播放头("独奏", 步进前)
	_检查片段("独奏", 0.8 * 3.0 / 8.0 * 9.0 / 12.0, 0.1)
	var 重混前 := _audio.snapshot()
	var 播放实例 := 原片段.get_stream_playback()
	_audio.apply_preferences({"masterVolume": 0.8, "soundVolume": 0.5})
	_检查片段("独奏", 0.8 * 3.0 / 8.0 * 9.0 / 12.0, 0.4)
	_check(_audio.snapshot() == 重混前 and _audio._clips["独奏"].get_stream_playback() == 播放实例,
		"重混保留重叠淡入淡出的片段时钟和播放实例")
	_audio.advance_stage(3.0, false, true)
	await _检查播放头("独奏", 10.0)
	_检查片段("独奏", 0.8 * 6.0 / 8.0 * 6.0 / 12.0, 0.4)
	_audio.apply_preferences(混音偏好)
	动作.offset = 8.0
	动作.sourceDuration = 14.0
	动作.wait = true
	秒数 = _audio.play_clip(动作)
	_check(is_equal_approx(秒数, 6.0), "等待片段也按声明的素材尾部截短")
	var 重播: Dictionary = _audio.snapshot().get("clips", {}).get("独奏", {})
	_check(重播.get("elapsed") == 0.0 and 重播.get("offset") == 8.0 and 重播.get("duration") == 6.0, "同实例重播重置进度和裁剪区间")
	await _检查播放头("独奏", 8.0)
	await process_frame
	_check(not is_instance_valid(原片段) and _audio.get_child_count() == 1, "同实例重播替换并释放旧播放器")
	_检查片段("独奏", 0.0, 0.1)
	_audio.advance_stage(3.0)
	_检查片段("独奏", 0.8 * 0.5 * 0.5, 0.1)
	_audio.advance_stage(3.0)
	await process_frame
	_check(_audio.snapshot().is_empty() and _audio.get_child_count() == 0, "到达裁剪终点自然清除片段及播放器")


func _短音频自然结束(素材: Dictionary) -> void:
	_audio.setup(素材)
	_audio.set_track_volume("music", 0.2, 1.0)
	_audio.play("music", "theme")
	_check_volume("music", 1.0)
	var 短音 := _片段动作("尾音", "sound")
	短音.assetId = "theme"
	短音.offset = 0.0
	var 秒数 := _audio.play_clip(短音)
	_check(is_equal_approx(秒数, 0.25), "短片段以真实 WAV 时长为上限")
	_检查片段("尾音", 0.8, 1.0)
	var 播放器: AudioStreamPlayer = _audio._clips.get("尾音")
	var 截止 := Time.get_ticks_msec() + 2500
	while Time.get_ticks_msec() < 截止:
		if _audio._sources("music").is_empty() and (not is_instance_valid(播放器) or not 播放器.playing):
			break
		await process_frame
	_check(not is_instance_valid(播放器) or not 播放器.playing, "片段解码到素材末尾后不循环")
	_audio.advance_stage(0.25)
	await process_frame
	_check(not _audio.snapshot().has("clips") and _audio.get_child_count() == 0, "短音自然播完且舞台到达终点后无残留播放器")
	_audio.advance_stage(0.5)
	_检查轨道("music", 0.4)
	_audio.play("music", "next", true)
	_check_volume("music", 0.4)
	_audio.clear()
	await process_frame


func _分类隔离与跳过(素材: Dictionary) -> void:
	_audio.setup(素材, 混音偏好)
	_audio.set_track_volume("music", 0.2, 4.0)
	_audio.set_track_volume("music:2", 0.5, 8.0)
	_audio.play_clip(_片段动作("配乐", "music"))
	_audio.play_clip(_片段动作("提示", "sound"))
	_audio.play_clip(_片段动作("旁白", "voice"))
	_check(not _audio.is_playing_voice() and _audio._sources().is_empty(), "语音分类片段不触发普通语音等待，片段不占普通通道")
	for 通道 in ["music", "sound", "voice"]:
		_audio.play(通道, "theme", true)
	_audio.advance_stage(1.0)
	_check(_audio.is_playing_voice(), "普通语音与片段并存时仍需等待")
	_check_volume("music", 0.8 * 0.4)
	_check_volume("sound", 0.1)
	_check_volume("voice", 0.2)
	var 片段状态: Dictionary = _audio.snapshot().get("clips", {})
	_audio.stop("voice")
	_check(not _audio.is_playing_voice(), "停止普通语音后，仍在播放的语音片段不延长等待")
	_audio.stop("sound")
	_audio.stop("music:*")
	_check(_audio._sources().is_empty() and 片段状态.size() == 3 and _audio.snapshot().get("clips") == 片段状态, "停止普通通道不影响同分类片段")
	_检查片段("配乐", 0.8, 0.4)
	_检查片段("提示", 0.8, 0.1)
	_检查片段("旁白", 0.8, 0.2)
	_audio.play("music", "next", true)
	_audio.advance_stage(0.1, true)
	await process_frame
	_检查轨道("music", 0.2)
	_检查轨道("music:2", 0.5)
	_check_volume("music", 0.2 * 0.4)
	_check(not _audio.snapshot().has("clips") and _audio.get_child_count() == 1, "跳过结束所有片段与轨道渐变，保留普通音乐")
	_audio.clear()
	await process_frame


func _检查拒绝读档(错误快照: Dictionary, 原因: String) -> void:
	var 原状态 := _audio.snapshot()
	var 原播放器 := _audio.get_children()
	var 消息数 := _messages.size()
	_audio.restore(错误快照)
	_check(_messages.size() == 消息数 + 1, 原因 + " 应报告一次错误")
	_messages.resize(消息数)
	_check(_audio.snapshot() == 原状态 and _audio.get_children() == 原播放器, 原因 + " 不覆盖轨道或替换现有播放器")


func _暂停与读档(素材: Dictionary) -> void:
	_audio.setup(素材, 混音偏好)
	_audio.set_track_volume("music", 0.0, 16.0)
	_audio.set_track_volume("music:2", 0.2, 8.0)
	_audio.play("music:2", "theme", true)
	var 动作 := _片段动作("回声", "voice")
	动作.fadeIn = 8.0
	动作.fadeOut = 4.0
	_audio.play_clip(动作)
	_audio.advance_stage(4.0)
	paused = true
	await process_frame
	var 冻结 := _audio.snapshot()
	_audio.restore(冻结)
	await process_frame
	_check(_audio.snapshot() == 冻结 and _messages.is_empty(), "回退时可直接恢复内存中的双轨与片段快照，不依赖 JSON 转换键名")
	var 存档: Dictionary = JSON.parse_string(JSON.stringify(冻结, "", false, true))
	var 片段状态: Dictionary = 存档.get("clips", {}).get("回声", {})
	_check(片段状态.get("elapsed") == 4.0 and is_equal_approx(片段状态.get("volume", -1.0), 0.8), "存档单独记录舞台进度和未混音片段音量")
	_检查片段("回声", 0.8 * 0.5, 0.2)
	_audio.advance_stage(1.0)
	_audio.advance_stage(0.1, true)
	await process_frame
	_check(_audio.snapshot() == 冻结, "暂停冻结普通音乐、空轨、在播轨道和片段，跳过也不生效")
	_audio.setup(素材, {"masterVolume": 0.8, "musicVolume": 0.25, "voiceVolume": 0.5})
	_audio.restore(存档)
	await process_frame
	var 恢复 := _audio.snapshot()
	_check(恢复.get("clips") == 存档.get("clips") and 恢复.get("tracks") == 存档.get("tracks"), "暂停中读档重建片段与未完成的轨道曲线")
	_检查片段("回声", 0.8 * 0.5, 0.4)
	_检查轨道("music", 0.75)
	_检查轨道("music:2", 0.6)
	_check_volume("music:2", 0.6 * 0.2)
	var 错误快照 := 存档.duplicate(true)
	错误快照.tracks = {"music:2": {"volume": 1.2}}
	_检查拒绝读档(错误快照, "轨道音量越界")
	错误快照.tracks = {"music:2": {"volume": 0.1}}
	for 异常 in [{"elapsed": 8.0}, {"offset": 12.0}, {"assetId": "absent"}]:
		错误快照.clips = {"回声": 片段状态, "异常": 片段状态.merged(异常, true)}
		_检查拒绝读档(错误快照, "片段快照无效：" + str(异常))
	paused = false
	await _检查播放头("回声", 8.0)
	_audio.advance_stage(2.0)
	_检查轨道("music", 0.625)
	_检查轨道("music:2", 0.4)
	_check_volume("music:2", 0.4 * 0.2)
	_检查片段("回声", 0.8 * 0.75 * 0.5, 0.4)
	_check(_audio.snapshot().get("clips", {}).get("回声", {}).get("elapsed") == 6.0, "恢复后从存档进度继续片段包络")
	_audio.restore({})
	await process_frame
	_check(_audio.snapshot().is_empty() and _audio.get_child_count() == 0, "空快照释放普通音乐、轨道和片段")
