extends SceneTree

const Flow = preload("res://story_transition.gd")
const MIX := {"mode": "dissolve", "duration": 1.0}
const COLOR := {"mode": "color", "color": "#583806", "outDuration": 0.5, "hold": 0.25, "inDuration": 0.75}
const EDGES := {"transitions": {"start": {"next": MIX}, "gate": {"yes": COLOR, "no": {"mode": "none"}}}}

var _failures := 0
var _captures := 0


class Display extends Control:
	var current := {}

	func transition(info: Dictionary) -> void:
		current = info


func _check(ok: bool, label: String) -> void:
	if not ok:
		push_error(label)
		_failures += 1


func _capture() -> Dictionary:
	_captures += 1
	return {"serial": _captures}


func _initialize() -> void:
	var display := Display.new()
	var flow := Flow.new()
	flow.leave_frame(COLOR, {"serial": 7})
	flow.queue(EDGES, "start", "next")
	flow.defer_scene(COLOR)
	_check(not flow.continues_dialogue(), "遇到连线过渡不能沿用对白底板")
	flow.queue(EDGES, "gate", "no")
	_check(flow.continues_dialogue(), "直切覆盖过渡后应允许对白续接")
	_check(not flow.flush(display, false, false, _capture) and display.current.is_empty(), "最后显式直切应取消所有过渡")
	flow.defer_scene(COLOR)
	flow.defer_scene(MIX)
	_check(not flow.continues_dialogue(), "场景过渡不能沿用对白底板")
	_check(not flow.flush(display, false, false, _capture) and display.current.frame.serial == 1, "连续跳转取最后场景的后备过渡")
	flow.tick(display, 0.25)
	var saved := flow.snapshot()
	_check(not flow.flush(display, false, false, _capture) and display.current.opacity == 0.75, "普通换句不提前终止已有叠化")
	flow.tick(display, 0.75)
	_check(display.current.is_empty() and saved.elapsed == 0.25 and saved.frame.serial == 1, "过渡结束后快照保持冻结")
	flow.queue(EDGES, "gate", "yes")
	flow.restore(display, saved)
	_check(display.current.opacity == 0.75 and display.current.frame.serial == 1 and _captures == 1, "读档不采集当前帧")
	_check(not flow.flush(display, false, false, _capture) and display.current.mode == "dissolve", "读档必须清理待处理出口")
	flow.tick(display, 0.0, true)
	_check(display.current.is_empty() and flow.snapshot().frame.is_empty(), "快进移除残影")
	flow.leave_frame(MIX, {"serial": 4})
	flow.defer_scene(COLOR)
	flow.flush(display, false, false, _capture)
	_check(display.current.frame.serial == 4 and _captures == 1, "独立演出使用离开前帧且优先于场景后备")
	flow.leave_frame(MIX, {"serial": 5})
	flow.queue(EDGES, "gate", "yes")
	_check(flow.flush(display, false, false, _capture) and flow.until_reveal() == 0.75, "显式纯色覆盖演出叠化")
	_check(flow.tick(display, 0.625) and display.current.opacity == 1.0 and flow.until_reveal() == 0.125, "纯色停留不提前换景")
	_check(not flow.tick(display, 0.5) and display.current.opacity == 0.5, "一次推进跨越停留并保留淡入余量")
	flow.tick(display, 0.375)
	_check(display.current.is_empty(), "淡入完成后移除遮罩")
	flow.leave_frame(COLOR, {"serial": 3})
	_check(flow.flush(display, true, false, _capture) and flow.snapshot().cover.inDuration == 0.0, "结尾没有下一画面，不等待反向淡入")
	_check(not flow.tick(display, 0.75) and display.current.is_empty() and COLOR.inDuration == 0.75, "结尾不得改写原过渡")
	flow.defer_scene({"mode": "dissolve", "duration": 0.0})
	flow.flush(display, false, false, _capture)
	flow.queue(EDGES, "start", "next")
	flow.flush(display, false, true, _capture)
	_check(display.current.is_empty() and _captures == 1, "零时长和快进不创建画面")
	flow.restore(display)
	display.free()
	print("剧情转场失败数 ", _failures)
	quit(1 if _failures else 0)
