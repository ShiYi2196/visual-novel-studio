extends Node

const PlayerScene = preload("res://main.tscn")
const StagePage = preload("res://stage_page.gd")
const Audio = preload("res://audio.gd")
const WINDOW := Vector2i(1280, 720)
const LEFT := Vector2(0.125, 1.0)
const RIGHT := Vector2(0.75, 0.5)
const MIDDLE := Vector2(0.4375, 0.75)
const ECHO := Vector2(0.25, 0.75)

var _player: Node
var _page: StagePage
var _hud: StagePage
var _directory := ""
var _plan: Dictionary
var _pictures := {}
var _sounds := {}
var _failed := false
var root: Window
var paused: bool:
	get: return get_tree().paused


func _ready() -> void:
	process_mode = PROCESS_MODE_ALWAYS
	root = get_tree().root
	_run.call_deferred()


func _fail(message: String) -> void:
	if _failed:
		return
	_failed = true
	push_error("界面声画验收失败：" + message)
	get_tree().quit(1)


func _frames(count: int) -> void:
	for tick in range(count):
		await get_tree().process_frame
	await RenderingServer.frame_post_draw


func _key(code: Key) -> void:
	if code == KEY_F6 and _player._release:
		_player.story.command("resume" if paused else "pause")
		return
	for down: bool in [true, false]:
		var event := InputEventKey.new()
		event.keycode = code
		event.pressed = down
		root.push_input(event, true)


func _click(action: String) -> bool:
	var button: Button = _page._inputs.get(_plan.buttons[action], {}).get("button")
	if button == null or not button.is_visible_in_tree() or button.disabled:
		_fail("按钮不可用：" + action)
		return false
	var center := button.get_global_transform_with_canvas() * (button.size * 0.5)
	var motion := InputEventMouseMotion.new()
	motion.position = center
	motion.global_position = center
	motion.relative = center - root.get_mouse_position()
	root.push_input(motion, true)
	if not root.get_visible_rect().has_point(center) or root.gui_get_hovered_control() != button:
		_fail("鼠标未命中按钮：" + action)
		return false
	for down: bool in [true, false]:
		var event := InputEventMouseButton.new()
		event.position = center
		event.global_position = center
		event.button_index = MOUSE_BUTTON_LEFT
		event.button_mask = MOUSE_BUTTON_MASK_LEFT if down else 0
		event.pressed = down
		root.push_input(event, true)
	return not _failed


func _pose(surface_id: String) -> Vector2:
	for item: Dictionary in _page._items:
		if item.layer.id == surface_id and item.node.is_visible_in_tree():
			var tile: Control = item.node
			return Vector2(tile.get_global_transform_with_canvas().origin.x / WINDOW.x, tile.modulate.a)
	return Vector2(-1, -1)


func _committed() -> Vector2:
	var values: Dictionary = _player.story._state.page_properties.overrides
	return Vector2(values.get("x:" + _plan.signalId, -1), values.get("opacity:" + _plan.signalId, -1))


func _shot(label: String, expected: Vector2, waiting := false, echo := ECHO) -> bool:
	var screen := DisplayServer.screen_get_usable_rect(root.current_screen)
	if not root.visible or root.mode == Window.MODE_MINIMIZED or not screen.intersects(Rect2i(root.position, root.size)):
		_fail("窗口不可见：" + label)
		return false
	var picture := root.get_texture().get_image()
	if picture == null or picture.get_size() != WINDOW or picture.save_png(_directory.path_join(label + ".png")) != OK:
		_fail("截图失败：" + label)
		return false
	var signal_pose := _pose(_plan.signalSurface)
	var echo_pose := _pose(_plan.echoSurface)
	var committed := _committed()
	var values: Dictionary = _player.story._state.variables
	_pictures[label] = {"signal": [signal_pose.x, signal_pose.y], "echo": [echo_pose.x, echo_pose.y],
		"committed": [committed.x, committed.y], "waiting": _player.stage.ui_waiting(), "paused": paused,
		"shown": values.shown, "reverse": values.reverse_position, "forward": values.forward_opacity, "preset": values.preset_done}
	if (_player.stage.ui_waiting() != waiting or not values.shown or signal_pose.distance_to(expected) > 0.055
			or echo_pose.distance_to(echo) > 0.035 or not waiting and signal_pose.distance_to(committed) > 0.002):
		_fail("显示值、提交值或等待状态错误，%s 期望 %s 和 %s，实际 %s" % [label, expected, echo, _pictures[label]])
		return false
	return true


