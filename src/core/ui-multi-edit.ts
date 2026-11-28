import { effectiveUiComponents, localUiComponents, uiComponentLimit, type Project, type UiComponent, type VariableValue } from './model';
import { cloneData } from './project-mutation';
import { applyUiDesignProperty, readUiDesignProperty, resetUiDesignProperty, uiDesignPropertyApplies } from './ui-design-properties';
import { componentName } from './ui-names';
import { uiObjectParentId } from './ui-object-projection';
import { uiPropertyValueProblem } from './ui-properties';
import { uiPropertyControlFor, uiPropertyControlModes, uiPropertyControlProblem } from './ui-property-control';
import { createUiAuthorActivityReader, isUiAuthorStateProperty, resetUiAuthorState, setUiAuthorState, uiAuthorStateProperties, uiOffersDisplayState } from './ui-author-state';
import { indexUiAuthorRoutes } from './ui-author-routes';
import { uiPageInterface, uiPageParameterDefault } from './ui-page-interface';
import { requireProjectFormat, uiConfirmationProjectFormat } from './project-format';

export const uiMultiProperties = [...uiAuthorStateProperties, 'opacity', 'font', 'fontSize', 'textColor'] as const;
export type UiMultiProperty = typeof uiMultiProperties[number];
export interface UiMultiEditScope { projectId: string; page: UiComponent['page']; ownerId?: string }
export type UiMultiEdit = { property: UiMultiProperty; mode: 'set'; value: VariableValue } | { property: UiMultiProperty; mode: 'reset' };
export interface UiMultiEditProblem { id?: string; property?: UiMultiProperty; message: string }
export interface UiMultiTargetValue {
  id: string;
  name: string;
  value: VariableValue;
  designValue: VariableValue;
  source: string;
  sourceKey: string;
  inherited: boolean;
  canReset: boolean;
  problem?: string;
}
export interface UiMultiField {
  property: UiMultiProperty;
  value?: VariableValue;
  mixed: boolean;
  mixedSources: boolean;
  targets: UiMultiTargetValue[];
  problems: UiMultiEditProblem[];
  canReset: boolean;
}
export interface UiMultiSelection {
  ids: string[];
  stateFields: UiMultiField[];
  fields: UiMultiField[];
  inheritedCount: number;
  problems: UiMultiEditProblem[];
  textUnavailable: boolean;
  textProblems: UiMultiEditProblem[];
}
interface SelectionContext {
  ids: string[];
  byId: ReadonlyMap<string, UiComponent>;
  localIds: ReadonlySet<string>;
  localCount: number;
  targets: UiComponent[];
  textMembers: ReadonlyMap<string, UiComponent[]>;
  displayState: (component: UiComponent) => boolean;
  visibilitySource: (id: string) => { name: string; key: string; value?: boolean } | undefined;
  problems: UiMultiEditProblem[];
}

function displaysOwnText(component: UiComponent): boolean {
  return component.kind === 'text' || component.kind === 'button' && !component.skin?.hideText;
}

/** Repeated/native captions are a different editing surface, even at the same property ID. */
export function uiMultiPropertyApplies(project: Project, component: UiComponent, property: UiMultiProperty): boolean {
  if (property === 'active') return true;
  if (property === 'visible') return !component.pageAudio && !component.pageSound;
  return (property === 'opacity' || displaysOwnText(component)) && uiDesignPropertyApplies(component, property, project);
}

function visibilitySourceReader(project: Project, pageId: string, peers: UiComponent[]): SelectionContext['visibilitySource'] {
  let authored: ReturnType<typeof indexUiAuthorRoutes> | undefined, inactive: ReturnType<typeof createUiAuthorActivityReader> | undefined;
  return id => {
    authored ??= indexUiAuthorRoutes(project, peers, pageId);
    let paused: ReturnType<SelectionContext['visibilitySource']>;
    for (const { route, owner, target, behavior } of authored.get(id) ?? []) {
      if ((route.kind !== 'display' && route.kind !== 'pageInput') || route.property !== 'visible') continue;
      inactive ??= createUiAuthorActivityReader(project, peers);
      const off = (behavior ? owner.scriptBehaviors?.find(instance => instance.id === behavior.behaviorId)?.enabled === false : owner.controller?.enabled === false) || !!inactive(owner) || !!inactive(target);
      const input = route.kind === 'pageInput' ? uiPageInterface(project, route.pageId)?.inputs.find(item => item.id === route.parameterId) : undefined;
      const parameter = route.kind === 'display' ? project.variables.find(item => item.id === route.parameterId) : undefined;
      const value = input ? uiPageParameterDefault(input) : parameter?.initial;
      const name = `${componentName(owner)} · ${behavior ? '自定义组件' : '页面控制器'} · ${input?.name ?? parameter?.name ?? route.parameterId}`;
      const key = JSON.stringify([owner.id, behavior?.behaviorId, route]);
      if (!off) return { key, name, value: typeof value === 'boolean' ? value : undefined };
      paused ??= { key, name: name + '（已暂停）' };
    }
    return paused;
  };
}

