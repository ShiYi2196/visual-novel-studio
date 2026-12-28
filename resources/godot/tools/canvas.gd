extends SceneTree

# 仅随编辑器分发。页面和剧情共用离屏视口及帧传输，分别持有各自的运行状态。
const CanvasStory = preload("canvas_story.gd")
const StageAssets = preload("res://stage_assets.gd")
const Style = preload("res://stage_style.gd")
const PageInstance = preload("res://ui_page_instance.gd")
const StoryState = preload("res://story_state.gd")
const SampleList = preload("res://stage_choice.gd")
const SampleRecords = preload("res://stage_record_page.gd")
const SampleAudio = preload("res://stage_audio_record_page.gd")
const StaffPage = preload("res://stage_staff_page.gd")
const FlowMap = preload("res://stage_flow_map.gd")
const FlowCanvas = preload("res://stage_flow_canvas.gd")

class SamplePreferences extends "res://stage_preferences_page.gd":
	func _update_control(item: Dictionary) -> void:
		# 取设计参数和页面输入的快照，沿用播放器对滑条行程、开关和选项值的解释。
		var slot: Dictionary = item.slot
		_display_control(item, slot.value, not slot.disabled and not slot.readOnly and item.bound.get("enabled", true))

class SampleChapters extends "res://stage_chapter_select.gd":
	func _focus_entry(_index: int, _preferred: int) -> void:
		# 画布的选中与焦点由编辑器管理。
		pass