func _waits() -> void:
	var values: Dictionary = _player.story._state.variables
	await _frames(12)
	if not _shot("show", MIDDLE):
		return
	await _frames(19)
	if not _shot("right", RIGHT) or not _click("reverse"):
		return
	await _frames(15)
	if not _shot("reverse", MIDDLE, true):
		return
	if _committed() != RIGHT or values.reverse_position != -1:
		_fail("点击倒放等待期间改写了已提交的属性或变量")
		return
	var frozen := _pose(_plan.signalSurface)
	_key(KEY_F6)
	await _frames(35)
	if not _shot("paused", frozen, true):
		return
	if not paused or _pose(_plan.signalSurface) != frozen or _committed() != RIGHT or values.reverse_position != -1:
		_fail("暂停期间倒放进度变化或提前提交了后续操作")
		return
	_key(KEY_F6)
	await _frames(18)
	if not _shot("left", LEFT):
		return
	if paused or _committed() != LEFT or values.reverse_position != LEFT.x:
		_fail("倒放完成后蓝图未读到起点")
		return
	_key(KEY_W)
	await _frames(15)
	if not _shot("pending", MIDDLE, true):
		return
	if _committed() != LEFT or values.forward_opacity != -1:
		_fail("按键正放等待期间改写了已提交的属性或变量")
		return
	_key(KEY_ESCAPE)
	await _frames(35)
	if _player.stage._game_page != _page or _committed() != LEFT or values.forward_opacity != -1:
		_fail("取消等待后关掉了页面、保留了预演值或续接了执行线")
		return
	if not _shot("cancelled", LEFT):
		return
	_key(KEY_W)
	await _frames(33)
	if not _shot("forward", RIGHT):
		return
	if _committed() != RIGHT or values.forward_opacity != RIGHT.y:
		_fail("再次正放后蓝图未读到终点不透明度")


func _motion() -> void:
	_key(KEY_G)
	await _frames(15)
	if not _shot("outbound", MIDDLE):
		return
	await _frames(15)
	if not _shot("turn", RIGHT):
		return
	await _frames(15)
	if not _shot("inbound", MIDDLE):
		return
	await _frames(18)
	if _committed() != LEFT:
		_fail("往返动画未停在起点")
		return
	_key(KEY_F)
	await _frames(15)
	var held := _committed()
	_key(KEY_D)
	await _frames(40)
	if not _shot("stopped", MIDDLE):
		return
	if _committed() != held:
		_fail("停止命名动画未保留两条轨道的当前值")
		return
	_key(KEY_M)
	await _frames(15)
	if not _shot("tween", Vector2(lerpf(held.x, RIGHT.x, 0.5), held.y)):
		return
	_key(KEY_N)
	await _frames(3)
	var settled := Vector2(RIGHT.x, held.y)
	if _committed() != settled:
		_fail("停止单属性动画未到达指定终点或改写了另一条轨道")
		return
	if not _click("preset"):
		return
	await _frames(15)
	if not _shot("preset-mid", settled, true, Vector2(0.4375, 0.5625)):
		return
	if _player.story._state.variables.preset_done:
		_fail("相对预设提前执行后续节点")
		return
	await _frames(18)
	if not _shot("preset-end", settled, false, Vector2(0.625, 0.375)):
		return
	var overrides: Dictionary = _player.story._state.page_properties.overrides
	if (not _player.story._state.variables.preset_done or overrides.get("x:" + _plan.echoId, ECHO.x) != ECHO.x
			or overrides.get("opacity:" + _plan.echoId, ECHO.y) != ECHO.y):
		_fail("相对预设未续接蓝图或覆盖了设计底值")


func _source(page: StagePage, identity: String) -> Audio.Source:
	if not is_instance_valid(page) or not is_instance_valid(page._audio_sources):
		return null
	return page._audio_sources._players.get(identity)


