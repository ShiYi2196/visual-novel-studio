extends SceneTree

const Stage = preload("res://stage.gd")
const StoryState = preload("res://story_state.gd")

var _folder: String
var _plan: Dictionary
var _commands: Array[String] = []
var _errors: Array[String] = []
var _frames := 0
var _pixels := 0
var _clicks := 0
var _wheels := 0


func _initialize() -> void:
	_run.call_deferred()


func _check(condition: bool, message: String) -> void:
	if not condition and _errors.size() < 12:
		_errors.append(message)
		push_error(message)


func _mouse(point: Vector2, button: MouseButton, shift := false) -> void:
	var motion := InputEventMouseMotion.new()
	motion.position = point
	motion.global_position = point
	motion.shift_pressed = shift
	root.push_input(motion, true)
	for pressed: bool in [true, false]:
		var event := InputEventMouseButton.new()
		event.position = point
		event.global_position = point
		event.button_index = button
		event.pressed = pressed
		event.shift_pressed = shift
		event.factor = 1.0
		root.push_input(event, true)


func _same_color(actual: Color, expected: Color) -> bool:
	var delta := actual - expected
	return Vector3(delta.r, delta.g, delta.b).length() < 0.06


func _check_marker(image: Image, rect: Rect2, label: String) -> void:
	var expected := Rect2i(Vector2i(rect.position.round()), Vector2i(rect.size.round()))
	var center := expected.get_center()
	var actual := Rect2i(center, Vector2i.ONE)
	var bounds := Rect2i(Vector2i.ZERO, image.get_size())
	var color := Color(_plan.markerColor)
	for direction: Vector2i in [Vector2i.LEFT, Vector2i.RIGHT, Vector2i.UP, Vector2i.DOWN]:
		var point := center
		while bounds.has_point(point) and _same_color(image.get_pixelv(point), color):
			actual = actual.merge(Rect2i(point, Vector2i.ONE))
			point += direction
	_check(actual == expected, label + "滚动标记像素边界应为 %s，实测 %s" % [expected, actual])


func _check_pixels(image: Image, frame: Dictionary, screen: Transform2D, label: String) -> void:
	var marker: Dictionary = frame.marker
	_check_marker(image, screen * Rect2(marker.x, marker.y, marker.width, marker.height), label)
	var mismatch := 0
	var first := ""
	for sample: Array in frame.samples:
		var point := Vector2i(screen * Vector2(sample[0], sample[1]))
		var actual := image.get_pixelv(point)
		if not _same_color(actual, Color(sample[2])):
			if mismatch == 0:
				first = "%s 应为 %s，实测 #%s" % [point, sample[2], actual.to_html(false)]
			mismatch += 1
		_pixels += 1
	_check(mismatch == 0, label + "%d 处颜色偏差，首处 %s" % [mismatch, first])


func _check_clicks(frame: Dictionary, screen: Transform2D, label: String) -> void:
	for sample: Array in frame.clicks:
		var point := screen * Vector2(sample[0], sample[1])
		var expected: Array[String] = []
		if sample[2] != "":
			expected.append(sample[2])
		_commands.clear()
		_mouse(point, MOUSE_BUTTON_LEFT)
		_clicks += 1
		_check(_commands == expected, label + "点击 %s 应触发 %s，实际触发 %s" % [point, expected, _commands])
	root.gui_release_focus()


func _window(book: Dictionary, area: Vector2i) -> void:
	root.size = area
	root.content_scale_size = area
	await process_frame
	await process_frame
	var state := StoryState.new()
	state.setup(book)
	var initial := state.snapshot()
	var stage := Stage.new()
	root.add_child(stage)
	stage.setup(book, true)
	stage.bind_hud({}, state, Callable())
	stage.command.connect(func(action: String): _commands.append(action))
	stage.show_title()
	var canvas := Vector2(_plan.width, _plan.height)
	var ratio := minf(area.x / canvas.x, area.y / canvas.y)
	var screen := Transform2D(0.0, Vector2.ONE * ratio, 0.0, (Vector2(area) - canvas * ratio) * 0.5)
	for index in _plan.frames.size():
		var frame: Dictionary = _plan.frames[index]
		var label := "%s 第 %d 帧「%s」" % [area, index + 1, frame.name]
		var before := _errors.size()
		_commands.clear()
		if frame.has("changes"):
			var problem := state.commit_variables(frame.changes)
			_check(problem.is_empty(), label + "参数写入失败，" + problem)
		elif frame.get("restore", false):
			var restored := state.restore(initial)
			_check(restored, label + "变量恢复失败")
		elif frame.has("wheel"):
			var wheel: Dictionary = frame.wheel
			var button := MOUSE_BUTTON_WHEEL_UP if wheel.up else MOUSE_BUTTON_WHEEL_DOWN
			_mouse(screen * Vector2(wheel.x, wheel.y), button, wheel.shift)
			_wheels += 1
		await process_frame
		await RenderingServer.frame_post_draw
		_check(_commands.is_empty(), label + "意外触发按钮 " + str(_commands))
		var image := root.get_texture().get_image()
		_check(image.get_size() == area, label + "窗口实际渲染尺寸为 " + str(image.get_size()))
		if image.get_size() == area:
			_check_pixels(image, frame, screen, label)
			_check_clicks(frame, screen, label)
		if frame.has("shot") or before != _errors.size():
			var filename := "ui-reflow-%d-%s.png" % [area.x, frame.get("shot", "failure-%d" % (index + 1))]
			var saved := image.save_png(_folder.path_join(filename))
			_check(saved == OK, label + "截图保存失败 " + filename)
		_frames += 1
	stage.free()


func _run() -> void:
	var book_path := OS.get_cmdline_user_args()[0].replace("\\", "/")
	_folder = book_path.get_base_dir()
	var book: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(book_path))
	_plan = JSON.parse_string(FileAccess.get_file_as_string(_folder.path_join("reflow.json")))
	_check(book.width == _plan.width and book.height == _plan.height, "标题画布与编辑器尺寸不一致")
	for area: Dictionary in _plan.windows:
		await _window(book, Vector2i(area.width, area.height))
	if _errors.is_empty():
		print("VNS_UI_REFLOW_ACCEPTED %d 种窗口，%d 帧，%d 个像素采样，%d 次鼠标点击，%d 次滚轮输入，动态排布、裁剪、变量恢复与滚动夹紧通过。" % [_plan.windows.size(), _frames, _pixels, _clicks, _wheels])
	quit(0 if _errors.is_empty() else 1)
