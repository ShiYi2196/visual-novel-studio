extends SceneTree

const Assets = preload("res://stage_assets.gd")
const ImagePlan = preload("res://story_image_plan.gd")
const World = preload("res://stage_world.gd")

var _failures := 0


class MeasuredAssets extends Assets:
	var loads: Array[String] = []

	func _init() -> void:
		super({})

	func image(asset_id: String) -> Texture2D:
		loads.append(asset_id)
		if asset_id == "missing":
			return null
		var texture := PlaceholderTexture2D.new()
		match asset_id:
			"oversized": texture.size = Vector2(4096, 4096)
			"large", "second": texture.size = Vector2(2048, 2048)
			_: texture.size = Vector2(64, 120)
		return texture


class MeasuredWorld extends World:
	var updates: Array[String] = []
	var sorts := 0

	func _init(assets: Assets) -> void:
		super(Vector2(960, 540), assets)

	func _update_actor(scene: Dictionary, identifier: String, missing: Array[String]) -> bool:
		updates.append(identifier)
		return super(scene, identifier, missing)

	func _sort_cast() -> void:
		sorts += 1
		super()


func _check(ok: bool, message: String) -> void:
	if not ok:
		_failures += 1
		push_error(message)


func _cache() -> void:
	var assets := MeasuredAssets.new()
	for index in Assets.PORTRAIT_CACHE_LIMIT:
		assets.portrait(str(index))
	var retained := assets.portrait("0")
	assets.portrait("new")
	_check(assets.portrait("0") == retained and not assets._portraits.has("1"), "近期使用的立绘没有优先保留")
	_check(assets._portraits.size() == Assets.PORTRAIT_CACHE_LIMIT, "立绘保留数量超限")
	assets.portrait("large")
	assets.portrait("second")
	_check(assets._portrait_pixels == Assets.PORTRAIT_PIXEL_LIMIT and assets._portraits.size() == 2, "像素上限未正确淘汰小图")
	assets.portrait("oversized")
	_check(not assets._portraits.has("oversized") and assets._portraits.has("large"), "单张超限立绘错误清空其他缓存")
	assets.portrait("small")
	_check(assets._portrait_pixels == 2048 * 2048 + 64 * 120 and not assets._portraits.has("large"), "大图淘汰后像素预算错误")
	_check(assets.portrait("missing") == null and not assets._portraits.has("missing"), "读取失败的立绘不应缓存")
	_check(MeasuredAssets.new().portrait("0") != retained, "不同作品复用了同名立绘")


func _refresh() -> void:
	var assets := MeasuredAssets.new()
	var world := MeasuredWorld.new(assets)
	root.add_child(world)
	var scene := {"background": "street", "camera": {"x": 0.0, "y": 0.0, "rotation": 0.0, "zoom": 1.0},
		"actors": {}, "departing": {}, "shake": Vector2.ZERO}
	for index in 12:
		scene.actors[str(index)] = {"x": 0.1 + index / 16.0, "y": 1.0, "rotation": 0.0, "scale": 1.0,
			"opacity": 1.0, "layer": index, "assetId": "actor_" + str(index)}
	_check(world.present(scene).is_empty() and world.updates.size() == 12 and world.sorts == 1, "首次挂载角色异常")
	world.updates.clear()
	world.sorts = 0
	assets.loads.clear()
	for index in 60:
		scene.camera.x = (index + 1) / 120.0
		world.present(scene, {"kind": "camera"})
	var camera_updates := world.updates.size()
	_check(world.position.x == 480 and camera_updates == 0 and assets.loads.is_empty() and world.sorts == 0,
		"仅移动镜头时重新应用立绘、读取素材或重排图层")
	var actor: Dictionary = scene.actors["3"]
	actor.assetId = "new_face"
	world.present(scene, {"kind": "show", "id": "3"})
	_check(world.updates == ["3"] and assets.loads == ["new_face"] and world.sorts == 0, "只换一人表情时刷新了其他角色或背景")
	world.updates.clear()
	assets.loads.clear()
	actor.layer = 50
	scene.actors["1"].x = 0.75
	scene.actors.erase("8")
	world.present(scene, {"kind": "cast", "ids": ["1", "3", "8"]})
	_check(world.updates == ["1", "3", "8"] and world.sorts == 1 and world._portraits["3"].get_index() == 10,
		"多人更新丢失了改层或退场")
	_check(not world._portraits.has("8") and world._portraits["1"]._front.position.x == 688 and assets.loads.is_empty(),
		"已绑定的纹理被重新读取或位置没有更新")
	scene.actors["8"] = actor.merged({"assetId": "actor_8", "layer": 8}, true)
	world.present(scene, {"kind": "show", "id": "8"})
	_check(world._portraits.size() == 12, "重新入场后角色数不符")
	world.updates.clear()
	assets.loads.clear()
	world.sorts = 0
	for index in 60:
		actor.assetId = "other_face" if index % 2 == 0 else "new_face"
		world.present(scene, {"kind": "show", "id": "3"})
	_check(assets.loads == ["other_face"] and world.updates.size() == 60 and world.sorts == 0, "反复切换表情未命中立绘缓存")
	print("12 人舞台，60 次镜头更新重绑 %d 人，60 次表情切换更新 %d 人次，新增取图 %d 次，重排 %d 次" % [camera_updates, world.updates.size(), assets.loads.size(), world.sorts])
	world.free()


