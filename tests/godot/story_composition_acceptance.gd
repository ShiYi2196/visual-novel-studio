extends SceneTree

const PlayerScene = preload("res://main.tscn")
const Clip = preload("res://audio_clip.gd")
const KEYS := {"advance": KEY_SPACE, "pause": KEY_F6, "resume": KEY_F6, "save": KEY_F2, "load": KEY_F3, "back": KEY_BACKSPACE}

var _player: Node
var _plan: Dictionary
var _last := {}
var _background: Image
var _card_ids := {}
var _clip_ids := {}
var _started: Array[String] = []
var _errors: Array[String] = []
var _moment := "启动"


func _initialize() -> void:
	_run.call_deferred()


func _check(ok: bool, message: String) -> void:
	if not ok:
		_errors.append(_moment + "：" + message)
		push_error(_errors.back())


func _compare(label: String, actual: Dictionary, expected: Dictionary) -> void:
	for field in expected:
		var value: Variant = actual.get(field)
		var matches: bool = value == expected[field]
		if expected[field] is float or expected[field] is int:
			matches = (value is float or value is int) and absf(float(value) - float(expected[field])) < 0.00001
		_check(matches, "%s.%s 期望 %s，实际 %s" % [label, field, expected[field], value])


func _key(action: String) -> void:
	if action == "seek":
		var book: Dictionary = _plan.seekBook
		book.assets = _player.story._book.assets
		_last = {}
		_player.story.setup(book, _player.stage, _player._audio)
		return
	for down in [true, false]:
		var event := InputEventKey.new()
		event.keycode = KEYS[action]
		event.pressed = down
		root.push_input(event, true)


func _source_started(source: Node) -> void:
	if source is Clip:
		_started.append(source.instance_id)
	else:
		_check(false, "意外启动了非片段音源：" + str(source))


func _players() -> Dictionary:
	var players := {}
	for child in _player._audio.get_children():
		if child is Clip and not child.is_queued_for_deletion():
			_check(not players.has(child.instance_id), "同一局部音频标识持有多个播放器：" + child.instance_id)
			players[child.instance_id] = child
	return players


func _await_playback() -> void:
	var players := _players()
	var positions := {}
	for identifier in players:
		var source: Clip = players[identifier]
		positions[identifier] = maxf(source.position, source.get_playback_position())
	var deadline := Time.get_ticks_msec() + 2000
	while not positions.is_empty() and Time.get_ticks_msec() < deadline:
		await process_frame
		for identifier in positions.keys():
			var source: Clip = players[identifier]
			if is_instance_valid(source) and source.playing and source.get_playback_position() > positions[identifier]:
				positions.erase(identifier)
	_check(not players.is_empty() and positions.is_empty(), "WAV 播放头未实际前进：" + str(positions))


func _audio() -> Dictionary:
	var audio: Dictionary = _player._audio.snapshot()
	var clips: Dictionary = audio.get("clips", {})
	var players := _players()
	_check(audio.size() == int(not clips.is_empty()), "出现意外音频通道：" + str(audio.keys()))
	_check(players.size() == clips.size() and clips.has_all(players.keys()), "实际播放器与音频快照的实例不符")
	for identifier in players:
		var source: Clip = players[identifier]
		_check(source.stream is AudioStreamWAV and source.has_stream_playback(), "缺少 WAV 播放实例：" + identifier)
		_check(source.stream_paused == paused and (paused or source.playing), "片段播放状态与窗口暂停状态不符：" + identifier)
		if clips.has(identifier):
			clips[identifier].merge({"playing": source.playing, "paused": source.stream_paused, "gain": source.volume_linear,
				"startPosition": source.position, "position": source.get_playback_position()})
	return clips


