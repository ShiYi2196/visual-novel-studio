extends RefCounted

const Reading = preload("res://reading.gd")
const SaveFile = preload("res://story_save_file.gd")
const PageInstance = preload("res://ui_page_instance.gd")
const PageTriggers = PageInstance.PageTriggers
const PageProperties = PageInstance.PageProperties
const PageCall = preload("res://ui_page_call.gd")
const MAX_INTRO_REVISIONS := 128
const MAX_HEARD_AUDIO := 16384
const MAX_VOICE_FAVORITES := 4096
const AUDIO_ID := "[a-z][a-z0-9_]{0,63}"

var _audio_id := RegEx.create_from_string("\\A" + AUDIO_ID + "\\z")
var _favorite_id := RegEx.create_from_string("\\A(?:line:" + AUDIO_ID + ":)?" + AUDIO_ID + "\\z")

class PlayerReading extends Reading:
	var dirty := false

	func mark_read(node_id: String, line_id: String) -> void:
		if not _read.get(node_id, {}).has(line_id):
			super.mark_read(node_id, line_id)
			dirty = true

	func progress() -> Dictionary:
		return _read

	func restore_progress(saved: Dictionary) -> void:
		_read = saved
		dirty = false


signal preferences_changed(audio: bool, reading: bool, opacity: bool)
signal variable_changed(identity: String)
signal voice_favorite_changed(identity: String, favorite: bool)
signal interface_changed
signal page_opened(page: Dictionary)

var reading := PlayerReading.new()
var interface_visible := true:
	set(value):
		if interface_visible != value:
			interface_visible = value
			interface_changed.emit()
var player_notice := ""
const DataTables = preload("res://data_tables.gd")
var tables := DataTables.new({})
var variables: Dictionary = {}
var current_page := PageInstance.new()
var page_id: String:
	get: return current_page.id
var page_values: Dictionary:
	get: return current_page.values
var page_triggers: PageTriggers:
	get: return current_page.triggers
var page_properties: PageProperties:
	get: return current_page.properties
var page_inputs := {}
var page_outputs := {}
var page_bindings: Array = []
var page_result := ""
var page_completion := {}
var is_game_page := false
var hud_properties := PageProperties.new()
var hud_id := ""
var unlocked_assets: Dictionary = {}
var presented_images: Dictionary = {}
var heard_audio: Dictionary = {}
var voice_favorites: Array = []
var visited_nodes: Dictionary = {}
var preferences: Dictionary = {}
var _book: Dictionary
var _player_ids: Array = []
var _bindings: Array = []
var _uses := {}
var _session_preferences: Dictionary = {}
var _menu_preferences := {}
var _option_slots := {}
var _options := {}
var _player_file: SaveFile
var _player_dirty := false
var _launch_intro_completed := false
var _profile_intro_completed := false
var _intro_revisions: Array[String] = []


