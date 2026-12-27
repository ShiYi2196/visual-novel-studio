extends RefCounted

signal automatic_thumbnail_ready(revision: String, image: Image)

const QuickSave = preload("quick_save.gd")
const AUTOMATIC := QuickSave.AUTOMATIC
const COUNT := 5
const MAX_PAGE_SIZE := 24
const MAX_PAGES := 10000

var notice := ""
var quick := QuickSave.new()
var quick_history: Array = []
var _book: Dictionary
var _memory_files: Dictionary[int, QuickSave] = {}


static func has_pages(book: Dictionary) -> bool:
	var pages: Dictionary = book.get("recordPages", {})
	return not pages.get("save", {}).is_empty() or not pages.get("load", {}).is_empty()


func setup(book: Dictionary) -> void:
	_book = book
	quick_history = quick.open(book)
	_memory_files.clear()
	notice = quick.notice


func page_size(mode: String) -> int:
	if mode.is_empty():
		return COUNT
	var definition: Dictionary = _book.get("recordPages", {}).get(mode, {})
	var per_page: Variant = definition.get("pageSize")
	return COUNT if per_page == null else clampi(int(per_page), 1, MAX_PAGE_SIZE)


func page_count(mode: String) -> int:
	return ceili(float(_slot_capacity(mode)) / page_size(mode))


func _slot_capacity(mode: String) -> int:
	var writable := _configured_capacity("save")
	if mode == "save":
		return writable
	return maxi(writable, COUNT if mode.is_empty() else _configured_capacity("load"))


func _configured_capacity(mode: String) -> int:
	var definition: Dictionary = _book.get("recordPages", {}).get(mode, {})
	var configured_pages: Variant = definition.get("slotPageCount")
	if (configured_pages is float or configured_pages is int) and configured_pages >= 1 and configured_pages == int(configured_pages):
		return mini(int(configured_pages), MAX_PAGES) * page_size(mode)
	return maxi(COUNT, page_size(mode))


func has_automatic(mode: String) -> bool:
	return mode in ["save", "load"] and _book.get("recordPages", {}).get(mode, {}).get("fixedAutoSlot", false)


func includes_slot(mode: String, page_index: int, slot: int) -> bool:
	if slot == AUTOMATIC:
		return has_automatic(mode) and page_index >= 0 and page_index < page_count(mode)
	return slot > 0 and slot <= _slot_capacity(mode) and floori(float(slot - 1) / page_size(mode)) == page_index


func can_delete(mode: String, page_index: int, slot: int) -> bool:
	if mode not in ["save", "load"] or slot <= 0 or not includes_slot(mode, page_index, slot):
		return false
	var page: Dictionary = _book.get("recordPages", {}).get(mode, {})
	var collection: Dictionary = page.get("row", {}).get("collection", {})
	return collection.get("kind") == "saveSlots" and collection.get("mode") == mode and is_same(collection.get("showDelete"), true) \
		and collection.get("deleteButton") is Dictionary and collection.get("deleteConfirmation") is Dictionary


func delete_manual(mode: String, page_index: int, slot: int, expected: String) -> bool:
	if not can_delete(mode, page_index, slot) or expected.is_empty():
		notice = "此位置不能删除存档"
		return false
	var file := _file(slot)
	var deleted := file.delete_manual(expected)
	if deleted:
		_memory_files.erase(slot)
	notice = file.notice
	return deleted


func page_definition(mode: String, page_index: int) -> Dictionary:
	var page: Dictionary = _book.get("recordPages", {}).get(mode, {})
	return page.merged({"mode": mode, "pageIndex": page_index, "pageCount": page_count(mode),
		"pageSize": page_size(mode), "custom": not page.is_empty(), "canLoadQuick": not quick_history.is_empty()}, true)


func _file(slot: int) -> QuickSave:
	if slot == 0:
		return quick
	if _memory_files.has(slot):
		return _memory_files[slot]
	var file := QuickSave.new()
	file.setup(_book, slot)
	return file


func read(slot: int) -> Array:
	notice = ""
	if slot == AUTOMATIC:
		if not (has_automatic("save") or has_automatic("load")):
			return []
	elif slot < 0 or slot > _slot_capacity("load"):
		return []
	return _read(slot, _file(slot))


func _read(slot: int, file: QuickSave) -> Array:
	var history := file.read()
	if slot == 0:
		quick_history = history
		notice = file.notice
	else:
		notice = file.notice.replace("快存", "自动存档" if slot == AUTOMATIC else "存档")
	return history


