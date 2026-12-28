import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, ClipboardPaste, Copy, Plus, Search, Trash2, X } from 'lucide-react';
import { createTableRow, dataCell, dataRowUsage, dataTableRowLimit, type DataCell, type DataColumn, type DataRow, type DataTable } from '../core/data-table';
import { displayCell, tableValueNames } from '../core/data-table-paste';
import type { Project } from '../core/model';
import { DataRowSelect } from './DataRowSelect';
import { Cell, labels } from './DataTableCell';
import { DataTablePaste } from './DataTablePaste';
import { IconButton } from './IconButton';

const pageSize = 50;
export const initialRowView = { query: '', status: 'all', page: 0 };

interface Props {
  table: DataTable;
  project: Project;
  images: Project['assets'];
  choices: ReadonlyMap<string, ReadonlyMap<string, string>>;
  edit: (label: string, update: (table: DataTable) => void, separate?: boolean) => boolean;
  warn: (message: string) => void;
  view: typeof initialRowView;
  setView: (view: typeof initialRowView) => void;
}

export function DataTableRows({ table, project, images, choices, edit, warn, view, setView }: Props) {
  const [pasting, setPasting] = useState(false);
  const [editing, setEditing] = useState('');
  const grid = useRef<HTMLDivElement>(null);
  const reveal = useRef('');
  const search = useRef<HTMLInputElement>(null);
  const { query, status } = view;
  const needle = query.trim().toLowerCase();
  const filtering = !!needle || status !== 'all';
  const full = table.rows.length >= dataTableRowLimit;
  const columns = table.structure.columns;
  const names = useMemo(() => tableValueNames(project, table), [project.assets, project.dataTables, table]);
  const matches = useMemo(() => table.rows.flatMap((row, index) => {
    if (status !== 'all' && row.enabled !== (status === 'enabled')) return [];
    // 修改命中的文本时保留当前行，直到焦点移出该行。
    if (!needle || editing === row.id || row.id.includes(needle) || columns.some(column => {
      const value = dataCell(table, row, column);
      return String(value).toLowerCase().includes(needle) || displayCell(value, names.get(column.id)).toLowerCase().includes(needle);
    })) return [{ row, index }];
    return [];
  }), [table, status, needle, editing, columns, names]);
  const pages = Math.max(1, Math.ceil(matches.length / pageSize));
  const page = Math.min(view.page, pages - 1);
  const visible = matches.slice(page * pageSize, (page + 1) * pageSize);
  useLayoutEffect(() => {
    if (grid.current) grid.current.scrollTop = 0;
  }, [query, status, page]);
  useLayoutEffect(() => {
    if (!reveal.current) return;
    const row = grid.current?.querySelector<HTMLElement>('[data-table-row="' + reveal.current + '"]');
    reveal.current = '';
    row?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [table]);
  function filter(query: string, status: string) {
    setEditing('');
    setView({ query, status, page: 0 });
    warn('');
  }
  function locate(id: string, index: number) {
    reveal.current = id;
    setEditing('');
    setView({ ...initialRowView, page: Math.floor(index / pageSize) });
  }
  function insert(rows: DataRow['cells'][], source?: DataRow) {
    let firstId = '', firstIndex = 0;
    const label = source ? '复制数据行' : pasting ? '批量粘贴数据行' : '添加数据行';
    const accepted = edit(label, target => {
      firstIndex = source ? target.rows.findIndex(row => row.id === source.id) + 1 : target.rows.length;
      if (source && !firstIndex || target.rows.length + rows.length > dataTableRowLimit) return;
      const added = rows.map(cells => ({ ...createTableRow(target), enabled: source?.enabled ?? true, cells: { ...cells } }));
      firstId = added[0].id;
      target.rows.splice(firstIndex, 0, ...added);
    }, true);
    if (accepted && firstId) {
      setPasting(false);
      locate(firstId, firstIndex);
    }
  }
  function move(id: string, offset: number) {
    let destination = -1;
    const accepted = edit('移动数据行', target => {
      const index = target.rows.findIndex(row => row.id === id);
      const next = index + offset;
      if (index < 0 || next < 0 || next >= target.rows.length) return;
      const [row] = target.rows.splice(index, 1);
      target.rows.splice(next, 0, row);
      destination = next;
    }, true);
    if (accepted && destination >= 0) locate(id, destination);
  }
  function updateRow(rowId: string, action: '删除' | '启用' | '停用') {
    const usage = action !== '启用' && dataRowUsage(project, table.id, rowId, action === '删除');
    if (usage) return warn('该行仍被' + usage + '引用，请先解除引用再' + action + '。');
    edit(action + '数据行', target => {
      const index = target.rows.findIndex(item => item.id === rowId);
      if (index < 0) return;
      if (action === '删除') target.rows.splice(index, 1);
      else target.rows[index].enabled = action === '启用';
    }, true);
  }
  function write(id: string, column: DataColumn, value?: DataCell) {
    if (needle) setEditing(id);
    edit('编辑' + column.name, target => {
      const row = target.rows.find(item => item.id === id);
      if (!row) return;
      if (value === undefined || (!column.targetTableId && value === column.defaultValue)) delete row.cells[column.id];
      else row.cells[column.id] = value;
    }, !!column.targetTableId);
  }
  return <>
    <div className="table-row-tools">
      <div className="table-row-search">
        <Search size={14} aria-hidden />
        <input ref={search} aria-label="搜索数据行" placeholder="搜索内容或标识" value={query}
          onChange={event => filter(event.target.value, status)} onKeyDown={event => {
            if (event.key === 'Escape' && query && !event.nativeEvent.isComposing) {
              event.preventDefault();
              filter('', status);
            }
          }} />
        {query && <IconButton title="清除搜索" onClick={() => { filter('', status); search.current?.focus(); }}><X size={14} /></IconButton>}
      </div>
      <select aria-label="行状态" value={status} onChange={event => filter(query, event.target.value)}>
        <option value="all">全部状态</option><option value="enabled">已启用</option><option value="disabled">已停用</option>
      </select>
      <span role="status">{filtering && '匹配 ' + matches.length + ' 行'}</span>
      {pages > 1 && <div className="table-pages">
        <IconButton title="上一页" disabled={!page} onClick={() => setView({ ...view, page: page - 1 })}><ChevronLeft size={15} /></IconButton>
        <select aria-label="数据页码" value={page} onChange={event => setView({ ...view, page: Number(event.target.value) })}>
          {Array.from({ length: pages }, (_, index) => <option key={index} value={index}>{index + 1} / {pages}</option>)}
        </select>
        <IconButton title="下一页" disabled={page === pages - 1} onClick={() => setView({ ...view, page: page + 1 })}><ChevronRight size={15} /></IconButton>
      </div>}
      <button type="button" disabled={full} onClick={() => setPasting(true)}><ClipboardPaste size={14} />批量粘贴</button>
      <button type="button" disabled={full} onClick={() => insert([{}])}><Plus size={14} />添加行</button>
    </div>
    <div className="table-grid table-rows" ref={grid}>
      <table><thead><tr><th>启用</th>{columns.map(column => <th key={column.id} title={column.id}>{column.name}
        <small>{labels[column.type]} · {column.state ? '随存档' : '定义'}</small></th>)}<th>操作</th></tr></thead>
        <tbody>{visible.map(({ row, index }) => <tr key={row.id} title={row.id} data-table-row={row.id} tabIndex={-1}
          onBlur={event => { if (editing === row.id && !event.currentTarget.contains(event.relatedTarget)) setEditing(''); }}>
          <td><label><input type="checkbox" aria-label={'启用第 ' + (index + 1) + ' 行'} checked={row.enabled}
            onChange={event => updateRow(row.id, event.target.checked ? '启用' : '停用')} />{index + 1}</label></td>
          {columns.map(column => {
            const name = '第 ' + (index + 1) + ' 行 · ' + column.name;
            return <td key={column.id}>{column.targetTableId
              ? <DataRowSelect label={name} choices={choices.get(column.targetTableId)}
                value={Object.hasOwn(row.cells, column.id) ? String(row.cells[column.id]) : undefined} defaultId={String(column.defaultValue)}
                write={value => write(row.id, column, value)} />
              : <Cell column={column} name={name} images={images} value={dataCell(table, row, column)}
                write={value => write(row.id, column, value)} />}</td>;
          })}
          <td><div className="table-row-actions">
            {!filtering && <>
              <IconButton title="上移" disabled={!index} onClick={() => move(row.id, -1)}><ArrowUp size={14} /></IconButton>
              <IconButton title="下移" disabled={index === table.rows.length - 1} onClick={() => move(row.id, 1)}><ArrowDown size={14} /></IconButton>
            </>}
            <IconButton title="复制行" disabled={full} onClick={() => insert([row.cells], row)}><Copy size={14} /></IconButton>
            <IconButton title="删除" onClick={() => updateRow(row.id, '删除')}><Trash2 size={14} /></IconButton>
          </div></td>
        </tr>)}</tbody>
      </table>
      {!matches.length && <div className="table-rows-empty">{filtering ? <>没有匹配的数据行
        <button onClick={() => filter('', 'all')}>清除筛选</button></> : '还没有数据，可添加行或从电子表格批量粘贴。'}</div>}
    </div>
    {pasting && <DataTablePaste table={table} names={names} append={insert} close={() => setPasting(false)} />}
  </>;
}
