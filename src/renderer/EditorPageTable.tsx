import { useMemo, type ReactNode } from 'react';
import { Table2 } from 'lucide-react';
import { dataCell, type DataTable } from '../core/data-table';
import { displayCell, tableValueNames } from '../core/data-table-paste';
import type { Project } from '../core/model';
import type { AssetUrl } from './StageEditor';

const previewLimit = 6;

export function EditorPageTable({ project, table, assetUrl, onOpen, children }: {
  project: Project; table: DataTable; assetUrl: AssetUrl; onOpen: (id: string) => void;
  children?: ReactNode;
}) {
  const names = useMemo(() => tableValueNames(project, table), [project.assets, project.dataTables, table]);
  const rows = useMemo(() => table.rows.filter(row => row.enabled), [table.rows]);
  const columns = table.structure.columns.slice(0, previewLimit);
  const limited = rows.length > previewLimit || table.structure.columns.length > previewLimit;
  return <section className="editor-page-table" aria-label={table.name}>
    <header>
      <Table2 size={15} />
      <strong title={table.name}>{table.name}</strong>
      <small>已启用 {rows.length} / {table.rows.length} 行{limited && ' · 部分预览'}</small>
      <div className="spacer" />
      {children}
      <button type="button" className="small-button" onClick={() => onOpen(table.id)}>编辑数据表</button>
    </header>
    {rows.length > 0 && <div className="editor-page-table-scroll">
      <table aria-label={table.name + '预览'}>
        <thead><tr>{columns.map(column => <th key={column.id} scope="col" title={column.name}>{column.name}</th>)}</tr></thead>
        <tbody>{rows.slice(0, previewLimit).map(row => <tr key={row.id}>{columns.map(column => {
          const value = dataCell(table, row, column);
          const choices = names.get(column.id);
          const text = displayCell(value, choices);
          const image = column.type === 'asset' && choices?.has(String(value)) && assetUrl(String(value));
          return <td key={column.id} title={text}>{image && <img loading="lazy" src={image} alt="" />}{text || '—'}</td>;
        })}</tr>)}</tbody>
      </table>
    </div>}
  </section>;
}
