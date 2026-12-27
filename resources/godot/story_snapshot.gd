extends RefCounted

const StoryState = preload("res://story_state.gd")
const SaveFile = preload("res://story_save_file.gd")
const ComponentValue = preload("res://component_value.gd")
const StageState = preload("res://story_stage_snapshot.gd")
const StageCues = preload("res://stage_cues.gd")
const PageCall = preload("res://story_page_call.gd")
const SceneWorld = preload("res://scene_world.gd")
const Visuals = preload("res://story_visuals.gd")
const PageStack = preload("res://story_page_stack.gd")
const MAX_HISTORY := 150
const CHECKPOINTS := ["line", "choice", "interaction", "gamePage", "exploration"]
const INVALID := "快存文件损坏，已跳过读取"

var history: Array = []
var table_notice := ""


func checkpoint(story) -> void:
	history.append(capture(story))
	if history.size() > MAX_HISTORY:
		history.pop_front()


func for_save(story) -> Array:
	if history.is_empty() or story._waiting not in CHECKPOINTS or story._broken or story.trace.paused or not story._detached_tasks.is_empty():
		return []
	var candidate := history.duplicate()
	var current := capture(story)
	current.savedAt = Time.get_datetime_string_from_system(false, true).left(16)
	candidate[-1] = current
	return candidate


func remember_dialogue(story, advanced: bool = false) -> void:
	if story._waiting != "line" or history.is_empty():
		return
	var complete: bool = story._timeline.text_shown and story._stage.text_complete()
	if advanced:
		story._reading.mark_read(story._node_id, story._line.id)
	if not complete:
		return
	var point: Dictionary = history.back().duplicate()
	point.reviewed = true
	history[-1] = point


func dialogue(story) -> Array:
	var lines := []
	var favorites: Array = story._state.voice_favorites
	for point: Dictionary in history:
		if point.get("reviewed", false):
			_append_dialogue(lines, point.node, point.line, favorites)
	if story._timeline.text_shown and story._stage.text_complete():
		_append_dialogue(lines, story._node_id, story._line, favorites)
	return lines


static func _append_dialogue(lines: Array, node_id: String, line: Dictionary, favorites: Array) -> void:
	if line.get("silent", false) or str(line.get("text", "")).strip_edges().is_empty():
		return
	if not line.get("voiceId", "").is_empty():
		var identity := "line:" + node_id + ":" + str(line.id)
		line = line.merged({"favoriteId": identity, "favorite": identity in favorites}, true)
	lines.append(line)


func previous(waiting: String) -> Array:
	return history.slice(0, history.size() - 1) if waiting in CHECKPOINTS and not history.is_empty() else history.duplicate()


func restore(story, candidate: Array, loading: bool) -> String:
	var book: Dictionary = story._book
	table_notice = ""
	var details := {"warnings": {}}
	if not valid_history(book, candidate, details):
		return details.get("error", "存档数据损坏，已保留当前进度")
	if loading and not details.warnings.is_empty():
		table_notice = details.warnings.keys()[0]
		for message in details.warnings:
			push_warning(message)
	var point: Dictionary = candidate.back().duplicate()
	if point.waiting == "choice":
		var values: Dictionary = story._state.with_player_values(point.variables)
		var choices: Array = book.nodes[point.node].choices
		if not choices.any(func(choice: Dictionary): return story._matches(choice.get("condition", {}), values)):
			return "当前玩家参数下没有可用选项，已保留当前进度"
	if not StageState.restore_sound(story._audio, point.sound):
		return "存档中的声音无法恢复，已保留当前进度"
	history = candidate.duplicate()
	if loading:
		for item: Dictionary in history:
			if item.get("reviewed", false):
				story._reading.mark_read(item.node, item.line.id)
	point.erase("reviewed")
	history[-1] = point
	story._close_slots()
	story._clear_detached_pages()
	if story._waiting == "title":
		story._stage.hide_title()
	if story._waiting == "gamePage":
		story._stage.hide_game_page()
	story._reading.stop()
	story._seeking = false
	story._waiting = ""
	story._startup.begin([], false)
	story._components.restore(point.components)
	story._components.begin_tick()
	story._scene_id = point.sceneId
	story._stack = point.stack.duplicate()
	story._pages.restore(point)
	story._page_call = point.get("pageCall", {}).duplicate()
	story._resuming_page = false
	story._node_id = point.node
	story._line_index = point.index
	story._clear_line()
	story._line = point.line
	story._node_prepared = true
	story._choices = []
	story._in_graph = false
	story._graph_context = {}
	story._remaining = 0.0
	story._manual = false
	story._broken = false
	story._cover_wait = false
	story._state.tables.restore(point.get("tableState", {}))
	story._state.restore(point.variables, _page(book, point), point.get("pageValues", {}), point.get("pageTimers", []), point.get("pageProperties", {}), point.get("pageOutputs", {}))
	story.trace.reset()
	story._configure_machine()
	story._select_dialogue()
	restore_stage(story, point)
	story._waiting = point.waiting
	story._restore_detached_pages(point.get("detachedPages", []))
	return ""


