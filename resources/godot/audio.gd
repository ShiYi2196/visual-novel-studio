extends Node

signal failed(message: String)
signal typing_started(asset_id: String, linear_gain: float)
signal heard(asset_id: String)

const Player = preload("res://audio_player.gd")
const Track = preload("res://audio_track.gd")
const Clip = preload("res://audio_clip.gd")
const Assets = preload("res://stage_assets.gd")
const MAX_TRACK := 9007199254740991

var _speaker_pattern := RegEx.create_from_string("\\A[a-z][a-z0-9_]{0,63}\\z")

var _paths: Dictionary[String, String] = {}
var _streams: Dictionary[String, WeakRef] = {}
var _mix: Dictionary[String, float] = {}
var _character_volume := 1.0
var _character_volumes: Dictionary[String, float] = {}
var _tracks: Dictionary[String, Track] = {}
var _clips: Dictionary[String, Clip] = {}
var _typing: Player
var _audition: Player
var _held_music: Array[Player] = []
var _audition_speaker := ""
var _ui_paused := false
var _background := {}
var _background_started: Callable


class Source extends Player:
	signal released

	var channel: String
	var speaker_id: Variant = null
	var loop: bool
	var fade_in: float
	var fade_out_seconds := 0.0
	var volume := 1.0
	var from_ui := false
	var paused := false
	var page_paused := false
	var track_gain := 1.0
	var character_gain := 1.0
	var remaining: float
	var stopping: bool
	var frozen_position := -1.0

	func _notification(what: int) -> void:
		if what == NOTIFICATION_PAUSED and has_stream_playback():
			frozen_position = get_playback_position()
		elif what == NOTIFICATION_UNPAUSED:
			frozen_position = -1.0

	func start() -> bool:
		finished.connect(release)
		if not super.start():
			return false
		if not can_process():
			frozen_position = position
		set_process(remaining > 0.0)
		return true

	func matches(identity: String, repeating: bool, level: float, enter: float, leave: float) -> bool:
		return not stopping and (playing or stream_paused) and asset_id == identity and loop == repeating \
			and volume == level and fade_in == enter and fade_out_seconds == leave

	func begin_fade(seconds: float) -> void:
		fade_in = seconds
		remaining = seconds
		gain = 0.0 if seconds > 0.0 else 1.0

	func fade_out(seconds: float) -> void:
		var held := process_mode == Node.PROCESS_MODE_ALWAYS and stream_paused
		if seconds == 0.0 or gain == 0.0 or paused or page_paused or held:
			release()
			return
		stopping = true
		remaining = seconds
		set_process(true)

	func apply_gain() -> void:
		volume_linear = gain * volume * track_gain * mix_gain * character_gain

	func release() -> void:
		if is_queued_for_deletion():
			return
		super.release()
		released.emit()

	func _process(delta: float) -> void:
		if stream_paused:
			return
		if remaining <= 0.0:
			set_process(false)
			return
		var step := minf(delta, remaining)
		gain = lerpf(gain, 0.0 if stopping else 1.0, step / remaining)
		apply_gain()
		remaining -= step
		if remaining == 0.0:
			set_process(false)
			if stopping:
				release()

	func snapshot() -> Dictionary:
		if from_ui or (not playing and not stream_paused):
			return {}
		var seconds := frozen_position if frozen_position >= 0.0 else maxf(0.0, get_playback_position())
		var length := stream.get_length()
		if loop:
			seconds = fposmod(seconds, length)
		elif seconds >= length:
			return {}
		var item := {
			"assetId": asset_id, "loop": loop, "position": seconds, "fadeIn": fade_in,
			"gain": gain, "remaining": remaining, "stopping": stopping,
		}
		if speaker_id != null:
			item["speakerId"] = speaker_id
		return item


func _volume(preferences: Dictionary, key: String) -> float:
	var value: Variant = preferences.get(key, 1.0)
	if not (value is float or value is int) or not is_finite(value):
		return 1.0
	return clampf(value, 0.0, 1.0)


