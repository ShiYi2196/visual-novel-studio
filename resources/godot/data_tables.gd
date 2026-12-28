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
var _commit: Callable
var read_state := false


func _init(book: Dictionary, commit := Callable()) -> void:
	definitions = book.get("dataTables", {})
	images = book.get("assets", {})
	_commit = commit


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


static func _valid(column: Dictionary, value: Variant, assets: Dictionary, tables: Dictionary) -> bool:
	match column.type:
		"number": return _number(value)
		"string": return value is String and value.length() <= 8192
		"boolean": return value is bool
		"enum": return value is String and column.options.has(value)
		"tableRow":
			var target: Dictionary = tables.get(column.get("targetTableId"), {})
			return not target.is_empty() and value is String and (value.is_empty() or target.rows.has(value))
		"asset": return value is String and (value.is_empty() or assets.get(value, {}).get("kind") == "image")
	return false


static func _initial(table: Dictionary, row: String, key: String) -> Variant:
	return table.rows[row].get(key, table.columns[key].initial)


static func problem(book: Dictionary, saved: Variant, warnings: Dictionary = {}) -> String:
	if not saved is Dictionary:
		return "存档的数据表状态无效。"
	for id in saved:
		var table: Dictionary = book.get("dataTables", {}).get(id, {})
		if table.is_empty() or not saved[id] is Dictionary or saved[id].is_empty():
			return "存档数据表已失效：" + str(id)
		for row in saved[id]:
			var location := "数据表 %s / 行 %s" % [id, row]
			if not table.rows.has(row) or not saved[id][row] is Dictionary or saved[id][row].is_empty():
				return location + " 已删除或停用。"
			for key in saved[id][row]:
				var cell: Variant = saved[id][row][key]
				var column: Dictionary = table.columns.get(key, {})
				var label := location + " / 列 " + str(key)
				if not column.get("state", false) or not cell is Dictionary or not cell.has("initial"):
					return label + " 已删除或状态无效。"
				if column.type == "tableRow" and cell.get("targetTableId") != column.targetTableId:
					return label + " 引用的目标表已改变。"
				if cell.get("type") != column.type or not _valid(column, cell.get("value"), book.get("assets", {}), book.dataTables):
					if column.type == "tableRow":
						return label + " 关联行已失效或已停用。"
					return label + " 类型或枚举项已变化。"
				var initial: Variant = _initial(table, row, key)
				if typeof(cell.initial) != typeof(initial) and not (_number(cell.initial) and _number(initial)):
					return label + " 存档初始值类型无效。"
				if cell.initial != initial:
					warnings[label + " 初始值已改变，沿用玩家修改。"] = true
	return ""


func value(id: String, row: String, key: String) -> Variant:
	var cell: Dictionary = changes.get(id, {}).get(row, {}).get(key, {})
	return cell.value if not cell.is_empty() else _initial(definitions[id], row, key)


func display(ref: Dictionary, key: String) -> Variant:
	var raw: Variant = value(ref.tableId, ref.rowId, key)
	var column: Dictionary = definitions[ref.tableId].columns[key]
	if column.type == "tableRow":
		if raw == "":
			return ""
		var target: Dictionary = definitions.get(column.targetTableId, {})
		if not target.get("rows", {}).has(raw):
			return "已失效"
		if target.has("titleColumn"):
			var title: String = value(column.targetTableId, raw, target.titleColumn)
			if not title.strip_edges().is_empty():
				return title
		return raw
	if column.type == "enum":
		return column.options[raw]
	if column.type == "boolean":
		return "是" if raw else "否"
	if column.type == "number":
		return str(raw).trim_suffix(".0")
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
			return run.fail("数据表 %s / 行 %s 不可用，请核对行来源。" % [id, ref.get("rowId", "（无当前行）")])
		"value", "hasRow":
			if request.row.rowId == "":
				return run.fail("数据行引用为空，请先判断「有引用」。")
			if request.row.tableId == id and table.rows.has(request.row.rowId) and table.columns.has(request.columnId):
				var column: Dictionary = table.columns[request.columnId]
				read_state = read_state or column.state
				var raw: Variant = value(id, request.row.rowId, request.columnId)
				if column.type == "tableRow":
					if not _valid(column, raw, images, definitions):
						return run.fail("关联行已失效或已停用 %s/%s" % [column.targetTableId, raw])
					if request.operation == "hasRow":
						return raw != ""
					return {"tableId": column.targetTableId, "rowId": raw}
				if request.operation == "hasRow":
					return run.fail("请在行引用列判断「有引用」。")
				return raw
			return run.fail("数据表 %s / 行 %s / 列 %s 不可用。" % [id, request.row.rowId, request.columnId])
	return run.fail("数据表 %s 读取操作无效。" % id)


