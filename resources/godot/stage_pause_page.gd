extends "stage_panel_page.gd"

var _confirmation: Dictionary


func _init(style: StageStyle, assets: Assets, definition: Dictionary) -> void:
	super(style, assets, definition)
	_confirmation = definition.get("confirmation", {})
	for layer: Dictionary in definition.layers:
		add_layer(layer, "", layer.kind == "button")


func _dispatch(action: String) -> void:
	if paused or not is_visible_in_tree():
		return
	match action:
		"return", "close": closed.emit()
		"save", "load": requested.emit("recordMode:" + action)
		"preferences", "voiceSettings", "staff", "chapterSelect": requested.emit(action)
		"mainMenu":
			if _confirmation.is_empty() or not _context.confirm.is_valid():
				feedback.emit("确认页面不可用，已保留当前进度。")
				return
			var prompt := _confirmation.duplicate(true)
			prompt.message = "返回标题将放弃未保存的进度，确定返回吗？"
			prompt.inputs[prompt.input] = prompt.message
			_context.confirm.call(prompt, _return_to_title)


func _return_to_title() -> void:
	if not paused and is_visible_in_tree():
		requested.emit("title")
