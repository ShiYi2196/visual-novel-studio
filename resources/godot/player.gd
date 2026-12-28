extends Node

const Stage = preload("res://stage.gd")
const Audio = preload("res://audio.gd")
const Story = preload("res://story.gd")
const PreviewCommands = preload("res://preview_commands.gd")
const WindowSettings = preload("res://player_window_settings.gd")

var stage := Stage.new()
var story := Story.new()
var _audio := Audio.new()
var _session := ""
var _commands: PreviewCommands
var _window_settings: WindowSettings
var _sequence := 0
var _poll := 0.0
var _closing := false
var _paused := false
var _embedded := Engine.is_embedded_in_editor()
var _release := not OS.has_feature("editor")
var _restart_root := ""
var _parked := false
var _pending_book := ""


func _session_id_valid(value: String) -> bool:
	return RegEx.create_from_string("^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$").search(value) != null


func _ready() -> void:
	get_tree().auto_accept_quit = false
	var args := OS.get_cmdline_user_args()
	if _embedded and not _release and args.size() == 2 and args[1] == "--wait-for-book":
		var pending := args[0].replace("\\", "/")
		var folder := pending.get_base_dir().get_file()
		if pending.get_file() != "story.json" or not folder.begins_with("run-") or not _session_id_valid(folder.trim_prefix("run-")):
			get_tree().quit(1)
			return
		_pending_book = pending
		return
	if not _release and args.size() != 1:
		get_tree().quit(1)
		return
	_open_book("res://story.json" if _release else args[0].replace("\\", "/"))


func _open_book(file: String) -> void:
	var book: Variant = JSON.parse_string(FileAccess.get_file_as_string(file))
	if not book is Dictionary or book.get("version") != 1 or book.get("release", false) != _release:
		get_tree().quit(1)
		return
	_session = book.get("sessionId", "")
	if not _pending_book.is_empty():
		if file.get_base_dir().get_file() != "run-" + _session:
			get_tree().quit(1)
			return
		_pending_book = ""
	if _embedded and not _release and file.get_base_dir().get_file() == "run-" + _session:
		_restart_root = file.get_base_dir().get_base_dir()
	_start_book(book, file)


func _start_book(book: Dictionary, file: String) -> void:
	if not _release:
		_commands = PreviewCommands.new(file.get_base_dir(), _session)
	var window := get_window()
	window.content_scale_size = Vector2i(book.width, book.height)
	window.title = book.name if _release else ("%s · 叙事工坊试玩" % book.name if book.has("title") else "%s · 叙事工坊剧情试玩" % book.name)
	var desktop := not OS.has_feature("web") and not OS.has_feature("mobile") and DisplayServer.get_name() != "headless"
	if desktop and not _embedded and window.mode != Window.MODE_MINIMIZED:
		var available := DisplayServer.screen_get_usable_rect(window.current_screen).size
		if available.x > 0 and available.y > 0:
			var canvas := Vector2(book.width, book.height)
			window.size = Vector2i(canvas * minf(minf(1280, available.x * 0.94) / canvas.x, minf(800, available.y * 0.85) / canvas.y))
			window.move_to_center()
			window.show()
	add_child(stage)
	stage.setup(book, _embedded)
	_audio.process_mode = PROCESS_MODE_PAUSABLE
	add_child(_audio)
	_audio.setup(book.assets, book.get("preferences", {}))
	_audio.failed.connect(_error)
	stage.typing_requested.connect(_audio.play_typing)
	stage.typing_stopped.connect(_audio.stop_typing)
	stage.command.connect(_stage_command)
	stage.chosen.connect(story.choose)
	stage.interacted.connect(story.interact)
	story.failed.connect(_error)
	if not _release:
		stage.reading_changed.connect(func(reading: Dictionary): _emit("reading", {"reading": reading}))
		stage.asset_warning.connect(func(message: String): _emit("assetWarning", {"message": message.left(3000)}))
		story.changed.connect(func(info: Dictionary): _emit("position", info))
		story.trace.packet_ready.connect(func(packet: Dictionary): _emit("debug", {"packet": packet}))
	story.pause_changed.connect(_pause)
	story.browsing_changed.connect(func(active: bool): get_tree().paused = active or _paused)
	story.setup(book, stage, _audio)
	if desktop and not _closing and book.has("windowSettings"):
		_window_settings = WindowSettings.new(book, story._state, window, _embedded, stage.notice)
	if _release:
		if desktop and window.visible and not window.has_focus() and window.mode != Window.MODE_MINIMIZED:
			DisplayServer.window_move_to_foreground()
			window.grab_focus()
		return
	await get_tree().process_frame
	if DisplayServer.get_name() != "headless":
		await RenderingServer.frame_post_draw
	if not _closing:
		var fields := {}
		if _embedded or (OS.get_name() == "Windows" and DisplayServer.get_name() != "headless"):
			fields.windowId = str(DisplayServer.window_get_native_handle(DisplayServer.WINDOW_HANDLE))
		_emit("ready", fields)


func _emit(kind: String, fields: Dictionary = {}) -> void:
	if _release:
		return
	_sequence += 1
	var event := {"version": 1, "sessionId": _session, "sequence": _sequence, "kind": kind}
	event.merge(fields)
	print("VNS_GODOT:" + JSON.stringify(event, "", false, true))


