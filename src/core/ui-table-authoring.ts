import type { CustomUiPage, Project, UiComponent } from './model';
import { dataTableProjectFormat, requireProjectFormat, tableListProjectFormat } from './project-format';
import { tablePageSizeLimit } from './data-table-schema';
import { indexUiAuthorRoutes } from './ui-author-routes';
import { resolveUiControllerPage } from './ui-controller-routes';
import { uiControllerWritesContent } from './ui-controller-schema';
import { uiAncestors, uiSubtreeIds } from './ui-hierarchy';
import { assertUnlocked, type TemplatePage } from './ui-object-authoring';
import { uiTableColumnFits, uiTableControlConflict, uiTableControlFits, uiTableFilterColumn, uiTableOwner, uiTablePage, uiTablePageAllowed, uiTableSourceConflict, type TableControl } from './ui-table-repeat';

export function uiTableAuthoring(project: Project, page: CustomUiPage) {
  let projection: ReturnType<typeof resolveUiControllerPage> | undefined;
  const projected = () => projection ??= resolveUiControllerPage(project, page.components, page.id, { deferActive: true });
  let displays: Map<string, UiComponent> | undefined;
  let routes: ReturnType<typeof indexUiAuthorRoutes> | undefined;
  const rowProblems = new Map<string, string | undefined>();

  function rowProblem(owner: UiComponent, tableId: string) {
    const key = owner.id + '/' + tableId;
    if (rowProblems.has(key)) return rowProblems.get(key);
    const row = uiSubtreeIds(page.components, owner.id);
    // Validate the authored and projected subtrees. The change of table handles existing fields separately.
    const check = (components: UiComponent[]) => {
      const proposed = components.map(component => {
        if (component.id === owner.id) return { ...component, tableRepeat: { tableId }, tableFieldId: undefined };
        return component.tableFieldId && row.has(component.id) ? { ...component, tableFieldId: undefined } : component;
      });
      return uiTablePage(project, page, proposed).problems.find(issue => issue.ui?.componentId && row.has(issue.ui.componentId))?.message;
    };
    const problem = check(page.components) ?? check(projected().components);
    rowProblems.set(key, problem);
    return problem;
  }

  function tableFor(component: UiComponent) {
    const owner = uiTableOwner(page.components, component);
    if (!owner?.tableRepeat) return;
    const table = project.dataTables?.find(item => item.id === owner.tableRepeat?.tableId);
    if (table && !rowProblem(owner, table.id)) return table;
  }

  function fieldSourceProblem(component: UiComponent) {
    const direct = uiTableSourceConflict(component);
    if (direct) return direct;
    displays ??= new Map(projected().components.map(item => [item.id, item]));
    const display = displays.get(component.id);
    const projectedProblem = display && uiTableSourceConflict(display);
    if (projectedProblem) return projectedProblem;
    routes ??= indexUiAuthorRoutes(project, page.components, page.id, projected());
    if (routes.get(component.id)?.some(({ route }) => uiControllerWritesContent(route, component))) {
      return '请先解除此组件的内容接线。';
    }
  }

  const lists = uiTablePageAllowed(project, page) ? page.components.filter(item => item.tableRepeat?.pageSize) : [];
  function controlProblem(component: UiComponent) {
    if (component.repeat || component.tableRepeat || uiAncestors(page.components, component.id).some(item => item.tableRepeat || item.repeat)) {
      return '请在重复行外添加列表控件。';
    }
    const conflict = uiTableControlConflict(component);
    if (conflict) return conflict;
    if (component.kind === 'text') return fieldSourceProblem(component);
    if (projected().actionTargets?.has(component.id)) return '请先解除按钮的动作接线。';
  }
  return { rowProblem, tableFor, fieldSourceProblem, lists, controlProblem };
}

export function uiTableSystemRepeatProblem(components: readonly UiComponent[], component: UiComponent): string | undefined {
  if (uiTableOwner(components, component)) return '此对象已在数据表重复行中，请先取消数据表重复。';
  const row = uiSubtreeIds(components, component.id);
  if (components.some(item => item.tableRepeat && row.has(item.id))) return '子对象中已有数据表重复行，请先取消该重复。';
}

function tableTarget(project: Project, pageId: string, componentId: string) {
  const page = project.ui.customPages.find(item => item.id === pageId);
  const component = page?.components.find(item => item.id === componentId);
  if (!page || !component) throw new Error('请选择自定义页面上的对象或组件。');
  const scope: TemplatePage = { page: 'custom', components: page.components, local: page.components };
  assertUnlocked(scope, component);
  return { page, scope, component };
}

