extends SceneTree

const PlayerScene = preload("res://main.tscn")
const StagePage = preload("res://stage_page.gd")
const GamePage = preload("res://stage_game_page.gd")
const Hud = preload("res://stage_hud.gd")
const UiVideo = preload("res://stage_ui_video.gd")
const WINDOW := Vector2i(1280, 720)

var _player: Node
var _plan: Dictionary
var _directory := ""
var _failed := false


func _initialize() -> void:
	_run.call_deferred()


func _fail(message: String) -> void:
	if not _failed:
		_failed = true
		push_error("界面视频验收失败：" + message)
		quit(1)


func _key(code: Key) -> void:
	for down: bool in [true, false]:
		var event := InputEventKey.new()
		event.keycode = code
		event.pressed = down
		root.push_input(event, true)


func _frames(count: int, shot := "") -> void:
	for tick in range(count):
		await process_frame
	await RenderingServer.frame_post_draw
	if shot.is_empty() or _failed:
		return
	var screen := DisplayServer.screen_get_usable_rect(root.current_screen)
	if not root.visible or root.mode == Window.MODE_MINIMIZED or not screen.intersects(Rect2i(root.position, root.size)):
		_fail("窗口不可见：" + shot)
		return
	var image := root.get_texture().get_image()
	if image == null or image.get_size() != WINDOW or image.save_png(_directory.path_join(shot + ".png")) != OK:
		_fail("窗口截图失败：" + shot)


func _view(page: GamePage, fit: String) -> UiVideo:
	for video in page._videos:
		if video._layer.style.imageFit == fit:
			return video
	return null


func _decoder(view: UiVideo) -> WeakRef:
	return weakref(view._video)


func _source(view: UiVideo) -> WeakRef:
	return weakref(view._video._source)


func _on_first_frame(view: UiVideo) -> bool:
	return view != null and view._video != null and not view.is_processing() and view._elapsed == 0.0


func _uses_decoder(view: UiVideo, decoder: WeakRef) -> bool:
	return view._video != null and view._video == decoder.get_ref()


func _media_ready(page: StagePage) -> bool:
	var state = _player.story._state
	var channel = state.hud_properties if page == _player.stage._hud else state.page_properties
	return (page._media_channel == channel and state.hud_properties != state.page_properties
			and state.hud_properties.media_commands.is_empty() and state.page_properties.media_commands.is_empty())


func _press(page: StagePage, controls: Dictionary, action: String) -> bool:
	var label := "%s · %s" % [controls.name, action]
	if not is_instance_valid(page) or not page.is_visible_in_tree():
		_fail("控制页已关闭：" + label)
		return false
	var button: Button = page._inputs.get(controls.buttons[action], {}).get("button")
	if button == null or button.disabled or not button.is_visible_in_tree():
		_fail("控制按钮不可用：" + label)
		return false
	var center := button.get_global_transform_with_canvas() * (button.size * 0.5)
	var motion := InputEventMouseMotion.new()
	motion.position = center
	motion.global_position = center
	root.push_input(motion, true)
	if root.gui_get_hovered_control() != button:
		_fail("鼠标未命中控制按钮：" + label)
		return false
	for down: bool in [true, false]:
		var event := InputEventMouseButton.new()
		event.position = center
		event.global_position = center
		event.button_index = MOUSE_BUTTON_LEFT
		event.button_mask = MOUSE_BUTTON_MASK_LEFT if down else 0
		event.pressed = down
		root.push_input(event, true)
	await _frames(3)
	if action not in ["start", "return"] and (not is_instance_valid(page) or not _media_ready(page)):
		_fail("视频控制后页面退出、媒体队列串页或有未消费指令：" + label)
	return not _failed


func _system_video(page: StagePage, component_id: String) -> UiVideo:
	for view in page._videos:
		if view._layer.id == component_id:
			return view
	return null


