extends RefCounted

const Machine = preload("res://blueprint_vm.gd")
const StageBinding = preload("res://blueprint_stage.gd")
const PageCall = preload("res://story_page_call.gd")

var machine := Machine.new()
var context := {"ids": [], "loss": 0}
var source: Dictionary


func start(story, action: Dictionary) -> void:
	source = action.source if action.kind == "cueResume" else action
	if not StageBinding.valid_transitions(source.get("actorTransitions", {})):
		story._fail("时间轴蓝图调用的角色过渡无效。")
		return
	machine.configure(story._book.programs, story._variables, [] if story._seeking else story.trace.points,
		story._state.write, story._state.read_preference, story._state.write_preference, {}, true)
	machine.tables = story._state.tables
	if action.kind == "cueResume":
		var route := PageCall.machine_route(story._book, source, action.machine)
		advance(story, machine.resume_timed(action.machine, route))
	else:
		advance(story, machine.start(source.blueprintId, source.get("inputs", {})))


func _schedule(story, seconds: float) -> void:
	var action := {"kind": "cueResume", "source": source, "task": self}
	if not story._cues.schedule([{"at": seconds, "action": action}]):
		story._fail("时间轴蓝图的等待超出触发队列或时长上限。")


func advance(story, result: Dictionary) -> void:
	while not story._broken:
		if not story._seeking:
			story.trace.report(result, context)
		match result.status:
			"failed":
				story._fail(result.message)
				return
			"completed":
				story._position()
				return
			"paused":
				story._timeline.paused_call = self
				story._position()
				story._status()
				return
			"waiting":
				if not result.has("seconds"):
					story._fail("本句时间轴中的蓝图只能等待演出或时间。")
					return
				if result.seconds > 0.0:
					_schedule(story, result.seconds)
					story._position()
					return
			"running":
				if result.has("effect"):
					var step := StageBinding.stage_effect(result.effect, story._book.stageActions, source)
					if step.has("error"):
						story._fail(step.error)
						return
					if not step.get("skip", false) and _present(story, step.action):
						return
		result = machine.resume()


func _present(story, action: Dictionary) -> bool:
	var chapter: bool = action.kind == "chapter" and bool(action.get("wait", true))
	var remaining: float = story._remaining
	story._remaining = 0.0
	var duration: float = story._apply(action.merged({"wait": false}, true) if chapter else action)
	var delay: float = duration if chapter else story._remaining
	story._remaining = remaining
	if story._broken:
		return true
	machine.track_stage_time(duration, delay)
	if delay <= 0.0:
		return false
	_schedule(story, delay)
	story._position()
	return true
