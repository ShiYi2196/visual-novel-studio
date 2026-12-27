extends RefCounted

const Machine = preload("res://blueprint_vm.gd")
const StageBinding = preload("res://blueprint_stage.gd")
const STEP_LIMIT := 16384


static func enter(story, scene_id: String) -> bool:
	var previous: String = story._scene_world.current_scene()
	if previous == scene_id:
		return true
	var leaving := {}
	var occupied: Dictionary = story._scene_world.active_switches()
	for identity: String in occupied:
		if occupied[identity]:
			leaving[identity] = false
	if not dispatch(story, leaving):
		return false
	story._scene_world.enter(scene_id)
	var initial: Dictionary = story._scene_world.active_switches()
	return dispatch(story, initial, true)


static func dispatch(story, changes: Dictionary, spawning: bool = false) -> bool:
	if changes.is_empty():
		return true
	var objects: Array = story._book.get("sceneObjects", {}).get(story._scene_world.current_scene(), [])
	var writes := changes.duplicate()
	var tables = story._state.tables.fork()
	var pending: Dictionary = {}
	var sounds: Array[Dictionary] = []
	var remaining := STEP_LIMIT
	for object: Dictionary in objects:
		var identity: String = object.get("triggerVariableId", "")
		if not changes.has(identity) or (spawning and not changes[identity]):
			continue
		var graph: String = object.get("enterBlueprintId" if changes[identity] else "leaveBlueprintId", "")
		if graph.is_empty():
			continue
		if pending.is_empty():
			pending = story._variables.duplicate()
			pending.merge(changes, true)
		var write := func(key: String, value: Variant) -> String:
			var problem: String = story._state.check_write(key, value)
			if problem.is_empty():
				pending[key] = value
				writes[key] = value
			return problem
		var machine := Machine.new()
		machine.configure(story._book.programs, pending, [], write, story._state.read_preference)
		machine.tables = tables
		var packet := machine.start(graph, {}, {}, "", remaining)
		var context := {"ids": [], "loss": 0}
		while true:
			if not story._seeking:
				story.trace.report(packet, context)
			if packet.status == "completed":
				break
			if packet.status != "running" or packet.get("effect", {}).get("id") != "playSound":
				story._fail("触发区「%s」执行失败：%s" % [object.get("name", identity), packet.get("message", "触发事件必须立即完成。")])
				return false
			var sound := StageBinding.stage_effect(packet.effect, {}, {})
			if not sound.has("action"):
				story._fail("触发区的音效不可用。")
				return false
			sounds.append(sound.action)
			packet = machine.resume()
		remaining -= machine.steps_used()
	var changed_keys: Array[String] = []
	var issue: String = story._state.commit_variables(writes, changed_keys, {}, null, null, tables)
	if not issue.is_empty():
		story._fail("触发区写入故事参数失败：" + issue)
		return false
	for sound in sounds:
		story._apply(sound)
	return true
