extends SceneTree

const PlayerScene = preload("res://main.tscn")
const StagePage = preload("res://stage_page.gd")
const RecordRow = preload("res://stage_record_row.gd")
const CITY_MUSIC := "ai_story_music_city"
const OPENING_SHOTS := ["01-opening-narration", "02-opening-sulianyan", "03-opening-fangzhiyou", "04-opening-styled"]

var _player: Node
var _output := ""
var _failed := false
var _observed_music := CITY_MUSIC
var _track_duration := 0.0


func _initialize() -> void:
	_run.call_deferred()


func _check(valid: bool, message: String) -> void:
	if valid or _failed:
		return
	_failed = true
	push_error(message)
	quit(1)


func _capture(name: String) -> void:
	await process_frame
	await RenderingServer.frame_post_draw
	var image := root.get_texture().get_image()
	_check(not image.is_empty() and image.save_png(_output.path_join(name + ".png")) == OK, "截图保存失败 " + name)


func _key(code: Key) -> void:
	for down in [true, false]:
		var event := InputEventKey.new()
		event.keycode = code
		event.pressed = down
		root.push_input(event, true)


func _move_pointer(point: Vector2) -> void:
	var motion := InputEventMouseMotion.new()
	motion.position = point
	motion.global_position = point
	root.push_input(motion, true)


func _click(button: Button) -> void:
	_check(button != null and button.is_visible_in_tree() and not button.disabled, "按钮不可操作")
	if _failed:
		return
	await _click_center(button)


func _click_center(control: Control) -> void:
	await _click_at(control, control.size * 0.5)


func _click_at(control: Control, local: Vector2, target := "") -> void:
	var point := control.get_global_transform_with_canvas() * local
	_move_pointer(point)
	if not target.is_empty() and root.gui_get_hovered_control() != control:
		var hovered := root.gui_get_hovered_control()
		var actual := str(hovered.get_path()) if hovered != null else "无控件"
		await _capture("title-collection-blocked")
		_check(false, "「%s」中心 %s 未命中按钮，实际命中 %s" % [target, point, actual])
		return
	for down in [true, false]:
		var event := InputEventMouseButton.new()
		event.button_index = MOUSE_BUTTON_LEFT
		event.pressed = down
		event.position = point
		event.global_position = event.position
		root.push_input(event, true)
	await process_frame
	await process_frame


func _button_action(parent: Node, action: String) -> Button:
	for child in parent.get_children():
		if child is Button and child.get_meta("action", "") == action and child.is_visible_in_tree():
			return child
		var found := _button_action(child, action)
		if found != null:
			return found
	return null


func _in_view(control: Control, clip: Control = null) -> bool:
	if control == null or not control.is_visible_in_tree() or not control.get_rect().has_area():
		return false
	var center := control.get_global_transform_with_canvas() * (control.size * 0.5)
	return root.get_visible_rect().has_point(center) and (clip == null or clip.get_global_rect().has_point(center))


func _author_return(page: StagePage, identity: String, title_id: String) -> Button:
	var button: Button = page._inputs.get(identity, {}).get("button")
	_check(_in_view(button) and not button.disabled and button.get_meta("component_id", "") == identity
		and button.get_meta("action", "") == "return",
		"作者返回按钮不可操作 " + identity)
	if _failed:
		return null
	var center := page.get_global_transform().affine_inverse() * button.get_global_rect().get_center()
	_check(center.x > page.size.x * 0.89 and center.y > page.size.y * 0.85, "作者返回按钮位置错误 " + identity)
	for item: Dictionary in page._items:
		if item.layer.id == title_id and _in_view(item.get("face")):
			var surface: StyleBox = item.face.get_theme_stylebox("panel")
			_check(surface is StyleBoxTexture and surface.texture != null, "作者页面标题图片未加载 " + title_id)
			return button
	_check(false, "作者页面标题不可见 " + title_id)
	return null


func _check_grid(page, columns: int, lines: int, label: String) -> void:
	_check(page != null and page.is_visible_in_tree(), label + "没有打开作者页面")
	if _failed:
		return
	var rows: Array = page._rows
	_check(rows.size() == columns * lines, label + "没有显示作者配置的全部格子")
	if _failed:
		return
	for index in rows.size():
		var row = rows[index]
		_check(_in_view(row.button, page.scroll), "%s第 %d 格按钮超出可视区域" % [label, index + 1])
		var area: Rect2 = row.get_global_rect()
		if index % columns != 0:
			var previous: Rect2 = rows[index - 1].get_global_rect()
			_check(area.position.x >= previous.end.x - 1.0 and absf(area.position.y - previous.position.y) < 1.0,
				"%s第 %d 格没有按列排布" % [label, index + 1])
		elif index >= columns:
			var above: Rect2 = rows[index - columns].get_global_rect()
			_check(area.position.y >= above.end.y - 1.0 and area.position.x > above.position.x + 1.0,
				label + "没有按作者设置错位排列")


func _manual_slot(number: int) -> RecordRow:
	var menu = _player.stage._game_menu
	for index in menu._record_entries.size():
		var entry: Dictionary = menu._record_entries[index]
		if not entry.get("automatic", false) and entry.slot == number:
			return menu._record_page._rows[index]
	_check(false, "未找到普通档 %02d" % number)
	return null


func _slots_return(mode: String, automatic_available: bool) -> Button:
	var menu = _player.stage._game_menu
	_check(paused and _player.story._browsing and menu.browsing() and menu.reading_menu() == "slots"
		and menu.slot_mode == mode and menu.slot_page == 0, "未打开存读档首页 " + mode)
	if _failed:
		return null
	var page = menu._record_page
	_check_grid(page, 5, 1, mode)
	if _failed:
		return null
	_check(menu._record_definition.get("fixedAutoSlot", false) and page._count == 11 and menu._record_entries.size() == page._rows.size()
		and _in_view(_button_action(page, "recordPage:1")), "固定自动档、存档格或页码错误 " + mode)
	if _failed:
		return null
	var automatic: Dictionary = menu._record_entries[0]
	_check(automatic.get("automatic", false) and automatic.slot == -2 and automatic.available == automatic_available,
		"固定首格自动档状态错误 " + mode)
	if mode == "load" or not automatic_available:
		_check(page._rows[0].button.disabled == (not automatic_available), "自动档读取按钮状态错误 " + mode)
	for slot in range(1, 5):
		var row = _manual_slot(slot)
		if _failed:
			return null
		_check(row._local.row.saveSlotLabel == "%02d" % slot and row.button.disabled == (mode == "load" and row._local.row.saveSlotEmpty),
			"%s普通档 %02d 编号或可用状态错误" % [mode, slot])
	return _author_return(page, "ai_save_back", "ai_" + mode + "_title")


func _first_choice_slots() -> void:
	var menu = _player.stage._game_menu
	_key(KEY_F4)
	await process_frame
	_slots_return("save", true)
	if _failed:
		return
	_check(not menu._record_definition.canLoadQuick, "首次出现剧情选择时自动档误写了快存")
	await _capture("first-choice-slots")


func _preferences_return() -> Button:
	var menu = _player.stage._game_menu
	_check(paused and _player.story._browsing and menu.reading_menu() == "preferences" and menu._panel is StagePage and _in_view(menu._panel),
		"没有打开设置面板")
	if _failed:
		return null
	var volume := menu._panel.control_for("musicVolume") as HSlider
	_check(_in_view(volume) and volume.editable and volume.get_meta("component_id", "") == "ai_settings_musicvolume",
		"作者设置页的音乐音量不可调")
	if _failed:
		return null
	var center: Vector2 = menu.get_global_transform().affine_inverse() * volume.get_global_rect().get_center() / menu.size
	_check(center.distance_to(Vector2(0.702, 0.302)) < 0.025, "音乐音量滑条偏离作者设置的位置")
	var resolution := menu._panel.control_for("windowSize") as OptionButton
	_check(_in_view(resolution) and not resolution.disabled and resolution.item_count > 1
		and resolution.get_meta("component_id", "") == "ai_settings_resolution",
		"设置页的窗口分辨率选择框不可用")
	return _author_return(menu._panel, "ai_settings_buttonback", "ai_settings_title")


