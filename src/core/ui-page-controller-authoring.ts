import { effectiveUiComponents, effectiveUiTheme, inheritanceReaches, makeId, uiComponentLimit, uiComponentSchema, type Project, type UiComponent } from './model';
import { playerPreferenceKeys, replacesPreferenceSlider, replacesStandardPreferences, replacesVoiceSlider } from './preferences';
import { requireProjectFormat } from './project-format';
import { stageViewport } from './stage-viewport';
import { assertUnlocked, templatePage, type TemplatePage } from './ui-component-templates';
import { uiControlDefinition } from './ui-control-properties';
import { resolveUiControllerPage, uiControllerRouteKey } from './ui-controller-routes';
import { uiControllerOwnerProblem, uiControllerRouteLimit, uiControllerRouteSchema, uiControllerViews, type UiControllerRoute } from './ui-controller-schema';
import { sameProjectValue } from './project-history';
import { componentName } from './ui-names';
import { uiPage } from './ui-pages';
import { uiPropertyControlSourceProblem } from './ui-property-control';
import { uiRepeatRow } from './ui-repeat';

type RoutedField = 'binding' | 'action' | 'kind' | 'parameterId' | 'preference' | 'assetParameterId' | 'text' | 'value' | 'visible' | 'stage';
export interface UiPageControllerTakeoverEntry { targetName: string; route: UiControllerRoute }
export interface UiPageControllerPreservedEntry { targetId?: string; targetName: string; reason: string }
interface Candidate extends UiPageControllerTakeoverEntry { field: RoutedField; target: UiComponent }

const nativeViews = new Set<UiComponent['kind']>(uiControllerViews);
const inputKinds = new Set<UiComponent['kind']>(['preference', 'preferenceChoice']);
const displayProperties = ['text', 'value', 'visible'] as const;
const legacyPreferenceActions = new Set<UiComponent['action']>(['window', 'fullscreen', 'skipSeen', 'skipAll', 'transitions', 'mute']);

function localStage(project: Project) {
  return project.ui.activeInstanceId ? project.ui.instances?.find(instance => instance.id === project.ui.activeInstanceId) : project.ui;
}

function clearLegacyField(component: UiComponent, field: RoutedField) {
  switch (field) {
    case 'stage': return;
    case 'kind': component.kind = 'panel'; return;
    case 'action':
      if (component.action === 'blueprint') delete component.blueprintId;
      if (component.action === 'setPlayerPreference') {
        delete component.preference;
        delete component.preferenceValue;
        delete component.preferenceCharacterId;
      }
      delete component.action;
      return;
    case 'parameterId':
    case 'preference':
      delete component.parameterId;
      delete component.preference;
      delete component.preferenceCharacterId;
      return;
    case 'text':
    case 'value':
    case 'visible': {
      const controls = { ...component.propertyControls };
      delete controls[field];
      if (Object.keys(controls).length) component.propertyControls = controls;
      else delete component.propertyControls;
      return;
    }
    default: delete component[field];
  }
}

function takeoverEditProblem(project: Project, page: TemplatePage) {
  const localIds = new Set(page.local.map(component => component.id));
  const localOwner = localStage(project);
  const foreignIds = new Set(page.page === 'custom' ? [] : [project.ui, ...project.ui.instances ?? []]
    .filter(scheme => scheme !== localOwner).flatMap(scheme => scheme.components.map(component => component.id)));
  const prefabIds = new Set(project.ui.prefabInstances?.flatMap(instance => Object.values(instance.ids)));
  const counts = new Map<string, number>(), localCounts = new Map<string, number>();
  for (const { id } of page.components) counts.set(id, (counts.get(id) ?? 0) + 1);
  for (const { id } of page.local) localCounts.set(id, (localCounts.get(id) ?? 0) + 1);
  return (target: UiComponent): string | undefined => {
    if (counts.get(target.id) !== 1 || (localCounts.get(target.id) ?? 0) > 1) return '该对象或组件编号重复，请先修复编号。';
    if (!localIds.has(target.id)) return '继承控件保留在来源方案；请回到来源方案接管。';
    if (foreignIds.has(target.id)) return '其他界面方案有此控件的版本；为保留各方案的行为，继续使用原配置。';
    if (prefabIds.has(target.id)) return '此控件仍与预制体关联；继续使用原配置。';
    if (target.template || target.templatePart) return '此控件属于旧模板组件；继续使用原模板配置。';
    if (target.editor?.hidden) return '此控件已在编辑器中隐藏；继续使用原配置。';
    try { assertUnlocked(page, target); }
    catch (error) { return error instanceof Error ? error.message : String(error); }
  };
}

