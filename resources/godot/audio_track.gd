extends RefCounted

var volume := 1.0
var target := 1.0
var remaining := 0.0


static func valid_volume(value: Variant) -> bool:
	return (value is float or value is int) and is_finite(value) and value >= 0.0 and value <= 1.0


func set_volume(value: float, fade: float) -> void:
	target = value
	remaining = fade
	if fade == 0.0:
		volume = target


func advance(delta: float, skipping: bool) -> bool:
	if remaining == 0.0:
		return false
	if skipping or delta + 0.000000000001 >= remaining:
		volume = target
		remaining = 0.0
	else:
		volume = lerpf(volume, target, delta / remaining)
		remaining -= delta
	return true


func snapshot() -> Dictionary:
	if remaining > 0.0:
		return {"volume": volume, "target": target, "remaining": remaining}
	return {"volume": volume}


func restore(item: Variant) -> bool:
	if not (item is Dictionary) or not valid_volume(item.get("volume")):
		return false
	if item.size() == 1:
		set_volume(item.volume, 0.0)
		return true
	if item.size() != 3 or not valid_volume(item.get("target")):
		return false
	var seconds: Variant = item.get("remaining")
	if not (seconds is float or seconds is int) or not is_finite(seconds) or seconds <= 0.0:
		return false
	volume = item.volume
	set_volume(item.target, seconds)
	return true
