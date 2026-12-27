extends "stage_audio_record_page.gd"

signal page_changed(index: int, total: int)

const Audio = preload("audio.gd")

var playing_id := ""
var _audio: Audio
var _section: String
var _confirmation: Dictionary
var _favorites_only: bool
var _page_size: int
var _visible_entries: Array[Dictionary] = []
var _order: Array[String] = []
var _music_paused := false
var _loop := true
var _shuffle := false
var _random := RandomNumberGenerator.new()


func _init(style: StageStyle, assets: Assets, definition: Dictionary, audio: Audio, confirmation: Dictionary) -> void:
	super(style, assets, definition)
	_audio = audio
	_section = definition.source
	_confirmation = confirmation
	_favorites_only = _collection.get("favoritesOnly", false)
	_page_size = int(definition.get("pageSize", 0))
	_loop = _collection.get("playback", "playlist") != "once"
	activated.connect(_activate)
	favorite_requested.connect(_favorite)


func _exit_tree() -> void:
	_stop_playback()
	super._exit_tree()


func _available(entry: Dictionary) -> bool:
	var state := _context._state
	return entry.get("unlocked", false) or state.heard_audio.has(entry.assetId) or state.unlocked_assets.has(entry.assetId)


func _refresh_entries() -> void:
	_visible_entries.clear()
	var favorites := {}
	for id: String in _context._state.voice_favorites:
		favorites[id] = favorites.size()
	for entry: Dictionary in _collection.entries:
		var favorite := favorites.has(entry.id)
		if not favorite and _section == "voiceCollection" and (_favorites_only or entry.id != entry.assetId):
			continue
		var unlocked := _available(entry)
		var caption: String = entry.caption if unlocked else "未解锁"
		if _collection.get("singleLine", false):
			caption = caption.replace("\n", " ").replace("\r", " ").strip_edges()
		_visible_entries.append({"id": entry.id, "assetId": entry.assetId, "name": caption, "values": {},
			"speakerId": entry.get("speakerId", ""), "enabled": unlocked, "favorite": favorite,
			"canFavorite": favorite if _favorites_only else unlocked, "removing": _favorites_only})
	if _favorites_only and _collection.get("favoriteOrder", false):
		_visible_entries.sort_custom(func(left: Dictionary, right: Dictionary) -> bool: return favorites[left.id] < favorites[right.id])
	if _section == "music" and _order.is_empty():
		_order_entries()


func _order_entries() -> void:
	_order.clear()
	for entry in _visible_entries:
		if entry.enabled:
			_order.append(entry.id)
	if not _shuffle:
		return
	for index in range(_order.size() - 1, 0, -1):
		var swap := _random.randi_range(0, index)
		var old := _order[index]
		_order[index] = _order[swap]
		_order[swap] = old
	if playing_id in _order:
		_order.erase(playing_id)
		_order.push_front(playing_id)


func show_page(index: int) -> void:
	_refresh_entries()
	var count := maxi(1, ceili(float(_visible_entries.size()) / _page_size)) if _page_size > 0 else 1
	var current := clampi(index, 0, count - 1)
	var first := current * _page_size
	var end := mini(first + _page_size, _visible_entries.size()) if _page_size > 0 else _visible_entries.size()
	var entries := _visible_entries.slice(first, end)
	for entry: Dictionary in entries:
		entry.selected = entry.id == playing_id
	show_entries(entries, current, count, _favorites_only)
	page_changed.emit(current, count)
	_sync_audio()


func set_reading(mode: String, paused: bool) -> void:
	super.set_reading(mode, paused)
	if not playing_id.is_empty():
		_audio.pause_audition(paused or _music_paused)
	if is_inside_tree():
		_sync_audio()


func _sync_audio() -> void:
	update_playback(playing_id, _music_paused, _loop, _shuffle)


func _stop_playback() -> void:
	if not playing_id.is_empty() and is_instance_valid(_audio):
		_audio.stop_audition()
	playing_id = ""
	_music_paused = false


func _play(entry: Dictionary) -> void:
	if not entry.enabled:
		return
	if not _audio.audition(entry.assetId, _section == "voiceCollection", entry.speakerId, _finished):
		_stop_playback()
		feedback.emit("这段音频暂时无法播放。")
	else:
		playing_id = entry.id
		_music_paused = false
	_sync_audio()


func _activate(index: int) -> void:
	if index < 0 or index >= _rows.size() or _paused:
		return
	var entry := _visible_entries[_index * _page_size + index]
	if entry.id == playing_id and _music_paused:
		_music_paused = false
		_audio.pause_audition(false)
		_sync_audio()
	else:
		_play(entry)


func _step(direction: int, finished := false) -> void:
	if _order.is_empty():
		return
	var index := _order.find(playing_id)
	if finished and not _loop and index == _order.size() - 1:
		_stop_playback()
		_sync_audio()
		return
	var next := _order[posmod(index + direction if index >= 0 else mini(direction, 0), _order.size())]
	for entry in _visible_entries:
		if entry.id == next:
			_play(entry)
			return


func _finished() -> void:
	if not is_visible_in_tree() or playing_id.is_empty():
		return
	if _section == "music":
		if _collection.playback == "playlist":
			_step(1, true)
			return
		if _loop:
			_step(0)
			return
	_stop_playback()
	_sync_audio()


func _favorite(index: int) -> void:
	if _section != "voiceCollection" or index < 0 or index >= _rows.size() or _paused:
		return
	var entry := _visible_entries[_index * _page_size + index]
	if not entry.canFavorite:
		return
	if _favorites_only and _collection.has("removeMessage"):
		if _confirmation.is_empty() or not _context.confirm.is_valid():
			feedback.emit("确认页面不可用，已保留收藏。")
			return
		var prompt := _confirmation.duplicate(true)
		prompt.message = _collection.removeMessage
		prompt.inputs[prompt.input] = prompt.message
		_context.confirm.call(prompt, _toggle.bind(entry, index))
	else:
		_toggle(entry, index)


func _toggle(entry: Dictionary, index: int) -> void:
	if _paused or not is_visible_in_tree() or index >= _rows.size() or (_rows[index] as AudioRow).identity != entry.id:
		return
	var state := _context._state
	if entry.favorite != state.voice_favorites.has(entry.id):
		return
	if not state.toggle_voice_favorite(entry.id):
		feedback.emit("收藏未修改，请先移除部分已收藏语音。")
		return
	if not state.flush_player():
		feedback.emit(state.player_notice)
	if playing_id == entry.id and (_favorites_only or entry.id != entry.assetId):
		_stop_playback()
	var prior := scroll.scroll_vertical
	show_page(_index)
	if not _rows.is_empty():
		var row := _rows[mini(index, _rows.size() - 1)] as AudioRow
		row._favorite.grab_focus()
	scroll.scroll_vertical = prior


func _dispatch(action: String) -> void:
	if _paused or not is_visible_in_tree():
		return
	match action:
		"voiceStop", "musicStop": _stop_playback()
		"voiceFilter":
			_favorites_only = not _favorites_only
			show_page(0)
		"musicPrevious": _step(-1)
		"musicNext": _step(1)
		"musicPlayPause":
			if playing_id.is_empty():
				_step(1)
			else:
				_music_paused = not _music_paused
				_audio.pause_audition(_music_paused)
		"musicLoop": _loop = not _loop
		"musicShuffle":
			_shuffle = not _shuffle
			_order_entries()
		_:
			super._dispatch(action)
			return
	_sync_audio()