func _events(controls: Dictionary, ended := 0, failed := 0) -> bool:
	var values: Dictionary = _player.story._state.variables
	var prefix: String = controls.scope + "_"
	if values[prefix + "loop_event"] or values[prefix + "ended_count"] != ended or values[prefix + "failed_count"] != failed:
		return false
	if failed > 0:
		if (values[prefix + "failed_asset"] != controls.assetId or values[prefix + "failed_known"]
				or values[prefix + "failed_duration"] != 0 or values[prefix + "failed_position"] != 0
				or not values[prefix + "failed_error"].contains(controls.assetId)):
			return false
	if ended > 0:
		var duration: float = values[prefix + "ended_duration"]
		if (values[prefix + "ended_asset"] != controls.assetId or not values[prefix + "ended_known"]
				or absf(duration - 3.0) > 0.1 or values[prefix + "ended_position"] != duration or values[prefix + "ended_error"] != ""):
			return false
	return true


func _system_playback(page: StagePage, controls: Dictionary, target: UiVideo, mirror: UiVideo) -> void:
	var label: String = controls.name + " · "
	var decoder := _decoder(target)
	var other := _decoder(mirror)
	await _frames(30)
	var frozen := target._elapsed
	if not await _press(page, controls, "pause"):
		return
	var previous := mirror._elapsed
	_key(KEY_F6)
	await _frames(5)
	if not paused or mirror._elapsed != previous or target._elapsed != frozen:
		_fail(label + "宿主暂停没有冻结两个视频")
		return
	_key(KEY_F6)
	await _frames(30, controls.scope + "_paused")
	if paused or target.is_processing() or target._elapsed != frozen or frozen < 1.0 or not _uses_decoder(target, decoder):
		_fail(label + "宿主恢复后蓝图暂停失效或丢失原解码器")
		return
	if not _uses_decoder(mirror, other) or mirror._elapsed <= previous or mirror._elapsed >= mirror._duration:
		_fail(label + "暂停目标连带影响了循环对照")
		return
	var frame := mirror._video._frame
	if not await _press(page, controls, "resume"):
		return
	await _frames(22, controls.scope + "_resumed")
	if not _uses_decoder(target, decoder) or not target.is_processing() or target._elapsed <= frozen:
		_fail(label + "继续播放没有沿用暂停位置")
		return
	if not _uses_decoder(mirror, other) or mirror._elapsed <= mirror._duration or mirror._video._frame >= frame or not _events(controls):
		_fail(label + "循环对照未回绕到开头或误发终态事件")
		return
	if not await _press(page, controls, "restart"):
		return
	await _frames(2, controls.scope + "_restarted")
	if decoder.get_ref() != null or target._video == null or target._elapsed <= 0.0 or target._elapsed > 0.25:
		_fail(label + "从头重播没有释放旧解码器并回到首段")
		return
	decoder = _decoder(target)
	if not await _press(page, controls, "stop"):
		return
	if not await _press(page, controls, "resume"):
		return
	await _frames(2, controls.scope + "_stopped")
	if (decoder.get_ref() != null or target._video != null or target.is_processing() or target._elapsed != 0.0
			or target.texture == null or not _uses_decoder(mirror, other) or not _events(controls)):
		_fail(label + "停止没有复位到封面、被继续唤醒或误发事件")
		return
	if not await _press(page, controls, "play"):
		return
	if target._video == null or not target.is_processing() or target._elapsed <= 0.0 or target._elapsed > 0.2:
		_fail(label + "停止后播放未从头开始")


