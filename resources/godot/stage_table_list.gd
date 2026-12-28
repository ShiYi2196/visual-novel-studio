extends RefCounted

## 每个页面实例、每个重复行对象各有自己的筛选和滚动位置。只为一屏创建控件。
const Tables = preload("data_tables.gd")

var owner_id: String
var page_size: int
var area: Rect2
var slots: Array[Dictionary] = []
var controls: Array[Dictionary] = []
var _tables: Tables
var _table_id: String
var _field: String
var _options: Dictionary
var _category := ""
var _rows: Array
var _offset := 0


func _init(source: Dictionary, tables: Tables) -> void:
	_tables = tables
	_table_id = source.tableId
	owner_id = source.list.ownerId
	page_size = int(source.list.pageSize)
	var bounds: Dictionary = source.list.bounds
	area = Rect2(bounds.x, bounds.y, bounds.width, bounds.height + source.stride * (page_size - 1))
	var table: Dictionary = tables.definitions[_table_id]
	_rows = table.order
	_field = source.list.get("filterFieldId", "")
	_options = table.columns.get(_field, {}).get("options", {})


func _matches(row: String) -> bool:
	return _tables.value(_table_id, row, _field) == _category


func _filter_next() -> void:
	var keys := _options.keys()
	var next := keys.find(_category) + 1
	_category = keys[next] if next < keys.size() else ""
	var order: Array = _tables.definitions[_table_id].order
	_rows = order if _category.is_empty() else order.filter(_matches)
	_offset = 0


func _enabled(role: String) -> bool:
	match role:
		"previous": return _offset > 0
		"next": return _offset + page_size < _rows.size()
		"filter": return not _options.is_empty()
	return true


func navigate(role: String, wheel := false) -> bool:
	if not _enabled(role):
		return false
	var step := 1 if wheel else page_size
	match role:
		"previous": _offset = maxi(0, _offset - step)
		"next": _offset += step
		"filter": _filter_next()
		_: return false
	return true


func reveal(row: String) -> bool:
	var order: Array = _tables.definitions[_table_id].order
	var index := order.find(row)
	if index < 0:
		return false
	_rows = order
	_category = ""
	_offset = index - index % page_size
	return true


func update_controls() -> void:
	for item: Dictionary in controls:
		var role: String = item.layer.tableControl.role
		match role:
			"range":
				var last := mini(_offset + page_size, _rows.size())
				item.table_text = "0 / 0" if _rows.is_empty() else "%d–%d / %d" % [_offset + 1, last, _rows.size()]
			"filterLabel": item.table_text = _options.get(_category, "全部类别")
			"empty": item.table_hidden = not _rows.is_empty()
			_: item.table_disabled = not _enabled(role)


func row_at(slot: int) -> String:
	var index := slot + _offset
	return _rows[index] if index < _rows.size() else ""


static func bind_row(layer: Dictionary, template: Dictionary, slot: int, row: String) -> void:
	# 空槽位保留几何和层级，使用表内永远不可能出现的后缀，移除原来的点击上下文。
	var suffix := ":" + (row if not row.is_empty() else "#" + str(slot))
	for key in ["id", "owner", "actionOwner"]:
		if template.has(key):
			layer[key] = template[key] + suffix
	if template.has("badge") and template.badge.has("after"):
		layer.badge.after = template.badge.after + suffix
	if row.is_empty():
		layer.erase("tableRow")
	else:
		layer.tableRow = {"tableId": template.tableRepeat.tableId, "rowId": row}


func rebind(inputs: Dictionary, faces: Dictionary) -> void:
	# 相邻两屏可以共享部分行，先取出整组旧键再按行 ID 注册，避免覆盖。
	var groups := {}
	for item: Dictionary in slots:
		var id: String = item.layer.id
		if item.has("button"):
			inputs.erase(id)
		if faces.has(id):
			groups[id] = faces[id]
			faces.erase(id)
	for item: Dictionary in slots:
		var layer: Dictionary = item.layer
		var old_id: String = layer.id
		var row := row_at(item.slot)
		bind_row(layer, item.template, item.slot, row)
		item.table_hidden = row.is_empty()
		if item.has("button"):
			item.button.set_meta("component_id", layer.id)
			inputs[layer.id] = item
		if groups.has(old_id):
			faces[layer.id] = groups[old_id]
	update_controls()