function collectCandidates(project: Project, page: TemplatePage, preserved: UiPageControllerPreservedEntry[], canChange: ReturnType<typeof takeoverEditProblem>, remaining: boolean): Candidate[] {
  const candidates: Candidate[] = [];
  const counts = new Map<string, number>();
  const preserve = (target: UiComponent, reason: string) => preserved.push({ targetId: target.id, targetName: componentName(target), reason });
  const track = (route: UiControllerRoute) => {
    const key = uiControllerRouteKey(route);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  };
  for (const target of page.components) {
    const add = (field: RoutedField, route: UiControllerRoute) => {
      const problem = canChange(target) ?? (remaining && target.visibleWhen && field === 'visible'
        ? '显示条件和显示属性联动共存；继续使用原配置，保留原有效果。' : undefined);
      if (remaining || !problem) track(route);
      if (problem) preserve(target, problem);
      else candidates.push({ field, target, route, targetName: componentName(target) });
    };
    const targetId = target.id;
    if (target.binding && !target.propertyControls?.text) add('binding', { kind: 'text', targetId, binding: target.binding });
    else if (target.binding) preserve(target, '系统文字与属性联动共存，继续保留原有优先顺序。');
    if (target.action) {
      const action = target.action;
      if (target.kind !== 'button') preserve(target, '此操作不在按钮上，继续使用原配置。');
      else if (action !== 'blueprint' && target.blueprintId !== undefined || action !== 'setPlayerPreference'
          && (target.preference !== undefined || target.preferenceValue !== undefined || target.preferenceCharacterId !== undefined)) {
        preserve(target, '此按钮保留了其他操作的参数，继续使用原配置。');
      } else {
        const candidate = uiControllerRouteSchema.safeParse({ kind: 'action', targetId, action,
          ...(action === 'blueprint' ? { blueprintId: target.blueprintId } : {}),
          ...(action === 'setPlayerPreference' ? { preference: target.preference, preferenceValue: target.preferenceValue,
            ...(target.preferenceCharacterId !== undefined ? { characterId: target.preferenceCharacterId } : {}) } : {}),
        });
        if (candidate.success) add('action', candidate.data);
        else preserve(target, candidate.error.issues[0]?.message ?? '此按钮动作的参数不完整，继续使用原配置。');
      }
    }
    if (nativeViews.has(target.kind)) add('kind', { kind: 'view', targetId, view: target.kind as Extract<UiControllerRoute, { kind: 'view' }>['view'] });
    if (inputKinds.has(target.kind)) {
      if (target.controlRange && !target.objectId) preserve(target, '旧输入控件自定义了数值范围；转换为对象组件后再接管可保留原范围。');
      else if (target.parameterId && target.preference) preserve(target, '旧输入有备用设置来源；继续保留完整原配置。');
      else if (target.parameterId) {
        if (!target.objectId && !['preferences', 'voiceSettings'].includes(target.page)) preserve(target, '旧变量输入需保留直接绑定；请先把它转换为对象组件。');
        else add('parameterId', { kind: 'input', targetId, parameterId: target.parameterId });
      } else if (target.preference) add('preference', { kind: 'preference', targetId, preference: target.preference, ...(target.preferenceCharacterId ? { characterId: target.preferenceCharacterId } : {}) });
    }
    const mediaControl = target.kind === 'image' ? target.propertyControls?.image : target.kind === 'video' ? target.propertyControls?.video : undefined;
    if (target.assetParameterId && !mediaControl) add('assetParameterId', { kind: 'display', property: 'asset', targetId, parameterId: target.assetParameterId });
    else if (target.assetParameterId) preserve(target, '素材变量与属性联动共存，继续保留原有优先顺序。');
    for (const [property, control] of Object.entries(target.propertyControls ?? {})) {
      if (!displayProperties.some(candidate => candidate === property) || control.mode !== 'follow' || !control.parameterId || control.preference || control.format
          || target.binding && property === 'text' || uiRepeatRow(page.components, target) || uiPropertyControlSourceProblem(project, target, property, control)) {
        preserve(target, '格式、双向同步、条件或专用属性关联保留在原控件。');
        continue;
      }
      const display = property as typeof displayProperties[number];
      add(display, { kind: 'display', property: display, targetId, parameterId: control.parameterId });
    }
  }
  if (page.page === 'say') {
    const viewport = effectiveUiTheme(project.ui).pages?.say?.stageViewport;
    const target = page.components.find(component => component.id === viewport?.objectId);
    if (target) {
      const problem = remaining ? canChange(target) ?? (localStage(project)?.pages?.say?.stageViewport?.objectId !== target.id
        ? '演出区域继承自其他方案；继续使用原配置。' : undefined) : undefined;
      if (problem) preserve(target, problem);
      else {
        const route = { kind: 'stage', targetId: target.id } as const;
        track(route);
        candidates.push({ field: 'stage', target, targetName: componentName(target), route });
      }
    }
    else if (viewport) preserved.push({ targetName: '演出区域', reason: '继续使用原有数值区域或未修复的对象引用。' });
  }
  return candidates.filter(({ target, route }) => {
    const key = uiControllerRouteKey(route);
    if (counts.get(key) === 1) return true;
    preserve(target, '同类来源或动作已有多个用途，继续使用各自原配置。');
    return false;
  });
}