class CanvasPage extends "res://stage_game_page.gd":
	var by_id := {}
	var lists: Array[SampleList] = []
	var display: CanvasStory
	var display_viewport: SubViewport

	func populate(data: Dictionary) -> void:
		for item: Dictionary in _items:
			by_id[item.layer.id] = item
			if item.layer.kind == "staffRoll":
				StaffPage.add_roll(self, item)
		var controls: Dictionary = data.get("controls", {})
		if not controls.is_empty():
			# 控件挂在原图层，保留与普通文字、图片交错的层级和裁切。
			var settings := SamplePreferences.new(_style, _assets, _context._state, {}, null, {
				"width": size.x, "height": size.y, "backgroundOpacity": 0.0, "layers": [],
				"pageId": data.pageId, "inputs": data.inputs, "pageDefaults": data.pageDefaults})
			settings.mouse_filter = MOUSE_FILTER_IGNORE
			for id: String in controls:
				settings._add_control(by_id[id], controls[id])
			add_child(settings)
		for sample: Dictionary in data.get("flows", []):
			_add_flow(by_id[sample.id], sample.graph)
		for sample: Dictionary in data.get("repeats", []) + data.get("collections", []):
			var definition := {"width": size.x, "height": size.y, "layout": data.layout,
				"before": [], "after": [], "list": sample.list, "pageId": data.pageId,
				"inputs": data.inputs, "pageDefaults": data.pageDefaults, "backgroundOpacity": 0.0}
			for record: Dictionary in sample.get("records", []):
				if record.has("thumbnailAssetId"):
					record.thumbnail = _assets.image(record.thumbnailAssetId)
				if record.get("saveSample", false):
					var image := Image.create(160, 90, false, Image.FORMAT_RGBA8)
					image.fill(Color("344453"))
					record.thumbnail = ImageTexture.create_from_image(image)
			var list := _sample_list(definition, sample)
			for index in sample.get("records", []).size():
				if sample.records[index].get("saveSample", false):
					_show_placeholder(list._rows[index])
			add_child(list)
			var next: Dictionary = by_id.get(sample.get("beforeId", ""), {})
			if not next.is_empty():
				move_child(list, next.origin.get_index())
			lists.append(list)

	func _add_flow(item: Dictionary, graph: Dictionary) -> void:
		# 默认设计态展示所有条目。进入节点编辑后，选中、锁定和浏览状态由编辑器管理。
		var reached := {}
		for view: Dictionary in graph.views:
			for entry: Dictionary in view.nodes:
				for identity: String in entry.get("memberIds", [entry.id]):
					reached[identity] = true
				if entry.has("captionId"):
					reached[entry.captionId] = true
		var progress := {"reached": reached, "current": "", "active": ""}
		var tile: Panel = item.node
		tile.clip_contents = true
		if not graph.get("directory", false):
			item.content = FlowMap.new(_style, _assets, self, item.layer.merged({"graph": graph}), progress)
			item.content.size = tile.size
			tile.add_child(item.content)
			return
		var directory := FlowCanvas.new(self, _assets, graph, progress)
		directory.show_view(graph.views[0])
		directory.visible_area = Rect2(Vector2.ZERO, directory.size)
		directory.clip_contents = true
		tile.add_child(directory)
		if graph.has("pagination"):
			_add_pagination(tile, graph.pagination)

	func _add_pagination(tile: Panel, nav: Dictionary) -> void:
		var bar := Control.new()
		bar.position = Vector2(nav.x, nav.y)
		bar.size = Vector2(nav.width, nav.height)
		bar.clip_contents = true
		tile.add_child(bar)
		var pixels := roundi(nav.fontSize)
		if not nav.numbers:
			var label := _label(bar, "上一页    1 / %d    下一页" % int(nav.pages), Rect2(Vector2.ZERO, bar.size), {}, true)
			_label_style(label, {"align": "center", "textColor": nav.textColor}, pixels, "idle")
			return
		var width := clampf(bar.size.x / nav.pages - 8.0, 20.0, 64.0)
		var count := mini(int(nav.pages), ceili(bar.size.x / (width + 8.0)))
		var left := maxf(0.0, (bar.size.x - count * (width + 8.0) + 8.0) * 0.5)
		for index in count:
			var face := Panel.new()
			face.position.x = left + index * (width + 8.0)
			face.size = Vector2(width, bar.size.y)
			face.add_theme_stylebox_override("panel", _image_surface(nav, {}, "selected" if index == 0 else "idle", face.size))
			bar.add_child(face)
			if not nav.get("skin", {}).get("hideText", false):
				var ink: String = nav.selectedColor if index == 0 else nav.textColor
				var number := _label(face, str(index + 1), Rect2(Vector2.ZERO, face.size), {}, true)
				_label_style(number, {"align": "center", "textColor": ink}, pixels, "idle")

	func _sample_list(definition: Dictionary, sample: Dictionary) -> SampleList:
		if not sample.has("row"):
			var options: Array[Button] = []
			for caption: String in sample.get("labels", []):
				var button := Button.new()
				button.text = caption
				options.append(button)
			var list := SampleList.new(_style, _assets, definition, "", options)
			list._local.panel = panel_instance
			list.set_inputs(definition.pageId, definition.inputs)
			for record: Dictionary in sample.get("records", []):
				list.add_record(record)
			return list
		definition.row = sample.row
		if sample.has("chapters"):
			definition.merge(sample.chapters)
			var book := {"chapterSelectPage": definition, "entryId": definition.entryId, "nodes": {}}
			for chapter: Dictionary in definition.entries:
				if chapter.has("nodeId"):
					book.nodes[chapter.nodeId] = {}
			var state := StoryState.new()
			state.setup(book)
			return SampleChapters.new(_style, _assets, state, book, book.entryId, false)
		if sample.row.collection.get("audio", false):
			var audio := SampleAudio.new(_style, _assets, definition)
			audio.show_entries(sample.records, 0, sample.count, sample.favoritesOnly)
			return audio
		var records := SampleRecords.new(_style, _assets, definition)
		records.display(sample.records, 0, sample.count)
		return records

	func _show_placeholder(row: SampleList.RecordRow) -> void:
		for part: Dictionary in row._items:
			if part.layer.get("thumbnail", false):
				var label := row._caption(part.node, {"style": {}}, "存档截图示例", true)
				label.add_theme_font_size_override("font_size", 14)
				label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
				label.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)

	func attach_display(sample: Dictionary) -> String:
		var book: Variant = JSON.parse_string(FileAccess.get_file_as_string(sample.book))
		if not book is Dictionary or book.get("version") != 1 or book.get("release", false) or book.has("quickSave"):
			return "无法读取演出显示的剧情。"
		display_viewport = SubViewport.new()
		display_viewport.disable_3d = true
		display_viewport.render_target_update_mode = SubViewport.UPDATE_ONCE
		add_child(display_viewport)
		display = CanvasStory.new()
		var result := display.sample(display_viewport, book, sample)
		if result.has("error"):
			return result.error
		# 演出显示只承载场景本身，外层页面负责对白、按钮和常驻控件。
		var stage := display._stage
		for layer in stage._frame.get_children():
			if layer != stage._drawing:
				layer.hide()
		var item: Dictionary = by_id[sample.id]
		var picture := TextureRect.new()
		picture.texture = display_viewport.get_texture()
		picture.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
		picture.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_COVERED if sample.fit == "cover" else TextureRect.STRETCH_KEEP_ASPECT_CENTERED
		picture.mouse_filter = Control.MOUSE_FILTER_IGNORE
		item.node.clip_contents = true
		item.node.add_child(picture)
		picture.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
		return ""

	func revise(packet: Dictionary) -> void:
		if not packet.has("scene"):
			if packet.has("layout"):
				_layouts.clear()
				_geometry.clear()
				register_layout(packet.layout)
			for layer: Dictionary in packet.layers:
				var item: Dictionary = by_id[layer.id]
				item.layer = layer
				item.state = ""
				item.surfaces.clear()
				if item.has("label"):
					item.label.text = layer.get("text", "")
		_hovered = ""
		var states: Dictionary = packet.states
		# 重复行的每个按钮实例都沿用设计器中该模板按钮的状态。
		for id: String in _inputs:
			var template: String = _inputs[id].layer.get("templateId", id)
			if states.get(template) == "hover":
				_hovered = id
				break
		_update_bindings()
		for id: String in _faces:
			for item: Dictionary in _faces.get(id, []):
				var owner: Dictionary = _inputs.get(id, {})
				var template: String = owner.get("layer", {}).get("templateId", id)
				if states.has(template):
					_paint(item, states[template])
		for list in lists:
			for row in list._rows:
				for id: String in row._inputs:
					row._refresh(id)
					if states.has(id) and not row._inputs[id].button.disabled:
						for face: Dictionary in row._faces.get(id, []):
							row._paint(face, states[id])

	func animated() -> bool:
		for video in _videos:
			if video.is_visible_in_tree() and video.can_process() and video.is_processing():
				return true
		for spine in _spines:
			if spine.is_visible_in_tree() and spine.can_process() and spine.is_processing():
				return true
		return false