static func restore_stage(story, point: Dictionary) -> void:
	story._scene_world.restore(point.get("world", {}))
	story._scene = story._motion.copy_scene(point.scene)
	story._motion.restore(point.motion)
	story._exit_elapsed = point.exitElapsed
	story._timeline.restore(story._line, point.timeline)
	story._clear_chapter()
	story._clips = story._visuals.restore(point.clips)
	story._stage.clear_dialogue()
	story._state.interface_visible = point.get("interfaceVisible", true)
	story._flow.restore(story._stage, point.flow)
	story._stage.visuals(Visuals.layers(story._clips))
	story._stage.present(story._scene)
	if point.has("parallelChapter"):
		story._display_chapter(point.parallelChapter.action, point.parallelChapter.elapsed)


static func _page(book: Dictionary, point: Dictionary) -> Dictionary:
	if point.waiting == "gamePage":
		return PageStack.page_for(book, point.node, point.get("pageCall", {}))
	if point.waiting == "choice":
		return StoryState.story_page(book, "choice")
	if point.waiting == "line" and point.timeline.text:
		return StoryState.story_page(book, "dialogue", PageStack.dialogue_id(book, point.get("pageStack", []), point.get("pageJump", {})))
	return {}


static func capture_stage(story) -> Dictionary:
	var looping: bool = story._timeline.text_shown and story._line.get("textMotion", {}).has("waveLength")
	var point := {"scene": story._motion.copy_scene(story._scene),
		"motion": story._motion.snapshot(), "timeline": story._timeline.snapshot(), "exitElapsed": story._exit_elapsed,
		"dialogueClock": story._stage.dialogue_clock() if looping else 0.0, "clips": Visuals.snapshot(story._clips),
		"sound": story._audio.snapshot(), "flow": story._flow.snapshot()}
	var world: Dictionary = story._scene_world.snapshot()
	if not world.is_empty():
		point.world = world
	if not story._state.interface_visible:
		point.interfaceVisible = false
	if story._parallel_chapter():
		point.parallelChapter = {"action": story._chapter, "elapsed": story._chapter_elapsed}
	return point


static func capture(story) -> Dictionary:
	var point := capture_stage(story)
	point.merge({"node": story._node_id, "index": story._line_index, "line": story._line, "waiting": story._waiting,
		"stack": story._stack.duplicate(), "sceneId": story._scene_id, "variables": story._state.snapshot(),
		"components": story._components.snapshot(), "interaction": story._interaction.snapshot() if story._waiting == "interaction" else {}})
	if not story._state.tables.changes.is_empty():
		point.tableState = story._state.tables.changes.duplicate(true)
	story._pages.capture(point)
	if not story._page_call.is_empty():
		point.pageCall = story._page_call.duplicate()
	if not story._state.page_values.is_empty() and _page(story._book, point).has("pageDefaults"):
		point.pageValues = story._state.page_values.duplicate()
	if story._state.page_triggers.has_timers() and _page(story._book, point).has("timers"):
		point.pageTimers = story._state.page_triggers.snapshot()
	if not story._state.page_properties.overrides.is_empty() and _page(story._book, point).has("pageProperties"):
		point.pageProperties = story._state.page_properties.overrides.duplicate()
	if story._waiting == "gamePage":
		point.pageOutputs = story._state.page_outputs.duplicate(true)
	var detached_pages: Array = story._detached_snapshot()
	if not detached_pages.is_empty():
		point.detachedPages = detached_pages
	return point