func apply_preferences(preferences: Dictionary) -> void:
	var master := _volume(preferences, "masterVolume")
	for channel: String in ["music", "ambient", "voice", "sound"]:
		_mix[channel] = master * _volume(preferences, channel + "Volume")
	_character_volume = _volume(preferences, "characterVolume")
	_character_volumes.clear()
	var volumes: Variant = preferences.get("characterVolumes")
	if volumes is Dictionary:
		for speaker_id in volumes:
			if _valid_speaker(speaker_id) and Track.valid_volume(volumes[speaker_id]):
				_character_volumes[speaker_id] = float(volumes[speaker_id])
	for player in _players(true):
		_apply_mix(player)
	if _typing != null:
		_apply_mix(_typing)
	if _audition != null:
		_mix_audition()


func _apply_mix(player: Player) -> void:
	player.mix_gain = _mix[player.mix_bus]
	if player is Source and player.speaker_id != null:
		player.character_gain = _character_volumes.get(player.speaker_id, _character_volume)
	player.apply_gain()


func setup(assets: Dictionary, preferences: Dictionary = {}) -> void:
	clear()
	_ui_paused = false
	process_mode = Node.PROCESS_MODE_PAUSABLE
	apply_preferences(preferences)
	_paths.clear()
	for asset_id in assets:
		var entry: Variant = assets[asset_id]
		if not (asset_id is String) or asset_id.is_empty() or not (entry is Dictionary):
			continue
		if entry.get("kind") != "audio" or not (entry.get("path") is String):
			continue
		var path: String = entry.path.replace("\\", "/")
		if Assets.media_path_allowed(path):
			_paths[asset_id] = path


func play(channel: String, asset_id: String, loop: bool = false, fade: float = 0.0) -> void:
	_play(channel, asset_id, loop, fade, null)


func play_voice(asset_id: String, speaker_id: String) -> void:
	if not _valid_speaker(speaker_id):
		failed.emit("对白语音的角色 ID 无效。")
		return
	_play("voice", asset_id, false, 0.0, speaker_id)


func bind_ui_background(definition: Dictionary, started: Callable) -> bool:
	if _background_started.is_valid():
		return false
	_background = definition
	_background_started = started
	for source in _sources("music"):
		_configure_background(source)
		started.call(source)
		source.apply_gain()
	return true


func _configure_background(source: Source) -> void:
	source.volume = _background.volume
	source.fade_out_seconds = _background.fadeOut
	source.process_mode = Node.PROCESS_MODE_ALWAYS


func unbind_ui_background(started: Callable) -> void:
	if _background_started != started:
		return
	_background_started = Callable()
	_background = {}
	for source in _sources("music"):
		if source.from_ui:
			source.channel = ""
			continue
		source.process_mode = Node.PROCESS_MODE_INHERIT
		source.volume = 1.0
		source.fade_out_seconds = 0.0
		source.paused = false
		source.page_paused = false
		source.stream_paused = not source.can_process() or source in _held_music
		source.apply_gain()


func set_ui_paused(paused: bool) -> void:
	if paused == _ui_paused:
		return
	_ui_paused = paused
	for source in _sources("", true):
		if source.process_mode == Node.PROCESS_MODE_ALWAYS:
			_sync_ui_pause(source)


func _sync_ui_pause(source: Source) -> void:
	var paused := _ui_paused or source.page_paused or source.paused or source in _held_music
	if source.stream_paused != paused:
		source.stream_paused = paused


func set_page_paused(source: Source, paused: bool) -> void:
	source.page_paused = paused
	_sync_ui_pause(source)


func set_source_paused(source: Source, paused: bool) -> void:
	if source.stopping:
		return
	_held_music.erase(source)
	source.paused = paused
	_sync_ui_pause(source)


func play_ui(definition: Dictionary, asset_id: String, restart: bool, current: Source, page_paused: bool) -> Source:
	var loop: bool = definition.loop
	var volume: float = definition.volume
	var fade_in: float = definition.fadeIn
	var fade_out: float = definition.fadeOut
	if not restart and current != null and current.mix_bus == definition.mixer and current.matches(asset_id, loop, volume, fade_in, fade_out):
		set_source_paused(current, false)
		return current
	var stream := _try_stream(asset_id, loop)
	if stream == null:
		return null
	var source := Source.new()
	source.from_ui = true
	source.process_mode = Node.PROCESS_MODE_ALWAYS
	source.page_paused = page_paused
	source.asset_id = asset_id
	source.stream = stream
	source.mix_bus = definition.mixer
	source.loop = loop
	source.volume = volume
	source.begin_fade(fade_in)
	source.fade_out_seconds = fade_out
	if definition.get("background", false):
		source.channel = "music"
		if _tracks.has("music"):
			source.track_gain = _tracks["music"].volume
	var previous: Array[Player] = []
	if current != null:
		previous.append(current)
	return source if _replace([source], previous) else null


