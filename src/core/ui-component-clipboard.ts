import { effectiveUiComponents, effectiveUiTheme, inheritanceReaches, localUiComponents, makeId, uiComponentLimit, uiPageSchema, type Project, type UiAnimationClip, type UiComponent, type UiPrefabInstance } from './model';
import type { UiScriptBehavior } from './behavior-script-schema';
import { clipReference, componentReferences, selectionClips, selectionEventGraphs, transferEventGraphs, validateSharedCallbacks, type UiEventFragment } from './ui-clipboard-events';
import { prepareUiComponentsForPaste } from './ui-component-page';
import { uiSharedTemplateFontSize } from './ui-component-templates';
import { uiSelectionRoots } from './ui-arrange';
import { detachedUiPartFields, reparentUiComponent, uiAncestors, uiSubtreeIds } from './ui-hierarchy';
import { uiPageComponents } from './ui-logic';
import { cloneData } from './project-mutation';
import { projectGraphs } from './project-resources';
import { componentName } from './ui-names';
import { nativeSlotForCopy } from './preferences';
import { pageAndBindingFormat, requireProjectFormat, uiComponentRequiresFormat2 } from './project-format';
import { pasteUiPrefabSelection } from './ui-prefab-clipboard';
import { remapUiControllerTargets } from './ui-controller-schema';
import { uiStageDisplayPlacementProblems } from './ui-stage-display-transfer';
import { isUiPageMedia } from './ui-page-media';
import { uiPageMediaChangeProblems, uiPageMediaPlacementProblems } from './ui-page-media-transfer';
import { collectReferences, componentShape, projectIdentities, referenceContext, rewriteReferences, uiClickPlanShape } from './project-references';
import { assertUiSelectionInteraction } from './ui-prefab-interaction';
import { uiTransformInputProblem } from './ui-confirmation-validation';
import { uiBehaviorReferencesComponents, visitUiBehaviorComponentReferences } from './component-v2-references';

export interface UiSelectionClipboard {
  projectId: string; pageId: string; instanceId?: string; cut: boolean; roots: string[];
  components: UiComponent[]; events: UiEventFragment[]; animations: UiAnimationClip[];
  prefabInstances?: UiPrefabInstance[];
}

function referencingBehavior(component: UiComponent, ids: ReadonlySet<string>) {
  return component.scriptBehaviors?.find(behavior => uiBehaviorReferencesComponents(behavior, ids));
}

function behaviorLocation(component: UiComponent, behavior: UiScriptBehavior): string {
  return `“${componentName(component)}”的${behavior.definition || behavior.builtin ? '组件' : '旧版脚本挂载'}`;
}

function indicatorUses(component: UiComponent, ids: ReadonlySet<string>): boolean {
  const targetId = component.dialogueIndicator?.targetId;
  return !!targetId && ids.has(targetId);
}

export function requireUiSelectionObjectOwners(components: readonly UiComponent[]): void {
  const byId = new Map(components.map(component => [component.id, component]));
  for (const component of components) if (component.objectId) {
    const owner = byId.get(component.objectId);
    if (!owner?.objectRoot || owner.kind !== 'panel' || owner.objectId || owner.page !== component.page) throw new Error(`“${componentName(component)}”的所属对象未完整包含在复制内容中，请把所属对象一起复制。`);
    if (component.parentId || component.layout || component.template || component.templatePart || component.x !== 0 || component.y !== 0 || component.width !== 1 || component.height !== 1) throw new Error(`“${componentName(component)}”的组件布局数据已变化，请重新复制所属对象。`);
  }
}

function pageOwner(project: Project, pageId: string) {
  if (pageId.startsWith('ui:')) {
    const parsed = uiPageSchema.safeParse(pageId.slice(3));
    if (project.ui.activeInstanceId && !project.ui.instances?.some(instance => instance.id === project.ui.activeInstanceId)) throw new Error('此界面方案已不存在，请重新选择。');
    if (parsed.success && parsed.data !== 'custom') return { page: parsed.data, local: localUiComponents(project.ui), instanceId: project.ui.activeInstanceId ?? 'base' };
  } else {
    const custom = project.ui.customPages.find(page => page.id === pageId);
    if (custom) return { page: 'custom' as const, local: custom.components, instanceId: undefined };
  }
  throw new Error('此页面已不存在，请重新选择。');
}