func _preference_click(identity: String) -> void:
	var page: StagePage = _player.stage._game_menu._panel
	var button: Button = page._inputs.get(identity, {}).get("button")
	_check(_in_view(button) and button.get_meta("component_id", "") == identity, "设置页缺少作者按钮 " + identity)
	if not _failed:
		await _click(button)


func _check_preferences() -> void:
	var menu = _player.stage._game_menu
	var state = _player.story._state
	var volume: HSlider = menu._panel.control_for("musicVolume")
	var original := volume.value
	var target_ratio := 0.25 if volume.ratio > 0.5 else 0.75
	await _click_at(volume, volume.size * Vector2(target_ratio, 0.5))
	_check(not is_equal_approx(original, state.read_menu_preference("musicVolume"))
		and is_equal_approx(volume.value, state.read_menu_preference("musicVolume")), "点击音乐滑条没有写入玩家音量")
	volume.value = original
	_check(is_equal_approx(original, state.read_menu_preference("musicVolume")), "设置面板没有恢复原音量")
	if _failed:
		return
	var skip_all: bool = state.preferences.skipAll
	await _preference_click("ai_settings_skip_skipread" if skip_all else "ai_settings_skip_skipall")
	_check(state.preferences.skipAll != skip_all and menu.reading_menu() == "preferences", "点击跳过模式未写入设置")
	if _failed:
		return
	await _preference_click("ai_settings_initbutton")
	var confirmation = _player.stage._confirmation
	_check(confirmation.is_visible_in_tree() and confirmation.message == "恢复全部初始设置吗？" and paused and state.preferences.skipAll != skip_all,
		"恢复设置没有弹出二次确认，或在确认前已重置")
	if _failed:
		return
	await _capture("preferences-confirm")
	await _answer_confirmation("escape")
	_check(menu.reading_menu() == "preferences" and paused and state.preferences.skipAll != skip_all, "取消恢复设置没有保留当前选择")
	if _failed:
		return
	await _preference_click("ai_settings_skip_skipall" if skip_all else "ai_settings_skip_skipread")
	_check(state.preferences.skipAll == skip_all, "切换回原跳过模式未生效")
	if _failed:
		return
	await _preference_click("ai_settings_skip_skipread" if skip_all else "ai_settings_skip_skipall")
	await _preference_click("ai_settings_initbutton")
	_check(confirmation.is_visible_in_tree() and state.preferences.skipAll != skip_all, "再次恢复设置未等待玩家确认")
	if _failed:
		return
	await _click(confirmation._page.available_button(confirmation._definition.get("acceptButtonAction", "confirmYes")))
	_check(not confirmation.visible and menu.reading_menu() == "preferences" and paused and state.preferences.skipAll == skip_all
		and is_equal_approx(original, state.read_menu_preference("musicVolume")) and is_equal_approx(volume.value, original),
		"关闭设置前未恢复跳过模式和音乐音量")


func _to_choice() -> void:
	var steps := 0
	while not _failed and _player.story._waiting != "choice" and steps < 500:
		if _player.story._waiting == "line":
			_player.story.command("advance")
			_player.story.command("advance")
		_player.story.tick(1.0)
		steps += 1
		if steps % 12 == 0:
			await process_frame
	_check(_player.story._waiting == "choice", "剧情未到达预期选项 " + str(_player.story._node_id))


func _upcoming_texture(identity: String) -> int:
	var assets = _player.stage._assets
	for frame in 180:
		if assets._prepared.has(identity):
			return assets._prepared[identity].get_instance_id()
		if assets.resident_image(identity) != null:
			return assets.resident_image(identity).get_instance_id()
		await process_frame
	_check(false, "读上一句时没有准备好图片：" + identity)
	return 0


func _play_route(code: String, ending: String, unlock_id: String = "", use_mouse: bool = false) -> void:
	for index in range(code.length()):
		var character := code.substr(index, 1)
		_check(_player.story._waiting == "choice", "选择位置不符 " + code)
		if _failed:
			return
		if use_mouse:
			await _click(_player.stage._menu._options[int(character) - 1])
			_move_pointer(Vector2(8, 8))
		else:
			_key(KEY_1 if character == "1" else KEY_2)
		if index + 1 < code.length():
			await _to_choice()
		if _failed:
			return
	var expected := "ai_ending_" + ending
	var steps := 0
	var rain_id := 0
	var rain_checked := false
	while not _failed and _player.story._node_id != expected and steps < 800:
		if _player.story._waiting == "line":
			var node_id: String = _player.story._node_id
			if not unlock_id.is_empty() and node_id in ["ai_branch_stay", "ai_branch_leave"] and _player.story._line_index == 1 and rain_id == 0:
				rain_id = await _upcoming_texture("ai_story_home")
			if node_id == "ai_rain_courtyard" and not rain_checked and not unlock_id.is_empty():
				_check(rain_id != 0 and _player.stage._world._background._current.get_instance_id() == rain_id, "雨夜蓝图没有使用上一段准备好的背景")
				rain_checked = true
			_player.story.command("advance")
			_player.story.command("advance")
		_player.story.tick(0.25)
		steps += 1
		if steps % 12 == 0:
			await process_frame
	_check(_player.story._node_id == expected, "未到达预期结局 " + expected)
	_check(unlock_id.is_empty() or rain_checked, "没有检查到雨夜方院的换场")
	if not _failed:
		await _capture("ending-" + ending)
		_player.story.command("advance")
		_player.story.command("advance")
		for index in range(240):
			if _player.story._waiting == "title":
				break
			_player.story.tick(1.0)
			await process_frame
		_check(_player.story._waiting == "title" and _player.story._history.is_empty(), "结局后没有清空历史并返回标题 " + expected)
		if unlock_id.is_empty():
			_check(_player.story._variables.ai_caution == 0 and not _player.story._variables.ai_route_known, "返回标题后仍有上局的剧情变量")
		else:
			_check(_player.story._variables.ai_trust == 0, "返回标题后信任值没有重置")
			_check(_player.story._state.unlocked_assets.has(unlock_id), "结局未执行解锁指令 " + unlock_id)


func _collection_click(button: Button, label: String, locked := false) -> void:
	_check(_in_view(button), "收藏按钮不可见 " + label)
	if _failed:
		return
	_check(button.disabled == locked, label + ("应处于锁定状态" if locked else "应可点击"))
	if not _failed:
		await _click_at(button, button.size * 0.5, label)


func _open_collection(section: String) -> void:
	if _failed:
		return
	var menu = _player.stage._game_menu
	var source: Node = menu._gallery.record_page if menu.in_gallery() else menu._title
	await _collection_click(_button_action(source, section), "切换收藏页 " + section)
	_check(menu.reading_menu() == "gallery" and not menu._title.visible and menu.in_gallery()
		and menu._gallery.section == section and _in_view(menu._gallery.record_page), "点击后没有打开收藏页 " + section)
	if not _failed:
		_check(menu._gallery.playing_id.is_empty(), "切换收藏页后仍在试听 " + section)


func _check_music_page(index: int) -> void:
	if _failed:
		return
	var gallery = _player.stage._game_menu._gallery
	var count := 12 if index == 0 else 8
	_check(gallery != null and gallery.section == "music" and gallery._page == index and _in_view(gallery.record_page),
		"没有打开音乐第 %d 页" % (index + 1))
	if _failed:
		return
	var page = gallery.record_page
	_check(page._index == index and page._count == 2 and page._rows.size() == count,
		"音乐列表应有两页，第 %d 页应显示 %d 首" % [index + 1, count])
	for offset in page._rows.size():
		_check(_in_view(page._rows[offset].button, page.scroll), "第 %d 首音乐的试听按钮超出可见区域" % (index * 12 + offset + 1))


func _observe_story_music(source: Node) -> void:
	if source is AudioStreamPlayer and source.get("asset_id") == _observed_music and source.stream != null:
		_track_duration = source.stream.get_length()


func _track_player() -> AudioStreamPlayer:
	for source: AudioStreamPlayer in _player.find_children("*", "AudioStreamPlayer", true, false):
		if (source.get("asset_id") == _observed_music and source.stream != null and is_equal_approx(source.stream.get_length(), _track_duration)
				and source.playing and not source.stream_paused and source.has_stream_playback()):
			return source
	return null


