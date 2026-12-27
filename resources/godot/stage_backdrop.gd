extends Control

var _current: Texture2D
var _previous: Texture2D
var _transition := "none"
var _progress := 1.0


func replace(texture: Texture2D, previous: Texture2D, clip: Dictionary) -> void:
	if _current == texture and _previous == previous and _transition == clip.get("mode", "none"):
		sample(clip)
		return
	_current = texture
	_previous = previous
	_transition = clip.get("mode", "none")
	sample(clip)
	queue_redraw()


func sample(clip: Dictionary) -> void:
	var progress := 1.0 if clip.is_empty() else clampf(clip.elapsed / clip.duration, 0.0, 1.0)
	if progress >= 1.0:
		_previous = null
		_transition = "none"
	if progress != _progress:
		_progress = progress
		queue_redraw()


func _draw() -> void:
	if _progress >= 1.0:
		_paint(_current)
	elif _transition == "fade":
		_paint(_previous if _progress < 0.5 else _current)
		draw_set_transform(Vector2.ZERO)
		draw_rect(Rect2(Vector2.ZERO, size), Color(0, 0, 0, 1.0 - absf(2.0 * _progress - 1.0)))
	elif _transition == "move":
		_paint(_previous, -size.x * _progress)
		_paint(_current, size.x * (1.0 - _progress))
	else:
		_paint(_previous)
		_paint(_current, 0.0, _progress)


func _paint(texture: Texture2D, offset := 0.0, opacity := 1.0) -> void:
	draw_set_transform(Vector2(offset, 0))
	if texture == null:
		draw_rect(Rect2(Vector2.ZERO, size), Color(Color.BLACK, opacity))
		return
	var source := texture.get_size()
	var crop := size / maxf(size.x / source.x, size.y / source.y)
	var region := Rect2((source - crop) * 0.5, crop)
	draw_texture_rect_region(texture, Rect2(Vector2.ZERO, size), region, Color(1, 1, 1, opacity))