export function captureUiSelection(project: Project, pageId: string, selected: readonly string[], { detach = true, cut = false } = {}): UiSelectionClipboard {
  const { instanceId, local, page } = pageOwner(project, pageId), peers = page === 'custom' ? local : effectiveUiComponents(project.ui).filter(component => component.page === page);
  const roots = uiSelectionRoots(peers, selected);
  const peerIds = new Set(peers.map(component => component.id));
  if (!roots.length || selected.some(id => !peerIds.has(id))) throw new Error('所选控件已变化，请重新选择。');
  const ids = uiSubtreeIds(peers, roots), components = cloneData(peers.filter(component => ids.has(component.id)));
  if (cut && (components.some(component => component.editor?.locked) || roots.some(id => uiAncestors(peers, id).some(parent => parent.editor?.locked)))) throw new Error('控件或子对象已锁定，请先解锁再剪切。');
  const rootIds = new Set(roots);
  if (detach) for (const root of components.filter(component => rootIds.has(component.id) && component.parentId)) {
    Object.assign(root, reparentUiComponent(peers, root.id, undefined, project), { childLayer: undefined });
  }
  requireUiSelectionObjectOwners(components);
  const events = selectionEventGraphs(project, pageId, ids);
  const prefabInstances = project.ui.prefabInstances?.filter(instance => instance.pageId === pageId && instance.uiInstanceId === instanceId && ids.has(instance.rootId) && instance.baseline.components.every(component => ids.has(instance.ids[component.id])));
  if (prefabInstances?.length) for (const instance of prefabInstances) for (const template of instance.baseline.graphs) {
    const graph = projectGraphs(project).find(graph => graph.id === instance.ids[template.id]);
    if (graph) { const index = events.findIndex(event => event.id === graph.id); if (index >= 0) events[index] = cloneData(graph); else events.push(cloneData(graph)); }
  }
  return { projectId: project.id, pageId, instanceId, cut, roots, components, events, animations: selectionClips(project, pageId, ids, events), ...(prefabInstances?.length ? { prefabInstances: cloneData(prefabInstances) } : {}) };
}

export function requireMovableUiSelection(project: Project, clipboard: UiSelectionClipboard, ids: ReadonlySet<string>, otherPage: boolean) {
  const source = pageOwner(project, clipboard.pageId);
  if (source.instanceId !== clipboard.instanceId) throw new Error('不能跨界面方案剪切。请使用复制，或切回原方案粘贴。');
  if (source.instanceId && source.instanceId !== 'base') {
    const base = project.ui.instances?.find(instance => instance.id === source.instanceId)?.baseUiId;
    if (effectiveUiComponents({ ...project.ui, activeInstanceId: base }).some(c => ids.has(c.id))) throw new Error('选择中有继承的控件。请复制到目标页，或在所属方案中剪切。');
  }
  if (!otherPage) return;
  const plan = project.ui.clickPlans?.find(plan => collectReferences(plan, uiClickPlanShape).some(found => found.kind === 'component' && found.role === 'use' && ids.has(found.id)));
  if (plan) throw new Error(`点击步骤“${plan.name}”仍固定引用所选控件；请先调整步骤，或留在原页面。`);
  const peers = uiPageComponents(project, clipboard.pageId);
  const customPage = project.ui.customPages.find(page => page.id === clipboard.pageId);
  const usesWindow = (windowId: string | undefined) => windowId !== undefined && ids.has(windowId);
  if (usesWindow(customPage?.dialogMotion?.windowId)) throw new Error('确认框的进出场动效仍引用所选窗口。请先更换动效窗口或使用复制。');
  if (clipboard.pageId === 'ui:messageBox') {
    const { ui } = project, active = ui.activeInstanceId, schemes = ui.instances ?? [];
    const affected = schemes.filter(scheme => scheme.id !== active && (!active || inheritanceReaches(schemes, scheme.id, active, item => item.baseUiId)));
    const usesSchemeWindow = (activeInstanceId?: string) => usesWindow(effectiveUiTheme({ ...ui, activeInstanceId }).pages?.messageBox?.dialogMotion?.windowId);
    if (usesSchemeWindow(active)) throw new Error('确认框的进出场动效仍引用所选窗口。请先更换动效窗口或使用复制。');
    const referencing = affected.find(scheme => usesSchemeWindow(scheme.id));
    if (referencing) throw new Error(`方案“${referencing.name}”的确认框进出场动效仍引用所选窗口。请先更换动效窗口或使用复制。`);
  }
  for (const component of peers) if (!ids.has(component.id) && component.controller?.routes.some(route => ids.has(route.targetId))) throw new Error(`页面控制器“${componentName(component)}”还在使用所选控件。请一并选择后再剪切，或先解除联动。`);
  for (const component of peers) {
    if (ids.has(component.id)) continue;
    if (indicatorUses(component, ids)) throw new Error(`对白继续提示“${componentName(component)}”还在使用所选文字组件。请一并选择提示所属对象再剪切，或先解除提示目标。`);
    const behavior = referencingBehavior(component, ids);
    if (behavior) throw new Error(`${behaviorLocation(component, behavior)}还在使用所选控件。请一并选择后再剪切，或先调整该处引用。`);
  }
  for (const minigame of project.minigames) for (const object of minigame.stageObjects ?? []) {
    const behavior = object.components.find(behavior => uiBehaviorReferencesComponents(behavior, ids));
    if (behavior) throw new Error(`小游戏“${minigame.name}”的舞台组件${behavior.name ? `“${behavior.name}”` : ''}还在使用所选控件。请先调整该处引用，或使用复制。`);
  }
  if (source.instanceId && project.ui.instances?.some(instance => instance.id !== source.instanceId && (instance.components.some(c => ids.has(c.id) || !!c.parentId && ids.has(c.parentId) || !!c.objectId && ids.has(c.objectId) || c.controller?.routes.some(route => ids.has(route.targetId)) || indicatorUses(c, ids) || referencingBehavior(c, ids)) || instance.hiddenComponentIds?.some(id => ids.has(id))))) throw new Error('其他界面方案修改或引用了这个控件或其子对象。请使用复制，或先整理相关方案。');
  const fragments = new Map(clipboard.events.map(graph => [graph.id, new Set(graph.nodes.map(node => node.id))]));
  const clips = new Set(clipboard.animations.map(clip => clip.id));
  for (const clip of project.ui.animations ?? []) if (!clips.has(clip.id) && clip.tracks.some(track => ids.has(track.componentId))) throw new Error(`动画“${clip.name}”还在使用所选控件。请一并选择它的其他控件，或使用复制。`);
  for (const graph of projectGraphs(project)) {
    const owned = fragments.get(graph.id);
    const outside = graph.nodes.find(node => !owned?.has(node.id) && (componentReferences(node).some(id => ids.has(id)) || clips.has(clipReference(node) ?? '')));
    if (outside) throw new Error(`“${graph.name}”的“${outside.name}”还在使用所选控件或它的动画。请先调整该处引用，或使用复制。`);
  }
}

