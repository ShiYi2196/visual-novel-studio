import { makeId, type Diagnostic, type Project } from './model';
import { dataTableSchema, type DataColumn, type DataRow, type DataTable } from './data-table-schema';
export * from './data-table-schema';

export function dataCell(_table: DataTable, row: DataRow, column: DataColumn) {
  return Object.hasOwn(row.cells, column.id) ? row.cells[column.id] : column.defaultValue;
}

export function createTableRow(table: DataTable): DataRow {
  if (table.rows.length >= 4096) throw new Error('数据表行数已达上限（4096 行）。');
  return { id: makeId('row'), enabled: true, cells: {} };
}

export function createEmptyDataTable(): DataTable {
  return {
    id: makeId('table'), name: '数据表', version: 1, description: '',
    structure: { id: makeId('struct'), name: '数据行', columns: [
      { id: makeId('column'), name: '名称', type: 'string', state: false, defaultValue: '' },
    ] },
    rows: [],
  };
}

export function createItemTable(name = '物品表'): DataTable {
  const table: DataTable = {
    id: makeId('table'), name, version: 1, description: '价格按单件计算，持有数量随本局进度保存。',
    structure: { id: makeId('struct'), name: '物品', columns: [
      { id: 'title', name: '物品名称', type: 'string', state: false, defaultValue: '新物品' },
      { id: 'price', name: '价格', type: 'number', state: false, defaultValue: 10 },
      { id: 'category', name: '类别', type: 'enum', state: false, defaultValue: 'supply', enumeration: {
        id: 'item_kind', name: '物品类别', options: [{ id: 'supply', name: '补给' }, { id: 'key', name: '关键道具' }],
      } },
      { id: 'icon', name: '图标', type: 'asset', state: false, defaultValue: '' },
      { id: 'quest', name: '任务物品', type: 'boolean', state: false, defaultValue: false },
      { id: 'quantity', name: '持有数量', type: 'number', state: true, defaultValue: 0 },
    ] },
    rows: [],
  };
  const bread = createTableRow(table), key = createTableRow(table);
  bread.cells.title = '面包';
  Object.assign(key.cells, { title: '铜钥匙', price: 30, category: 'key', quest: true });
  const potion = createTableRow(table);
  Object.assign(potion.cells, { title: '药水', price: 15 });
  table.rows.push(bread, key, potion);
  return table;
}

export function dataTableProblems(project: Pick<Project, 'dataTables' | 'assets'>): Diagnostic[] {
  if (!project.dataTables?.length) return [];
  const issues: Diagnostic[] = [];
  const images = new Set(project.assets.filter(asset => asset.kind === 'image').map(asset => asset.id));
  for (const table of project.dataTables) {
    const parsed = dataTableSchema.safeParse(table);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const [area, index, key, cell] = issue.path;
        const rowId = area === 'rows' ? table.rows?.[Number(index)]?.id : undefined;
        const columnId = key === 'cells' ? String(cell) : area === 'structure' ? table.structure?.columns?.[Number(key)]?.id : undefined;
        issues.push({ severity: 'error', code: 'dataTable', dataTable: { tableId: table.id, rowId, columnId },
          message: table.name + ' / ' + issue.path.join('.') + ' / ' + issue.message });
      }
      continue;
    }
    for (const column of table.structure.columns) {
      if (column.type !== 'asset') continue;
      const check = (value: unknown, rowId?: string) => {
        if (value === '' || images.has(String(value))) return;
        issues.push({ severity: 'error', code: 'dataTableImage', dataTable: { tableId: table.id, rowId, columnId: column.id },
          message: `数据表「${table.name}」(${table.id}) / ${rowId ? '行 ' + rowId : '默认值'} / 列「${column.name}」(${column.id}) 找不到可用图片 ${value}。` });
      };
      check(column.defaultValue);
      for (const row of table.rows) if (Object.hasOwn(row.cells, column.id)) check(row.cells[column.id], row.id);
    }
  }
  return issues;
}
