extends Panel

signal closed
signal requested(action: String)
signal feedback(message: String)
signal replay(node_id: String, calls: Array)

const StageStyle = preload("stage_style.gd")
const StoryState = preload("story_state.gd")
const PanelPage = preload("stage_panel_page.gd")
const Assets = preload("stage_assets.gd")
const FlowMap = preload("stage_flow_map.gd")
const CANVAS := Vector2(1060, 610)

var _page: PanelPage
var _map: FlowMap
var _back: Button
var _body: RichTextLabel
var _current_paragraph := -1
var _progress: Dictionary
var _chart: Dictionary
var _confirm: Callable
var _from_title: bool
var paused := false:
	set(value):
		paused = value
		if _page != null:
			_page.set_reading("", value)
			_map.paused = value
			return
		_back.disabled = value
		_body.mouse_filter = MOUSE_FILTER_IGNORE if value else MOUSE_FILTER_STOP
		_body.get_v_scroll_bar().mouse_filter = MOUSE_FILTER_IGNORE if value else MOUSE_FILTER_STOP


func _init(style: StageStyle, assets: Assets, state: StoryState, book: Dictionary, history: Array, from_title := false) -> void:
	mouse_filter = MOUSE_FILTER_STOP
	mouse_force_pass_scroll_events = false
	var data: Dictionary = book.get("flowchart", {})
	var progress := _exploration(state.reading.progress(), history, book, state.visited_nodes)
	if data.has("page"):
		_progress = progress
		_chart = data
		_confirm = PanelPage.context_for(style).confirm
		_from_title = from_title
		_authored_page(style, assets, data.page, progress)
		return
	size = CANVAS
	_back = Button.new()
	_body = RichTextLabel.new()
	add_theme_stylebox_override("panel", style.surface(Color("131d30"), Color("435069")))
	_back.position = Vector2(904, 24)
	_back.size = Vector2(124, 44)
	_back.text = "返回  Esc"
	_back.mouse_default_cursor_shape = CURSOR_POINTING_HAND
	_back.add_theme_font_override("font", style.system)
	_back.add_theme_font_size_override("font_size", 18)
	_back.add_theme_color_override("font_color", StageStyle.BRIGHT)
	_back.add_theme_stylebox_override("normal", style.box(Color("293750"), 8))
	_back.add_theme_stylebox_override("hover", style.box(Color("354660"), 8, style.accent))
	_back.add_theme_stylebox_override("focus", style.box(Color.TRANSPARENT, 8, StageStyle.MUTED))
	_back.pressed.connect(_close)
	add_child(_back)
	_body.position = Vector2(32, 90)
	_body.size = Vector2(996, 452)
	_body.bbcode_enabled = false
	_body.context_menu_enabled = false
	_body.focus_mode = FOCUS_NONE
	_body.mouse_force_pass_scroll_events = false
	_body.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_body.add_theme_font_override("normal_font", style.system)
	_body.add_theme_font_size_override("normal_font_size", 21)
	_body.add_theme_color_override("default_color", StageStyle.BRIGHT)
	_body.add_theme_constant_override("line_separation", 5)
	add_child(_body)
	var count := _populate(data.get("nodes", []), progress)
	_label(style, "剧情流程图    ·    已探索 %d 个节点" % count, 22, 26, StageStyle.BRIGHT)
	_label(style, "滚轮或 PageUp / PageDown 翻页    ·    仅展示已探索节点之间的剧情连线", 548, 17, StageStyle.MUTED)


func _authored_page(style: StageStyle, assets: Assets, page: Dictionary, progress: Dictionary) -> void:
	size = Vector2(page.width, page.height)
	add_theme_stylebox_override("panel", StyleBoxEmpty.new())
	_page = PanelPage.new(style, assets, page)
	_page.requested.connect(_page_action)
	_page.feedback.connect(feedback.emit)
	for layer: Dictionary in page.layers:
		if layer.kind == "flowchart":
			_map = FlowMap.new(style, assets, _page, layer, progress)
			_map.requested.connect(_page_action)
			_map.selected.connect(_select)
			_page.mount_layer(layer, _map)
		else:
			_page.add_layer(layer, "", true)
	add_child(_page)


func _select(entry: Dictionary, calls: Array) -> void:
	if paused or not is_visible_in_tree():
		return
	var caption: String = entry.name
	if entry.get("inspect", false):
		var status := "当前位置" if entry.id == _progress.active else ("已到达" if _progress.reached.has(entry.id) else "未到达")
		feedback.emit("%s · %s · 仅查看" % [caption, status])
		return
	if _from_title or not _chart.confirmJump:
		replay.emit(entry.id, calls)
		return
	if not _chart.has("confirmation") or not _confirm.is_valid():
		feedback.emit("重玩确认框不可用，已保留当前进度。")
		return
	var prompt: Dictionary = _chart.confirmation.duplicate(true)
	var title := caption if caption.length() <= 20 else caption.left(19) + "…"
	prompt.message = "从「%s」重新开始？未保存的进度会丢失。" % title
	prompt.inputs[prompt.input] = prompt.message
	_confirm.call(prompt, _accept.bind(entry.id, calls))


func _accept(identity: String, calls: Array) -> void:
	if not paused and is_visible_in_tree() and _map.can_select(identity):
		replay.emit(identity, calls)