static func encode(point: Dictionary) -> PackedByteArray:
	var record := point.duplicate()
	record.lineId = point.line.get("id", "")
	record.erase("line")
	record.stack = point.stack.map(func(frame: Dictionary): return frame.id)
	return var_to_bytes(record)


static func decode(book: Dictionary, bytes: PackedByteArray) -> Dictionary:
	var point := SaveFile.decode_record(bytes)
	if not point.get("lineId") is String or point.has("line"):
		return {}
	if not point.get("stack") is Array or point.stack.size() > 32:
		return {}
	var frames := []
	for key in point.stack:
		if not key is String or book.nodes.get(key, {}).get("kind") != "call":
			return {}
		frames.append(book.nodes[key])
	point.stack = frames
	point.line = {"id": point.lineId} if not point.lineId.is_empty() else {}
	point.erase("lineId")
	if not _valid_position(book, point):
		return {}
	if point.waiting == "line":
		var dialogue_id := PageStack.dialogue_id(book, point.get("pageStack", []), point.get("pageJump", {}))
		point.line = PageStack.line_style(book, book.nodes[point.node].lines[point.index], dialogue_id)
	return point


static func _valid_position(book: Dictionary, point: Dictionary) -> bool:
	if not _valid_detached_pages(book, point.get("detachedPages", []), point.get("node", ""), point.get("sceneId", "")):
		return false
	if not point.get("interfaceVisible", true) is bool:
		return false
	if not point.get("node") is String or not point.get("index") is int or point.index < 0:
		return false
	if not point.get("line") is Dictionary or not point.get("waiting") is String or point.waiting not in CHECKPOINTS:
		return false
	var node: Dictionary = book.nodes.get(point.node, {})
	if not point.get("sceneId") is String or node.get("sceneId", point.sceneId) != point.sceneId:
		return false
	if not point.get("stack") is Array or point.stack.size() > 32 or not PageStack.valid(book, point):
		return false
	for frame in point.stack:
		if not frame is Dictionary or not frame.get("id") is String or frame.get("kind") != "call" or book.nodes.get(frame.id) != frame:
			return false
	if not point.get("savedAt", "") is String or not point.get("reviewed", false) is bool:
		return false
	if point.has("pageCall"):
		return point.waiting == "gamePage" and node.get("kind") == "passage" and point.line.is_empty() and not point.get("reviewed", false) \
			and not PageStack.page_for(book, point.node, point.pageCall).is_empty() and point.pageCall.index == point.index
	if point.waiting != "line":
		if not point.sceneId.is_empty() and not book.get("scenes", {}).has(point.sceneId):
			return false
		return node.get("kind") == point.waiting and point.index == 0 and point.line.is_empty() and not point.get("reviewed", false)
	if node.get("kind") != "passage" or point.index >= node.lines.size():
		return false
	var line: Dictionary = node.lines[point.index]
	return not line.get("silent", false) and point.line.get("id") == line.id


static func _valid_detached_pages(book: Dictionary, saved: Variant, node_id: String, scene_id: String) -> bool:
	if not saved is Array or saved.size() > 64:
		return false
	var seen := {}
	for item in saved:
		if not item is Dictionary or not item.get("key") is String or not item.get("inputs") is Dictionary:
			return false
		var page := PageCall.page(book, {"key": item.key, "inputs": item.inputs})
		if page.is_empty() or not page.get("opening") is Dictionary or page.opening.get("wait", true) or page.opening.get("presentation") != "overlay":
			return false
		if seen.has(page.pageId) or not item.get("ownerNode") is String or not item.get("ownerScene") is String:
			return false
		seen[page.pageId] = true
		if not item.ownerNode.is_empty() and not book.nodes.has(item.ownerNode):
			return false
		if page.opening.lifetime == "owner" and item.ownerNode != node_id:
			return false
		if page.opening.lifetime == "owner" and item.ownerNode.is_empty():
			return false
		if not item.ownerScene.is_empty() and not book.get("scenes", {}).has(item.ownerScene):
			return false
		if page.opening.lifetime == "scene" and item.ownerScene != scene_id:
			return false
		if not StageState.seconds(item.get("remaining")) or not StoryState.valid_page_values(page, item.get("values")):
			return false
		if item.remaining > page.opening.autoClose or (page.opening.autoClose > 0.0 and item.remaining <= 0.0):
			return false
		if not StoryState.PageTriggers.valid(page, item.get("timers")) or not StoryState.PageProperties.valid(page, item.get("properties")):
			return false
		if not StoryState.PageCall.valid(page.outputs, item.get("outputs")):
			return false
	return true