var _peer := StreamPeerTCP.new()
var _surface := SubViewport.new()
var _page: CanvasPage
var _story: CanvasStory
var _book_path := ""
var _book := {}
var _story_assets: StageAssets
var _revision := 0
var _session := ""


func _initialize() -> void:
	root.hide()
	_surface.disable_3d = true
	_surface.render_target_update_mode = SubViewport.UPDATE_DISABLED
	root.add_child(_surface)
	var args := OS.get_cmdline_user_args()
	if _peer.connect_to_host("127.0.0.1", int(args[0])) != OK:
		quit(1)
		return
	_session = args[1]
	call_deferred("_serve")


func _serve() -> void:
	while _peer.get_status() == StreamPeerTCP.STATUS_CONNECTING:
		await process_frame
		_peer.poll()
	if _peer.get_status() != StreamPeerTCP.STATUS_CONNECTED:
		quit(1)
		return
	_peer.set_no_delay(true)
	_peer.put_data(_session.to_utf8_buffer())
	var last_packet := Time.get_ticks_msec()
	while _peer.get_status() == StreamPeerTCP.STATUS_CONNECTED:
		await process_frame
		_peer.poll()
		if _peer.get_available_bytes() < 4:
			if Engine.max_fps != 60 and Time.get_ticks_msec() - last_packet > 500:
				Engine.max_fps = 60
			continue
		last_packet = Time.get_ticks_msec()
		Engine.max_fps = 240
		var packet: Dictionary = JSON.parse_string(_peer.get_utf8_string())
		if packet.sessionId != _session or packet.revision <= _revision:
			quit(1)
			return
		_revision = int(packet.revision)
		var header := {"sessionId": _session, "revision": _revision}
		if packet.get("kind") == "story":
			header.merge(_sample(packet))
			if header.has("error"):
				_peer.put_utf8_string(JSON.stringify(header))
				continue
		else:
			if packet.has("scene"):
				var problem := _mount(packet)
				if not problem.is_empty():
					_unmount()
					header.merge({"pageId": packet.pageId, "error": problem})
					_peer.put_utf8_string(JSON.stringify(header))
					continue
			if _page == null or packet.pageId != _page.panel_instance.id:
				quit(1)
				return
			_page.revise(packet)
			header.merge({"pageId": packet.pageId, "mounted": packet.has("scene"), "updated": packet.layers.size()})
		# 等待 Control 的最小尺寸与标签自动换行完成，再单次绘制。
		await process_frame
		if _page != null:
			header.animated = _page.animated()
		# 文字粒子的字形在首次绘制之后才能取样，再绘制一次得到实际粒子。
		var refresh_display := _page != null and packet.has("sample") and _page.display.rasterizing_text
		if refresh_display or (_story != null and _story.rasterizing_text):
			_surface.render_target_update_mode = SubViewport.UPDATE_ONCE
			RenderingServer.force_draw(false)
			await process_frame
			if refresh_display:
				_page.display_viewport.render_target_update_mode = SubViewport.UPDATE_ONCE
		_surface.render_target_update_mode = SubViewport.UPDATE_ONCE
		RenderingServer.force_draw(false)
		var image := _surface.get_texture().get_image()
		if image == null:
			quit(1)
			return
		if image.get_format() != Image.FORMAT_RGBA8:
			image.convert(Image.FORMAT_RGBA8)
		var pixels := image.get_data()
		header.width = image.get_width()
		header.height = image.get_height()
		_peer.put_utf8_string(JSON.stringify(header, "", false, true))
		if _peer.put_data(pixels) != OK:
			break
	quit()