func _system_feedback(page: StagePage, controls: Dictionary, target: UiVideo) -> void:
	var label: String = controls.name + " · "
	var source := _source(target)
	if not await _press(page, controls, "stop"):
		return
	if source.get_ref() != null or not _events(controls):
		_fail(label + "停止后没有释放独占的视频来源或误发事件")
		return
	var media: Dictionary = page._assets._entries[controls.assetId]
	var path: String = media.path
	media.path = path + ".missing"
	var clicked := await _press(page, controls, "play")
	media.path = path
	if not clicked:
		return
	await _frames(4, controls.scope + "_failed")
	if target._video != null or target.is_processing() or target.texture == null or not _events(controls, 0, 1):
		_fail(label + "缺失视频没有只回调一次失败快照并显示封面：" + str(_player.story._state.variables))
		return
	if not await _press(page, controls, "play"):
		return
	await _frames(2, controls.scope + "_recovered")
	if target._video == null or target._elapsed <= 0.0 or not target.is_processing() or not _events(controls, 0, 1):
		_fail(label + "修复来源后未重新播放或提前触发完成事件")
		return
	var decoder := _decoder(target)
	await _frames(96, controls.scope + "_ended")
	if (not is_instance_valid(page) or not page.is_visible_in_tree() or decoder.get_ref() != null or target._video != null
			or target.is_processing() or target.texture == null or not _events(controls, 1, 1)):
		_fail(label + "完成后没有释放播放器、恢复封面或正确保留两次事件快照：" + str(_player.story._state.variables))
		return
	if not await _press(page, controls, "play"):
		return
	if target._video == null or target._elapsed <= 0.0 or target._elapsed > 0.2 or not _events(controls, 1, 1):
		_fail(label + "结束后不能重新播放或重复触发事件")


func _system_controls(page: StagePage, controls: Dictionary) -> void:
	if page == null or not page.is_visible_in_tree() or page._videos.size() != 2:
		_fail(controls.name + "没有显示两个视频控件")
		return
	await _frames(6, controls.scope + "_start")
	var target := _system_video(page, controls.componentId)
	var mirror := _system_video(page, controls.mirrorId)
	if target == null or mirror == null or target._layer.loop or not mirror._layer.loop or not _events(controls):
		_fail(controls.name + "受控视频或循环对照初始化错误")
		return
	for view in page._videos:
		if (not view.is_visible_in_tree() or view._video == null or not view.is_processing() or view._elapsed <= 0.0
				or view.texture == null or view.mouse_filter != Control.MOUSE_FILTER_IGNORE):
			_fail(controls.name + "视频未自动播放或拦截了鼠标")
			return
	await _system_playback(page, controls, target, mirror)
	if _failed:
		return
	await _system_feedback(page, controls, target)
	if _failed:
		return
	var values: Dictionary = _player.story._state.variables
	if not mirror.is_processing() or not page.find_children("*", "AudioStreamPlayer", true, false).is_empty():
		_fail(controls.name + "循环视频停止或静音视频创建了音轨播放器")
	elif controls.scope != "ending" and (values.movie_ended or values.movie_failed or values.loop_ended or values.last_attempt != "旧口令"):
		_fail(controls.name + "视频事件串入普通游戏页：" + str(values))