func setup(book: Dictionary) -> void:
	_book = book
	var hud: Dictionary = book.get("hud", {})
	hud_id = hud.get("pageId", "")
	hud_properties.setup(hud)
	interface_visible = true
	open_page({})
	tables = DataTables.new(book, _commit_table)
	variables = book.get("variables", {}).duplicate()
	unlocked_assets = {}
	presented_images = {}
	heard_audio = {}
	voice_favorites = []
	visited_nodes = {}
	preferences = book.get("preferences", {}).duplicate(true)
	_player_ids = book.get("playerVariableIds", [])
	_bindings = book.get("settingBindings", [])
	_session_preferences = book.get("sessionPreferences", {})
	_menu_preferences.clear()
	_option_slots.clear()
	for identity in _session_preferences:
		var slot: Dictionary = _session_preferences[identity]
		if slot.get("writable", false):
			_register_option(identity, slot)
	for slot: Dictionary in book.get("menuPreferences", []):
		_menu_preferences[slot.identity] = slot
		_register_option(slot.identity, slot)
	var window_options: Array = book.get("preferencesPage", {}).get("windowOptions", []) + book.get("voiceSettingsPage", {}).get("windowOptions", [])
	for option: Dictionary in window_options:
		if _menu_preferences.has(option.identity):
			continue
		var link: Dictionary = book.get("windowSettings", {}).get(option.key, {})
		var slot := option.merged({"fixed": link.has("constant")})
		if link.has("parameterId"):
			slot.parameterId = link.parameterId
		_menu_preferences[slot.identity] = slot
		_register_option(slot.identity, slot)
	_options = {}
	_player_file = null
	_player_dirty = false
	_launch_intro_completed = false
	_profile_intro_completed = false
	_intro_revisions.clear()
	player_notice = ""
	_uses.clear()
	for slot: Dictionary in _bindings:
		for key in ["parameterId", "activeId"]:
			if slot.has(key):
				_uses.get_or_add(slot[key], []).append(slot)
	reading.setup(preferences)
	reading.can_skip = false
	reading.dirty = false
	var path := SaveFile.release_path(book)
	if not path.is_empty():
		_player_file = SaveFile.new(path + ".player", "VNSP1", path.sha256_buffer())
		_load_player(book)
		if not player_notice.is_empty():
			_player_file = null
			player_notice += "，本次运行不会覆盖原文件"
		reading.apply_preferences(preferences)


func _register_option(identity: String, slot: Dictionary) -> void:
	if slot.has("activeId") or (not slot.has("parameterId") and not slot.get("fixed", false)):
		_option_slots[identity] = slot


static func same_value_type(initial: Variant, value: Variant) -> bool:
	if initial is float or initial is int:
		return (value is float or value is int) and is_finite(value)
	return (initial is bool and value is bool) or (initial is String and value is String)


static func valid_page_values(page: Dictionary, values: Variant) -> bool:
	var defaults: Dictionary = page.get("pageDefaults", {})
	if not values is Dictionary or defaults.size() != values.size():
		return false
	for key in values:
		if not key is String or not same_value_type(defaults.get(key), values[key]):
			return false
	return true


static func story_page(book: Dictionary, kind: String, dialogue_id: String = "") -> Dictionary:
	var ui: Dictionary = book.get("ui", {})
	if kind == "dialogue" and not dialogue_id.is_empty():
		return ui.dialogues[dialogue_id]
	return ui.get(kind, ui.get(kind + "Events", {}))


func open_page(page: Dictionary) -> void:
	var had_values := not page_values.is_empty() or not page_properties.overrides.is_empty()
	_setup_interface(page)
	current_page = PageInstance.new(page)
	page_opened.emit(page)
	if had_values or not page_values.is_empty():
		variable_changed.emit("")


func _setup_interface(page: Dictionary) -> void:
	page_inputs = page.get("inputs", {})
	page_outputs = page.get("outputs", {}).duplicate(true)
	page_bindings = []
	page_result = ""
	page_completion = {}
	is_game_page = page.has("outputs") and page.has("inputs")


static func valid_variables(book: Dictionary, values: Dictionary, player: bool) -> bool:
	var defaults: Dictionary = book.get("variables", {})
	var players: Array = book.get("playerVariableIds", [])
	var expected := players.size() if player else defaults.size() - players.size()
	if values.size() != expected:
		return false
	for key in values:
		if not key is String or (key in players) != player or not same_value_type(defaults.get(key), values[key]):
			return false
	for binding: Dictionary in book.get("settingBindings", []):
		if binding.has("parameterId") and values.has(binding.parameterId) and not _value_problem(binding, values[binding.parameterId]).is_empty():
			return false
	return true


static func _valid_intro_revision(revision: Variant) -> bool:
	return revision is String and revision.length() <= 120


func _valid_audio_progress(heard: Variant, favorites: Variant) -> bool:
	if not heard is Dictionary or heard.size() > MAX_HEARD_AUDIO:
		return false
	if not favorites is Array or favorites.size() > MAX_VOICE_FAVORITES:
		return false
	for asset_id in heard:
		if not asset_id is String or _audio_id.search(asset_id) == null or not is_same(heard[asset_id], true):
			return false
	var seen := {}
	for identity in favorites:
		if not identity is String or _favorite_id.search(identity) == null or seen.has(identity):
			return false
		seen[identity] = true
	return true


