extends SceneTree

const PlayerScene = preload("res://main.tscn")


func _initialize() -> void:
	_run.call_deferred()


func _run() -> void:
	for cancel in [false, true]:
		var player: Node = PlayerScene.instantiate()
		player._embedded = true
		root.add_child(player)
		var stage: WeakRef = weakref(player.stage)
		var audio: WeakRef = weakref(player._audio)
		var story: WeakRef = weakref(player.story)
		if player._pending_book.is_empty() or player.stage.is_inside_tree():
			push_error("剧本就绪前不可启动舞台")
			quit(1)
			return
		if cancel:
			player.notification.call_deferred(Node.NOTIFICATION_WM_CLOSE_REQUEST)
			await player._shutdown()
		else:
			player.free()
		if stage.get_ref() != null or audio.get_ref() != null or story.get_ref() != null:
			push_error("等待剧本时离开场景或重复关闭，遗留舞台、声音或剧情实例")
			quit(1)
			return
	print("VNS_PENDING_STOP_ACCEPTED")