func _wait_for_music() -> void:
	var deadline := Time.get_ticks_msec() + 2500
	var start := -1.0
	while Time.get_ticks_msec() < deadline:
		var source := _track_player()
		if source != null:
			if start < 0.0:
				start = source.get_playback_position()
			elif source.volume_linear > 0.0 and source.get_playback_position() > start + 0.02:
				return
		await process_frame
	_check(false, "剧情曲目试听未实际起播、没有音量或播放位置未前进")


func _locked_music(index: int, expected := "") -> void:
	var gallery = _player.stage._game_menu._gallery
	var source := _track_player()
	_check(gallery.playing_id == expected and (source == null) == expected.is_empty(), "点击锁定曲目前试听状态异常")
	if _failed:
		return
	await _collection_click(gallery.record_page._rows[index].button, "未解锁的第 %d 首音乐" % (index + 1), true)
	_check(gallery.section == "music" and gallery.playing_id == expected and _track_player() == source,
		"点击未解锁音乐改变了试听曲目或中断了播放")


func _empty_voices() -> void:
	if _failed:
		return
	var gallery = _player.stage._game_menu._gallery
	var page = gallery.record_page
	_check(gallery.section == "voiceCollection" and gallery.playing_id.is_empty() and page._rows.is_empty()
		and _in_view(page._empty, page.scroll) and not page._empty.text.strip_edges().is_empty(), "语音收藏没有显示空态提示")


func _audio_collections() -> void:
	if _failed:
		return
	var menu = _player.stage._game_menu
	_player._audio.child_entered_tree.disconnect(_observe_story_music)
	_check(_player.story._waiting == "title" and _track_duration > 0.0 and _player.story._state.heard_audio.has(_observed_music),
		"剧情返回标题后没有对应的已听记录：" + _observed_music)
	await _open_collection("gallery")
	await _open_collection("music")
	_check_music_page(0)
	if _failed:
		return
	var gallery = menu._gallery
	await _collection_click(_button_action(gallery.record_page, "recordPage:1"), "音乐第 2 页")
	_check_music_page(1)
	if _failed:
		return
	_move_pointer(Vector2(8, 8))
	await _capture("title-music-page-2")
	await _collection_click(_button_action(gallery.record_page, "recordPage:0"), "音乐第 1 页")
	_check_music_page(0)
	if _failed:
		return
	var heard: int = gallery.record_page._rows.find_custom(func(row): return row.identity == _observed_music)
	_check(heard >= 0 and gallery.playing_id.is_empty() and _track_player() == null and not gallery.record_page._rows[heard].button.disabled,
		"翻回首页应未在试听，且剧情听过的曲目应已解锁")
	var locked: int = gallery.record_page._rows.find_custom(func(row): return row.button.disabled)
	_check(locked >= 0 and locked != heard, "音乐首页缺少仍未解锁的曲目")
	if _failed:
		return
	await _locked_music(locked)
	if _failed:
		return
	await _capture("title-music-locked")
	await _collection_click(gallery.record_page._rows[heard].button, "剧情中听过的曲目")
	_check(gallery.playing_id == _observed_music, "未开始试听选中的剧情曲目")
	if _failed:
		return
	await _wait_for_music()
	if _failed:
		return
	await _locked_music(locked, _observed_music)
	if _failed:
		return
	_move_pointer(Vector2(8, 8))
	await _capture("title-music-playing")
	await _open_collection("voiceCollection")
	if _failed:
		return
	_empty_voices()
	_check(_track_player() == null, "切换到语音收藏后仍能听到音乐试听")
	_move_pointer(Vector2(8, 8))
	await _capture("title-voice-empty")
	await _open_collection("gallery")
	await _open_collection("voiceCollection")
	_empty_voices()
	await _open_collection("gallery")
	if _failed:
		return
	_check_grid(menu._gallery.record_page, 4, 2, "切回画廊")
	var back := _author_return(menu._gallery.record_page, "ai_gallery_buttonback", "ai_gallery_title")
	await _collection_click(back, "画廊返回标题")
	_check(not menu.in_gallery() and menu.reading_menu() == "title" and menu._title.is_visible_in_tree()
		and _player.story._waiting == "title", "切回画廊后作者返回按钮没有回到标题")


func _collection(ending_count: int) -> void:
	var menu = _player.stage._game_menu
	await _open_collection("gallery")
	if _failed:
		return
	var gallery = menu._gallery
	var page = gallery.record_page
	_check_grid(page, 4, 2, "画廊")
	if _failed:
		return
	var back := _author_return(page, "ai_gallery_buttonback", "ai_gallery_title")
	_check(gallery._rows.size() == 8 and _player.story._state.unlocked_assets.size() == ending_count, "收藏分组或显式解锁数有误")
	if _failed:
		return
	var boat := -1
	var shelter := -1
	for index in range(gallery._rows.size()):
		var images: Array = gallery._rows[index].images
		var row = page._rows[index]
		_check(row.button.disabled == images.is_empty() and row._local.row.galleryLocked == images.is_empty(),
			"画廊格子未反映解锁状态 %d" % index)
		if images.has("ai_story_boat"):
			boat = index
		if images.has("ai_story_shelter"):
			shelter = index
	_check((boat >= 0) == (ending_count >= 1) and (shelter >= 0) == (ending_count >= 2), "收藏出现未经过的结局或遗漏已解锁图片")
	if _failed:
		return
	if ending_count == 0:
		_check(gallery._unlocked == 0, "首次启动出现已解锁图片")
		await _capture("title-gallery")
		await _click(back)
		_check(menu.reading_menu() == "title" and menu._title.visible, "画廊作者返回按钮未回到标题")
		if _failed:
			return
		await _open_collection("gallery")
		if _failed:
			return
	elif ending_count == 1:
		_check(page._rows[boat].thumbnail != null, "已解锁的远舟缺少缩略图")
		await _click(page._rows[boat].button)
		_check(gallery._selected == boat and gallery.detail_image != null and gallery.detail_image.texture != null, "点选已解锁图片未打开大图")
		await _capture("gallery-detail")
		_key(KEY_ESCAPE)
		await process_frame
		_check(menu.in_gallery() and gallery._selected == -1 and page.is_visible_in_tree(), "大图未返回收藏列表")
	else:
		await _capture("gallery")
	_key(KEY_ESCAPE)
	await process_frame
	_check(menu.reading_menu() == "title" and menu._title.visible, "收藏未返回标题")


func _on_line(line_id: String, node_id := "opening") -> bool:
	var story = _player.story
	return story._waiting == "line" and story._node_id == node_id and story._line.get("id") == line_id and story._exit_elapsed < 0.0


func _opening_expression() -> Array[String]:
	var story = _player.story
	var uncleared: Array[String] = []
	var change: Dictionary = story._book.nodes.opening.lines[3].actions[0]
	var rule: Dictionary = change.get("rules", {}).get("expression", {})
	var duration := float(rule.get("duration", change.get("duration", 0.0)))
	_check(change.kind == "show" and change.get("wait", false) and duration > 0.0
		and rule.get("mode", change.get("transition")) == "dissolve", "夜宴初遇第四句缺少等待完成的表情渐变")
	if _failed:
		return uncleared
	_key(KEY_SPACE)
	for step in range(11):
		if step > 0:
			story.tick(duration / 10.0)
		var shot := "03-04-expression-%03d" % (step * 10)
		await _capture(shot)
		if _failed:
			return uncleared
		var dialogue = _player.stage._dialogue
		if step < 10 and (story._timeline.text_shown or dialogue._page == null or dialogue._page.speaker == null
				or not dialogue._body.get_parsed_text().is_empty()
				or not dialogue._rich_text._indicator_id.is_empty() or not dialogue._page.speaker.text.is_empty()):
			uncleared.append(shot)
	_check(_on_line(story._book.nodes.opening.lines[3].id) and story._timeline.text_shown, "表情渐变结束时第四句未开始")
	return uncleared


