extends "res://record_pages_acceptance.gd"

const StorySlots = preload("res://story_slots.gd")
const QuickSave = preload("res://quick_save.gd")

var _save: String
var _target: String
var _protected: Dictionary


func _prepare() -> bool:
	var profile := OS.get_environment("VNS_RECORD_PAGE_PROFILE").replace("\\", "/")
	var args := OS.get_cmdline_user_args()
	if not _check(args.size() == 1 and profile.is_absolute_path(), "需要隔离的记录页验收目录"):
		return false
	var path := args[0].replace("\\", "/")
	_folder = path.get_base_dir()
	var book: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(path))
	_save = book.get("quickSave", {}).get("file", "")
	_target = _save + ".slot-03"
	return _check(not book.get("release", false) and _folder.get_base_dir() == profile.get_base_dir()
		and _save.get_base_dir() == profile.path_join("godot-preview-saves") and _save == _save.simplify_path()
		and _save.ends_with(".vnsq") and DirAccess.dir_exists_absolute(_save.get_base_dir())
		and DirAccess.get_files_at(_save.get_base_dir()).is_empty() and DirAccess.get_directories_at(_save.get_base_dir()).is_empty(),
		"存档路径必须属于本次空白试玩目录")


func _fingerprints(files: Array) -> Dictionary:
	var result := {}
	for file: String in files:
		result[file] = FileAccess.get_sha256(file) if FileAccess.file_exists(file) else ""
	return result


func _target_files() -> Dictionary:
	return _fingerprints([_target, _target + ".previous", _target + ".thumb", _target + ".thumb.previous"])


func _check_protected() -> void:
	_check(_fingerprints(_protected.keys()) == _protected, "删除操作改动了快存、自动档、其他手动档或缩略图")


func _delete_button(index := 1) -> Button:
	return _player.stage._game_menu._record_page._rows[index].available_button("recordDelete")


func _seed() -> void:
	var menu = _player.stage._game_menu
	await _click(menu._title.available_button("start"))
	if not _check(_player.story._waiting == "startupMenu" and menu.slot_mode == "load", "开场没有进入只读读档页"):
		return
	await _key(KEY_ESCAPE)
	if not _check(_player.story._line.id == "harbor", "开场关闭后没有进入第一句"):
		return
	await _key(KEY_F2)
	await _key(KEY_F4)
	_check(menu.slot_mode == "save" and _delete_button() == null, "空格出现删除操作")
	await _click(menu._record_page._rows[1].button)
	await _key(KEY_F4)
	await _key(KEY_PAGEDOWN)
	if not _check(menu.slot_page == 1 and menu._record_entries[1].slot == 3, "固定自动档挤占手动槽号"):
		return
	await _click(menu._record_page._rows[1].button)
	await _key(KEY_SPACE)
	await _settle()
	if not _check(_player.story._waiting == "choice", "未到达自动存档选择点"):
		return
	_protected = _fingerprints([_save, _save + ".auto", _save + ".auto.thumb", _save + ".slot-01", _save + ".slot-01.thumb"])
	if not _check(not _protected.values().has("") and FileAccess.file_exists(_target + ".thumb"), "缺少验收存档或缩略图"):
		return
	await _key(KEY_F4)
	if not _check(menu._record_entries[0].automatic and menu._record_entries[0].available and _delete_button(0) == null,
		"已存的自动档出现删除操作"):
		return
	var first: Dictionary = menu._record_entries[1]
	await _key(KEY_PAGEDOWN)
	var entry: Dictionary = menu._record_entries[1]
	var before := _target_files()
	for action: String in [first.get("deleteAction", "recordDelete:save:0:1:" + first.revision),
		"recordDelete:load:1:3:" + entry.revision, "recordDelete:save:1:3:", "recordDelete:save:1:3:bad",
		"recordDelete:save:1:-2:" + menu._record_entries[0].revision, "recordDelete:save:1:0:" + _player.story._quick_save.revision,
		"recordDelete:save:1:99:" + entry.revision, "recordDelete:save:1:3:" + entry.revision + ":extra"]:
		_player.story.command(action)
		_check(not _player.stage._confirmation.visible and _target_files() == before, "非法删除请求进入确认或改动了存档 " + action)
	_check_protected()


