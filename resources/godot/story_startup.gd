extends RefCounted

const StoryState = preload("res://story_state.gd")

var to_title := false
var showing_video := false
var current: Dictionary = {}
var page_remaining := 0.0
var source: Dictionary = {}
var _steps: Array = []
var _index := 0
var _new_game := -1
var _entry_id := ""


static func _button_game(book: Dictionary, index: int) -> Dictionary:
	var games: Variant = book.get("title", {}).get("newGames")
	if not games is Array or index < 0 or index >= games.size() or not games[index] is Dictionary:
		return {}
	var game: Dictionary = games[index]
	if not game.get("entryId") is String or not book.nodes.has(game.entryId) or not game.get("resetParameters") is bool \
			or not game.get("ending") is bool or not book.title.get("newGameDefaults") is Dictionary:
		return {}
	if game.has("initializer"):
		var call: Variant = game.initializer
		if not call is Dictionary or call.get("kind") != "blueprint" or not call.get("inputs") is Dictionary \
				or not book.get("programs", {}).has(call.get("blueprintId")):
			return {}
	return game


static func _animated(change: Dictionary) -> bool:
	match change.get("mode"):
		"dissolve": return change.duration > 0.0
		"color": return change.outDuration + change.hold + change.inDuration > 0.0
	return false


static func start_button(story, action: String) -> void:
	if action == "start":
		story._reset(story.Destination.STORY)
		return
	var button_id := action.trim_prefix("start:")
	var index := button_id.to_int()
	var book: Dictionary = story._book
	var definition := _button_game(book, index)
	if str(index) != button_id or definition.is_empty() or definition.get("ending") != (story._waiting == "end"):
		story._stage.notice("新游戏入口已失效，已保留原进度。")
		return
	var values: Dictionary = story._state.snapshot()
	var defaults: Dictionary = book.title.newGameDefaults
	for key in values:
		if not defaults.has(key):
			values[key] = book.variables[key]
		elif definition.resetParameters:
			values[key] = defaults[key]
	if not StoryState.valid_variables(book, values, false):
		story._stage.notice("新游戏参数无效，已保留原进度。")
		return
	var launch := definition.merged({"index": index, "values": values})
	if _animated(definition.get("transition", {})) and story._stage.has_method("capture_startup_page"):
		var steps: Array = [definition.initializer] if definition.has("initializer") else book.get("startup", {}).get("beforeNewGame", [])
		if steps.all(func(step: Dictionary): return step.kind == "transition" or story._data_call(step)):
			launch.source = story._stage.capture_startup_page()
	story._reset(story.Destination.STORY, "", [], launch)


func begin(steps: Array, title: bool, game: Dictionary = {}) -> void:
	_new_game = game.get("index", -1)
	_entry_id = game.get("entryId", "")
	_steps = [game.initializer] if game.has("initializer") else steps
	if game.has("transition"):
		_steps = _steps.duplicate()
		if not _steps.is_empty() and _steps.back().kind == "transition":
			_steps.pop_back()
		var change: Dictionary = game.transition
		if _animated(change):
			_steps.append({"kind": "transition", "transition": change})
	_index = 0
	current = {}
	page_remaining = 0.0
	source = game.get("source", {})
	to_title = title
	showing_video = false


func entry_id(book: Dictionary) -> String:
	return book.entryId if _entry_id.is_empty() else _entry_id


func active() -> bool:
	return not _steps.is_empty()


static func page_duration(step: Dictionary) -> float:
	var seconds: float = step.page.opening.autoClose
	if step.completion == "auto":
		return minf(seconds, step.duration) if seconds > 0.0 else step.duration
	return seconds


func location(playback: int) -> Dictionary:
	var point := {"startup": "beforeTitle" if to_title else "beforeNewGame", "index": _index - 1,
		"stepId": current.id, "playback": playback}
	if _new_game >= 0:
		point.newGame = _new_game
	return point


static func page_step(book: Dictionary, source: Dictionary) -> Dictionary:
	if source.get("startup") not in ["beforeTitle", "beforeNewGame"] or source.has("node") or source.has("pageCall"):
		return {}
	if source.has("newGame"):
		if source.startup != "beforeNewGame" or not source.newGame is int:
			return {}
		var game := _button_game(book, source.newGame)
		if game.is_empty() or game.has("initializer"):
			return {}
	var steps: Array = book.get("startup", {}).get(source.startup, [])
	if not source.get("index") is int or source.index < 0 or source.index >= steps.size():
		return {}
	var step: Dictionary = steps[source.index]
	return step if step.kind == "page" and step.id == source.get("stepId") else {}


static func valid_return(book: Dictionary, frame: Dictionary) -> bool:
	var step := page_step(book, frame)
	var remaining: Variant = frame.get("pageRemaining")
	if step.is_empty() or not (remaining is int or remaining is float) or not is_finite(remaining):
		return false
	var duration := page_duration(step)
	return remaining == 0.0 if duration == 0.0 else remaining > 0.0 and remaining <= duration


func resume_page(book: Dictionary, frame: Dictionary) -> void:
	var game := _button_game(book, frame.newGame).merged({"index": frame.newGame}) if frame.has("newGame") else {}
	begin(book.startup[frame.startup], frame.startup == "beforeTitle", game)
	_index = frame.index + 1
	current = _steps[frame.index]
	page_remaining = frame.pageRemaining


func take() -> Dictionary:
	current = {}
	if _index < _steps.size():
		current = _steps[_index]
		_index += 1
		if current.kind == "page":
			page_remaining = page_duration(current)
	return current


func can_skip() -> bool:
	return current.get("allowSkip", false)


func has_transition() -> bool:
	return _index < _steps.size() and _steps[_index].kind == "transition"


static func video_action(book: Dictionary, step: Dictionary) -> Dictionary:
	var media: Dictionary = book.assets.get(step.assetId, {}).get("video", {})
	var width := float(media.get("width", 0))
	var height := float(media.get("height", 0))
	var duration := float(media.get("duration", 0))
	if width <= 0.0 or height <= 0.0 or duration <= 0.0:
		return {}
	var ratio: float = width * book.height / (height * book.width)
	return {"kind": "visual", "content": "video", "instanceId": "startup:" + step.id,
		"assetId": step.assetId, "persistent": true, "duration": duration,
		"width": minf(1.0, ratio), "height": minf(1.0, 1.0 / ratio)}