func _await_opening_line(expected: Dictionary) -> void:
	var story = _player.story
	var stage = _player.stage
	for step in range(240):
		if _failed:
			return
		if (_on_line(expected.id) and story._timeline.text_shown and not story._timeline.holding and story._remaining <= 0.0
				and not story._cover_wait and not stage._transition.visible and not story._scene.has("backdrop")
				and story._motion.snapshot().actors.is_empty() and stage.dialogue_visible()):
			return
		story.tick(0.05)
		await process_frame
	_check(false, "夜宴初遇演出未就绪 %s，当前 %s / %s / %s" % [expected.id, story._node_id, story._line.get("id"), story._waiting])


func _opening_line(index: int) -> void:
	var story = _player.story
	var stage = _player.stage
	var expected: Dictionary = story._book.nodes.opening.lines[index]
	await _await_opening_line(expected)
	if _failed:
		return
	var dialogue = stage._dialogue
	_check(dialogue._page != null and dialogue._page.is_visible_in_tree(), "夜宴初遇未使用自定义对话页 " + expected.id)
	if _failed:
		return
	stage.finish_text()
	await create_timer(0.6).timeout
	var body: RichTextLabel = dialogue._body
	var speaker: Label = dialogue._page.speaker
	var words := body.get_parsed_text().strip_edges().trim_suffix("\ufffc")
	_check(_on_line(expected.id) and story._line_index == index and stage.text_complete(), "补全文字时跳过了台词 " + expected.id)
	_check(body.get_parent() == dialogue._page.body and body.is_visible_in_tree() and words == expected.text
		and body.size.x > 0 and body.get_content_height() > 0 and body.get_content_height() <= body.size.y + 1
		and (body.visible_characters < 0 or body.visible_characters >= words.length()), "对白未完整显示 " + expected.id)
	if expected.speaker.is_empty():
		_check(speaker == null or not speaker.is_visible_in_tree() or speaker.text.is_empty(), "旁白显示了角色名")
	else:
		_check(speaker != null and speaker.is_visible_in_tree() and speaker.text == expected.speaker, "自定义对话页角色名错误 " + expected.id)
	_check(_button_action(dialogue, "auto") != null and not stage._game_menu.visible and not stage._history_view.visible, "对白按钮被隐藏或浮窗仍在显示")
	if index in [2, 3]:
		_check(dialogue._rich_text._indicator_id == story._variables.ai_dialogue_continue_image, "对白缺少继续标识 " + expected.id)
	if not _failed:
		await _capture(OPENING_SHOTS[index])
	if index == 3 and not _failed:
		body.hide()
		speaker.hide()
		await _capture("04-opening-empty")
		speaker.show()
		body.show()


func _dialogue_click(action: String, line_id: String) -> void:
	if _failed:
		return
	var button := _button_action(_player.stage._dialogue, action)
	_check(button != null and not button.disabled, "对话页按钮不可用 " + action)
	if _failed:
		return
	await _click(button)
	_check(_on_line(line_id), "点击对话页按钮推进了剧情 " + action)


func _map_mouse(control: Control, local: Vector2, code: MouseButton, down: bool) -> void:
	var event := InputEventMouseButton.new()
	event.button_index = code
	event.position = control.get_global_transform_with_canvas() * local
	event.global_position = event.position
	event.pressed = down
	root.push_input(event, true)


func _map_gesture(control: Control, start: Vector2, stop: Vector2) -> void:
	var transform := control.get_global_transform_with_canvas()
	_move_pointer(transform * start)
	var hits: Array[Vector2] = []
	var record_press := func(event: InputEvent) -> void:
		if event is InputEventMouseButton and event.button_index == MOUSE_BUTTON_LEFT and event.pressed:
			hits.append(event.position)
	control.gui_input.connect(record_press, CONNECT_ONE_SHOT)
	_map_mouse(control, start, MOUSE_BUTTON_LEFT, true)
	_check(not hits.is_empty() and hits[0].distance_to(start) < 1.0, "分支图未在目标位置收到鼠标按下事件")
	if stop != start:
		var motion := InputEventMouseMotion.new()
		motion.position = transform * stop
		motion.global_position = motion.position
		motion.relative = motion.position - transform * start
		motion.button_mask = MOUSE_BUTTON_MASK_LEFT
		root.push_input(motion, true)
	_map_mouse(control, stop, MOUSE_BUTTON_LEFT, false)
	await process_frame
	await process_frame


func _map_node(chart, node_id: String, locked := false, drag := Vector2.ZERO) -> String:
	for item: Dictionary in chart._canvas.nodes:
		if item.entry.id != node_id:
			continue
		var point: Vector2 = chart._canvas.get_transform() * item.rect.get_center()
		_check(item.locked == locked and Rect2(Vector2.ZERO, chart._viewport.size).has_point(point), "节点锁定状态或位置错误 " + node_id)
		if not _failed:
			await _map_gesture(chart._viewport, point, point + drag)
		return item.entry.name
	_check(false, "分支图缺少节点 " + node_id)
	return ""


func _dialogue_map(panel: Control) -> void:
	var chart = panel.get("_map")
	_check(chart != null and chart.is_visible_in_tree(), "剧情流程图未使用作品的分支图组件")
	if _failed:
		return
	var board = chart._canvas
	_check(board.current == "start" and board.nodes.size() == 6 and board.edges.size() >= 5, "当前位置、节点或连线不符")
	_check(board._horizontal != null and board._vertical != null and board._marker != null, "连线或当前位置标记图片未加载")
	_check(board.nodes.filter(func(item): return item.locked).size() == 5, "开场泄露了未到达的剧情")
	_check(chart._main._maximum > 0 and chart._main._track != null and chart._main._images.has("idle"), "没有使用作品的滚动条")
	_check(chart._side == null and chart._zoom_label == null and chart._scroll == Vector2.ZERO, "初始视口或隐藏的浏览控件状态不符")
	if _failed:
		return
	await _capture("local-flowchart")
	var center: Vector2 = chart._viewport.size * 0.5
	_map_mouse(chart._viewport, center, MOUSE_BUTTON_WHEEL_DOWN, true)
	_map_mouse(chart._viewport, center, MOUSE_BUTTON_WHEEL_DOWN, false)
	await process_frame
	_check(chart._scroll.x > 0 and chart._scroll.y == 0, "鼠标滚轮未沿横向主轴浏览")
	_key(KEY_HOME)
	var bar: Control = chart._main
	var start: Vector2 = bar._thumb_rect().get_center()
	await _map_gesture(bar, start, Vector2(bar.size.x - 1, start.y))
	_check(is_equal_approx(chart._scroll.x, bar._maximum), "拖到滑轨末端未显示结局列")
	await _capture("local-flowchart-end")
	_key(KEY_HOME)
	_check(chart._scroll == Vector2.ZERO, "返回起点后视口仍有偏移")
	await _click(_button_action(panel, "return"))


func _history_return() -> Button:
	var history = _player.stage._history_view
	var page = history.record_page
	_check(paused and _player.story._reviewing and history.is_visible_in_tree() and page != null and not page._rows.is_empty(),
		"回顾没有使用作者的记录列表")
	if _failed:
		return null
	var latest = page._rows.back()
	var words: String = _player.story._line.text
	_check(not words.is_empty() and latest._local.row.historyDialogue == words, "回顾末条记录与当前对白不符")
	var dialogue: Label = latest.get("_dialogue")
	_check(_in_view(dialogue, page.scroll) and dialogue.text == words, "回顾未显示当前完整对白")
	return _author_return(page, "ai_history_back", "ai_history_title")


func _dialogue_pages(line_id: String) -> void:
	var story = _player.story
	var stage = _player.stage
	var menu = stage._game_menu
	for action: String in ["preferences", "save", "load", "history"]:
		for escape: bool in [false, true]:
			await _dialogue_click(action, line_id)
			if _failed:
				return
			var back: Button
			match action:
				"preferences":
					back = _preferences_return()
					_check(story._reading.mode.is_empty(), "打开设置没有停止自动播放")
				"save", "load":
					back = _slots_return(action, false)
				"history":
					back = _history_return()
			if _failed:
				return
			if escape:
				_key(KEY_ESCAPE)
				await process_frame
			else:
				_move_pointer(Vector2(8, 8))
				await _capture("dialogue-" + action)
				await _click(back)
			_check(not paused and not story._browsing and not story._reviewing and not stage._history_view.visible
				and menu.reading_menu().is_empty() and not menu.visible and _on_line(line_id) and stage.dialogue_visible(),
				("Esc" if escape else "作者返回按钮") + "未从面板返回原句 " + action)
			if _failed:
				return