func _memory_slots() -> void:
	var book: Dictionary = _player.story._book.duplicate()
	book.erase("quickSave")
	var slots := StorySlots.new()
	slots.setup(book)
	var history: Array = _player.story._slots.read(3)
	var image: Image = _player.stage._game_menu._record_page._rows[1].thumbnail.get_image()
	var saved := slots.write(3, history, image)
	var entry: Dictionary = slots.entries("save", 1)[1]
	_check(saved and entry.available and entry.thumbnail != null and entry.has("deleteAction"), "内存存档缺少删除操作")
	var previous := slots._file(3)
	var deleted := slots.delete_manual("save", 1, 3, entry.revision)
	var late := previous.finish_thumbnail(image, entry.revision)
	var empty: Dictionary = slots.entries("save", 1)[1]
	_check(deleted and not late and not empty.available and empty.thumbnail == null and not empty.has("deleteAction"), "内存删除后残留旧缩略图")
	saved = slots.write(3, history, image)
	var stale := slots.delete_manual("load", 1, 3, entry.revision)
	var fresh: Dictionary = slots.entries("load", 1)[1]
	_check(saved and not stale and fresh.available and fresh.revision != entry.revision, "旧内存修订删除了重建的存档")
	for slot in [0, StorySlots.AUTOMATIC, 1, 4, 99]:
		var refused := slots.delete_manual("save", 1, slot, fresh.revision)
		_check(not refused, "允许删除不可用的槽位 %d" % slot)


func _refuse_unsafe_files() -> void:
	var menu = _player.stage._game_menu
	var dialog = _player.stage._confirmation
	var slots: StorySlots = _player.story._slots
	for slot in [0, StorySlots.AUTOMATIC]:
		var protected_file := slots._file(slot)
		var history := protected_file.read()
		var refused := not protected_file.delete_manual(protected_file.revision)
		if not _check(not history.is_empty() and refused, "快存或自动档缺少文件层删除保护"):
			return
	_check_protected()
	var damaged := _save + ".slot-04"
	if not _check(not FileAccess.file_exists(damaged), "损坏档验收位置不为空"):
		return
	var stream := FileAccess.open(damaged, FileAccess.WRITE)
	if not _check(stream != null, "无法准备损坏档"):
		return
	stream.store_string("损坏的验收存档")
	stream.close()
	_protected[damaged] = FileAccess.get_sha256(damaged)
	await _key(KEY_PAGEUP)
	await _key(KEY_PAGEDOWN)
	var broken: Dictionary = menu._record_entries[2]
	_player.story.command("recordDelete:save:1:4:" + broken.revision)
	var deleted := slots.delete_manual("save", 1, 4, _protected[damaged])
	if not _check(broken.get("unreadable", false) and not broken.available and not broken.has("deleteAction")
		and _delete_button(2) == null and not dialog.visible and not deleted, "损坏档允许删除"):
		return
	var original := _target_files()
	await _click(_delete_button())
	if not _check(dialog.visible, "写入冲突验收缺少删除确认"):
		return
	var writer := slots._file(3)
	var locked := writer._lock_slot()
	if not _check(locked, "未能模拟存档正在写入"):
		return
	await _click(dialog._page.available_button("dialogResult:two"))
	var retained := DirAccess.dir_exists_absolute(writer._staging_dir())
	writer._unlock_slot()
	_check(retained and not dialog.visible and menu.slot_page == 1 and _target_files() == original,
		"删除操作抢占了正在写入的档案或清除了其他写入者的锁")
	await _key(KEY_PAGEUP)
	await _key(KEY_PAGEDOWN)
	_check_protected()