func _playback(page: GamePage) -> void:
	var left := _view(page, "stretch")
	var center := _view(page, "contain")
	var right := _view(page, "cover")
	if left == null or center == null or right == null:
		_fail("缺少三种缩放的视频控件")
		return
	for view in page._videos:
		if view._video == null or view.texture == null or not view.is_processing() or view.mouse_filter != Control.MOUSE_FILTER_IGNORE:
			_fail("视频没有自动播放，或会拦截鼠标")
			return
	if left._video._source != right._video._source or left.texture == right.texture:
		_fail("同一个视频应共用媒体来源，但独立更新画面")
		return
	var shared := _source(left)
	var first := _decoder(left)
	var one_shot := _decoder(center)
	if not page._context.write_parameter.call("movie_asset", "signal_once"):
		_fail("未能切换动态视频素材参数")
		return
	await _frames(3, "dynamic")
	if left._layer.assetId != "signal_once" or left._video == null or left._elapsed > 0.3:
		_fail("动态视频素材没有从头换源：" + str(left._layer.assetId) + " 位置" + str(left._elapsed))
		return
	first = _decoder(left)
	await _frames(33)
	var elapsed := left._elapsed
	_key(KEY_F6)
	await _frames(36, "paused")
	if not paused or left._elapsed != elapsed or left._video != first.get_ref():
		_fail("暂停没有冻结原画面和播放位置")
		return
	_key(KEY_F6)
	await _frames(2)
	if paused or left._elapsed <= elapsed:
		_fail("解除暂停没有续播")
		return
	elapsed = right._elapsed
	var left_elapsed_before_hide := left._elapsed
	_player.stage.set_ui_waiting(true)
	await _frames(5)
	if paused or right._elapsed != elapsed or right.is_processing():
		_fail("界面等待期间底层视频仍在播放")
		return
	_player.stage.set_ui_waiting(false)
	if not page._context.write_parameter.call("show_screen", false):
		_fail("未能切换对象显示参数")
		return
	await _frames(3, "hidden")
	if left.is_visible_in_tree() or left.is_processing() or left.texture != null or first.get_ref() != null or right._elapsed <= elapsed:
		_fail("隐藏对象没有释放播放实例，或误停了其他实例")
		return
	if not page._context.write_parameter.call("show_screen", true) or not page._context.write_parameter.call("screen_width", 0.125):
		_fail("未能重新显示对象或修改宽度")
		return
	await _frames(3, "resized")
	if left._video == null or left._elapsed <= left_elapsed_before_hide or right.size != Vector2(160, 180) or right._elapsed <= elapsed:
		_fail("重新显示没有续播，或布局变化重置了其他控件")
		return
	if not page._context.write_parameter.call("screen_width", 0.25):
		_fail("未能还原画面宽度")
		return
	await _frames(30, "continued")
	await _frames(30, "ended")
	if center.is_processing() or center.texture == null or one_shot.get_ref() != null or right._video == null:
		_fail("单次播放结束状态错误 仍处理%s 封面%s 解码器%s 当前实例%s 右侧循环%s" % [center.is_processing(), center.texture, one_shot.get_ref(), center._video, right._video])
		return
	var values: Dictionary = _player.story._state.variables
	if (values.movie_ended != 1 or values.movie_failed != 0 or values.loop_ended or values.movie_asset != "signal_once"
			or not values.movie_known or absf(values.movie_duration - 3.0) > 0.1
			or values.movie_position != values.movie_duration or values.movie_error != ""):
		_fail("单次播放的结束次数或事件快照不正确：" + str(values))
		return
	if not page.find_children("*", "AudioStreamPlayer", true, false).is_empty():
		_fail("静音视频控件不应创建音轨播放器")
		return
	page.hide()
	await _frames(2)
	if shared.get_ref() != null or page._videos.any(func(view: UiVideo): return view.is_processing() or view.texture != null):
		_fail("整页隐藏后仍保留视频来源或纹理")
		return
	page.show()
	await _frames(3, "reopened")
	if center._video != null or center.is_processing() or values.movie_ended != 1:
		_fail("显隐切换重播了已结束的视频或重复发出事件")


