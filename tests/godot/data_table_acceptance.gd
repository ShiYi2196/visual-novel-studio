extends Node

const PlayerScene = preload("res://main.tscn")
const Tables = preload("res://data_tables.gd")
const StagePage = preload("res://stage_page.gd")
const WINDOW := Vector2i(1280, 720)

var _player: Node
var _page: StagePage
var _directory := ""
var _plan: Dictionary
var _results := {}
var _failed := false
var root: Window


func _ready() -> void:
	process_mode = PROCESS_MODE_ALWAYS
	root = get_tree().root
	_run.call_deferred()


func _fail(message: String) -> void:
	if _failed:
		return
	_failed = true
	push_error("商店验收失败：" + message)
	get_tree().quit(1)


func _frames(count: int) -> void:
	for tick in range(count):
		await get_tree().process_frame
	await RenderingServer.frame_post_draw


func _key(code: Key) -> void:
	for down: bool in [true, false]:
		var event := InputEventKey.new()
		event.keycode = code
		event.pressed = down
		root.push_input(event, true)


func _click(action: String) -> bool:
	var button: Button = _page._inputs.get(_plan.buttonId + ":" + action, {}).get("button")
	if button == null or not button.is_visible_in_tree() or button.disabled:
		_fail("按钮不可用：" + action)
		return false
	var center := button.get_global_transform_with_canvas() * (button.size * 0.5)
	var motion := InputEventMouseMotion.new()
	motion.position = center
	motion.global_position = center
	motion.relative = center - root.get_mouse_position()
	root.push_input(motion, true)
	if not root.get_visible_rect().has_point(center) or root.gui_get_hovered_control() != button:
		_fail("鼠标未命中按钮：" + action)
		return false
	for down: bool in [true, false]:
		var event := InputEventMouseButton.new()
		event.position = center
		event.global_position = center
		event.button_index = MOUSE_BUTTON_LEFT
		event.button_mask = MOUSE_BUTTON_MASK_LEFT if down else 0
		event.pressed = down
		root.push_input(event, true)
	return not _failed


func _check(label: String, money: int, count: int) -> bool:
	await _frames(8)
	var state = _player.story._state
	if _page == null or _player.stage._game_page != _page or not root.visible or root.mode == Window.MODE_MINIMIZED:
		_fail("商店页面不可用或被替换：" + label)
		return false
	var rows := {}
	for id in _plan.order:
		rows[id] = {}
	for item: Dictionary in _page._items:
		var layer: Dictionary = item.layer
		if layer.has("tableRow") and layer.tableRepeat.has("fieldId"):
			rows[layer.tableRow.rowId][layer.tableRepeat.fieldId] = item.bound.get("text")
	var quest: bool = state.variables[_plan.progress]
	var balance: float = state.variables[_plan.balance]
	var hint: String = state.variables[_plan.hint]
	_results[label] = {"rows": rows, "quest": quest, "balance": balance, "hint": hint, "changes": state.tables.changes.duplicate(true)}
	if rows[_plan.order[1]].earned != ("星辉卡" if count > 0 else "") or count > 0 and hint != ("金币不足" if label == "blocked" else "星辉卡"):
		_fail(label + " 关联行读取错误：" + JSON.stringify(_results[label]))
		return false
	var screen := root.get_texture().get_image()
	if screen.save_png(_directory.path_join(label + ".png")) != OK:
		_fail("无法截取画面")
		return false
	if balance != money or quest != (count > 0) or int(rows[_plan.order[1]].quantity) != count:
		_fail(label + " 购买结果错误：" + JSON.stringify(_results[label]))
		return false
	return true


func _run() -> void:
	var args := OS.get_cmdline_user_args()
	if args.size() != 1 or DisplayServer.get_name() == "headless":
		_fail("需要真实窗口和隔离工程")
		return
	_directory = args[0].replace("\\", "/").get_base_dir()
	var profile := _directory.get_base_dir().path_join("profile")
	if not ProjectSettings.globalize_path("user://").replace("\\", "/").begins_with(profile + "/"):
		_fail("用户目录没有隔离")
		return
	_plan = JSON.parse_string(FileAccess.get_file_as_string(_directory.path_join("plan.json")))
	_player = PlayerScene.instantiate()
	_player.story.failed.connect(_fail)
	root.add_child(_player)
	root.size = WINDOW
	root.move_to_center()
	await _frames(8)
	if _player._release == OS.has_feature("editor"):
		_fail("播放器入口不符合预期")
		return
	if _player.story._waiting == "title":
		_player.story.command("start")
		await _frames(8)
	_page = _player.stage._game_page
	if not await _check(_plan.mode + "-new", 60, 0):
		return
	if _plan.mode == "save":
		if not _click(_plan.order[1]) or not await _check("bought", 30, 1):
			return
		_key(KEY_F2)
		await _frames(6)
		if not _player.story.save_error.is_empty() or _player.story._slots.quick_history.is_empty():
			_fail("快存失败：" + _player.story.save_error)
			return
		if not _click(_plan.order[1]) or not await _check("second", 0, 2):
			return
		if not _click(_plan.order[1]) or not await _check("blocked", 0, 2):
			return
	else:
		_key(KEY_F3)
		await _frames(10)
		_page = _player.stage._game_page
		if not await _check("restored", 30, 1):
			return
		var state: Dictionary = _player.story._state.tables.changes
		var book := {"dataTables": _player.story._state.tables.definitions.duplicate(true)}
		var table: Dictionary = book.dataTables[_plan.tableId]
		table.columns.earned.targetTableId = _plan.tableId
		if not Tables.problem(book, state).contains("目标表"):
			_fail("未拒绝已换目标表的行引用")
			return
		table.columns.earned.targetTableId = _plan.rewardTable
		var rewards: Dictionary = book.dataTables[_plan.rewardTable].rows
		var reward: Dictionary = rewards[_plan.rewardRow]
		rewards.erase(_plan.rewardRow)
		if not Tables.problem(book, state).contains("关联行"):
			_fail("未拒绝存档中已失效的关联行")
			return
		rewards[_plan.rewardRow] = reward
		var warnings := {}
		table.columns.quantity.initial = 2.0
		if Tables.problem(book, state, warnings) != "" or warnings.is_empty():
			_fail("未报告默认值变化")
			return
		table.columns.quantity.type = "string"
		if not Tables.problem(book, state).contains("quantity"):
			_fail("未拒绝不匹配的列类型")
			return
		table.columns.erase("quantity")
		if not Tables.problem(book, state).contains("quantity"):
			_fail("未报告删除的列")
			return
		table.rows.erase(_plan.order[1])
		if not Tables.problem(book, state).contains(_plan.order[1]):
			_fail("未报告删除的行")
			return
	var report := FileAccess.open(_directory.path_join(_plan.mode + ".json"), FileAccess.WRITE)
	report.store_string(JSON.stringify(_results))
	report.close()
	get_tree().quit(0)
