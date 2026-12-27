extends RefCounted

const TextSurface = preload("text_surface.gd")
const MAX_SIDE := 2048.0
const MAX_PIXELS := 262144.0
const BLUR := """
shader_type canvas_item;
render_mode unshaded, blend_disabled;

uniform vec2 axis;
uniform float sigma;

void fragment() {
	vec2 step_uv = TEXTURE_PIXEL_SIZE * axis;
	float coverage = texture(TEXTURE, UV).a;
	float total = 1.0;
	float decay = -0.5 / max(0.0625, sigma * sigma);
	for (int tap = 1; tap <= 23; tap += 2) {
		float distance_px = float(tap);
		if (distance_px > ceil(3.0 * sigma)) {
			break;
		}
		float first = exp(decay * distance_px * distance_px);
		float second = exp(decay * (distance_px + 1.0) * (distance_px + 1.0));
		float weight = first + second;
		vec2 delta = step_uv * (distance_px + second / weight);
		coverage += (texture(TEXTURE, UV - delta).a + texture(TEXTURE, UV + delta).a) * weight;
		total += 2.0 * weight;
	}
	COLOR = vec4(1.0, 1.0, 1.0, coverage / total);
}
"""

class GlyphMask extends Node2D:
	var runs: Array[Dictionary]
	var stroke: int

	func _draw() -> void:
		for run in runs:
			if stroke > 0:
				draw_string_outline(run.font, run.offset, run.text, HORIZONTAL_ALIGNMENT_LEFT, -1, run.pixels, stroke, Color.WHITE)
			draw_string(run.font, run.offset, run.text, HORIZONTAL_ALIGNMENT_LEFT, -1, run.pixels, Color.WHITE)


static var _program: Shader
var source: SubViewport
var area: Rect2
var _surface: SubViewport
var _passes: Array[SubViewport] = []


func _init(parent: Node, content: Vector2, spread: float, blur: float) -> void:
	var padding := ceilf(spread + blur * 1.5) + 2.0
	var size := (content + Vector2.ONE * padding * 2.0).ceil()
	area = Rect2(-Vector2.ONE * padding, size)
	var ratio := minf(1.0, minf(MAX_SIDE / maxf(size.x, size.y), sqrt(MAX_PIXELS / (size.x * size.y))))
	var pixels := (size * minf(ratio, 16.0 / maxf(blur, 1.0))).ceil().max(Vector2(2, 2))
	_surface = TextSurface.new_surface(parent)
	source = _surface
	_passes.append(source)
	if blur > 0.0:
		var deviation := pixels / size * (blur * 0.5)
		source = _pass(source, pixels, Vector2.DOWN, deviation.y)
		_passes.append(source)
		source = _pass(source, pixels, Vector2.RIGHT, deviation.x)
	else:
		source = _pass(source, pixels, Vector2.ZERO, 0.0)
	_passes.append(source)
	TextSurface.resize(source, size, pixels)


func set_runs(runs: Array[Dictionary], fit: float, stroke: int) -> void:
	area.position.y = -area.size.y * 0.5
	var mask := GlyphMask.new()
	mask.runs = runs
	mask.stroke = stroke
	mask.position = -area.position
	mask.scale = Vector2.ONE * fit
	source.add_child(mask)


static func _pass(target: SubViewport, pixels: Vector2, axis: Vector2, sigma: float) -> SubViewport:
	if _program == null:
		_program = Shader.new()
		_program.code = BLUR
	var filter := ShaderMaterial.new()
	filter.shader = _program
	filter.set_shader_parameter("axis", axis)
	filter.set_shader_parameter("sigma", sigma)
	var input := TextSurface.new_surface(target)
	var sprite := Sprite2D.new()
	sprite.centered = false
	sprite.texture_filter = CanvasItem.TEXTURE_FILTER_LINEAR
	sprite.texture_repeat = CanvasItem.TEXTURE_REPEAT_DISABLED
	sprite.material = filter
	sprite.texture = input.get_texture()
	target.add_child(sprite)
	TextSurface.resize(target, pixels, pixels)
	return input


func refresh() -> void:
	for surface in _passes:
		surface.render_target_update_mode = SubViewport.UPDATE_ONCE


func texture() -> ViewportTexture:
	return _surface.get_texture()


func paint(canvas: CanvasItem, origin: Vector2, tint: Color) -> void:
	canvas.draw_texture_rect(texture(), Rect2(origin + area.position, area.size), false, tint)


func release() -> void:
	_surface.queue_free()