func _controls(page: GamePage) -> void:
	var center := _view(page, "contain")
	var right := _view(page, "cover")
	var values: Dictionary = _player.story._state.variables
	_key(KEY_Y)
	await _frames(35)
	var elapsed := center._elapsed
	var other := right._elapsed
	var decoder := _decoder(center)
	_key(KEY_P)
	await _frames(35, "author_paused")
	if center.is_processing() or center._elapsed != elapsed or elapsed < 1.0 or right._elapsed <= other:
		_fail("从结束重播或作者暂停没有只作用于目标视频")
		return
	_player.stage.set_ui_waiting(true)
	await _frames(2)
	_player.stage.set_ui_waiting(false)
	await _frames(2)
	if center.is_processing() or center._elapsed != elapsed:
		_fail("解除宿主暂停覆盖了作者暂停")
		return
	_key(KEY_Y)
	await _frames(3)
	if not _uses_decoder(center, decoder) or center._elapsed <= elapsed:
		_fail("默认播放没有继续暂停位置")
		return
	_key(KEY_X)
	await _frames(3)
	if not _player.stage.ui_waiting() or not _uses_decoder(center, decoder):
		_fail("等待中的蓝图提前提交了停止指令")
		return
	_key(KEY_ESCAPE)
	await _frames(3)
	if _player.stage.ui_waiting() or not _uses_decoder(center, decoder) or not center.is_processing():
		_fail("取消等待后没有保留原播放器")
		return
	_key(KEY_R)
	await _frames(3, "restarted")
	if decoder.get_ref() != null or center._elapsed <= 0.0 or center._elapsed > 0.2:
		_fail("重新开始未释放旧播放器或未回到开头 旧播放器%s 位置%s" % [decoder.get_ref(), center._elapsed])
		return
	_key(KEY_T)
	await _frames(3)
	if not _on_first_frame(center):
		_fail("同一事件中的停止、播放、暂停没有按执行线顺序生效")
		return
	_key(KEY_U)
	await _frames(3)
	if center._elapsed <= 0.0:
		_fail("关闭暂停开关没有恢复播放")
		return
	_key(KEY_S)
	_key(KEY_U)
	await _frames(3, "stopped")
	if center._video != null or center._elapsed != 0.0 or center.is_processing() or values.movie_ended != 1 or values.movie_failed != 0:
		_fail("停止后恢复了播放或发出了终态事件")


func _failure(page: GamePage) -> void:
	var center := _view(page, "contain")
	var values: Dictionary = _player.story._state.variables
	if not page._context.write_parameter.call("movie_asset", "signal"):
		_fail("未能隔离动态视频素材与失败注入素材")
		return
	await _frames(3)
	var media: Dictionary = page._assets._entries.signal_once
	var path: String = media.path
	page._assets._videos.erase("signal_once")
	media.path = path + ".missing"
	_key(KEY_Y)
	_key(KEY_S)
	await _frames(3)
	if values.movie_failed != 0 or values.movie_ended != 1:
		_fail("停止后仍然收到旧请求的失败事件")
		return
	_key(KEY_Y)
	await _frames(5, "failed")
	media.path = path
	if (values.movie_failed != 1 or values.movie_ended != 1 or values.movie_asset != "signal_once" or values.movie_known
			or values.movie_duration != 0 or values.movie_position != 0 or not values.movie_error.contains("signal_once")
			or center._video != null or center.is_processing() or center.texture == null):
		_fail("视频丢失没有只报告一次准确的失败快照并显示封面：" + str(values))
		return
	var width := int(media.video.width)
	media.video.width = width + 1
	_key(KEY_Y)
	await _frames(3)
	media.video.width = width
	if (values.movie_failed != 2 or values.movie_ended != 1 or not values.movie_known
			or absf(values.movie_duration - 3.0) > 0.1 or values.movie_position != 0 or center._video != null):
		_fail("首帧尺寸不符时没有报告带时长的解码失败快照")
		return
	_key(KEY_Y)
	await _frames(3, "recovered")
	if center._video == null or not center.is_processing() or values.movie_failed != 2:
		_fail("修复视频后播放没有重新加载来源")


func _close_pending() -> void:
	_key(KEY_BACKSPACE)
	await _frames(3)
	var restored: GamePage = _player.stage._game_page
	if restored == null or _player.story._waiting != "gamePage":
		_fail("回退没有打开新的游戏页实例")
		return
	var failures := int(_player.story._state.variables.movie_failed)
	var media: Dictionary = restored._assets._entries.signal_once
	var path: String = media.path
	_key(KEY_S)
	media.path = path + ".missing"
	_key(KEY_Y)
	media.path = path
	if _view(restored, "contain")._pending.is_empty():
		_fail("新页面没有接收播放指令")
		return
	_key(KEY_ESCAPE)
	await _frames(4)
	if is_instance_valid(restored) or _player.story._node_id != "page_cancel" or _player.story._state.variables.movie_failed != failures:
		_fail("取消页面后仍收到旧实例的播放失败反馈")