func _valid_player(book: Dictionary, saved: Variant) -> bool:
	if not saved is Dictionary:
		return false
	for key in ["variables", "options", "unlocked", "presented", "read"]:
		if not saved.get(key) is Dictionary:
			return false
	if not valid_variables(book, saved.variables, true) or saved.unlocked.size() > 4096:
		return false
	if not _valid_audio_progress(saved.get("heardAudio", {}), saved.get("voiceFavorites", [])):
		return false
	var revisions: Variant = saved.get("introVersions", [])
	if not saved.get("introProfile", false) is bool or not revisions is Array or revisions.size() > MAX_INTRO_REVISIONS:
		return false
	var seen := {}
	for revision in revisions:
		if not _valid_intro_revision(revision) or seen.has(revision):
			return false
		seen[revision] = true
	for identity in saved.options:
		if not identity is String or not _option_slots.has(identity):
			return false
		if not _value_problem(_option_slots[identity], saved.options[identity]).is_empty():
			return false
	if not saved.get("visited", {}) is Dictionary:
		return false
	for collection: Dictionary in [saved.unlocked, saved.presented, saved.get("visited", {})]:
		for identity in collection:
			if not identity is String or identity.is_empty() or not is_same(collection[identity], true):
				return false
	for node_id in saved.read:
		if not node_id is String or node_id.is_empty() or not saved.read[node_id] is Dictionary:
			return false
		for line_id in saved.read[node_id]:
			if not line_id is String or line_id.is_empty() or not is_same(saved.read[node_id][line_id], true):
				return false
	return true


func _load_player(book: Dictionary) -> void:
	var payload := _player_file.read()
	if payload.is_empty():
		player_notice = _player_file.notice.replace("快存", "玩家数据")
		return
	var saved := SaveFile.decode_record(payload)
	if not _valid_player(book, saved):
		player_notice = "玩家数据损坏或与当前作品不匹配，已跳过读取"
		return
	variables.merge(saved.variables, true)
	_options = saved.options
	unlocked_assets = saved.unlocked
	presented_images = saved.presented
	heard_audio.assign(saved.get("heardAudio", {}))
	voice_favorites.assign(saved.get("voiceFavorites", []))
	visited_nodes = saved.get("visited", {})
	_profile_intro_completed = saved.get("introProfile", false)
	_intro_revisions.assign(saved.get("introVersions", []))
	reading.restore_progress(saved.read)
	var settings := _bindings.duplicate()
	for identity in _options:
		var slot: Dictionary = _option_slots[identity]
		if not slot.has("activeId"):
			settings.append(slot.merged({"constant": _options[identity]}))
	_update(settings, false)


func flush_player() -> bool:
	if _player_file == null or not (_player_dirty or reading.dirty):
		return true
	var player := {}
	for key in _player_ids:
		player[key] = variables[key]
	var data := {"variables": player, "options": _options, "read": reading.progress(),
		"unlocked": unlocked_assets, "presented": presented_images, "visited": visited_nodes}
	if not heard_audio.is_empty():
		data.heardAudio = heard_audio
	if not voice_favorites.is_empty():
		data.voiceFavorites = voice_favorites
	if _profile_intro_completed:
		data.introProfile = true
	if not _intro_revisions.is_empty():
		data.introVersions = _intro_revisions
	if not _player_file.write(var_to_bytes(data)):
		player_notice = "玩家设置和解锁进度保存失败，请检查磁盘空间和文件权限"
		return false
	_player_dirty = false
	reading.dirty = false
	player_notice = ""
	return true


func should_play_intro(startup: Dictionary) -> bool:
	if not startup.get("beforeTitle") is Array or startup.beforeTitle.is_empty():
		return false
	if startup.get("repeat") == "title":
		return startup.get("entry") in ["launch", "title", "newGame"]
	if startup.get("entry") != "launch":
		return false
	match startup.get("repeat"):
		"launch": return not _launch_intro_completed
		"profile": return not _profile_intro_completed
		"version":
			var revision: Variant = startup.get("revision")
			return _valid_intro_revision(revision) and revision not in _intro_revisions
	return false


