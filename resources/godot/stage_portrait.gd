extends Control

const StageProjection = preload("stage_projection.gd")
const DISSOLVE = """
shader_type canvas_item;
render_mode unshaded;

uniform sampler2D incoming : filter_linear, repeat_disable;
uniform vec2 uv_origin;
uniform vec2 uv_axis_x;
uniform vec2 uv_axis_y;
uniform float incoming_opacity;

void fragment() {
	vec2 mapped = uv_origin + uv_axis_x * UV.x + uv_axis_y * UV.y;
	if (all(greaterThanEqual(mapped, vec2(0.0))) && all(lessThan(mapped, vec2(1.0)))) {
		float coverage = texture(incoming, mapped).a * incoming_opacity;
		COLOR.a = min(1.0, COLOR.a / max(1.0 - coverage, 0.00001));
	}
}
"""

static var _dissolve: Shader

var layer := 0
var _front: TextureRect
var _outgoing: TextureRect
var _spare: TextureRect
var _blend: ShaderMaterial
var _front_id := ""
var _outgoing_id := ""
var _front_bounds := Rect2()
var _outgoing_bounds := Rect2()


func _init(canvas: Vector2) -> void:
	size = canvas
	mouse_filter = MOUSE_FILTER_IGNORE
	_front = _sprite()


func projected_bounds(to_view: Transform2D, view: Vector2) -> Rect2:
	var current := StageProjection.project(_front, _front_bounds, to_view, view)
	var outgoing := StageProjection.project(_outgoing, _outgoing_bounds, to_view, view)
	if not outgoing.has_area():
		return current
	return current.merge(outgoing) if current.has_area() else outgoing


func _sprite() -> TextureRect:
	var sprite := TextureRect.new()
	sprite.mouse_filter = MOUSE_FILTER_IGNORE
	sprite.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	add_child(sprite)
	return sprite


func _bind(sprite: TextureRect, texture: Texture2D, pose: Dictionary) -> Rect2:
	if sprite.texture != texture:
		sprite.texture = texture
		sprite.size = texture.get_size()
		sprite.pivot_offset = sprite.size * Vector2(0.5, 1.0)
	return StageProjection.image_rect(sprite, pose.get("bounds", {}))


func _place(sprite: TextureRect, pose: Dictionary) -> void:
	sprite.position = Vector2(pose.x, pose.y) * size - sprite.pivot_offset
	sprite.scale = Vector2.ONE * float(pose.scale)
	sprite.rotation_degrees = pose.rotation
	sprite.modulate.a = clampf(pose.opacity, 0.0, 1.0)


func bound_texture(asset_id: String) -> Texture2D:
	if _front_id == asset_id:
		return _front.texture
	if _outgoing != null and _outgoing_id == asset_id:
		return _outgoing.texture
	return null


func apply(pose: Dictionary, texture: Texture2D, previous: Texture2D) -> void:
	layer = int(pose.layer)
	_front_id = pose.assetId
	if previous != null:
		if _outgoing == null:
			if _spare == null:
				_spare = _sprite()
				move_child(_spare, 0)
			_outgoing = _spare
			_outgoing.show()
		_outgoing_id = pose.previous.assetId
		_outgoing_bounds = _bind(_outgoing, previous, pose.previous)
	elif _outgoing != null:
		_remove_previous()
	_front_bounds = _bind(_front, texture, pose)
	sample(pose)


func _remove_previous() -> void:
	_outgoing.hide()
	_outgoing.texture = null
	_outgoing.material = null
	if _blend != null:
		_blend.set_shader_parameter("incoming", null)
	_outgoing_id = ""
	_outgoing = null


func _blend_previous() -> void:
	var front := _front.get_transform()
	if _front.modulate.a <= 0.0 or _outgoing.modulate.a <= 0.0 or is_zero_approx(front.determinant()):
		_outgoing.material = null
		return
	if _blend == null:
		if _dissolve == null:
			_dissolve = Shader.new()
			_dissolve.code = DISSOLVE
		_blend = ShaderMaterial.new()
		_blend.shader = _dissolve
	if _outgoing.material != _blend:
		_outgoing.material = _blend
	var mapping := front.affine_inverse() * _outgoing.get_transform()
	_blend.set_shader_parameter("incoming", _front.texture)
	_blend.set_shader_parameter("incoming_opacity", _front.modulate.a)
	_blend.set_shader_parameter("uv_origin", mapping.origin / _front.size)
	_blend.set_shader_parameter("uv_axis_x", mapping.x * _outgoing.size.x / _front.size)
	_blend.set_shader_parameter("uv_axis_y", mapping.y * _outgoing.size.y / _front.size)


func sample(pose: Dictionary) -> void:
	_place(_front, pose)
	if _outgoing != null:
		if pose.has("previous"):
			_place(_outgoing, pose.previous)
			_blend_previous()
		else:
			_remove_previous()