static func _valid_interaction(node: Dictionary, interaction: Dictionary) -> bool:
	if node.kind != "interaction":
		return interaction.is_empty()
	if not StageState.seconds(interaction.get("remaining")) or interaction.remaining > node.timeoutSeconds:
		return false
	if node.timeoutSeconds > 0.0 and interaction.remaining <= 0.0:
		return false
	if not interaction.get("statuses") is Array or interaction.statuses.size() != node.hotspots.size():
		return false
	for index in node.hotspots.size():
		var item: Variant = interaction.statuses[index]
		if not item is Dictionary or item.get("id") != node.hotspots[index].id or item.get("status") not in ["available", "condition", "character", "object"]:
			return false
	return true


static func _valid_timeline(book: Dictionary, point: Dictionary) -> bool:
	var timeline: Dictionary = point.timeline
	if not timeline.get("voice") is bool or not timeline.get("text") is bool or not timeline.get("cues") is Dictionary:
		return false
	if point.waiting != "line" and (timeline.text or timeline.voice):
		return false
	var line: Dictionary = book.nodes[point.node].lines[point.index] if point.waiting == "line" else {}
	if point.line.get("actions", []) != line.get("actions", []) or not point.line.get("textMotion", {}) is Dictionary:
		return false
	if not StageState.seconds(point.get("dialogueClock")) or not StageState.number(point.get("exitElapsed")):
		return false
	if point.dialogueClock > 0.0 and (not timeline.text or not line.get("textMotion", {}).has("waveLength")):
		return false
	if point.exitElapsed != -1.0:
		var exit: Dictionary = line.get("textMotion", {}).get("exit", {})
		if point.exitElapsed < 0.0 or not timeline.text or exit.is_empty() or point.exitElapsed > exit.total:
			return false
	var cues: Dictionary = timeline.cues
	if not StageState.seconds(cues.get("clock")) or not cues.get("queue") is Array or cues.queue.size() > StageCues.MAX_CUES:
		return false
	for key in ["order", "scope", "lineCount"]:
		if not cues.get(key) is int or cues[key] < 0:
			return false
	var seen := {}
	var authored := []
	if cues.lineCount > 0:
		if point.waiting != "line" or point.exitElapsed >= 0.0:
			return false
		for action: Dictionary in line.actions:
			if action.kind != "linePerformance":
				continue
			for cue: Dictionary in action.cues:
				authored.append(cue.action)
	var line_count := 0
	var pending_text := false
	var pending_voice := false
	var previous := INF
	var previous_order := 0
	for item in cues.queue:
		if not item is Dictionary or not item.get("owner") is String or not item.get("action") is Dictionary:
			return false
		if not item.get("order") is int or item.order < 1 or item.order > cues.order or seen.has(item.order):
			return false
		if not StageState.seconds(item.get("at")) or item.at < cues.clock or item.at > previous or (item.at == previous and item.order >= previous_order):
			return false
		seen[item.order] = true
		previous = item.at
		previous_order = item.order
		if item.owner.is_empty():
			line_count += 1
			var source: Variant = item.action.get("source") if item.action.get("kind") == "cueResume" else item.action
			if item.at == cues.clock or source not in authored:
				return false
			if item.action.get("kind") == "cueResume":
				if source.kind != "blueprint" or source.get("holdLine", false) or not item.action.get("machine") is Dictionary or item.action.has("task"):
					return false
				if PageCall.machine_route(book, source, item.action.machine).is_empty():
					return false
			authored.erase(source)
			pending_text = pending_text or item.action.kind == "lineText"
			pending_voice = pending_voice or item.action.kind == "lineVoice"
		elif not StageState.valid_motion_cue(book, item.action):
			return false
	if point.waiting == "line":
		if timeline.text == pending_text:
			return false
		if timeline.voice == pending_voice and point.exitElapsed < 0.0:
			return false
	return line_count == cues.lineCount


