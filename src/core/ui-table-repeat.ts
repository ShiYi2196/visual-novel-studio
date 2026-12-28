import type { DataColumn, DataRow, DataTable } from './data-table';
import type { CustomUiPage, Diagnostic, Project, UiComponent } from './model';
import { uiControllerPageInputs } from './ui-controller-page-ports';
import { uiAncestors } from './ui-hierarchy';
import { uiHierarchyDepthLimit, uiObjectParentId } from './ui-object-projection';
import { componentSystemRoles } from './ui-system-role-declarations';

export function uiTablePageAllowed(project: Project, page: CustomUiPage) {
  const definition = project.ui.pageInterfaces?.[page.id];
  return page.id !== project.gameRuntime?.pageId && !definition?.confirmationAdapter && !definition?.dialogActions?.length
    && !componentSystemRoles(page.components, true).length;
}

export function uiTableOwner(peers: readonly UiComponent[], component: UiComponent) {
  return component.tableRepeat ? component : uiAncestors(peers, component.id).find(parent => parent.tableRepeat);
}

export function uiTableColumnFits(component: UiComponent, column: DataColumn) {
  return component.kind === 'image' ? column.type === 'asset' : component.kind === 'text' && column.type !== 'asset';
}

export function uiTableFilterColumn(column: DataColumn) {
  return column.type === 'enum' && !column.state;
}

export const tableControlNames = {
  previous: '上一页', next: '下一页', filter: '切换类别', range: '显示范围', filterLabel: '当前类别', empty: '空列表提示',
} as const;

export type TableControl = NonNullable<UiComponent['tableControl']>;

export function uiTableControlFits(role: TableControl['role'], list?: UiComponent['tableRepeat']) {
  return !!list?.pageSize && (role !== 'filter' && role !== 'filterLabel' || !!list.filterFieldId);
}

export function uiTableControlConflict(component: UiComponent) {
  if (component.kind === 'button') {
    if (component.action || component.recordAction || component.scriptBehaviors?.some(item => item.event === 'click')) {
      return '请先解除按钮的点击动作或点击步骤。';
    }
  } else if (component.kind === 'text') return uiTableSourceConflict(component);
  else return '列表控件只能绑定到按钮或文字。';
}

export function uiTableSourceConflict(component: UiComponent) {
  const inputs = uiControllerPageInputs(component);
  if (component.kind === 'text' && (component.binding || component.propertyControls?.text || inputs?.text)) {
    return '请先解除文字的其他内容来源。';
  }
  if (component.kind === 'image') {
    if (component.imageMode === 'color') return '请先将图像类型切换为图片。';
    if (component.assetParameterId || component.recordImage || component.propertyControls?.image || inputs?.image) {
      return '请先解除图片的其他内容来源。';
    }
  }
}

export interface UiTableTemplate {
  owner: UiComponent;
  table: DataTable;
  rows: DataRow[];
  fields: Map<string, DataColumn>;
}

