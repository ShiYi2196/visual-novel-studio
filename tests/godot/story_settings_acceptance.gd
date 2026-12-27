extends SceneTree

const PlayerScene = preload("res://main.tscn")
const Machine = preload("res://blueprint_vm.gd")
const State = preload("res://story_state.gd")
const Timing = preload("res://dialogue_timing.gd")

var _player: Node
var _directory := ""
var _errors: Array[String] = []
var _checks := 0
var _samples := []
var _packets := []


func _initialize() -> void:
	_run.call_deferred()


func _check(condition: bool, message: String) -> void:
	_checks += 1
	if not condition:
		_errors.append(message)
		push_error(message)


func _source(channel: String) -> AudioStreamPlayer:
	var sources: Array = _player._audio._sources(channel)
	_check(sources.size() == 1, "缺少唯一的播放实例 " + channel)
	return sources[0] if sources.size() == 1 else null


func _gain(channel: String, expected: float) -> void:
	var source := _source(channel)
	_check(source != null and is_equal_approx(source.volume_linear, expected), "%s 实际音量应为 %f" % [channel, expected])


func _shot(name: String) -> void:
	_player.stage.finish_text()
	await process_frame
	await RenderingServer.frame_post_draw
	var image := root.get_texture().get_image()
	_check(root.visible and not image.is_empty(), "必须在真实窗口渲染 " + name)
	_check(image.save_png(_directory.path_join("settings-%s.png" % name)) == OK, "截图保存失败 " + name)
	var story = _player.story
	_samples.append({"name": name, "line": story._line.get("id", ""), "variables": story._variables.duplicate(),
		"opacity": _player.stage._style.opacity, "preferences": story._state.preferences.duplicate(true), "audio": _player._audio.snapshot()})


func _times(actual: Array, expected: Array, label: String) -> void:
	_check(actual.size() == expected.size(), label + "数量不符")
	for index in mini(expected.size(), actual.size()):
		_check(absf(actual[index] - expected[index]) < 0.0000001, label + "时刻不符 " + str(index))


func _rejected_write(book: Dictionary, plan: Dictionary) -> void:
	var state := State.new()
	state.setup(book)
	state.restore(book.variables)
	var programs: Dictionary = book.programs.duplicate(true)
	for block: Dictionary in programs[plan.graphId].blocks:
		for statement: Dictionary in block.statements:
			if statement.get("effectId") == "setVariable" and statement.args[0].value == "music_level":
				statement.args[1].value = 1.5
	var machine := Machine.new()
	machine.configure(programs, state.variables, [], state.write)
	var rejected := machine.start(plan.graphId)
	_check(rejected.status == "failed" and rejected.get("message", "").contains("音乐音量"), "蓝图应拒绝越界音量并指明设置")
	_check(state.variables == book.variables and state.preferences == book.preferences, "错误写入不应改变变量或混音")
	_check(not state.write("speed", -1.0).is_empty() and state.variables.speed == 0, "负字速被写入")
	_check(not state.write("cast_on", 1.0).is_empty() and state.variables.cast_on == true, "普通数值被当成对象启用开关")
	_check(state.write_preference("ambientVolume", .9).contains("固定值") and state.read_preference("ambientVolume") == .55, "启用中的固定音量被改写")
	_check(state.write("cast_on", false).is_empty(), "启用开关无法关闭")
	_check(state.read_preference("characterVolume:guest") == .25, "没有临时值时应使用角色默认音量")
	_check(not state.write_preference("characterVolume:guest", 1.1).is_empty() and state.read_preference("characterVolume:guest") == .25, "临时音量允许越界写入")


