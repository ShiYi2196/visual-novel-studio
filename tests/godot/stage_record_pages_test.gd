extends SceneTree

const Assets = preload("res://stage_assets.gd")
const StageStyle = preload("res://stage_style.gd")
const History = preload("res://stage_history.gd")
const Gallery = preload("res://stage_gallery.gd")
const StoryState = preload("res://story_state.gd")
const StorySlots = preload("res://story_slots.gd")

var _failures := 0


class RecordPageAssets extends Assets:
	var textures: Dictionary = {}

	func _init() -> void:
		super({})
		for identity in ["open", "hidden", "secret", "cover", "lock"]:
			var texture := GradientTexture1D.new()
			texture.gradient = Gradient.new()
			textures[identity] = texture

	func image(asset_id: String) -> Texture2D:
		return textures.get(asset_id) as Texture2D


func _initialize() -> void:
	_run.call_deferred()


func _check(valid: bool, message: String) -> void:
	if not valid:
		push_error(message)
		_failures += 1


func _history_records() -> void:
	var long_text := ""
	for _index in 4096:
		long_text += "长"
	var lines := [
		{"speaker": "旁白", "text": "较早的一句"},
		{"speaker": " 阿\n澄 ", "text": long_text},
		{"speaker": "", "text": "最后一句"},
	]
	var records := History.records_for(lines, 2)
	_check(records.size() == 2 and records[0].values.historyDialogue == long_text, "回顾 limit 未保留末尾长文本")
	_check(records[0].values.historySpeaker == "阿 澄" and records[0].values.historyHasSpeaker, "回顾说话人没有规范化")
	_check(records[1].values.historySpeaker.is_empty() and not records[1].values.historyHasSpeaker, "回顾旁白标记错误")
	_check(not records[0].enabled and records[0].thumbnail == null, "回顾行不应触发收藏缩略图或行操作")


func _gallery_rows() -> void:
	var state := StoryState.new()
	state.unlocked_assets = {"open": true}
	var groups := [
		{"name": "含锁变体", "thumbnailAssetId": "hidden", "variants": [{"id": "hidden"}, {"id": "open"}]},
		{"name": "秘密分组", "thumbnailAssetId": "secret", "variants": [{"id": "secret"}]},
		{"name": "独立封面", "thumbnailAssetId": "cover", "variants": [{"id": "open"}]},
	]
	var rows: Array = state.gallery_rows(groups, func(_condition: Dictionary) -> bool: return false)
	_check(rows[0].thumbnailAssetId == "open", "锁定变体封面未回退至首张已解锁图片")
	_check(rows[1].thumbnailAssetId.is_empty() and rows[1].images.is_empty()
		and rows[1].name == "未解锁" and not rows[1].has("allImageIds")
		and not rows[1].name.contains("秘密"), "全锁定分组泄露了名称、缩略图或变体身份")
	_check(rows[2].thumbnailAssetId == "cover", "独立分组封面没有保留")
	var assets := RecordPageAssets.new()
	var style := StageStyle.new({}, assets)
	style.resize(Vector2(1280, 720), 1.0)
	var gallery := Gallery.new(style, assets, rows, {"pageSize": 2, "lockedAssetId": "lock",
		"gallery": {"fit": "cover", "endAction": "loop", "showControls": false}})
	var records: Array = gallery._records()
	_check(gallery.page_count == 2 and gallery.page_index == 0, "收藏页码或 pageSize 计算错误")
	_check(records[0].thumbnail == assets.image("open"), "收藏锁定封面仍显示了锁定变体")
	_check(records[1].thumbnail == assets.image("lock") and records[1].name == "未解锁"
		and records[1].values.galleryTitle == "未解锁" and records[1].values.galleryVariantCount == 0,
		"锁定分组暴露了名称、缩略图或变体数量")
	_check(records.size() == 2, "收藏加载了当前页以外的缩略图")
	gallery._page = 1
	_check(gallery._records()[0].thumbnail == assets.image("cover"), "独立收藏封面没有显示")
	_check(gallery._detail_fit() == TextureRect.STRETCH_KEEP_ASPECT_COVERED
		and gallery._gallery_setting("endAction", "galleryEndAction", "close") == "loop"
		and not gallery._gallery_setting("showControls", "galleryShowControls", true), "收藏详情设置未从统一 definition 读取")
	gallery.free()


func _slot_pages() -> void:
	var slots := StorySlots.new()
	slots.setup({"recordPages": {"save": {"pageSize": 4, "slotPageCount": 3.0}}})
	_check(slots.page_count("load") == 3 and slots.page_count("") == 3, "默认读档页没有覆盖十二个槽位")
	var last := slots.entries("", 2)
	_check(last.size() == 3 and last[0].slot == 0 and last[1].slot == 11 and last[2].slot == 12, "默认读取页末页缺少快存或手动档")
	_check(slots.includes_slot("", 2, 12) and not slots.includes_slot("", 1, 12) and not slots.includes_slot("", 2, 13), "存档页界限校验错误")
	slots.setup({"recordPages": {"load": {"pageSize": 2, "slotPageCount": 1.0}}})
	_check(slots.page_count("load") == 3 and slots.entries("load", 2).front().slot == 5, "自定义读取页遗漏默认保存槽位")


func _run() -> void:
	_slot_pages()
	_history_records()
	_gallery_rows()
	print("回顾与收藏适配失败数 %d" % _failures)
	quit(0 if _failures == 0 else 1)