function projectedInputProblem(project: Project, target: UiComponent, projected: UiComponent, legacyCustom: boolean, projectedCustom: boolean): string | undefined {
  if (!sameProjectValue(uiControlDefinition(project, target), uiControlDefinition(project, projected))) return '控件有不能等价接管的默认值、范围或选项；继续使用原配置。';
  if (legacyCustom !== projectedCustom || playerPreferenceKeys.some(key => replacesPreferenceSlider(target, key, project) !== replacesPreferenceSlider(projected, key, project))
      || replacesVoiceSlider(target, target.preferenceCharacterId, project) !== replacesVoiceSlider(projected, target.preferenceCharacterId, project)) {
    return '控件的系统设置位置不能等价接管；继续使用原配置，避免产生重复设置。';
  }
}

function definitionProblem(project: Project, candidate: Candidate, projected: UiComponent | undefined, legacyCustom: boolean, projectedCustom: boolean,
    before?: UiComponent): string | undefined {
  const { route, target } = candidate;
  if (!projected) return '目标已不存在。';
  if (target.page === 'preferences' && legacyCustom && !projectedCustom
      && (route.kind === 'preference' && target.kind === 'preference' || route.kind === 'action' && legacyPreferenceActions.has(route.action))) {
    return '此控件参与旧版完整设置页的替代规则；继续使用原配置，避免恢复整个系统设置列表。';
  }
  if (route.kind === 'input' || route.kind === 'preference') return projectedInputProblem(project, target, projected, legacyCustom, projectedCustom);
  if (before && route.kind !== 'stage' && !sameProjectValue(before, projected)) return '接管会改变原有效果或系统替代位置，继续使用原配置。';
}

type ExistingController = { owner: UiComponent; problem?: string };

function existingControllerProblem(owner: UiComponent, canChange: ReturnType<typeof takeoverEditProblem>, page: TemplatePage) {
  return canChange(owner) ?? uiControllerOwnerProblem(owner) ?? (owner.controller?.version !== 1 ? '该页面控制器的版本不受支持。'
    : uiRepeatRow(page.components, owner) ? '页面控制器位于按数据重复的范围内。' : undefined);
}