func _cancel_and_replace() -> void:
	var menu = _player.stage._game_menu
	var dialog = _player.stage._confirmation
	var original := _target_files()
	var entry: Dictionary = menu._record_entries[1]
	var page = menu._record_page
	if not _check(_delete_button() != null and _delete_button(2) == null, "删除按钮没有按格位占用状态显示"):
		return
	await _click(_delete_button())
	if not _check(dialog.visible and dialog.message == "确定删除第 2 页第 1 格的存档吗？\n潮水渐退，航标亮了。"
		and dialog._page.available_button("dialogResult:cancel").has_focus() and page._rows[1].button.disabled,
		"自定义删除确认缺少槽位上下文、默认取消焦点或底层锁定"):
		return
	_capture("delete")
	var cancelled: Callable = dialog._resume
	await _key(KEY_PAGEDOWN)
	await _key(KEY_F2)
	_check(dialog.visible and menu.slot_page == 1 and _target_files() == original, "确认中翻页或写入了存档")
	await _key(KEY_ESCAPE)
	cancelled.call(true)
	_check(not dialog.visible and menu._record_page == page and _player.story._browsing and paused and _target_files() == original,
		"取消确认后丢失当前页或旧回调仍可删除")
	_capture("cancel")
	for result: String in ["dialogResult:one", "dialogResult:cancel"]:
		await _click(_delete_button())
		await _click(dialog._page.available_button(result))
		_check(not dialog.visible and menu._record_page == page and _target_files() == original, "未指定放行的弹窗结果删除了存档")
	await _click(_delete_button())
	for item: Dictionary in dialog._page._items:
		if item.layer.id in dialog._definition.messageLayers:
			item.label.hide()
	await _click(dialog._page.available_button("dialogResult:two"))
	if not _check(not dialog.visible and menu._record_page == page and _target_files() == original, "提示文字消失后仍然删除了存档"):
		return
	await _click(_delete_button())
	var writer := StorySlots.new()
	writer.setup(_player.story._book)
	var history := writer.read(3)
	var image: Image = page._rows[1].thumbnail.get_image()
	var saved := writer.write(3, history, image)
	var newer := _target_files()
	_check(saved and newer[_target] != original[_target] and newer[_target + ".thumb"] != original[_target + ".thumb"],
		"同样的进度重新保存后未生成独立修订")
	await _click(dialog._page.available_button("dialogResult:two"))
	if not _check(not dialog.visible and menu.slot_page == 1 and menu.slot_mode == "save" and _target_files() == newer
		and menu._record_entries[1].revision == newer[_target] and menu._record_page._rows[1].thumbnail != null,
		"确认期间被替换的进度遭删除或列表没有刷新"):
		return
	_capture("changed")
	_player.story.command(entry.deleteAction)
	_check(not dialog.visible and _target_files() == newer, "过期请求重新获得授权")
	saved = writer.write(3, history, image)
	var latest := _target_files()
	await _click(_delete_button())
	_check(saved and not dialog.visible and latest[_target] != newer[_target] and _target_files() == latest
		and menu._record_entries[1].revision == latest[_target], "点删除前被替换的旧档仍然可以进入确认")
	_check_protected()


func _delete_saved() -> void:
	var menu = _player.stage._game_menu
	var dialog = _player.stage._confirmation
	var previous: Dictionary = menu._record_entries[1]
	var old_file: QuickSave = _player.story._slots._file(3)
	old_file.read()
	var image: Image = previous.thumbnail.get_image()
	for file: String in [_target, _target + ".thumb"]:
		var copied := DirAccess.copy_absolute(file, file + ".previous")
		_check(copied == OK, "未能准备待清理的恢复副本")
	await _click(_delete_button())
	var accepted: Callable = dialog._resume
	await _click(dialog._page.available_button("dialogResult:two"))
	var late := old_file.finish_thumbnail(image, previous.revision)
	var empty: Dictionary = menu._record_entries[1]
	_check(not late and not dialog.visible and menu.slot_page == 1 and menu.slot_mode == "save" and _player.story._waiting == "choice"
		and not empty.available and empty.thumbnail == null and empty.revision.is_empty() and _delete_button() == null
		and not menu._record_page._rows[1].button.disabled and _target_files().values().count("") == 4,
		"删除后未能留在原页、旧档复现、缩略图残留或无法重新保存")
	_capture("empty")
	await _click(menu._record_page._rows[1].button)
	var fresh := _target_files()
	accepted.call(true)
	_check(not menu.browsing() and not fresh[_target].is_empty() and _target_files() == fresh, "已消费的确认再次删除了存档")
	await _key(KEY_F4)
	await _key(KEY_PAGEDOWN)
	await _click(_delete_button())
	if not _check(dialog.visible, "重启前未打开删除确认"):
		return
	var interrupted: Callable = dialog._resume
	await _key(KEY_F5)
	interrupted.call(true)
	_check(not dialog.visible and _player.story._waiting == "title" and not menu.browsing() and _target_files() == fresh,
		"重启后旧的删除确认仍然有效")
	_check_protected()