func _planning() -> void:
	var backdrop := {"kind": "background", "assetId": "rain"}
	var pose := {"kind": "show", "actor": {"assetId": "guest"}}
	var image := {"kind": "visual", "content": "image", "assetId": "letter"}
	var argument := {"kind": "const", "value": "courtyard"}
	var program := {"entries": [{"blockId": "entry"}], "blocks": [
		{"id": "entry", "statements": [{"kind": "checkpoint"}, {"kind": "jump", "target": "show"}]},
		{"id": "show", "statements": [{"kind": "effect", "effectId": "showBackground", "args": [argument]}]}]}
	var book := {"scenes": {"port": [backdrop]}, "programs": {"rain_scene": program}, "nodes": {
		"intro": {"kind": "passage", "lines": [{"actions": [pose, pose]}, {"actions": [image]}], "next": "set"},
		"set": {"kind": "set", "variableId": "trust", "operation": "add", "value": 1, "next": "jump"},
		"jump": {"kind": "jump", "target": "shore", "transition": {"mode": "color"}},
		"shore": {"kind": "passage", "sceneId": "port", "lines": [{"silent": true, "actions": [pose]}, {"actions": [image]}]},
		"rain": {"kind": "passage", "lines": [{"silent": true, "actions": [{"kind": "blueprint", "blueprintId": "rain_scene"}]}, {"actions": [pose]}]},
		"again": {"kind": "jump", "target": "again"}}}
	var original := book.duplicate(true)
	_check(ImagePlan.upcoming(book, "intro", 0, "", true) == ["guest"], "没有按首句去重并停止")
	_check(ImagePlan.upcoming(book, "intro", 1, "", true) == ["letter"], "预读遗漏下一句的图片道具")
	_check(ImagePlan.upcoming(book, "intro", 2, "port", false).is_empty(), "预读越过受限的调用边界")
	_check(ImagePlan.upcoming(book, "intro", 2, "port", true) == ["rain", "guest", "letter"], "跳转重入没有按顺序收集场景和无对白演出")
	_check(ImagePlan.upcoming(book, "shore", 0, "port", true) == ["guest", "letter"], "同一场景重复读取进场背景")
	_check(ImagePlan.upcoming(book, "again", 0, "", true).is_empty(), "循环路线没有安全停止")
	_check(ImagePlan.upcoming(book, "rain", 0, "", true) == ["courtyard"], "没有识别蓝图开头的固定背景")
	_check(book == original, "预读改变了运行包")
	argument.kind = "parameter"
	_check(ImagePlan.upcoming(book, "rain", 0, "", true).is_empty(), "预读猜测了动态图片或蓝图之后的路线")
	argument.kind = "const"
	program.blocks[0].statements[1].kind = "branch"
	_check(ImagePlan.upcoming(book, "rain", 0, "", true).is_empty(), "预读越过了蓝图内部判断")
	for kind in ["choice", "interaction", "condition", "gamePage", "call"]:
		book.nodes["set"].kind = kind
		_check(ImagePlan.upcoming(book, "intro", 2, "", true).is_empty(), "不应猜测后续路线：" + kind)


func _drain(assets: Assets) -> void:
	for frame in 180:
		if not assets.advance_images():
			return
		await process_frame
	_check(false, "后台预读超时")


func _images() -> void:
	var path := OS.get_cmdline_user_args()[0]
	var entries := {}
	for identity in ["first", "second", "third", "fourth", "tiny", "large", "full", "late"]:
		entries[identity] = {"kind": "image", "path": path, "imagePixels": 4}
	entries.tiny.imagePixels = 1
	entries.full.imagePixels = Assets.PREFETCH_PIXELS
	entries.large.imagePixels = Assets.PREFETCH_PIXELS + 1
	entries.unknown = {"kind": "image", "path": path}
	entries.missing = {"kind": "image", "path": path + ".missing", "imagePixels": 4}
	var assets := Assets.new(entries)
	_check(not assets.prepare_images(["large", "unknown", "absent"]), "缺少尺寸或超预算的图片不应排队")
	assets.prepare_images(["first", "first", "second", "third", "fourth"])
	_check(assets._task == -1 and assets._pending.size() == 3 and not assets._pending.has("fourth"), "预读计划没有去重、延迟或限制数量")
	await _drain(assets)
	var prepared: Texture2D = assets._prepared.get("first")
	_check(prepared != null and assets._prepared.size() == 3 and assets.resident_image("first") == null, "预读没有准备好三张独立的图片")
	_check(not assets.prepare_images(["first"]) and assets._prepared.size() == 1, "更新预读计划没有淘汰过期图片")
	_check(assets.portrait("first") == prepared and assets._prepared.is_empty(), "立绘没有直接使用预读纹理")
	_check(not assets.prepare_images(["first"]) and assets._prepared.get("first") == prepared, "没有直接保留即将再用的已显示图片")
	assets.prepare_images(["full", "second"])
	_check(assets._pending.keys() == ["full"], "超出像素预算的图片进入预读队列")
	assets.advance_images()
	assets.prepare_images(["missing", "tiny", "second"])
	await _drain(assets)
	_check(assets._prepared.keys() == ["second"], "已过期、缺文件或尺寸不符的结果进入了纹理缓存")
	_check(assets.image("tiny") != null, "预读失败影响了正式显示")
	assets.prepare_images(["late"])
	assets.advance_images()
	var requested := assets.image("late")
	await _drain(assets)
	_check(requested != null and assets.image("late") == requested and assets._prepared.is_empty(), "快速推进后后台任务覆盖了已显示图片")
	assets.prepare_images(["third"])
	assets.advance_images()
	assets.stop_images()
	_check(assets._task == -1 and assets._decode == null and assets._prepared.is_empty() and assets._pending.is_empty(), "舞台关闭残留预读资源")


func _initialize() -> void:
	_run.call_deferred()


func _run() -> void:
	_cache()
	_refresh()
	_planning()
	await _images()
	print("舞台刷新失败数 %d" % _failures)
	quit(1 if _failures else 0)
