extends RefCounted

# Definitions belong to the book. A page event edits a private copy of the sparse
# overrides and publishes it with the rest of its variable transaction.
var definitions: Dictionary
var changes := {}
var revision := 0
var base_revision := 0
var current := {}
var balances := {}
var images: Dictionary


func _init(book: Dictionary) -> void:
	definitions = book.get("dataTables", {})
	images = book.get("assets", {})


func fork():
	var staged = get_script().new({})
	staged.definitions = definitions
	staged.images = images
	staged.changes = changes
	staged.base_revision = revision
	return staged


func restore(saved: Dictionary) -> void:
	changes = saved.duplicate(true)
	revision += 1


static func _number(value: Variant) -> bool:
	return value is int or value is float and is_finite(value)


static func _valid(column: Dictionary, value: Variant, assets: Dictionary) -> bool:
	match column.type:
		"number": return _number(value)
		"string": return value is String and value.length() <= 8192
		"boolean": return value is bool
		"enum": return value is String and column.options.has(value)
		"asset": return value is String and (value.is_empty() or assets.get(value, {}).get("kind") == "image")
	return false


static func _initial(table: Dictionary, row: String, key: String) -> Variant:
	return table.rows[row].get(key, table.columns[key].initial)


static func problem(book: Dictionary, saved: Variant, report_defaults := false) -> String:
	if not saved is Dictionary:
		return "存档的数据表状态无效。"
	for id in saved:
		var table: Dictionary = book.get("dataTables", {}).get(id, {})
		if table.is_empty() or not saved[id] is Dictionary:
			return "存档数据表已失效：" + str(id)
		for row in saved[id]:
			var location := "数据表 %s / 行 %s" % [id, row]
			if not table.rows.has(row) or not saved[id][row] is Dictionary:
				return location + " 已删除或停用。"
			for key in saved[id][row]:
				var cell: Variant = saved[id][row][key]
				var column: Dictionary = table.columns.get(key, {})
				var label := location + " / 列 " + str(key)
				if not column.get("state", false) or not cell is Dictionary or not cell.has("initial"):
					return label + " 已删除或状态无效。"
				if cell.get("type") != column.type or not _valid(column, cell.get("value"), book.get("assets", {})):
					return label + " 类型或枚举项已变化。"
				if report_defaults and not is_same(cell.initial, _initial(table, row, key)):
					push_warning(label + " 初始值已改变，沿用玩家修改。")
	return ""


func value(id: String, row: String, key: String) -> Variant:
	var cell: Dictionary = changes.get(id, {}).get(row, {}).get(key, {})
	return cell.value if not cell.is_empty() else _initial(definitions[id], row, key)


func display(ref: Dictionary, key: String) -> Variant:
	var raw: Variant = value(ref.tableId, ref.rowId, key)
	var column: Dictionary = definitions[ref.tableId].columns[key]
	if column.type == "enum":
		return column.options[raw]
	if column.type == "boolean":
		return "是" if raw else "否"
	return str(raw)


func read(request: Dictionary, run) -> Variant:
	var id: String = request.tableId
	var table: Dictionary = definitions.get(id, {})
	if table.is_empty():
		return run.fail("找不到数据表 " + id)
	match request.operation:
		"count": return table.order.size()
		"rows":
			var result := []
			for row in table.order:
				result.append({"tableId": id, "rowId": row})
			return result
		"row":
			var ref := {"tableId": id, "rowId": request.get("rowId")}
			if request.mode == "current":
				ref = current
			elif request.mode == "index":
				var index: float = request.index
				if index < 0 or index >= request.rows.size() or index != floor(index):
					return run.fail("数据表 %s 可用行序号越界 %s" % [id, index])
				ref = request.rows[int(index)]
			if ref.get("tableId") == id and table.rows.has(ref.get("rowId")):
				return ref
		"value":
			if request.row.tableId == id and table.rows.has(request.row.rowId) and table.columns.has(request.columnId):
				return value(id, request.row.rowId, request.columnId)
	return run.fail("数据表 %s / 行或列不可用 %s" % [id, request.get("columnId", request.get("rowId", ""))])


func write(request: Dictionary, run, writer: Callable) -> Variant:
	var id: String = request.tableId
	var table: Dictionary = definitions.get(id, {})
	var row: String = request.row.rowId
	var purchase: bool = request.operation == "purchaseItem"
	var key: String = request.quantityId if purchase else request.columnId
	var label := "数据表 %s / 行 %s / 列 %s" % [id, row, key]
	if request.row.tableId != id or not table.get("rows", {}).has(row) or not table.columns.get(key, {}).get("state", false):
		return run.fail(label + " 状态列不可用。")
	var column: Dictionary = table.columns[key]
	var next: Variant = request.get("value")
	if purchase:
		var price: Variant = value(id, row, request.priceId)
		var quantity: Variant = value(id, row, key)
		var balance: Variant = run.variables.get(request.variableId)
		if not _number(price) or price < 0 or not _number(balance) or not _number(quantity) or quantity < 0 or quantity != floor(quantity) or quantity >= 9007199254740991:
			return run.fail(label + " 余额、价格或数量无效。")
		if balance < price:
			return false
		next = quantity + 1.0
		if not balances.has(request.variableId):
			balances[request.variableId] = balance
		var error: String = writer.call(request.variableId, balance - price)
		if not error.is_empty():
			return run.fail(error)
	elif not _valid(column, next, images):
		return run.fail(label + " 类型或枚举项无效。")
	if revision == 0:
		changes = changes.duplicate(true)
	var rows: Dictionary = changes.get(id, {})
	var cells: Dictionary = rows.get(row, {})
	var initial: Variant = _initial(table, row, key)
	if next == initial:
		cells.erase(key)
	else:
		cells[key] = {"value": next, "initial": initial, "type": column.type}
	rows[row] = cells
	if cells.is_empty():
		rows.erase(row)
	changes[id] = rows
	if rows.is_empty():
		changes.erase(id)
	revision += 1
	return true