static func _valid_instance(owner: Dictionary, instance: Variant) -> bool:
	if not instance is Dictionary or not instance.get("state") is Dictionary or not instance.get("timers") is Dictionary:
		return false
	if instance.state.size() != owner.state.size():
		return false
	for key in owner.state:
		if not ComponentValue.state_problem(owner, key, instance.state.get(key)).is_empty():
			return false
	var timer_count := 0
	for event: Dictionary in owner.events:
		if event.event != "timer":
			continue
		timer_count += 1
		var timer: Variant = instance.timers.get(event.id)
		if not timer is Dictionary or not timer.get("count") is int or not StageState.seconds(timer.get("elapsed")):
			return false
		if timer.count < 0 or timer.count != floori((timer.elapsed + 1e-9) / event.interval):
			return false
	return timer_count == instance.timers.size()


static func _valid_components(book: Dictionary, point: Dictionary) -> bool:
	var visuals := Visuals.active_ids(point.clips)
	var count := 0
	for owner: Dictionary in book.get("componentHost", {}).get("instances", []):
		var target: Dictionary = owner.get("target", {})
		match target.get("kind"):
			"scene":
				if target.sceneId != point.sceneId:
					continue
			"actor":
				if point.scene.actors.get(target.stageId, {}).get("characterId") != target.characterId:
					continue
			"visual":
				if not visuals.has(target.instanceId):
					continue
		if not _valid_instance(owner, point.components.get(owner.id)):
			return false
		count += 1
	return point.components.size() == count


static func _valid_stage(book: Dictionary, point: Dictionary) -> bool:
	for key in ["scene", "motion", "timeline", "sound", "flow"]:
		if not point.get(key) is Dictionary:
			return false
	return point.get("clips") is Array and point.get("interfaceVisible", true) is bool \
		and SceneWorld.valid_snapshot(book, point.get("sceneId", ""), point.get("world", {})) \
		and _valid_timeline(book, point) and StageState.valid(book, point)


static func valid_history(book: Dictionary, history: Array, details: Dictionary = {}) -> bool:
	if history.is_empty() or history.size() > MAX_HISTORY:
		return false
	var stages := []
	for point in history:
		if not point is Dictionary or not _valid_position(book, point):
			return false
		for key in ["variables", "components", "interaction"]:
			if not point.get(key) is Dictionary:
				return false
		if point.has("tableState"):
			var issue := StoryState.DataTables.problem(book, point.tableState, details.get("warnings", {}))
			if not issue.is_empty():
				details.error = issue
				return false
		if not StoryState.valid_variables(book, point.variables, false) or not _valid_stage(book, point):
			return false
		stages.append(point)
		var calls: Array = point.get("pageStack", [])
		if not calls.is_empty() and calls[0].has("startup"):
			var stage: Variant = calls[0].get("stage")
			if not stage is Dictionary or not _valid_stage(book, stage.merged({"waiting": "gamePage", "line": {}}, true)):
				return false
			stages.append(stage)
		if not _valid_interaction(book.nodes[point.node], point.interaction):
			return false
		var page := _page(book, point)
		if not StoryState.valid_page_values(page, point.get("pageValues", {})) or not StoryState.PageTriggers.valid(page, point.get("pageTimers", [])):
			return false
		if not StoryState.PageProperties.valid(page, point.get("pageProperties", {})):
			return false
		if not StoryState.PageCall.valid(page.get("outputs", {}), point.get("pageOutputs", {})):
			return false
		if not _valid_components(book, point):
			return false
	return StageState.valid_sounds(book, stages)