/** Membership follows authored ownership, including members attached directly to the row object. */
export function uiTablePage(project: Project, page: CustomUiPage, components = page.components) {
  const problems: Diagnostic[] = [];
  const templates = new Map<string, UiTableTemplate>();
  if (!components.some(component => component.tableRepeat || component.tableFieldId || component.tableControl)) return { problems, templates };
  const allowed = uiTablePageAllowed(project, page);
  const byId = new Map(components.map(component => [component.id, component]));
  const tables = new Map(project.dataTables?.map(table => [table.id, table]));
  const report = (component: UiComponent, reason: string, tableId?: string) => {
    problems.push({ severity: 'error', code: 'ui.tableRepeat',
      ui: { page: 'custom', customPageId: page.id, componentId: component.id },
      ...(tableId && { dataTable: { tableId, columnId: component.tableFieldId ?? component.tableRepeat?.filterFieldId } }),
      message: `页面「${page.name}」(${page.id}) / 控件「${component.name || component.text || component.id}」(${component.id}) / ${reason}` });
  };
  for (const owner of components) {
    if (!owner.tableRepeat) continue;
    const { tableId, pageSize, filterFieldId } = owner.tableRepeat;
    const table = tables.get(tableId);
    if (!allowed || owner.page !== 'custom') report(owner, '数据表重复行只支持自定义普通游戏页。', tableId);
    else if (owner.kind !== 'panel' || owner.objectId) report(owner, '请把数据表重复行设置在独立的对象或面板上。', tableId);
    else if (owner.height <= 0) report(owner, '数据表重复行的高度必须大于零。', tableId);
    else if (!table) report(owner, `找不到数据表「${tableId}」，请重新选择。`, tableId);
    else {
      if (filterFieldId && (!pageSize || !table.structure.columns.some(column => column.id === filterFieldId && uiTableFilterColumn(column)))) {
        report(owner, '列表筛选需要启用分页并选择不随存档变化的枚举列。', tableId);
      }
      templates.set(owner.id, { owner, table, rows: table.rows.filter(row => row.enabled), fields: new Map() });
    }
  }
  for (const component of components) {
    if (component.tableControl) {
      const { ownerId, role } = component.tableControl;
      const target = byId.get(ownerId)?.tableRepeat;
      const button = role === 'previous' || role === 'next' || role === 'filter';
      const conflict = uiTableControlConflict(component);
      if (!allowed || !uiTableControlFits(role, target)) report(component, '请重新选择当前页面的分页列表和适用的控件用途。');
      else if (component.kind !== (button ? 'button' : 'text')) report(component, '「' + tableControlNames[role] + '」需要' + (button ? '按钮' : '文字') + '组件。');
      else if (component.repeat || component.tableRepeat || uiAncestors(components, component.id).some(parent => parent.tableRepeat || parent.repeat)) {
        report(component, '请把列表控件放在重复行之外。');
      } else if (conflict) report(component, conflict);
    }
    let owner = component.tableRepeat ? component : undefined;
    let parentId = uiObjectParentId(component);
    for (let depth = 0; parentId && depth <= uiHierarchyDepthLimit; depth++) {
      const parent = byId.get(parentId);
      if (!parent) break;
      if (owner && (parent.tableRepeat || parent.repeat)) {
        if (owner === component) report(component, '数据表重复行不能嵌套在另一重复行里。', owner.tableRepeat?.tableId);
        break;
      }
      if (parent.tableRepeat) owner = parent;
      parentId = uiObjectParentId(parent);
    }
    if (!owner) {
      if (component.tableFieldId) report(component, `字段「${component.tableFieldId}」需要放进数据表重复行。`);
      continue;
    }
    const template = templates.get(owner.id);
    if (!template) continue;
    templates.set(component.id, template);
    const { table } = template;
    const label = `数据表「${table.name}」(${table.id})`;
    if (component.repeat || component.recordAction || component.recordImage) {
      report(component, label + '的重复行不能混用系统记录列表。', table.id);
    } else if (!['panel', 'text', 'image', 'button'].includes(component.kind) || component.audioSource || component.stageDisplay || component.dialogueIndicator) {
      report(component, label + '的重复行只支持面板、文字、图片和按钮。', table.id);
    }
    const fieldId = component.tableFieldId;
    if (!fieldId) continue;
    const column = table.structure.columns.find(item => item.id === fieldId);
    const conflict = uiTableSourceConflict(component);
    if (!column) report(component, `${label}中找不到字段「${fieldId}」。`, table.id);
    else if (!uiTableColumnFits(component, column)) {
      report(component, `${label}的字段「${column.name}」(${fieldId}, ${column.type})应绑定到${column.type === 'asset' ? '图片' : '文字'}组件。`, table.id);
    } else if (conflict) report(component, label + ' / ' + column.name + ' / ' + conflict, table.id);
    else template.fields.set(component.id, column);
  }
  return { problems, templates };
}

export function uiTableProblems(project: Project): Diagnostic[] {
  const problems = project.ui.customPages.flatMap(page => uiTablePage(project, page).problems);
  function checkSystem(components: UiComponent[], instanceId?: string) {
    for (const component of components) if (component.tableRepeat || component.tableFieldId || component.tableControl) {
      problems.push({ severity: 'error', code: 'ui.tableRepeat', ui: { page: component.page, componentId: component.id, instanceId },
        message: `系统页「${component.page}」控件「${component.name || component.id}」(${component.id}) 的数据表绑定只支持自定义普通游戏页。` });
    }
  }
  checkSystem(project.ui.components);
  for (const instance of project.ui.instances ?? []) checkSystem(instance.components, instance.id);
  return problems;
}