func write(request: Dictionary, run, writer: Callable) -> Variant:
	# A story instruction is its own transaction. UI and trigger hosts already
	# own a fork and publish it at their normal commit boundary.
	if _commit.is_valid():
		var staged = fork()
		var writes := {}
		var stage_variable := func(key: String, value: Variant) -> String:
			writes[key] = value
			return ""
		var result: Variant = staged.write(request, run, stage_variable)
		if result is bool and result:
			var issue: String = _commit.call(writes, staged)
			if not issue.is_empty():
				return run.fail(issue)
		return result
	var id: String = request.tableId
	var table: Dictionary = definitions.get(id, {})
	var row: String = request.row.rowId
	if row.is_empty():
		return run.fail("数据行引用为空，请先判断「有引用」。")
	var purchase: bool = request.operation == "purchaseItem"
	var key: String = request.quantityId if purchase else request.columnId
	var label := "数据表 %s / 行 %s / 列 %s" % [id, row, key]
	if request.row.tableId != id or not table.get("rows", {}).has(row) or not table.columns.get(key, {}).get("state", false):
		return run.fail(label + " 状态列不可用。")
	var column: Dictionary = table.columns[key]
	var next: Variant = request.get("value")
	if purchase:
		var price_column: Dictionary = table.columns.get(request.priceId, {})
		if price_column.get("type") != "number" or price_column.state or column.type != "number":
			return run.fail(label + " 数量或价格列 %s 类型无效。" % request.priceId)
		var price: Variant = value(id, row, request.priceId)
		var quantity: Variant = value(id, row, key)
		var balance: Variant = run.variables.get(request.variableId)
		if not _number(price) or price < 0 or not _number(balance) or not _number(quantity) or quantity < 0 or quantity != floor(quantity) or quantity >= 9007199254740991:
			return run.fail(label + " 余额、价格或数量无效。")
		balances[request.variableId] = true
		if balance < price:
			return false
		next = quantity + 1.0
		var error: String = writer.call(request.variableId, balance - price)
		if not error.is_empty():
			return run.fail(error)
	else:
		if column.type == "tableRow":
			if not next is Dictionary or next.get("tableId") != column.targetTableId:
				return run.fail(label + " 写入的数据行属于另一张表。")
			next = next.get("rowId")
		if request.operation != "setTableField" or not _valid(column, next, images, definitions):
			return run.fail(label + " 类型、枚举项或关联行无效。")
	if revision == 0:
		changes = changes.duplicate(true)
	var rows: Dictionary = changes.get(id, {})
	var cells: Dictionary = rows.get(row, {})
	var initial: Variant = _initial(table, row, key)
	if next == initial:
		cells.erase(key)
	else:
		cells[key] = {"value": next, "initial": initial, "type": column.type}
		if column.type == "tableRow":
			cells[key].targetTableId = column.targetTableId
	rows[row] = cells
	if cells.is_empty():
		rows.erase(row)
	changes[id] = rows
	if rows.is_empty():
		changes.erase(id)
	revision += 1
	return true