function selectionContext(project: Project, scope: UiMultiEditScope, selectedIds: readonly string[]): SelectionContext {
  const ids = [...new Set(selectedIds)], problems: UiMultiEditProblem[] = [];
  const fail = (message: string): SelectionContext => ({ ids, byId: new Map(), localIds: new Set(), localCount: 0, targets: [], textMembers: new Map(), displayState: () => false, visibilitySource: () => undefined, problems: [{ message }] });
  if (project.id !== scope.projectId) return fail('工程已切换，请重新选择控件。');
  if (ids.length < 2) return fail('请选择至少两个控件进行共同属性编辑。');
  const custom = scope.page === 'custom' ? project.ui.customPages.find(page => page.id === scope.ownerId) : undefined;
  if (scope.page === 'custom' && !custom) return fail('自定义页面已不存在，请重新选择。');
  if (scope.page !== 'custom' && (project.ui.activeInstanceId !== scope.ownerId
    || scope.ownerId !== undefined && !project.ui.instances?.some(instance => instance.id === scope.ownerId))) return fail('界面方案已切换或不存在，请重新选择。');
  const components = custom?.components ?? effectiveUiComponents(project.ui), local = custom?.components ?? localUiComponents(project.ui);
  const byId = new Map(components.map(component => [component.id, component]));
  const targets: UiComponent[] = [], textMembers = new Map<string, UiComponent[]>();
  for (const id of ids) {
    const component = byId.get(id);
    if (!component || component.page !== scope.page) problems.push({ id, message: '控件已删除或不属于当前页面：' + (component ? componentName(component) : id) });
    else {
      targets.push(component);
      if (component.objectRoot) textMembers.set(id, []);
    }
  }
  if (textMembers.size) for (const component of components) {
    if (component.objectId && component.page === scope.page && displaysOwnText(component)) textMembers.get(component.objectId)?.push(component);
  }
  const peers = custom?.components ?? components.filter(component => component.page === scope.page);
  return { ids, byId, localIds: new Set(local.map(component => component.id)), localCount: local.length, targets, textMembers, displayState: uiOffersDisplayState(project, peers),
    visibilitySource: visibilitySourceReader(project, custom?.id ?? 'ui:' + scope.page, peers), problems };
}

function fieldTargets(project: Project, context: SelectionContext, property: UiMultiProperty) {
  const targets = new Map<string, UiComponent>(), problems: UiMultiEditProblem[] = [];
  for (const selected of context.targets) {
    const members = !isUiAuthorStateProperty(property) && property !== 'opacity' && selected.objectRoot ? context.textMembers.get(selected.id) : undefined;
    const component = members ? members.length === 1 ? members[0] : undefined : selected;
    const display = property === 'visible' || property === 'opacity';
    if (component && uiMultiPropertyApplies(project, component, property) && (!display || context.displayState(component))) {
      targets.set(component.id, component);
      continue;
    }
    const message = display ? '不绘制外观，不支持这项共同显示属性。' : !members || members.length === 1 ? '不支持这项共同属性；列表条目和隐藏按钮文字需单独编辑。'
      : members.length > 1 ? '包含多个可显示文字的组件，无法批量修改共同文字属性；请选中该对象并单独编辑组件。'
      : '没有可显示文字的组件，不支持共同文字属性。';
    problems.push({ id: selected.id, property, message: '“' + componentName(selected) + '”' + message });
  }
  return { targets: [...targets.values()], problems };
}

