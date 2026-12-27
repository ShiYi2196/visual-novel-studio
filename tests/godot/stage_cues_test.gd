extends SceneTree

const StageCues = preload("res://stage_cues.gd")
const StageBinding = preload("res://blueprint_stage.gd")
const Motion = preload("res://story_motion.gd")
const StageSnapshot = preload("res://story_stage_snapshot.gd")

var _failures := 0


func _check(condition: bool, label: String) -> void:
	if not condition:
		_failures += 1
		push_error(label)


func _cue(at: float, kind: String) -> Dictionary:
	return {"at": at, "action": {"kind": kind, "instanceId": "mark"}}


func _check_continuity() -> void:
	var queue := StageCues.new()
	var motion := Motion.new(queue)
	var scene := motion.initial_scene()
	var show := {"kind": "show", "id": "left", "wait": true,
		"actor": {"characterId": "hero", "expressionId": "calm", "assetId": "face", "x": 0.4, "y": 1.0, "layer": 10, "scale": 1.0},
		"rules": {"enter": {"mode": "none"}, "expression": {"mode": "dissolve", "duration": 0.2}},
		"motion": {"duration": 1.0, "amount": 1.0, "curves": {"x": [{"at": 0.0, "value": 0.1, "easing": "linear"}]},
			"stageCues": [_cue(0.75, "sound")]}}
	_check(motion.apply(scene, show, false) == 1.0, "第一次显示应播放入场动画")
	motion.tick(scene, 0.25)
	queue.advance(0.25)
	var repeated := show.merged({"exitRule": {"mode": "move", "duration": 0.35}}, true)
	_check(motion.apply(scene, repeated, false) == 0.0 and scene.actors.left.exitRule == repeated.exitRule, "续显应更新离场设置且不增加等待")
	_check(is_equal_approx(queue.until_next(), 0.5) and is_equal_approx(scene.actors.left.x, 0.5), "续显重置了入场姿态或音效时刻")
	queue.advance(0.5)
	_check(queue.take_next().kind == "sound" and not queue.pending(), "续显触发了多次音效")
	motion.tick(scene, 0.75)
	_check(motion.apply(scene, show, false) == 0.0 and is_equal_approx(scene.actors.left.x, 0.5), "动画结束后的偏移姿态被重置")
	var change := show.duplicate(true)
	change.actor.expressionId = "happy"
	_check(is_equal_approx(motion.apply(scene, change, false), 0.2) and not queue.pending(), "同图不同表情不该重播入场")
	change.actor.characterId = "guest"
	_check(motion.apply(scene, change, false) == 1.0 and queue.pending(), "命名位置换人后应重新入场")
	var pair := [show, repeated, {"kind": "pause", "seconds": 0.0}, show]
	_check(Motion.display_batch_end(pair, 0, scene.actors, false) == 2, "连续显示不应越过零秒停顿")
	_check(Motion.display_batch_end(pair, 0, scene.actors, true) == 1, "本句时间轴不应合并阻塞指令")
	for kind in ["sound", "blueprint", "camera", "background", "linePerformance"]:
		pair[1] = {"kind": kind}
		_check(Motion.display_batch_end(pair, 0, scene.actors, false) == 1, "连续显示越过了 " + kind)