func _play(channel: String, asset_id: String, loop: bool, fade: float, speaker_id: Variant) -> void:
	if not _valid_request(channel, fade):
		return
	var background := channel == "music" and _background_started.is_valid()
	var volume: float = _background.volume if background else 1.0
	var fade_out: float = _background.fadeOut if background else 0.0
	var previous: Array[Player] = []
	if channel != "sound":
		for current in _sources(channel):
			if channel != "voice" and current.matches(asset_id, loop, volume, fade, fade_out):
				if background:
					set_source_paused(current, false)
					if current.from_ui:
						current.from_ui = false
						heard.emit(asset_id)
				return
			previous.append(current)
	var source := _prepare(channel, asset_id, loop, 0.0, _tracks)
	if source == null:
		return
	source.speaker_id = speaker_id
	source.begin_fade(fade)
	if _replace([source], previous) and (channel == "voice" or source.mix_bus == "music"):
		heard.emit(asset_id)


func _try_stream(asset_id: String, loop: bool) -> AudioStream:
	if not is_inside_tree() or not _paths.has(asset_id) or not FileAccess.file_exists(_paths[asset_id]):
		return null
	return _load_stream(_paths[asset_id], loop)


func audition(asset_id: String, voice: bool, speaker: String, ended: Callable = Callable()) -> bool:
	var stream := _try_stream(asset_id, false)
	if stream == null:
		return false
	stop_audition()
	var player := Player.new()
	player.stream = stream
	player.asset_id = asset_id
	player.mix_bus = "voice" if voice else "music"
	player.process_mode = Node.PROCESS_MODE_ALWAYS
	add_child(player)
	if not player.start():
		player.release()
		return false
	_audition = player
	_audition_speaker = speaker
	if not voice:
		for current in _players():
			if current.mix_bus == "music" and current.playing and not current.stream_paused:
				_held_music.append(current)
				current.stream_paused = true
	_mix_audition()
	player.finished.connect(_audition_ended.bind(player, ended), CONNECT_ONE_SHOT)
	return true


func _mix_audition() -> void:
	_audition.gain = _character_volumes.get(_audition_speaker, _character_volume) if _audition.mix_bus == "voice" else 1.0
	_apply_mix(_audition)


func pause_audition(value: bool) -> void:
	if _audition != null:
		_audition.stream_paused = value
		for player in _held_music:
			if is_instance_valid(player) and not player.is_queued_for_deletion():
				player.stream_paused = true


func stop_audition() -> void:
	if _audition != null:
		_audition.release()
		_audition = null
	var held_music := _held_music
	_held_music = []
	for player in held_music:
		if not is_instance_valid(player) or player.is_queued_for_deletion():
			continue
		if player is Source and player.process_mode == Node.PROCESS_MODE_ALWAYS:
			_sync_ui_pause(player)
		elif player.can_process():
			player.stream_paused = false


func _audition_ended(player: Player, ended: Callable) -> void:
	if player != _audition:
		return
	stop_audition()
	if ended.is_valid():
		ended.call()


func stop(channel: String, fade: float = 0.0) -> void:
	if not _valid_request(channel, fade, true):
		return
	for source in _sources(channel):
		source.fade_out(fade)


func play_typing(asset_id: String, volume: float) -> void:
	if not is_inside_tree() or get_tree().paused or not Track.valid_volume(volume):
		return
	if volume == 0.0 or _mix.get("sound", 1.0) == 0.0:
		return
	if _typing == null or _typing.asset_id != asset_id:
		var stream := _open_stream("打字音", asset_id, false)
		if stream == null:
			return
		if _typing == null:
			_typing = Player.new()
			_typing.name = "TypingSound"
			_typing.mix_bus = "sound"
			add_child(_typing)
		_typing.stream = stream
		_typing.asset_id = asset_id
	_typing.gain = volume
	_apply_mix(_typing)
	_typing.play()
	typing_started.emit(asset_id, volume * _typing.mix_gain)


