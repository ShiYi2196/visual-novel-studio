extends "res://audio_player.gd"

const MAX_PER_BUS := 32
const BUSES := ["music", "sound", "voice"]

var instance_id: String
var offset: float
var duration: float
var elapsed: float
var volume: float
var fade_in: float
var fade_out: float


static func _valid_id(value: Variant) -> bool:
	return value is String and not value.is_empty() and value.length() <= 240 and value.strip_edges() == value


static func _valid_fields(item: Variant) -> bool:
	if not (item is Dictionary) or not _valid_id(item.get("assetId")):
		return false
	if not (item.get("bus") is String) or item.bus not in BUSES:
		return false
	for field in ["offset", "duration", "volume", "fadeIn", "fadeOut"]:
		if not nonnegative(item.get(field)):
			return false
	return item.volume <= 1.0


static func valid_action(action: Dictionary) -> bool:
	if not _valid_id(action.get("instanceId")) or not _valid_fields(action):
		return false
	if not is_same(action.get("kind", "audioClip"), "audioClip") or not (action.get("name", "") is String):
		return false
	if not (action.get("wait", false) is bool):
		return false
	return not action.has("sourceDuration") or nonnegative(action.sourceDuration)


static func valid_snapshot(identifier: Variant, item: Variant) -> bool:
	return _valid_id(identifier) and _valid_fields(item) and item.size() == 8 \
		and nonnegative(item.get("elapsed")) and item.elapsed < item.duration


static func effective_duration(action: Dictionary, length: float) -> float:
	var end := minf(length, action.get("sourceDuration", length))
	return minf(action.duration, maxf(0.0, end - action.offset))


func _init(identifier: String, item: Dictionary, audio: AudioStream, seconds: float, progress: float = 0.0) -> void:
	instance_id = identifier
	asset_id = item.assetId
	mix_bus = item.bus
	stream = audio
	offset = item.offset
	duration = seconds
	elapsed = progress
	position = offset + elapsed
	volume = item.volume
	fade_in = item.fadeIn
	fade_out = item.fadeOut
	gain = _sample()


func _sample() -> float:
	var enter := minf(duration, fade_in)
	var leave := minf(duration, fade_out)
	var incoming := minf(1.0, elapsed / enter) if enter > 0.0 else 1.0
	var outgoing := minf(1.0, (duration - elapsed) / leave) if leave > 0.0 else 1.0
	return volume * incoming * outgoing


func advance(delta: float, skipping: bool, jumped: bool) -> bool:
	if skipping or elapsed + delta + 0.000000000001 >= duration:
		return true
	elapsed += delta
	if jumped and playing and not stream_paused:
		position = offset + elapsed
		seek(position)
	var next_gain := _sample()
	if gain != next_gain:
		gain = next_gain
		apply_gain()
	return false


func snapshot() -> Dictionary:
	return {
		"assetId": asset_id, "bus": mix_bus, "offset": offset, "duration": duration,
		"elapsed": elapsed, "volume": volume, "fadeIn": fade_in, "fadeOut": fade_out,
	}