func _dialogue_buttons() -> void:
	var story = _player.story
	var stage = _player.stage
	var line_id: String = story._line.id
	await _dialogue_click("auto", line_id)
	_check(story._reading.mode == "auto", "自动播放按钮未开启自动模式")
	await _dialogue_click("auto", line_id)
	_check(story._reading.mode.is_empty(), "再次点击自动播放未关闭自动模式")
	await _dialogue_pages(line_id)
	if _failed:
		return
	for action: String in ["flowchart", "shortcut"]:
		if action == "shortcut":
			_key(KEY_A)
			await process_frame
		else:
			await _dialogue_click(action, line_id)
		_check(paused and story._browsing and stage._game_menu.reading_menu() == "flowchart"
			and stage._game_menu._panel.is_visible_in_tree() and story._reading.mode.is_empty(), "面板或快捷键未按作者设置打开 " + action)
		if _failed:
			return
		if action == "flowchart":
			await _dialogue_map(stage._game_menu._panel)
		else:
			_key(KEY_ESCAPE)
		await process_frame
		_check(not paused and not story._browsing and not stage._game_menu.visible and _on_line(line_id), "关闭面板未返回原句 " + action)
	await _dialogue_click("hideInterface", line_id)
	_check(stage._hidden and not stage._dialogue.is_visible_in_tree(), "隐藏界面按钮未隐藏对白")
	_move_pointer(Vector2(8, 8))
	if not _failed:
		await _capture("04-opening-hidden")
	_key(KEY_H)
	await process_frame
	_check(not stage._hidden and stage._dialogue._body.is_visible_in_tree() and _on_line(line_id), "恢复界面未回到原句")


func _open_map_on_first_line(node_id: String) -> void:
	var story = _player.story
	var stage = _player.stage
	var menu = stage._game_menu
	_check(not paused and not story._browsing and not menu.visible and not stage._confirmation.visible, "进入剧情后仍有菜单或确认框 " + node_id)
	var line_id: String = story._book.nodes[node_id].lines[0].id
	for step in range(120):
		if _failed:
			return
		if _on_line(line_id, node_id) and story._timeline.text_shown and not story._timeline.holding and story._remaining <= 0.0 and stage.dialogue_visible():
			stage.finish_text()
			await process_frame
			await _click(_button_action(stage._dialogue, "flowchart"))
			_check(_on_line(line_id, node_id) and paused and story._browsing and menu.reading_menu() == "flowchart"
				and menu._panel._map != null, "未从目标首句打开流程图 " + node_id)
			return
		story.tick(0.1)
		await process_frame
	_check(false, "未到达 %s 首句，当前 %s / %s" % [node_id, story._node_id, story._line.get("id")])


func _story_progress() -> Array:
	var story = _player.story
	return [story._waiting, story._node_id, story._line.get("id"), story._line_index, story._variables,
		story._history, story._reading.progress(), story._state.visited_nodes, story._state.unlocked_assets].duplicate(true)


func _same_map(chart, progress: Array) -> bool:
	var menu = _player.stage._game_menu
	return (paused and _player.story._browsing and not _player.stage._confirmation.visible and menu.reading_menu() == "flowchart"
		and menu._panel._map == chart and chart.is_visible_in_tree() and not chart.paused and _story_progress() == progress)


func _request_replay(chart, node_id: String, progress: Array) -> void:
	var caption := await _map_node(chart, node_id)
	var confirmation = _player.stage._confirmation
	_check(confirmation.is_visible_in_tree() and confirmation.message.contains(caption) and confirmation.message.contains("重新开始")
		and paused and _player.story._browsing
		and _story_progress() == progress, "重玩未弹出目标确认框或提前改变了进度 " + node_id)
	var readable := false
	var details := "未找到可见提示文字"
	for label: Label in confirmation.find_children("*", "Label", true, false):
		if label.is_visible_in_tree() and label.text == confirmation.message and label.text.contains("进度会丢失"):
			details = "%s，字号 %d，行高 %d，可见 %d/%d" % [label.size, label.get_theme_font_size("font_size"), label.get_line_height(), label.get_visible_line_count(), label.get_line_count()]
			readable = label.get_line_count() <= label.get_visible_line_count() and label.get_line_height() <= label.size.y and label.get_theme_font_size("font_size") >= 16
	_check(readable, "重玩确认框没有完整显示未保存进度提示：" + details)


func _shadow_frames(chart) -> void:
	var board = chart._canvas
	var graph: Dictionary = board._graph
	var originals: Array = graph.appearances
	var view: Dictionary = chart._views[chart._view_id]
	var variants := {
		"none": {"shadowOpacity": 0.0},
		"hard": {"shadowBlur": 0.0},
		"thin": {"shadowSpread": 0.0},
		"tint": {"shadowColor": "#ff000080", "shadowX": 24.0, "shadowY": -12.0},
	}
	for name: String in variants:
		graph.appearances = originals.duplicate(true)
		for look: Dictionary in graph.appearances:
			look.style.merge(variants[name], true)
		board.show_view(view)
		await _capture("flow-shadow-" + name)
		if name == "none":
			_check(board.get_child_count() == 0, "关闭阴影后仍然保留离屏纹理")
	graph.appearances = originals
	board.show_view(view)
	for step in 5:
		_key(KEY_MINUS)
	await _capture("flow-shadow-half")
	_check(is_equal_approx(chart._zoom, 0.5), "没有实际缩小流程图")
	var cached: Array = board.get_children()
	_check(not cached.is_empty() and cached.size() <= board.nodes.size(), "流程图阴影缓存数量异常")
	for step in 5:
		_key(KEY_EQUAL)
	_key(KEY_END)
	await process_frame
	await RenderingServer.frame_post_draw
	_check(is_equal_approx(chart._zoom, 1.0) and board.get_children().all(func(surface): return surface in cached), "缩放后未复用可见节点阴影")


func _local_replay() -> void:
	var menu = _player.stage._game_menu
	await _click(_button_action(menu, "flowchart"))
	_check(menu.reading_menu() == "flowchart" and menu._panel._map != null, "标题未重新打开流程图")
	if _failed:
		return
	await _map_node(menu._panel._map, "ai_branch_stay")
	await _open_map_on_first_line("ai_branch_stay")
	if _failed:
		return
	var chart = menu._panel._map
	var progress := _story_progress()
	_check(chart._canvas.current == "ai_branch_stay" and _player.story._history.size() == 1, "标题重玩未从留步叙旧首句开始")
	_check(chart._canvas.nodes.any(func(item): return item.entry.id == "ai_rain_courtyard" and item.seen), "重玩后丢失了雨夜方院的已读进度")
	await _map_node(chart, "ai_branch_leave", true)
	_check(_same_map(chart, progress), "点击锁定分支触发了重玩或改变了进度")
	if _failed:
		return
	_key(KEY_EQUAL)
	var origin: Vector2 = chart._scroll
	await _map_node(chart, "ai_rain_courtyard", false, Vector2(-120, 0))
	_check(_same_map(chart, progress) and chart._scroll.x > origin.x, "拖动已读节点未平移视口或触发了重玩")
	if _failed:
		return
	var scroll: Vector2 = chart._scroll
	var zoom: float = chart._zoom
	for answer: String in ["confirmNo", "escape"]:
		await _request_replay(chart, "ai_rain_courtyard", progress)
		if _failed:
			return
		if answer == "confirmNo":
			await _capture("local-flowchart-confirm")
		await _answer_confirmation(answer)
		_check(_same_map(chart, progress) and chart._canvas.current == "ai_branch_stay" and chart._scroll.is_equal_approx(scroll)
			and is_equal_approx(chart._zoom, zoom), "取消重玩未保留原图位置、缩放或进度 " + answer)
		if _failed:
			return
	await _click(_button_action(menu._panel, "return"))
	_check(not paused and not _player.story._browsing and not menu.visible and _story_progress() == progress, "取消重玩后关闭流程图未回到原句")