func _page_action(action: String) -> void:
	if paused or not is_visible_in_tree():
		return
	if action in ["return", "close"]:
		_close()
	elif action.begins_with("sound:"):
		requested.emit(action)


func _label(style: StageStyle, caption: String, top: int, points: int, color: Color) -> void:
	var label := Label.new()
	label.mouse_filter = MOUSE_FILTER_IGNORE
	label.position = Vector2(32, top)
	label.size = Vector2(852, 46)
	label.text = caption
	label.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	label.add_theme_font_override("font", style.system)
	label.add_theme_font_size_override("font_size", points)
	label.add_theme_color_override("font_color", color)
	add_child(label)


static func _exploration(progress: Dictionary, history: Array, book: Dictionary, visited: Dictionary = {}) -> Dictionary:
	var nodes: Array = book.get("flowchart", {}).get("nodes", [])
	var story: Dictionary = book.get("nodes", {})
	var reached := {}
	for identity: String in visited:
		if story.has(identity):
			reached[identity] = true
	var current := ""
	for identity: String in progress:
		var lines: Dictionary = progress[identity]
		for line: Dictionary in story.get(identity, {}).get("lines", []):
			if lines.get(line.id, false):
				reached[identity] = true
				break
	for point: Dictionary in history:
		current = point.get("node", "")
		if story.has(current):
			reached[current] = true
		for frame: Dictionary in point.get("stack", []):
			reached[frame.id] = true
	var explored_scenes := {}
	for identity: String in reached:
		var scene: String = story.get(identity, {}).get("sceneId", "")
		if not scene.is_empty():
			explored_scenes[scene] = true
	var current_scene: String = story.get(current, {}).get("sceneId", "")
	var active := ""
	var scope_size := -1
	for node: Dictionary in nodes:
		for member: Dictionary in node.members:
			var scenes: Array = member.get("scenes", [])
			if current_scene in scenes and (scope_size < 0 or scenes.size() < scope_size):
				active = node.id
				scope_size = scenes.size()
			for scene: String in scenes:
				if explored_scenes.has(scene):
					reached[member.id] = true
					break
	var captions := {}
	for node: Dictionary in nodes:
		if node.has("captionId") and not reached.has(node.captionId):
			continue
		for member: Dictionary in node.members:
			if not reached.has(member.id):
				continue
			if member.id == current:
				active = node.id
			if not captions.has(node.id):
				captions[node.id] = "%02d    %s" % [captions.size() + 1, str(node.name).replace("\n", " ").replace("\r", " ")]
	return {"reached": reached, "active": active, "current": current, "captions": captions}


func _populate(nodes: Array, progress: Dictionary) -> int:
	var captions: Dictionary = progress.captions
	var reached: Dictionary = progress.reached
	if captions.is_empty():
		_body.add_text("还没有可显示的剧情节点。")
	var first := true
	for node: Dictionary in nodes:
		if not captions.has(node.id):
			continue
		if not first:
			_body.add_text("\n\n")
		first = false
		if node.id == progress.active:
			_current_paragraph = _body.get_paragraph_count() - 1
			_body.push_color(Color("95f3df"))
			_body.push_bgcolor(Color("204448"))
			_body.add_text("  当前    " + captions[node.id] + "  ")
			_body.pop()
			_body.pop()
		else:
			_body.add_text(captions[node.id])
		var shown := {}
		_body.push_color(StageStyle.MUTED)
		_body.push_font_size(18)
		for edge: Dictionary in node.next:
			if shown.has(edge.id) or not captions.has(edge.id) or not reached.has(edge.from) or not reached.has(edge.to):
				continue
			shown[edge.id] = true
			_body.add_text("\n        →    " + captions[edge.id])
		_body.pop()
		_body.pop()
	return captions.size()


func _ready() -> void:
	if _page != null:
		return
	if not paused:
		_back.grab_focus.call_deferred()
	if _current_paragraph >= 0:
		_body.scroll_to_paragraph.call_deferred(_current_paragraph)


func layout(area: Vector2) -> void:
	if _page != null:
		StageStyle.place_page(self, area)
		return
	scale = Vector2.ONE * minf(area.x / 1120.0, area.y / 670.0)
	position = ((area - size * scale) * 0.5).round()


func _close() -> void:
	if not paused:
		closed.emit()


func key_pressed(key: Key, page_key := Callable()) -> bool:
	if paused or not is_visible_in_tree():
		return true
	if _page != null:
		if key == KEY_ESCAPE:
			if not (_map.is_visible_in_tree() and _map.key_pressed(key)):
				_close()
			return true
		if _page.shortcut(key) or page_key.is_valid() and page_key.call(key):
			return true
		return _map.is_visible_in_tree() and _map.key_pressed(key)
	var bar := _body.get_v_scroll_bar()
	match key:
		KEY_ESCAPE: _close()
		KEY_PAGEUP, KEY_PAGEDOWN: bar.value += bar.page * (-0.85 if key == KEY_PAGEUP else 0.85)
		KEY_UP, KEY_DOWN: bar.value += -48 if key == KEY_UP else 48
		KEY_HOME: bar.value = 0.0
		KEY_END: bar.value = bar.max_value
		_: return false
	return true