func complete_intro(startup: Dictionary) -> void:
	if not should_play_intro(startup):
		return
	match startup.repeat:
		"launch":
			_launch_intro_completed = true
		"profile":
			_profile_intro_completed = true
			_player_dirty = true
		"version":
			if _intro_revisions.size() >= MAX_INTRO_REVISIONS:
				_intro_revisions.pop_front()
			_intro_revisions.append(startup.revision)
			_player_dirty = true


func can_select_chapter(identity: String, current_node_id: String) -> bool:
	if identity.is_empty() or not _book.nodes.has(identity):
		return false
	var page: Dictionary = _book.get("chapterSelectPage", {})
	for entry: Dictionary in page.get("entries", []):
		if entry.get("nodeId") != identity:
			continue
		if not page.get("lockUnread", false):
			return true
		for member: String in entry.members:
			if member == _book.entryId or member == current_node_id or visited_nodes.has(member):
				return true
		return false
	return false


func visit_node(identity: String) -> void:
	if not visited_nodes.has(identity):
		visited_nodes[identity] = true
		_player_dirty = true


func present_image(asset_id: String) -> void:
	if not asset_id.is_empty() and not presented_images.has(asset_id):
		presented_images[asset_id] = true
		_player_dirty = true


func hear_audio(asset_id: String) -> void:
	if heard_audio.has(asset_id) or heard_audio.size() >= MAX_HEARD_AUDIO or _audio_id.search(asset_id) == null:
		return
	heard_audio[asset_id] = true
	_player_dirty = true


func toggle_voice_favorite(identity: String) -> bool:
	if _favorite_id.search(identity) == null:
		return false
	var index := voice_favorites.find(identity)
	if index >= 0:
		voice_favorites.remove_at(index)
	elif voice_favorites.size() < MAX_VOICE_FAVORITES:
		voice_favorites.append(identity)
	else:
		return false
	_player_dirty = true
	voice_favorite_changed.emit(identity, index < 0)
	return true


func unlock(asset_id: String) -> String:
	if not unlocked_assets.has(asset_id) and unlocked_assets.size() >= 4096:
		return "本次试玩解锁的素材超过 4096 个。"
	if not unlocked_assets.has(asset_id):
		unlocked_assets[asset_id] = true
		_player_dirty = true
	return ""


func gallery_rows(groups: Array, matches: Callable) -> Array:
	var rows := []
	for group: Dictionary in groups:
		var images: Array[String] = []
		var all_images: Array[String] = []
		for variant: Dictionary in group.variants:
			all_images.append(variant.id)
			var available := unlocked_assets.has(variant.id) or presented_images.has(variant.id)
			if variant.has("condition"):
				available = matches.call(variant.condition)
			if available:
				images.append(variant.id)
		var thumbnail_id := str(group.get("thumbnailAssetId", ""))
		if images.is_empty() or thumbnail_id.is_empty() or thumbnail_id in all_images and not thumbnail_id in images:
			thumbnail_id = images[0] if not images.is_empty() else ""
		rows.append({"name": group.name if not images.is_empty() else "未解锁", "images": images,
			"thumbnailAssetId": thumbnail_id})
	return rows


func snapshot() -> Dictionary:
	var state := variables.duplicate()
	for key in _player_ids:
		state.erase(key)
	return state


func with_player_values(saved: Dictionary) -> Dictionary:
	var restored := saved.duplicate()
	for key in _player_ids:
		if variables.has(key):
			restored[key] = variables[key]
	return restored


func restore(saved: Dictionary, page: Dictionary = {}, values: Dictionary = {}, timers: Array = [], properties: Dictionary = {}, outputs: Dictionary = {}) -> bool:
	if not is_same(saved, _book.get("variables")) and not valid_variables(_book, saved, false):
		return false
	if not restore_page(page, values, timers, properties, outputs):
		return false
	variables = with_player_values(saved)
	_update(_bindings)
	variable_changed.emit("")
	return true