export function setUiTableRepeat(project: Project, pageId: string, ownerId: string, tableId: string) {
  const { page, scope, component: owner } = tableTarget(project, pageId, ownerId);
  const table = project.dataTables?.find(item => item.id === tableId);
  const authoring = uiTableAuthoring(project, page);
  if (tableId) {
    if (!table) throw new Error('请重新选择数据表。');
    const problem = authoring.rowProblem(owner, tableId);
    if (problem) throw new Error(problem);
  } else if (!owner.tableRepeat) return;
  const row = uiSubtreeIds(page.components, ownerId);
  const clear = page.components.filter(component => {
    if (!component.tableFieldId || !row.has(component.id)) return false;
    const current = uiTableOwner(page.components, component);
    if (current && current.id !== ownerId) return false;
    const column = table?.structure.columns.find(item => item.id === component.tableFieldId);
    return !column || !uiTableColumnFits(component, column) || !!authoring.fieldSourceProblem(component);
  });
  const next = table && { ...owner.tableRepeat, tableId };
  if (next?.filterFieldId && !table?.structure.columns.some(column => column.id === next.filterFieldId && uiTableFilterColumn(column))) {
    delete next.filterFieldId;
  }
  for (const component of clear) assertUnlocked(scope, component);
  clearTableControls(scope, ownerId, next);
  for (const component of clear) delete component.tableFieldId;
  if (next) {
    owner.tableRepeat = next;
    requireProjectFormat(project, dataTableProjectFormat);
  } else delete owner.tableRepeat;
}

function clearTableControls(scope: TemplatePage, ownerId: string, next?: UiComponent['tableRepeat']) {
  const affected = scope.components.filter(item => item.tableControl?.ownerId === ownerId && !uiTableControlFits(item.tableControl.role, next));
  for (const item of affected) assertUnlocked(scope, item);
  for (const item of affected) delete item.tableControl;
}

export function setUiTableList(project: Project, pageId: string, ownerId: string, pageSize?: number, filterFieldId?: string) {
  const { scope, component } = tableTarget(project, pageId, ownerId);
  const repeat = component.tableRepeat;
  if (!repeat) throw new Error('请先绑定重复行数据表。');
  if (pageSize !== undefined && (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > tablePageSizeLimit)) {
    throw new Error('每页行数应为 1 到 ' + tablePageSizeLimit + ' 的整数。');
  }
  const table = project.dataTables?.find(item => item.id === repeat.tableId);
  if (filterFieldId && (!pageSize || !table?.structure.columns.some(column => column.id === filterFieldId && uiTableFilterColumn(column)))) {
    throw new Error('请选择不随存档变化的枚举列。');
  }
  const next = { ...repeat, pageSize, filterFieldId };
  if (!pageSize) delete next.pageSize;
  if (!filterFieldId) delete next.filterFieldId;
  clearTableControls(scope, ownerId, next);
  component.tableRepeat = next;
  if (pageSize) requireProjectFormat(project, tableListProjectFormat);
}

export function setUiTableControl(project: Project, pageId: string, componentId: string, control?: TableControl) {
  const { page, component } = tableTarget(project, pageId, componentId);
  if (!control) {
    delete component.tableControl;
    return;
  }
  const problem = uiTableAuthoring(project, page).controlProblem(component);
  if (problem) throw new Error(problem);
  const proposed = page.components.map(item => item.id === componentId ? { ...item, tableControl: control } : item);
  const issue = uiTablePage(project, page, proposed).problems.find(item => item.ui?.componentId === componentId);
  if (issue) throw new Error(issue.message);
  component.tableControl = control;
  requireProjectFormat(project, tableListProjectFormat);
}

export function setUiTableField(project: Project, pageId: string, componentId: string, fieldId: string) {
  const { page, component } = tableTarget(project, pageId, componentId);
  if (!fieldId) {
    delete component.tableFieldId;
    return;
  }
  const authoring = uiTableAuthoring(project, page);
  const table = authoring.tableFor(component);
  const column = table?.structure.columns.find(item => item.id === fieldId);
  if (!column || !uiTableColumnFits(component, column)) throw new Error('请重新选择适合此组件的重复行字段。');
  const conflict = authoring.fieldSourceProblem(component);
  if (conflict) throw new Error(conflict);
  component.tableFieldId = fieldId;
  requireProjectFormat(project, dataTableProjectFormat);
}
