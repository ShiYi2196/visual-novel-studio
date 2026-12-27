extends RefCounted

const FONT_CACHE_LIMIT := 8
const PORTRAIT_CACHE_LIMIT := 8
const PORTRAIT_PIXEL_LIMIT := 8 * 1024 * 1024
const PREFETCH_LIMIT := 3
const PREFETCH_PIXELS := 6 * 1024 * 1024
const TextTiming = preload("dialogue_timing.gd")
const Video = preload("visual_video.gd")

var system_font := SystemFont.new()
var page_spines: Array
var spine_sources: Dictionary[String, WeakRef] = {}
var _entries: Dictionary
var _text_plans: Dictionary
var _images: Dictionary = {}
var _portraits: Dictionary[String, Texture2D] = {}
var _portrait_pixels := 0
var _videos: Dictionary[String, WeakRef] = {}
var _fonts: Dictionary[String, Font] = {}
var _faces: Dictionary[String, WeakRef] = {}
var _emoji_font: SystemFont
var _prepared: Dictionary[String, Texture2D] = {}
var _pending: Dictionary[String, int] = {}
var _decode: ImageDecode
var _task := -1


class ImageDecode extends RefCounted:
	var identity: String
	var path: String
	var pixels: int
	var source: Image

	func run() -> void:
		var image := Image.new()
		if image.load(path) == OK and not image.is_empty() and image.get_width() * image.get_height() <= pixels:
			source = image


func _init(entries: Dictionary, text_plans: Dictionary = {}, spines: Array = []) -> void:
	_entries = entries
	_text_plans = text_plans
	page_spines = spines
	system_font.font_names = PackedStringArray([
		"Microsoft YaHei UI", "Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC",
		"Source Han Sans SC", "WenQuanYi Micro Hei", "DengXian", "SimHei"
	])


func text_plan(identity: String, speed: float) -> Dictionary:
	return TextTiming.at_speed(_text_plans.get(identity, {}), speed)


static func media_path_allowed(path: String) -> bool:
	if OS.has_feature("editor"):
		return path.is_absolute_path() and not path.contains("://")
	return path.get_base_dir() == "res://media" and path.get_file().begins_with("media-") and not path.contains("..")


func _path(asset_id: String, kind: String) -> String:
	var entry: Dictionary = _entries.get(asset_id, {})
	if asset_id.is_empty() or entry.get("kind") != kind:
		return ""
	var path := str(entry.get("path", ""))
	if not media_path_allowed(path) or not FileAccess.file_exists(path):
		return ""
	return path


func video(asset_id: String) -> Video.Source:
	if _videos.has(asset_id):
		var cached: Video.Source = _videos[asset_id].get_ref()
		if cached != null:
			return cached
	var source := Video.Source.new()
	if not source.open(_path(asset_id, "video"), _entries.get(asset_id, {}).get("video", {})):
		return null
	_videos[asset_id] = weakref(source)
	return source


func has_media(asset_id: String, kind: String) -> bool:
	return not _path(asset_id, kind).is_empty()


func resident_image(asset_id: String) -> Texture2D:
	return _images[asset_id].get_ref() if not asset_id.is_empty() and _images.has(asset_id) else null


func prepare_images(targets: Array[String]) -> bool:
	_pending.clear()
	var budget := PREFETCH_PIXELS
	var retained: Dictionary[String, Texture2D] = {}
	for identity in targets:
		if retained.size() + _pending.size() >= PREFETCH_LIMIT:
			break
		if identity.is_empty() or retained.has(identity) or _pending.has(identity):
			continue
		var entry: Dictionary = _entries.get(identity, {})
		var pixels := int(entry.get("imagePixels", 0))
		if entry.get("kind") != "image" or pixels <= 0 or pixels > budget:
			continue
		budget -= pixels
		var texture: Texture2D = _prepared.get(identity)
		if texture == null:
			texture = resident_image(identity)
		if texture != null:
			retained[identity] = texture
		else:
			_pending[identity] = pixels
	_prepared = retained
	return _task >= 0 or not _pending.is_empty()


