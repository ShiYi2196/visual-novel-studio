extends Control

const StageStyle = preload("stage_style.gd")

var _frames: Array
var _source: Source
var _mesh_transform := Transform2D.IDENTITY
var _resize: Dictionary
var _duration := 0.0
var _time := 0.0
var _speed := 1.0
var _loop := true
var _index := -1


class Source extends RefCounted:
	var textures: Array[Texture2D] = []
	var mesh: PackedByteArray


func _init() -> void:
	process_mode = PROCESS_MODE_PAUSABLE


func setup(data: Dictionary, sources: Dictionary = {}) -> void:
	clip_contents = true
	_index = -1
	_time = 0.0
	_source = null
	set_process(false)
	queue_redraw()
	if data.is_empty():
		return
	_frames = data.frames
	_duration = data.duration
	_speed = data.speed
	_loop = data.loop
	var cached: WeakRef = sources.get(data.file)
	if cached != null:
		_source = cached.get_ref()
	if _source == null:
		_source = Source.new()
		_source.mesh = FileAccess.get_file_as_bytes(data.file)
		for file: String in data.textures:
			var image := Image.load_from_file(file)
			if image == null or image.is_empty():
				return
			_source.textures.append(ImageTexture.create_from_image(image))
		sources[data.file] = weakref(_source)
	_index = 0
	set_process(_frames.size() > 1 and _duration > 0.0)
	_resize = data.resize
	if not resized.is_connected(_on_resize):
		resized.connect(_on_resize)
	_resize_mesh(data.resize)


func _on_resize() -> void:
	_resize_mesh(_resize)


func _resize_mesh(source: Dictionary) -> void:
	var original := Vector2(source.width, source.height)
	var origin := Vector2(0.5, 0.5)
	var ratio := 1.0
	if source.has("boundsWidth"):
		var bounds := Vector2(source.boundsWidth, source.boundsHeight)
		ratio = StageStyle.fit_ratio(size, bounds) / StageStyle.fit_ratio(original, bounds)
	else:
		origin = Vector2(source.originX, source.originY)
	_mesh_transform = Transform2D(0.0, Vector2.ONE * ratio, 0.0, (size - original * ratio) * origin)
	queue_redraw()


func _process(delta: float) -> void:
	if _index < 0 or not is_visible_in_tree():
		return
	_time += delta * _speed
	if _loop:
		_time = fmod(_time, _duration)
	elif _time >= _duration:
		set_process(false)
	var next := mini(_frames.size() - 1, floori(_time / _duration * _frames.size()))
	if next != _index:
		_index = next
		queue_redraw()


func _draw() -> void:
	if _index < 0 or size.x <= 0.0 or size.y <= 0.0:
		return
	draw_set_transform_matrix(_mesh_transform)
	for batch: Dictionary in _frames[_index]:
		var start := int(batch.offset)
		var end := start + int(batch.vertices)
		var data := _source.mesh.slice(start, end).to_float32_array()
		var indices := _source.mesh.slice(end, end + int(batch.indices)).to_int32_array()
		var points := PackedVector2Array()
		var uvs := PackedVector2Array()
		var colors := PackedColorArray()
		for offset in range(0, data.size(), 8):
			points.append(Vector2(data[offset], data[offset + 1]))
			uvs.append(Vector2(data[offset + 2], data[offset + 3]))
			colors.append(Color(data[offset + 4], data[offset + 5], data[offset + 6], data[offset + 7]))
		RenderingServer.canvas_item_add_triangle_array(get_canvas_item(), indices, points, colors, uvs,
			PackedInt32Array(), PackedFloat32Array(), _source.textures[int(batch.page)].get_rid())
