extends RefCounted

const SaveFile = preload("res://story_save_file.gd")
const Snapshot = preload("res://story_snapshot.gd")
const MAX_HISTORY := Snapshot.MAX_HISTORY
const MAX_BYTES := SaveFile.MAX_BYTES
const MAGIC := "VNSQ1"
const INVALID := Snapshot.INVALID
const THUMBNAIL_EDGE := 384
const AUTOMATIC := -2
const CHANGED := "存档内容已变化，请重新选择"
const SLOT_FILES := [".previous", ".thumb.previous", ".thumb", ""]
const BUSY := "存档正在使用或目录不可写，请稍后重试"

var notice := ""
var revision := ""
var _book: Dictionary
var _storage: SaveFile
var _slot := 0
var _problem := ""
var _memory: Array = []
var _memory_thumbnail: Image


func setup(book: Dictionary, slot: int = 0) -> void:
	_book = book
	_slot = slot
	_storage = null
	_memory = []
	_memory_thumbnail = null
	revision = ""
	notice = ""
	_problem = "快存路径或签名无效，已跳过读写"
	var config: Variant = book.get("quickSave", {})
	if not config is Dictionary or not config.get("file", "") is String:
		return
	var file: String = config.get("file", "")
	if book.get("release", false):
		if SaveFile.release_path(book).is_empty():
			return
	elif file.is_empty():
		_problem = ""
		return
	elif file.contains("://") or not file.is_absolute_path():
		return
	var signature: Variant = config.get("signature")
	if not SaveFile.valid_signature(signature):
		return
	if slot == AUTOMATIC:
		file += ".auto"
	elif slot < 0:
		return
	elif slot > 0:
		file += ".slot-%02d" % slot
	_storage = SaveFile.new(file, MAGIC, signature.hex_decode())
	_problem = ""


func open(book: Dictionary, slot: int = 0) -> Array:
	setup(book, slot)
	return read()


func read() -> Array:
	notice = _problem
	if _storage == null:
		return _memory.duplicate(true)
	if _slot > 0 and DirAccess.dir_exists_absolute(_slot_lock()):
		if not _lock_slot():
			revision = "unreadable"
			return []
		_unlock_slot()
	return _read_file()


func _read_file() -> Array:
	var before := _disk_revision() if _slot > 0 else ""
	var payload := _storage.read()
	if payload.is_empty():
		notice = _storage.notice
		revision = _disk_revision() if not notice.is_empty() else ""
		return []
	revision = _disk_revision()
	if _slot > 0 and (revision.is_empty() or revision != before):
		notice = CHANGED
		return []
	notice = INVALID
	var history := []
	var offset := 0
	while offset < payload.size():
		if history.size() >= MAX_HISTORY or payload.size() - offset < 4:
			return []
		var length := payload.decode_u32(offset)
		offset += 4
		if length <= 0 or length > payload.size() - offset:
			return []
		var point := Snapshot.decode(_book, payload.slice(offset, offset + length))
		if point.is_empty():
			return []
		point.erase("slotRevision")
		history.append(point)
		offset += length
	history.reverse()
	var details := {}
	if not Snapshot.valid_history(_book, history, details):
		notice = details.get("error", INVALID)
		return []
	notice = ""
	return history


func save(history: Array, thumbnail: Image = null) -> bool:
	notice = _problem
	if not _problem.is_empty():
		return false
	if not Snapshot.valid_history(_book, history):
		notice = "当前进度无法快存，未覆盖原快存"
		return false
	if _storage == null:
		_memory = history.duplicate(true)
		_memory_thumbnail = _scaled_thumbnail(thumbnail)
		revision = Crypto.new().generate_random_bytes(16).hex_encode() if _slot > 0 else str(revision.to_int() + 1)
		notice = "已暂存当前进度 · 仅本次试玩有效"
		return true
	var payload := PackedByteArray()
	var count := 0
	for index in range(history.size() - 1, -1, -1):
		var point: Dictionary = history[index]
		if _slot > 0 and count == 0:
			point = point.merged({"slotRevision": Crypto.new().generate_random_bytes(16)}, true)
		var record := Snapshot.encode(point)
		var offset := payload.size()
		if offset + 4 + record.size() > MAX_BYTES:
			break
		if record.is_empty():
			notice = "当前进度无法快存，未覆盖原快存"
			return false
		payload.resize(offset + 4)
		payload.encode_u32(offset, record.size())
		payload.append_array(record)
		count += 1
	if count == 0:
		notice = "当前画面数据过大，未覆盖原快存"
		return false
	if _slot > 0 and not _lock_slot():
		return false
	var written := _storage.write(payload)
	if written:
		revision = _disk_revision()
		if thumbnail != null and not thumbnail.is_empty():
			_store_thumbnail(thumbnail, revision)
	if _slot > 0:
		_unlock_slot()
	if not written:
		notice = "快存失败，请检查磁盘空间和文件权限"
		return false
	notice = "已快存" if _book.get("release", false) else "已快存 · 下次试玩可读取"
	if count < history.size():
		notice = "已快存 · 保留最近 %d 个回退点" % count
	return true


func temporary() -> bool:
	return _storage == null and _problem.is_empty()


func writable() -> bool:
	return _problem.is_empty()


func _slot_lock() -> String:
	return ProjectSettings.globalize_path(_storage.path) + ".lock"


func _staging_dir() -> String:
	return _slot_lock().path_join(str(OS.get_process_id()))


