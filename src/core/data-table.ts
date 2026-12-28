import { makeId, type Diagnostic, type Project } from './model';
import { dataTableRowLimit, dataTableSchema, type DataColumn, type DataRow, type DataTable } from './data-table-schema';
import { projectGraphs } from './project-resources';
import { cloneData } from './clone-data';
export * from './data-table-schema';

export function dataCell(_table: DataTable, row: DataRow, column: DataColumn) {
  return Object.hasOwn(row.cells, column.id) ? row.cells[column.id] : column.defaultValue;
}

/** 引用只列出启用行，名称取第一列文字的有效值。 */
export function dataRowNames(table?: DataTable, includeNumber = false) {
  const names = new Map<string, string>();
  if (!table) return names;
  const title = table.structure.columns.find(column => column.type === 'string');
  table.rows.forEach((row, index) => {
    if (!row.enabled) return;
    const name = (title && String(dataCell(table, row, title)).trim()) || row.id;
    names.set(row.id, includeNumber ? (index + 1) + ' · ' + name : name);
  });
  return names;
}

/** 行标识只在所属表内唯一。只展开表依赖，不展开行，允许自引用和环。 */
export function referencedDataTables(tables: readonly DataTable[] | undefined, roots: Iterable<string>) {
  const byId = new Map(tables?.map(table => [table.id, table]));
  const used = new Set(roots);
  for (const id of used) {
    for (const column of byId.get(id)?.structure.columns ?? []) {
      if (column.targetTableId) used.add(column.targetTableId);
    }
  }
  return tables?.filter(table => used.has(table.id));
}

export function dataRowUsage(project: Project, tableId: string, rowId: string, removing: boolean) {
  for (const table of project.dataTables ?? []) {
    for (const column of table.structure.columns) {
      if (column.targetTableId !== tableId) continue;
      const label = '数据表「' + table.name + '」的「' + column.name + '」';
      if (column.defaultValue === rowId) return label + '默认值';
      const index = table.rows.findIndex(row => row.cells[column.id] === rowId && !(removing && table.id === tableId && row.id === rowId));
      if (index >= 0) return label + '第 ' + (index + 1) + ' 行';
    }
  }
  for (const graph of projectGraphs(project)) {
    for (const node of graph.nodes) {
      const props = node.properties;
      if (node.type === 'tableRow' && props.mode === 'fixed' && props.tableId === tableId && props.rowId === rowId) return '蓝图「' + graph.name + '」的指定行';
      if (node.type !== 'setTableField' || props.value !== rowId) continue;
      const source = project.dataTables?.find(table => table.id === props.tableId);
      if (source?.structure.columns.some(column => column.id === props.columnId && column.targetTableId === tableId)
        && !graph.links.some(link => link.toNodeId === node.id && link.toPinId === 'value')) return '蓝图「' + graph.name + '」的写入值';
    }
  }
}

export function createTableRow(table: DataTable): DataRow {
  if (table.rows.length >= dataTableRowLimit) throw new Error('数据表行数已达上限（' + dataTableRowLimit + ' 行）。');
  return { id: makeId('row'), enabled: true, cells: {} };
}

export function copyEnumColumn(source: DataColumn): DataColumn {
  if (source.type !== 'enum' || !source.enumeration) throw new Error('请选择已有的枚举列。');
  return {
    id: makeId('column'), name: source.name, type: 'enum', defaultValue: source.defaultValue, state: source.state,
    enumeration: { ...cloneData(source.enumeration), id: makeId('enum') },
  };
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

export function dataTableProblems(project: Pick<Project, 'dataTables' | 'assets'>, tables = project.dataTables): Diagnostic[] {
  if (!tables?.length) return [];
  const issues: Diagnostic[] = [];
  const images = new Set(project.assets.filter(asset => asset.kind === 'image').map(asset => asset.id));
  const targets = new Map(project.dataTables?.map(table => [table.id, table]));
  const rowsByTable = new Map<string, Map<string, DataRow>>();
  for (const table of tables) {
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
      if (column.type !== 'asset' && column.type !== 'tableRow') continue;
      const report = (problem: string, rowId?: string) => issues.push({ severity: 'error',
        code: column.type === 'asset' ? 'dataTableImage' : 'dataTableReference', dataTable: { tableId: table.id, rowId, columnId: column.id },
        message: '数据表「' + table.name + '」(' + table.id + ') / ' + (rowId ? '行 ' + rowId : '默认值') + ' / 列「' + column.name + '」(' + column.id + ') ' + problem });
      const target = column.targetTableId && targets.get(column.targetTableId);
      if (column.type === 'tableRow' && !target) {
        report('找不到目标表 ' + column.targetTableId + '，请重新选择。');
        continue;
      }
      if (target && !rowsByTable.has(target.id)) rowsByTable.set(target.id, new Map(target.rows?.map(row => [row.id, row])));
      const check = (value: unknown, rowId?: string) => {
        if (value === '') return;
        if (target) {
          const row = rowsByTable.get(target.id)!.get(String(value));
          if (!row?.enabled) report('引用的「' + target.name + '」行 ' + value + (row ? ' 已停用。' : ' 已失效。'), rowId);
        } else if (!images.has(String(value))) report('找不到可用图片 ' + value + '。', rowId);
      };
      check(column.defaultValue);
      for (const row of table.rows) if (Object.hasOwn(row.cells, column.id)) check(row.cells[column.id], row.id);
    }
  }
  return issues;
}