func _collect_image() -> void:
	if _task < 0 or not WorkerThreadPool.is_task_completed(_task):
		return
	WorkerThreadPool.wait_for_task_completion(_task)
	_task = -1
	if _pending.erase(_decode.identity) and _decode.source != null and resident_image(_decode.identity) == null:
		var texture := ImageTexture.create_from_image(_decode.source)
		if texture != null:
			_prepared[_decode.identity] = texture
	_decode = null


func advance_images() -> bool:
	_collect_image()
	while _task < 0 and not _pending.is_empty():
		var identity: String = _pending.keys()[0]
		var path := _path(identity, "image")
		if path.is_empty() or resident_image(identity) != null:
			_pending.erase(identity)
			continue
		_decode = ImageDecode.new()
		_decode.identity = identity
		_decode.path = path
		_decode.pixels = _pending[identity]
		_task = WorkerThreadPool.add_task(_decode.run, false, "剧情图片预读")
		if _task < 0:
			_pending.erase(identity)
			_decode = null
	return _task >= 0


func stop_images() -> void:
	_pending.clear()
	_prepared.clear()
	if _task >= 0:
		WorkerThreadPool.wait_for_task_completion(_task)
		_task = -1
		_decode = null


func image(asset_id: String) -> Texture2D:
	var cached := resident_image(asset_id)
	if cached != null:
		return cached
	if _decode != null and _decode.identity == asset_id:
		_collect_image()
	_pending.erase(asset_id)
	if _prepared.has(asset_id):
		var prepared: Texture2D = _prepared[asset_id]
		_prepared.erase(asset_id)
		_images[asset_id] = weakref(prepared)
		return prepared
	var path := _path(asset_id, "image")
	if path.is_empty():
		return null
	var source := Image.load_from_file(path)
	if source == null or source.is_empty():
		return null
	var texture := ImageTexture.create_from_image(source)
	_images[asset_id] = weakref(texture)
	return texture


func portrait(asset_id: String) -> Texture2D:
	var texture: Texture2D = _portraits.get(asset_id)
	if texture != null:
		_portraits.erase(asset_id)
		_portraits[asset_id] = texture
		return texture
	texture = image(asset_id)
	if texture == null:
		return null
	var pixels := texture.get_width() * texture.get_height()
	if pixels > PORTRAIT_PIXEL_LIMIT:
		return texture
	while _portraits.size() >= PORTRAIT_CACHE_LIMIT or _portrait_pixels + pixels > PORTRAIT_PIXEL_LIMIT:
		var oldest: String = _portraits.keys()[0]
		var evicted: Texture2D = _portraits[oldest]
		_portrait_pixels -= evicted.get_width() * evicted.get_height()
		_portraits.erase(oldest)
	_portraits[asset_id] = texture
	_portrait_pixels += pixels
	return texture


func font(asset_id: String) -> Font:
	if _fonts.has(asset_id):
		return _fonts[asset_id]
	var path := _path(asset_id, "font")
	if not path.is_empty():
		var custom := FontFile.new()
		if custom.load_dynamic_font(path) == OK:
			custom.fallbacks = [system_font]
			if _fonts.size() >= FONT_CACHE_LIMIT:
				_fonts.erase(_fonts.keys()[0])
			_fonts[asset_id] = custom
			return custom
	return system_font


func face(asset_id: String, bold: bool, italic: bool) -> Font:
	if not bold and not italic:
		return font(asset_id)
	var key := "%s:%d:%d" % [asset_id, int(bold), int(italic)]
	if _faces.has(key):
		var cached: Font = _faces[key].get_ref()
		if cached != null:
			return cached
	var variant := FontVariation.new()
	variant.base_font = font(asset_id)
	if _emoji_font == null and OS.has_feature("windows") and not OS.get_system_font_path("Segoe UI Emoji").is_empty():
		_emoji_font = SystemFont.new()
		_emoji_font.font_names = PackedStringArray(["Segoe UI Emoji"])
	if _emoji_font != null:
		var fallbacks := variant.base_font.fallbacks.duplicate()
		fallbacks.append(_emoji_font)
		variant.fallbacks = fallbacks
	if bold:
		variant.variation_embolden = 0.65
	if italic:
		variant.variation_transform = Transform2D(Vector2(1.0, 0.2), Vector2.DOWN, Vector2.ZERO)
	_faces[key] = weakref(variant)
	return variant