function projectedTakeoverProblem(before: ReturnType<typeof resolveUiControllerPage>, after: ReturnType<typeof resolveUiControllerPage>,
    ownerId: string, originalRouteCount: number, entries: readonly Candidate[]) {
  const oldProblems = (view: ReturnType<typeof resolveUiControllerPage>) => view.problems.filter(problem =>
    problem.ownerId !== ownerId || problem.routeIndex === undefined || problem.routeIndex < originalRouteCount);
  if (!sameProjectValue(oldProblems(before), oldProblems(after))) return '新增联动会改变已有槽位的状态；继续使用原配置。';
  if (before.stageObjectId && before.stageObjectId !== after.stageObjectId) return '新增联动会改变已有的演出区域；继续使用原配置。';
  const changedIds = new Set([ownerId, ...entries.map(entry => entry.target.id)]);
  const afterById = new Map(after.components.map(component => [component.id, component]));
  if (before.components.some(component => !changedIds.has(component.id) && !sameProjectValue(component, afterById.get(component.id)))) {
    return '新增联动会改变未接管的其他控件；继续使用原配置。';
  }
}

interface TakeoverPlan extends UiPageControllerTakeoverPreview {
  entries: Candidate[];
  owner?: UiComponent;
  page?: TemplatePage;
  replacements?: Map<string, UiComponent>;
}

