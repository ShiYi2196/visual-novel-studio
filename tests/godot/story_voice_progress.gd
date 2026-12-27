extends RefCounted

const StoryState = preload("res://story_state.gd")
const SaveFile = preload("res://story_save_file.gd")
const FILE := "user://voice-progress.vnsq"
const WIND := "line:pier:wind"
const BOAT := "line:river:boat"


static func run(directory: String, check: Callable) -> void:
	var isolated := directory.path_join("profile") + "/"
	var user_dir := ProjectSettings.globalize_path("user://").replace("\\", "/")
	if not user_dir.begins_with(isolated):
		check.call(false, "语音进度夹具的玩家目录未隔离")
		return
	var book := {"release": true, "quickSave": {"file": FILE, "signature": "a".repeat(64)},
		"variables": {}, "preferences": {"textSpeed": 20}, "sessionPreferences": {
			"speed": {"key": "textSpeed", "name": "字速", "writable": true, "limit": {"min": 0}}}}
	var profile := SaveFile.new(FILE + ".player", "VNSP1", FILE.sha256_buffer())
	var previous := {"variables": {}, "options": {"speed": 25}, "unlocked": {}, "presented": {}, "read": {}}
	var written := profile.write(var_to_bytes(previous))
	check.call(written, "写入旧玩家数据失败")
	var state := StoryState.new()
	state.setup(book)
	check.call(state.player_notice.is_empty() and state.heard_audio.is_empty() and state.voice_favorites.is_empty()
		and state.preferences.textSpeed == 25, "旧玩家数据未保留设置或没有初始化空的语音进度")
	for invalid in ["", " ", "a:b", "line::wind", "line:pier:", "line:pier:wind:extra", "a".repeat(65)]:
		state.hear_audio(invalid)
		var changed := state.toggle_voice_favorite(invalid)
		check.call(not changed, "接受了非法收藏 ID " + invalid)
	state.hear_audio(WIND)
	check.call(state.heard_audio.is_empty() and state.voice_favorites.is_empty() and not state._player_dirty, "非法 ID 污染玩家进度")
	state.hear_audio("reading")
	var flushed := state.flush_player()
	check.call(flushed and not state._player_dirty, "仅已听记录变化时未保存")
	state.hear_audio("reading")
	check.call(not state._player_dirty, "重复播放触发重复保存")
	for identity in [WIND, "reading", BOAT, WIND, WIND]:
		var changed := state.toggle_voice_favorite(identity)
		check.call(changed, "无法切换收藏 " + identity)
	flushed = state.flush_player()
	var saved := SaveFile.decode_record(profile.read())
	check.call(flushed and saved.get("voiceFavorites") == ["reading", BOAT, WIND] and saved.get("heardAudio") == {"reading": true},
		"玩家档没有按顺序保存独立的音频与台词 ID")
	var reopened := StoryState.new()
	reopened.setup(book)
	check.call(reopened.player_notice.is_empty() and reopened.heard_audio == {"reading": true}
		and reopened.voice_favorites == ["reading", BOAT, WIND] and reopened.preferences.textSpeed == 25, "重新读取语音进度或玩家选项失败")
	for identity in ["reading", BOAT, WIND]:
		var removed := reopened.toggle_voice_favorite(identity)
		check.call(removed, "取消收藏失败 " + identity)
	flushed = reopened.flush_player()
	state.setup(book)
	check.call(flushed and state.voice_favorites.is_empty() and state.heard_audio == {"reading": true}, "清空收藏后重开丢失已听进度或恢复了旧收藏")
	state.setup({})
	check.call(state.voice_favorites.is_empty() and state.heard_audio.is_empty(), "重新初始化时语音进度跨作品泄漏")
	_check_limits(book, previous, check)
	for invalid in [{"heardAudio": []}, {"heardAudio": {"reading": 1}}, {"heardAudio": {"": true}},
			{"heardAudio": {42: true}}, {"heardAudio": {"line:pier:wind": true}}, {"voiceFavorites": {}},
			{"voiceFavorites": [WIND, WIND]}, {"voiceFavorites": [false]}, {"voiceFavorites": ["line:pier:"]}]:
		var damaged := var_to_bytes(saved.merged(invalid, true))
		written = profile.write(damaged)
		state.setup(book)
		check.call(written and not state.player_notice.is_empty() and state.preferences.textSpeed == 20
			and state.voice_favorites.is_empty() and state.heard_audio.is_empty(), "损坏的语音进度被部分应用 " + str(invalid))
		state.hear_audio("whistle")
		state.flush_player()
		check.call(profile.read() == damaged, "后续播放覆盖了损坏的玩家档")


static func _check_limits(book: Dictionary, previous: Dictionary, check: Callable) -> void:
	var state := StoryState.new()
	state.setup(book)
	var heard := {}
	var favorites := []
	for index in StoryState.MAX_HEARD_AUDIO:
		heard["sound_%d" % index] = true
	for index in StoryState.MAX_VOICE_FAVORITES:
		favorites.append("voice_%d" % index)
	state.heard_audio = heard
	state.voice_favorites = favorites
	check.call(state._valid_player(book, previous.merged({"heardAudio": heard, "voiceFavorites": favorites})), "刚好达到上限时无法读取进度")
	state.hear_audio("extra")
	var changed := state.toggle_voice_favorite("extra")
	check.call(not changed and not state._player_dirty and not heard.has("extra") and not favorites.has("extra"), "达到上限后仍增加了语音进度")
	var removed := state.toggle_voice_favorite("voice_0")
	var added := state.toggle_voice_favorite(BOAT)
	check.call(removed and added and favorites.size() == StoryState.MAX_VOICE_FAVORITES and favorites.back() == BOAT,
		"收藏已满后无法取消并添加新台词")
	heard.extra = true
	favorites.append("extra")
	check.call(not state._valid_player(book, previous.merged({"heardAudio": heard})), "接受了超大已听记录")
	check.call(not state._valid_player(book, previous.merged({"voiceFavorites": favorites})), "接受了超大收藏列表")
