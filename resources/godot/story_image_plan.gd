extends RefCounted

const StageBinding = preload("blueprint_stage.gd")
const Assets = preload("stage_assets.gd")
const MAX_STEPS := 24
const MAX_ACTIONS := 64


static func _append(images: Array[String], identity: String) -> void:
	if not identity.is_empty() and not images.has(identity) and images.size() < Assets.PREFETCH_LIMIT:
		images.append(identity)


static func _collect(book: Dictionary, images: Array[String], actions: Array) -> bool:
	for index in mini(actions.size(), MAX_ACTIONS):
		if images.size() >= Assets.PREFETCH_LIMIT:
			return false
		var action: Dictionary = actions[index]
		match action.kind:
			"background": _append(images, action.assetId)
			"show": _append(images, action.actor.assetId)
			"chapter":
				_append(images, action.get("backgroundId", ""))
				_append(images, action.get("titleImageId", ""))
			"visual":
				if action.content == "image":
					_append(images, action.get("assetId", ""))
			"blueprint":
				var program: Dictionary = book.get("programs", {}).get(action.blueprintId, {})
				_append(images, StageBinding.first_background(program))
				return false
			"linePerformance": return false
	return actions.size() <= MAX_ACTIONS


static func upcoming(book: Dictionary, node_id: String, line_index: int, scene_id: String, follow_edges: bool) -> Array[String]:
	var images: Array[String] = []
	for step in MAX_STEPS:
		if node_id.is_empty() or images.size() >= Assets.PREFETCH_LIMIT:
			break
		var node: Dictionary = book.nodes.get(node_id, {})
		if node.get("kind") not in ["start", "passage", "chapterTitle", "set", "jump"]:
			break
		if node.has("sceneId") and scene_id != node.sceneId:
			scene_id = node.sceneId
			if not _collect(book, images, book.get("scenes", {}).get(scene_id, [])):
				break
		if node.kind == "passage" and line_index < node.lines.size():
			var line: Dictionary = node.lines[line_index]
			if not _collect(book, images, line.actions) or not line.get("silent", false) or line.get("finish", false):
				break
			line_index += 1
			continue
		if node.kind == "chapterTitle" and line_index == 0:
			_collect(book, images, [node.chapter])
		if not follow_edges:
			break
		if node.kind == "jump" and not node.get("transition", {}).is_empty():
			scene_id = ""
		node_id = node.get("target" if node.kind == "jump" else "next", "")
		line_index = 0
	return images
