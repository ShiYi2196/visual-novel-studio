extends RichTextEffect

const SHAKE := [Vector2(0.4, -0.3), Vector2(-0.5, 0.2), Vector2(0.1, 0.5), Vector2(-0.3, -0.4)]

var elapsed := 0.0
var leaving := -1.0
var revealing := false
var looping := false
var _starts := PackedFloat64Array()
var _exit: Dictionary = {}
var _glyphs := PackedInt32Array()
var _sizes := PackedInt32Array()
var _pivots := {}
var _runs: Array[Dictionary] = []
var _ratio := 1.0
var _wave_length := 20.0


func _init(line: Dictionary) -> void:
	var motion: Dictionary = line.textMotion
	_starts = PackedFloat64Array(motion.get("starts", []))
	_exit = motion.get("exit", {})
	looping = motion.has("waveLength")
	_wave_length = motion.get("waveLength", 20.0)
	var text: String = line.text
	var glyph := 0
	for character in text:
		if character == "\n":
			_glyphs.append(-1)
		else:
			_glyphs.append(glyph)
			glyph += 1
	_runs.resize(glyph)
	_runs.fill({})
	for run: Dictionary in motion.runs:
		for index in range(int(run.start), int(run.end)):
			_runs[index] = run


func layout(font_size: int, maximum: float, sizes: Array, ratio: float) -> void:
	_ratio = ratio
	_pivots.clear()
	_sizes.resize(_glyphs.size())
	_sizes.fill(font_size)
	for run: Dictionary in sizes:
		if not run.has("sizeScale"):
			continue
		var pixels := roundi(clampf(font_size * run.sizeScale, 1.0, maximum))
		for index in range(int(run.start), int(run.end)):
			_sizes[index] = pixels


func has_entrance() -> bool:
	return not _starts.is_empty()


static func eased(curve: String, progress: float) -> float:
	if progress <= 0.0 or progress >= 1.0:
		return clampf(progress, 0.0, 1.0)
	var rest := 1.0 - progress
	match curve:
		"step": return 0.0
		"easeIn": return progress * progress
		"easeOut": return 1.0 - rest * rest
		"easeInOut": return 2.0 * progress * progress if progress < 0.5 else 1.0 - 2.0 * rest * rest
		"back": return 1.0 + rest * rest * (1.70158 - 2.70158 * rest)
		"elastic": return pow(2.0, -10.0 * progress) * sin((progress * 10.0 - 0.75) * TAU / 3.0) + 1.0
		"bounce":
			if progress < 1.0 / 2.75:
				return 7.5625 * progress * progress
			if progress < 2.0 / 2.75:
				return 7.5625 * pow(progress - 1.5 / 2.75, 2) + 0.75
			if progress < 2.5 / 2.75:
				return 7.5625 * pow(progress - 2.25 / 2.75, 2) + 0.9375
			return 7.5625 * pow(progress - 2.625 / 2.75, 2) + 0.984375
	return progress


func _pivot(character: CharFXTransform, offset: int) -> Vector2:
	if _pivots.has(offset):
		return _pivots[offset]
	var server := TextServerManager.get_primary_interface()
	var size := Vector2i(_sizes[offset], 0)
	var center := Vector2(size.x * 0.5, -size.x * 0.4)
	if character.font.is_valid():
		var extent := server.font_get_glyph_size(character.font, size, character.glyph_index)
		if extent.x > 0 and extent.y > 0:
			center = server.font_get_glyph_offset(character.font, size, character.glyph_index) + extent * 0.5
	_pivots[offset] = center
	return center


func _transform(character: CharFXTransform, offset: int, animation: Dictionary, weight: float) -> void:
	var origin := character.transform.origin + Vector2(animation.x, animation.y) * weight * _ratio
	var scale_y := lerpf(1.0, animation.scale, weight)
	var scale_x := lerpf(1.0, -animation.scale, weight) if animation.flip else scale_y
	var radians := deg_to_rad(animation.rotation * weight)
	var transform := Transform2D(radians, Vector2(scale_x, scale_y), 0.0, origin)
	if scale_x != 1.0 or scale_y != 1.0 or radians != 0.0:
		var pivot := _pivot(character, offset)
		transform.origin += pivot - transform.basis_xform(pivot)
	character.transform = transform
	character.color.a *= clampf(lerpf(1.0, animation.opacity, weight), 0.0, 1.0)


func _loop(character: CharFXTransform, glyph: int, loop: Dictionary) -> void:
	match loop.kind:
		"wave": character.offset.y += cos(TAU * (elapsed * loop.speed + glyph / _wave_length)) * loop.strength * _ratio
		"pulse": character.color.a *= 1.0 - minf(1.0, loop.strength / 100.0) * (0.5 - 0.5 * cos(TAU * elapsed * loop.speed))
		"shake": character.offset += SHAKE[int(fmod(elapsed, 0.12) / 0.03) % 4] * loop.strength * _ratio


func _process_custom_fx(character: CharFXTransform) -> bool:
	var offset := character.range.x
	if offset < 0 or offset >= _glyphs.size():
		return true
	var glyph := _glyphs[offset]
	if glyph < 0:
		return true
	var run := _runs[glyph]
	if leaving >= 0.0:
		var age: float = leaving - _exit.starts[glyph]
		if age >= _exit.seconds:
			character.visible = false
			return true
		if age >= 0.0:
			_transform(character, offset, _exit.animation, eased(_exit.animation.easing, age / _exit.seconds))
	elif revealing:
		var age := elapsed - _starts[glyph]
		if age < -0.000000001:
			character.visible = false
			return true
		if run.has("entrance") and run.seconds > 0.0 and age < run.seconds:
			_transform(character, offset, run.entrance, 1.0 - eased(run.entrance.easing, age / run.seconds))
	if run.has("loop"):
		_loop(character, glyph, run.loop)
	return true
