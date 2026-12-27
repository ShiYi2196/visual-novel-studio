extends RefCounted

const StageCues = preload("stage_cues.gd")

var cues := StageCues.new()
var active := false
var holding := false
var timed_text := false
var timed_voice := false
var text_shown := false
var voice_started := false
var paused_call: RefCounted


func begin(line: Dictionary = {}) -> void:
	paused_call = null
	active = false
	holding = false
	timed_text = false
	timed_voice = false
	text_shown = false
	voice_started = false
	cues.cancel("")
	for step: Dictionary in line.get("actions", []):
		if step.kind != "linePerformance":
			continue
		active = true
		for cue: Dictionary in step.cues:
			match cue.action.kind:
				"lineText": timed_text = true
				"lineVoice": timed_voice = true


func snapshot() -> Dictionary:
	var saved := cues.snapshot()
	for index in saved.queue.size():
		var item: Dictionary = saved.queue[index]
		var action: Dictionary = item.action
		if action.kind == "cueResume" and action.has("task"):
			var data := {"kind": "cueResume", "source": action.source, "machine": action.task.machine.timed_checkpoint()}
			saved.queue[index] = item.merged({"action": data}, true)
	return {"text": text_shown, "voice": voice_started, "cues": saved}


func restore(line: Dictionary, state: Dictionary) -> void:
	begin(line)
	text_shown = state.text
	voice_started = state.voice
	cues.restore(state.cues)