func _check_timing(samples: Array) -> void:
	for sample: Dictionary in samples:
		var original: Dictionary = sample.line.duplicate(true)
		var line := Timing.at_speed(sample.line, sample.speed)
		_check(is_equal_approx(line.duration, sample.duration), "变速后总时长错误")
		_times(line.revealTimes, sample.times, "逐字变速")
		_times(line.get("textMotion", {}).get("starts", []), sample.starts, "动画顺序")
		_times(line.get("typeSound", {}).get("times", []), sample.sounds, "局部字音")
		_check(original == sample.line, "变速后改写了源台词")
	_check(Timing.at_speed(samples[0].line, 1e-305).has("error"), "未拦截超出可用范围的文字时长")


func _session_options(plan: Dictionary) -> void:
	var story = _player.story
	var book: Dictionary = story._book
	var initial := book.duplicate(true)
	var state = story._state
	_check(story._line.id == "porch" and story._line.duration == 0.0, "未绑定的字速应使用作品初始设置")
	_check(story._variables.is_empty() and state.snapshot().is_empty(), "无参数工程不应凭空多出参数")
	_check(state.read_preference("characterVolume:guest") == .8 and state.read_preference("characterVolume:") == .8, "角色与旁白的起始值不符")
	_check(not state.write_preference("voiceVolume", .3).is_empty(), "只读选项不应允许写入")
	_check(not state.write_preference("skipAll", 1).is_empty(), "开关不应接受数字")
	_check(not state.write_preference("characterVolume:host", .5).is_empty(), "仅用于读取的角色不应接受写入")
	_check(not state.write_preference("characterVolume:missing", .5).is_empty(), "未注册的角色不应接受写入")
	_check(not state.write_preference("musicVolume", 1.1).is_empty() and state.preferences == book.preferences, "越界写入改变了原有混音")
	_gain("music", .6)
	var playback := _source("music").get_stream_playback()
	story.command("save")
	var collect := func(packet: Dictionary): _packets.append(packet.duplicate(true))
	story.trace.packet_ready.connect(collect)
	story.command("advance")
	_check(story.trace.paused and story.trace._site.nodeId == plan.sessionFirst, "没有停在未绑定选项的写入前")
	_gain("music", .6)
	story.debug({"action": "continue"}, 1)
	_check(story._line.id == "visitor" and story._line.duration == 1.25, "未绑定的文字速度没有作用于当前台词")
	_check(story._reading.can_skip and state.preferences.skipAll, "未绑定的跳过未读开关无效")
	_check(is_equal_approx(_player.stage._style.opacity, .36), "未绑定的对话框不透明度未更新")
	_check(_source("music").get_stream_playback() == playback, "未绑定选项调整混音不应重播音乐")
	_check(state.read_preference("ambientVolume") == .8, "读取初始选项没有传到下一次写入")
	_check(state.read_preference("characterVolume:guest") == .25 and state.read_preference("characterVolume:") == .5, "读取临时音量后发生串值")
	_check(_player._audio._mix.sound == .25, "第一次调用没有读取传入角色的音量")
	_gain("music", .25)
	_gain("voice", .2)
	await _shot("session")
	story.command("advance")
	_check(story._line.id == "narrator", "缺少旁白")
	_gain("voice", .4)
	_player.stage.finish_text()
	story.command("advance")
	_check(story._line.id == "reply", "缺少另一位角色")
	story.trace.packet_ready.disconnect(collect)
	_check(_player._audio._mix.sound == .8, "同一张图再次调用时未读取默认角色的音量")
	_gain("voice", .64)
	story.command("back")
	_gain("voice", .4)
	_check(story._line.id == "narrator" and state.preferences.musicVolume == .25, "回退清空了本次试玩选项")
	_check(story._variables.is_empty() and state.snapshot().is_empty(), "临时选项混入了作品参数或存档")
	for checkpoint: Dictionary in story._history:
		_check(checkpoint.variables.is_empty() and not checkpoint.has("preferences"), "临时选项混入了剧情记录")
	story.command("load")
	_check(story._line.id == "porch" and state.preferences.textSpeed == 4 and story._reading.can_skip, "读档覆盖了当前玩家选项")
	_gain("music", .25)
	story.command("restart")
	_check(story._line.id == "porch" and story._line.duration == 1.75 and story._line.has("typeSound"), "重开后首句未按当前偏好重新计算字速和字音")
	_check(is_equal_approx(_player.stage._style.opacity, .36), "重开覆盖了临时透明度")
	_gain("music", .25)
	_check(book == initial, "未绑定的选项污染了原始试玩快照")
	story.setup(book, _player.stage, _player._audio)
	_check(state.preferences == initial.preferences and not story._reading.can_skip, "临时选项泄漏到了下次试玩")
	_gain("music", .6)