func stop_typing() -> void:
	if _typing != null:
		_typing.stop()


func is_playing_voice() -> bool:
	for source in _sources("voice"):
		if source.playing or source.stream_paused:
			return true
	return false


func set_track_volume(channel: String, volume: float, fade: float = 0.0) -> void:
	if not _valid_music_channel(channel):
		failed.emit("无效的音乐轨道（%s）。" % channel)
		return
	if not Track.valid_volume(volume) or not Player.nonnegative(fade):
		failed.emit("轨道音量须为 0 到 1 的有限数值，渐变时长须为有限非负秒数。")
		return
	if not _tracks.has(channel):
		_tracks[channel] = Track.new()
	_tracks[channel].set_volume(volume, fade)
	if fade == 0.0:
		_apply_tracks(channel)


func _apply_tracks(channel: String) -> void:
	for source in _sources(channel):
		if _tracks.has(source.channel) and source.track_gain != _tracks[source.channel].volume:
			source.track_gain = _tracks[source.channel].volume
			source.apply_gain()


func _room_for_clip(clips: Dictionary[String, Clip], identifier: String, mix_bus: String) -> bool:
	var count := 0
	for other in clips:
		if other != identifier and clips[other].mix_bus == mix_bus:
			count += 1
			if count >= Clip.MAX_PER_BUS:
				failed.emit("同一混音分组最多同时播放 %d 段演出音频。" % Clip.MAX_PER_BUS)
				return false
	return true


func play_clip(action: Dictionary) -> float:
	if not Clip.valid_action(action):
		failed.emit("音频片段的实例、素材、混音分组或播放参数无效。")
		return 0.0
	var identifier: String = action.instanceId
	var stream := _open_stream(action.bus, action.assetId, false)
	if stream == null:
		return 0.0
	var duration := Clip.effective_duration(action, stream.get_length())
	if duration == 0.0:
		_release_clip(identifier)
		return 0.0
	if not _room_for_clip(_clips, identifier, action.bus):
		return 0.0
	var clip := Clip.new(identifier, action, stream, duration)
	var previous: Array[Player] = []
	if _clips.has(identifier):
		previous.append(_clips[identifier])
	if not _replace([clip], previous):
		return 0.0
	_clips[identifier] = clip
	if action.bus in ["voice", "music"]:
		heard.emit(action.assetId)
	return duration


func _release_clip(identifier: String) -> void:
	if _clips.has(identifier):
		_clips[identifier].release()
		_clips.erase(identifier)


func advance_stage(delta: float, skipping: bool = false, jumped: bool = false) -> void:
	if not Player.nonnegative(delta):
		failed.emit("音频推进时长须为有限非负秒数。")
		return
	if _tracks.is_empty() and _clips.is_empty():
		return
	if is_inside_tree() and not can_process():
		return
	if delta == 0.0 and not skipping and not jumped:
		return
	var changed := false
	for channel in _tracks:
		if _tracks[channel].advance(delta, skipping):
			changed = true
	if changed:
		_apply_tracks("music:*")
	for identifier in _clips.keys():
		if _clips[identifier].advance(delta, skipping, jumped):
			_release_clip(identifier)


func snapshot() -> Dictionary:
	var state := {}
	for source in _sources():
		var item := source.snapshot()
		if item.is_empty():
			continue
		if source.channel == "sound":
			state.get_or_add("sound", []).append(item)
		else:
			state[source.channel] = item
	if not _tracks.is_empty():
		state["tracks"] = {}
		for channel in _tracks:
			state.tracks[channel] = _tracks[channel].snapshot()
	if not _clips.is_empty():
		state["clips"] = {}
		for identifier in _clips:
			state.clips[identifier] = _clips[identifier].snapshot()
	return state


func restore(state: Dictionary) -> void:
	var tracks: Dictionary[String, Track] = {}
	var clips: Dictionary[String, Clip] = {}
	var pending: Array[Player] = []
	if not _read_tracks(state.get("tracks", {}), tracks):
		return
	if not _read_sources(state, tracks, pending) or not _read_clips(state.get("clips", {}), clips, pending):
		_discard(pending)
		return
	if _replace(pending, _players()):
		stop_typing()
		_tracks = tracks
		_clips = clips


