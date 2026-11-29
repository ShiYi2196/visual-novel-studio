import { declaredUiComponents, effectiveUiComponents, effectiveUiTheme, inheritanceReaches, type Project, type UiComponent, type UiInstance, type UiTheme } from './model';
import { mutateProject } from './project-mutation';
import { removeUiComponentBehaviors } from './ui-component-removal';
import { uiHierarchyProblems, uiSubtreeIds } from './ui-hierarchy';
import { componentName } from './ui-names';
import { uiObjectParentId } from './ui-object-projection';
import { uiObjectsRemovalProblem } from './ui-objects';
import { uiStageDisplayAttachmentProblem } from './ui-stage-display';
import { projectGraphs } from './project-resources';
import { resolveUiBehaviorEventSource, uiScriptEvents } from './ui-script-behaviors';
import { uiBehaviorTargetMatches } from './ui-behavior-definition';
import { projectUiInputEventComponents } from './ui-control-events';
import { uiPageMediaChangeProblems } from './ui-page-media-transfer';
import { dialogMotionWindowProblem } from './ui-confirmation-validation';
import { visitUiBehaviorComponentReferences } from './component-v2-references';
import { componentFieldForPin, uiComponentEvents } from './component-v2-contract';

function protectStageViewportObjects(before: UiTheme, after: UiTheme): void {
  for (const instanceId of [undefined, ...(before.instances ?? []).map(instance => instance.id)]) {
    const previousTheme = { ...before, activeInstanceId: instanceId }, nextTheme = { ...after, activeInstanceId: instanceId };
    const objectId = effectiveUiTheme(nextTheme).pages?.say?.stageViewport?.objectId;
    if (!objectId) continue;
    const previous = effectiveUiComponents(previousTheme).find(component => component.id === objectId);
    if (!previous) continue;
    const next = effectiveUiComponents(nextTheme).find(component => component.id === objectId);
    if (next && next.page === previous.page && (!previous.objectRoot || next.objectRoot && next.kind === 'panel' && !next.objectId)) continue;
    const name = before.instances?.find(instance => instance.id === instanceId)?.name ?? '基础界面';
    throw new Error(`方案“${name}”的演出区域仍引用“${componentName(previous)}”。请先在对话页的页面设置中更换目标或解除引用，再删除、隐藏或恢复该对象。`);
  }
}

function protectDialogMotionWindows(before: UiTheme, after: UiTheme): void {
  for (const instanceId of [undefined, ...(before.instances ?? []).map(instance => instance.id)]) {
    const previous = { ...before, activeInstanceId: instanceId }, next = { ...after, activeInstanceId: instanceId };
    const motion = effectiveUiTheme(next).pages?.messageBox?.dialogMotion;
    if (!motion?.windowId) continue;
    const windows = (theme: UiTheme) => effectiveUiComponents(theme).filter(component => component.page === 'messageBox');
    const problem = dialogMotionWindowProblem(motion, windows(next));
    if (problem && !dialogMotionWindowProblem(motion, windows(previous))) {
      const name = before.instances?.find(instance => instance.id === instanceId)?.name ?? '基础界面';
      throw new Error(`方案“${name}”的确认框进出场动效仍引用此窗口。请先更换窗口，再删除、隐藏或恢复该对象。`);
    }
  }
}

function protectUiControllerTargets(before: UiTheme, after: UiTheme): void {
  if (!before.components.some(component => component.controller) && !before.instances?.some(instance => instance.components.some(component => component.controller))
    && !before.customPages.some(page => page.components.some(component => component.controller))) return;
  const protect = (previous: readonly UiComponent[], next: readonly UiComponent[], name: string) => {
    if (!next.some(component => component.controller?.routes.length)) return;
    const prior = new Map(previous.map(component => [component.id, component]));
    const current = new Map(next.map(component => [component.id, component]));
    for (const controller of next) for (const route of controller.controller?.routes ?? []) {
      const target = prior.get(route.targetId), remaining = current.get(route.targetId);
      if (!target || target.page !== controller.page) continue;
      if (remaining?.page === controller.page && (route.kind !== 'stage' || remaining.objectRoot || !target.objectRoot)
        && (route.kind !== 'stageDisplay' || !target.stageDisplay || !!remaining.stageDisplay && !uiStageDisplayAttachmentProblem(remaining))) continue;
      throw new Error(`“${name}”的页面控制器“${componentName(controller)}”仍引用“${componentName(target)}”。请先更换目标或解除联动。`);
    }
  };
  for (const instanceId of [undefined, ...(before.instances ?? []).map(instance => instance.id)]) {
    protect(effectiveUiComponents({ ...before, activeInstanceId: instanceId }), effectiveUiComponents({ ...after, activeInstanceId: instanceId }),
      before.instances?.find(instance => instance.id === instanceId)?.name ?? '基础界面');
  }
  for (const page of before.customPages) {
    const next = after.customPages.find(current => current.id === page.id);
    if (next && next.components !== page.components) protect(page.components, next.components, page.name);
  }
}

