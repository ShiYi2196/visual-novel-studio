extends AudioStreamPlayer

var asset_id: String
var mix_bus: String
var position: float
var gain: float
var mix_gain: float


static func nonnegative(value: Variant) -> bool:
	return (value is float or value is int) and is_finite(value) and value >= 0.0


func start() -> bool:
	volume_linear = 0.0
	play(position)
	if not has_stream_playback():
		return false
	if not can_process():
		stream_paused = true
	return true


func apply_gain() -> void:
	volume_linear = gain * mix_gain


func release() -> void:
	set_process(false)
	stop()
	stream = null
	queue_free()