function collectPlan(project: Project, pageId: string, ownerId: string, takeover: boolean, remaining = false): TakeoverPlan {
  const descriptor = uiPage(project, pageId), page = templatePage(project, pageId);
  const preserved: UiPageControllerPreservedEntry[] = [];
  let entries: Candidate[] = [];
  const existing = page?.components.filter(component => component.controller) ?? [];
  const controllers: ExistingController[] = [];
  const result = { existing, controllers, preserved, entries };
  if (!descriptor || !page) return { ...result, problem: '页面或界面方案已不存在，请重新选择。' };
  const canChange = takeoverEditProblem(project, page);
  controllers.push(...existing.map(owner => ({ owner, problem: existingControllerProblem(owner, canChange, page) })));
  if (!remaining && existing.length) return result;
  const selected = remaining ? controllers.find(controller => controller.owner.id === ownerId) : undefined;
  if (remaining && (!selected || selected.problem)) return { ...result, problem: selected?.problem ?? '请选择当前页面可编辑的控制器。' };
  if (!remaining && page.local.length >= uiComponentLimit) return { ...result, problem: '当前页面或界面方案已达对象数量上限。' };
  const source: UiComponent = selected?.owner ?? { id: ownerId, page: page.page, kind: 'panel', objectRoot: true,
    name: `${descriptor.name.slice(0, 115)}控制器`, text: '', x: 0, y: 0, width: 0, height: 0, controller: { version: 1, routes: [] } };
  const owner = { ...source, controller: { ...source.controller!, routes: [...source.controller!.routes] } };
  const originalRoutes = source.controller!.routes;
  if (!takeover) return { ...result, page, owner, replacements: new Map<string, UiComponent>() };
  entries = collectCandidates(project, page, preserved, canChange, remaining);
  if (remaining) {
    const takenKeys = new Set(existing.flatMap(({ controller }) => [...controller!.routes, ...(controller!.openSlots ?? [])].map(uiControllerRouteKey)));
    entries = entries.filter(({ target, targetName, route }) => {
      const reason = target.id === ownerId ? '控制器不能接管自身的配置。'
        : takenKeys.has(uiControllerRouteKey(route)) ? '已有控制器槽位（含待接）使用此来源或动作，保留现有槽位和原配置。' : undefined;
      if (reason) preserved.push({ targetId: target.id, targetName, reason });
      return !reason;
    });
  }
  if (originalRoutes.length + (source.controller!.openSlots?.length ?? 0) + entries.length > uiControllerRouteLimit) {
    return { ...result, problem: '接管会超过页面控制器的槽位上限；请先整理已有槽位。' };
  }
  const before = resolveUiControllerPage(project, page.components, pageId);
  const beforeById = new Map(before.components.map(component => [component.id, component]));
  const legacyCustom = replacesStandardPreferences(before.components, project);
  const schemes = project.ui.instances ?? [], active = project.ui.activeInstanceId;
  const descendants = page.page === 'custom' ? [] : schemes.flatMap(scheme => {
    if (scheme.id === active || active && !inheritanceReaches(schemes, scheme.id, active, item => item.baseUiId)) return [];
    const ui = { ...project.ui, activeInstanceId: scheme.id };
    const components = effectiveUiComponents(ui).filter(component => component.page === page.page);
    const descendantProject = { ...project, ui };
    const before = resolveUiControllerPage(descendantProject, components, pageId);
    return [{ name: scheme.name, components, project: descendantProject, before, beforeById: new Map(before.components.map(component => [component.id, component])),
      stageId: page.page === 'say' ? effectiveUiTheme(ui).pages?.say?.stageViewport?.objectId : undefined }];
  });
  let replacements = new Map<string, UiComponent>();
  const projectTakeover = (context: Project, components: UiComponent[]) => {
    const updated = components.map(component => remaining && component.id === ownerId ? owner : replacements.get(component.id) ?? component);
    if (!remaining) updated.push(owner);
    return resolveUiControllerPage(context, updated, pageId);
  };
  for (;;) {
    replacements = new Map();
    for (const { target, field } of entries) {
      if (field === 'stage') continue;
      let updated = replacements.get(target.id);
      if (!updated) { updated = { ...target }; replacements.set(target.id, updated); }
      clearLegacyField(updated, field);
    }
    owner.controller.routes = [...originalRoutes, ...entries.map(({ route }) => route)];
    const resolved = projectTakeover(project, page.components);
    const routeErrors = (view: typeof resolved) => new Map(view.problems.filter(problem => problem.ownerId === ownerId && !problem.behavior)
      .map(problem => [problem.routeIndex === undefined ? undefined : problem.routeIndex - originalRoutes.length, problem.message]));
    const errors = routeErrors(resolved);
    const projectedComponents = new Map(resolved.components.map(component => [component.id, component]));
    const projectedCustom = replacesStandardPreferences(resolved.components, project);
    const invalidDrafts = new Set([...replacements].flatMap(([id, component]) => uiComponentSchema.safeParse(component).success ? [] : [id]));
    const descendantErrors = new Map<number, string>();
    for (const descendant of descendants) {
      const projection = projectTakeover(descendant.project, descendant.components);
      const problems = routeErrors(projection);
      const byId = new Map(projection.components.map(component => [component.id, component]));
      const descendantCustom = replacesStandardPreferences(descendant.before.components, descendant.project), nextCustom = replacesStandardPreferences(projection.components, descendant.project);
      const hasOwner = !remaining || descendant.components.some(component => component.id === ownerId);
      entries.forEach((candidate, index) => {
        const { route, target } = candidate;
        if (!byId.has(target.id) && remaining && !hasOwner) return;
        const projected = byId.get(target.id);
        const problem = !hasOwner ? '此方案隐藏了选中的控制器。' : problems.get(index) ?? problems.get(undefined)
          ?? (route.kind === 'stage' && descendant.stageId !== route.targetId ? '已有不同的演出范围。'
            : definitionProblem(descendant.project, candidate, projected, descendantCustom, nextCustom, remaining ? descendant.beforeById.get(target.id) : undefined));
        if (problem) descendantErrors.set(index, `为保留方案“${descendant.name}”的配置，未接管：${problem}`);
      });
    }
    const accepted = entries.filter((candidate, index) => {
      const { target, targetName } = candidate, projected = projectedComponents.get(target.id);
      const problem = errors.get(undefined) ?? errors.get(index) ?? descendantErrors.get(index)
        ?? (invalidDrafts.has(target.id) ? '当前控件仍需要直接配置；继续使用原配置。' : undefined)
        ?? definitionProblem(project, candidate, projected, legacyCustom, projectedCustom, remaining ? beforeById.get(target.id) : undefined);
      if (problem) preserved.push({ targetId: target.id, targetName, reason: problem });
      return !problem;
    });
    if (accepted.length !== entries.length) { entries = accepted; continue; }
    if (remaining && entries.length) {
      let problem = projectedTakeoverProblem(before, resolved, ownerId, originalRoutes.length, entries);
      for (const descendant of descendants) {
        if (problem) break;
        const changed = projectedTakeoverProblem(descendant.before, projectTakeover(descendant.project, descendant.components), ownerId, originalRoutes.length, entries);
        if (changed) problem = `为保留方案“${descendant.name}”的配置，未接管：${changed}`;
      }
      if (problem) {
        for (const { target, targetName } of entries) preserved.push({ targetId: target.id, targetName, reason: problem });
        entries = [];
        continue;
      }
    }
    break;
  }
  const reasons = new Map(preserved.map(item => [JSON.stringify([item.targetId, item.targetName, item.reason]), item]));
  return { page, owner, replacements, existing, controllers, preserved: [...reasons.values()], entries };
}