func _run() -> void:
	_directory = OS.get_cmdline_user_args()[0].replace("\\", "/").get_base_dir()
	var plan: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(_directory.path_join("settings-plan.json")))
	_player = PlayerScene.instantiate()
	var story = _player.story
	story.failed.connect(func(message: String): _check(false, message))
	_player._audio.failed.connect(func(message: String): _check(false, message))
	root.add_child(_player)
	_player.set_process(false)
	_check(_player.stage._toolbar._name == story._book.name and root.title.begins_with(story._book.name), "窗口标题和作品不匹配")
	_check(_player._session == story._book.sessionId, "播放器未使用本次试玩会话")
	if plan.has("sessionFirst"):
		await _session_options(plan)
	else:
		await _bound_options(plan)
	var report := FileAccess.open(_directory.path_join("settings-report.json"), FileAccess.WRITE)
	report.store_string(JSON.stringify({"checks": _checks, "samples": _samples, "errors": _errors, "packets": _packets}, "\t", false, true))
	report.close()
	if _errors.is_empty():
		print("VNS_SETTINGS_ACCEPTED")
		_player.stage.command.emit("stop")
	else:
		quit(1)


func _bound_options(plan: Dictionary) -> void:
	var story = _player.story
	var state = story._state
	var book: Dictionary = story._book
	var initial := book.duplicate(true)
	_check(story._line.id == "dusk" and _player.stage.text_complete(), "初始字速 0 应立即显示")
	_check(not story._reading.can_skip and not story._reading.sustain, "初始阅读开关不符")
	_check(is_equal_approx(_player.stage._style.opacity, .9), "对话框未使用初始透明度")
	_gain("music", .3)
	await _shot("initial")
	var song := _source("music")
	var playback := song.get_stream_playback()
	story.command("save")
	story.command("advance")
	_check(story._waiting == "choice" and story._choices.size() == 1, "新进度只能看到第一个选项")
	story.choose(0)
	_check(story.trace.paused and story.trace._site.nodeId == plan.writeId, "玩家选项断点位置不符")
	_gain("music", .3)
	story.debug({"action": "continue"}, 1)
	_check(story._line.get("id") == "listen" and story._waiting == "line", "蓝图未回到原对白")
	_check(story._variables.readback == .2 and story._variables.music_level == .2, "设置后读取的数值和实际参数不一致")
	_check(story._variables.inactive_read == .375 and story._variables.active_read == .625, "同一蓝图内切换角色名单后没有读到当前音量")
	_check(story._variables.guest_level == .75 and state.read_preference("characterVolume:guest") == .75, "重新启用名单后应使用关联的角色参数")
	_check(state.read_preference("ambientVolume") == .55, "重新启用时未恢复固定的环境音量")
	_check(story._reading.can_skip and story._reading.sustain and story._reading._interval == .25, "阅读设置未随蓝图更新")
	_check(song == _source("music") and song.get_stream_playback() == playback, "调整音量导致音乐重播")
	_gain("music", .1)
	_gain("voice", .3)
	_check(is_equal_approx(_player.stage._style.opacity, .36), "蓝图没有修改对话框不透明度")
	_check(is_equal_approx(story._line.duration, plan.duration), "跟随玩家的整句时长不符")
	_times(story._line.revealTimes, plan.times, "对白")
	_times(story._line.textMotion.starts, plan.starts, "入场")
	_times(story._line.typeSound.times, plan.sounds, "字音")
	var voice := _source("voice")
	var voice_playback := voice.get_stream_playback()
	await _shot("quiet")
	story.tick(.125)
	_gain("voice", .2)
	story.tick(.125)
	_gain("voice", .15)
	_check(state.read_preference("ambientVolume") == .3 and story._variables.guest_level == .5, "停用时没有恢复临时音量或覆盖了关联参数")
	_check(voice == _source("voice") and voice.get_stream_playback() == voice_playback, "停用角色混音时重新开始配音")
	story.tick(.125)
	_check(is_equal_approx(_player.stage._style.opacity, .72), "本句演出没有更新已显示的对话框")
	story.tick(.125)
	_gain("voice", .2)
	story.tick(.125)
	_check(story._variables.speed == 0 and is_equal_approx(story._line.duration, plan.duration), "后续修改字速重排了已经显示的台词")
	story.command("advance")
	_check(story._line.id == "wait" and story._line.duration == 0.0, "下一句没有立即显示")
	_check(_source("voice") == voice, "持续播放语音未生效")
	story.command("auto")
	story.tick(.5)
	_check(story._line.id == "wait", "自动播放未等待语音")
	_player._audio.stop("voice")
	story.tick(.125)
	_check(story._line.id == "wait", "自动播放没有等待设定时长")
	story.tick(.125)
	_check(story._line.id == "inside_line" and story._line.duration == 4.0, "固定字速被玩家设置覆盖")
	_check(story._variables.effects == 0.0 and _player._audio._mix.sound == 0.0, "剧情节点未静音音效")
	story.command("back")
	_check(story._line.id == "wait" and _player._audio._mix.sound == .25, "回退没有恢复作品音量")
	_gain("voice", .2)
	story.command("back")
	_check(story._line.id == "listen" and story._variables.speed == 4 and story._variables.guest_level == .75, "回退没有恢复时间轴触发前的参数")
	_gain("voice", .3)
	story.command("back")
	_check(story._waiting == "choice" and story._choices.size() == 2, "回退后未按最新本机开关刷新选项")
	await _shot("choice")
	story.command("load")
	_check(story._line.id == "dusk" and story._variables.speed == 0 and story._variables.readback == 0, "读档没有恢复作品参数")
	_check(story._variables.music_level == .2 and story._variables.unread and story._reading.can_skip, "读档不应覆盖本机参数")
	_check(story._variables.inactive_read == 0 and story._variables.active_read == 0, "读档没有恢复记录音量的作品参数")
	_check(state.write("cast_on", false).is_empty() and state.read_preference("characterVolume:guest") == .375, "读档后丢失了停用时的临时音量")
	_gain("music", .1)
	_check(is_equal_approx(_player.stage._style.opacity, .9) and not story._reading.sustain, "读档后未恢复对白设置")
	await _shot("restored")
	story.command("restart")
	_gain("music", .1)
	_check(story._variables.unread and story._variables.effects == .5, "会话内重新开始未区分本机和作品参数")
	_check(story._variables.cast_on and state.read_preference("ambientVolume") == .55, "重新开始未恢复对象启用状态")
	_check(state.write("cast_on", false).is_empty() and state.read_preference("ambientVolume") == .3, "重新开始丢失了临时音量")
	_check(initial == book, "剧情试玩修改了编译快照")
	_rejected_write(book, plan)
	_check_timing(plan.samples)
	story.setup(book, _player.stage, _player._audio)
	_gain("music", .3)
	_check(not story._variables.unread and not story._reading.can_skip, "新会话泄漏了上次的本机临时值")
	_check(state.write("cast_on", false).is_empty() and state.read_preference("characterVolume:guest") == .25, "新会话泄漏了停用时的临时音量")
