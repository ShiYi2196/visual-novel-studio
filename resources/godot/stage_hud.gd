extends "stage_page.gd"

var missing: Array[String] = []


func _init(style: StageStyle, assets: Assets, data: Dictionary) -> void:
	super(style, assets, data)
	_on_hud = true
	_paused = true
	for layer: Dictionary in data.layers:
		var asset_id: String = layer.get("assetId", "")
		if layer.kind not in ["spine", "video"] and not asset_id.is_empty() and assets.image(asset_id) == null and asset_id not in missing:
			missing.append(asset_id)
		add_layer(layer)


func _dispatch(action: String) -> void:
	match action:
		"rollback": requested.emit("back")
		"save", "load": requested.emit("recordMode:" + action)
		"pause": requested.emit("pauseMenu")
		_: requested.emit(action)
