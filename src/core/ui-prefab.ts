import { availableBlueprintName } from './blueprint-names';
import { behaviorScriptProblem } from './behavior-script';
import { nativeBlueprintProblem } from './runtime-extensions';
import { localUiComponents, makeId, uiComponentLimit, uiPageSchema, uiPrefabInternalIds, uiPrefabSchema, type BlueprintGraph, type Project, type UiComponent, type UiPrefab, type UiPrefabInstance } from './model';
import { parameterKind } from './parameter-sets';
import { cloneData } from './project-mutation';
import { pageAndBindingFormat, requireProjectFormat } from './project-format';
import { collectReferences, componentShape, graphShape, projectIdentities, referenceContext, rewriteReferences, uiPrefabShape, type CollectedReference } from './project-references';
import { projectGraphs } from './project-resources';
import { nativeSlotForCopy } from './preferences';
import { captureUiSelection } from './ui-component-clipboard';
import { prepareUiComponentsForPaste } from './ui-component-page';
import { componentEvents } from './ui-clipboard-events';
import { uiPageComponents } from './ui-logic';
import { uiParameterBindingMarker, markUiParameterBindingGraph } from './ui-parameter-links';
import { managedResourceOrigins, packageResourceOrigins, retainExtensionOrigins } from './extension-provenance';
import { uiControllerSlotSource, type UiController, type UiControllerSlotSource } from './ui-controller-schema';
import { resolveUiControllerPage, uiControllerRouteKey } from './ui-controller-routes';
import { uiControllerSingletonSlot } from './ui-controller-sharing';
import { uiStageDisplayAttachmentProblem } from './ui-stage-display';
import { uiStageDisplayPlacementProblems, uiStageDisplayTransferProblems } from './ui-stage-display-transfer';
import { uiPageMediaProblems } from './ui-page-media';
import { uiPageMediaPlacementProblems } from './ui-page-media-transfer';
import { confirmationMessageInputId, isConfirmationPage } from './ui-confirmation';
import { uiTransformInputProblem } from './ui-transform-input';
import { adaptSystemConfirmationPrefab, isSystemConfirmationWindow } from './ui-system-prefabs';
import { uiActionHostProblem } from './ui-availability';
import { uiBuiltinFieldProblem, uiBuiltinPrefabPublicField } from './ui-builtin-components';
import { findUiAnimationPreset } from './ui-animation-presets';
import { isExternalPopupPort, uiPrefabClickPlanProblems } from './ui-prefab-interaction';
import { uiClickPlanComponentProblems, uiClickPlanProblems } from './ui-click-steps-validation';
import { findUiClickPlan, isUiClickStepsMount } from './ui-click-steps';
import { dataDialogNodeTransferProblem, isDataDialogTransferNode } from './ui-interaction-transfer';
import { confirmationSlot } from './ui-native-confirmation';
import { prefabPublicFields, type UiPrefabFieldRequest } from './ui-prefab-fields';

export const uiPrefabPartReference = (kind: CollectedReference['kind']) => ['component', 'galleryGroup', 'uiScriptBehavior', 'graph', 'graphNode', 'graphLink', 'graphVariable', 'timelineTrack', 'uiAnimation', 'uiAnimationTrack', 'uiAnimationKey'].includes(kind);

export function uiPrefabPage(project: Project, pageId: string) {
  if (!pageId.startsWith('ui:')) {
    const page = project.ui.customPages.find(page => page.id === pageId);
    if (page) return { page: 'custom' as const, components: page.components, instanceId: undefined };
  } else {
    const parsed = uiPageSchema.safeParse(pageId.slice(3));
    if (parsed.success && parsed.data !== 'custom') {
      if (project.ui.activeInstanceId && !project.ui.instances?.some(instance => instance.id === project.ui.activeInstanceId)) throw new Error('所属界面方案已不存在。');
      return { page: parsed.data, components: localUiComponents(project.ui), instanceId: project.ui.activeInstanceId ?? 'base' };
    }
  }
  throw new Error('目标页面已不存在。');
}

