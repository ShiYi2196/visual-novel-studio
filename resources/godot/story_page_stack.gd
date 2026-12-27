extends RefCounted

const StoryState = preload("res://story_state.gd")
const StoryRoute = preload("res://ui_story_route.gd")
const StoryResume = preload("res://blueprint_story_resume.gd")
const PageCall = preload("res://story_page_call.gd")
const Startup = preload("res://story_startup.gd")
const MAX_DEPTH := 32

var frames := []
var jump := {}
var returning := false


func clear() -> void:
	frames = []
	jump = {}
	returning = false


func depth() -> int:
	var count := frames.size()
	for frame: Dictionary in frames:
		count += frame.stack.size()
	return count


func in_intro() -> bool:
	return not frames.is_empty() and frames[0].get("startup") == "beforeTitle"


func has_open_page(book: Dictionary, page_id: String) -> bool:
	for frame: Dictionary in frames:
		if source_page(book, frame).get("pageId") == page_id:
			return true
	return false


static func page_for(book: Dictionary, owner: String, call: Variant = {}) -> Dictionary:
	var node: Dictionary = book.nodes.get(owner, {})
	if not call is Dictionary:
		return {}
	if call.is_empty():
		return node.page if node.get("kind") == "gamePage" else {}
	if PageCall.route(book, owner, call).is_empty():
		return {}
	return PageCall.page(book, call)


static func source_page(book: Dictionary, source: Dictionary) -> Dictionary:
	if source.has("startup"):
		return Startup.page_step(book, source).get("page", {})
	if not source.get("node") is String:
		return {}
	return page_for(book, source.node, source.get("pageCall", {}))


static func target(book: Dictionary, source: Variant) -> Dictionary:
	if not source is Dictionary or not source.get("playback") is int:
		return {}
	var page := source_page(book, source)
	var playbacks: Array = page.get("playbacks", [])
	if source.playback < 0 or source.playback >= playbacks.size():
		return {}
	return playbacks[source.playback]


static func dialogue_id(book: Dictionary, calls: Array, root: Dictionary) -> String:
	return target(book, root if calls.is_empty() else calls.back()).get("dialoguePageId", "")


static func line_style(book: Dictionary, line: Dictionary, page_id: String) -> Dictionary:
	if page_id.is_empty() or not line.has("authoredText"):
		return line
	var body: Dictionary = book.ui.dialogues[page_id].body
	var style: Dictionary = line.authoredText
	var result := line.duplicate()
	result.fontSize = roundi(body.get("fontSize", book.ui.fontSize) * style.sizeScale)
	result.textColor = style.get("textColor", body.get("textColor", book.ui.textColor))
	for key in ["fontAssetId", "align"]:
		if style.has(key) or body.has(key):
			result[key] = style.get(key, body.get(key))
		else:
			result.erase(key)
	return result


static func _valid_origin(book: Dictionary, page: Dictionary, frame: Dictionary) -> bool:
	var route := StoryRoute.resolve(page, frame.get("origin"), book.get("dataTables", {}))
	if route.is_empty() or not frame.get("event") is Dictionary:
		return false
	var event: Dictionary = frame.event
	if route.has("playback"):
		return event.is_empty() and route.playback == frame.playback
	if not event.get("cursor") is int or event.cursor < 0 or event.cursor >= route.entries.size():
		return false
	if not event.get("remaining") is int or event.remaining < 1 or event.remaining > StoryResume.LIMIT:
		return false
	var library: Dictionary = book.get("uiEvents", {})
	var entry := int(route.entries[event.cursor])
	if entry < 0 or entry >= library.get("entries", []).size():
		return false
	return not StoryResume.resolve(library.entries[entry], library.helpers, event.get("frame"), page.pageId, frame.playback).is_empty()


static func valid(book: Dictionary, point: Dictionary) -> bool:
	var root: Variant = point.get("pageJump", {})
	if not root is Dictionary or not root.is_empty() and target(book, root).get("mode") != "jump":
		return false
	var calls: Variant = point.get("pageStack", [])
	if not calls is Array or calls.size() + point.stack.size() > MAX_DEPTH:
		return false
	var count: int = point.stack.size() + calls.size()
	var opened := {}
	for frame in calls:
		if target(book, frame).get("mode") != "call" or not frame.get("stack") is Array:
			return false
		count += frame.stack.size()
		if count > MAX_DEPTH:
			return false
		for identity in frame.stack:
			if not identity is String or book.nodes.get(identity, {}).get("kind") != "call":
				return false
		if frame.has("startup"):
			if not opened.is_empty() or not root.is_empty() or not frame.stack.is_empty() or not Startup.valid_return(book, frame):
				return false
		var page := source_page(book, frame)
		if page.is_empty() or frame.has("pageCall") and opened.has(page.pageId):
			return false
		opened[page.pageId] = true
		if not StoryState.valid_page_values(page, frame.get("values")) or not StoryState.PageTriggers.valid(page, frame.get("timers")):
			return false
		if not StoryState.PageProperties.valid(page, frame.get("properties")) or not StoryState.PageCall.valid(page.outputs, frame.get("outputs")):
			return false
		if not _valid_origin(book, page, frame):
			return false
	if point.has("pageCall") and opened.has(PageCall.page(book, point.pageCall).get("pageId")):
		return false
	return true


static func location(story, index: int) -> Dictionary:
	if story._startup.active():
		return story._startup.location(index)
	var source := {"node": story._node_id, "playback": index}
	if not story._page_call.is_empty():
		source.pageCall = story._page_call.duplicate()
	return source


func push(story, index: int, origin: Dictionary, event: Dictionary) -> Dictionary:
	var source := location(story, index)
	var playback := target(story._book, source)
	if playback.is_empty():
		return {}
	if playback.mode == "jump":
		clear()
		jump = source
		return playback
	var state: StoryState = story._state
	var page := source_page(story._book, source)
	var frame := source.merged({"stack": story._stack.map(func(item: Dictionary): return item.id), "origin": origin,
		"values": state.page_values.duplicate(), "outputs": state.page_outputs.duplicate(true), "event": event,
		"timers": state.page_triggers.snapshot(), "properties": state.page_properties.overrides.duplicate(true)})
	if not _valid_origin(story._book, page, frame):
		return {}
	if source.has("startup"):
		frame.pageRemaining = story._startup.page_remaining
		frame.stage = story.Snapshot.capture_stage(story)
	frames.append(frame)
	return playback


func will_return(book: Dictionary) -> bool:
	return not frames.is_empty() and (returning or frames.back().has("startup") or target(book, frames.back()).unified)


func capture(point: Dictionary) -> void:
	if not frames.is_empty():
		point.pageStack = frames.duplicate()
	if not jump.is_empty():
		point.pageJump = jump


func restore(point: Dictionary) -> void:
	frames = point.get("pageStack", []).duplicate()
	jump = point.get("pageJump", {})
	returning = false
