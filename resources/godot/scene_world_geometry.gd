extends RefCounted

const DIRECTION_EPSILON := 1.0e-12
const CONTACT_EPSILON := 0.000001


class Shape:
	var cosine: float
	var sine: float
	var half_width: float
	var half_height: float
	var radius := 0.0

	func _init(entity: Dictionary) -> void:
		var degrees := fmod(entity.get("worldRotation", 0.0), 360.0)
		cosine = cos(deg_to_rad(degrees))
		sine = sin(deg_to_rad(degrees))
		if fmod(degrees, 90.0) == 0.0:
			cosine = roundf(cosine)
			sine = roundf(sine)
		var factor := float(entity.get("worldScale", 1.0)) * 0.5
		half_width = entity.get("width", 0.0) * factor
		half_height = entity.get("height", 0.0) * factor
		if entity.get("shape") == "circle":
			radius = minf(half_width, half_height)
			half_width = 0.0
			half_height = 0.0

	func projection(horizontal: float, vertical: float) -> float:
		var along := absf(cosine * horizontal + sine * vertical)
		var across := absf(cosine * vertical - sine * horizontal)
		return along * half_width + across * half_height

	func extent() -> Vector2:
		return Vector2(projection(1.0, 0.0) + radius, projection(0.0, 1.0) + radius)


class Axis:
	var horizontal: float
	var vertical: float
	var extent: float

	func _init(normal_x: float, normal_y: float, half_span := 0.0) -> void:
		horizontal = normal_x
		vertical = normal_y
		extent = half_span

	func project(offset_x: float, offset_y: float) -> float:
		return horizontal * offset_x + vertical * offset_y


class Segment:
	var start_x: float
	var start_y: float
	var travel_x: float
	var travel_y: float
	var length: float
	var fraction := 1.0
	var contacts: Array[Axis] = []

	func _init(origin_x: float, origin_y: float, horizontal: float, vertical: float) -> void:
		start_x = origin_x
		start_y = origin_y
		travel_x = horizontal
		travel_y = vertical
		length = sqrt(horizontal * horizontal + vertical * vertical)

	func at(time: float) -> Vector2:
		return Vector2(start_x + travel_x * time, start_y + travel_y * time)

	func block(time: float, normal: Axis) -> void:
		if time >= 1.0 or normal.project(travel_x, travel_y) >= -length * DIRECTION_EPSILON:
			return
		time = maxf(time, 0.0)
		var distance := (time - fraction) * length
		if distance > CONTACT_EPSILON:
			return
		if distance < -CONTACT_EPSILON:
			contacts.clear()
		fraction = minf(fraction, time)
		contacts.append(normal)

	func _allowed(horizontal: float, vertical: float) -> bool:
		for normal in contacts:
			if normal.project(horizontal, vertical) < -length * DIRECTION_EPSILON:
				return false
		return true

	func slide() -> bool:
		var best := length * DIRECTION_EPSILON
		var next_x := 0.0
		var next_y := 0.0
		for normal in contacts:
			var tangent := normal.horizontal * travel_y - normal.vertical * travel_x
			var horizontal := -normal.vertical * tangent
			var vertical := normal.horizontal * tangent
			if absf(tangent) > best and _allowed(horizontal, vertical):
				best = absf(tangent)
				next_x = horizontal * (1.0 - fraction)
				next_y = vertical * (1.0 - fraction)
		if next_x == 0.0 and next_y == 0.0:
			return false
		start_x += travel_x * fraction
		start_y += travel_y * fraction
		travel_x = next_x
		travel_y = next_y
		length = sqrt(next_x * next_x + next_y * next_y)
		fraction = 1.0
		contacts = []
		return true


class Interval:
	var arrival := -INF
	var departure := INF
	var normals: Array[Axis] = []

	func clip(axis: Axis, offset: float, speed: float, radius: float, length: float) -> bool:
		var limit := axis.extent + radius
		if absf(speed) <= length * DIRECTION_EPSILON:
			return absf(offset) < limit
		var along := offset * signf(speed)
		var near_time := (-limit - along) / absf(speed)
		var far_time := (limit - along) / absf(speed)
		var distance := (near_time - arrival) * length
		if distance > CONTACT_EPSILON:
			normals.clear()
		if distance >= -CONTACT_EPSILON:
			normals.append(axis if speed <= 0.0 else Axis.new(-axis.horizontal, -axis.vertical))
		arrival = maxf(arrival, near_time)
		departure = minf(departure, far_time)
		return arrival < departure


var bounds: Rect2
var _origin_x: float
var _origin_y: float
var _radius: float
var _axes: Array[Axis] = []


