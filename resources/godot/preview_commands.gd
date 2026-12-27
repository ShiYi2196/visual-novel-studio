extends RefCounted

const MAX_ATTEMPTS := 12

var error := ""
var _directory: String
var _session: String
var _next := 1
var _attempts := 0


func _init(directory: String, session: String) -> void:
	_directory = directory
	_session = session


func take() -> Dictionary:
	if not error.is_empty():
		return {}
	var file := _directory.path_join("command-%d.json" % _next)
	if _attempts == 0 and not FileAccess.file_exists(file):
		return {}
	var stream := FileAccess.open(file, FileAccess.READ)
	var message := ""
	if stream != null:
		message = stream.get_as_text()
		stream.close()
	var json := JSON.new()
	if message.is_empty() or json.parse(message) != OK:
		_attempts += 1
		if _attempts >= MAX_ATTEMPTS:
			error = "无法读取第 %d 条试玩指令，请重新运行。" % _next if message.is_empty() else "第 %d 条试玩指令格式错误，请重新运行。" % _next
		return {}
	var packet: Variant = json.data
	if not packet is Dictionary or packet.get("version") != 1 or packet.get("sessionId") != _session or packet.get("revision") != _next:
		error = "第 %d 条试玩指令的版本、会话或序号不匹配，请重新运行。" % _next
		return {}
	_attempts = 0
	_next += 1
	DirAccess.remove_absolute(file)
	return packet