func _read_tracks(saved: Variant, tracks: Dictionary[String, Track]) -> bool:
	if not (saved is Dictionary):
		failed.emit("音乐轨道快照需要按通道保存。")
		return false
	for channel in saved:
		var track := Track.new()
		if not (channel is String) or not _valid_music_channel(channel) or not track.restore(saved[channel]):
			failed.emit("音乐轨道快照的通道、音量或渐变无效。")
			return false
		tracks[channel] = track
	return true


func _read_sources(state: Dictionary, tracks: Dictionary[String, Track], pending: Array[Player]) -> bool:
	for channel in state:
		if channel is String and channel in ["tracks", "clips"]:
			continue
		if not (channel is String) or not _valid_channel(channel):
			failed.emit("音频快照含有无效通道。")
			return false
		var items: Variant = state[channel] if channel == "sound" else [state[channel]]
		if not (items is Array) or items.is_empty():
			failed.emit("音效快照需要非空的播放列表。")
			return false
		for item in items:
			if not _valid_item(channel, item):
				failed.emit("通道 %s 的音频快照无效。" % channel)
				return false
			var source := _prepare(channel, item.assetId, item.loop, item.position, tracks)
			if source == null:
				return false
			source.speaker_id = item.get("speakerId")
			source.fade_in = item.fadeIn
			source.gain = item.gain
			source.remaining = item.remaining
			source.stopping = item.stopping
			pending.append(source)
	return true


func _read_clips(saved: Variant, clips: Dictionary[String, Clip], pending: Array[Player]) -> bool:
	if not (saved is Dictionary):
		failed.emit("音频片段快照需要按实例保存。")
		return false
	for identifier in saved:
		var item: Variant = saved[identifier]
		if not Clip.valid_snapshot(identifier, item):
			failed.emit("音频片段快照的实例、时钟或播放参数无效。")
			return false
		if not _room_for_clip(clips, identifier, item.bus):
			return false
		var stream := _open_stream(item.bus, item.assetId, false)
		if stream == null:
			return false
		var available := stream.get_length() - float(item.offset)
		if item.duration > available + 0.000000000001 or float(item.offset) + item.elapsed >= stream.get_length():
			failed.emit("音频片段 %s 的恢复区间超出素材时长。" % identifier)
			return false
		var clip := Clip.new(identifier, item, stream, minf(item.duration, available), item.elapsed)
		clips[identifier] = clip
		pending.append(clip)
	return true


func clear(keep_ui := false) -> void:
	stop_audition()
	if _typing != null:
		_typing.release()
		_typing = null
	for player in _players(true):
		if keep_ui and player is Source and player.from_ui:
			continue
		player.release()
	_tracks.clear()
	_clips.clear()
	_streams.clear()


func _exit_tree() -> void:
	clear()


func _players(include_ui: bool = false) -> Array[Player]:
	var players: Array[Player] = []
	players.append_array(_sources("", include_ui))
	players.append_array(_clips.values())
	return players


func _sources(channel: String = "", include_ui: bool = false) -> Array[Source]:
	var sources: Array[Source] = []
	for child in get_children():
		if not (child is Source) or child.is_queued_for_deletion():
			continue
		if child.channel.is_empty() and not include_ui:
			continue
		if channel.is_empty() or child.channel == channel:
			sources.append(child)
		elif channel == "music:*" and (child.channel == "music" or child.channel.begins_with("music:")):
			sources.append(child)
	return sources


func _open_stream(channel: String, asset_id: String, loop: bool) -> AudioStream:
	if not is_inside_tree():
		failed.emit("音频节点尚未加入场景树。")
		return null
	var path: String = _paths.get(asset_id, "")
	if path.is_empty() or not FileAccess.file_exists(path):
		failed.emit("通道 %s 的音频素材不存在或类型不符（%s）。" % [channel, asset_id])
		return null
	var stream := _load_stream(path, loop)
	if stream == null:
		failed.emit("无法解码音频素材 %s，请使用 Ogg Vorbis、MP3 或 WAV。" % asset_id)
	return stream


