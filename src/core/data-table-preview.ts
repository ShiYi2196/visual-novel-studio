import type { IrValue } from './blueprints/ir';
import type { VariableValue } from './model';
import { dataCell, validDataCell, type DataCell, type DataTable } from './data-table';

function record(value: IrValue | undefined) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('数据行引用无效。');
  return value as Record<string, IrValue>;
}

/** A trial owns its own sparse state and the same staged parameters as its IR host. */
export function dataTablePreview(tables: readonly DataTable[], variables: Map<string, VariableValue>, current?: { tableId: string; rowId: string }) {
  const changes = new Map<string, DataCell>();
  const lookup = (id: IrValue) => {
    const table = tables.find(item => item.id === id);
    if (!table) throw new Error('找不到数据表 ' + id);
    return table;
  };
  function reference(tableId: string, rowId: IrValue) {
    const target = lookup(tableId);
    if (rowId !== '' && !target.rows.some(row => row.enabled && row.id === rowId)) throw new Error('关联行已失效或已停用 ' + tableId + '/' + rowId);
    return { tableId, rowId };
  }
  function field(table: DataTable, ref: IrValue, id: IrValue) {
    const { tableId, rowId } = record(ref);
    if (rowId === '') throw new Error('数据行引用为空，请先判断「有引用」。');
    const row = table.rows.find(item => item.id === rowId && item.enabled);
    const column = table.structure.columns.find(item => item.id === id);
    const key = [table.id, rowId, id].join('/');
    if (table.id !== tableId || !row || !column) throw new Error('数据表、行或列不可用 ' + key);
    const initial = dataCell(table, row, column);
    return { column, value: changes.get(key) ?? initial, set(value: IrValue) {
      if (column.targetTableId) {
        const next = record(value);
        if (next.tableId !== column.targetTableId) throw new Error('写入的数据行属于另一张表 ' + key);
        value = reference(column.targetTableId, next.rowId).rowId;
      }
      if (!column.state || !validDataCell(column, value)) throw new Error('状态列或值无效 ' + key);
      if (value === initial) changes.delete(key);
      else changes.set(key, value);
    } };
  }
  function read(id: string, input?: IrValue): IrValue {
    const request = record(input), table = lookup(id);
    if (request.operation === 'rows' || request.operation === 'count') {
      const rows = table.rows.filter(row => row.enabled);
      return request.operation === 'count' ? rows.length : rows.map(row => ({ tableId: id, rowId: row.id }));
    }
    if (request.operation === 'value' || request.operation === 'hasRow') {
      const { column, value } = field(table, request.row, request.columnId);
      if (column.targetTableId) {
        const ref = reference(column.targetTableId, value);
        return request.operation === 'hasRow' ? ref.rowId !== '' : ref;
      }
      if (request.operation === 'hasRow') throw new Error('请在行引用列判断「有引用」。');
      return value;
    }
    let rowId = request.rowId;
    if (request.mode === 'current') rowId = current?.tableId === id ? current.rowId : '';
    if (request.mode === 'index') {
      const { rows, index } = request;
      if (!Array.isArray(rows) || typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= rows.length) throw new Error(id + ' 可用行序号越界 ' + index);
      const ref = record(rows[index]);
      rowId = ref.tableId === id ? ref.rowId : '';
    }
    if (!table.rows.some(row => row.enabled && row.id === rowId)) throw new Error(id + ' 行不可用 ' + rowId);
    return { tableId: id, rowId };
  }
  function write(input: IrValue) {
    const request = record(input), table = lookup(request.tableId);
    if (request.operation === 'setTableField') {
      field(table, request.row, request.columnId).set(request.value);
      return true;
    }
    const quantity = field(table, request.row, request.quantityId);
    const price = field(table, request.row, request.priceId).value;
    const key = String(request.variableId), balance = variables.get(key);
    if (request.operation !== 'purchaseItem' || typeof price !== 'number' || price < 0 || typeof balance !== 'number'
      || typeof quantity.value !== 'number' || quantity.value < 0 || !Number.isSafeInteger(quantity.value + 1)) throw new Error(table.name + ' 购买参数无效。');
    if (balance < price) return false;
    quantity.set(quantity.value + 1);
    variables.set(key, balance - price);
    return true;
  }
  return { read, write, changes };
}