func _title_pages(preferences_shot: String) -> void:
	var menu = _player.stage._game_menu
	var book: Dictionary = _player.story._book
	_check(not book.get("preferencesPage", {}).is_empty(), "缺少作者设置页")
	for section: String in ["music", "voiceCollection"]:
		_check(book.get("recordPages", {}).get(section) is Dictionary, "运行包缺少收藏页 " + section)
	var lists := {"history": "ai_history_items", "gallery": "ai_gallery_items", "save": "ai_save_slots", "load": "ai_save_slots"}
	for kind: String in lists:
		var definition: Dictionary = book.get("recordPages", {}).get(kind, {})
		_check(definition.get("list", {}).get("id") == lists[kind], "没有使用作者列表控件 " + kind)
	if _failed:
		return
	await _click(_button_action(menu, "preferences"))
	var back := _preferences_return()
	if _failed:
		return
	await _check_preferences()
	if _failed:
		return
	_move_pointer(Vector2(8, 8))
	await _capture(preferences_shot)
	await _click(back)
	_check(not paused and not _player.story._browsing and menu.reading_menu() == "title" and menu._title.visible, "设置页作者返回按钮未回到标题")
	if _failed:
		return
	await _click(_button_action(menu, "preferences"))
	_preferences_return()
	_key(KEY_ESCAPE)
	await process_frame
	_check(not paused and not _player.story._browsing and menu.visible and _button_action(menu, "start") != null, "关闭设置后未回到标题")
	await _click(_button_action(menu, "load"))
	back = _slots_return("load", false)
	if _failed:
		return
	_check(menu._record_page._rows.all(func(row): return row.button.disabled) and not menu._record_definition.canLoadQuick,
		"首次打开应显示空档")
	await _capture("title-load-empty")
	await _click(back)
	_check(not paused and not menu.browsing() and menu.reading_menu() == "title" and menu._title.visible, "作者返回按钮没有关闭标题存档列表")
	if _failed:
		return
	await _collection(0)


func _local() -> void:
	_observed_music = "ai_story_music_wine"
	var menu = _player.stage._game_menu
	root.size = Vector2i(1600, 900)
	root.move_to_center()
	await process_frame
	await _capture("local-title")
	await _title_pages("local-preferences")
	if _failed:
		return
	_player._audio.child_entered_tree.connect(_observe_story_music)
	await _click(_button_action(menu, "start"))
	_move_pointer(Vector2(8, 8))
	if not _player.stage._clean:
		_key(KEY_F8)
	var uncleared: Array[String] = []
	var lines: Array = _player.story._book.nodes.opening.lines
	for index in OPENING_SHOTS.size():
		var pose: Dictionary = lines[index].actions[0]
		var prepared_id := 0
		if index > 0:
			prepared_id = await _upcoming_texture(pose.actor.assetId)
			_check(not _player.story._state.presented_images.has(pose.actor.assetId), "预读立绘时提前记录了图片展示")
			if _failed:
				return
		if index == 3:
			uncleared = await _opening_expression()
		elif index > 0:
			_key(KEY_SPACE)
		await _opening_line(index)
		if _failed:
			return
		if index > 0:
			var portrait = _player.stage._world._portraits.get(pose.id)
			_check(portrait != null and portrait._front.texture.get_instance_id() == prepared_id, "夜宴初遇第 %d 句没有使用上一句准备好的立绘" % (index + 1))
	await _dialogue_buttons()
	_check(uncleared.is_empty(), "换表情时对白、姓名或继续标识未清空，或第四句提前显示 %s" % [uncleared])
	if _failed:
		return
	await _to_choice()
	_check(_player.story._node_id == "ai_choice_demo", "本机模板未进入折扇选项")
	var choices = _player.stage._menu
	_check(choices._choice != null and choices._choice.is_visible_in_tree() and choices._options.size() == 2, "折扇选项未显示自定义双选项列表")
	if _failed:
		return
	_move_pointer(Vector2(8, 8))
	_player.story.tick(1.0)
	await create_timer(1.0).timeout
	var node: Dictionary = _player.story._book.nodes.ai_choice_demo
	var body: RichTextLabel = _player.stage._dialogue._body
	_check(body.is_visible_in_tree() and body.get_parsed_text().strip_edges().trim_suffix("\ufffc") == node.prompt, "折扇选项的提示语未显示在对话页")
	_check(_player.stage._dialogue._rich_text._indicator_id == _player.story._variables.ai_dialogue_continue_image, "选项旁白缺少继续提示")
	for index in choices._options.size():
		var option: Button = choices._options[index]
		var caption := option.find_children("*", "Label", true, false)
		_check(option.is_visible_in_tree() and not option.disabled and caption.size() == 1 and caption[0].is_visible_in_tree()
			and caption[0].text == node.choices[index].text, "折扇选项文字或状态错误 %d" % index)
	_check(not menu.visible and not _player.stage._history_view.visible and not _player.stage._transition.visible, "折扇选项仍被浮窗或转场遮挡")
	if _failed:
		return
	await _capture("local-choice")
	await _first_choice_slots()
	if _failed:
		return
	_key(KEY_ESCAPE)
	await process_frame
	_check(not paused and not menu.visible and choices.is_visible_in_tree() and _player.story._waiting == "choice"
		and _player.story._node_id == "ai_choice_demo", "关闭存档页未返回折扇选项")
	_key(KEY_F2)
	_check(_player.story._quick_save.notice.begins_with("已快存"), "分支快存失败")
	await _play_route("1", "good_perf", "ai_story_boat", true)
	if _failed:
		return
	await _explored_chart()
	if _failed:
		return
	await _collection(1)
	await _audio_collections()
	if _failed:
		return
	await _local_replay()
	if _failed:
		return
	_key(KEY_F3)
	_check(_player.story._waiting == "choice" and _player.story._node_id == "ai_choice_demo", "未读取分支前的快存")
	_check(_player.story._state.unlocked_assets.has("ai_story_boat"), "读取快存丢失了本次试玩解锁")
	await _play_route("2", "normal_perf", "ai_story_shelter")
	if not _failed:
		await _collection(2)


func _explored_chart() -> void:
	var menu = _player.stage._game_menu
	await _click(_button_action(menu, "flowchart"))
	_check(menu.panel_kind == "flowchart" and menu._panel._map != null, "从标题进入剧情流程图失败")
	if _failed:
		return
	var chart = menu._panel._map
	var visited: Array = chart._canvas.nodes.filter(func(item): return not item.locked).map(func(item): return item.entry.id)
	_check(visited.has("ai_branch_stay") and not visited.has("ai_branch_leave"), "返回标题后两条路线的已读情况错误")
	_check(chart._canvas.current.is_empty(), "标题查看进度时不应显示虚假的当前位置")
	_key(KEY_END)
	_check(is_equal_approx(chart._scroll.x, chart._main._maximum), "标题流程图未滚动到最右端")
	await _capture("local-flowchart-explored")
	await _shadow_frames(chart)
	_key(KEY_ESCAPE)
	await process_frame
	_check(not paused and not _player.story._browsing and menu.reading_menu() == "title", "关闭剧情图未回到标题")


func _check_confirmation(message: String, counter: int) -> void:
	var confirmation = _player.stage._confirmation
	_check(confirmation.visible and confirmation.message == message, "二次确认未显示预期提示 " + message)
	_check(_player.story._variables.counter == counter, "确认前已执行按钮事件 " + message)


func _answer_confirmation(action: String) -> void:
	if _failed:
		return
	var confirmation = _player.stage._confirmation
	var story = _player.story
	var variables: Dictionary = story._variables.duplicate()
	if action == "escape":
		_key(KEY_ESCAPE)
		await process_frame
	else:
		await _click(_button_action(confirmation, action))
	_check(not confirmation.visible, "二次确认未关闭 " + action)
	if action != "confirmYes":
		_check(story._variables == variables, "取消二次确认写入了变量 " + action)


func _on_beacon_line() -> bool:
	var story = _player.story
	return (story._waiting == "line" and story._line.get("id") == "beacon_0" and story._exit_elapsed < 0.0
		and story._variables.dialogs == 1 and story._variables.visits == 1)