function protectUiBehaviorTargets(project: Project, after: UiTheme): void {
  const before = project.ui;
  if (![before.components, ...(before.instances ?? []).map(instance => instance.components)]
    .some(components => components.some(component => component.scriptBehaviors?.length))) return;
  const definitions = new Map(projectGraphs(project).map(graph => [graph.id, graph]));
  for (const instanceId of [undefined, ...(before.instances ?? []).map(instance => instance.id)]) {
    const pages = (theme: UiTheme) => {
      const ui = { ...theme, activeInstanceId: instanceId }, peers = new Map<UiComponent['page'], UiComponent[]>();
      for (const component of effectiveUiComponents(ui)) {
        const group = peers.get(component.page);
        if (group) group.push(component); else peers.set(component.page, [component]);
      }
      return new Map([...peers].map(([page, components]) => [page, projectUiInputEventComponents({ ...project, ui }, components)]));
    };
    const previousPages = pages(before), nextPages = pages(after);
    for (const [page, nextPeers] of nextPages) {
      if (!nextPeers.some(component => component.scriptBehaviors?.length)) continue;
      const previousPeers = previousPages.get(page) ?? [];
      const prior = new Map(previousPeers.map(component => [component.id, component]));
      const current = new Map(nextPeers.map(component => [component.id, component]));
      for (const owner of nextPeers) for (const behavior of owner.scriptBehaviors ?? []) {
        const oldOwner = prior.get(owner.id);
        if (!oldOwner?.scriptBehaviors?.some(previous => previous.id === behavior.id)) continue;
        const fail = (previous: UiComponent) => {
          const name = before.instances?.find(instance => instance.id === instanceId)?.name ?? '基础界面';
          throw new Error(`方案“${name}”中“${componentName(owner)}”的${behavior.builtin ? '内置组件' : behavior.definition ? '自定义组件' : '旧版脚本挂载'}仍引用“${componentName(previous)}”。请先更换触发来源或目标。`);
        };
        const graph = behavior.definition ? definitions.get(behavior.graphId) : undefined;
        for (const event of graph ? uiComponentEvents(graph, behavior) : [{ id: 'default', event: behavior.event }]) if (!['show', 'hide', 'timer', 'message'].includes(event.event)) {
          const attached = { ...behavior, event: event.event, sourceId: behavior.eventSources?.[event.id] ?? behavior.sourceId };
          const previous = resolveUiBehaviorEventSource(previousPeers, oldOwner, attached);
          const next = resolveUiBehaviorEventSource(nextPeers, owner, attached);
          if (previous && uiScriptEvents(project, previous).includes(event.event) && (!next || !uiScriptEvents(project, next).includes(event.event))) fail(previous);
        }
        const definition = graph?.componentDefinition;
        visitUiBehaviorComponentReferences(behavior, id => {
          const previous = prior.get(id);
          if (previous && !current.has(id)) fail(previous);
        });
        if (graph && definition?.version === 2) for (const pin of graph.exposedInputs) {
          const field = componentFieldForPin(graph, pin), input = behavior.inputs[pin.id];
          const type = field?.type === 'list' ? field.itemType : field?.type;
          if (type !== 'component' && type !== 'object') continue;
          const ids = input?.source === 'component' ? [input.componentId] : input?.source === 'object' ? [input.objectId] : input?.source === 'list' ? input.values : input?.source === 'self' ? [owner.id] : [];
          const kind = field?.targetKind as Parameters<typeof uiBehaviorTargetMatches>[1];
          const matches = (target: UiComponent | undefined) => !!target && (type === 'object' ? !!target.objectRoot && (!kind || target.kind === kind) : !target.objectRoot && uiBehaviorTargetMatches(target, kind));
          for (const id of ids) if (typeof id === 'string') {
            const previous = prior.get(id);
            if (previous && matches(previous) && !matches(current.get(id))) fail(previous);
          }
        }
        for (const [pinId, input] of Object.entries(behavior.inputs)) if (input.source === 'component') {
          const previous = prior.get(input.componentId), next = current.get(input.componentId), kind = definition?.targets?.[pinId];
          if (previous && uiBehaviorTargetMatches(previous, kind) && (!next || !uiBehaviorTargetMatches(next, kind))) fail(previous);
        }
      }
    }
  }
}

