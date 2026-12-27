extends TextureRect

signal failed(message: String)
signal playback_event(handlers: Array, snapshot: Dictionary)

const Assets = preload("stage_assets.gd")
const Video = preload("visual_video.gd")

var _assets: Assets
var _layer: Dictionary
var _video: Video
var _elapsed := 0.0
var _duration := 0.0
var _paused := false
var _status := "playing"
var _pending := {}


func _init(assets: Assets, layer: Dictionary) -> void:
	_assets = assets
	_layer = layer
	if layer.get("assetId", "").is_empty():
		_status = "empty"
	process_mode = PROCESS_MODE_PAUSABLE
	mouse_filter = MOUSE_FILTER_IGNORE
	expand_mode = EXPAND_IGNORE_SIZE
	match layer.style.get("imageFit", "stretch"):
		"contain": stretch_mode = STRETCH_KEEP_ASPECT_CENTERED
		"cover": stretch_mode = STRETCH_KEEP_ASPECT_COVERED
		_: stretch_mode = STRETCH_SCALE


func _ready() -> void:
	visibility_changed.connect(_sync_visibility)
	_sync_visibility()


func _exit_tree() -> void:
	visibility_changed.disconnect(_sync_visibility)
	_reset_playback()
	if _status != "empty":
		_status = "playing"
	request_ready()


func _reset_playback() -> void:
	_release()
	_pending = {}
	_elapsed = 0.0


func set_asset(asset_id: String, fallback_id: String = "") -> void:
	var next := asset_id
	if not next.is_empty() and not _assets.has_media(next, "video"):
		next = fallback_id
	if next == _layer.get("assetId", ""):
		return
	_layer = _layer.duplicate(true)
	_layer.assetId = next
	_status = "playing" if not next.is_empty() else "empty"
	_reset_playback()
	if is_inside_tree():
		_sync_visibility()


func discard_pending_event() -> void:
	if not _pending.is_empty():
		_pending = {}
		_sync_process()


func _release() -> void:
	set_process(false)
	if _video != null:
		_video.silence()
		_video = null
	texture = null
	_duration = 0.0


func _poster() -> void:
	if _layer.has("posterId"):
		texture = _assets.image(_layer.posterId)


func _finish(error: bool) -> void:
	_status = "failed" if error else "ended"
	var position := minf(_elapsed, _duration)
	if _layer.get("loop", true) and _duration > 0.0:
		position = fposmod(_elapsed, _duration)
	if error or _layer.get("videoEvents", {}).has(_status):
		_pending = {"video:assetId": _layer.assetId, "video:position": position, "video:duration": _duration,
			"video:durationKnown": _duration > 0.0, "video:error": "页面视频无法读取或播放：%s" % _layer.assetId if error else ""}
	_release()
	_poster()
	_sync_process()


func apply_commands(commands: Array[Dictionary]) -> void:
	if _status == "empty":
		return
	var changed := false
	for command in commands:
		if command.componentId != _layer.id:
			continue
		match command.operation:
			"stop":
				_reset_playback()
				_status = "stopped"
			"pause":
				if _status not in ["playing", "paused"]:
					continue
				_status = "paused" if command.value else "playing"
			"play":
				if command.value or _status in ["stopped", "ended", "failed"]:
					_reset_playback()
				_status = "playing"
		changed = true
	if changed and is_inside_tree():
		_sync_visibility()


func _sync_visibility() -> void:
	if not is_visible_in_tree():
		_release()
		return
	if _status not in ["playing", "paused"]:
		_poster()
		_sync_process()
		return
	if _video != null:
		_sync_process()
		return
	var source := _assets.video(_layer.assetId)
	if source == null:
		_finish(true)
		return
	_duration = source.duration
	_video = Video.new()
	if not _video.setup({"persistent": true, "loop": _layer.get("loop", true), "muted": true}, source):
		_finish(true)
		return
	if _elapsed > 0.0 and _video.sample(self, _elapsed, -1.0) <= 0.0:
		_finish(_video.failed)
		return
	texture = _video.texture
	_sync_process()


func _sync_process() -> void:
	set_process(is_visible_in_tree() and not _paused and (not _pending.is_empty() or _video != null and _status == "playing"))


func set_paused(paused: bool) -> void:
	if _paused == paused:
		return
	_paused = paused
	_sync_process()


func _process(delta: float) -> void:
	if not _pending.is_empty():
		var snapshot := _pending
		_pending = {}
		set_process(false)
		var handlers: Array = _layer.get("videoEvents", {}).get(_status, [])
		if not handlers.is_empty() and playback_event.has_connections():
			playback_event.emit(handlers, snapshot)
		elif _status == "failed":
			failed.emit(snapshot["video:error"])
		return
	_elapsed += delta
	if _video.sample(self, _elapsed, -1.0) <= 0.0:
		_finish(_video.failed)
