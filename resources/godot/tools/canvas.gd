extends SceneTree

# 仅随编辑器分发。独立的离屏画布不启动剧情、不派发页面事件。
const StageAssets = preload("res://stage_assets.gd")
const Style = preload("res://stage_style.gd")
const PageInstance = preload("res://ui_page_instance.gd")
const StoryState = preload("res://story_state.gd")

class CanvasPage extends "res://stage_game_page.gd":
	var by_id := {}

	func revise(packet: Dictionary) -> void:
		if by_id.is_empty():
			for item: Dictionary in _items:
				by_id[item.layer.id] = item
		elif not packet.has("scene"):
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
	while _peer.get_status() == StreamPeerTCP.STATUS_CONNECTED:
		await process_frame
		_peer.poll()
		if _peer.get_available_bytes() < 4:
			continue
		var packet: Dictionary = JSON.parse_string(_peer.get_utf8_string())
		if packet.sessionId != _session or packet.revision <= _revision:
			quit(1)
			return
		_revision = int(packet.revision)
		if packet.has("scene"):
			_mount(packet)
		if _page == null or packet.pageId != _page.panel_instance.id:
			quit(1)
			return
		_page.revise(packet)
		# 等待 Control 的最小尺寸与标签自动换行完成，再单次绘制。
		await process_frame
		_surface.render_target_update_mode = SubViewport.UPDATE_ONCE
		RenderingServer.force_draw(false)
		var image := _surface.get_texture().get_image()
		if image == null:
			quit(1)
			return
		if image.get_format() != Image.FORMAT_RGBA8:
			image.convert(Image.FORMAT_RGBA8)
		var pixels := image.get_data()
		_peer.put_utf8_string(JSON.stringify({"sessionId": _session, "pageId": packet.pageId, "revision": _revision,
			"width": image.get_width(), "height": image.get_height(), "mounted": packet.has("scene"),
			"updated": packet.layers.size(), "animated": _page.animated()}))
		if _peer.put_data(pixels) != OK:
			break
	quit()


func _mount(packet: Dictionary) -> void:
	if _page != null:
		_page.free()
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
	data.layers = packet.layers
	if packet.has("layout"):
		data.layout = packet.layout
	_page = CanvasPage.new(style, assets, _surface.size, data, Callable(), false, PageInstance.new(data))
	_page.theme = style
	_surface.add_child(_page)
