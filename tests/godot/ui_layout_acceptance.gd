extends SceneTree

const Stage = preload("res://stage.gd")
const Page = preload("res://stage_page.gd")

var _stage: Stage
var _data: Dictionary
var _folder: String
var _errors: Array[String] = []
var _actions := 0
var _pixels := 0
var _clicks := 0
var _drags := 0


func _initialize() -> void:
	_run.call_deferred()


func _check(condition: bool, message: String) -> void:
	if not condition and _errors.size() < 10:
		_errors.append(message)
		push_error(message)


func _press(point: Vector2, down: bool) -> void:
	var motion := InputEventMouseMotion.new()
	motion.position = point
	motion.global_position = point
	motion.button_mask = 0 if down else MOUSE_BUTTON_MASK_LEFT
	root.push_input(motion, true)
	var event := InputEventMouseButton.new()
	event.position = point
	event.global_position = point
	event.button_index = MOUSE_BUTTON_LEFT
	event.pressed = down
	root.push_input(event, true)


func _compare(area: Vector2i, index: int, frame: Dictionary) -> void:
	var context := Page.context_for(_stage._style)
	context.variables = frame.variables
	context.changed.emit("")
	await process_frame
	await RenderingServer.frame_post_draw
	var page := _stage._game_menu._title
	var image := root.get_texture().get_image()
	var ratio := minf(float(area.x) / _data.width, float(area.y) / _data.height)
	var origin := (Vector2(area) - Vector2(_data.width, _data.height) * ratio) * 0.5
	var label := "%s 第 %d 帧 " % [area, index + 1]
	_check(image.get_size() == area, label + "实际渲染尺寸不符")
	_check(page.get_global_transform().origin.distance_to(origin) < 0.01, label + "画布没有居中")
	_check(page.get_global_transform().is_equal_approx(_stage._drawing.get_global_transform()), label + "页面与舞台变换不一致")
	if index == 1:
		_check(image.save_png(_folder.path_join("ui-layout-%d.png" % area.x)) == OK, "画面保存失败")
	var colors: Array[Color] = []
	for target in _data.ids.size():
		var id: String = _data.ids[target]
		colors.append(Color(_data.colors[id]))
		var item: Dictionary = page._inputs[id]
		_check(item.button.is_visible_in_tree() == frame.visible[target] and item.button.disabled != frame.visible[target], label + id + " 显隐与可操作性不符")
	var mismatch := 0
	var hit_errors := 0
	for sample: Array in frame.samples:
		var point := origin + Vector2(sample[0], sample[1]) * ratio
		var expected := int(sample[2])
		var color := image.get_pixelv(Vector2i(point))
		var actual := -1
		for target in colors.size():
			var delta := color - colors[target]
			if Vector3(delta.r, delta.g, delta.b).length() < 0.07:
				actual = target
		if actual != expected:
			mismatch += 1
		if page.content_contains(_data.ids, point) != (expected != -1):
			hit_errors += 1
		_pixels += 1
	_check(mismatch == 0 and hit_errors == 0, label + "画面偏差 %d 处，确认框命中偏差 %d 处" % [mismatch, hit_errors])
	for sample: Array in frame.clicks:
		var point := origin + Vector2(sample[0], sample[1]) * ratio
		var before := _actions
		_press(point, true)
		_press(point, false)
		_clicks += 1
		_check(_actions == before + int(sample[2] >= 0), label + "实际点击不符 " + str(sample))
	for drag: Dictionary in frame.drags:
		var before := _actions
		_press(origin + Vector2(drag.start[0], drag.start[1]) * ratio, true)
		_press(origin + Vector2(drag.end[0], drag.end[1]) * ratio, false)
		_drags += 1
		_check(_actions == before, label + "在裁剪区外松开仍触发按钮 " + str(drag))
	var previous := _actions
	_check(page.shortcut(KEY_J) == frame.visible[0] and _actions == previous + int(frame.visible[0]), label + "快捷键仍在触发隐藏按钮或没有恢复")


func _run() -> void:
	_folder = OS.get_cmdline_user_args()[0].replace("\\", "/").get_base_dir()
	_data = JSON.parse_string(FileAccess.get_file_as_string(_folder.path_join("layout.json")))
	_stage = Stage.new()
	root.add_child(_stage)
	_stage.setup(_data, true)
	_stage.show_title()
	_stage.command.connect(func(action: String):
		if action == "start":
			_actions += 1)
	for area: Vector2i in [Vector2i(960, 540), Vector2i(800, 600), Vector2i(736, 360)]:
		root.size = area
		root.content_scale_size = area
		await process_frame
		await process_frame
		for index in _data.frames.size():
			await _compare(area, index, _data.frames[index])
	_stage.free()
	if _errors.is_empty():
		print("VNS_UI_LAYOUT_ACCEPTED 3 种窗口，15 帧，%d 个画面与命中采样，%d 次鼠标点击，%d 次拖出取消" % [_pixels, _clicks, _drags])
	quit(0 if _errors.is_empty() else 1)