func _check_interrupted_expression() -> void:
	var motion := Motion.new(StageCues.new())
	var scene := motion.initial_scene()
	var calm := {"kind": "show", "id": "left", "wait": false,
		"actor": {"characterId": "hero", "expressionId": "calm", "assetId": "calm", "x": 0.4, "y": 1.0, "layer": 10, "scale": 1.0},
		"rules": {"enter": {"mode": "none"}, "expression": {"mode": "dissolve", "duration": 0.5}}}
	var happy := calm.duplicate(true)
	happy.actor.merge({"assetId": "happy", "expressionId": "happy"}, true)
	motion.apply(scene, calm, false)
	motion.apply(scene, happy, false)
	motion.tick(scene, 0.125)
	var saved := motion.copy_scene(scene)
	var clocks := motion.snapshot()
	_check(motion.apply(scene, calm, false) == 0.5, "切回时改变了作者指定的时长")
	_check(scene.actors.left.opacity == 0.75 and scene.actors.left.previous.opacity == 0.25, "快速切回丢失了之前的表情占比")
	var state := motion.snapshot()
	_check(StageSnapshot._motion(scene, state), "反向过渡无法恢复")
	for invalid in [-0.01, 1.01, NAN, "0.5"]:
		state.actors.left.initialOpacity = invalid
		_check(not StageSnapshot._motion(scene, state), "接受了错误的过渡起点")
	motion.tick(scene, 0.25)
	motion.apply(scene, happy, false)
	_check(scene.actors.left.opacity == 0.125 and scene.actors.left.previous.opacity == 0.875, "多次反转后角色明暗变化")
	motion.tick(scene, 0.5)
	_check(not scene.actors.left.has("previous") and scene.actors.left.opacity == 1.0, "过渡结束后旧表情未释放")
	for delay in [0.0, 0.25]:
		motion.restore(clocks)
		scene = motion.copy_scene(saved)
		motion.tick(scene, delay)
		var next := calm.duplicate(true)
		next.actor.merge({"assetId": "third", "expressionId": "third"}, true)
		motion.apply(scene, next, false)
		var outgoing: Dictionary = scene.actors.left.previous
		_check(outgoing.assetId == ("calm" if delay == 0.0 else "happy") and outgoing.opacity == 1.0, "第三张表情没有从占比高的旧图继续")
	_check(saved.actors.left.previous.opacity == 0.75, "过渡复用污染了回退快照")
	motion.restore(clocks)
	scene = motion.copy_scene(saved)
	calm.rules.expression.mode = "fade"
	motion.apply(scene, calm, false)
	motion.tick(scene, 0.25)
	_check(scene.actors.left.opacity == 0.0 and scene.actors.left.previous.opacity == 0.0, "覆盖了作者设置的先淡出再淡入")


func _check_dialogue_boundary() -> void:
	var programs := {
		"parent": {"blocks": [{"statements": [{"kind": "callGraph", "graphId": "child"}]}]},
		"child": {"blocks": [{"statements": [{"kind": "effect", "effectId": "setVariable", "capabilityScope": "project"},
			{"kind": "effect", "effectId": "setOutput"}, {"kind": "return"}]}]},
	}
	var cache := {}
	var book := {"programs": programs, "stageActions": {"stage_0": [{"action": {"kind": "show"}}, {"action": {"kind": "skip"}}]}}
	_check(StageBinding.dialogue_effect(book, "parent", cache) == StageBinding.DialogueEffect.DATA
		and cache.get("child") == StageBinding.DialogueEffect.DATA, "嵌套的参数蓝图不应中断对话栏")
	var display := {"kind": "effect", "effectId": "stageAction", "args": [{"kind": "const", "value": "stage_0"}]}
	programs.child.blocks[0].statements = [display]
	_check(StageBinding.dialogue_effect(book, "parent", {}) == StageBinding.DialogueEffect.CAST, "嵌套的说话人显示蓝图没有参与换句")
	book.stageActions.stage_0.append({"action": {"kind": "hideInterface"}})
	_check(StageBinding.dialogue_effect(book, "parent", {}) == StageBinding.DialogueEffect.BOUNDARY, "忽略了蓝图其他绑定中的主动隐藏")
	book.stageActions.stage_0.pop_back()
	programs.child.blocks[0].statements = [{"kind": "effect", "effectId": "playSound"}, display]
	_check(StageBinding.dialogue_effect(book, "parent", {}) == StageBinding.DialogueEffect.CAST, "换表情前播放音效中断了换句")
	var clip := {"kind": "audioClip", "wait": false}
	book.stageActions.stage_0.append({"action": clip})
	_check(StageBinding.dialogue_effect(book, "parent", {}) == StageBinding.DialogueEffect.CAST, "非阻塞音频打断了连续演出")
	clip.wait = true
	_check(StageBinding.dialogue_effect(book, "parent", {}) == StageBinding.DialogueEffect.BOUNDARY, "等待音频播完应结束连续演出")
	book.stageActions.stage_0.pop_back()
	for boundary in [{"kind": "suspend", "suspendKind": "time"}, {"kind": "suspend", "suspendKind": "page"},
			{"kind": "effect", "effectId": "showBackground"},
			{"kind": "effect", "effectId": "savedAction"}, {"kind": "effect", "effectId": "stageAction"},
			{"kind": "effect", "effectId": "setVariable", "capabilityScope": "preference"},
			{"kind": "callGraph", "graphId": "missing"}, {"kind": "callGraph", "graphId": "parent"}]:
		programs.child.blocks[0].statements = [display, boundary]
		_check(StageBinding.dialogue_effect(book, "parent", {}) == StageBinding.DialogueEffect.BOUNDARY, "对话栏错误跨过蓝图边界：" + str(boundary))