function targetProblem(component: UiComponent, byId: ReadonlyMap<string, UiComponent>): string | undefined {
  const seen = new Set<string>();
  let current: UiComponent | undefined = component;
  while (current) {
    if (seen.has(current.id)) return '父子关系存在循环，请先修复层级。';
    seen.add(current.id);
    if (current.editor?.locked) return current.id === component.id ? '控件已锁定，请先解锁。' : '父对象“' + componentName(current) + '”已锁定，请先解锁。';
    const parentId = uiObjectParentId(current);
    if (!parentId) break;
    const parent: UiComponent | undefined = byId.get(parentId);
    if (!parent || parent.page !== component.page) return '父对象不存在或不在同一页面，请先修复层级。';
    current = parent;
  }
}

function ownerSource(project: Project, scope: UiMultiEditScope, component: UiComponent, inherited: boolean) {
  if (scope.page === 'custom') return { key: 'custom:' + scope.ownerId, label: '本页面控件' };
  const seen = new Set<string>();
  let instance = project.ui.instances?.find(item => item.id === scope.ownerId);
  while (instance && !seen.has(instance.id)) {
    seen.add(instance.id);
    if (instance.components.some(item => item.id === component.id)) return { key: 'scheme:' + instance.id, label: inherited ? '继承自“' + instance.name + '”' : '当前方案控件' };
    const baseId = instance.baseUiId;
    instance = project.ui.instances?.find(item => item.id === baseId);
  }
  return { key: 'base', label: inherited ? '继承自基础界面' : '基础界面控件' };
}

function fieldState(project: Project, scope: UiMultiEditScope, context: SelectionContext, property: UiMultiProperty, components: UiComponent[]): UiMultiField {
  const targets = components.map((component): UiMultiTargetValue => {
    const design = isUiAuthorStateProperty(property) ? { value: component[property] !== false, canReset: component[property] !== undefined, source: component[property] === undefined ? '默认开启' : '本控件' } : readUiDesignProperty(project, component, property), inherited = !context.localIds.has(component.id);
    const owner = ownerSource(project, scope, component, inherited), link = uiPropertyControlFor(project, component, property);
    const object = component.objectId ? context.byId.get(component.objectId) : undefined;
    const parameter = link && project.variables.find(item => item.id === link.control.parameterId);
    const linkProblem = link && uiPropertyControlProblem(project, component, property, link.control);
    const controlSource = link ? (uiPropertyControlModes[link.control.mode] ?? '参数关联无效') + '：' + (parameter?.name ?? '来源参数已删除') : undefined;
    const route = property === 'visible' ? context.visibilitySource(component.id) : undefined;
    const value = link && parameter && !linkProblem ? parameter.initial : route?.value ?? design.value;
    const problem = targetProblem(component, context.byId)
      ?? (link ? (linkProblem ? linkProblem + ' ' : '') + controlSource + '。请单独调整来源；批量编辑不会解除关联或写回参数。' : undefined)
      ?? (route ? `显示状态已连接「${route.name}」。请单独调整接线；批量编辑不会修改来源。` : undefined);
    return {
      id: component.id, name: object ? componentName(object) + ' · ' + componentName(component) : componentName(component), value, designValue: design.value, inherited,
      source: owner.label + ' · ' + (controlSource ?? route?.name ?? design.source),
      sourceKey: JSON.stringify([owner.key, design.source, link?.control.mode, link?.control.parameterId, route?.key]),
      canReset: design.canReset, problem,
    };
  });
  const mixed = targets.some(target => !Object.is(target.value, targets[0]?.value));
  return {
    property, targets, mixed, value: mixed ? undefined : targets[0]?.value,
    mixedSources: targets.some(target => target.sourceKey !== targets[0]?.sourceKey),
    problems: targets.flatMap(target => target.problem ? [{ id: target.id, property, message: '“' + target.name + '”：' + target.problem }] : []),
    canReset: targets.some(target => target.canReset),
  };
}

/** Observe author values and parameter initial values without materializing defaults or snapshots. */
export function readUiMultiSelection(project: Project, scope: UiMultiEditScope, selectedIds: readonly string[]): UiMultiSelection {
  const context = selectionContext(project, scope, selectedIds);
  const fields: UiMultiField[] = [], stateFields: UiMultiField[] = [], textProblems: UiMultiEditProblem[] = [], inheritedIds = new Set<string>();
  if (!context.problems.length) for (const property of uiMultiProperties) {
    const { targets, problems } = fieldTargets(project, context, property);
    if (problems.length) {
      if (property === 'font') textProblems.push(...problems);
      continue;
    }
    const field = fieldState(project, scope, context, property, targets);
    (isUiAuthorStateProperty(property) ? stateFields : fields).push(field);
    for (const target of field.targets) if (target.inherited) inheritedIds.add(target.id);
  }
  return {
    ids: context.ids, problems: context.problems, fields, stateFields, textProblems,
    inheritedCount: inheritedIds.size,
    textUnavailable: !fields.some(field => field.property === 'font'),
  };
}

