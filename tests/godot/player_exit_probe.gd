extends SceneTree

const PlayerScene = preload("res://main.tscn")


func _initialize() -> void:
	quit()


func _finalize() -> void:
	print("VNS_PLAYER_EXIT_FINALIZED")