func _passive(page: GamePage) -> void:
	var data: Dictionary = _player.story._current_page().duplicate(true)
	data.pageId = "passive"
	data.opening = {"input": "none"}
	for layer: Dictionary in data.layers:
		if layer.has("posterId"):
			layer.assetId = "unavailable"
	var passive := GamePage.new(page._style, page._assets, page.size, data, Callable())
	var reports: Array[String] = []
	passive.feedback.connect(func(message: String): reports.append(message))
	root.add_child(passive)
	await _frames(5)
	var playing := _view(passive, "stretch")
	var broken := _view(passive, "contain")
	if not passive._paused or playing._elapsed <= 0.0:
		_fail("禁用页面输入不应暂停视频")
	elif reports.size() != 1 or not reports[0].contains("视频") or broken.is_processing() or broken.texture == null:
		_fail("来源损坏时应只提示一次并显示封面")
	passive.queue_free()
	await _frames(2)


func _start_game() -> void:
	var title: StagePage = _player.stage._game_menu._title
	if _player.story._waiting != "title" or _player.stage.hud_visible():
		_fail("未从标题页启动或提前显示了常驻画布")
		return
	await _system_controls(title, _plan.title)
	if _failed:
		return
	if not _events(_plan.hud) or not _events(_plan.ending) or _player.story._waiting != "title":
		_fail("标题视频操作触发了常驻画布或结束页回调，或提前进入剧情")
		return
	var target := _system_video(title, _plan.title.componentId)
	var decoder := _decoder(target)
	var source := _source(target)
	if not await _press(title, _plan.title, "start"):
		return
	if is_instance_valid(title) or _player.stage._game_menu._title != null or decoder.get_ref() != null or source.get_ref() != null:
		_fail("开始游戏后标题页或正在播放的标题视频没有释放")
	elif _player.story._waiting != "line" or _player.story._line.id != "before_page" or not _events(_plan.title) or not _events(_plan.hud):
		_fail("标题退场后未进入第一句或上一局事件进入新游戏")


func _pause_hud(hud: Hud) -> void:
	if hud == null or not _player.stage.hud_active() or not hud.missing.is_empty():
		_fail("常驻画布不可操作或误报视频素材缺失")
		return
	await _system_controls(hud, _plan.hud)
	if _failed:
		return
	if _player.story._waiting != "line" or _player.story._line.id != "before_page" or not _events(_plan.title):
		_fail("常驻视频操作推进了剧情或触发了已关闭的标题页事件")
		return
	var target := _system_video(hud, _plan.hud.componentId)
	var mirror := _system_video(hud, _plan.hud.mirrorId)
	await _frames(32)
	if not await _press(hud, _plan.hud, "pause"):
		return
	var frozen := target._elapsed
	var previous := mirror._elapsed
	var source := _source(target)
	var other := _source(mirror)
	_key(KEY_F8)
	await _frames(5)
	if (_player.stage.hud_visible() or source.get_ref() != null or other.get_ref() != null
			or hud._videos.any(func(view: UiVideo): return view.is_processing() or view.texture != null)):
		_fail("切换纯净模式没有隐藏常驻画布并释放视频")
		return
	_key(KEY_F8)
	await _frames(4, "hud_restored")
	if (not _player.stage.hud_active() or not is_instance_valid(target) or target._video == null or target.is_processing()
			or target._elapsed != frozen or frozen < 1.0 or not mirror.is_processing() or mirror._elapsed <= previous or not _events(_plan.hud, 1, 1)):
		_fail("恢复常驻画布后没有保留暂停帧、独立循环和回调快照")