function transferClips(source: UiAnimationClip[], pageId: string, instanceId: string | undefined, move: boolean, componentIds: ReadonlyMap<string, string>, targets: ReadonlySet<string>) {
  const ids = new Map<string, string>();
  const clips = cloneData(source);
  for (const clip of clips) {
    const id = move ? clip.id : makeId('ui_animation');
    ids.set(clip.id, id);
    Object.assign(clip, { id, pageId, uiInstanceId: instanceId });
    if (!move) clip.name = clip.name.slice(0, 115) + ' 副本';
    for (const track of clip.tracks) {
      if (!componentIds.has(track.componentId) && !targets.has(track.componentId)) throw new Error(`动画“${clip.name}”还包含原页面的其他控件。请一并选择后再粘贴。`);
      track.componentId = componentIds.get(track.componentId) ?? track.componentId;
      if (!move) { track.id = makeId('ui_track'); for (const key of track.keys) key.id = makeId('ui_key'); }
    }
  }
  return { ids, clips };
}

/** Prepare the whole transfer before publishing it as one undoable change. Cuts keep their original identities. */
export function pasteUiSelection(project: Project, source: UiSelectionClipboard, pageId: string): string[] {
  if (source.projectId !== project.id) throw new Error('请在原工程中粘贴，以保留控件引用的素材、参数和蓝图。');
  requireUiSelectionObjectOwners(source.components);
  if (source.cut && source.instanceId && project.ui.activeInstanceId !== (source.instanceId === 'base' ? undefined : source.instanceId)) throw new Error('请切回剪切时的界面方案，或改用复制。');
  // A pending cut names live objects. Preserve any edits made between cut and paste.
  const clipboard = source.cut ? captureUiSelection(project, source.pageId, source.roots, { cut: true }) : source;
  if (clipboard.prefabInstances?.length) {
    if (!clipboard.components.some(isUiPageMedia)) return pasteUiPrefabSelection(project, clipboard, pageId);
    const draft = { ...project };
    const roots = pasteUiPrefabSelection(draft, clipboard, pageId);
    const mediaProblems = uiPageMediaChangeProblems(project.ui, draft.ui, pageId);
    if (mediaProblems.length) throw new Error(`不能粘贴页面媒体组件：${mediaProblems.join('；')}`);
    Object.assign(project, { ui: draft.ui, blueprints: draft.blueprints, schemaVersion: draft.schemaVersion });
    return roots;
  }
  const target = pageOwner(project, pageId), otherPage = source.pageId !== pageId;
  const { roots, cut } = clipboard, ids = new Set(clipboard.components.map(c => c.id));
  const origin = cut ? pageOwner(project, source.pageId).local : undefined;
  if (cut) requireMovableUiSelection(project, clipboard, ids, otherPage);
  const count = target.local.length + (cut && origin === target.local ? 0 : ids.size);
  if (count > uiComponentLimit) throw new Error('粘贴后的控件数量超过当前界面的上限。');
  const peers = uiPageComponents(project, pageId), targets = new Set(peers.map(c => c.id));
  const samePlace = !otherPage && source.instanceId === target.instanceId;
  assertUiSelectionInteraction(project, clipboard, pageId, samePlace, cut);
  const controllerTargets = cut && samePlace ? targets : new Set<string>();
  const componentIds = new Map(clipboard.components.map(c => [c.id, cut ? c.id : makeId('ui')]));
  const rootOrder = new Map(roots.map((id, index) => [id, index]));
  const originalById = new Map(clipboard.components.map(component => [component.id, component]));
  const order = Math.max(0, ...peers.map(c => c.editor?.listOrder ?? 0));
  const transformPeers = [...peers.filter(component => !ids.has(component.id)), ...clipboard.components];
  for (const component of clipboard.components) if (component.transformInput && (otherPage || component.transformInput.stack)) {
    const problem = uiTransformInputProblem(project, pageId, component.transformInput, component, transformPeers);
    if (problem) throw new Error(`“${componentName(component)}”不能${otherPage ? '跨页面' : ''}粘贴：${problem}请先调整或解除位置与大小的整卡关联。`);
  }
  const prepared = prepareUiComponentsForPaste(cloneData(clipboard.components), target.page, peers);
  const callbacks = new Set<string>();
  const definitions = new Map(projectGraphs(project).filter(graph => graph.componentDefinition).map(graph => [graph.id, graph.componentDefinition!]));
  const referenceTransferContext = prepared.some(component => component.confirmBeforeClick || Object.values(component.propertyControls ?? {}).some(control => control.mode === 'follow' && control.stack))
    ? referenceContext(projectIdentities(project), project.variables, project) : undefined;
  for (const c of prepared) {
    if (c.confirmBeforeClick && referenceTransferContext) c.confirmBeforeClick = rewriteReferences({ confirmBeforeClick: c.confirmBeforeClick }, componentShape,
      found => found.kind === 'component' ? componentIds.get(found.id) : undefined, referenceTransferContext).confirmBeforeClick;
    if (c.propertyControls && referenceTransferContext) c.propertyControls = rewriteReferences({ propertyControls: c.propertyControls }, componentShape, found => {
      if (found.kind !== 'component' || !found.path.includes('stack')) return;
      const mapped = componentIds.get(found.id);
      if (!mapped && (!samePlace || !targets.has(found.id))) throw new Error(`“${componentName(c)}”的属性来源还引用原页面的对象或组件。请把目标一并选择，或先修改来源。`);
      return mapped;
    }, referenceTransferContext).propertyControls;
    if (c.controller) c.controller = remapUiControllerTargets(c, componentIds, controllerTargets);
    if (c.dialogueIndicator?.targetId) {
      const original = c.dialogueIndicator.targetId, mapped = componentIds.get(original);
      if (mapped) c.dialogueIndicator.targetId = mapped;
      else if (!samePlace || !targets.has(original)) throw new Error('对白继续提示还引用未选中的台词文字组件。请一并选择该文字的所属对象，或先解除提示目标。');
    }
    for (const route of c.controller?.routes ?? []) if (route.kind === 'action' && route.action === 'blueprint' && route.blueprintId) callbacks.add(route.blueprintId);
    if (c.blueprintId && c.action === 'blueprint') callbacks.add(c.blueprintId);
    for (const graph of Object.values(c.events ?? {})) if (graph) callbacks.add(graph);
    for (const behavior of c.scriptBehaviors ?? []) {
      const definition = behavior.definition ? definitions.get(behavior.graphId) : undefined;
      if (behavior.graphId && (!behavior.definition || definition)) callbacks.add(behavior.graphId);
      if (otherPage && Object.values(definition?.routes ?? {}).some(route => (route.kind === 'pageInput' || route.kind === 'pageOutput') && route.pageId !== pageId)) {
        throw new Error(`${behaviorLocation(c, behavior)}依赖原页面的输入或返回值，不能跨页面粘贴。请先调整定义中的联动。`);
      }
      if (!cut) behavior.id = makeId('behavior');
      visitUiBehaviorComponentReferences(behavior, (id, source, replace) => {
        if (!componentIds.has(id) && (!targets.has(id) || (source || behavior.definition) && !samePlace)) throw new Error(`${behaviorLocation(c, behavior)}还引用原页面的${source ? '触发来源' : '其他控件'}。请把目标一并选择后再粘贴。`);
        replace(componentIds.get(id) ?? id);
      });
      for (const input of Object.values(behavior.inputs)) if (input.source === 'pageInput' && input.pageId !== pageId) throw new Error(`${behaviorLocation(c, behavior)}依赖原页面的输入，不能跨页面粘贴。请先调整字段来源。`);
    }
    const rootIndex = rootOrder.get(c.id);
    if (!cut) {
      c.name = componentName(c).slice(0, 115) + ' 副本';
      if (rootIndex !== undefined) {
        c.x += .02; c.y += .02;
        // A copied part without its template root becomes an ordinary child.
        Object.assign(c, detachedUiPartFields(c));
      }
    } else c.editor = originalById.get(c.id)!.editor;
    const template = c.template ?? (c.templatePart === 'title' && c.parentId ? originalById.get(c.parentId)?.template : undefined);
    if (template && c.templateFontSize !== undefined && c.templateFontSize === c.style?.fontSize) {
      c.templateFontSize = uiSharedTemplateFontSize(project, template.kind);
      c.style = { ...c.style, fontSize: c.templateFontSize };
    }
    if (!cut || otherPage) c.nativeSlot = nativeSlotForCopy(c);
    c.id = componentIds.get(c.id)!;
    if (c.parentId) {
      if (!componentIds.has(c.parentId) && !targets.has(c.parentId)) throw new Error('原父对象已不存在，请重新复制。');
      c.parentId = componentIds.get(c.parentId) ?? c.parentId;
    }
    if (c.objectId) c.objectId = componentIds.get(c.objectId)!;
    if (rootIndex !== undefined) c.editor = { ...c.editor, listOrder: order + rootIndex + 1 };
  }
  if (prepared.some(isUiPageMedia)) {
    const mediaProblems = uiPageMediaPlacementProblems(project, pageId, prepared, cut && origin === target.local ? ids : undefined);
    if (mediaProblems.length) throw new Error(`不能粘贴页面媒体组件：${mediaProblems.join('；')}`);
  }
  const transferringEvents = !cut || !samePlace;
  for (const fragment of clipboard.events) for (const node of fragment.nodes) if (typeof node.properties.graphId === 'string' && node.properties.graphId) callbacks.add(node.properties.graphId);
  validateSharedCallbacks(project, callbacks, ids, pageId, !samePlace, cut);
  const animationTransfer = transferringEvents ? transferClips(clipboard.animations, pageId, target.instanceId, cut, componentIds, targets) : undefined;
  const animations = animationTransfer ? [...(project.ui.animations ?? []).filter(clip => !(cut && animationTransfer.ids.has(clip.id))), ...animationTransfer.clips] : undefined;
  if (animations && animations.length > 256) throw new Error('粘贴后的界面动画超过 256 个。');
  const graphs = transferringEvents && clipboard.events.length ? transferEventGraphs(project, clipboard.events, { pageId, instanceId: target.instanceId, otherPage, move: cut, components: componentIds, clips: animationTransfer!.ids, targetIds: targets }) : undefined;
  const stageProblems = uiStageDisplayPlacementProblems(project, pageId, prepared, cut && samePlace ? ids : undefined);
  if (stageProblems.length) throw new Error(`粘贴会产生无效的演出显示联动：${stageProblems.join('；')}`);

  if (cut && origin) {
    for (let index = origin.length - 1; index >= 0; index--) if (ids.has(origin[index].id)) origin.splice(index, 1);
  }
  target.local.push(...prepared);
  if (prepared.some(component => component.scriptBehaviors?.length)) requireProjectFormat(project, 11);
  if (prepared.some(uiComponentRequiresFormat2)) requireProjectFormat(project, 2);
  if (graphs) project.blueprints = graphs;
  if (animations && animationTransfer?.clips.length) project.ui.animations = animations;
  requireProjectFormat(project, pageAndBindingFormat(project));
  return roots.map(root => componentIds.get(root)!);
}
