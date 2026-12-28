import type { BlueprintNode, BlueprintPin } from './model';
import type { AuthoringGraph, AuthoringNode, AuthoringProject } from './blueprints/lowering';
import { isDataTableNode, validDataCell, type DataColumn, type DataTable } from './data-table-schema';

export const dataTableCatalog = {
  tableRows: { name: '查询数据表', category: '状态与计算', hint: '按表内顺序返回全部启用行的引用和数量。' },
  tableRow: { name: '读取数据行', category: '状态与计算', hint: '选择固定行、页面重复列表的当前行，或按序号从查询结果取行。' },
  tableField: { name: '读取行字段', category: '状态与计算', hint: '枚举返回选项标识。行引用可接到目标表的「数据行」，用「有引用」判断空值。' },
  setTableField: { name: '写入行状态', category: '状态与计算', hint: '修改本局的状态列，随存档和回退恢复。' },
  purchaseItem: { name: '购买物品', category: '状态与计算', hint: '按该行单价扣除作品参数中的余额，同时增加一件持有数量。' },
} as const;

export function tablePins(type: string, props: Readonly<Record<string, unknown>>): BlueprintPin[] {
  const input = (id: string, name: string, dataType: BlueprintPin['dataType']): BlueprintPin => ({ id, name, dataType, direction: 'input', required: false });
  const output = (id: string, name: string, dataType: BlueprintPin['dataType']): BlueprintPin => ({ id, name, dataType, direction: 'output', required: false });
  const row = input('row', '数据行', 'tableRow');
  const start = input('exec_in', '执行', 'exec');
  const valueType = props.columnType as DataColumn['type'] | undefined;
  const value = valueType && valueType !== 'enum' ? valueType : 'string';
  switch (type) {
    case 'tableRows': return [output('rows', '可用行', 'list'), output('count', '行数', 'number')];
    case 'tableRow': return [
      ...(props.mode === 'index' ? [input('rows', '可用行', 'list'), { ...input('index', '序号（从 0 开始）', 'number'), defaultValue: 0 }] : []),
      output('row', '数据行', 'tableRow'),
    ];
    case 'tableField': return value === 'tableRow'
      ? [row, output('value', '关联行', 'tableRow'), output('hasRow', '有引用', 'boolean')]
      : [row, output('value', '字段值', value)];
    case 'setTableField': return [start, row, input('value', '新值', value), output('exec_out', '完成', 'exec')];
    case 'purchaseItem': return [start, row, output('exec_out', '已购买', 'exec'), output('blocked', '余额不足', 'exec')];
    default: return [];
  }
}

export function configureTableNode(node: BlueprintNode, table?: DataTable, column?: DataColumn) {
  node.properties.tableId = table?.id ?? '';
  if (node.type === 'tableRow') {
    node.properties.mode ??= 'fixed';
    node.properties.rowId = node.properties.mode === 'fixed' ? table?.rows.find(row => row.enabled)?.id ?? '' : '';
  }
  if (node.type === 'tableField' || node.type === 'setTableField') {
    const selected = column ?? table?.structure.columns.find(item => node.type === 'tableField' || item.state);
    node.properties.columnId = selected?.id ?? '';
    node.properties.columnType = selected?.type ?? 'string';
    if (node.type === 'setTableField') {
      node.properties.value = selected?.defaultValue ?? '';
      if (selected?.targetTableId) node.properties.targetTableId = selected.targetTableId;
      else delete node.properties.targetTableId;
    }
  }
  if (node.type === 'purchaseItem') {
    const numbers = table?.structure.columns.filter(column => column.type === 'number') ?? [];
    node.properties.priceId = numbers.find(column => !column.state)?.id ?? '';
    node.properties.quantityId = numbers.find(column => column.state)?.id ?? '';
    node.properties.variableId ??= '';
  }
  node.pins = tablePins(node.type, node.properties);
}