func _ui_events() -> void:
	var menu = _player.stage._game_menu
	var title = menu._title
	var story = _player.story
	var signal_message := "发送这次信号吗？"
	var tally_message := "记录这次值守吗？"
	_check(story._variables.counter == 1 and story._variables.visits == 0, "标题显示必须只执行一次")
	await _click(title._inputs["signal"].button)
	_check_confirmation(signal_message, 1)
	if _failed:
		return
	await _capture("ui-confirm-title")
	await _answer_confirmation("escape")
	_check(story._waiting == "title" and not story._browsing and story._variables.counter == 1, "Esc 取消后未停留在标题")
	await _click(title._inputs["signal"].button)
	_check_confirmation(signal_message, 1)
	await _answer_confirmation("confirmYes")
	_check(story._variables.counter == 37, "点击执行顺序或用户节点结果错误")
	_key(KEY_J)
	await process_frame
	_check_confirmation(signal_message, 37)
	await _answer_confirmation("confirmNo")
	_key(KEY_J)
	await process_frame
	_check_confirmation(signal_message, 37)
	await _answer_confirmation("confirmYes")
	_check(story._variables.counter == 1117, "快捷键未复用点击事件")
	if _failed:
		return
	var status = title._items.filter(func(item: Dictionary): return item.layer.id == "status")[0]
	_check(status.label.text.contains("1117"), "标题文字没有跟随事件刷新")
	await _capture("ui-chain")
	await _click(title._inputs.invalid.button)
	_check(story._variables.counter == 1117 and not story._browsing, "失败事件留下部分修改或继续执行读档操作")
	await _capture("ui-cancel")
	await _click(title._inputs.depart.button)
	_check_confirmation("准备启程吗？", 1117)
	_check(story._waiting == "title" and story._variables.visits == 1, "独立点击事件没有先于询问执行一次")
	if _failed:
		return
	await _capture("ui-confirm-sequence")
	await _answer_confirmation("confirmYes")
	_check(_on_beacon_line() and story._variables.counter == 0, "新游戏入口或对白显示事件失效")
	if _failed:
		return
	var button: Button = _player.stage._dialogue._page._inputs.tally.button
	var body: RichTextLabel = _player.stage._dialogue._body
	await _click(button)
	_check_confirmation(tally_message, 0)
	_check(_on_beacon_line() and body.is_visible_in_tree() and _player.stage.text_complete(), "打开确认框时未完整显示第一句")
	if _failed:
		return
	await _capture("ui-confirm-dialogue")
	story.tick(6.0)
	story.command("advance")
	_key(KEY_F2)
	_check(story._browsing and paused and _on_beacon_line() and story._slots.quick_history.is_empty(), "确认期间推进了剧情或保存了临时状态")
	await _click_center(body)
	_check_confirmation(tally_message, 0)
	_check(_on_beacon_line(), "确认框打开时点击对白推进了剧情")
	await _answer_confirmation("confirmNo")
	_check(_on_beacon_line() and story._variables.counter == 0, "取消记录后未停留在原句")
	await _click(button)
	_check_confirmation(tally_message, 0)
	await _answer_confirmation("confirmYes")
	_check(story._variables.counter == 1 and _on_beacon_line(), "正文按钮未执行或意外推进剧情")
	_key(KEY_F2)
	_check(story._quick_save.notice.begins_with("已快存"), "未保存事件写入的参数")
	await _click(button)
	_check_confirmation(tally_message, 1)
	await _answer_confirmation("escape")
	_check(_on_beacon_line() and story._variables.counter == 1, "Esc 取消记录后未停留在原句")
	await _click(button)
	_check_confirmation(tally_message, 1)
	await _answer_confirmation("confirmYes")
	_check(story._variables.counter == 2 and _on_beacon_line(), "第二次点击未生效或意外推进剧情")
	if _failed:
		return
	await _click_center(body)
	_check(story._variables.dialogs == 2 and story._line.get("id") == "beacon_1", "关闭确认框后点击对白未进入下一句显示事件")
	_key(KEY_F3)
	_check(story._variables.dialogs == 1 and story._variables.counter == 1 and story._line.id == "beacon_0", "读档重放了显示事件或遗漏了参数")
	await _capture("ui-restore")
	story.command("advance")
	story.command("advance")
	_check(story._waiting == "end" and menu.reading_menu() == "ending" and story._variables.visits == 11, "结束页事件未执行")
	await _click(_button_action(menu, "return"))
	_check(story._waiting == "title" and story._variables.counter == 1 and story._variables.visits == 11, "返回标题时本机参数丢失")


func _custom_chart() -> void:
	var menu = _player.stage._game_menu
	await _click(_button_action(menu, "flowchart"))
	_check(menu.panel_kind == "flowchart" and menu._panel._map != null, "自定义页面没有加载玩家剧情图")
	if _failed:
		return
	var chart = menu._panel._map
	var board = chart._canvas
	_check(chart._axis == Vector2.AXIS_Y and chart._main._maximum > 0 and chart._side != null, "纵向分支图浏览方向错误")
	_check(board.nodes.size() == 3 and chart._progress_label.text == "已读 0 / 3", "自定义分组或初始进度有误")
	if _failed:
		return
	await _capture("custom-flowchart")
	_key(KEY_PAGEDOWN)
	_check(chart._scroll.y > 0 and chart._scroll.x == 0, "纵向翻页未滚动主轴")
	_key(KEY_HOME)
	_key(KEY_DOWN)
	_key(KEY_EQUAL)
	var saved: Vector2 = chart._scroll
	await _map_node(chart, "chapters")
	_check(chart._view_id == "chapters" and board.nodes.size() == 2 and chart._back.visible, "分组未进入实际子图")
	await _capture("custom-flowchart-group")
	_key(KEY_ESCAPE)
	await process_frame
	_check(menu.panel_kind == "flowchart" and chart._view_id.is_empty() and chart._scroll.is_equal_approx(saved) and is_equal_approx(chart._zoom, 1.1), "退出分组未恢复上一级位置和缩放")
	_key(KEY_ESCAPE)
	await process_frame
	_check(menu.reading_menu() == "title" and not _player.story._browsing, "未返回标题")
	if _failed:
		return
	var story = _player.story
	await _click(_button_action(menu, "start"))
	await _to_choice()
	_check(story._node_id == "ai_choice_wine", "自定义图验收未到达酒席选项")
	if _failed:
		return
	_key(KEY_1)
	await _open_map_on_first_line("ai_wine_dream")
	if _failed:
		return
	chart = menu._panel._map
	await _map_node(chart, "chapters")
	_check(chart._view_id == "chapters" and story._variables.ai_caution == 1
		and chart._canvas.nodes.any(func(item): return item.entry.id == "opening" and item.seen), "未带着夜宴已读记录和酒席选择的进度进入分组")
	if _failed:
		return
	var progress := _story_progress()
	var caption := await _map_node(chart, "opening")
	var notice: Label = _player.stage._toolbar._notice
	_check(_same_map(chart, progress) and chart._view_id == "chapters" and notice.is_visible_in_tree()
		and notice.text.contains(caption) and (notice.text.contains("已到达") or notice.text.contains("已读")), "仅查看未提示已读标题或改变了剧情进度")
	if _failed:
		return
	await _request_replay(chart, "ai_choice_wine", progress)
	await _answer_confirmation("confirmYes")
	_check(not paused and not story._browsing and not menu.visible and story._waiting == "choice" and story._node_id == "ai_choice_wine"
		and story._variables.ai_caution == 0 and story._history.size() == 1 and _player.stage._menu._options.size() == 2,
		"确认重玩未从酒席选项重新开始或保留了上局的变量和历史")
	_key(KEY_F5)
	await process_frame
	_check(menu.reading_menu() == "title" and story._waiting == "title", "分组重玩后未返回标题")


