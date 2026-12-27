extends RefCounted

const MAX_BYTES := 16 * 1024 * 1024
const SIGNATURE_BYTES := 32
const HEADER_BYTES := 5 + SIGNATURE_BYTES * 2

var notice := ""
var path := ""
var _magic: PackedByteArray
var _signature: PackedByteArray


static func valid_signature(signature: Variant) -> bool:
	return signature is String and signature.length() == 64 and signature.is_valid_hex_number(false) \
		and not signature.begins_with("-") and not signature.begins_with("+")


static func decode_record(payload: PackedByteArray) -> Dictionary:
	if payload.size() < 4 or payload.decode_var_size(0, false) != payload.size():
		return {}
	var record: Variant = payload.decode_var(0, false)
	return record if record is Dictionary else {}


static func release_path(book: Dictionary) -> String:
	if not is_same(book.get("release", false), true) or not book.get("quickSave") is Dictionary:
		return ""
	if not valid_signature(book.quickSave.get("signature")):
		return ""
	var file: Variant = book.quickSave.get("file")
	if not file is String or not file.begins_with("user://"):
		return ""
	var relative: String = file.trim_prefix("user://")
	if relative.is_empty():
		return ""
	for part in relative.split("/"):
		if part.is_empty() or not part.is_valid_filename() or part.ends_with(".") or part.strip_edges() != part:
			return ""
	return file


func _init(file: String, magic: String, signature: PackedByteArray) -> void:
	path = file
	_magic = magic.to_ascii_buffer()
	_signature = signature


func _digest(payload: PackedByteArray) -> PackedByteArray:
	var context := HashingContext.new()
	context.start(HashingContext.HASH_SHA256)
	context.update(_signature)
	context.update(payload)
	return context.finish()


func read() -> PackedByteArray:
	notice = ""
	var source := path
	if not FileAccess.file_exists(source):
		source += ".previous"
		if not FileAccess.file_exists(source):
			return PackedByteArray()
	var stream := FileAccess.open(source, FileAccess.READ)
	if stream == null:
		notice = "无法打开本机快存，请检查文件权限"
		return PackedByteArray()
	notice = "快存文件损坏，已跳过读取"
	var size := stream.get_length() - HEADER_BYTES
	if size <= 0 or size > MAX_BYTES or stream.get_buffer(_magic.size()) != _magic:
		return PackedByteArray()
	if stream.get_buffer(SIGNATURE_BYTES) != _signature:
		notice = "剧情或素材已变更，旧快存无法读取"
		return PackedByteArray()
	var checksum := stream.get_buffer(SIGNATURE_BYTES)
	var payload := stream.get_buffer(size)
	stream.close()
	if payload.size() != size or _digest(payload) != checksum:
		return PackedByteArray()
	notice = ""
	return payload


func write(payload: PackedByteArray) -> bool:
	if payload.is_empty() or payload.size() > MAX_BYTES or _signature.size() != SIGNATURE_BYTES:
		return false
	var destination := ProjectSettings.globalize_path(path)
	if DirAccess.make_dir_recursive_absolute(destination.get_base_dir()) != OK:
		return false
	var temporary := destination + ".%d.tmp" % OS.get_process_id()
	var stream := FileAccess.open(temporary, FileAccess.WRITE)
	if stream == null:
		return false
	var complete := stream.store_buffer(_magic) and stream.store_buffer(_signature) \
		and stream.store_buffer(_digest(payload)) and stream.store_buffer(payload)
	stream.flush()
	complete = complete and stream.get_error() == OK and stream.get_length() == HEADER_BYTES + payload.size()
	stream.close()
	var previous := destination + ".previous"
	if not complete or (FileAccess.file_exists(destination) and DirAccess.rename_absolute(destination, previous) != OK):
		DirAccess.remove_absolute(temporary)
		return false
	if DirAccess.rename_absolute(temporary, destination) != OK:
		if FileAccess.file_exists(previous) and not FileAccess.file_exists(destination):
			DirAccess.rename_absolute(previous, destination)
		DirAccess.remove_absolute(temporary)
		return false
	if FileAccess.file_exists(previous):
		DirAccess.remove_absolute(previous)
	return true