func _prepare(channel: String, asset_id: String, loop: bool, position: float, tracks: Dictionary[String, Track]) -> Source:
	var stream := _open_stream(channel, asset_id, loop)
	if stream == null:
		return null
	if position >= stream.get_length():
		failed.emit("音频素材 %s 的恢复位置超出时长。" % asset_id)
		return null
	var source := Source.new()
	source.channel = channel
	source.mix_bus = "music" if channel.begins_with("music:") else channel
	if channel == "music" and _background_started.is_valid():
		_configure_background(source)
	if tracks.has(channel):
		source.track_gain = tracks[channel].volume
	source.asset_id = asset_id
	source.loop = loop
	source.position = position
	source.stream = stream
	return source


func _load_stream(path: String, loop: bool) -> AudioStream:
	var key := ("loop:" if loop else "once:") + path
	if _streams.has(key):
		var cached: AudioStream = _streams[key].get_ref()
		if cached != null:
			return cached
	var stream: AudioStream
	match path.get_extension().to_lower():
		"ogg":
			stream = AudioStreamOggVorbis.load_from_file(path)
		"mp3":
			stream = AudioStreamMP3.load_from_file(path)
		"wav":
			stream = AudioStreamWAV.load_from_file(path)
		_:
			return null
	if stream == null or not is_finite(stream.get_length()) or stream.get_length() <= 0.0:
		return null
	if stream is AudioStreamWAV:
		stream.loop_mode = AudioStreamWAV.LOOP_DISABLED
	var decoder := stream.instantiate_playback()
	if decoder == null:
		return null
	decoder.start()
	var decoded := not decoder.mix_audio(1.0, 32).is_empty()
	decoder.stop()
	if not decoded:
		return null
	if stream is AudioStreamWAV:
		if loop:
			stream.loop_begin = 0
			stream.loop_end = roundi(stream.get_length() * stream.mix_rate) - 1
			if stream.loop_end <= 0:
				return null
			stream.loop_mode = AudioStreamWAV.LOOP_FORWARD
	elif stream is AudioStreamMP3:
		stream.loop = loop
	elif stream is AudioStreamOggVorbis:
		stream.loop = loop
	_streams[key] = weakref(stream)
	return stream


func _replace(pending: Array[Player], previous: Array[Player]) -> bool:
	for player in pending:
		add_child(player)
		if not player.start():
			var asset_id := player.asset_id
			var from_ui: bool = player is Source and player.from_ui
			_discard(pending)
			if not from_ui:
				failed.emit("音频素材 %s 无法开始播放。" % asset_id)
			return false
	for player in previous:
		player.release()
	for player in pending:
		if player is Source:
			if player.from_ui:
				_sync_ui_pause(player)
			elif player.channel == "music" and _background_started.is_valid():
				_background_started.call(player)
		_apply_mix(player)
	return true


func _discard(pending: Array[Player]) -> void:
	for player in pending:
		if player.is_inside_tree():
			player.release()
		else:
			player.free()


func _valid_request(channel: String, fade: float, allow_all_music: bool = false) -> bool:
	if not _valid_channel(channel) and not (allow_all_music and channel == "music:*"):
		failed.emit("无效的音频通道（%s）。" % channel)
		return false
	if not Player.nonnegative(fade):
		failed.emit("音频渐变时长须为有限非负秒数。")
		return false
	return true


func _valid_channel(channel: String) -> bool:
	return channel in ["sound", "voice", "ambient"] or _valid_music_channel(channel)


func _valid_music_channel(channel: String) -> bool:
	if channel == "music":
		return true
	if not channel.begins_with("music:"):
		return false
	var suffix := channel.substr(6)
	if suffix.length() > 16 or not suffix.is_valid_int():
		return false
	var track := suffix.to_int()
	return track >= 2 and track <= MAX_TRACK and str(track) == suffix


func _valid_speaker(value: Variant) -> bool:
	return value is String and (value.is_empty() or _speaker_pattern.search(value) != null)


func _valid_item(channel: String, item: Variant) -> bool:
	if not (item is Dictionary) or not (item.get("assetId") is String):
		return false
	if item.has("speakerId") and (channel != "voice" or not _valid_speaker(item.speakerId)):
		return false
	if not (item.get("loop") is bool) or not (item.get("stopping") is bool):
		return false
	for field in ["position", "fadeIn", "gain", "remaining"]:
		if not Player.nonnegative(item.get(field)):
			return false
	if item.gain > 1.0:
		return false
	if item.stopping:
		return item.remaining > 0.0
	return item.remaining <= item.fadeIn and (item.remaining > 0.0 or item.gain == 1.0)