func restore_page(page: Dictionary, values: Dictionary, timers: Array, properties: Dictionary, outputs: Dictionary) -> bool:
	if not valid_page_values(page, values) or not PageTriggers.valid(page, timers) or not PageProperties.valid(page, properties):
		return false
	if not PageCall.valid(page.get("outputs", {}), outputs):
		return false
	_setup_interface(page)
	page_outputs = outputs.duplicate(true)
	current_page = PageInstance.new(page, values, timers, properties)
	page_opened.emit(page)
	return true


func read_preference(identity: String) -> Variant:
	return _preference_value(_session_preferences.get(identity, {}))


func read_menu_preference(identity: String) -> Variant:
	return _preference_value(_menu_preferences.get(identity, {}))


func reset_menu_preferences() -> String:
	var changes: Dictionary = _book.get("preferencesPage", {}).get("reset", {})
	var problem := commit_variables(changes)
	if not problem.is_empty():
		return problem
	_options.clear()
	_player_dirty = true
	preferences = _book.preferences.duplicate(true)
	_update(_bindings, false)
	preferences_changed.emit(true, true, true)
	return ""


func _preference_value(slot: Dictionary) -> Variant:
	if slot.is_empty():
		return null
	if slot.key in ["fullscreen", "windowSize"]:
		var link: Dictionary = _book.windowSettings[slot.key]
		if link.has("parameterId"):
			return variables[link.parameterId]
		return link.get("constant", _options.get(slot.identity, slot.initial))
	if slot.has("characterId"):
		return preferences.characterVolumes.get(slot.characterId, preferences.characterVolume)
	return preferences.get(slot.key)


func menu_preference_writable(identity: String) -> bool:
	var slot: Dictionary = _menu_preferences.get(identity, {})
	return not slot.is_empty() and (not slot.fixed or (slot.has("activeId") and not variables[slot.activeId]))


func write_menu_preference(identity: String, value: Variant) -> String:
	var slot: Dictionary = _menu_preferences.get(identity, {})
	if slot.is_empty():
		return "当前菜单没有此设置。"
	if not menu_preference_writable(identity):
		return slot.name + "由作品固定，无法修改。"
	if slot.type == "number" and (not (value is int or value is float) or value < slot.min or value > slot.max):
		return slot.name + "超出菜单可调范围。"
	return _write_preference(identity, slot, value)


func write_preference(identity: String, value: Variant) -> String:
	var slot: Dictionary = _session_preferences.get(identity, {})
	if not slot.get("writable", false):
		return "当前试玩未开放此玩家选项的写入。"
	return _write_preference(identity, slot, value)


func _write_preference(identity: String, slot: Dictionary, value: Variant) -> String:
	var inactive: bool = slot.has("activeId") and not variables[slot.activeId]
	if not inactive:
		if slot.has("parameterId"):
			return write(slot.parameterId, value)
		if slot.has("activeId"):
			return slot.name + "使用固定值，请先关联普通参数。"
	var problem := _value_problem(slot, value)
	if not problem.is_empty():
		return problem
	if _options.get(identity) != value:
		_options[identity] = value
		_player_dirty = true
	var change := {"key": slot.key, "constant": value}
	if slot.has("characterId"):
		change.characterId = slot.characterId
	_update([change])
	return ""


static func _value_problem(slot: Dictionary, value: Variant) -> String:
	if slot.key == "windowSize":
		if not value is String or not slot.get("options", []).has(value):
			return "窗口分辨率不在可选范围内。"
	elif not slot.has("limit"):
		if not value is bool:
			return slot.name + "需要开关值，原值已保留。"
	elif not (value is int or value is float) or not is_finite(value) or value < slot.limit.min or value > slot.limit.get("max", INF):
		var requirement := "需要 0 到 1 之间的数值" if slot.limit.has("max") else "需要非负数值"
		return slot.name + requirement + "，原值已保留。"
	return ""


