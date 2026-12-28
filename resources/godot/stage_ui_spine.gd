extends "stage_title_spine.gd"

signal playback_event(handlers: Array, snapshot: Dictionary)
signal failed(message: String)

var _layer: Dictionary
var _animations := {}
var _sources: Dictionary
var _animation := ""
var _paused := false
var _finished := false
var _pending := ""


func _ready() -> void:
	# 页面可在入树前完成配置。Godot 启用 _process 后再应用自动播放和速度设置。
	_sync_process()


func configure(layer: Dictionary, library: Array, sources: Dictionary) -> void:
	_layer = layer
	_sources = sources
	var settings: Dictionary = layer.get("spine", {})
	var initial := _data(library, int(layer.get("spineIndex", -1)))
	var motion: String = initial.get("animation", settings.get("animation", ""))
	_animations[motion] = initial
	for variant: Dictionary in layer.get("spineVariants", []):
		_animations[variant.name] = _data(library, int(variant.index))
	_speed = settings.get("speed", 1.0)
	_paused = not settings.get("autoplay", true)
	_start(motion, settings.get("loop", true))
	_sync_process()


func _data(library: Array, index: int) -> Dictionary:
	if index < 0 or index >= library.size():
		return {}
	return library[index].get("animationData", {})


func _start(motion: String, loop: bool) -> void:
	var speed := _speed
	var data: Dictionary = _animations.get(motion, {})
	if motion != _animation or _index < 0:
		setup(data, _sources)
	elif _index != 0:
		_index = 0
		queue_redraw()
	_time = 0.0
	_speed = speed
	_animation = motion
	_loop = loop
	_finished = _index < 0
	_pending = "failed" if _finished else ""
	if _finished:
		_duration = 0.0


func apply_commands(commands: Array[Dictionary]) -> void:
	for command in commands:
		if command.componentId != _layer.id:
			continue
		match command.operation:
			"pauseSpine":
				_paused = command.value
			"setSpineSpeed":
				_speed = command.value
			"playSpine":
				_paused = false
				if command.restart or command.value != _animation or _finished:
					_start(command.value, command.loop)
				else:
					_loop = command.loop
	_sync_process()


func discard_pending_event() -> void:
	if not _pending.is_empty():
		_pending = ""
		_sync_process()


func _sync_process() -> void:
	set_process(not _pending.is_empty() or (not _finished and not _paused and _speed > 0.0
		and not _animation.is_empty() and (_duration > 0.0 or not _loop)))


func _process(delta: float) -> void:
	if not is_visible_in_tree():
		return
	if not _pending.is_empty():
		var trigger := _pending
		_pending = ""
		set_process(false)
		var handlers: Array = _layer.get("spineEvents", {}).get(trigger, [])
		var error := ""
		if trigger == "failed":
			error = "骨骼动画无法加载。" if _animations.has(_animation) else "当前骨骼素材没有所选动画。"
		if not handlers.is_empty() and playback_event.has_connections():
			playback_event.emit(handlers, {"spine:assetId": _layer.assetId, "spine:animation": _animation,
				"spine:skin": _layer.get("spine", {}).get("skin", ""), "spine:position": _time,
				"spine:duration": _duration, "spine:error": error})
		elif not error.is_empty():
			failed.emit(error)
		return
	if _duration > 0.0:
		super._process(delta)
	if not _loop and _time >= _duration:
		_time = _duration
		_finished = true
		_pending = "completed"
		_sync_process()