func _init(mover: Shape, entity: Dictionary) -> void:
	var obstacle := Shape.new(entity)
	_origin_x = entity.get("worldX", entity.get("x", 0.0))
	_origin_y = entity.get("worldY", entity.get("y", 0.0))
	_radius = mover.radius + obstacle.radius
	var origin := Vector2(_origin_x, _origin_y)
	var extent := mover.extent() + obstacle.extent()
	bounds = Rect2(origin - extent, extent * 2.0).grow(tolerance(origin) + tolerance(extent))
	if obstacle.radius == 0.0:
		_add_axes(obstacle, mover)
	if mover.radius == 0.0 and (obstacle.radius > 0.0 or mover.cosine != obstacle.cosine or mover.sine != obstacle.sine):
		_add_axes(mover, obstacle)


func _add_axes(box: Shape, other: Shape) -> void:
	var width := box.half_width + other.projection(box.cosine, box.sine)
	var height := box.half_height + other.projection(-box.sine, box.cosine)
	_axes.append(Axis.new(box.cosine, box.sine, width))
	_axes.append(Axis.new(-box.sine, box.cosine, height))


static func tolerance(point: Vector2) -> float:
	return maxf(CONTACT_EPSILON, maxf(absf(point.x), absf(point.y)) * 1.2e-7)


func contains(point: Vector2) -> bool:
	var offset_x := point.x - _origin_x
	var offset_y := point.y - _origin_y
	var margin := tolerance(point)
	if _radius == 0.0:
		for axis in _axes:
			if absf(axis.project(offset_x, offset_y)) >= axis.extent - margin:
				return false
		return true
	if not _axes.is_empty():
		var local_x := absf(_axes[0].project(offset_x, offset_y)) - _axes[0].extent
		var local_y := absf(_axes[1].project(offset_x, offset_y)) - _axes[1].extent
		if local_x <= 0.0 or local_y <= 0.0:
			return maxf(local_x, local_y) < _radius - margin
		offset_x = local_x
		offset_y = local_y
	return sqrt(offset_x * offset_x + offset_y * offset_y) < _radius - margin


func exit_normals(point: Vector2) -> Array[Axis]:
	var normals: Array[Axis] = []
	var offset_x := point.x - _origin_x
	var offset_y := point.y - _origin_y
	var margin := tolerance(point)
	if _radius > 0.0:
		var radial_x := offset_x
		var radial_y := offset_y
		for axis in _axes:
			var along := clampf(axis.project(offset_x, offset_y), -axis.extent, axis.extent)
			radial_x -= axis.horizontal * along
			radial_y -= axis.vertical * along
		var distance := sqrt(radial_x * radial_x + radial_y * radial_y)
		if distance > margin:
			normals.append(Axis.new(radial_x / distance, radial_y / distance))
			return normals
	for axis in _axes:
		var side := axis.project(offset_x, offset_y)
		if absf(side) > margin:
			normals.append(axis if side >= 0.0 else Axis.new(-axis.horizontal, -axis.vertical))
	return normals


func sweep(segment: Segment, until: float) -> Interval:
	var result := Interval.new()
	var offset_x := segment.start_x - _origin_x
	var offset_y := segment.start_y - _origin_y
	for axis in _axes:
		var speed := axis.project(segment.travel_x, segment.travel_y)
		if not result.clip(axis, axis.project(offset_x, offset_y), speed, _radius, segment.length):
			return null
	if result.arrival >= until or result.departure <= 0.0:
		return null
	if _radius > 0.0:
		if not _round_edge(result, segment, offset_x, offset_y, true):
			return null
		if not _round_edge(result, segment, offset_x, offset_y, false):
			return null
	result.arrival = maxf(0.0, result.arrival)
	result.departure = minf(until, result.departure)
	if result.arrival >= result.departure:
		return null
	var middle := segment.at((result.arrival + result.departure) * 0.5)
	if contains(middle) or contains(segment.at(result.arrival)) or contains(segment.at(result.departure)):
		return result
	return null


func _round_edge(result: Interval, segment: Segment, offset_x: float, offset_y: float, entering: bool) -> bool:
	if not _axes.is_empty():
		var time := result.arrival if entering else result.departure
		var contact_x := offset_x + segment.travel_x * time
		var contact_y := offset_y + segment.travel_y * time
		for axis in _axes:
			var local := axis.project(contact_x, contact_y)
			if absf(local) <= axis.extent:
				return true
			var corner := signf(local) * axis.extent
			offset_x -= axis.horizontal * corner
			offset_y -= axis.vertical * corner
	var perpendicular := (offset_x * segment.travel_y - offset_y * segment.travel_x) / segment.length
	var chord_squared := _radius * _radius - perpendicular * perpendicular
	if chord_squared <= 0.0:
		return false
	var closest := -(offset_x * segment.travel_x + offset_y * segment.travel_y) / segment.length
	var half_chord := sqrt(chord_squared)
	if entering:
		result.arrival = (closest - half_chord) / segment.length
		var radial_x := (perpendicular * segment.travel_y - half_chord * segment.travel_x) / segment.length
		var radial_y := (-perpendicular * segment.travel_x - half_chord * segment.travel_y) / segment.length
		result.normals.clear()
		result.normals.append(Axis.new(radial_x / _radius, radial_y / _radius))
	else:
		result.departure = (closest + half_chord) / segment.length
	return true
