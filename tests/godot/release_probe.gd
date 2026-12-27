extends "res://game_main.gd"

var _probe_file := ""
var _capturing := false


func _ready() -> void:
	var directory := OS.get_environment("VNS_TEST_VIEWPORT")
	if not directory.is_absolute_path() or not DirAccess.dir_exists_absolute(directory):
		get_tree().quit(1)
		return
	_probe_file = directory.path_join("viewport-%d" % OS.get_process_id())
	super._ready()


func _process(delta: float) -> void:
	super._process(delta)
	if _closing or _capturing or not FileAccess.file_exists(_probe_file + ".request"):
		return
	_capturing = true
	if DirAccess.remove_absolute(_probe_file + ".request") != OK:
		get_tree().quit(2)
		return
	await RenderingServer.frame_post_draw
	var picture := get_viewport().get_texture().get_image()
	if picture == null or picture.save_png(_probe_file + ".tmp.png") != OK:
		get_tree().quit(3)
		return
	if DirAccess.rename_absolute(_probe_file + ".tmp.png", _probe_file + ".png") != OK:
		get_tree().quit(4)
	_capturing = false
