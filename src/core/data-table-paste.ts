import { dataCell, dataTableRowLimit, validDataCell, type DataCell, type DataColumn, type DataRow, type DataTable } from './data-table';
import type { Project } from './model';

// 电子表格复制为制表符文本。引号内可以包含换行、制表符和成对的引号。
function splitRecords(source: string) {
  const text = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const records: string[][] = [];
  let fields: string[] = [];
  let start = 0;
  while (start < text.length) {
    if (fields.length >= 128) throw new Error('第 ' + (records.length + 1) + ' 行超过 128 列。');
    let end = start;
    if (text[start] === '"') {
      end++;
      while (end < text.length) {
        end = text.indexOf('"', end);
        if (end < 0 || text[end + 1] !== '"') break;
        end += 2;
      }
      if (end < 0 || end >= text.length) throw new Error('第 ' + (records.length + 1) + ' 行缺少结束引号。');
      fields.push(text.slice(start + 1, end).replaceAll('""', '"'));
      end++;
      if (end < text.length && text[end] !== '\t' && text[end] !== '\n') {
        throw new Error('第 ' + (records.length + 1) + ' 行的结束引号后需要换列或换行。');
      }
    } else {
      while (end < text.length && text[end] !== '\t' && text[end] !== '\n') end++;
      fields.push(text.slice(start, end));
    }
    start = end + 1;
    if (text[end] === '\t') {
      if (start === text.length) fields.push('');
      else continue;
    }
    records.push(fields);
    if (records.length > dataTableRowLimit + 1) throw new Error('一次最多添加 ' + dataTableRowLimit + ' 行。');
    fields = [];
  }
  return records;
}

/** 搜索、粘贴和预览共用可选项。行标识只在目标表内唯一。 */
export function tableValueNames(project: Pick<Project, 'assets' | 'dataTables'>, table: DataTable) {
  const result = new Map<string, Map<string, string>>();
  const targets = new Map<string, Map<string, string>>();
  let pictures: Map<string, string> | undefined;
  for (const field of table.structure.columns) {
    if (field.enumeration) result.set(field.id, new Map(field.enumeration.options.map(option => [option.id, option.name])));
    if (field.type === 'asset') {
      pictures ??= new Map(project.assets.filter(asset => asset.kind === 'image').map(asset => [asset.id, asset.name]));
      result.set(field.id, pictures);
    }
    if (field.targetTableId) {
      const target = project.dataTables?.find(item => item.id === field.targetTableId);
      if (!target) continue;
      if (!targets.has(target.id)) {
        const title = target.structure.columns.find(column => column.type === 'string');
        const names = new Map<string, string>();
        for (const row of target.rows) {
          if (!row.enabled) continue;
          const text = title && String(dataCell(target, row, title)).trim();
          names.set(row.id, text || row.id);
        }
        targets.set(target.id, names);
      }
      result.set(field.id, targets.get(target.id)!);
    }
  }
  return result;
}

export function displayCell(value: DataCell, names?: ReadonlyMap<string, string>) {
  if (typeof value === 'boolean') return value ? '是' : '否';
  return names?.get(String(value)) ?? String(value);
}

function nameLookup(names: ReadonlyMap<string, string>) {
  const mapping = new Map<string, string | null>();
  for (const [id, name] of names) {
    const key = name.trim();
    mapping.set(key, mapping.has(key) ? null : id);
  }
  return (text: string) => {
    if (names.has(text)) return text;
    const id = mapping.get(text);
    if (id === null) throw new Error('「' + text + '」重名，请改用标识。');
    if (!id) throw new Error('找不到「' + text + '」，请核对名称或标识。');
    return id;
  };
}

function parseField(column: DataColumn, names?: ReadonlyMap<string, string>) {
  if (names) return nameLookup(names);
  switch (column.type) {
    case 'string': return (value: string) => value;
    case 'number': return (value: string) => {
      if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value) || !Number.isFinite(Number(value))) {
        throw new Error('请填写有效数值。');
      }
      return Number(value);
    };
    case 'boolean': return (value: string) => {
      if (/^(是|开|true|1)$/i.test(value)) return true;
      if (/^(否|关|false|0)$/i.test(value)) return false;
      throw new Error('开关请填写是、否、true、false、1 或 0。');
    };
    default: throw new Error('请先为「' + column.name + '」配置有效的目标。');
  }
}

export function prepareTablePaste(table: DataTable, names: ReturnType<typeof tableValueNames>, text: string, header: boolean) {
  const records = splitRecords(text);
  const columns = table.structure.columns;
  const first = records[0];
  if (!first || records.length === Number(header)) throw new Error('请粘贴至少一行数据。');
  if (records.length - Number(header) + table.rows.length > dataTableRowLimit) {
    throw new Error('本表还能添加 ' + (dataTableRowLimit - table.rows.length) + ' 行，请减少粘贴行数。');
  }
  if (first.length > columns.length) throw new Error('粘贴了 ' + first.length + ' 列，本表只有 ' + columns.length + ' 列。');
  const byId = new Map(columns.map(column => [column.id, column]));
  const columnId = nameLookup(new Map(columns.map(column => [column.id, column.name])));
  const fields = header ? first.map(key => byId.get(columnId(key.trim()))!) : columns.slice(0, first.length);
  if (new Set(fields).size !== fields.length) throw new Error('首行多次指定同一列，请检查列名。');
  const parsers = fields.map(field => parseField(field, names.get(field.id)));
  const rows: DataRow['cells'][] = [];
  for (let index = header ? 1 : 0; index < records.length; index++) {
    const record = records[index];
    if (record.length !== fields.length) {
      throw new Error('第 ' + (index + 1) + ' 行有 ' + record.length + ' 列，应为 ' + fields.length + ' 列。');
    }
    const cells: DataRow['cells'] = {};
    fields.forEach((field, i) => {
      const raw = field.type === 'string' ? record[i] : record[i].trim();
      if (!raw) return;
      try {
        const value = parsers[i](raw);
        if (!validDataCell(field, value)) throw new Error('文字最多 8192 个字符。');
        if (field.type === 'tableRow' || value !== field.defaultValue) cells[field.id] = value;
      } catch (error) {
        throw new Error('第 ' + (index + 1) + ' 行「' + field.name + '」' + (error instanceof Error ? error.message : String(error)));
      }
    });
    rows.push(cells);
  }
  return { fields, rows };
}