func _advances(source: Audio.Source, minimum: float, label: String) -> bool:
	var deadline := Time.get_ticks_msec() + 3000
	while is_instance_valid(source) and Time.get_ticks_msec() < deadline:
		if (source.stream is AudioStreamWAV and source.playing and not source.stream_paused
				and source.has_stream_playback() and source.get_playback_position() > minimum):
			return true
		await get_tree().process_frame
	_fail("WAV 实例未实际播放至 %.3f 秒：%s" % [minimum, label])
	return false


func _sample_audio(label: String) -> void:
	var sample := {}
	for identity: String in [_plan.mainId, _plan.peerId, _plan.relayId]:
		var source := _source(_hud if identity == _plan.relayId else _page, identity)
		if source != null:
			sample[identity] = {"instance": str(source.get_instance_id()), "asset": source.asset_id, "bus": source.mix_bus,
				"volume": source.volume_linear, "position": source.get_playback_position(), "paused": source.stream_paused}
	_sounds[label] = sample


func _audio_controls() -> void:
	var main := _source(_page, _plan.mainId)
	if not await _advances(main, 0.35, "自动播放"):
		return
	_key(KEY_B)
	_key(KEY_H)
	await _frames(2)
	var peer := _source(_page, _plan.peerId)
	var relay := _source(_hud, _plan.relayId)
	if not await _advances(peer, 0.1, "同素材对照"):
		return
	if not await _advances(relay, 0.1, "常驻音源"):
		return
	if _source(_page, _plan.relayId) != null:
		_fail("跨页命令在普通游戏页上重复创建了常驻音源")
		return
	_sample_audio("started")
	var problem: String = _player.story._state.write_menu_preference("soundVolume", 0.25)
	if not problem.is_empty():
		_fail(problem)
		return
	_key(KEY_P)
	_key(KEY_J)
	await _frames(3)
	if not is_instance_valid(main) or not is_instance_valid(peer) or not is_instance_valid(relay):
		_fail("暂停时销毁了正在使用的音源")
		return
	_sample_audio("paused")
	if not await _advances(peer, peer.get_playback_position() + 0.2, "暂停期间对照音源"):
		return
	_sample_audio("frozen")
	var previous := main.get_playback_position()
	var other := relay.get_playback_position()
	_key(KEY_U)
	_key(KEY_K)
	if not await _advances(main, previous + 0.05, "本页续播"):
		return
	if not await _advances(relay, other + 0.05, "常驻续播"):
		return
	_sample_audio("resumed")
	_key(KEY_R)
	await _frames(2)
	var restarted := _source(_page, _plan.mainId)
	if not await _advances(restarted, 0.02, "从头播放"):
		return
	_sample_audio("restarted")
	if is_instance_valid(main) or restarted.get_playback_position() >= previous * 0.75:
		_fail("重播未释放原播放器或未回到开头")
		return
	_key(KEY_S)
	_key(KEY_U)
	await _frames(4)
	_sample_audio("stopped")
	if is_instance_valid(restarted) or _source(_page, _plan.mainId) != null:
		_fail("停止后仍有播放器或继续命令重新启动了自动音源")
		return
	_key(KEY_O)
	await _frames(2)
	var replacement := _source(_page, _plan.mainId)
	if not await _advances(replacement, 0.03, "节点指定素材"):
		return
	_sample_audio("override")
	other = relay.get_playback_position()
	_player.story._state.variables["playback_asset"] = "override_tone"
	_key(KEY_Y)
	await _frames(2)
	var variable_override := _source(_page, _plan.peerId)
	if not is_instance_valid(variable_override) or variable_override == peer or variable_override.asset_id != "override_tone":
		_fail("动态音频变量未将对照播放器切换到 override_tone")
		return
	if not await _advances(variable_override, 0.03, "动态音频变量 override_tone"):
		return
	_player.story._state.variables["playback_asset"] = "dynamic_tone"
	_key(KEY_Y)
	await _frames(2)
	var dynamic_source := _source(_page, _plan.peerId)
	if not is_instance_valid(dynamic_source) or dynamic_source == variable_override or dynamic_source.asset_id != "dynamic_tone":
		_fail("动态音频变量未将同一对照播放器切换到 dynamic_tone")
		return
	if not await _advances(dynamic_source, 0.03, "动态音频变量 dynamic_tone"):
		return
	if not _click("close"):
		return
	await _frames(5)
	if (is_instance_valid(_page) or is_instance_valid(replacement) or is_instance_valid(peer)
			or is_instance_valid(dynamic_source)
			or _player.story._waiting != "line" or _player.story._node_id != "page_success"
			or _player.story._state.variables.last_attempt != "雾港七号"):
		_fail("关闭游戏页后仍有本页音源或未按按钮输出返回剧情")
		return
	_page = null
	if (not is_instance_valid(_hud) or not is_instance_valid(relay) or _player.stage._hud != _hud
			or not _player.stage.hud_active() or _source(_hud, _plan.relayId) != relay):
		_fail("关页后常驻画布或播放实例被替换")
		return
	if not await _advances(relay, other + 0.05, "关页后常驻续播"):
		return
	_sample_audio("returned")
	if not await _advances(_source(_player.stage._default_playback, _plan.dialogueId), 0.05, "返回默认对白"):
		return
	await _player._shutdown()
	if is_instance_valid(relay) or is_instance_valid(_hud) or is_instance_valid(_player._audio):
		_fail("退出后仍有常驻音源、画布或音频宿主")


