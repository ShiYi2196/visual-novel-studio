extends SceneTree

const PlayerScene = preload("res://main.tscn")

var _position: Dictionary = {}


func _initialize() -> void:
	_run.call_deferred()


func _watch(player: Node) -> WeakRef:
	player.story.changed.connect(func(info: Dictionary): _position = info)
	return weakref(player.story)


func _run() -> void:
	var args := OS.get_cmdline_user_args()
	var book := args[0].replace("\\", "/")
	var directory := book.get_base_dir()
	var staged := book + ".pending"
	var player: Node = PlayerScene.instantiate()
	player._embedded = true
	var story := _watch(player)
	root.add_child(player)
	var stream := FileAccess.open(staged, FileAccess.WRITE)
	stream.store_string("{")
	stream.close()
	await create_timer(0.15).timeout
	if not player._session.is_empty() or not _position.is_empty() or player.stage.is_inside_tree() or player._pending_book != book:
		push_error("会话准备完成前不应进入剧情或上报位置。")
		quit(1)
		return
	print("VNS_BOOK_PENDING")
	var source := directory.get_base_dir().path_join("story.json")
	var contents := FileAccess.get_file_as_string(source)
	stream = FileAccess.open(staged, FileAccess.WRITE)
	stream.store_string(contents)
	stream.close()
	if DirAccess.rename_absolute(staged, book) != OK:
		quit(1)
		return
	await create_timer(1.5).timeout
	if not player._pending_book.is_empty() or player._session != directory.get_file().trim_prefix("run-") or _position.get("lineId") != "rain":
		push_error("发布完整剧本后应进入本次会话的首句。")
		quit(1)
		return
	var stage: WeakRef = weakref(player.stage)
	var audio: WeakRef = weakref(player._audio)
	paused = true
	await player._shutdown()
	if stage.get_ref() != null or audio.get_ref() != null or story.get_ref() != null:
		push_error("暂停时关闭播放器未释放已加载的会话：舞台 %s，音频 %s，剧情 %s" % [stage.get_ref(), audio.get_ref(), story.get_ref()])
		quit(1)
		return
	print("VNS_BOOK_ACCEPTED")
