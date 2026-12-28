import { useState } from 'react';
import type { DataCell, DataColumn } from '../core/data-table';
import type { Project } from '../core/model';

export const labels = { string: '文字', number: '数值', boolean: '开关', asset: '图片', enum: '枚举', tableRow: '行引用' };

export function Cell({ column, value, name, images, write }: {
  column: DataColumn; value: DataCell; name: string; images: Project['assets']; write: (value: DataCell) => void;
}) {
  const [active, setActive] = useState(false);
  if (column.type === 'boolean') return <input type="checkbox" aria-label={name} checked={value === true} onChange={event => write(event.target.checked)} />;
  if (column.type === 'asset' || column.type === 'enum') {
    const options = column.type === 'asset' ? images : column.enumeration!.options;
    const collapsed = options.length > 128 && !active;
    const current = options.find(item => item.id === value);
    return <select onFocus={() => setActive(true)} onBlur={() => setActive(false)} aria-label={name} title={current?.name} value={String(value)} onChange={event => write(event.target.value)}>
      {column.type === 'asset' && <option value="">无图片</option>}
      {value && !current && <option disabled value={String(value)}>已失效 · {value}</option>}
      {collapsed ? current && <option value={current.id}>{current.name}</option> : options.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select>;
  }
  if (column.type === 'number') return <input type="number" step="any" aria-label={name} value={Number(value)}
    onChange={event => { if (Number.isFinite(event.target.valueAsNumber)) write(event.target.valueAsNumber); }} />;
  const text = String(value);
  return <textarea aria-label={name} rows={text.includes('\n') ? 3 : 1} cols={10} maxLength={8192} title={text}
    value={text} onChange={event => write(event.target.value)} />;
}
