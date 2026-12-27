extends RefCounted

const GradientNoise = preload("visual_noise.gd")
const LIFE := 5.0
const SPEED := 1.5
const RATE := 200.0
const SAMPLES := 120
const MIN_HORIZONTAL := [
	Vector3.ZERO, Vector3(0.2362963855, -0.5181022286, -0.9256036282), Vector3(1.0, -0.7622375488, 0.0)
]
const MAX_HORIZONTAL := [
	Vector3.ZERO, Vector3(0.1294263005, -0.7705795765, -1.1406944990), Vector3(0.6632993221, -0.9367022514, 0.0)
]
const MIN_VERTICAL := [
	Vector3.ZERO, Vector3(0.2591107786, -0.4077256918, -0.8911032677), Vector3(0.9575195313, -0.6153869629, 0.0)
]
const MAX_VERTICAL := [
	Vector3.ZERO, Vector3(0.0930166245, -0.7908463478, -1.7980360985), Vector3(0.5722897053, -0.9904883504, 0.0)
]

static var _motion := PackedVector4Array()
static var _stamp: ImageTexture

var origin: Vector2
var delay: float
var diameter: float
var _force: Vector2
var _noise: Vector2
var _baseline: Vector2
var _seed: int


func _init(index: int, user_seed: int, start: float, point: Vector2, factor: float) -> void:
	if _motion.is_empty():
		_prepare_motion()
	_seed = (index + 1729) ^ ((user_seed * 0x9e3779b9) & 0xffffffff)
	_seed = ((_seed ^ (_seed >> 16)) * 0x21f0aaad) & 0xffffffff
	_seed = ((_seed ^ (_seed >> 15)) * 0x735a2d97) & 0xffffffff
	_seed = _seed ^ (_seed >> 15)
	origin = point
	delay = start + index / RATE / SPEED
	diameter = lerpf(0.10000000149, 0.30000001192, _random()) * 100.0 * factor
	_force = Vector2(_random(), _random())
	_noise = Vector2(_random(), _random()) * 10.0
	_baseline = _perturb(Vector2.ZERO)


func _random() -> float:
	_seed = (_seed * 1664525 + 1013904223) & 0xffffffff
	return _seed / 4294967296.0


static func _displacement(keys: Array, time: float) -> float:
	var force := 0.0
	var moment := 0.0
	for index: int in keys.size():
		var first: Vector3 = keys[index]
		var last: Vector3 = keys[index + 1] if index + 1 < keys.size() else Vector3(1.0, first.y, 0.0)
		var width := last.x - first.x
		if time <= first.x or width <= 0.0:
			break
		var amount := minf(1.0, (time - first.x) / width)
		var enter := first.z * width
		var leave := last.z * width
		var change := last.y - first.y
		var coefficients := [first.y, enter, 3.0 * change - 2.0 * enter - leave, -2.0 * change + enter + leave]
		for power: int in coefficients.size():
			var area := float(coefficients[power]) * width * pow(amount, power + 1)
			force += area / (power + 1)
			moment += area * (first.x / (power + 1) + width * amount / (power + 2))
	return (time * force - moment) * LIFE * LIFE


static func _prepare_motion() -> void:
	for index: int in range(int(LIFE * SAMPLES) + 1):
		var time := index / (LIFE * SAMPLES)
		_motion.append(Vector4(
			_displacement(MIN_HORIZONTAL, time) * 10.0, _displacement(MAX_HORIZONTAL, time) * 10.0,
			_displacement(MIN_VERTICAL, time) * 2.0, _displacement(MAX_VERTICAL, time) * 2.0
		))


func _perturb(offset: Vector2) -> Vector2:
	return Vector2(
		GradientNoise.gradient(_noise.x + offset.x, _noise.y + offset.y),
		GradientNoise.gradient(_noise.y + 19.0 + offset.x, _noise.x + 31.0 + offset.y)
	)


func displacement(seconds: float) -> Vector2:
	var cursor := seconds * SAMPLES
	var index := mini(floori(cursor), _motion.size() - 2)
	var sample := _motion[index].lerp(_motion[index + 1], cursor - index)
	var offset := Vector2(lerpf(sample.x, sample.y, _force.x), lerpf(sample.z, sample.w, _force.y))
	return (offset + (_perturb(offset * 0.5) - _baseline) * 0.2) * Vector2(1.0, -1.0)


static func stamp() -> ImageTexture:
	if _stamp == null:
		var pixels := Image.create(32, 32, false, Image.FORMAT_RGBA8)
		for row in 32:
			for column in 32:
				var distance := Vector2(column - 15.5, row - 15.5).length()
				pixels.set_pixel(column, row, Color(1.0, 1.0, 1.0, maxf(0.0, 1.0 - distance / 15.5)))
		_stamp = ImageTexture.create_from_image(pixels)
	return _stamp
