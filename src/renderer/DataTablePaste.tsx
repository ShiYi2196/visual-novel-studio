import { useEffect, useMemo, useRef, useState } from 'react';
import { ClipboardPaste, X } from 'lucide-react';
import type { DataRow, DataTable } from '../core/data-table';
import { displayCell, prepareTablePaste, type tableValueNames } from '../core/data-table-paste';
import { IconButton } from './IconButton';
import { historyShortcut } from './history-shortcut';

interface Props {
  table: DataTable;
  names: ReturnType<typeof tableValueNames>;
  append: (rows: DataRow['cells'][]) => void;
  close: () => void;
}

export function DataTablePaste({ table, names, append, close }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [source, setSource] = useState('');
  const [header, setHeader] = useState(true);
  const { result, error } = useMemo(() => {
    if (!source.trim()) return {};
    try { return { result: prepareTablePaste(table, names, source, header) }; }
    catch (error) { return { error: error instanceof Error ? error.message : String(error) }; }
  }, [table, names, source, header]);
  const sample = result?.rows?.slice(0, 4);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    element.querySelector('textarea')?.focus();
    return () => element.close();
  }, []);
  return <dialog ref={dialog} className="table-paste" aria-label="批量粘贴" onCancel={event => {
    event.preventDefault();
    event.stopPropagation();
    close();
  }} onKeyDown={event => {
    if (historyShortcut(event.nativeEvent)) event.stopPropagation();
  }}>
    <header><ClipboardPaste size={16} /><h2>批量粘贴</h2><span>{table.name}</span>
      <IconButton title="关闭批量粘贴" onClick={close}><X size={16} /></IconButton>
    </header>
    <label><input type="checkbox" checked={header} onChange={event => setHeader(event.target.checked)} />首行是列名</label>
    <p>{header ? '按列名或标识匹配，可只粘贴部分列。' : '从第一列开始，按表中列的顺序匹配。'}空单元格使用列默认值。</p>
    <textarea aria-label="粘贴表格内容" placeholder="从电子表格复制单元格，在这里按 Ctrl+V 粘贴" spellCheck={false}
      value={source} onChange={event => setSource(event.target.value)} />
    {error && <p role="alert">{error}</p>}
    {sample && result?.fields && <div className="table-grid">
      <table aria-label="粘贴预览"><thead><tr>{result.fields.map(field => <th key={field.id}>{field.name}</th>)}</tr></thead>
        <tbody>{sample.map((cells, index) => <tr key={index}>{result.fields.map(field => {
          const value = displayCell(cells[field.id] ?? field.defaultValue, names.get(field.id));
          return <td key={field.id} title={value}>{value}</td>;
        })}</tr>)}</tbody>
      </table>
    </div>}
    <footer><span role="status">{sample && result?.rows && '共 ' + result.rows.length + ' 行，预览前 ' + sample.length + ' 行'}</span>
      <button type="button" onClick={close}>取消</button>
      <button type="button" className="primary" disabled={!result?.rows} onClick={() => result?.rows && append(result.rows)}>追加到表尾</button>
    </footer>
  </dialog>;
}
