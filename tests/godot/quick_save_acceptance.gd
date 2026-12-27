extends SceneTree

const PlayerScene = preload("res://main.tscn")
const LINES := {
	"rain": "雨停了，我们去哪儿？",
	"river": "沿着这条街走，就能听到河水的声音。",
	"bank": "河灯亮起来了。",
	"books": "书页间有淡淡的墨香。",
}

var _player: Node
var _root_dir: String
var _last: Dictionary = {}
var _failed := false


func _initialize() -> void:
	_run.call_deferred()


func _fail(message: String) -> void:
	_failed = true
	push_error(message)
	quit(1)


func _check(valid: bool, message: String) -> void:
	if not valid:
		_fail(message)


func _key(code: Key) -> void:
	var event := InputEventKey.new()
	event.keycode = code
	event.pressed = true
	_player.stage._input(event)


func _check_line(line_id: String, favor: int) -> void:
	var body: RichTextLabel = _player.stage._dialogue._body
	_check(_player.story._waiting == "line" and _last.get("lineId") == line_id
		and _last.get("variables", {}).get("favor") == favor, "应停在 %s，favor=%d，实际 %s" % [line_id, favor, _last])
	_check(body.is_visible_in_tree() and body.get_parsed_text() == LINES[line_id], "对白画面与台词不符 " + line_id)


func _check_choice() -> void:
	var menu = _player.stage._menu
	_check(_player.story._waiting == "choice" and _last.get("nodeId") == "where"
		and _last.get("variables", {}).get("favor") == 3, "分支位置或好感度错误 %s" % _last)
	_check(menu.is_visible_in_tree() and menu._options.size() == 2, "河边和书店两个选项应同时可见")


func _to_choice() -> void:
	_player.stage.finish_text()
	_key(KEY_SPACE)
	_check_line("river", 3)
	_player.stage.finish_text()
	_key(KEY_SPACE)
	_check_choice()


func _save() -> void:
	_check(_player.story._quick_save.notice.is_empty(), "首次启动时发现异常快存")
	_to_choice()
	_key(KEY_1)
	_player.stage.finish_text()
	_check_line("bank", 5)
	var buttons = _player.stage._toolbar._buttons
	_check(buttons.load.disabled and not buttons.save.disabled, "到达河边时应可存档且尚无可读存档")
	if _failed:
		return
	_key(KEY_F2)
	_check(not buttons.load.disabled and _player.stage._toolbar._notice.text.contains("已快存"), "F2 未完成本机快存")
	_check_line("bank", 5)


func _check_history(current: String, excluded: String) -> void:
	_key(KEY_L)
	var view = _player.stage._history_view
	_check(paused and view.is_visible_in_tree(), "未打开对白回顾")
	_check(view.record_page != null, "新建作品未使用回顾列表")
	if _failed:
		return
	var text := ""
	for row in view.record_page._rows:
		_check(row._dialogue.is_visible_in_tree(), "回顾中的对白未显示")
		text += row._dialogue.text + "\n"
	var rain := text.find(LINES.rain)
	var river := text.find(LINES.river)
	_check(rain >= 0 and river > rain and text.find(LINES[current]) > river
		and text.count(LINES[current]) == 1 and not text.contains(LINES[excluded]), "回顾内容或分支顺序错误 " + text)
	_key(KEY_L)
	_check(not paused and not view.visible, "关闭回顾后未恢复剧情")


func _capture_bank() -> void:
	await create_timer(0.35).timeout
	await RenderingServer.frame_post_draw
	_check_line("bank", 5)
	var scene: Dictionary = _player.story._scene
	var world = _player.stage._world
	var portrait = world._portraits.get("stage:actor:heroine")
	_check(scene.get("background") == "road" and world._background._current != null, "读档未恢复街巷背景")
	_check(scene.actors.get("stage:actor:heroine", {}).get("assetId") == "normal" and portrait != null
		and portrait._front.is_visible_in_tree() and portrait._front.texture != null and portrait._front.modulate.a > 0.0,
		"读档未恢复阿宁的日常立绘")
	var music: Dictionary = _player._audio.snapshot().get("music", {})
	_check(music.get("assetId") == "music" and music.get("loop", false) and music.get("position", 0.0) > 0.0
		and not _player._audio.is_playing_voice(), "读档未恢复循环音乐或仍在播放上一句语音")
	var image := root.get_texture().get_image()
	if not root.visible or image == null or image.is_empty():
		_fail("读档窗口不可见或截图为空")
		return
	var result := image.save_png(_root_dir.path_join("quick-loaded.png"))
	_check(result == OK, "保存读档截图失败 " + error_string(result))


func _load() -> void:
	_player._audio.stop("music")
	_check(not _player._audio.snapshot().has("music"), "读档前未能停止开场音乐")
	_key(KEY_F3)
	_check_line("bank", 5)
	_check(_player.stage.text_complete(), "F3 后河边对白未完整显示")
	if _failed:
		return
	await _capture_bank()
	_check_history("bank", "books")
	_key(KEY_BACKSPACE)
	_check_choice()
	_key(KEY_2)
	_check_line("books", 3)
	_player.stage.finish_text()
	_check_history("books", "bank")
	_key(KEY_S)
	_check(_player.story._reading.mode.is_empty(), "读档后误将未读的书店路线设为可快进")
	_key(KEY_F5)
	_key(KEY_S)
	_check(_player.story._reading.mode == "skip", "读档后无法快进已读的开场对白")
	_player.story.tick(0.11)
	_check_line("river", 3)
	_player.story.tick(0.11)
	_check_choice()
	_check(_player.story._reading.mode.is_empty(), "已读快进未停在分支")


func _invalid() -> void:
	var notice: Label = _player.stage._toolbar._notice
	_check(notice.is_visible_in_tree() and (notice.text.contains("损坏") or notice.text.contains("变更")
		or notice.text.contains("版本")), "缺少拒绝损坏或不匹配快存的提示 " + notice.text)
	_key(KEY_F3)
	_check_line("rain", 0)
	_to_choice()
	_key(KEY_F3)
	_check_choice()
	_check(_player.stage._toolbar._buttons.load.disabled, "F3 后无效存档被当作可读存档")
	_key(KEY_2)
	_check_line("books", 3)


func _run() -> void:
	var args := OS.get_cmdline_user_args()
	if args.size() != 1 or DisplayServer.get_name() == "headless":
		_fail("快速存读档验收需要真实 Godot 窗口和唯一的剧情文件参数")
		return
	_root_dir = args[0].replace("\\", "/").get_base_dir()
	var mode := FileAccess.get_file_as_string(_root_dir.path_join("quick-mode.txt")).strip_edges()
	if mode not in ["save", "load", "invalid"]:
		_fail("快速存读档验收模式无效 " + mode)
		return
	_player = PlayerScene.instantiate()
	_player.story.changed.connect(func(info: Dictionary): _last = info.duplicate(true))
	_player.story.failed.connect(_fail)
	_player._audio.failed.connect(_fail)
	root.add_child(_player)
	await process_frame
	await RenderingServer.frame_post_draw
	_check_line("rain", 0)
	var buttons = _player.stage._toolbar._buttons
	_check(buttons.back.disabled and buttons.load.disabled == (mode != "load"), "启动时回退或读取状态错误 " + mode)
	if _failed:
		return
	match mode:
		"save": _save()
		"load": await _load()
		"invalid": _invalid()
	if not _failed:
		print("VNS_QUICK_ACCEPTED ", mode)
		_player.stage.command.emit("stop")