func save_automatic(history: Array) -> Callable:
	var file := _file(AUTOMATIC)
	if not file.save(history):
		notice = file.notice.replace("快存", "自动存档")
		return Callable()
	if file.temporary():
		_memory_files[AUTOMATIC] = file
	notice = ""
	return _finish_automatic.bind(file, file.revision)


func _finish_automatic(image: Image, file: QuickSave, revision: String) -> void:
	if file.finish_thumbnail(image, revision):
		automatic_thumbnail_ready.emit(revision, image)


func write(slot: int, history: Array, thumbnail: Image = null) -> bool:
	if slot < 0 or slot > _slot_capacity("save"):
		notice = "存档位置无效"
		return false
	var file := _file(slot)
	var saved := file.save(history, thumbnail if slot > 0 else null)
	if slot == 0:
		notice = file.notice
		if saved:
			quick_history = history.duplicate()
	elif saved:
		notice = "已保存到存档 %02d" % slot
		if file.temporary():
			_memory_files[slot] = file
			notice += " · 仅本次试玩有效"
	else:
		notice = file.notice.replace("快存", "存档")
	return saved


func current(entry: Dictionary) -> bool:
	var file := _file(entry.slot)
	file.read()
	return file.revision == entry.revision


func _entry(slot: int, with_thumbnail: bool) -> Dictionary:
	var file := _file(slot)
	var history := _read(slot, file)
	var entry := {"slot": slot, "available": not history.is_empty(), "summary": "暂无存档", "time": "",
		"revision": file.revision, "writable": file.writable(), "thumbnail": null}
	if history.is_empty():
		if not notice.is_empty():
			entry.summary = notice
			entry.unreadable = true
		return entry
	var point: Dictionary = history.back()
	entry.time = point.get("savedAt", "")
	entry.chapter = _book.get("saveChapters", {}).get(point.get("sceneId", ""), "")
	if point.has("bookmark"):
		entry.bookmark = point.bookmark
	if with_thumbnail:
		entry.thumbnail = file.thumbnail_texture()
	match point.waiting:
		"choice": entry.summary = _book.nodes[point.node].get("prompt", "")
		"interaction": entry.summary = "画面互动"
		"exploration": entry.summary = "自由探索 · " + str(_book.nodes[point.node].get("name", "场景"))
		"gamePage":
			var call: Dictionary = _book.get("pageCalls", {}).get(point.get("pageCall", {}).get("key", ""), {})
			entry.summary = call.get("name", _book.nodes[point.node].get("name", "游戏页面"))
		_: entry.summary = str(point.line.get("text", "")).replace("\n", " ").strip_edges()
	if entry.summary.is_empty():
		entry.summary = "剧情选择" if point.waiting == "choice" else "剧情演出"
	return entry


func _row(slot: int, mode: String, page_index: int, read_only: bool) -> Dictionary:
	var entry := _entry(slot, true)
	var automatic := slot == AUTOMATIC
	var label := "自动" if automatic else "%02d" % slot
	var stamp: String = entry.time if entry.available else "空存档"
	entry.automatic = automatic
	entry.enabled = entry.available if automatic or mode == "load" else entry.writable
	if not read_only and entry.available and entry.writable and not entry.revision.is_empty() and can_delete(mode, page_index, slot):
		entry.deleteAction = "recordDelete:%s:%d:%d:%s" % [mode, page_index, slot, entry.revision]
	entry.values = {"saveSlotLabel": label, "saveSlotTime": stamp,
		"saveSlotEmpty": not entry.available, "saveSlotEnabled": entry.enabled}
	entry.name = "自动存档 · " + entry.summary if automatic else "第 %d 页 · 存档 %s · %s · %s" % [page_index + 1, label, stamp, entry.summary]
	return entry


func entries(mode: String = "", page_index: int = 0, read_only := false) -> Array:
	if page_index < 0 or page_index >= page_count(mode) or mode not in ["", "save", "load"]:
		return []
	var result := [_entry(0, false)] if mode.is_empty() else []
	if has_automatic(mode):
		result.append(_row(AUTOMATIC, mode, page_index, read_only))
	var per_page := page_size(mode)
	var first := page_index * per_page + 1
	for slot in range(first, mini(_slot_capacity(mode) + 1, first + per_page)):
		result.append(_entry(slot, false) if mode.is_empty() else _row(slot, mode, page_index, read_only))
	return result
