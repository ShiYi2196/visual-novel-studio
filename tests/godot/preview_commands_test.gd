extends SceneTree

const Commands = preload("res://preview_commands.gd")
const FIRST := {"version": 1, "sessionId": "test", "revision": 1, "action": "pause"}

var _failures := 0
var _directory: String


func _check(ok: bool, detail: String) -> void:
	if not ok:
		_failures += 1
		push_error(detail)


func _write(number: int, text: String) -> void:
	var stream := FileAccess.open(_directory.path_join("command-%d.json" % number), FileAccess.WRITE)
	_check(stream != null, "无法在隔离目录写入指令")
	if stream != null:
		stream.store_string(text)
		stream.close()


func _initialize() -> void:
	var temp := DirAccess.create_temp("vns-commands-")
	if temp == null:
		quit(1)
		return
	_directory = temp.get_current_dir()
	var queue := Commands.new(_directory, "test")
	var second := FIRST.merged({"revision": 2, "action": "resume"}, true)
	_write(2, JSON.stringify(second))
	for attempt in Commands.MAX_ATTEMPTS + 1:
		_check(queue.take().is_empty() and queue.error.is_empty(), "没有新指令时不应超时或越过序号")
	for incomplete in ["", "{", "{\"version\":1"]:
		_write(1, incomplete)
		_check(queue.take().is_empty() and queue.error.is_empty(), "短暂读不到完整内容时应等待原指令")
	_write(1, JSON.stringify(FIRST))
	var pause := queue.take()
	var resume := queue.take()
	_check(pause.get("action") == "pause" and pause.get("revision") == 1, "恢复后应先读取暂停指令 " + str(pause))
	_check(resume.get("action") == "resume" and resume.get("revision") == 2, "恢复后应再读取继续指令 " + str(resume))
	_check(queue.take().is_empty() and queue.error.is_empty(), "完成的指令不应重复执行")
	for change in [{"version": 2}, {"sessionId": "other"}, {"revision": 2}]:
		var foreign := Commands.new(_directory, "test")
		_write(1, JSON.stringify(FIRST.merged(change, true)))
		_check(foreign.take().is_empty() and foreign.error.contains("不匹配"), "会话、版本或序号不匹配时应立即拒绝")
	for content in ["", "{"]:
		var broken := Commands.new(_directory, "test")
		_write(1, content)
		for attempt in Commands.MAX_ATTEMPTS - 1:
			_check(broken.take().is_empty() and broken.error.is_empty(), "未到重试上限就中断试玩")
		_check(broken.take().is_empty() and broken.error.contains("第 1 条"), "损坏指令应在有限重试后指出序号")
	print("试玩指令失败数 ", _failures)
	quit(0 if _failures == 0 else 1)
