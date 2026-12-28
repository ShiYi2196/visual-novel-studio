import { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import { dataTableRemovalImpact, removeDataTableMember } from '../core/data-table-removal';
import { createTableFromStructure } from '../core/content-browser';
import { copyEnumColumn, dataTableColumnLimit, type DataColumn, type DataTable } from '../core/data-table';
import { dataRowChoices, DataRowSelect } from './DataRowSelect';
import { createTableShop, tableShopProblem } from '../core/data-table-shop';
import { makeId, type Project } from '../core/model';
import type { Commit } from './editor';
import { IconButton } from './components';
import { Cell, labels } from './DataTableCell';
import { DataTableRows, initialRowView } from './DataTableRows';
import './data-table.css';

interface Props {
  project: Project; id: string; commit: Commit; onClose: () => void; onOpenPage: (id: string) => void;
  onOpenTable: (id: string) => void;
}

export function DataTableEditor({ project, id, commit, onClose, onOpenPage, onOpenTable }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [structure, showStructure] = useState(false);
  const [rowView, setRowView] = useState(initialRowView);
  const [type, setType] = useState<DataColumn['type']>('string');
  const [newTarget, setNewTarget] = useState('');
  const [enumKey, setEnumKey] = useState('');
  const enumerations = useMemo(() => type === 'enum' ? project.dataTables?.flatMap(source =>
    source.structure.columns.filter(column => column.enumeration).map(column => ({
      key: source.id + ':' + column.id, label: source.name + ' / ' + column.name, column,
    }))) ?? [] : [], [type, project.dataTables]);
  const fromEnum = enumerations.find(item => item.key === enumKey);
  const [notice, setNotice] = useState('');
  const [start, setStart] = useState(false);
  const table = project.dataTables?.find(item => item.id === id);
  const filterColumns = useMemo(() => {
    const fields = new Set<string>();
    for (const page of project.ui.customPages) {
      for (const { tableRepeat } of page.components) {
        if (tableRepeat?.tableId === id && tableRepeat.filterFieldId) fields.add(tableRepeat.filterFieldId);
      }
    }
    return fields;
  }, [project.ui.customPages, id]);
  const targetId = project.dataTables?.some(item => item.id === newTarget) ? newTarget : id;
  const choices = useMemo(() => {
    const used = new Set(table?.structure.columns.map(column => column.targetTableId));
    return new Map(project.dataTables?.filter(item => used.has(item.id)).map(item => [item.id, dataRowChoices(item)]));
  }, [project.dataTables, table]);
  const images = useMemo(() => project.assets.filter(asset => asset.kind === 'image'), [project.assets]);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  function edit(label: string, update: (table: DataTable) => void, separate = false) {
    setNotice('');
    return commit(label, draft => {
      const target = draft.dataTables?.find(item => item.id === id);
      if (target) update(target);
    }, { separate }) !== false;
  }
  function addColumn() {
    edit('添加数据列', target => {
      if (fromEnum) {
        const copy = copyEnumColumn(fromEnum.column);
        const labels = new Set(target.structure.columns.map(column => column.name));
        for (let i = 2; labels.has(copy.name); i++) {
          const suffix = ' ' + i;
          copy.name = fromEnum.column.name.slice(0, 120 - suffix.length).trimEnd() + suffix;
        }
        target.structure.columns.push(copy);
        target.version++;
        return;
      }
      const optionId = makeId('option');
      target.structure.columns.push({ id: makeId('column'), name: '新' + labels[type] + '列', type, state: false,
        ...(type === 'tableRow' && { targetTableId: targetId }),
        defaultValue: type === 'number' ? 0 : type === 'boolean' ? false : type === 'enum' ? optionId : '',
        ...(type === 'enum' && { enumeration: { id: makeId('enum'), name: '新枚举', options: [{ id: optionId, name: '选项 1' }] } }) });
      target.version++;
    }, true);
  }
  function newTable() {
    try {
      let created = '';
      const saved = commit('按结构新建数据表', draft => { created = createTableFromStructure(draft, id); }, { separate: true });
      if (saved !== false && created) onOpenTable(created);
    } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
  }
  function targetSelect(label: string, selected: string, change: (id: string) => void) {
    return <select aria-label={label} value={selected} onChange={event => change(event.target.value)}>
      {!project.dataTables?.some(item => item.id === selected) && <option value={selected} disabled>已失效 · {selected}</option>}
      {project.dataTables?.map(item => <option key={item.id} value={item.id} title={item.id}>{item.name}{item.id === id ? '（本表）' : ''}</option>)}
    </select>;
  }
  function changeTarget(column: DataColumn, nextId: string) {
    if (column.targetTableId === nextId) return;
    edit('更换行引用目标表', target => {
      const field = target.structure.columns.find(item => item.id === column.id)!;
      field.targetTableId = nextId;
      field.defaultValue = '';
      for (const row of target.rows) delete row.cells[field.id];
      target.version++;
    }, true);
  }
  function removeMember(column: DataColumn, optionId?: string) {
    if (!table) return;
    const removal = { columnId: column.id, optionId };
    const impact = dataTableRemovalImpact(project, table, removal);
    if (impact.problem) {
      setNotice(impact.problem);
      return;
    }
    const option = column.enumeration?.options.find(item => item.id === optionId);
    const label = option ? '枚举项“' + option.name + '”' : '列“' + column.name + '”';
    const detail = optionId === undefined ? '将同时删除 ' + impact.explicitCells + ' 个已填写的单元格。' : '';
    if (!window.confirm('删除' + label + '？' + detail + '此操作可撤销。')) return;
    edit('删除' + label, target => removeDataTableMember(project, target, removal), true);
  }
  function shop() {
    try {
      let pageId = '';
      if (commit('生成商店与购买蓝图', draft => { pageId = createTableShop(draft, id, start).pageId; }, { separate: true }) !== false && pageId) {
        onOpenPage(pageId);
      }
    } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
  }
  const columns = table?.structure.columns ?? [];
  const pages = project.ui.customPages.filter(page => page.components.some(component => component.tableRepeat?.tableId === id));
  return <dialog ref={ref} className="data-table-editor" aria-label="数据表编辑器" onCancel={event => { event.preventDefault(); onClose(); }}>
    <header><h2>数据表</h2>
      {table && <><input aria-label="表名" maxLength={120} value={table.name} onChange={event => {
        const name = event.target.value;
        if (name.trim()) edit('数据表名称', target => { target.name = name; });
      }} />
      {structure && <label>结构名<input aria-label="行结构名称" maxLength={120} value={table.structure.name} onChange={event => {
        const name = event.target.value;
        if (name.trim()) edit('修改行结构名称', target => { target.structure.name = name; });
      }} /></label>}
      <span title={id}>{!structure && table.structure.name + ' · '}版本 {table.version}</span>
      <button type="button" onClick={newTable} title="复制列定义、枚举和默认值，新表从零行开始">按此结构新建表</button></>}
      <IconButton title="关闭数据表" onClick={onClose}><X size={16} /></IconButton>
    </header>
    {!table ? <p>这张表已移除，可撤销或关闭窗口。</p> : <>
      <div className="table-tools">
        <button aria-pressed={!structure} onClick={() => showStructure(false)}>数据行 ({table.rows.length})</button>
        <button aria-pressed={structure} onClick={() => showStructure(true)}>列定义 ({columns.length})</button>
        <input aria-label="表说明" placeholder="表说明" maxLength={4000} value={table.description} onChange={event => edit('数据表说明', target => { target.description = event.target.value; })} />
      </div>
      {!structure ? <DataTableRows table={table} project={project} edit={edit} warn={setNotice}
        images={images} choices={choices} view={rowView} setView={setRowView} /> :
        <div className="table-grid"><table>
          <thead><tr><th>列名</th><th>类型</th><th>随存档</th><th>默认值</th><th>枚举选项 / 目标表</th><th>操作</th></tr></thead>
          <tbody>{columns.map((column, index) => {
            const patch = (apply: (column: DataColumn) => void, separate = false) => edit('修改列定义', target => apply(target.structure.columns[index]), separate);
            return <tr key={column.id} title={column.id}>
              <td><input aria-label={'第 ' + (index + 1) + ' 列名称'} maxLength={120} value={column.name}
                onChange={event => { if (event.target.value.trim()) patch(item => { item.name = event.target.value; }); }} /></td>
              <td>{labels[column.type]}</td>
              <td><input aria-label={column.name + '随存档'} type="checkbox" checked={column.state}
                disabled={!column.state && filterColumns.has(column.id)}
                title={filterColumns.has(column.id) ? '此列用于列表筛选。请先在「界面」中解除筛选字段。' : undefined}
                onChange={event => patch(item => { item.state = event.target.checked; }, true)} /></td>
              <td>{column.targetTableId
                ? <DataRowSelect label={column.name + '默认值'} choices={choices.get(column.targetTableId)} value={String(column.defaultValue)}
                  write={value => patch(item => { item.defaultValue = value ?? ''; }, true)} />
                : <Cell column={column} name={column.name + '默认值'} value={column.defaultValue} images={images} write={value => patch(item => { item.defaultValue = value; })} />}</td>
              <td>{column.targetTableId && <>
                {targetSelect(column.name + '目标表', column.targetTableId, next => changeTarget(column, next))}
                {(column.defaultValue || table.rows.some(row => row.cells[column.id])) && <small>更换目标表会清空本列引用，可撤销</small>}
              </>}
              {column.enumeration && <div className="table-options">
                <label>枚举名<input aria-label={column.name + '枚举名称'} maxLength={120} value={column.enumeration.name}
                  onChange={event => {
                    const name = event.target.value;
                    if (name.trim()) patch(item => { item.enumeration!.name = name; });
                  }} /></label>
                {column.enumeration.options.map((option, i) => <div className="table-option" key={option.id}>
                  <input title={option.id} aria-label={column.name + '选项 ' + (i + 1)}
                    value={option.name} maxLength={120} onChange={event => { if (event.target.value.trim()) patch(item => { item.enumeration!.options[i].name = event.target.value; }); }} />
                  <button type="button" aria-label={'删除' + column.name + '选项 ' + (i + 1)} onClick={() => removeMember(column, option.id)}><Trash2 size={14} />删除</button>
                </div>)}
                <button disabled={column.enumeration.options.length >= 256} onClick={() => patch(item => {
                  const options = item.enumeration!.options;
                  options.push({ id: makeId('option'), name: '选项 ' + (options.length + 1) });
                }, true)}>添加选项</button>
              </div>}</td>
              <td><button type="button" aria-label={'删除列“' + column.name + '”'} onClick={() => removeMember(column)}><Trash2 size={14} />删除列</button></td>
            </tr>;
          })}</tbody>
        </table></div>}
      {notice && <p role="alert">{notice}</p>}
      <footer>
        {structure && <><select aria-label="新列类型" value={type} onChange={event => setType(event.target.value as DataColumn['type'])}>
          {Object.entries(labels).map(([key, value]) => <option key={key} value={key}>{value}</option>)}</select>
          {type === 'tableRow' && <label>目标表{targetSelect('新列目标表', targetId, setNewTarget)}</label>}
          {enumerations.length > 0 && <label>枚举来源<select aria-label="枚举来源" value={fromEnum?.key ?? ''} onChange={event => setEnumKey(event.target.value)}>
            <option value="">新建枚举</option>
            {enumerations.map(item => <option key={item.key} value={item.key} title={item.column.enumeration?.name}>复制自 {item.label}</option>)}
          </select></label>}
          <button disabled={columns.length >= dataTableColumnLimit} onClick={addColumn}><Plus size={14} />添加列</button></>}
        <span>Ctrl+S 保存工程</span>
        {pages.length > 1 && <select aria-label="打开关联页面" value="" onChange={event => onOpenPage(event.target.value)}>
          <option value="" disabled>打开关联页面（{pages.length}）</option>
          {pages.map(page => <option key={page.id} value={page.id}>{page.name}</option>)}
        </select>}
        {pages.length === 1 && <button onClick={() => onOpenPage(pages[0].id)}>打开{pages[0].name}</button>}
        {!pages.length && !tableShopProblem(table) && <>
          {!project.scriptText && <label><input type="checkbox" checked={start} onChange={event => setStart(event.target.checked)} />新游戏时打开</label>}
          <button className="primary" onClick={shop}>生成商店玩法</button>
        </>}
      </footer>
    </>}
  </dialog>;
}