export interface UiPageControllerTakeoverPreview {
  existing: UiComponent[];
  controllers: ExistingController[];
  entries: UiPageControllerTakeoverEntry[];
  preserved: UiPageControllerPreservedEntry[];
  problem?: string;
}

export function uiPageControllerTakeoverPreview(project: Project, pageId: string, review = true, ownerId?: string): UiPageControllerTakeoverPreview {
  const { existing, controllers, entries, preserved, problem } = collectPlan(project, pageId, ownerId ?? makeId('ui_controller'), review, ownerId !== undefined);
  return { existing, controllers, entries, preserved, problem };
}

function applyTakeover(project: Project, page: TemplatePage, entries: readonly Candidate[], replacements: ReadonlyMap<string, UiComponent>) {
  const stage = entries.find(entry => entry.route.kind === 'stage');
  const ownedStage = localStage(project)?.pages?.say;
  const stageFallback = stage && ownedStage?.stageViewport?.objectId === stage.route.targetId ? stageViewport(project) : undefined;
  for (const [index, component] of page.local.entries()) {
    const updated = replacements.get(component.id);
    if (updated && component.page === page.page) page.local[index] = updated;
  }
  if (stageFallback && ownedStage) {
    const { objectId, ...viewport } = stageFallback;
    ownedStage.stageViewport = viewport;
  }
}

export function takeOverRemainingUiPageController(project: Project, pageId: string, ownerId: string, reviewedRoutes?: readonly UiControllerRoute[]): number {
  const plan = collectPlan(project, pageId, ownerId, true, true);
  if (plan.problem) throw new Error(plan.problem);
  if (!plan.owner || !plan.page || !plan.replacements) throw new Error('请选择当前页面可编辑的控制器。');
  if (reviewedRoutes && !sameProjectValue(reviewedRoutes, plan.entries.map(entry => entry.route))) {
    throw new Error('页面配置已变化，请重新核对后再接管。');
  }
  if (!plan.entries.length) return 0;
  plan.replacements.set(ownerId, plan.owner);
  applyTakeover(project, plan.page, plan.entries, plan.replacements);
  return plan.entries.length;
}

export function establishUiPageController(project: Project, pageId: string, takeover = true): UiComponent {
  const plan = collectPlan(project, pageId, makeId('ui_controller'), takeover);
  if (plan.problem) throw new Error(plan.problem);
  if (plan.existing[0]) return plan.existing[0];
  if (!plan.owner || !plan.page || !plan.replacements) throw new Error('当前页面无法创建控制器。');
  const { owner, page, entries, replacements } = plan;
  applyTakeover(project, page, entries, replacements);
  page.local.push(owner);
  requireProjectFormat(project, 14);
  return owner;
}