func _run() -> void:
	var args := OS.get_cmdline_user_args()
	if args.size() != 1 or DisplayServer.get_name() == "headless":
		_fail("需要真实窗口和本次隔离工程的剧情文件")
		return
	_directory = args[0].replace("\\", "/").get_base_dir()
	var profile := _directory.get_base_dir().path_join("profile")
	if not ProjectSettings.globalize_path("user://").replace("\\", "/").begins_with(profile + "/"):
		_fail("试玩用户目录没有隔离")
		return
	_plan = JSON.parse_string(FileAccess.get_file_as_string(_directory.path_join("playback-plan.json")))
	_player = PlayerScene.instantiate()
	_player.story.failed.connect(_fail)
	root.add_child(_player)
	if _player._release == OS.has_feature("editor"):
		_fail("未使用预期的播放器入口")
		return
	if _player._release:
		for asset_id: String in ["override_tone", "dynamic_tone"]:
			var asset_path: String = _player._audio._paths.get(asset_id, "")
			if not asset_path.begins_with("res://") or not FileAccess.file_exists(asset_path):
				_fail("发行 PCK 未包含动态音频素材：" + asset_id)
				return
	root.size = WINDOW
	root.move_to_center()
	await _frames(5)
	if _player._release:
		if _player.story._waiting != "title":
			_fail("发布包未进入标题页")
			return
		_player.story.command("start")
		await _frames(5)
	_hud = _player.stage._hud
	if not _player.stage.hud_active() or _player.story._line.id != "before_page" or _source(_hud, _plan.relayId) != null:
		_fail("开场剧情、常驻画布或手动音源的初始状态错误")
		return
	if _player.story._state.hud_properties.overrides.get("x:" + _plan.hudRootId) != 0.1:
		_fail("常驻画布显示事件未执行")
		return
	var dialogue := _source(_player.stage._default_playback, _plan.dialogueId)
	if not await _advances(dialogue, 0.05, "默认对白自动播放"):
		return
	_key(KEY_ENTER)
	await _frames(3)
	if is_instance_valid(dialogue) or _player.stage._default_playback != null:
		_fail("离开默认对白后没有释放音源")
		return
	_page = _player.stage._game_page
	if _page == null or _page._local.pageId != _plan.pageId or _player.story._waiting != "gamePage" or _player.stage.hud_active():
		_fail("剧情未进入指定的普通游戏页或常驻画布仍可操作")
		return
	var main := _source(_page, _plan.mainId)
	if main == null or not main.playing:
		_fail("首次显示游戏页时未启动自动音源")
		return
	_sample_audio("auto")
	await _waits()
	if _failed:
		return
	await _motion()
	if _failed:
		return
	await _audio_controls()
	if _failed:
		return
	var report := FileAccess.open(_directory.path_join("playback-report.json"), FileAccess.WRITE)
	report.store_string(JSON.stringify({"pictures": _pictures, "sounds": _sounds, "release": _player._release}, "", false, true))
	report.close()
