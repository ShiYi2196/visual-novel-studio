import { useState } from 'react';
import { dataCell, type DataTable } from '../core/data-table';

export function dataRowChoices(table?: DataTable) {
  const choices = new Map<string, string>();
  if (!table) return choices;
  const title = table.structure.columns.find(column => column.type === 'string');
  table.rows.forEach((row, index) => {
    if (!row.enabled) return;
    const text = title && String(dataCell(table, row, title)).trim();
    choices.set(row.id, (index + 1) + ' · ' + (text || row.id));
  });
  return choices;
}

interface Props {
  label: string;
  choices?: ReadonlyMap<string, string>;
  value?: string;
  defaultId?: string;
  write: (rowId?: string) => void;
}

export function DataRowSelect({ label, choices, value = '@default', defaultId, write }: Props) {
  // 大表逐行同时展开全部候选会产生数百万个 option。未聚焦时只挂载当前值。
  const [active, setActive] = useState(false);
  const large = choices && choices.size > 128;
  const text = (id: string) => id === '' ? '无引用' : choices?.get(id) ?? '已失效 · ' + id;
  return <select aria-label={label} value={value} onFocus={() => setActive(true)} onBlur={() => setActive(false)}
    onChange={event => write(event.target.value === '@default' ? undefined : event.target.value)}>
    {defaultId !== undefined && <option value="@default">默认 · {text(defaultId)}</option>}
    <option value="">无引用</option>
    {value && value !== '@default' && !choices?.has(value) && <option disabled value={value}>{text(value)}</option>}
    {large && !active
      ? choices.has(value) && <option value={value}>{text(value)}</option>
      : choices && Array.from(choices, ([id, name]) => <option key={id} value={id}>{name}</option>)}
  </select>;
}