func _lock_slot() -> bool:
	var lock := _slot_lock()
	if not DirAccess.dir_exists_absolute(lock):
		if DirAccess.make_dir_recursive_absolute(lock.get_base_dir()) == OK and DirAccess.make_dir_absolute(lock) == OK:
			if DirAccess.make_dir_absolute(_staging_dir()) == OK:
				return true
			DirAccess.remove_absolute(lock)
		notice = BUSY
		return false
	var owners := DirAccess.get_directories_at(lock)
	if owners.size() != 1 or not owners[0].is_valid_int():
		notice = BUSY
		return false
	var process := owners[0].to_int()
	if process <= 0 or str(process) != owners[0] or process == OS.get_process_id() or OS.is_process_running(process):
		notice = BUSY
		return false
	var abandoned := lock.path_join(owners[0])
	if DirAccess.rename_absolute(abandoned, _staging_dir()) != OK:
		notice = BUSY
		return false
	if not _restore_files():
		DirAccess.rename_absolute(_staging_dir(), abandoned)
		return false
	return true


func _unlock_slot() -> void:
	if DirAccess.remove_absolute(_staging_dir()) == OK:
		DirAccess.remove_absolute(_slot_lock())


func delete_manual(expected: String) -> bool:
	notice = CHANGED
	if _slot <= 0 or expected.is_empty() or not writable():
		return false
	if temporary():
		if revision != expected or _memory.is_empty():
			return false
		_memory.clear()
		_memory_thumbnail = null
	else:
		if not _lock_slot():
			return false
		var deleted := _delete_files(expected)
		_unlock_slot()
		if not deleted:
			return false
	revision = ""
	notice = "已删除存档 %02d" % _slot
	return true


func _delete_files(expected: String) -> bool:
	if _read_file().is_empty() or revision != expected:
		notice = CHANGED
		return false
	var path := ProjectSettings.globalize_path(_storage.path)
	var source := "" if FileAccess.file_exists(path) else ".previous"
	var staged := _staging_dir().path_join("save")
	for suffix: String in SLOT_FILES:
		var file := path + suffix
		if (suffix.is_empty() and not source.is_empty()) or not FileAccess.file_exists(file):
			continue
		if DirAccess.rename_absolute(file, staged + suffix) != OK:
			notice = "删除存档失败，请检查文件权限"
			_restore_files()
			return false
	if FileAccess.file_exists(path) or FileAccess.file_exists(path + ".previous") \
		or not FileAccess.file_exists(staged + source) or FileAccess.get_sha256(staged + source) != expected:
		notice = CHANGED
		_restore_files()
		return false
	for suffix: String in SLOT_FILES:
		if suffix == source or not FileAccess.file_exists(staged + suffix):
			continue
		if DirAccess.remove_absolute(staged + suffix) != OK:
			notice = "清理存档附件失败，已保留存档"
			_restore_files()
			return false
	if DirAccess.remove_absolute(staged + source) != OK:
		notice = "删除存档失败，请检查文件权限"
		_restore_files()
		return false
	return true


func _restore_files() -> bool:
	var path := ProjectSettings.globalize_path(_storage.path)
	var staged := _staging_dir().path_join("save")
	var restored := true
	for suffix: String in SLOT_FILES:
		if not FileAccess.file_exists(staged + suffix):
			continue
		if FileAccess.file_exists(path + suffix) or DirAccess.rename_absolute(staged + suffix, path + suffix) != OK:
			notice = "存档文件恢复失败，请检查存档目录"
			restored = false
	return restored


func _disk_revision() -> String:
	for suffix: String in ["", ".previous"]:
		var path := _storage.path + suffix
		if FileAccess.file_exists(path):
			return FileAccess.get_sha256(path)
	return ""


func _thumbnail_file(for_revision := "") -> SaveFile:
	var identity := for_revision if not for_revision.is_empty() else revision
	var signature := (_storage.path + ":" + identity).sha256_buffer()
	return SaveFile.new(_storage.path + ".thumb", "VNST1", signature)


func _scaled_thumbnail(source: Image) -> Image:
	if source == null or source.is_empty():
		return null
	var image: Image = source.duplicate()
	var longest := maxi(image.get_width(), image.get_height())
	if longest > THUMBNAIL_EDGE:
		image.resize(maxi(1, roundi(float(image.get_width()) * THUMBNAIL_EDGE / longest)),
			maxi(1, roundi(float(image.get_height()) * THUMBNAIL_EDGE / longest)), Image.INTERPOLATE_LANCZOS)
	image.convert(Image.FORMAT_RGB8)
	return image


func finish_thumbnail(source: Image, expected: String) -> bool:
	if source == null or source.is_empty() or revision.is_empty() or revision != expected:
		return false
	if temporary():
		_memory_thumbnail = _scaled_thumbnail(source)
	elif _storage != null:
		if _slot > 0 and not _lock_slot():
			return false
		var current := _disk_revision() == expected
		if current:
			_store_thumbnail(source, expected)
		if _slot > 0:
			_unlock_slot()
		return current
	else:
		return false
	return true


func _store_thumbnail(source: Image, for_revision: String) -> void:
	var image := _scaled_thumbnail(source)
	_thumbnail_file(for_revision).write(var_to_bytes({"width": image.get_width(), "height": image.get_height(),
		"pixels": image.get_data()}))


func thumbnail_texture() -> Texture2D:
	if revision.is_empty() or revision == "unreadable":
		return null
	if _storage == null:
		return ImageTexture.create_from_image(_memory_thumbnail) if _memory_thumbnail != null else null
	var data := SaveFile.decode_record(_thumbnail_file().read())
	if not data.get("width") is int or not data.get("height") is int or not data.get("pixels") is PackedByteArray:
		return null
	if data.width < 1 or data.height < 1 or data.width > THUMBNAIL_EDGE or data.height > THUMBNAIL_EDGE:
		return null
	if data.pixels.size() != data.width * data.height * 3:
		return null
	return ImageTexture.create_from_image(Image.create_from_data(data.width, data.height, false, Image.FORMAT_RGB8, data.pixels))
