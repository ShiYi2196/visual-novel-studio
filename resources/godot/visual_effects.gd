extends ShaderMaterial

const Curves = preload("visual_curves.gd")
const GradientNoise = preload("visual_noise.gd")
const SOURCE := """
shader_type canvas_item;
render_mode unshaded, blend_premul_alpha;

uniform sampler2D alpha_mask : filter_linear, repeat_disable;
uniform sampler2D noise_map : filter_linear, repeat_disable;
uniform vec4 fit_rect = vec4(0.0, 0.0, 1.0, 1.0);
uniform bool use_mask = false;
uniform bool premultiplied = false;
uniform float dissolve = 1.0;
uniform vec2 ripple = vec2(0.0);
varying vec4 tint;

void vertex() {
	tint = COLOR;
}

float ripple_hash(vec2 cell) {
	return fract(sin(dot(cell, vec2(12.9898, 78.233002))) * 43758.546875);
}

float ripple_noise(vec2 point) {
	vec2 cell = floor(point);
	vec2 weight = smoothstep(vec2(0.0), vec2(1.0), fract(point));
	return mix(mix(ripple_hash(cell), ripple_hash(cell + vec2(1.0, 0.0)), weight.x),
		mix(ripple_hash(cell + vec2(0.0, 1.0)), ripple_hash(cell + vec2(1.0)), weight.x), weight.y);
}

void fragment() {
	vec2 sample_uv = UV;
	if (ripple.y != 0.0) {
		vec2 point = vec2(UV.x, 1.0 - UV.y) + ripple.x;
		float field = ripple_noise(point * 5.7) * 0.125 + ripple_noise(point * 2.85) * 0.25 + ripple_noise(point * 1.425) * 0.5;
		float shift = (field * 2.0 - 1.0) * ripple.y;
		sample_uv = clamp(UV + vec2(shift, -shift), vec2(0.0), vec2(1.0));
	}
	sample_uv = (sample_uv - fit_rect.xy) / fit_rect.zw;
	if (any(lessThan(sample_uv, vec2(0.0))) || any(greaterThan(sample_uv, vec2(1.0)))) {
		discard;
	}
	vec4 source = texture(TEXTURE, sample_uv);
	if (!premultiplied) {
		source.rgb *= source.a;
	}
	float alpha = tint.a;
	if (use_mask) {
		alpha *= texture(alpha_mask, UV).a;
	}
	if (dissolve < 1.0) {
		alpha *= clamp(texture(noise_map, UV).r + dissolve, 0.0, 1.0);
	}
	COLOR = vec4(source.rgb * tint.rgb, source.a) * alpha;
}
"""

static var _program: Shader
static var _white: ImageTexture

var _has_dissolve := false
var _has_ripple := false


static func white() -> ImageTexture:
	if _white == null:
		var pixel := Image.create(1, 1, false, Image.FORMAT_RGBA8)
		pixel.fill(Color.WHITE)
		_white = ImageTexture.create_from_image(pixel)
	return _white


func setup(object: Dictionary, curves: Dictionary, mask: Texture2D, extent: Vector2, source: Texture2D) -> void:
	if _program == null:
		_program = Shader.new()
		_program.code = SOURCE
	shader = _program
	if mask != null:
		set_shader_parameter("use_mask", true)
		set_shader_parameter("alpha_mask", mask)
	_has_dissolve = object.has("dissolve") or curves.has("dissolveStrength")
	if _has_dissolve:
		set_shader_parameter("noise_map", GradientNoise.dissolve_texture())
	if object.content not in ["image", "video"]:
		set_shader_parameter("premultiplied", object.content != "solid")
		return
	_has_ripple = object.has("ripple") or curves.has("rippleStrength") or curves.has("rippleSpeed")
	var fit := str(object.get("imageFit", "stretch"))
	if fit == "stretch":
		return
	var ratio := extent / source.get_size()
	var factor := maxf(ratio.x, ratio.y) if fit == "cover" else minf(ratio.x, ratio.y)
	var fitted := source.get_size() * factor / extent
	var alignment := str(object.get("imageAlign", "center"))
	var vertical := 0.0 if alignment == "top" else (1.0 if alignment == "bottom" else 0.5)
	set_shader_parameter("fit_rect", Vector4((1.0 - fitted.x) * 0.5, (1.0 - fitted.y) * vertical, fitted.x, fitted.y))


func sample(object: Dictionary, curves: Dictionary, elapsed: float) -> void:
	if _has_dissolve:
		set_shader_parameter("dissolve", Curves.dissolve(object, curves, elapsed))
	if _has_ripple:
		var ripple: Dictionary = object.get("ripple", {})
		var strength := Curves.sample(curves, "rippleStrength", elapsed, ripple.get("strength", 0.01))
		var speed := Curves.sample(curves, "rippleSpeed", elapsed, ripple.get("speed", 1.0))
		set_shader_parameter("ripple", Vector2(elapsed * speed, strength))