export function uiPrefabInstanceFor(project: Project, componentId: string, pageId?: string): UiPrefabInstance | undefined {
  return project.ui.prefabInstances?.find(instance => (!pageId || instance.pageId === pageId)
    && (!instance.uiInstanceId || instance.uiInstanceId === (project.ui.activeInstanceId ?? 'base'))
    && instance.baseline.components.some(component => instance.ids[component.id] === componentId));
}

export function uiPrefabUses(project: Project, prefabId: string): string[] {
  return (project.ui.prefabInstances ?? []).filter(instance => instance.prefabId === prefabId).map(instance => {
    const owner = { ...project, ui: { ...project.ui, activeInstanceId: instance.uiInstanceId === 'base' ? undefined : instance.uiInstanceId } };
    const root = uiPageComponents(owner, instance.pageId).find(component => component.id === instance.rootId);
    return `${instance.pageId} · ${root?.name || root?.text || instance.rootId}`;
  });
}

export function removeUiPrefab(project: Project, prefabId: string): void {
  const uses = uiPrefabUses(project, prefabId);
  if (uses.length) throw new Error(`预制体仍有 ${uses.length} 个实例：${uses.slice(0, 8).join('、')}。请先解除这些实例的关联。`);
  project.ui.prefabs = project.ui.prefabs?.filter(prefab => prefab.id !== prefabId);
}

export function uiPrefabContext(project: Project, prefab?: UiPrefab) {
  const identities = projectIdentities(project);
  if (prefab) for (const found of collectReferences(prefab, uiPrefabShape)) if (found.role === 'define') {
    if (!identities.has(found.kind)) identities.set(found.kind, new Set());
    identities.get(found.kind)!.add(found.id);
  }
  return referenceContext(identities, project.variables, project);
}