func _read_only(startup: bool) -> void:
	var menu = _player.stage._game_menu
	var original := _target_files()
	await _click(menu._title.available_button("start" if startup else "load"))
	await _key(KEY_PAGEDOWN)
	var entry: Dictionary = menu._record_entries[1]
	_player.story.command("recordDelete:load:1:3:" + entry.revision)
	await _key(KEY_F2)
	_check(_player.story._record_from_title and menu.slot_mode == "load" and menu.slot_page == 1 and entry.available
		and _delete_button() == null and not entry.has("deleteAction") and not _player.stage._confirmation.visible
		and _target_files() == original and _player.story._waiting == ("startupMenu" if startup else "title"),
		"标题或开场读档页允许了删除或写入")
	_capture("startup" if startup else "title")
	await _key(KEY_ESCAPE)
	_check_protected()


func _delete_recovered() -> void:
	var menu = _player.stage._game_menu
	var dialog = _player.stage._confirmation
	var problem: String = _player.story._state.write("details", false)
	_check(problem.is_empty(), "未能切换默认确认条件")
	for file: String in [_target, _target + ".thumb"]:
		var moved := DirAccess.rename_absolute(file, file + ".previous")
		_check(moved == OK, "准备恢复副本失败")
	await _key(KEY_F4)
	for button: Button in menu._record_buttons:
		if button.get_meta("action") == "recordMode:load":
			await _click(button)
			break
	await _key(KEY_PAGEDOWN)
	if not _check(menu.slot_mode == "load" and _delete_button() != null and menu._record_page._rows[1].thumbnail != null,
		"读取页无法处理恢复副本"):
		return
	await _click(_delete_button())
	if not _check(dialog.visible and dialog.message.contains("存档 03") and dialog._page.available_button("confirmNo").has_focus(),
		"条件未满足时绕过了默认删除确认"):
		return
	await _key(KEY_ENTER)
	_check(not dialog.visible and FileAccess.file_exists(_target + ".previous"), "默认回车未取消删除")
	await _click(_delete_button())
	await _click(dialog._page.available_button("confirmYes"))
	_check(menu.slot_page == 1 and menu._record_page._rows[1].button.disabled and _delete_button() == null
		and _target_files().values().count("") == 4, "读取页删除后仍能读取空档或恢复副本残留")
	_capture("load-empty")
	await _key(KEY_ESCAPE)
	await _key(KEY_F3)
	_check(_player.story._line.id == "harbor" and _player.story._variables.details, "删除普通档后无法恢复 F2 快存")
	_check_protected()


func _run() -> void:
	if not _prepare():
		return
	_player = PlayerScene.instantiate()
	root.add_child(_player)
	await _settle()
	await _seed()
	if _failed:
		return
	var menu = _player.stage._game_menu
	if not menu._record_definition.row.collection.showDelete:
		var before := _target_files()
		var entry: Dictionary = menu._record_entries[1]
		_player.story.command("recordDelete:save:1:3:" + entry.revision)
		var deleted: bool = _player.story._slots.delete_manual("save", 1, 3, entry.revision)
		_check(not deleted and _delete_button() == null and not _player.stage._confirmation.visible and _target_files() == before,
			"作品关闭删除后仍可删档")
		_capture("hidden")
	else:
		_memory_slots()
		if _failed:
			return
		await _refuse_unsafe_files()
		if _failed:
			return
		await _cancel_and_replace()
		if _failed:
			return
		await _delete_saved()
		if _failed:
			return
		await _read_only(false)
		await _read_only(true)
		await _delete_recovered()
	if not _failed:
		print("VNS_RECORD_DELETE_ACCEPTED " + OS.get_environment("VNS_RECORD_PAGE_PROFILE").replace("\\", "/").get_file())
		_player.stage.command.emit("stop")