func _sprite(sprite: TextureRect, canvas: Vector2, asset_id: String) -> Dictionary:
	if sprite == null or not sprite.is_visible_in_tree() or sprite.texture == null:
		_check(false, "缺少可见的舞台图片：" + asset_id)
		return {}
	_check(sprite.texture == _player.stage._assets.image(asset_id), "舞台图片素材不符：" + asset_id)
	var anchor := (sprite.position + sprite.pivot_offset) / canvas
	var extent := sprite.size * sprite.scale / canvas
	return {"assetId": asset_id, "x": anchor.x, "y": anchor.y, "scale": sprite.scale.x, "scaleY": sprite.scale.y,
		"rotation": sprite.rotation_degrees, "opacity": sprite.modulate.a, "width": extent.x, "height": extent.y}


func _sample() -> Dictionary:
	var stage = _player.stage
	var world = stage._world
	var actors := {}
	for identifier in world._portraits:
		actors[identifier] = _sprite(world._portraits[identifier]._front, world.size, _plan.portraits.get(identifier, ""))
	var visuals = stage._visuals
	var cards := {}
	for identifier in visuals._roots:
		var sprite = visuals._roots[identifier]
		cards[identifier] = _sprite(sprite, visuals.size, sprite.object.get("assetId", ""))
	_check(world._cast.get_child_count() == actors.size() and visuals.get_child_count() == cards.size(), "存在未登记的立绘或道具图层")
	var body: RichTextLabel = stage._dialogue._body
	return {"nodeId": _last.get("nodeId"), "lineId": _last.get("lineId"), "paused": paused, "actors": actors, "cards": cards,
		"text": body.text if body.is_visible_in_tree() and stage.text_complete() else "", "clips": _audio(), "started": _started.duplicate()}


func _bind(label: String, expected: Dictionary, actual: Dictionary, bindings: Dictionary) -> void:
	_check(actual.size() == expected.size(), "%s数量错误，期望 %s，实际 %s" % [label, expected.keys(), actual.keys()])
	for previous in bindings.keys():
		if not expected.has(previous):
			bindings.erase(previous)
	var fresh := actual.keys().filter(func(identifier): return not bindings.values().has(identifier))
	for invocation in expected:
		if not bindings.has(invocation) and fresh.size() == 1:
			bindings[invocation] = fresh.pop_back()
		var identifier: String = bindings.get(invocation, "")
		_check(not identifier.is_empty() and actual.has(identifier), "%s实例丢失或被其他调用复用：%s / %s" % [label, invocation, bindings])


func _verify(actual: Dictionary, step: Dictionary) -> void:
	_compare("窗口", actual, {"nodeId": _plan.nodeId, "lineId": step.lineId, "text": _plan.lines[step.lineId], "paused": step.get("paused", false)})
	_check(not _player.is_processing(), "自动剧情时钟仍在运行")
	_check(_player.stage._missing.is_empty() and _player.stage._visual_missing.is_empty(), "舞台素材缺失")
	_check(actual.actors.size() == step.actors.size() and actual.actors.has_all(step.actors.keys()), "立绘实例不符：" + str(actual.actors.keys()))
	for identifier in step.actors:
		var pose: Dictionary = step.actors[identifier]
		_compare("立绘 " + identifier, actual.actors.get(identifier, {}), pose.merged({"scaleY": pose.scale}))
	_bind("画片", step.cards, actual.cards, _card_ids)
	for invocation in step.cards:
		var card: Dictionary = actual.cards.get(_card_ids.get(invocation, ""), {})
		_compare("画片 " + invocation, card, step.cards[invocation].merged(_plan.card).merged({"opacity": 1.0}))
	_bind("风铃", step.clips, actual.clips, _clip_ids)
	var starts := [_clip_ids.get(step.start)] if step.has("start") else []
	_check(actual.started == starts, "片段漏播或重播，期望 %s，实际 %s" % [starts, actual.started])
	var bell: Dictionary = _plan.bell
	for invocation in step.clips:
		var clip: Dictionary = actual.clips.get(_clip_ids.get(invocation, ""), {})
		var elapsed: float = step.clips[invocation].elapsed
		var gain := float(bell.volume) * minf(1.0, elapsed / bell.fadeIn) * minf(1.0, (bell.duration - elapsed) / bell.fadeOut)
		var expected := bell.merged({"elapsed": elapsed, "gain": gain})
		if step.get("key") == "load" or elapsed == 0.0:
			expected.startPosition = bell.offset + elapsed
		_compare("风铃 " + invocation, clip, expected)