export function uiPrefabProblems(project: Project, prefab: UiPrefab): string[] {
  const parsed = uiPrefabSchema.safeParse(prefab);
  if (!parsed.success) return parsed.error.issues.map(issue => `${issue.path.join('.')}：${issue.message}`);
  const problems = new Set<string>(), internal = new Set(uiPrefabInternalIds(prefab)), context = uiPrefabContext(project, prefab);
  const controls = new Map(prefab.components.map(component => [component.id, component]));
  const bindings = new Map(prefab.bindings.map(binding => [binding.id, binding]));
  const definitions = new Map([...projectGraphs(project), ...prefab.graphs].map(graph => [graph.id, graph]));
  for (const component of prefab.components) for (const behavior of component.scriptBehaviors ?? []) {
    if (behavior.builtin && !isUiClickStepsMount(behavior)) {
      const problem = uiBuiltinFieldProblem(project, component, behavior.builtin, prefab.components);
      if (problem) problems.add(`内置组件“${behavior.builtin.type}”：${problem}`);
    }
    if (behavior.definition && !definitions.get(behavior.graphId)?.componentDefinition) problems.add(`自定义组件“${behavior.name || behavior.graphId}”缺少定义。请恢复对应扩展或先解除挂载。`);
  }
  for (const field of prefab.exposed) if (field.path.startsWith('scriptBehaviors.') && !uiBuiltinPrefabPublicField(controls.get(field.componentId), field.path)) {
    problems.add(`公开字段“${field.name}”不属于可公开的内置组件字段。`);
  }
  if (prefab.controllerOnly) {
    const root = controls.get(prefab.rootId);
    if (root) {
      const pageProblem = uiControllerPrefabPageProblem(prefab, root.page);
      if (pageProblem) problems.add(pageProblem);
      const singletons = new Set<string>();
      for (const slot of root.controller?.openSlots ?? []) if (uiControllerSingletonSlot(slot)) {
        const key = uiControllerRouteKey(slot);
        if (singletons.has(key)) problems.add('控制器逻辑预制体包含重复的系统专用槽位，请先移除重复项。');
        singletons.add(key);
      }
    }
  }
  for (const controller of prefab.components) for (const route of controller.controller?.routes ?? []) {
    const target = controls.get(route.targetId);
    if (!target || target.page !== controller.page || route.kind === 'stage' && !target.objectRoot
      || route.kind === 'stageDisplay' && (!target.stageDisplay || uiStageDisplayAttachmentProblem(target))) {
      problems.add(`页面控制器“${controller.name || controller.id}”的目标“${route.targetId}”不在预制体的同一页，或不符合演出联动要求。请将目标一起纳入根对象，或移除联动。`);
    }
    if ((route.kind === 'preference' || route.kind === 'action') && route.characterId && !project.characters.some(character => character.id === route.characterId)) {
      problems.add(`页面控制器“${controller.name || controller.id}”引用的配音角色已不存在。`);
    }
  }
  for (const problem of uiStageDisplayTransferProblems(project, '', prefab.components)) problems.add(problem);
  for (const problem of uiPageMediaProblems(prefab.components)) problems.add(problem.message);
  for (const graph of prefab.graphs) {
    if (graph.native) problems.add(`预制体不能内嵌高级代码入口“${graph.name}”；请引用已安装的共用入口。`);
    if (graph.componentDefinition) problems.add(`预制体不能内嵌自定义组件定义“${graph.name}”；请引用作品中的共用定义。`);
    const problem = behaviorScriptProblem(graph);
    if (problem) problems.add(`行为“${graph.name}”：${problem}`);
  }
  const references = collectReferences(prefab, uiPrefabShape, context);
  for (const problem of uiPrefabClickPlanProblems(project, references, { context, remappedGraphs: new Set(prefab.graphs.map(graph => graph.id)) })) problems.add(problem);
  for (const graph of prefab.graphs) for (const node of graph.nodes) if (isDataDialogTransferNode(node)) {
    const problem = dataDialogNodeTransferProblem(project, graph, node, graph.links);
    if (problem) problems.add(`预制体的蓝图“${graph.name}”：${problem}`);
  }
  for (const found of references) {
    if (found.role !== 'use') continue;
    if (found.kind === 'pageInput' && found.path[0] === 'components' && found.path[2] === 'confirmBeforeClick') continue;
    const caller = found.path[0] === 'graphs' && typeof found.path[1] === 'number' ? prefab.graphs[found.path[1]] : undefined;
    if ((found.kind === 'pageVariable' || found.kind === 'pageInput' || found.kind === 'pageOutput') && !isExternalPopupPort(project, caller, found)) {
      problems.add('预制体不能隐式读取原页面的变量或输入、结果；请改为显式绑定作品变量或蓝图输入。');
      continue;
    }
    if (found.kind === 'uiAnimationPreset' && !findUiAnimationPreset(project.ui, found.id)) problems.add(`界面动画预设“${found.id}”已不存在。请在预制体的蓝图中重新选择预设。`);
    if (internal.has(found.id) && uiPrefabPartReference(found.kind)) continue;
    if (found.kind === 'component' && found.path[0] === 'components' && found.path[2] === 'dialogueIndicator' && found.path[3] === 'targetId') {
      problems.add('对白继续提示的台词目标不在预制体中。请把目标文字的所属对象纳入同一个预制体，或先解除提示目标。');
    } else if (found.kind === 'component' || found.kind === 'uiAnimation') problems.add(`预制体引用了外部${found.kind === 'component' ? '控件' : '动画'}“${found.id}”，请把它一起纳入根控件。`);
    if (found.kind === 'variable') {
      const variable = project.variables.find(variable => variable.id === found.id), binding = bindings.get(found.id);
      if (!variable) problems.add(`变量“${found.id}”已不存在。`);
      else if (!variable.source && !binding) problems.add(`变量“${variable.name}”缺少预制体绑定入口。`);
      else if (binding && (parameterKind(variable) !== binding.type || found.writes && binding.access !== 'readWrite')) problems.add(`变量“${variable.name}”的绑定类型或读写权限不匹配。`);
      if (variable?.source && found.writes && found.path[0] !== 'bindings') {
        const component = found.path[0] === 'components' && typeof found.path[1] === 'number' ? prefab.components[found.path[1]] : undefined;
        if (!component?.readOnly) problems.add(`游戏数据“${variable.name}”只能读取。`);
      }
    }
    if (found.kind === 'graph' && !projectGraphs(project).some(graph => graph.id === found.id)) problems.add(`共用蓝图“${found.id}”已不存在。`);
    if (found.kind === 'character' && found.path[0] === 'components' && found.path[2] === 'controller' && !project.characters.some(character => character.id === found.id)) problems.add('页面控制器引用的角色已不存在。');
  }
  const shared = new Set(references.filter(found => found.role === 'use' && found.kind === 'graph' && !internal.has(found.id)).map(found => found.id));
  for (const id of shared) {
    const graph = projectGraphs(project).find(graph => graph.id === id);
    if (!graph) continue;
    const nativeProblem = nativeBlueprintProblem(project, graph);
    if (nativeProblem) problems.add(`共用高级代码入口“${graph.name}”：${nativeProblem}`);
    if (graph.uiPageId) problems.add(`共用蓝图“${graph.name}”属于特定页面；请改为独立蓝图或控件事件。`);
    const sharedReferences = collectReferences(graph, graphShape, context);
    for (const problem of uiPrefabClickPlanProblems(project, sharedReferences, { context, remappedGraphs: new Set(prefab.graphs.map(graph => graph.id)) })) problems.add(problem);
    for (const found of sharedReferences) if (found.role === 'use') {
      if (['component', 'uiAnimation', 'pageVariable', 'pageInput', 'pageOutput'].includes(found.kind) && !isExternalPopupPort(project, graph, found)) problems.add(`共用蓝图“${graph.name}”依赖固定控件或页面数据，不能让多个实例共用。`);
      if (found.kind === 'uiAnimationPreset' && !findUiAnimationPreset(project.ui, found.id)) problems.add(`共用蓝图“${graph.name}”使用的界面动画预设“${found.id}”已不存在。`);
      if (found.kind === 'graph') shared.add(found.id);
    }
  }
  return [...problems];
}

