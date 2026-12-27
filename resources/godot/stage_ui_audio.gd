extends Node

signal failed(message: String)

const Audio = preload("res://audio.gd")

var _players: Dictionary[String, Audio.Source] = {}
var _sources: Dictionary[String, Dictionary] = {}
var _audio: Audio
var _background_started: Callable
var _paused := false
var _released := false


func setup(audio: Audio, sources: Dictionary) -> void:
	if _released or _audio != null or not is_instance_valid(audio) or not is_inside_tree() or is_queued_for_deletion():
		return
	process_mode = PROCESS_MODE_ALWAYS
	_audio = audio
	for component_id in sources:
		if _released:
			return
		var definition: Variant = sources[component_id]
		if not component_id is String or component_id.is_empty() or not definition is Dictionary:
			continue
		if not is_same(definition.get("active", true), true):
			continue
		if not _valid_source(definition):
			failed.emit("音频组件 %s 的混音分组或播放参数无效。" % component_id)
			continue
		if definition.get("background", false):
			var started := _remember.bind(component_id)
			if not _audio.bind_ui_background(definition, started):
				failed.emit("只能指定一个默认背景音乐源。")
				continue
			_background_started = started
		_sources[component_id] = definition
		if definition.autoplay and not definition.get("assetId", "").is_empty():
			_play(component_id, "", false)


func _valid_source(definition: Dictionary) -> bool:
	return definition.get("mixer") in ["music", "sound", "ambient", "voice"] \
		and definition.get("assetId", "") is String and definition.get("loop") is bool \
		and definition.get("autoplay") is bool and definition.get("background", false) is bool \
		and (not definition.get("background", false) or definition.mixer == "music") \
		and Audio.Track.valid_volume(definition.get("volume")) \
		and Audio.Player.nonnegative(definition.get("fadeIn")) and Audio.Player.nonnegative(definition.get("fadeOut"))


func apply_commands(commands: Array[Dictionary]) -> void:
	if not is_instance_valid(_audio) or is_queued_for_deletion():
		return
	for command in commands:
		var component_id: Variant = command.get("componentId")
		if not component_id is String or not _sources.has(component_id) or not command.get("value") is bool:
			continue
		match command.get("operation"):
			"playAudio":
				if command.get("assetId", "") is String:
					_play(component_id, command.get("assetId", ""), command.value)
			"pauseAudio":
				if _players.has(component_id):
					_audio.set_source_paused(_players[component_id], command.value)
			"stopAudio":
				if command.value and _players.has(component_id):
					var player: Audio.Source = _players[component_id]
					if not player.stopping:
						player.fade_out(_sources[component_id].fadeOut)


func _play(component_id: String, override_id: String, restart: bool) -> void:
	var definition: Dictionary = _sources[component_id]
	var asset_id: String = override_id if not override_id.is_empty() else definition.get("assetId", "")
	if asset_id.is_empty():
		failed.emit("音频组件 %s 尚未选择素材。" % component_id)
		return
	var player := _audio.play_ui(definition, asset_id, restart, _players.get(component_id), _paused)
	if player == null:
		failed.emit("音频组件 %s 无法播放素材 %s。" % [component_id, asset_id])
		return
	_remember(player, component_id)


func _remember(player: Audio.Source, component_id: String) -> void:
	if _players.get(component_id) == player:
		return
	_players[component_id] = player
	player.released.connect(_forget.bind(component_id, player), CONNECT_ONE_SHOT)
	_audio.set_page_paused(player, _paused)


func _forget(component_id: String, player: Audio.Source) -> void:
	if _players.get(component_id) == player:
		_players.erase(component_id)


func set_paused(paused: bool) -> void:
	if _released or _paused == paused:
		return
	_paused = paused
	if not is_instance_valid(_audio):
		return
	for player: Audio.Source in _players.values():
		_audio.set_page_paused(player, paused)


func release() -> void:
	if _released:
		return
	_released = true
	if is_instance_valid(_audio):
		if _background_started.is_valid():
			_audio.unbind_ui_background(_background_started)
			_background_started = Callable()
		for player: Audio.Source in _players.values():
			if not player.from_ui:
				continue
			if player.page_paused:
				player.release()
			elif not player.stopping:
				player.fade_out(player.fade_out_seconds)
	_players.clear()
	_sources.clear()
	_audio = null


func _exit_tree() -> void:
	release()
