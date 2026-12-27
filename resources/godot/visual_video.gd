extends RefCounted

const SYNC_TOLERANCE := 0.12

class Source extends RefCounted:
	var duration: float
	var fps: float
	var _extent: Vector2i
	var _file: FileAccess
	var _frames: PackedInt64Array
	var _audio_range: Dictionary
	var _stream: AudioStreamOggVorbis

	func open(path: String, data: Dictionary) -> bool:
		if path.is_empty() or not data.get("frames") is Array or data.frames.is_empty() or data.frames.size() > 36000 or data.frames.size() % 2 != 0:
			return false
		_file = FileAccess.open(path, FileAccess.READ)
		if _file == null:
			return false
		_extent = Vector2i(data.get("width", 0), data.get("height", 0))
		duration = float(data.get("duration", 0))
		fps = float(data.get("fps", 0))
		if _extent.x <= 0 or _extent.y <= 0 or maxi(_extent.x, _extent.y) > 1920 or mini(_extent.x, _extent.y) > 1080:
			return false
		if not is_finite(duration) or duration <= 0.0 or duration > 600.0 or not is_finite(fps) or fps <= 0.0 or fps > 30.0:
			return false
		_frames = PackedInt64Array(data.frames)
		var end := 0
		var length := _file.get_length()
		for index in range(0, _frames.size(), 2):
			var offset := _frames[index]
			var count := _frames[index + 1]
			if offset < end or count <= 0 or count > 12 * 1024 * 1024 or offset > length - count:
				return false
			end = offset + count
		_audio_range = data.get("audio", {})
		if not _audio_range.is_empty():
			var offset := int(_audio_range.get("offset", -1))
			var count := int(_audio_range.get("size", 0))
			if offset < end or count <= 0 or count > 32 * 1024 * 1024 or offset > length - count:
				return false
		return true

	func frame_at(seconds: float) -> int:
		return clampi(floori(seconds * fps + 1e-8), 0, (_frames.size() >> 1) - 1)

	func decode(index: int) -> Image:
		_file.seek(_frames[2 * index])
		var bytes := _file.get_buffer(_frames[2 * index + 1])
		var image := Image.new()
		if image.load_jpg_from_buffer(bytes) != OK or image.get_size() != _extent:
			return null
		return image

	func has_audio() -> bool:
		return not _audio_range.is_empty()

	func audio() -> AudioStreamOggVorbis:
		if _stream == null and has_audio():
			_file.seek(int(_audio_range.offset))
			_stream = AudioStreamOggVorbis.load_from_buffer(_file.get_buffer(int(_audio_range.size)))
		return _stream


var texture: ImageTexture
var failed := false
var _source: Source
var _object: Dictionary
var _audio: AudioStreamPlayer
var _frame := -1
var _start: float
var _length: float
var _lifetime: float
var _last_position := -1.0


func setup(object: Dictionary, source: Source) -> bool:
	_object = object
	_source = source
	_start = object.get("mediaOffset", 0.0)
	_lifetime = INF if object.get("persistent", false) else float(object.duration)
	_length = minf(_lifetime, source.duration - _start)
	return _length > 0.0 and _draw_frame(_start)


func _draw_frame(seconds: float) -> bool:
	var frame := _source.frame_at(seconds)
	if frame == _frame:
		return true
	var image := _source.decode(frame)
	if image == null:
		failed = true
		return false
	if texture == null:
		texture = ImageTexture.create_from_image(image)
	else:
		texture.update(image)
	_frame = frame
	return true


func silence() -> void:
	if _audio != null and (_audio.playing or _audio.stream_paused):
		_audio.stop()
	_last_position = -1.0


func _play(parent: Node, seconds: float, gain: float) -> void:
	if not _source.has_audio() or _object.get("muted", false) or gain < 0.0:
		silence()
		return
	if _audio == null:
		var stream := _source.audio()
		if stream == null:
			failed = true
			return
		_audio = AudioStreamPlayer.new()
		_audio.process_mode = Node.PROCESS_MODE_PAUSABLE
		_audio.stream = stream
		parent.add_child(_audio)
	if seconds >= _audio.stream.get_length():
		silence()
		return
	_audio.volume_linear = gain * _object.get("volume", 1.0)
	if not _audio.playing and not _audio.stream_paused:
		_audio.play(seconds)
		if not _audio.can_process():
			_audio.stream_paused = true
	elif seconds < _last_position or absf(_audio.get_playback_position() - seconds) > SYNC_TOLERANCE:
		_audio.seek(seconds)
	_last_position = seconds


func sample(parent: Node, elapsed: float, mix: float) -> float:
	var loop: bool = _object.get("loop", false)
	if failed or elapsed < 0.0 or elapsed >= _lifetime or (not loop and elapsed >= _length):
		silence()
		return 0.0
	var position := _start + (fposmod(elapsed, _length) if loop else elapsed)
	if not _draw_frame(position):
		silence()
		return 0.0
	var enter := minf(_lifetime, _object.get("fadeIn", 0.0))
	var leave := minf(_lifetime, _object.get("fadeOut", 0.0))
	var gain := minf(1.0, elapsed / enter) if enter > 0.0 else 1.0
	if leave > 0.0:
		gain *= minf(1.0, (_lifetime - elapsed) / leave)
	_play(parent, position, mix * gain if mix >= 0.0 else -1.0)
	return gain