/** Shared by author diagnostics and the IR gate, including sliced UI event graphs. */
export function tableNodeProblem(project: AuthoringProject, graph: AuthoringGraph, node: AuthoringNode): string | undefined {
  if (!isDataTableNode(node.type)) return;
  if (graph.componentDefinition) return '数据表操作需要独立蓝图或页面事件。';
  const props = node.properties;
  const table = project.dataTables?.find(item => item.id === props.tableId);
  if (!table) return `数据表 ${props.tableId || '（未选择）'} 已失效，请选择数据表。`;
  const label = `数据表「${table.name}」(${table.id}) / `;
  const pins = tablePins(node.type, props);
  if (node.pins.length !== pins.length || pins.some(pin => !node.pins.some(other => other.id === pin.id && other.direction === pin.direction && other.dataType === pin.dataType))) {
    return label + '连接点与列契约不符，请重新选择字段。';
  }
  const wire = (key: string) => graph.links.find(link => link.toNodeId === node.id && link.toPinId === key);
  const checkRow = (key: 'row' | 'value', target: DataTable) => {
    const link = wire(key);
    const source = graph.nodes.find(other => other.id === link?.fromNodeId);
    let sourceTableId: unknown;
    if (source?.type === 'tableRow' && link?.fromPinId === 'row') sourceTableId = source.properties.tableId;
    if (source?.type === 'tableField' && link?.fromPinId === 'value') {
      const owner = project.dataTables?.find(item => item.id === source.properties.tableId);
      sourceTableId = owner?.structure.columns.find(item => item.id === source.properties.columnId)?.targetTableId;
    }
    if (!sourceTableId) return label + '请连接「读取数据行」或「读取行字段」的关联行输出。';
    if (sourceTableId !== target.id) return label + '需要「' + target.name + '」的数据行，连接的数据行属于另一张表 ' + sourceTableId + '。';
  };
  if (pins.some(pin => pin.id === 'row' && pin.direction === 'input')) {
    const error = checkRow('row', table);
    if (error) return error;
  }
  const column = (id: unknown) => table.structure.columns.find(item => item.id === id);
  if (node.type === 'tableRow') {
    if (props.mode === 'current') return graph.kind === 'ui' && graph.uiPageId ? undefined : label + '当前行需要在重复行的页面事件中读取。';
    if (props.mode === 'index') {
      const link = wire('rows');
      const source = graph.nodes.find(other => other.id === link?.fromNodeId);
      if (source?.type !== 'tableRows' || link?.fromPinId !== 'rows') return label + '请连接「查询数据表」的输出。';
      if (source.properties.tableId !== table.id) return label + '连接的数据行属于另一张表 ' + source.properties.tableId + '。';
      const index = props.index ?? 0;
      if (!wire('index') && (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= table.rows.filter(row => row.enabled).length)) return label + `可用行序号 ${index} 越界。`;
      return;
    }
    if (props.mode !== 'fixed') return label + '未知的行来源。';
    const row = table.rows.find(item => item.id === props.rowId);
    if (!row?.enabled) return label + `行 ${props.rowId || '（未选择）'} ${row ? '已停用' : '已失效'}。`;
  }
  if (node.type === 'tableField' || node.type === 'setTableField') {
    const field = column(props.columnId);
    if (!field) return label + `列 ${props.columnId || '（未选择）'} 已失效。`;
    const location = label + `列「${field.name}」(${field.id}) `;
    if (field.type !== props.columnType) return location + `类型从 ${props.columnType} 变为 ${field.type}，请重新选择字段。`;
    const target = field.targetTableId && project.dataTables?.find(item => item.id === field.targetTableId);
    if (field.type === 'tableRow' && !target) return location + '的目标表已失效。';
    if (node.type === 'setTableField') {
      if (!field.state) return location + '是只读定义，请选择状态列。';
      if (target) {
        if (props.targetTableId !== target.id) return location + '的目标表已改变，请重新选择字段。';
        if (wire('value')) return checkRow('value', target);
        if (props.value !== '' && !target.rows.some(row => row.enabled && row.id === props.value)) return location + '写入的行已失效或已停用。';
      }
      if (!wire('value') && !validDataCell(field, props.value)) return location + '写入值类型或枚举项无效。';
    }
  }
  if (node.type === 'purchaseItem') {
    const price = column(props.priceId), quantity = column(props.quantityId);
    if (price?.type !== 'number' || price.state) return label + `价格列 ${props.priceId} 需要只读数值。`;
    if (quantity?.type !== 'number' || !quantity.state) return label + `持有数量列 ${props.quantityId} 需要数值状态。`;
    const balance = project.variables?.find(item => item.id === props.variableId);
    if (balance?.type !== 'number' || balance.persistent || balance.source) return label + `余额 ${props.variableId} 需要可写的本局数值参数。`;
    for (const row of table.rows) {
      if (!row.enabled) continue;
      const amount = row.cells[quantity.id] ?? quantity.defaultValue;
      if (Number(row.cells[price.id] ?? price.defaultValue) < 0) return label + `行 ${row.id} / 价格列 ${price.id} 必须非负。`;
      if (!Number.isSafeInteger(amount) || Number(amount) < 0) return label + `行 ${row.id} / 数量列 ${quantity.id} 必须为非负整数。`;
      if (amount === Number.MAX_SAFE_INTEGER) return label + `行 ${row.id} / 数量列 ${quantity.id} 已达上限，无法再购买一件。`;
    }
  }
}