/** Hide an inherited subtree without discarding this scheme's authored overrides. */
export function hideInheritedUiObject(project: Project, id: string): void {
  const active = project.ui.instances?.find(instance => instance.id === project.ui.activeInstanceId);
  if (!active || active.hiddenComponentIds?.includes(id)) return;
  const inherited = effectiveUiComponents({ ...project.ui, activeInstanceId: active.baseUiId });
  if (!inherited.some(component => component.id === id)) return;
  const hiddenComponentIds = [...(active.hiddenComponentIds ?? []), id];
  const projected = { ...project.ui, instances: project.ui.instances!.map(instance => instance === active ? { ...instance, hiddenComponentIds } : instance) };
  protectStageViewportObjects(project.ui, projected);
  protectDialogMotionWindows(project.ui, projected);
  protectUiControllerTargets(project.ui, projected);
  protectUiBehaviorTargets(project, projected);
  active.hiddenComponentIds = hiddenComponentIds;
}

/** Restore one override without introducing hierarchy problems in any affected scheme. */
function restoreInheritedUiObjectOverride(project: Project, id: string, protectControllers = true): void {
  const instances = project.ui.instances ?? [];
  const active = instances.find(instance => instance.id === project.ui.activeInstanceId);
  if (!active || !active.components.some(component => component.id === id)) return;
  const inherited = effectiveUiComponents({ ...project.ui, activeInstanceId: active.baseUiId });
  if (!inherited.some(component => component.id === id)) return;

  const components = active.components.filter(component => component.id !== id);
  const projected = { ...project.ui, instances: instances.map(instance => instance === active ? { ...instance, components } : instance) };
  protectStageViewportObjects(project.ui, projected);
  protectDialogMotionWindows(project.ui, projected);
  if (protectControllers) {
    protectUiControllerTargets(project.ui, projected);
    protectUiBehaviorTargets(project, projected);
    const mediaProblems = uiPageMediaChangeProblems(project.ui, projected);
    if (mediaProblems.length) throw new Error(`无法恢复继承控件：${mediaProblems.join('；')}`);
  }
  const affected = [active, ...instances.filter(instance => instance !== active
    && inheritanceReaches(instances, instance.baseUiId, active.id, item => item.baseUiId))];
  for (const instance of affected) {
    const effective = effectiveUiComponents({ ...projected, activeInstanceId: instance.id });
    const problems = uiHierarchyProblems(effective);
    if (!problems.length) continue;
    const before = effectiveUiComponents({ ...project.ui, activeInstanceId: instance.id });
    const previousProblems = new Map(uiHierarchyProblems(before).map(problem => [problem.id, problem.message]));
    const previousById = new Map(before.map(component => [component.id, component]));
    const nextById = new Map(effective.map(component => [component.id, component]));
    // An unrelated invalid draft must not prevent restoration; a changed bad chain must.
    const problem = problems.find(item => previousProblems.get(item.id) !== item.message
      || !sameParentChain(previousById, nextById, item.id));
    if (problem) {
      const component = nextById.get(problem.id)!;
      throw new Error(`无法恢复继承控件：方案“${instance.name}”中的“${componentName(component)}”层级无效。${problem.message}请先调整父对象关系。`);
    }
  }
  active.components = components;
}

export function restoreInheritedUiObject(project: Project, id: string): void {
  restoreInheritedUiObjectOverride(project, id);
}

function sameParentChain(before: Map<string, UiComponent>, after: Map<string, UiComponent>, id: string): boolean {
  const seen = new Set<string>();
  let current: string | undefined = id;
  while (current && !seen.has(current)) {
    const previous = before.get(current), next = after.get(current);
    if (!!previous !== !!next || previous?.parentId !== next?.parentId || previous?.objectId !== next?.objectId || previous?.objectRoot !== next?.objectRoot || previous?.page !== next?.page) return false;
    seen.add(current);
    current = next && uiObjectParentId(next);
  }
  return true;
}