export function prefabBindingsFor(project: Project, prefab: Pick<UiPrefab, 'components' | 'graphs' | 'animations'>): UiPrefab['bindings'] {
  const access = new Map<string, 'read' | 'readWrite'>(), context = uiPrefabContext(project);
  const found = [...prefab.components.flatMap(component => collectReferences(component, componentShape, context)), ...prefab.graphs.flatMap(graph => collectReferences(graph, graphShape, context))];
  for (const reference of found) if (reference.kind === 'variable' && reference.role === 'use') {
    if (reference.writes || !access.has(reference.id)) access.set(reference.id, reference.writes ? 'readWrite' : 'read');
  }
  return [...access].flatMap(([id, access]) => {
    const variable = project.variables.find(variable => variable.id === id);
    if (!variable) throw new Error(`预制体使用的变量“${id}”不存在。`);
    return variable.source ? [] : [{ id, name: variable.name || id, type: parameterKind(variable), access }];
  });
}

function checkPrefabName(project: Project, name: string) {
  if ((project.ui.prefabs?.length ?? 0) >= 256) throw new Error('预制体数量已达到 256 个。');
  if (!name.trim()) throw new Error('请填写预制体名称。');
  if (project.ui.prefabs?.some(prefab => prefab.name === name.trim())) throw new Error('已有同名预制体，请使用不同名称。');
}

export function uiControllerPrefabSlots(component: UiComponent): UiControllerSlotSource[] {
  return [...(component.controller?.openSlots ?? []), ...(component.controller?.routes.map(uiControllerSlotSource) ?? [])];
}