func _initialize() -> void:
	_check_dialogue_boundary()
	_check_continuity()
	_check_interrupted_expression()
	var queue := StageCues.new()
	var pair := [_cue(0.1 + 0.2, "visual"), _cue(0.5, "hideVisual")]
	_check(queue.schedule(pair, "hero"), "第一位角色注册道具")
	_check(queue.schedule([_cue(0.3, "lineText")]), "本句注册同刻台词")
	_check(queue.schedule(pair, "guest", 0.2), "第二位角色延迟注册道具")
	_check(queue.schedule([_cue(0.3, "audioClip")], "guest"), "同一局部名的声音独立于道具")
	_check(is_equal_approx(queue.until_line_end(), 0.3), "本句不等待其他角色的后续动作")
	var saved := queue.snapshot()
	queue.advance(0.3)
	var first := queue.take_next()
	_check(first.kind == "visual" and first.instanceId != "mark", "相同时刻优先执行先注册的动作，不污染来源 ID")
	_check(queue.take_next().kind == "lineText" and not queue.has_line(), "本句动作只执行一次")
	_check(queue.take_next().instanceId != first.instanceId, "音效与图像不共用实例")
	var after := queue.snapshot()
	queue.advance(0.2)
	_check(queue.take_next().instanceId == first.instanceId, "显示和隐藏命中同一次播放")
	var second := queue.take_next()
	_check(second.instanceId != first.instanceId and is_equal_approx(queue.until_next(), 0.2), "第二位角色的道具和时刻独立")
	queue.restore(after)
	queue.cancel("guest")
	_check(queue.take_next() == first.merged({"kind": "hideVisual"}, true) and not queue.pending(), "取消指定角色不影响其他角色")
	queue.restore(saved)
	queue.cancel("")
	_check(not queue.has_line() and queue.take_next() == first, "换句保留角色事件，存档队列未被修改")
	queue.restore(saved)
	_check(queue.has_line() and is_equal_approx(queue.until_next(), 0.3), "重复读档还原触发顺序与剩余时长")
	queue.reset()
	var batch := []
	batch.resize(StageCues.MAX_CUES)
	batch.fill(_cue(1.0, "sound"))
	_check(queue.schedule(batch, "hero") and not queue.schedule([_cue(0.0, "lineVoice")]), "角色与本句共用 1024 个触发点预算")
	queue.cancel("hero")
	_check(not queue.pending() and not queue.has_line(), "预算超限不会部分注册")
	_check(not queue.schedule([_cue(1.0, "sound"), _cue(INF, "sound")], "hero") and not queue.pending(), "非有限的时刻不留下前半段")
	_check(pair[0].action.instanceId == "mark" and pair[1].action.instanceId == "mark", "共享演出定义始终只读")
	print("舞台队列失败数 %d" % _failures)
	quit(0 if _failures == 0 else 1)