func _ordinary_page() -> void:
	_key(KEY_ENTER)
	await _frames(3, "start")
	var page: GamePage = _player.stage._game_page
	if page == null or page._local.pageId != _plan.pageId or _player.story._waiting != "gamePage" or page._videos.size() != 3:
		_fail("剧情未进入带三个视频控件的普通游戏页")
		return
	if _player.stage.hud_active() or not _media_ready(page) or not _events(_plan.hud, 1, 1) or not _events(_plan.title):
		_fail("打开普通页后常驻按钮仍可操作、首帧指令未消费或媒体事件串页")
		return
	var center := _view(page, "contain")
	if not _on_first_frame(center):
		_fail("页面显示事件没有在视频推进前暂停首帧")
		return
	_key(KEY_U)
	await _frames(1)
	await _playback(page)
	if _failed:
		return
	await _passive(page)
	if _failed:
		return
	await _controls(page)
	if _failed:
		return
	await _failure(page)
	if _failed:
		return
	var source := _source(_view(page, "stretch"))
	_key(KEY_A)
	await _frames(96)
	if is_instance_valid(page) or source.get_ref() != null or _player.stage._game_page != null or _player.story._waiting != "line":
		_fail("关闭返回剧情后仍有页面或视频资源残留")
		return
	var values: Dictionary = _player.story._state.variables
	if (values.movie_ended != 2 or values.movie_failed != 2 or values.loop_ended or values.last_attempt != "已放映"
			or values.movie_error != "" or _player.story._node_id != "page_success"):
		_fail("重试结束事件没有按蓝图关闭页面、提交输出并回到成功分支：" + str(values))


func _return_to_hud(hud: Hud, target: UiVideo, frozen: float) -> void:
	if (not is_instance_valid(hud) or _player.stage._hud != hud or not _player.stage.hud_active() or not is_instance_valid(target)
			or target._video == null or target._elapsed != frozen or target.is_processing() or not _events(_plan.hud, 1, 1) or not _events(_plan.title)):
		_fail("普通页操作改变了常驻视频的暂停位置或触发了其他页面的事件")
		return
	var decoder := _decoder(target)
	if not await _press(hud, _plan.hud, "resume"):
		return
	await _frames(30, "hud_continued")
	if not _uses_decoder(target, decoder) or target._elapsed <= frozen or not _events(_plan.hud, 1, 1):
		_fail("关页后常驻视频没有从原位置继续播放")
		return
	await _frames(36, "hud_returned")
	var values: Dictionary = _player.story._state.variables
	if target._video != null or target.is_processing() or not _events(_plan.hud, 2, 1) or not _events(_plan.title):
		_fail("关页后常驻视频完成回调丢失、重复或串页：" + str(values))
	elif (_player.story._waiting != "line" or _player.story._node_id != "page_success" or values.last_attempt != "已放映"
			or values.movie_ended != 2 or values.movie_failed != 2 or values.loop_ended or values.movie_asset != "signal_once"):
		_fail("常驻视频事件改变了普通页的输出、完成次数或剧情分支：" + str(values))