export function unwiredUiPrefabController(source: UiController, slots: UiControllerSlotSource[]): UiController {
  return { version: source.version, routes: [], ...(source.enabled !== undefined ? { enabled: source.enabled } : {}), ...(slots.length ? { openSlots: slots } : {}) };
}

export function createUiControllerPrefab(project: Project, pageId: string, componentId: string, name: string): UiPrefab {
  checkPrefabName(project, name);
  const peers = uiPageComponents(project, pageId), component = peers.find(item => item.id === componentId);
  if (!component?.controller || !component.objectRoot) throw new Error('请先选中装有页面控制器的空对象。');
  const issue = resolveUiControllerPage(project, peers, pageId).problems.find(problem => problem.ownerId === componentId);
  if (issue) throw new Error(`请先修正控制器的联动：${issue.message}`);
  const openSlots = uiControllerPrefabSlots(component);
  if (!openSlots.length) throw new Error('请先在控制器中添加至少一个槽位。');
  const root: UiComponent = { id: makeId('prefab_part'), page: component.page, kind: 'panel', text: '', name: name.trim(),
    objectRoot: true, x: .12, y: .12, width: .2, height: .12, controller: unwiredUiPrefabController(component.controller, openSlots) };
  const prefab: UiPrefab = { version: 1, id: makeId('prefab'), name: name.trim(), revision: 1, controllerOnly: true,
    rootId: root.id, components: [root], graphs: [], animations: [], bindings: [], exposed: [] };
  const pageProblem = uiControllerPrefabPageProblem(prefab, component.page, { project, pageId });
  if (pageProblem) throw new Error(pageProblem);
  prefab.bindings = prefabBindingsFor(project, prefab);
  const problems = uiPrefabProblems(project, prefab);
  if (problems.length) throw new Error(problems.join('\n'));
  const stored = uiPrefabSchema.parse(prefab);
  (project.ui.prefabs ??= []).push(stored);
  retainCapturedPrefabOrigins(project, stored, [component.id]);
  requireProjectFormat(project, pageAndBindingFormat(project));
  return stored;
}

export function uiPrefabSource(project: Project, pageId: string, selectedIds: readonly string[]) {
  const captured = captureUiSelection(project, pageId, selectedIds);
  if (captured.roots.length !== 1) throw new Error('请选择一个根控件；需要组合多个对象时，先把它们放进同一个容器。');
  const graphs = captured.events.map(({ managedBinding: _managed, ...graph }) => graph);
  const source: UiPrefab = { version: 1, id: makeId('prefab'), name: '', revision: 1, rootId: captured.roots[0], components: captured.components, graphs, animations: captured.animations, bindings: [], exposed: [] };
  const carried = new Set(graphs.map(graph => graph.id)), context = uiPrefabContext(project);
  const available = new Map(projectGraphs(project).map(graph => [graph.id, graph]));
  for (const component of source.components) for (const behavior of component.scriptBehaviors ?? []) {
    if (behavior.definition && !available.get(behavior.graphId)?.componentDefinition) throw new Error(`自定义组件“${behavior.name || behavior.graphId}”缺少定义。请恢复对应扩展或先解除挂载。`);
  }
  const callbacks = new Set(collectReferences(source, uiPrefabShape, context).filter(found => found.kind === 'graph' && found.role === 'use').map(found => found.id));
  for (const id of callbacks) {
    if (carried.has(id)) continue;
    const graph = available.get(id);
    if (!graph) throw new Error(`回调蓝图“${id}”已不存在。`);
    if (graph.native || graph.componentDefinition) continue;
    const copied = cloneData(graph);
    graphs.push(copied); carried.add(id);
    for (const found of collectReferences(copied, graphShape, context)) if (found.role === 'use') {
      if (found.kind === 'graph') callbacks.add(found.id);
      if (found.kind === 'uiAnimation' && !source.animations.some(animation => animation.id === found.id)) {
        const animation = project.ui.animations?.find(animation => animation.id === found.id);
        if (animation) source.animations.push(cloneData(animation));
      }
    }
  }
  source.bindings = prefabBindingsFor(project, source);
  const planProblems = uiPrefabClickPlanProblems(project, collectReferences(source, uiPrefabShape, context), { context, remappedGraphs: carried });
  if (planProblems.length) throw new Error(planProblems.join('\n'));
  return { source, origins: [...captured.components.map(component => component.id), ...captured.events.map(graph => graph.id)] };
}

