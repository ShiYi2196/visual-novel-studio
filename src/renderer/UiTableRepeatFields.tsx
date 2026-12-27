import { Table2 } from 'lucide-react';
import type { DataTable } from '../core/data-table';
import type { CustomUiPage, Project, UiComponent } from '../core/model';
import { setUiTableField, setUiTableRepeat, type uiTableAuthoring } from '../core/ui-table-authoring';
import { uiTableColumnFits, uiTablePageAllowed } from '../core/ui-table-repeat';
import { Field } from './components';
import type { EditUiComponent } from './editor';
import { NumberInput } from './NumberInput';
import { UiPropertyGroup } from './UiPropertyGroup';

export function UiTableRepeatFields({ project, page, component, authoring, edit }: {
  project: Project; page: CustomUiPage; component: UiComponent; authoring: ReturnType<typeof uiTableAuthoring>; edit: EditUiComponent;
}) {
  const tables = project.dataTables ?? [];
  const repeat = component.tableRepeat;
  if (!repeat && (!tables.length || !uiTablePageAllowed(project, page))) return null;
  const selected = tables.find(table => table.id === repeat?.tableId);
  const problem = tables.length ? authoring.rowProblem(component, (selected ?? tables[0]).id) : undefined;
  if (!repeat && problem) return null;
  return <UiPropertyGroup id="table-repeat" title="数据表重复行" icon={<Table2 size={15} />} defaultOpen={!!repeat}
    searchKeywords={['数据来源', '行间距', '绑定数据表', '重复行字段']} summary={selected?.name ?? (repeat ? '已失效' : undefined)}>
    <Field label="数据表" layout="stacked" hint="每条启用的记录会显示一行。更换数据表时只保留标识相同且适用的字段，取消重复会解除行内的字段绑定。">
      <select aria-label="重复行数据表" value={repeat?.tableId ?? ''} onChange={event => {
        const tableId = event.currentTarget.value;
        edit((target, draft) => setUiTableRepeat(draft, page.id, target.id, tableId), { separate: true });
      }}>
        <option value="">不重复</option>
        {repeat && !selected && <option disabled value={repeat.tableId}>已失效 · {repeat.tableId}</option>}
        {tables.map(table => <option key={table.id} value={table.id} disabled={!!problem} title={table.id}>{table.name}</option>)}
      </select>
    </Field>
    {problem ? <p className="ui-field-help" role="alert">{problem}</p> : selected && <>
      <Field label="行间距 px"><NumberInput aria-label="数据表行间距" min={0} max={4096} value={repeat?.gap ?? 0} onChange={event => {
        const gap = Math.min(4096, Math.max(0, Number(event.target.value)));
        edit(target => { if (target.tableRepeat) target.tableRepeat.gap = gap || undefined; });
      }} /></Field>
      <p className="ui-field-help">已启用 {selected.rows.filter(row => row.enabled).length} 行。在本对象或子对象的文字、图片组件中选择「重复行字段」。</p>
    </>}
  </UiPropertyGroup>;
}

export function UiTableField({ table, pageId, member, authoring, edit }: {
  table?: DataTable; pageId: string; member: UiComponent; authoring: ReturnType<typeof uiTableAuthoring>; edit: EditUiComponent;
}) {
  if (member.kind !== 'text' && member.kind !== 'image') return null;
  const fieldId = member.tableFieldId;
  if (!fieldId && (!table || member.imageMode === 'color')) return null;
  const columns = table?.structure.columns.filter(column => uiTableColumnFits(member, column)) ?? [];
  const conflict = authoring.fieldSourceProblem(member);
  const reason = conflict ?? (!table ? '请先修复所属对象的数据表。' : !columns.length ? '表中没有适合此组件的字段。' : undefined);
  return <>
    <Field label="重复行字段" layout="stacked" hint={table && '从「' + table.name + '」读取当前行。解除绑定后恢复原有内容。'}>
      <select aria-label="重复行字段" value={fieldId ?? ''} disabled={!fieldId && !!reason} onChange={event => {
        const next = event.currentTarget.value;
        edit((target, draft) => setUiTableField(draft, pageId, target.id, next), { separate: true });
      }}>
        <option value="">不绑定字段</option>
        {fieldId && !columns.some(column => column.id === fieldId) && <option disabled value={fieldId}>已失效 · {fieldId}</option>}
        {columns.map(column => <option key={column.id} value={column.id} disabled={!!reason} title={column.id}>{column.name}</option>)}
      </select>
    </Field>
    {reason && <p className="ui-field-help">{reason}</p>}
  </>;
}