func check_write(key: String, value: Variant) -> String:
	if not variables.has(key):
		return "写入的参数已不存在：" + key
	var slots: Array = _uses.get(key, [])
	for slot: Dictionary in slots:
		if slot.get("parameterId") == key:
			var problem := _value_problem(slot, value)
			if not problem.is_empty():
				return problem
		elif not value is bool:
			return slot.name + "的启用状态需要开关值，原值已保留。"
	if not same_value_type(variables[key], value):
		return "参数类型不匹配或数值无效：" + key
	return ""


func write(key: String, value: Variant) -> String:
	var problem := check_write(key, value)
	if not problem.is_empty():
		return problem
	var changed: bool = variables[key] != value
	if changed and key in _player_ids:
		_player_dirty = true
	variables[key] = value
	var slots: Array = _uses.get(key, [])
	if not slots.is_empty():
		_update(slots)
	if changed and variable_changed.has_connections():
		variable_changed.emit(key)
	return ""


func commit_blueprint_outputs(bindings: Dictionary, results: Dictionary) -> String:
	var changes := {}
	for output_id: String in bindings:
		if not results.has(output_id):
			continue
		var target: String = bindings[output_id]
		if changes.has(target):
			return "多个输出不能写入同一个故事参数。"
		changes[target] = results[output_id]
	return commit_variables(changes)


func _commit_table(writes: Dictionary, staged: DataTables) -> String:
	return commit_variables(writes, [], {}, null, null, staged)


func commit_variables(changes: Dictionary, changed_keys: Array[String] = [], page_changes: Dictionary = {}, properties: PageProperties = null, panel: PageInstance = null, staged: DataTables = null) -> String:
	var table_changed := staged != null and staged.revision > 0
	if staged != null and (table_changed or staged.read_state) and staged.base_revision != tables.revision:
		return "数据表状态已更新，请重新操作。"
	var affected := {}
	for key: String in changes:
		var problem := check_write(key, changes[key])
		if not problem.is_empty():
			return problem
		if variables[key] != changes[key]:
			changed_keys.append(key)
		for slot: Dictionary in _uses.get(key, []):
			affected[slot.identity] = slot
	var target := current_page if panel == null else panel
	if table_changed:
		tables.changes = staged.changes
		tables.revision += 1
	var page_changed := target.apply(page_changes, properties)
	variables.merge(changes, true)
	for key in changed_keys:
		if key in _player_ids:
			_player_dirty = true
	if not affected.is_empty():
		_update(affected.values())
	if page_changed and panel != null:
		panel.changed.emit()
	if table_changed or page_changed and panel == null:
		variable_changed.emit("")
	elif variable_changed.has_connections():
		for key in changed_keys:
			variable_changed.emit(key)
	return ""


func _update(slots: Array, notify: bool = true) -> void:
	var audio := false
	var reading_changed := false
	var speed_changed := false
	var opacity := false
	for slot: Dictionary in slots:
		var active: bool = not slot.has("activeId") or variables[slot.activeId]
		var value: Variant = variables[slot.parameterId] if slot.has("parameterId") else slot.constant
		if not active:
			value = _options.get(slot.identity, slot.get("fallback"))
		if slot.has("characterId"):
			var volumes: Dictionary = preferences.characterVolumes
			if value != null:
				if volumes.get(slot.characterId) == value:
					continue
				volumes[slot.characterId] = value
			elif not volumes.erase(slot.characterId):
				continue
			audio = true
			continue
		if preferences.get(slot.key) == value:
			continue
		if slot.key in ["fullscreen", "windowSize"]:
			if notify:
				preferences_changed.emit(false, false, false)
			continue
		preferences[slot.key] = value
		match slot.key:
			"autoForwardTime", "skipAll", "voiceSustain": reading_changed = true
			"dialogueOpacity": opacity = true
			"textSpeed": speed_changed = true
			_: audio = true
	if notify and (audio or reading_changed or opacity or speed_changed):
		preferences_changed.emit(audio, reading_changed, opacity)
