import { Table2 } from 'lucide-react';
import { tablePageSizeLimit, type DataTable } from '../core/data-table';
import type { CustomUiPage, Project, UiComponent } from '../core/model';
import { setUiTableControl, setUiTableField, setUiTableList, setUiTableRepeat, type uiTableAuthoring } from '../core/ui-table-authoring';
import { tableControlNames, uiTableColumnFits, uiTableControlFits, uiTableFilterColumn, uiTablePageAllowed, type TableControl } from '../core/ui-table-repeat';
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
  const filters = selected?.structure.columns.filter(uiTableFilterColumn) ?? [];
  const problem = tables.length ? authoring.rowProblem(component, (selected ?? tables[0]).id) : undefined;
  if (!repeat && problem) return null;
  return <UiPropertyGroup id="table-repeat" title="数据表重复行" icon={<Table2 size={15} />} defaultOpen={!!repeat}
    searchKeywords={['数据来源', '行间距', '绑定数据表', '重复行字段', '分页', '滚动', '筛选字段', '每页行数']} summary={selected?.name ?? (repeat ? '已失效' : undefined)}>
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
      <Field label="分页浏览" hint="滚轮每次移动一行。关闭分页会解除本列表的翻页、筛选和提示控件。">
        <input type="checkbox" aria-label="分页浏览" checked={!!repeat?.pageSize} onChange={event => {
          const size = event.currentTarget.checked ? 3 : undefined;
          edit((target, draft) => setUiTableList(draft, page.id, target.id, size), { separate: true });
        }} />
      </Field>
      {repeat?.pageSize && <>
        <Field label="每页行数" hint="当画面或父对象的裁剪区域放不下时，按能完整显示的行数翻页。"><NumberInput aria-label="每页行数" min={1} max={tablePageSizeLimit} step={1} value={repeat.pageSize} onChange={event => {
          const size = event.target.valueAsNumber;
          if (Number.isInteger(size) && size >= 1 && size <= tablePageSizeLimit) {
            edit((target, draft) => setUiTableList(draft, page.id, target.id, size, repeat.filterFieldId));
          }
        }} /></Field>
        <Field label="筛选字段" layout="stacked" hint="仅可选择不随存档变化的枚举列。取消筛选会解除切换类别和当前类别的绑定。">
          <select aria-label="筛选字段" value={repeat.filterFieldId ?? ''} disabled={!filters.length && !repeat.filterFieldId} onChange={event => {
            const field = event.currentTarget.value;
            edit((target, draft) => setUiTableList(draft, page.id, target.id, repeat.pageSize, field || undefined), { separate: true });
          }}>
            <option value="">{filters.length ? '不筛选' : '无可用枚举列'}</option>
            {repeat.filterFieldId && !filters.some(column => column.id === repeat.filterFieldId) && <option disabled value={repeat.filterFieldId}>已失效 · {repeat.filterFieldId}</option>}
            {filters.map(column => <option key={column.id} value={column.id}>{column.name}</option>)}
          </select>
        </Field>
      </>}
      <p className="ui-field-help">已启用 {selected.rows.filter(row => row.enabled).length} 行。{repeat?.pageSize
        ? '在行外按钮或文字的「列表控件」中设置用途。新按钮请先把「点击时」设为「无操作」。'
        : '在本对象或子对象的文字、图片组件中选择「重复行字段」。'}</p>
    </>}
  </UiPropertyGroup>;
}

export function UiTableControlField({ pageId, member, authoring, edit }: {
  pageId: string; member: UiComponent; authoring: ReturnType<typeof uiTableAuthoring>; edit: EditUiComponent;
}) {
  const control = member.tableControl;
  if (member.kind !== 'button' && member.kind !== 'text' || !control && !authoring.lists.length) return null;
  const problem = authoring.controlProblem(member);
  if (problem && !control) return null;
  const roles: TableControl['role'][] = member.kind === 'button' ? ['previous', 'next', 'filter'] : ['range', 'filterLabel', 'empty'];
  const groups = authoring.lists.map(list => ({ name: list.name || list.id, id: list.id,
    roles: roles.filter(role => uiTableControlFits(role, list.tableRepeat)) }));
  const value = control ? control.ownerId + ':' + control.role : '';
  const missing = control && !groups.some(list => list.id === control.ownerId && list.roles.includes(control.role));
  return <>
    <Field label="列表控件" layout="stacked" hint={member.kind === 'button' ? '点击后翻页或依次切换枚举类别。' : '空列表提示会在当前列表没有匹配行时显示本组件的文字。'}>
      <select aria-label="列表控件" value={value} onChange={event => {
        const [ownerId, role] = event.currentTarget.value.split(':');
        const next = ownerId ? { ownerId, role: role as TableControl['role'] } : undefined;
        edit((target, draft) => setUiTableControl(draft, pageId, target.id, next), { separate: true });
      }}>
        <option value="">不关联列表</option>
        {missing && <option value={value} disabled>已失效 · {tableControlNames[control.role]}</option>}
        {groups.map(list => <optgroup key={list.id} label={list.name} disabled={!!problem}>
          {list.roles.map(role => <option key={role} value={list.id + ':' + role}>{list.name} · {tableControlNames[role]}</option>)}
        </optgroup>)}
      </select>
    </Field>
    {problem && <p className="ui-field-help" role="alert">{problem}</p>}
  </>;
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