function removeLocalUiSubtrees(theme: UiTheme, roots: UiComponent[], active?: UiInstance): void {
  const rootIds = roots.map(component => component.id);
  const instances = theme.instances ?? [];
  const affected = instances.filter(instance => !active || instance.id === active.id
    || inheritanceReaches(instances, instance.baseUiId, active.id, item => item.baseUiId));
  const includingHidden = { ...theme, instances: instances.map(instance => ({ ...instance, hiddenComponentIds: undefined })) };
  const scopes = new Map<string | undefined, { byId: Map<string, UiComponent>; subtree: Set<string> }>();
  function scope(instanceId?: string) {
    const cached = scopes.get(instanceId);
    if (cached) return cached;
    const components = instanceId ? effectiveUiComponents({ ...includingHidden, activeInstanceId: instanceId }) : theme.components;
    const resolved = { byId: new Map(components.map(component => [component.id, component])), subtree: uiSubtreeIds(components, rootIds) };
    scopes.set(instanceId, resolved);
    return resolved;
  }
  const removals = affected.map(instance => {
    const { subtree } = scope(instance.id);
    const parent = scope(instance.baseUiId);
    for (const component of instance.components) {
      const inherited = parent.byId.get(component.id);
      if (!inherited || uiObjectParentId(inherited) === uiObjectParentId(component) || parent.subtree.has(component.id) === subtree.has(component.id)) continue;
      const name = componentName(component), rootName = roots.length === 1 ? `“${componentName(roots[0])}”` : '所选控件';
      if (subtree.has(component.id)) {
        throw new Error(`方案“${instance.name}”把“${name}”移到了${rootName}下。请先在该方案把“${name}”移到${rootName}外，再删除${rootName}。`);
      }
      throw new Error(`方案“${instance.name}”把“${name}”移到了${rootName}外。要保留它，请先在该方案创建副本。把原控件移回${rootName}下后即可删除${rootName}。`);
    }
    return { instance, subtree };
  });
  if (!active) {
    const { subtree } = scope();
    theme.components = theme.components.filter(component => !subtree.has(component.id));
  }
  for (const { instance, subtree } of removals) {
    if (instance.components.some(component => subtree.has(component.id))) {
      instance.components = instance.components.filter(component => !subtree.has(component.id));
    }
    if (instance.hiddenComponentIds?.some(id => subtree.has(id))) {
      instance.hiddenComponentIds = instance.hiddenComponentIds.filter(id => !subtree.has(id));
    }
  }
}

function applyUiObjectRemoval(project: Project, rootIds: readonly string[]): void {
  const selected = new Set(rootIds);
  for (const page of project.ui.customPages) {
    const roots = page.components.filter(component => selected.has(component.id));
    if (!roots.length) continue;
    const subtree = uiSubtreeIds(page.components, roots.map(component => component.id));
    page.components = page.components.filter(component => !subtree.has(component.id));
    for (const id of subtree) selected.delete(id);
  }
  if (!selected.size) return;
  const active = project.ui.instances?.find(i => i.id === project.ui.activeInstanceId);
  if (active) {
    const inherited = effectiveUiComponents({ ...project.ui, activeInstanceId: active.baseUiId });
    for (const component of inherited) {
      if (!selected.delete(component.id)) continue;
      if (active.components.some(item => item.id === component.id)) restoreInheritedUiObjectOverride(project, component.id, false);
      else if (!active.hiddenComponentIds?.includes(component.id)) active.hiddenComponentIds = [...(active.hiddenComponentIds ?? []), component.id];
    }
  }
  const roots = (active?.components ?? project.ui.components).filter(component => selected.has(component.id));
  if (roots.length) removeLocalUiSubtrees(project.ui, roots, active);
}

export function removeUiObjects(project: Project, ids: readonly string[]): void {
  if (!ids.length) return;
  const problem = uiObjectsRemovalProblem(project, ids);
  if (problem) throw new Error(problem);
  const updated = mutateProject(project, draft => {
    const removed = new Map(declaredUiComponents(draft).map(component => [component.id, component]));
    applyUiObjectRemoval(draft, ids);
    protectStageViewportObjects(project.ui, draft.ui);
    protectDialogMotionWindows(project.ui, draft.ui);
    protectUiControllerTargets(project.ui, draft.ui);
    protectUiBehaviorTargets(project, draft.ui);
    const mediaProblems = uiPageMediaChangeProblems(project.ui, draft.ui);
    if (mediaProblems.length) throw new Error(`无法删除或恢复控件：${mediaProblems.join('；')}`);
    for (const surviving of declaredUiComponents(draft)) removed.delete(surviving.id);
    removeUiComponentBehaviors(draft, removed);
    if (draft.ui.prefabInstances?.some(instance => removed.has(instance.rootId))) draft.ui.prefabInstances = draft.ui.prefabInstances.filter(instance => !removed.has(instance.rootId));
  });
  if (updated.ui !== project.ui) project.ui = updated.ui;
  if (updated.blueprints !== project.blueprints) project.blueprints = updated.blueprints;
  if (updated.timelinePresets !== project.timelinePresets) project.timelinePresets = updated.timelinePresets;
}

export function removeUiObject(project: Project, id: string): void {
  removeUiObjects(project, [id]);
}