func _returned_title() -> void:
	var menu = _player.stage._game_menu
	var title: StagePage = menu._title
	if (_player.story._waiting != "title" or menu.reading_menu() != "title" or _player.stage.hud_visible()
			or title == null or title._local.pageId != _plan.title.pageId or not _media_ready(title)
			or not _events(_plan.title) or not _events(_plan.hud) or not _events(_plan.ending)):
		_fail("返回标题后页面、媒体队列或视频事件计数没有复位")
		return
	var target := _system_video(title, _plan.title.componentId)
	var mirror := _system_video(title, _plan.title.mirrorId)
	if (title._videos.size() != 2 or target == null or mirror == null or target._video == null or not target.is_processing()
			or target._layer.assetId != _plan.title.assetId or target._elapsed > 0.25 or not mirror.is_processing()):
		_fail("返回标题后没有从头播放标题视频和循环对照")
		return
	var frozen := target._elapsed
	if not await _press(title, _plan.title, "pause"):
		return
	await _frames(33, "title_returned")
	if target.is_processing() or target._elapsed != frozen or mirror._elapsed <= 1.0 or not _events(_plan.title):
		_fail("返回标题后暂停指令没有只作用于新的标题视频")
		return
	if not await _press(title, _plan.title, "resume"):
		return
	await _frames(94, "title_returned_ended")
	if (target._video != null or not mirror.is_processing() or not _events(_plan.title, 1) or not _events(_plan.ending)
			or not _events(_plan.hud) or menu.reading_menu() != "title"):
		_fail("返回标题后完成事件丢失、重复或串入其他页面：" + str(_player.story._state.variables))
		return
	var defaults: Dictionary = _player.story._book.variables
	for variable_id: String in defaults:
		if variable_id.begins_with(_plan.ending.scope + "_") and _player.story._state.variables[variable_id] != defaults[variable_id]:
			_fail("返回标题后仍有结束页事件快照：" + variable_id)
			return


func _ending_page() -> void:
	var previous: Dictionary = _player.story._state.variables.duplicate()
	_key(KEY_ENTER)
	await _frames(3)
	var menu = _player.stage._game_menu
	var ending: StagePage = menu._title
	if (_player.story._waiting != "end" or menu.reading_menu() != "ending" or _player.stage.hud_visible()
			or ending == null or ending._local.pageId != _plan.ending.pageId or not _media_ready(ending)):
		_fail("取消分支的末句推进后没有进入结束页或媒体通道绑定错误")
		return
	await _system_controls(ending, _plan.ending)
	if _failed:
		return
	for variable_id: String in previous:
		if not variable_id.begins_with(_plan.ending.scope + "_") and previous[variable_id] != _player.story._state.variables[variable_id]:
			_fail("结束页视频改写了其他页面的参数：" + variable_id)
			return
	var target := _system_video(ending, _plan.ending.componentId)
	var decoder := _decoder(target)
	var source := _source(target)
	var other := _decoder(_system_video(ending, _plan.ending.mirrorId))
	if not await _press(ending, _plan.ending, "return"):
		return
	if is_instance_valid(ending) or decoder.get_ref() != null or other.get_ref() != null or source.get_ref() != null:
		_fail("返回标题后结束页、解码器或结束页独占视频来源未释放")
		return
	await _returned_title()


func _run() -> void:
	var args := OS.get_cmdline_user_args()
	if args.size() != 1 or DisplayServer.get_name() == "headless":
		_fail("需要真实窗口和本次隔离工程的剧情文件")
		return
	_directory = args[0].replace("\\", "/").get_base_dir()
	var profile := OS.get_environment("APPDATA").replace("\\", "/")
	var user_dir := ProjectSettings.globalize_path("user://").replace("\\", "/")
	if profile != _directory.get_base_dir().path_join("profile") or not user_dir.begins_with(profile + "/"):
		_fail("用户目录没有隔离")
		return
	_plan = JSON.parse_string(FileAccess.get_file_as_string(_directory.path_join("video-controls.json")))
	_player = PlayerScene.instantiate()
	_player.story.failed.connect(_fail)
	root.add_child(_player)
	root.size = WINDOW
	root.move_to_center()
	await _frames(4)
	await _start_game()
	if _failed:
		return
	var hud: Hud = _player.stage._hud
	await _pause_hud(hud)
	if _failed:
		return
	var target := _system_video(hud, _plan.hud.componentId)
	var frozen := target._elapsed
	await _ordinary_page()
	if _failed:
		return
	await _return_to_hud(hud, target, frozen)
	if _failed:
		return
	await _close_pending()
	if _failed:
		return
	await _ending_page()
	if _failed:
		return
	print("VNS_UI_PAGE_VIDEO_ACCEPTED")
	_player.stage.command.emit("stop")
