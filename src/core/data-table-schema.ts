import { z } from 'zod';

export const tablePageSizeLimit = 100;
export const dataTableRowLimit = 4096;
export const dataTableColumnLimit = 128;

const id = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);
const name = z.string().trim().min(1).max(120);
const cell = z.union([z.string().max(8192), z.number().finite(), z.boolean()]);
export type DataCell = z.infer<typeof cell>;
const enumeration = z.strictObject({
  id, name, options: z.array(z.strictObject({ id, name })).min(1).max(256),
});
const columnSchema = z.strictObject({
  id, name, type: z.enum(['string', 'number', 'boolean', 'asset', 'enum', 'tableRow']),
  state: z.boolean(), defaultValue: cell, enumeration: enumeration.optional(),
  targetTableId: id.optional(),
});
export type DataColumn = z.infer<typeof columnSchema>;
const rowSchema = z.strictObject({ id, enabled: z.boolean(), cells: z.record(id, cell) });
export type DataRow = z.infer<typeof rowSchema>;

export function validDataCell(column: DataColumn, value: unknown): value is DataCell {
  switch (column.type) {
    case 'enum': return !!column.enumeration?.options.some(option => option.id === value);
    case 'tableRow': case 'asset': return value === '' || id.safeParse(value).success;
    case 'number': return typeof value === 'number' && Number.isFinite(value);
    case 'string': return typeof value === 'string' && value.length <= 8192;
    case 'boolean': return typeof value === 'boolean';
  }
}

export const dataTableSchema = z.strictObject({
  id, name, description: z.string().max(4000), version: z.number().int().positive(),
  structure: z.strictObject({ id, name, columns: z.array(columnSchema).min(1).max(dataTableColumnLimit) }),
  rows: z.array(rowSchema).max(dataTableRowLimit),
}).superRefine((table, context) => {
  const issue = (path: (string | number)[], message: string) => context.addIssue({
    code: 'custom', path, message: `数据表「${table.name}」(${table.id}) / ${message}`,
  });
  const columns = new Map<string, DataColumn>();
  const enumerations = new Set<string>();
  table.structure.columns.forEach((column, index) => {
    const path = ['structure', 'columns', index];
    const label = '列「' + column.name + '」(' + column.id + ')';
    if (columns.has(column.id)) issue(path, label + ' 标识重复。');
    columns.set(column.id, column);
    const choices = column.enumeration;
    if ((column.type === 'tableRow') !== !!column.targetTableId) issue([...path, 'targetTableId'], label + ' 目标表与列类型不一致。');
    if ((column.type === 'enum') !== !!choices) issue(path, label + ' 枚举定义与列类型不一致。');
    if (choices) {
      if (enumerations.has(choices.id)) issue(path, label + ' 枚举标识重复。');
      enumerations.add(choices.id);
      if (new Set(choices.options.map(option => option.id)).size !== choices.options.length) issue(path, label + ' 枚举项标识重复。');
    }
    if (!validDataCell(column, column.defaultValue)) issue([...path, 'defaultValue'], label + ' 默认值与类型或枚举项不符。');
  });
  const rows = new Set<string>();
  table.rows.forEach((row, index) => {
    if (rows.has(row.id)) issue(['rows', index], '行 ' + row.id + ' 标识重复。');
    rows.add(row.id);
    for (const [key, value] of Object.entries(row.cells)) {
      const column = columns.get(key);
      const label = '行 ' + row.id + ' / 列 ' + key;
      if (!column) issue(['rows', index, 'cells', key], label + ' 已不存在。');
      else if (!validDataCell(column, value)) issue(['rows', index, 'cells', key], label + '「' + column.name + '」的值与类型 ' + column.type + ' 或枚举项不符。');
    }
  });
});
export type DataTable = z.infer<typeof dataTableSchema>;
export const dataTableNodeTypes = ['tableRows', 'tableRow', 'tableField', 'setTableField', 'purchaseItem'] as const;
export function isDataTableNode(type: string): type is typeof dataTableNodeTypes[number] {
  return dataTableNodeTypes.some(item => item === type);
}