func _unmount() -> void:
	if _page != null:
		if _page.display != null:
			_page.display.dispose()
		_page.free()
		_page = null
		_surface.transparent_bg = false
	if _story != null:
		_story.dispose()
		_story = null


func _sample(packet: Dictionary) -> Dictionary:
	var header := {"kind": "story", "targetId": packet.targetId, "time": packet.time, "mounted": packet.book != _book_path}
	if packet.has("lineId"):
		header.lineId = packet.lineId
	if _story != null and _story.can_advance(packet):
		header.merge(_story.advance_to(packet), true)
		return header
	_unmount()
	if packet.book != _book_path:
		var data: Variant = JSON.parse_string(FileAccess.get_file_as_string(packet.book))
		if not data is Dictionary or data.get("version") != 1 or data.get("release", false) or data.has("quickSave"):
			header.error = "无法读取本次设计画布的剧情。"
			return header
		_book_path = packet.book
		_book = data
		# 回拖仍然重建剧情与时间轴，同一本书复用字形、立绘和媒体解码缓存。
		_story_assets = StageAssets.new(data.get("assets", {}), data.get("stageText", {}), data.get("pageSpines", []))
	_story = CanvasStory.new()
	header.merge(_story.sample(_surface, _book, packet, _story_assets), true)
	return header


func _mount(packet: Dictionary) -> String:
	_unmount()
	_book_path = ""
	_book = {}
	_story_assets = null
	var scene: Dictionary = packet.scene
	_surface.size = Vector2i(scene.width, scene.height)
	var assets := StageAssets.new(packet.assets, {}, packet.get("pageSpines", []))
	var style := Style.new(scene.ui, assets)
	style.resize(_surface.size, 1.0)
	var context := CanvasPage.context_for(style)
	context.configure(scene)
	var state := StoryState.new()
	state.setup(scene.merged({"assets": packet.assets}))
	context.bind_state(state, Callable())
	var data: Dictionary = scene.page
	_surface.transparent_bg = data.opening.presentation == "overlay"
	data.layers = packet.layers
	if packet.has("layout"):
		data.layout = packet.layout
	_page = CanvasPage.new(style, assets, _surface.size, data, Callable(), false, PageInstance.new(data))
	_page.theme = style
	_page.populate(data)
	_surface.add_child(_page)
	return _page.attach_display(packet.sample) if packet.has("sample") else ""
