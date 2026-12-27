extends SceneTree

const Story = preload("res://story.gd")
const STEP := 1.0 / 60.0


class MockStage extends Control:
	var ticks := 0
	var stops: Array = []
	var current: Dictionary = {}
	var pending: Dictionary = {}
	var completed := false
	var failure := ""

	func observe(info: Dictionary) -> void:
		if current.get("nodeId") == info.nodeId:
			return
		current = {"nodeId": info.nodeId, "lineId": info.get("lineId", ""), "tick": ticks, "visualTick": -1}
		stops.append(current)

	func present(_scene: Dictionary, _change: Dictionary = {}) -> void:
		pass

	func set_dialogue_opacity(_value: float) -> void:
		pass

	func transition(_info: Dictionary) -> void:
		pass

	func visuals(items: Array) -> void:
		if current.is_empty():
			return
		for item in items:
			var visual: Dictionary = item.object
			if visual.get("chapterPresentation", false) and current.visualTick < 0:
				current.visualTick = ticks
			if visual.get("content") == "text":
				current.caption = visual.text

	func chapter(_info: Dictionary) -> void:
		pass

	func set_status(_paused: bool, _can_back: bool, _detail: String = "") -> void:
		pass

	func text_complete() -> bool:
		return true

	func set_reading(_mode: String, _waiting: String, _can_skip: bool, _can_load: bool) -> void:
		pass

	func seek_chapter(_elapsed: float) -> void:
		pass

	func clear_chapter() -> void:
		pass

	func clear_dialogue(_keep_panel: bool = false, _next_speaker: String = "") -> void:
		pending = {}

	func say(line: Dictionary, _instant: bool = false) -> void:
		pending = {"kind": "line", "id": line.id, "text": line.text, "speaker": line.speaker}

	func finish_text() -> bool:
		return false

	func text_exit(_elapsed: float) -> void:
		pass

	func dialogue_clock() -> float:
		return 0.0

	func restore_dialogue_clock(_elapsed: float) -> void:
		pass

	func offer(prompt: String, labels: Array, _refresh: bool = false) -> void:
		pending = {"kind": "choice", "prompt": prompt, "labels": labels.duplicate()}

	func fail(message: String) -> void:
		failure = message

	func ended(message: String, failed: bool = false) -> void:
		if failed:
			fail(message)
		else:
			completed = true


class MockAudio extends Node:
	func apply_preferences(_preferences: Dictionary) -> void:
		pass

	func play_voice(_asset_id: String, _speaker_id: String) -> void:
		pass

	func advance_stage(_delta: float, _skipping: bool, _jumped: bool) -> void:
		pass

	func clear() -> void:
		pass

	func play(_channel: String, _asset_id: String, _loop: bool = false, _fade: float = 0.0) -> void:
		pass

	func stop(_channel: String, _fade: float = 0.0) -> void:
		pass

	func snapshot() -> Dictionary:
		return {}

	func restore(_state: Dictionary) -> void:
		pass


func _drive(story: Story, stage: MockStage, code: String) -> Dictionary:
	var events: Array = []
	var picks := 0
	for step in 8000:
		if not stage.failure.is_empty():
			return {"error": stage.failure}
		if stage.completed:
			if story._waiting != "end" or picks != code.length():
				return {"error": "剧情结束状态异常，已选择 %d 次，状态为 %s" % [picks, story._waiting]}
			return {"code": code, "stops": stage.stops, "events": events, "variables": story._variables.duplicate(true)}
		if not stage.pending.is_empty():
			var event := stage.pending
			if story._waiting != event.kind or stage.current.is_empty():
				return {"error": "舞台显示与剧情等待状态不一致"}
			event.nodeId = stage.current.nodeId
			event.variables = story._variables.duplicate(true)
			events.append(event)
			if event.kind == "line":
				story.command("advance")
			else:
				if picks >= code.length():
					return {"error": "出现额外选择 " + event.nodeId}
				var index := int(code.substr(picks, 1)) - 1
				if index < 0 or index >= story._choices.size() or index >= event.labels.size():
					return {"error": "无法选择指定选项 " + event.nodeId}
				event.ids = []
				for choice in story._choices:
					event.ids.append(choice.id)
				event.selected = story._choices[index].id
				picks += 1
				story.choose(index)
		elif stage.current.get("nodeId") in ["ai_title_one", "ai_title_two"] and stage.ticks - stage.current.tick == 60:
			story.command("advance")
		stage.ticks += 1
		story.tick(STEP)
	return {"error": "剧情超过 8000 步，停在 %s" % str(stage.current)}


func _run(book: Dictionary, code: String) -> Dictionary:
	var story := Story.new()
	var stage := MockStage.new()
	var audio := MockAudio.new()
	story.changed.connect(stage.observe)
	story.failed.connect(stage.fail)
	story.setup(book, stage, audio)
	var result := _drive(story, stage, code)
	stage.free()
	audio.free()
	return result


func _initialize() -> void:
	var arguments := OS.get_cmdline_user_args()
	if arguments.size() != 15:
		push_error("需要正式剧情文件及 14 条选择序列。")
		quit(1)
		return
	var book: Variant = JSON.parse_string(FileAccess.get_file_as_string(arguments[0]))
	if not (book is Dictionary) or book.get("version") != 1 or not (book.get("nodes") is Dictionary):
		push_error("Godot 剧情文件无效。")
		quit(1)
		return
	for code in arguments.slice(1):
		var result := _run(book.duplicate(true), code)
		if result.has("error"):
			push_error("路线 %s 执行失败，%s" % [code, result.error])
			quit(1)
			return
		print("VNS_STORY_ROUTE " + JSON.stringify(result, "", false))
	quit(0)