func _difference(image: Image, center: Vector2, extent: Vector2) -> float:
	var total := 0.0
	for row in range(-5, 6):
		for column in range(-5, 6):
			var point := center + Vector2(column, row) * extent / 12.0
			var pixel := Vector2i(Vector2(image.get_size()) * point)
			var delta := image.get_pixelv(pixel) - _background.get_pixelv(pixel)
			total += absf(delta.r) + absf(delta.g) + absf(delta.b)
	return total / 121.0


func _shot(directory: String, step: Dictionary) -> Dictionary:
	await process_frame
	await RenderingServer.frame_post_draw
	var image := root.get_texture().get_image()
	var file := "story-composition-%s.png" % step.shot
	_check(root.visible and not image.is_empty() and image.get_size() == _background.get_size(), "窗口不可见、截图为空或尺寸变化")
	if image.is_empty() or image.get_size() != _background.get_size():
		return {}
	_check(image.save_png(directory.path_join(file)) == OK, "无法保存截图：" + file)
	var differences := {"stage": _difference(image, Vector2(0.5, 0.42), Vector2(0.94, 0.4))}
	_check(differences.stage < 0.001 if step.actors.is_empty() else differences.stage > 0.005, "舞台截图与空场的差异不符")
	for invocation in step.cards:
		var card: Dictionary = step.cards[invocation]
		differences[invocation] = _difference(image, Vector2(card.x, card.y), Vector2(_plan.card.width, _plan.card.height))
		_check(differences[invocation] > 0.01, "截图中画片区域与空场没有明显差异：" + invocation)
	return {"file": file, "pixelDifference": differences}


func _run() -> void:
	if DisplayServer.get_name() == "headless":
		push_error("角色组合验收必须启动真实 Godot 窗口")
		quit(1)
		return
	var directory := OS.get_cmdline_user_args()[0].replace("\\", "/").get_base_dir()
	_plan = JSON.parse_string(FileAccess.get_file_as_string(directory.path_join("story-composition-plan.json")))
	_player = PlayerScene.instantiate()
	_player.story.changed.connect(func(info: Dictionary): _last = {"nodeId": info.get("nodeId"), "lineId": info.get("lineId")})
	_player.story.failed.connect(func(message: String): _check(false, message))
	_player._audio.failed.connect(func(message: String): _check(false, message))
	_player._audio.child_entered_tree.connect(_source_started)
	root.add_child(_player)
	_player.set_process(false)
	await process_frame
	await RenderingServer.frame_post_draw
	_background = root.get_texture().get_image()
	var samples := []
	for step: Dictionary in _plan.steps:
		_moment = "第 %d 步 %s，%s，推进 %s 秒" % [samples.size() + 1, step.lineId, step.get("key", "采样"), step.get("tick", 0)]
		if step.has("key"):
			_key(step.key)
		if step.has("tick"):
			_player.story.tick(step.tick)
		if step.get("decode", false):
			await _await_playback()
		var screenshot := {}
		if step.has("shot"):
			screenshot = await _shot(directory, step)
		var actual := _sample()
		if step.has("shot"):
			actual.screenshot = screenshot
		samples.append({"expected": step, "actual": actual})
		_verify(actual, step)
		_started.clear()
		if not _errors.is_empty():
			break
	var report := FileAccess.open(directory.path_join("story-composition-report.json"), FileAccess.WRITE)
	if report == null:
		push_error("无法写入角色组合验收记录")
		quit(1)
		return
	report.store_string(JSON.stringify({"display": DisplayServer.get_name(), "window": {"width": root.size.x, "height": root.size.y},
		"samples": samples, "errors": _errors}, "\t", false, true))
	report.close()
	if not _errors.is_empty():
		quit(1)
	else:
		print("VNS_STORY_COMPOSITION_ACCEPTED")
		_player.stage.command.emit("stop")