export function createUiPrefab(project: Project, pageId: string, selectedIds: readonly string[], name: string, fields: readonly UiPrefabFieldRequest[] = []): UiPrefab {
  checkPrefabName(project, name);
  const { source, origins } = uiPrefabSource(project, pageId, selectedIds);
  source.name = name.trim();
  source.exposed = prefabPublicFields(source.components, fields);
  const ids = new Map(uiPrefabInternalIds(source).map(id => [id, makeId('prefab_part')]));
  const created = rewriteReferences(source, uiPrefabShape, found => uiPrefabPartReference(found.kind) ? ids.get(found.id) : undefined, uiPrefabContext(project, source));
  for (const graph of created.graphs) {
    delete graph.uiPageId;
    delete graph.uiInstanceId;
    for (const node of graph.nodes) if (componentEvents.has(node.type) || node.type === 'eventTimer') {
      delete node.properties.uiInstanceId;
      if (node.type === 'eventTimer') node.properties.pageId = 'ui:main';
    }
  }
  for (const clip of created.animations) { delete clip.uiInstanceId; clip.pageId = 'ui:main'; }
  const problems = uiPrefabProblems(project, created);
  if (problems.length) throw new Error(problems.join('\n'));
  const stored = uiPrefabSchema.parse(created);
  (project.ui.prefabs ??= []).push(stored);
  retainCapturedPrefabOrigins(project, stored, origins);
  requireProjectFormat(project, pageAndBindingFormat(project));
  return stored;
}

function retainCapturedPrefabOrigins(project: Project, prefab: UiPrefab, captured: string[]) {
  const origins = project.extensions?.installed.flatMap(record => record.resources.flatMap(resource => {
    const owned = resource.kind === 'page' ? resource.baseline.components.map(component => component.id) : [resource.projectId];
    return owned.some(id => captured.includes(id)) ? managedResourceOrigins(record, resource) : [];
  })) ?? [];
  for (const credit of project.extensions?.credits ?? []) if (credit.resourceIds.some(id => captured.includes(id))) origins.push(credit);
  if (origins.length) retainExtensionOrigins(project.extensions ??= { formatVersion: 2, installed: [], adoptions: [] }, origins, { resourceIds: [prefab.id] });
}

export function uiControllerPrefabPageProblem(prefab: UiPrefab, page: UiComponent['page'], _target?: { project: Project; pageId: string }): string | undefined {
  if (!prefab.controllerOnly) return;
  for (const slot of prefab.components[0]?.controller?.openSlots ?? []) {
    const actionProblem = slot.kind === 'action' && uiActionHostProblem(slot.action, page);
    if (actionProblem) return actionProblem;
  }
}

export function validatePrefabBindings(project: Project, prefab: UiPrefab, bindings: Readonly<Record<string, string>>): void {
  for (const binding of prefab.bindings) {
    const id = bindings[binding.id], variable = project.variables.find(variable => variable.id === id);
    if (!variable) throw new Error(`请为“${binding.name}”选择一个作品变量。`);
    if (variable.source || parameterKind(variable) !== binding.type) throw new Error(`“${binding.name}”需要可编辑的同类型作品变量。`);
  }
  if (Object.keys(bindings).some(id => !prefab.bindings.some(binding => binding.id === id))) throw new Error('变量绑定中含有已移除的入口，请重新选择。');
}