export interface UiMultiEditPlan {
  changedIds: string[];
  inheritedIds: string[];
  replacements: { id: string; component: UiComponent }[];
  problems: UiMultiEditProblem[];
}

/** Prepare the complete batch before touching even a mutable caller's project. */
export function planUiMultiEdit(project: Project, scope: UiMultiEditScope, selectedIds: readonly string[], edits: readonly UiMultiEdit[]): UiMultiEditPlan {
  const context = selectionContext(project, scope, selectedIds);
  const problems = [...context.problems];
  const failed = (): UiMultiEditPlan => ({ changedIds: [], inheritedIds: [], replacements: [], problems });
  if (problems.length || !edits.length) return failed();
  const seen = new Set<UiMultiProperty>(), editsById = new Map<string, UiMultiEdit[]>();
  for (const edit of edits) {
    if (!uiMultiProperties.includes(edit.property) || seen.has(edit.property) || !['set', 'reset'].includes(edit.mode)) {
      problems.push({ message: '共同属性变更无效或重复，请重新编辑。' });
      continue;
    }
    seen.add(edit.property);
    if (edit.mode === 'set') {
      const problem = uiPropertyValueProblem(project, edit.property, edit.value);
      if (problem) problems.push({ property: edit.property, message: problem });
    }
    const { targets, problems: targetProblems } = fieldTargets(project, context, edit.property);
    problems.push(...targetProblems);
    if (targetProblems.length) continue;
    problems.push(...fieldState(project, scope, context, edit.property, targets).problems);
    for (const component of targets) {
      const pending = editsById.get(component.id);
      if (pending) pending.push(edit);
      else editsById.set(component.id, [edit]);
    }
  }
  if (problems.length) return failed();
  const replacements: UiMultiEditPlan['replacements'] = [];
  for (const [id, targetEdits] of editsById) {
    const component = context.byId.get(id)!;
    const next = cloneData(component);
    let changed = false;
    for (const edit of targetEdits) {
      try {
        changed = (isUiAuthorStateProperty(edit.property) ? edit.mode === 'reset' ? resetUiAuthorState(next, edit.property) : setUiAuthorState(next, edit.property, edit.value === true)
          : edit.mode === 'set' ? applyUiDesignProperty(project, next, edit.property, edit.value) : resetUiDesignProperty(next, edit.property, project)) || changed;
      } catch (error) {
        problems.push({ id: component.id, property: edit.property, message: '“' + componentName(component) + '”：' + (error instanceof Error ? error.message : String(error)) });
      }
    }
    if (changed) replacements.push({ id: component.id, component: next });
  }
  if (problems.length) return failed();
  const inheritedIds = replacements.filter(item => !context.localIds.has(item.id)).map(item => item.id);
  if (context.localCount + inheritedIds.length > uiComponentLimit) {
    problems.push({ message: `当前方案还可建立 ${Math.max(0, uiComponentLimit - context.localCount)} 个控件覆盖，本次需要 ${inheritedIds.length} 个；未修改任何控件。` });
    return failed();
  }
  return { changedIds: replacements.map(item => item.id), inheritedIds, replacements, problems };
}

/** Re-plan against the current transaction, then publish only fully checked replacements. */
export function applyUiMultiEdit(project: Project, scope: UiMultiEditScope, selectedIds: readonly string[], edits: readonly UiMultiEdit[]): string[] {
  const plan = planUiMultiEdit(project, scope, selectedIds, edits);
  if (plan.problems.length) throw new Error(plan.problems.map(problem => problem.message).join('\n'));
  if (!plan.replacements.length) return [];
  const local = scope.page === 'custom' ? project.ui.customPages.find(page => page.id === scope.ownerId)!.components : localUiComponents(project.ui);
  for (const replacement of plan.replacements) {
    const index = local.findIndex(component => component.id === replacement.id);
    if (index === -1) local.push(replacement.component);
    else local[index] = replacement.component;
  }
  if (edits.some(edit => isUiAuthorStateProperty(edit.property) && edit.mode === 'set' && edit.value === false)) requireProjectFormat(project, uiConfirmationProjectFormat);
  return plan.changedIds;
}
