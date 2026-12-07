import { availableBlueprintName } from './blueprint-names';
import { makeId, projectSchema, type Project, type UiPrefabInstance } from './model';
import { cloneData } from './project-mutation';
import { rewriteReferences, componentShape, graphShape, uiAnimationShape, projectIdentities, referenceContext } from './project-references';
import { requireMovableUiSelection, requireUiSelectionObjectOwners, type UiSelectionClipboard } from './ui-component-clipboard';
import { uiPrefabPage, uiPrefabPartReference } from './ui-prefab';
import { assertUiSelectionInteraction } from './ui-prefab-interaction';
import { prepareUiComponentsForPaste } from './ui-component-page';
import { componentEvents, validateSharedCallbacks } from './ui-clipboard-events';
import { keepParameterLink } from './extension-pages';
import { collectReferences, type CollectedReference } from './project-references';
import { validateProject } from './validate';
import { pageAndBindingFormat, requireProjectFormat } from './project-format';
import { uiPageComponents } from './ui-logic';
import { remapUiControllerTargets } from './ui-controller-schema';
import { uiTransformInputProblem } from './ui-confirmation-validation';

export function pasteUiPrefabSelection(project: Project, source: UiSelectionClipboard, pageId: string): string[] {
  if (source.projectId !== project.id) throw new Error('请在原工程中粘贴，以保留预制体引用的素材、参数和蓝图。');
  requireUiSelectionObjectOwners(source.components);
  const instances = source.prefabInstances ?? [];
  const draft = cloneData(project), owner = uiPrefabPage(draft, pageId), identities = projectIdentities(draft), context = referenceContext(identities, draft.variables, draft);
  if (source.cut && source.instanceId && source.instanceId !== owner.instanceId) throw new Error('不能跨界面方案剪切预制体，请使用复制。');
  if (source.cut && source.components.some(component => component.editor?.locked)) throw new Error('请先解锁控件再剪切。');
  const remap = new Map<string, string>();
  const declare = (id: string) => { if (!remap.has(id)) remap.set(id, source.cut ? id : makeId('prefab_item')); };
  for (const instance of instances) for (const value of Object.values(instance.ids)) declare(value);
  const described = [...source.components.flatMap(component => collectReferences(component, componentShape, context)), ...source.events.flatMap(graph => collectReferences(graph, graphShape, context)), ...source.animations.flatMap(animation => collectReferences(animation, uiAnimationShape, context))];
  for (const found of described) if (found.role === 'define' && !['graphInput', 'graphOutput'].includes(found.kind)) declare(found.id);
  const samePlace = source.pageId === pageId && source.instanceId === owner.instanceId;
  assertUiSelectionInteraction(draft, source, pageId, samePlace, source.cut === true);
  for (const component of source.components) if (component.transformInput && (source.pageId !== pageId || component.transformInput.stack)) {
    const problem = uiTransformInputProblem(draft, pageId, component.transformInput, component, source.components);
    if (problem) throw new Error(`“${component.name || component.id}”不能粘贴：${problem}请先调整或解除位置与大小的整卡关联。`);
  }
  const pageTargets = new Set(source.cut && samePlace ? uiPageComponents(draft, pageId).map(component => component.id) : []);
  const controllerTargets = new Map(source.components.map(component => [component.id, remap.get(component.id)!]));
  const carriedGraphs = new Set(source.events.map(graph => graph.id));
  const controllerCallbacks = source.components.flatMap(component => (component.controller?.routes ?? []).flatMap(route =>
    route.kind === 'action' && route.action === 'blueprint' && route.blueprintId && !carriedGraphs.has(route.blueprintId) ? [route.blueprintId] : []));
  validateSharedCallbacks(draft, controllerCallbacks, new Set(controllerTargets.keys()), pageId, !samePlace, source.cut);
  for (const found of described) if (found.role === 'use' && (found.kind === 'component' || found.kind === 'uiAnimation') && !remap.has(found.id)) {
    if (found.kind === 'component' && found.path[0] === 'controller') continue;
    throw new Error(`所选对象还引用外部${found.kind === 'component' ? '控件' : '动画'}“${found.id}”。请一起选择或先解除关联。`);
  }
  if (source.cut) {
    const origin = uiPrefabPage(draft, source.pageId), moving = new Set(source.components.map(component => component.id));
    requireMovableUiSelection(draft, source, moving, source.pageId !== pageId);
    if (source.components.some(component => !origin.components.some(item => item.id === component.id))) throw new Error('所选控件来自继承方案，请使用复制。');
    for (const fragment of source.events) {
      const original = draft.blueprints.find(graph => graph.id === fragment.id);
      if (original && original.nodes.length !== fragment.nodes.length) throw new Error(`事件图“${original.name}”还包含其他控件的逻辑。请使用复制，或先拆分事件图。`);
    }
    origin.components.splice(0, origin.components.length, ...origin.components.filter(component => !moving.has(component.id)));
    draft.blueprints = draft.blueprints.filter(graph => !source.events.some(fragment => fragment.id === graph.id));
    draft.ui.animations = draft.ui.animations?.filter(animation => !source.animations.some(item => item.id === animation.id));
    draft.ui.prefabInstances = draft.ui.prefabInstances?.filter(instance => !instances.some(item => item.id === instance.id));
  }
  const rename = (found: CollectedReference) => uiPrefabPartReference(found.kind) ? remap.get(found.id) : undefined;
  const prepared = prepareUiComponentsForPaste(source.components.map(component => {
    const controller = remapUiControllerTargets(component, controllerTargets, pageTargets);
    return rewriteReferences(controller ? { ...component, controller } : component, componentShape,
      found => found.kind === 'component' && found.path[0] === 'controller' ? undefined : rename(found), context);
  }), owner.page, owner.components);
  for (const component of prepared) if (!source.cut && source.roots.some(root => remap.get(root) === component.id)) { component.x += .02; component.y += .02; }
  const graphs = source.events.map(fragment => {
    const { managedBinding: _managed, ...sourceGraph } = fragment;
    const graph = rewriteReferences(sourceGraph, graphShape, rename, context);
    graph.name = availableBlueprintName(draft, graph.name.slice(0, 105)); delete graph.callName;
    graph.uiPageId = pageId; graph.uiInstanceId = owner.instanceId;
    for (const node of graph.nodes) if (componentEvents.has(node.type) || ['eventTimer', 'eventPage', 'eventKey'].includes(node.type)) {
      if (owner.instanceId) node.properties.uiInstanceId = owner.instanceId; else delete node.properties.uiInstanceId;
      if (!componentEvents.has(node.type)) node.properties.pageId = pageId;
    }
    keepParameterLink(sourceGraph, graph);
    draft.blueprints.push(graph);
    return graph;
  });
  const animations = source.animations.map(animation => ({ ...rewriteReferences(animation, uiAnimationShape, rename, context), pageId, uiInstanceId: owner.instanceId }));
  const created: UiPrefabInstance[] = instances.map(instance => {
    const next = { ...cloneData(instance), id: source.cut ? instance.id : makeId('prefab_instance'), pageId, uiInstanceId: owner.instanceId, rootId: remap.get(instance.rootId)!, ids: Object.fromEntries(Object.entries(instance.ids).map(([key, value]) => [key, remap.get(value)!])) };
    for (const graph of next.baseline.graphs) {
      const actual = graphs.find(candidate => candidate.id === next.ids[graph.id]);
      if (actual) { graph.name = actual.name; delete graph.callName; }
    }
    return next;
  });
  owner.components.push(...prepared);
  if (animations.length) (draft.ui.animations ??= []).push(...animations);
  (draft.ui.prefabInstances ??= []).push(...created);
  requireProjectFormat(draft, pageAndBindingFormat(draft));
  projectSchema.parse(draft);
  const previous = new Set(validateProject(project).filter(item => item.severity === 'error').map(item => item.message));
  const errors = validateProject(draft).filter(item => item.severity === 'error' && !previous.has(item.message));
  if (errors.length) throw new Error(`粘贴会产生无效引用：${errors.slice(0, 8).map(item => item.message).join('；')}`);
  project.ui = draft.ui; project.blueprints = draft.blueprints; project.schemaVersion = draft.schemaVersion;
  return source.roots.map(root => remap.get(root)!);
}