export function materializeUiPrefab(project: Project, prefab: UiPrefab, instance: Pick<UiPrefabInstance, 'ids' | 'bindings' | 'pageId' | 'uiInstanceId'>): UiPrefab {
  validatePrefabBindings(project, prefab, instance.bindings);
  const rewrite = (found: CollectedReference) => found.kind === 'variable' ? instance.bindings[found.id] : uiPrefabPartReference(found.kind) ? instance.ids[found.id] : undefined;
  const placed = rewriteReferences(cloneData(prefab), uiPrefabShape, rewrite, uiPrefabContext(project, prefab));
  const parsedPage = instance.pageId.startsWith('ui:') ? uiPageSchema.parse(instance.pageId.slice(3)) : 'custom';
  placed.components = prepareUiComponentsForPaste(placed.components, parsedPage, parsedPage === 'custom' ? uiPageComponents(project, instance.pageId) : undefined);
  adaptSystemConfirmationPrefab(prefab, placed.components, instance.pageId, 'instance', isConfirmationPage(project, instance.pageId) ? confirmationMessageInputId(project, instance.pageId) ?? false : false);
  for (const component of placed.components) component.nativeSlot = isSystemConfirmationWindow(prefab) && instance.pageId === 'ui:messageBox' && (component.action === 'confirmYes' || component.action === 'confirmNo') ? confirmationSlot[component.action] : nativeSlotForCopy(component);
  for (const graph of placed.graphs) {
    graph.uiPageId = instance.pageId;
    graph.uiInstanceId = instance.uiInstanceId;
    delete graph.callName;
    for (const node of graph.nodes) {
      if (componentEvents.has(node.type) || node.type === 'eventTimer' || node.type === 'eventPage' || node.type === 'eventKey') {
        if (instance.uiInstanceId) node.properties.uiInstanceId = instance.uiInstanceId;
        else delete node.properties.uiInstanceId;
        if (node.type !== 'eventClick' && !componentEvents.has(node.type)) node.properties.pageId = instance.pageId;
      }
      if (['getVariable', 'setVariable'].includes(node.type) && ['project', 'player', undefined].includes(node.properties.scope as string | undefined)) {
        const variable = project.variables.find(variable => variable.id === node.properties.variableId);
        if (variable && node.properties.scope !== undefined) node.properties.scope = variable.persistent ? 'player' : 'project';
      }
    }
    if (graph.nodes.some(node => node.type === 'event' && Object.hasOwn(node.properties, uiParameterBindingMarker))) markUiParameterBindingGraph(graph);
  }
  for (const animation of placed.animations) { animation.pageId = instance.pageId; animation.uiInstanceId = instance.uiInstanceId; }
  return placed;
}

export function uiPrefabInteractionPlacementProblem(project: Project, prefab: UiPrefab, pageId: string): string | undefined {
  for (const item of prefab.components) {
    if (item.transformInput?.stack) {
      const issue = uiTransformInputProblem(project, pageId, item.transformInput, item, prefab.components);
      if (issue) return `对象“${item.name || item.id}”的位置与大小：${issue}`;
    }
    const problem = uiClickPlanComponentProblems(project, pageId, item)[0];
    if (problem) return `按钮“${item.name || item.id}”：${problem.message}`;
  }
  for (const graph of prefab.graphs) for (const node of graph.nodes) {
    if (isDataDialogTransferNode(node)) {
      const problem = dataDialogNodeTransferProblem(project, graph, node, graph.links, pageId);
      if (problem) return problem;
    } else if (node.type === 'runClickPlan') {
      const plan = findUiClickPlan(project.ui, String(node.properties.planId ?? ''));
      if (!plan?.reusable) return '该蓝图使用了不可复用或不存在的点击步骤预设。';
      const problem = uiClickPlanProblems(project, plan, { pageId })[0];
      if (problem) return problem.message;
    }
  }
}

