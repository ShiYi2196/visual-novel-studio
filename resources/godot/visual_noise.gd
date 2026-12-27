extends RefCounted

const SIDE := 128

static var _directions := PackedVector2Array()
static var _texture: ImageTexture


static func _corner(column: int, row: int, horizontal: float, vertical: float) -> float:
	var wrapped := posmod(column, 289)
	var mixed := ((34 * wrapped + 1) * wrapped) % 289 + posmod(row, 289)
	var direction := _directions[((34 * mixed + 1) * mixed) % 289]
	return direction.x * horizontal + direction.y * vertical


static func _fade(amount: float) -> float:
	return amount * amount * amount * (amount * (amount * 6.0 - 15.0) + 10.0)


static func gradient(horizontal: float, vertical: float) -> float:
	if _directions.is_empty():
		for index: int in 289:
			var fraction := index / 41.0
			var value := (fraction - floorf(fraction)) * 2.0 - 1.0
			_directions.append(Vector2(value - floorf(value + 0.5), absf(value) - 0.5).normalized())
	var column := floori(horizontal)
	var row := floori(vertical)
	var offset_x := horizontal - column
	var offset_y := vertical - row
	var weight := _fade(offset_y)
	var left := lerpf(_corner(column, row, offset_x, offset_y), _corner(column, row + 1, offset_x, offset_y - 1), weight)
	var right := lerpf(_corner(column + 1, row, offset_x - 1, offset_y), _corner(column + 1, row + 1, offset_x - 1, offset_y - 1), weight)
	return lerpf(left, right, _fade(offset_x))


static func dissolve_texture() -> ImageTexture:
	if _texture == null:
		var pixels := PackedByteArray()
		pixels.resize(SIDE * SIDE)
		for row: int in SIDE:
			for column: int in SIDE:
				var value := gradient((column + 0.5) / SIDE * 0.5, (1.0 - (row + 0.5) / SIDE) * 0.5)
				pixels[row * SIDE + column] = roundi(255.0 * clampf(value + 0.5, 0.0, 1.0))
		_texture = ImageTexture.create_from_image(Image.create_from_data(SIDE, SIDE, false, Image.FORMAT_R8, pixels))
	return _texture