func _run() -> void:
	var arguments := OS.get_cmdline_user_args()
	if arguments.size() != 1 or DisplayServer.get_name() == "headless":
		_check(false, "标题验收需要真实 Godot 窗口和剧情文件")
		return
	_output = arguments[0].replace("\\", "/").get_base_dir()
	var mode := FileAccess.get_file_as_string(_output.path_join("title-mode.txt"))
	if mode not in ["launch", "title", "local", "flow", "events", "chart"]:
		_check(false, "未知标题验收模式")
		return
	_player = PlayerScene.instantiate()
	_player.story.failed.connect(func(message: String): _check(false, message))
	_player._audio.failed.connect(func(message: String): _check(false, message))
	root.add_child(_player)
	_player.set_process(false)
	for index in range(4):
		await process_frame
	_check(_player.story._waiting == "title" and _player.stage._game_menu._title != null, "启动没有显示自定义标题")
	if mode == "events":
		await _ui_events()
		if not _failed:
			print("VNS_GODOT_TITLE_ACCEPTED ", mode)
			await _click(_button_action(_player.stage._game_menu, "quit"))
		return
	_check(_player._audio.snapshot().get("music", {}).get("assetId") == "ai_presentation_music_main", "标题音乐未按显示事件播放")
	var spine: Node
	for child in _player.stage._game_menu._title.find_children("*", "Control", true, false):
		if child.get_script() != null and child.get_script().resource_path.ends_with("stage_title_spine.gd"):
			spine = child
	_check(spine != null and spine.get("_source").textures.size() > 0 and spine.get("_index") >= 0, "标题 Spine 图集没有进入绘制状态")
	if _failed:
		return
	var frame: int = spine.get("_index")
	await create_timer(0.18).timeout
	_check(spine.get("_index") != frame, "标题动画停在同一帧")
	if mode == "chart":
		await _custom_chart()
	elif mode == "flow":
		root.size = Vector2i(1600, 900)
		root.move_to_center()
		await process_frame
		await _click(_button_action(_player.stage._game_menu, "start"))
		await _to_choice()
		if not _failed:
			await _play_route("1", "good_perf", "ai_story_boat")
		if not _failed:
			await _explored_chart()
	elif mode == "local":
		await _local()
	elif mode == "launch":
		await _save_game()
	else:
		await _resume_game()
	if not _failed:
		print("VNS_GODOT_TITLE_ACCEPTED ", mode)
		await _click(_button_action(_player.stage._game_menu, "quit"))


func _save_game() -> void:
	var menu = _player.stage._game_menu
	await _capture("title")
	await _title_pages("title-preferences")
	if _failed:
		return
	await _click(_button_action(menu, "start"))
	_check(_player.story._waiting != "title", "开始按钮未响应鼠标点击")
	var first: Dictionary = _player.story._book.nodes.opening.lines[0]
	await _await_opening_line(first)
	if _failed:
		return
	_player.stage.finish_text()
	await process_frame
	_check(_player.stage.text_complete(), "仓库样本首句对白没有完整显示")
	await _dialogue_pages(first.id)
	if _failed:
		return
	await _to_choice()
	_check(_player.story._node_id == "ai_choice_wine", "开始游戏没有进入哀鸿剧情")
	await _capture("wine-choice")
	await _first_choice_slots()
	if _failed:
		return
	_key(KEY_2)
	_check(_player.story._node_id == "ai_choice_wine", "浏览存档时误触发了剧情选项")
	_key(KEY_PAGEDOWN)
	await process_frame
	var fifth = _manual_slot(5)
	_check(menu.slot_page == 1 and fifth != null and _in_view(fifth.button, menu._record_page.scroll) and not fifth.button.disabled,
		"固定自动档后，第二页没有可用的普通档 05")
	if _failed:
		return
	_key(KEY_PAGEUP)
	await process_frame
	_slots_return("save", true)
	if _failed:
		return
	await _click(_manual_slot(1).button)
	_check(not paused and not menu.browsing() and not _player.story._slots.read(1).is_empty(), "普通存档没有写入")
	_key(KEY_1)
	await _to_choice()
	_check(_player.story._node_id == "ai_choice_route" and _player.story._variables.ai_caution == 1, "快存前的选择未生效")
	_key(KEY_F2)
	_check(_player.story._quick_save.notice.begins_with("已快存"), "F2 快存失败 " + _player.story._quick_save.notice)
	_key(KEY_F4)
	await RenderingServer.frame_post_draw
	await _capture("save-slots")
	_slots_return("save", true)
	if _failed:
		return
	_check(menu._record_page._rows[0].thumbnail != null, "立即打开存档页后应补齐首格自动档缩略图")
	_check(_manual_slot(1).thumbnail != null, "保存后没有显示普通档 01 的截图")
	await _click(_manual_slot(1).button)
	_check(_button_action(menu, "confirm") != null, "覆盖普通档时没有提示")
	_key(KEY_ESCAPE)
	_check(menu.browsing() and _button_action(menu, "confirm") == null, "取消覆盖时意外关闭列表")
	await _return_to_title()


func _return_to_title() -> void:
	var menu = _player.stage._game_menu
	await _click(_button_action(menu, "title"))
	_check(paused and menu.browsing() and _button_action(menu, "confirm") != null, "返回标题前没有等待确认")
	await _click(_button_action(menu, "confirm"))
	_check(not paused and not menu.browsing() and _player.story._waiting == "title" and menu.reading_menu() == "title", "确认后没有返回标题")


func _restored_choice(node_id: String, caution: int, label: String) -> void:
	var story = _player.story
	var choices = _player.stage._menu
	_check(not paused and not _player.stage._game_menu.visible and story._waiting == "choice" and story._node_id == node_id
		and story._variables.ai_caution == caution and choices.is_visible_in_tree(), label + "没有恢复原选项和剧情变量 " + node_id)
	if _failed:
		return
	var expected: Array = story._book.nodes[node_id].choices
	_check(not expected.is_empty() and choices._options.size() == expected.size(), label + "恢复的选项数量错误")
	if _failed:
		return
	for index in expected.size():
		var button: Button = choices._options[index]
		var text: String = expected[index].text
		var caption_matches := button.text.ends_with(text)
		for caption: Label in button.find_children("*", "Label", true, false):
			if caption.is_visible_in_tree() and caption.text == text:
				caption_matches = true
		_check(_in_view(button) and not button.disabled and caption_matches, label + "恢复的选项按钮或文字错误")


func _resume_game() -> void:
	var menu = _player.stage._game_menu
	await _click(_button_action(menu, "load"))
	_slots_return("load", true)
	if _failed:
		return
	await _capture("load-slots")
	var thumbnail: Texture2D = menu._record_page._rows[0].thumbnail
	_check(thumbnail != null, "重开试玩后缺少自动档截图")
	if _failed:
		return
	var picture := thumbnail.get_image()
	picture.resize(1, 1, Image.INTERPOLATE_LANCZOS)
	var brightness := picture.get_pixel(0, 0).get_luminance()
	_check(brightness > 0.04 and brightness < 0.65, "自动档截到了转场遮罩而非选择场景")
	await _click(menu._record_page._rows[0].button)
	_restored_choice("ai_choice_route", 1, "自动档")
	if _failed:
		return
	await _capture("automatic-choice")
	_key(KEY_F4)
	await process_frame
	_slots_return("save", true)
	if _failed:
		return
	await _return_to_title()
	if _failed:
		return
	await _click(_button_action(menu, "load"))
	_slots_return("load", true)
	if _failed:
		return
	var first = _manual_slot(1)
	_check(menu._record_definition.canLoadQuick and not first.button.disabled and first.thumbnail != null, "重开试玩后没有识别快存或普通档截图")
	await _click(first.button)
	_restored_choice("ai_choice_wine", 0, "普通档")
	if _failed:
		return
	await _play_route("212", "dream")
	if not _failed:
		await _click(_button_action(menu, "load"))
		_slots_return("load", true)
		if _failed:
			return
		_key(KEY_F3)
		await process_frame
		_restored_choice("ai_choice_route", 1, "快存")
		if _failed:
			return
		await _play_route("221", "boat")
	if not _failed:
		_player._audio.child_entered_tree.connect(_observe_story_music)
		await _click(_button_action(menu, "start"))
		await _to_choice()
		await _play_route("1112", "shelter")
	if not _failed:
		await _capture("returned-title")
		await _audio_collections()