export function instantiateUiPrefab(project: Project, prefabId: string, pageId: string, bindings: Record<string, string>): string {
  const prefab = project.ui.prefabs?.find(prefab => prefab.id === prefabId);
  if (!prefab) throw new Error('预制体已不存在。');
  const problems = uiPrefabProblems(project, prefab);
  if (problems.length) throw new Error(problems.join('\n'));
  const owner = uiPrefabPage(project, pageId);
  const pageProblem = uiControllerPrefabPageProblem(prefab, owner.page, { project, pageId });
  if (pageProblem) throw new Error(pageProblem);
  if (owner.components.length + prefab.components.length > uiComponentLimit || project.blueprints.length + prefab.graphs.length > 256 || (project.ui.animations?.length ?? 0) + prefab.animations.length > 256 || (project.ui.prefabInstances?.length ?? 0) >= 1024) throw new Error('创建实例后将超过控件、蓝图、动画或预制体实例数量上限。');
  const ids = Object.fromEntries(uiPrefabInternalIds(prefab).map(id => [id, makeId('prefab_item')]));
  const instance: UiPrefabInstance = { id: makeId('prefab_instance'), prefabId, pageId, uiInstanceId: owner.instanceId, rootId: ids[prefab.rootId], ids, bindings: { ...bindings }, baseline: cloneData(prefab) };
  const placed = materializeUiPrefab(project, prefab, instance);
  const interactionProblem = uiPrefabInteractionPlacementProblem(project, placed, pageId);
  if (interactionProblem) throw new Error(interactionProblem);
  const root = placed.components.find(component => component.id === instance.rootId)!;
  const peers = uiPageComponents(project, pageId);
  const first = { x: root.x + .02, y: root.y + .02 };
  const occupied = peers.filter(item => !item.objectId && !item.parentId);
  let position = first;
  for (let offset = 0; offset < 15; offset++) {
    const left = first.x + Math.floor(offset / 5) * .04, top = first.y + offset % 5 * (root.height + .02);
    if (offset && (left + root.width > 1 || top + root.height > 1)) continue;
    if (occupied.some(item => Math.abs(item.x - left) < .001 && Math.abs(item.y - top) < .001)) continue;
    position = { x: left, y: top };
    break;
  }
  Object.assign(root, position);
  const stageProblems = uiStageDisplayPlacementProblems(project, pageId, placed.components);
  if (stageProblems.length) throw new Error(stageProblems.join('\n'));
  const mediaProblems = uiPageMediaPlacementProblems(project, pageId, placed.components);
  if (mediaProblems.length) throw new Error(`不能放入预制体：${mediaProblems.join('；')}`);
  root.editor = { ...root.editor, listOrder: Math.max(0, ...peers.map(component => component.editor?.listOrder ?? 0)) + 1 };
  const graphs: BlueprintGraph[] = [...project.blueprints];
  for (const graph of placed.graphs) {
    graph.name = availableBlueprintName({ ...project, blueprints: graphs }, graph.name.slice(0, 105));
    const template = instance.baseline.graphs.find(item => instance.ids[item.id] === graph.id);
    if (template) { template.name = graph.name; delete template.callName; }
    graphs.push(graph);
  }
  owner.components.push(...placed.components);
  project.blueprints = graphs;
  if (placed.animations.length) (project.ui.animations ??= []).push(...placed.animations);
  (project.ui.prefabInstances ??= []).push(instance);
  const origins = packageResourceOrigins(project, { kind: 'prefab', id: prefab.id, name: prefab.name, content: prefab });
  if (origins.length) retainExtensionOrigins(project.extensions ??= { formatVersion: 2, installed: [], adoptions: [] }, origins, { resourceIds: placed.components.map(component => component.id) });
  requireProjectFormat(project, pageAndBindingFormat(project));
  return instance.rootId;
}

export function detachUiPrefabInstance(project: Project, instanceId: string): void {
  project.ui.prefabInstances = project.ui.prefabInstances?.filter(instance => instance.id !== instanceId);
}