func _pause(paused: bool) -> void:
	if paused == _paused:
		return
	_paused = paused
	get_tree().paused = paused or story._browsing
	_emit("state", {"paused": paused})


func _error(message: String) -> void:
	if _release and not _closing:
		OS.alert(message.left(1000), "游戏运行出错")
	_emit("error", {"message": message.left(3000)})
	_shutdown()


func _notification(what: int) -> void:
	if what == NOTIFICATION_WM_CLOSE_REQUEST:
		_shutdown()


func _close_story() -> void:
	if _window_settings != null:
		_window_settings.close()
		_window_settings = null
	story.shutdown()


func _release_book() -> void:
	stage.free()
	_audio.free()
	stage = null
	_audio = null
	story = null


func _exit_tree() -> void:
	if is_instance_valid(stage) and stage.get_parent() == null:
		_release_book()


func _shutdown() -> void:
	if _closing:
		return
	_closing = true
	if not _parked and _pending_book.is_empty():
		_close_story()
		_audio.clear()
	await get_tree().create_timer(0.2, true).timeout
	if not _parked:
		_release_book()
	get_tree().quit()


func _park(revision: int) -> void:
	_close_story()
	if _closing:
		return
	_parked = true
	_release_book()
	_paused = false
	get_tree().paused = false
	_commands = PreviewCommands.new(_restart_root, _session)
	_emit("ack", {"revision": revision})


func _reload(next: String) -> void:
	if next == _session or not _session_id_valid(next):
		_error("新的试玩会话编号无效。")
		return
	_session = next
	_sequence = 0
	var file := _restart_root.path_join("run-" + next).path_join("story.json")
	var book: Variant = JSON.parse_string(FileAccess.get_file_as_string(file))
	if not book is Dictionary or book.get("version") != 1 or book.get("sessionId") != next or book.get("release", false):
		_error("无法读取本次试玩内容，请重新运行。")
		return
	stage = Stage.new()
	story = Story.new()
	_audio = Audio.new()
	_poll = 0.0
	_parked = false
	_start_book(book, file)


func _stage_command(action: String) -> void:
	if _embedded and action in ["focusEditor", "restartEditor"]:
		_emit("shortcut", {"action": "restart" if action == "restartEditor" else "focusEditor"})
		return
	if not _closing and action == "resume" and story.trace.paused:
		story.debug({"action": "continue"}, story.trace.acknowledgement)
		return
	_command(action)


func _command(action: String) -> void:
	if _closing:
		return
	match action:
		"edit":
			story.command("pause")
			_emit("edit")
		"stop": _shutdown()
		"focus":
			var window := get_window()
			if not _embedded:
				if window.mode == Window.MODE_MINIMIZED:
					window.mode = Window.MODE_WINDOWED
				window.show()
				var work := DisplayServer.screen_get_usable_rect(window.current_screen)
				if not work.encloses(Rect2i(window.position, window.size)):
					window.move_to_center()
				DisplayServer.window_move_to_foreground()
			window.grab_focus()
		_: story.command(action)


func _process(delta: float) -> void:
	if _closing:
		return
	if _release:
		story.tick(delta)
		return
	if not _pending_book.is_empty():
		_poll -= delta
		if _poll <= 0.0:
			_poll = 0.04
			if FileAccess.file_exists(_pending_book):
				_open_book(_pending_book)
		return
	if _session.is_empty():
		return
	_poll -= delta
	if _poll <= 0.0:
		_poll = 0.04
		for index in 8:
			if _closing or not _read_command():
				break
	if not _closing and not _parked:
		story.tick(delta)


func _read_command() -> bool:
	var packet := _commands.take()
	if packet.is_empty():
		if not _commands.error.is_empty():
			_error(_commands.error)
		return false
	var revision := int(packet.revision)
	var action: Variant = packet.get("action")
	if _parked:
		if action is String and action == "stop":
			_shutdown()
		elif action is String and action.begins_with("reload:"):
			_reload(action.trim_prefix("reload:"))
		else:
			_error("等待新会话时收到无效试玩命令。")
		return false
	if not _restart_root.is_empty() and action is String and action == "park":
		_park(revision)
		return false
	if action is String and action in ["pause", "resume", "stop", "focus"]:
		_command(action)
		_emit("ack", {"revision": revision})
	elif not _release and action is String and action in ["back", "history", "auto", "skip", "save", "load", "slots", "clean"]:
		if stage.reading_command(action):
			if action == "history" and story._reviewing or action == "slots" and story._browsing:
				get_window().grab_focus()
			if action == "save" and not story.save_error.is_empty():
				_emit("ack", {"revision": revision, "error": story.save_error})
			else:
				_emit("ack", {"revision": revision})
		else:
			_emit("ack", {"revision": revision, "error": "剧情位置已改变，操作未执行。"})
	elif action is Dictionary and action.get("sessionId") == _session and story.trace.enabled:
		_emit("ack", {"revision": revision})
		story.debug(action, revision)
	else:
		_emit("ack", {"revision": revision, "error": "无效的试玩命令。"})
	return true
