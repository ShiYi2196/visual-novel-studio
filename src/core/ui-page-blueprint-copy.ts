import { availableBlueprintName } from './blueprint-names';
import { keepParameterLink } from './extension-pages';
import { packageResourceOrigins, retainExtensionOrigins } from './extension-provenance';
import type { ExtensionGamePage } from './extension-state';
import { effectiveUiTheme, makeId, projectSchema, type BlueprintGraph, type CustomUiPage, type Project, type UiPrefabInstance } from './model';
import { nativeSlotForCopy } from './preferences';
import { pageAndBindingFormat, requireProjectFormat } from './project-format';
import { cloneData, projectReadSnapshot } from './project-mutation';
import { actionShape, collectReferences, gamePageShape, graphShape, list, object, projectIdentities, referenceContext, referenceScopes, rewriteReferences, uiClickPlanShape, undescribedIdentities, type CollectedReference, type ReferenceContext } from './project-references';
import { projectGraphs } from './project-resources';
import { textCommandAction } from './text-script';
import { uiPageAnimations } from './ui-animation-clips';
import { uiActionHostProblem } from './ui-availability';
import { componentEvents } from './ui-clipboard-events';
import { uiComponentPageProblems } from './ui-component-page';
import { inPageScope } from './ui-interaction-references';
import type { UiClickPlan } from './ui-interaction-stack-schema';
import { uiEventInActiveInstance, uiGraphOnPage, uiPageComponents } from './ui-logic';
import { splitUiPageDocuments } from './ui-page-asset-document';
import { builtinUiPageId, builtinUiPages, type BuiltinUiPage } from './ui-page-catalog';
import { resolveUiPageCancellation } from './ui-page-cancellation';
import { uiPageInterface } from './ui-page-interface';
import { uiPageOpeningPresets } from './ui-page-opening';
import { uiParameterBindingMarker } from './ui-parameter-links';
import { validateProject } from './validate';
import { systemPageDisplayName } from './ui-pages';

export interface UiPageBlueprintCopyOptions {
  name?: string;
  schemeId?: string;
  completeCopy?: (candidate: Project, page: CustomUiPage, identity: (oldId: string) => string | undefined) => void;
}

interface PageContents { bundle: ExtensionGamePage; plans: UiClickPlan[] }
const contentsShape = object({ bundle: gamePageShape, plans: list(uiClickPlanShape) });
const pageEvents = new Set<BlueprintGraph['nodes'][number]['type']>(['eventKey', 'eventTimer', 'eventPage', 'eventComponentMessage']);

function copyName(project: Project, source: string, requested?: string) {
  const base = requested?.trim() ?? source.slice(0, 114).trimEnd() + ' 副本';
  if (!base || base.length > 120) throw new Error('页面名称须为 1～120 个字符。');
  const names = new Set([...project.ui.customPages.map(page => page.name), ...(Object.keys(builtinUiPages) as BuiltinUiPage[]).map(role => systemPageDisplayName(project, role))]);
  let name = base;
  for (let suffix = 2; names.has(name); suffix++) {
    const tail = ` ${suffix}`;
    name = base.slice(0, 120 - tail.length).trimEnd() + tail;
  }
  return name;
}

function sourcePage(project: Project, pageId: string): { page: CustomUiPage; slot?: BuiltinUiPage } {
  const custom = project.ui.customPages.find(page => page.id === pageId);
  if (custom) return { page: custom };
  const slot = pageId.slice(3) as BuiltinUiPage;
  if (!pageId.startsWith('ui:') || !Object.hasOwn(builtinUiPages, slot)) throw new Error('要复制的界面页面已不存在。');
  const theme = effectiveUiTheme(project.ui), settings = theme.pages?.[slot], descriptor = builtinUiPages[slot];
  if (settings?.layout !== 'custom') throw new Error(`“${descriptor.name}”使用原生系统布局。请先转换为可编辑的对象布局，再复制页面。`);
  if (settings.showQuickMenu || settings.stageViewport || settings.backgroundOpacity !== undefined && settings.backgroundOpacity !== 1
      || descriptor.overStage && (settings.background || settings.backgroundId)) throw new Error(`“${descriptor.name}”仍依赖系统宿主的背景、快捷菜单或演出区域；请先转换为对象组件。`);
  const components = uiPageComponents(project, pageId);
  for (const component of components) {
    const problem = uiComponentPageProblems({ ...component, page: 'custom' })[0]?.message
      ?? [...component.controller?.routes ?? [], ...component.controller?.openSlots ?? []].flatMap(route => route.kind === 'action' ? [uiActionHostProblem(route.action, 'custom')] : []).find(Boolean);
    if (problem) throw new Error(`“${component.name || component.id}”不能复制到自定义页：${problem}`);
  }
  const show = project.ui.instances?.find(scheme => scheme.id === project.ui.activeInstanceId)?.blueprintId;
  const appearance = { ...settings.appearance };
  for (const key of ['accent', 'textColor', 'fontSize', 'fontAssetId', 'hoverSoundId', 'clickSoundId'] as const) {
    if (appearance[key] === undefined && theme[key] !== project.ui[key]) Object.assign(appearance, { [key]: theme[key] ?? '' });
  }
  const cancellation = slot === 'messageBox' && (theme.confirmation?.cancelOnEscape === false || theme.confirmation?.cancelOnBackdrop === true)
    ? resolveUiPageCancellation(project.ui, pageId) : settings.cancellation;
  return { slot, page: { id: pageId, name: systemPageDisplayName(project, slot), components, modal: true,
    opening: { ...(descriptor.overStage ? uiPageOpeningPresets.dialog : uiPageOpeningPresets.page).value },
    ...(Object.keys(appearance).length && { appearance }), ...(cancellation && { cancellation }),
    ...(settings.dialogMotion && { dialogMotion: settings.dialogMotion }), ...(settings.backgroundId && { backgroundId: settings.backgroundId }),
    ...(!descriptor.overStage && { background: settings.background ?? theme.background }), ...(show && { onShowBlueprintId: show }) } };
}

function pageInstances(project: Project, page: CustomUiPage, builtin: boolean) {
  const instances = (project.ui.prefabInstances ?? []).filter(instance => instance.pageId === page.id);
  if (!builtin) return instances;
  const roots = new Set(page.components.map(component => component.id)), lineage = new Set(['base']);
  let scope = project.ui.activeInstanceId;
  while (scope && !lineage.has(scope)) {
    lineage.add(scope);
    scope = project.ui.instances?.find(item => item.id === scope)?.baseUiId;
  }
  const visible = instances.filter(instance => roots.has(instance.rootId) && lineage.has(instance.uiInstanceId ?? 'base'));
  if (visible.length !== new Set(visible.map(instance => instance.rootId)).size) throw new Error('此方案和父方案对同一对象保留了不同的预制体实例，无法确定要复制的来源。');
  return visible;
}

function collectContents(project: Project, page: CustomUiPage, builtin: boolean, context: ReferenceContext): PageContents {
  const allGraphs = projectGraphs(project), components = new Set(page.components.map(component => component.id));
  const document = splitUiPageDocuments(project).pages.find(document => document.pageId === page.id)!;
  const pageGraphs = new Set([...(document.blueprints ?? []), ...(document.timelinePresets ?? [])].map(graph => graph.id));
  const pagePlans = new Set(document.clickPlans?.map(plan => plan.id)), owned = new Set<string>(), privatePlans = new Map<string, UiClickPlan>();
  const knownGraphs = new Map(allGraphs.map(graph => [graph.id, graph])), library = new Map(project.ui.clickPlans?.map(plan => [plan.id, plan]));
  const pending = new Set<BlueprintGraph | UiClickPlan>(), shared = new Set<string>();
  const takeGraph = (graph: BlueprintGraph) => {
    if (graph.uiPageId && !uiGraphOnPage(project, graph, page.id)) throw new Error(`“${graph.name}”属于其他页面或方案，不能用作副本的回调。`);
    if (!pageGraphs.has(graph.id)) { shared.add('graph:' + graph.id); return; }
    owned.add(graph.id); pending.add(graph);
  };
  if (project.minigames.some(game => game.uiPageId === page.id && game.stageObjects?.length)) throw new Error('此页的舞台对象挂载在小游戏定义上，不能随单张界面一起复制。');
  if (page.components.some(component => component.layout?.recovery !== undefined)) throw new Error('对象布局有尚未处理的恢复数据，请先恢复布局再复制。');
  for (const graph of allGraphs) {
    if (graph.uiPageId) {
      if (graph.uiPageId !== page.id || !uiGraphOnPage(project, graph, page.id)) continue;
      if (!pageGraphs.has(graph.id)) throw new Error(`“${graph.name}”虽属于原页，但同时供其他页面或全局逻辑使用。请先分离页面专属事件。`);
    } else {
      if (!graph.nodes.some(node => uiEventInActiveInstance(project, node) && (pageEvents.has(node.type) && node.properties.pageId === page.id
        || componentEvents.has(node.type) && components.has(String(node.properties.componentId))))) continue;
      if (!pageGraphs.has(graph.id)) throw new Error(`共用蓝图“${graph.name}”包含直接监听原页的事件。请先将该事件移入页面专属图，再复制。`);
    }
    takeGraph(graph);
  }
  const definition = (page.id === 'ui:messageBox' ? uiPageInterface(project, page.id) : project.ui.pageInterfaces?.[page.id]);
  if (definition && (definition.version !== 1 || definition.recovery !== undefined)) throw new Error('页面接口有未处理的恢复数据或版本不受支持，请先确认接口再复制。');
  const bundle: ExtensionGamePage = { page, logic: { graphs: [], variables: project.ui.pageVariables?.[page.id] ?? [], animations: uiPageAnimations(project, page.id) }, ...(definition && { pageInterface: definition }) };
  const references = collectReferences(bundle, gamePageShape, context);
  const add = (found: CollectedReference) => {
    if (found.role !== 'use') return;
    if (found.kind === 'uiClickPlan') {
      const plan = library.get(found.id);
      if (!plan) throw new Error(`引用的按钮步骤“${found.id}”已不存在。`);
      if (pagePlans.has(plan.id)) { privatePlans.set(plan.id, plan); pending.add(plan); } else shared.add('plan:' + plan.id);
    } else if (found.kind === 'graph') {
      const graph = knownGraphs.get(found.id);
      if (!graph) throw new Error(`引用的蓝图“${found.id}”已不存在。`);
      takeGraph(graph);
    }
  };
  references.forEach(add);
  const scoped = { ...context, interactionScope: { pages: [page.id] } };
  for (const item of pending) {
    const dependencies = collectReferences(item, 'nodes' in item ? graphShape : uiClickPlanShape, scoped);
    for (const found of dependencies) { references.push(found); add(found); }
  }
  const graphs = bundle.logic!.graphs = allGraphs.filter(graph => owned.has(graph.id));
  for (const graph of graphs) for (const node of graph.nodes) {
    if ((componentEvents.has(node.type) || pageEvents.has(node.type)) && !uiEventInActiveInstance(project, node)) throw new Error(`“${graph.name}”混合了多个方案的事件，请先拆分不同方案的入口。`);
  }
  const known = new Set([page.id, ...pageGraphs, ...pagePlans, ...references.filter(found => found.role === 'define' && referenceScopes[found.kind] !== 'contract').map(found => found.id)]);
  const clips = new Set(bundle.logic!.animations.map(clip => clip.id));
  const inspectGraph = (graph: BlueprintGraph) => {
    for (const gap of undescribedIdentities(graph, graphShape, known, context)) {
      const [nodes, index, field, property] = gap.path;
      if (nodes !== 'nodes' || typeof index !== 'number' || field !== 'properties' || property === uiParameterBindingMarker) continue;
      const node = graph.nodes[index], pin = node.pins.find(pin => pin.id === property);
      if (!gap.key && (pin?.dataType === 'string' || node.type === 'comment' || property === 'value' && node.type === 'setUiProperty' && node.properties.property === 'text')) continue;
      if (!gap.key && property === 'command' && node.type === 'sceneAction') continue;
      throw new Error(`“${graph.name}”的“${node.name}”含有无法辨认的内部引用（${gap.path.slice(3).join('.')}），请先明确来源。`);
    }
    const dependencies: CollectedReference[] = [];
    for (const node of graph.nodes) if (node.type === 'sceneAction' && node.properties.command) {
      const action = textCommandAction(project, String(node.properties.command));
      if (!action) throw new Error(`“${graph.name}”的文字演出指令无法解析，请先明确指令目标。`);
      const targets = collectReferences(action, actionShape, context);
      if (targets.some(found => found.role === 'use' && known.has(found.kind === 'builtinPage' ? 'ui:' + found.id : found.id))) throw new Error(`“${graph.name}”以文字指令调用了原页内容，请改为带明确目标的蓝图节点后再复制。`);
      dependencies.push(...targets);
    }
    return dependencies;
  };
  for (const graph of graphs) inspectGraph(graph).forEach(add);
  for (const key of shared) {
    const graph = key.startsWith('graph:') ? knownGraphs.get(key.slice(6)) : undefined;
    const plan = key.startsWith('plan:') ? library.get(key.slice(5)) : undefined;
    if (!graph && !plan) throw new Error(`共用逻辑“${key}”已不存在。`);
    if (graph?.uiPageId) throw new Error(`“${graph.name}”属于其他页面或方案，不能用作副本的共用回调。`);
    const references = collectReferences(graph ?? plan, graph ? graphShape : uiClickPlanShape, context);
    if (graph) references.push(...inspectGraph(graph));
    for (const found of references) {
      if (found.role !== 'use') continue;
      if (found.kind === 'component' && components.has(found.id) || found.kind === 'uiAnimation' && clips.has(found.id)
        || found.kind === 'graph' && owned.has(found.id) || found.kind === 'uiClickPlan' && privatePlans.has(found.id)
        || found.kind === 'customPage' && found.id === page.id || found.kind === 'builtinPage' && 'ui:' + found.id === page.id
        || found.kind === 'pageVariable' && (!found.owner || found.owner.id === page.id)) {
        throw new Error(`共用逻辑“${graph?.name ?? plan?.name}”固定引用了原页面的内容。请先改用输入传值，再复制。`);
      }
      if (found.kind === 'graph') shared.add('graph:' + found.id);
      if (found.kind === 'uiClickPlan') shared.add('plan:' + found.id);
    }
  }
  if (builtin) {
    const otherObjects = new Set([...project.ui.components, ...(project.ui.instances ?? []).flatMap(instance => instance.components)].filter(item => 'ui:' + item.page === page.id && !components.has(item.id)).map(item => item.id));
    const otherClips = new Set(project.ui.animations?.filter(clip => clip.pageId === page.id && !clips.has(clip.id)).map(clip => clip.id));
    if (references.some(found => found.role === 'use' && (found.kind === 'component' && otherObjects.has(found.id) || found.kind === 'uiAnimation' && otherClips.has(found.id)))) throw new Error('页面引用了当前方案中不可用的原对象或动画，不能安全复制。');
  }
  return { bundle, plans: [...privatePlans.values()] };
}

function identityKey(found: CollectedReference, source: PageContents) {
  const { kind, id, path } = found;
  let scope = '';
  if (kind === 'pageVariable') {
    if (found.possibleOwners?.length) throw new Error(`页面状态“${id}”的所属页面不唯一，请先明确来源。`);
    scope = found.owner?.id ?? source.bundle.page.id;
  } else if (referenceScopes[kind] === 'owner') {
    if (path[0] === 'plans') scope = `plan:${path[1]}`;
    else if (path[1] === 'logic') scope = JSON.stringify(path.slice(2, 4));
    else if (path[1] === 'page' && path[2] === 'components') scope = `component:${path[3]}`;
  }
  return JSON.stringify([kind, scope, id]);
}

function changePageAddress(value: unknown, path: CollectedReference['path'], before: string, after: string, key?: true): unknown {
  if (!path.length) {
    if (value !== before && value !== after) throw new Error('页面地址结构已变化，未创建副本。');
    return after;
  }
  if (typeof value === 'string') return JSON.stringify(changePageAddress(JSON.parse(value), path, before, after, key));
  if (!value || typeof value !== 'object') throw new Error('无法确定系统页面地址，未创建副本。');
  const target = value as Record<string, unknown>, first = String(path[0]);
  if (key && path.length === 1) {
    if (first !== before || Object.hasOwn(target, after)) throw new Error('页面键存在歧义，未创建副本。');
    target[after] = target[first]; delete target[first];
  } else target[first] = changePageAddress(target[first], path.slice(1), before, after, key);
  return target;
}

function remapContents(source: PageContents, context: ReferenceContext, pageId: string) {
  const sourceId = source.bundle.page.id, shape = inPageScope(contentsShape, () => sourceId);
  const references = collectReferences(source, shape, context), names = new Map<string, string>(), ids = new Map<string, Set<string>>();
  for (const found of references) {
    if (found.role !== 'define' || ['contract', 'engine'].includes(referenceScopes[found.kind])) continue;
    const key = identityKey(found, source);
    if (names.has(key)) throw new Error(`“${found.id}”在同一作用域中重复定义，不能安全复制。`);
    const fresh = found.kind === 'customPage' ? pageId : makeId(found.kind.toLowerCase());
    names.set(key, fresh);
    const matches = ids.get(found.id) ?? new Set<string>(); matches.add(fresh); ids.set(found.id, matches);
  }
  const copied = rewriteReferences(source, shape, found => names.get(identityKey(found, source)), context);
  for (const found of references) if (found.kind === 'builtinPage' && 'ui:' + found.id === sourceId) changePageAddress(copied, found.path, sourceId, pageId, found.key);
  return { copied, ids };
}

function copyInstances(originals: UiPrefabInstance[], ids: Map<string, Set<string>>, pageId: string, oldGraphs: BlueprintGraph[], graphs: BlueprintGraph[]) {
  const part = (id: string) => {
    const matches = ids.get(id);
    if (matches?.size === 1) return [...matches][0];
    if (matches?.size) throw new Error(`预制体部件“${id}”对应多个局部对象，不能安全复制。`);
    const fresh = makeId('prefab_item'); ids.set(id, new Set([fresh])); return fresh;
  };
  return originals.map(original => {
    const instance = cloneData(original);
    instance.id = makeId('prefab_instance'); instance.pageId = pageId; delete instance.uiInstanceId;
    if (!ids.has(instance.rootId)) throw new Error('预制体的根对象不在当前页面，不能安全复制。');
    instance.rootId = part(instance.rootId);
    instance.ids = Object.fromEntries(Object.entries(original.ids).map(([key, value]) => [key, part(value)]));
    for (const baseline of instance.baseline.graphs) {
      const before = oldGraphs.find(graph => graph.id === original.ids[baseline.id]), after = graphs.find(graph => graph.id === instance.ids[baseline.id]);
      if (before && after && baseline.name === before.name) { baseline.name = after.name; delete baseline.callName; }
    }
    return instance;
  });
}

function assertNoNewErrors(before: Project, after: Project) {
  const parsed = projectSchema.safeParse(after);
  if (!parsed.success) throw new Error(`不能复制页面：${parsed.error.issues[0].message}`);
  const errors = validateProject(after).filter(item => item.severity === 'error');
  if (!errors.length) return;
  const key = (item: typeof errors[number]) => JSON.stringify([item.message, item.nodeId, item.lineId]);
  const previous = new Map<string, number>();
  for (const item of validateProject(before)) if (item.severity === 'error') previous.set(key(item), (previous.get(key(item)) ?? 0) + 1);
  for (const error of errors) {
    const count = previous.get(key(error)) ?? 0;
    if (!count) throw new Error(`不能复制页面：${error.message}`);
    previous.set(key(error), count - 1);
  }
}

export function duplicateUiPageBlueprint(project: Project, pageId: string, options: UiPageBlueprintCopyOptions = {}): CustomUiPage {
  const before = projectReadSnapshot(project), schemeId = options.schemeId ?? before.ui.activeInstanceId;
  if (schemeId && schemeId !== 'base' && !before.ui.instances?.some(instance => instance.id === schemeId)) throw new Error('要复制的界面方案已不存在。');
  if (before.ui.customPages.length >= 64) throw new Error('自定义页面数量已达到 64 页上限。');
  const scoped = { ...before, ui: { ...before.ui, activeInstanceId: schemeId === 'base' ? undefined : schemeId } };
  const { page, slot } = sourcePage(scoped, pageId), name = copyName(before, page.name, options.name);
  const context = referenceContext(projectIdentities(before), before.variables, before);
  const source = collectContents(scoped, page, !!slot, context), newPageId = makeId('page');
  const { copied, ids } = remapContents(source, context, newPageId), result = copied.bundle.page;
  result.name = name;
  for (const component of result.components) {
    if (slot && component.nativeSlot) {
      const portable = nativeSlotForCopy(component);
      if (portable) component.nativeSlot = portable; else delete component.nativeSlot;
    }
    component.page = 'custom';
  }
  const candidate = { ...before, ui: { ...before.ui, customPages: [...before.ui.customPages, result] } };
  const logic = copied.bundle.logic!, originals = source.bundle.logic!.graphs, oldTimelines = new Set(before.timelinePresets?.map(graph => graph.id));
  for (const [index, graph] of logic.graphs.entries()) {
    const original = originals[index];
    graph.name = availableBlueprintName(candidate, original.name.slice(0, 105)); delete graph.callName;
    delete graph.uiInstanceId;
    for (const node of graph.nodes) {
      if (componentEvents.has(node.type) || pageEvents.has(node.type)) delete node.properties.uiInstanceId;
      if (!slot) continue;
      for (const key of ['pageId', 'interfacePageId']) {
        const value = node.properties[key];
        if (typeof value === 'string' && !value.startsWith('ui:') && builtinUiPageId(value) === pageId && !before.ui.customPages.some(item => item.id === value)) throw new Error(`“${original.name}”使用原生菜单地址“${value}”，请先改为明确的页面地址。`);
      }
    }
    keepParameterLink(original, graph);
    if (oldTimelines.has(original.id)) candidate.timelinePresets = [...candidate.timelinePresets ?? [], graph];
    else candidate.blueprints = [...candidate.blueprints, graph];
  }
  for (const clip of logic.animations) delete clip.uiInstanceId;
  if (logic.animations.length) candidate.ui.animations = [...before.ui.animations ?? [], ...logic.animations];
  if (logic.variables.length || before.ui.pageVariables?.[pageId]) candidate.ui.pageVariables = { ...before.ui.pageVariables, [newPageId]: logic.variables };
  if (copied.bundle.pageInterface) candidate.ui.pageInterfaces = { ...before.ui.pageInterfaces, [newPageId]: copied.bundle.pageInterface };
  if (copied.plans.length) candidate.ui.clickPlans = [...before.ui.clickPlans ?? [], ...copied.plans];
  const instances = copyInstances(pageInstances(scoped, page, !!slot), ids, newPageId, originals, logic.graphs);
  if (instances.length) candidate.ui.prefabInstances = [...before.ui.prefabInstances ?? [], ...instances];
  if (before.extensions) {
    const origins = packageResourceOrigins(scoped, slot ? { kind: 'page', id: pageId, name: page.name, slot,
      content: { components: page.components, settings: effectiveUiTheme(scoped.ui).pages?.[slot] ?? {}, logic: source.bundle.logic, pageInterface: source.bundle.pageInterface } }
      : { kind: 'gamePage', id: pageId, name: page.name, content: source.bundle }, schemeId);
    if (origins.length) {
      candidate.extensions = cloneData(before.extensions);
      retainExtensionOrigins(candidate.extensions, origins, { resourceIds: [newPageId, ...result.components, ...logic.graphs, ...logic.animations, ...copied.plans].map(item => typeof item === 'string' ? item : item.id) });
    }
  }
  options.completeCopy?.(candidate, result, id => {
    const mapped = ids.get(id);
    return mapped?.size === 1 ? [...mapped][0] : undefined;
  });
  requireProjectFormat(candidate, pageAndBindingFormat(candidate));
  assertNoNewErrors(before, candidate);
  project.ui = candidate.ui;
  if (candidate.blueprints !== before.blueprints) project.blueprints = candidate.blueprints;
  if (candidate.timelinePresets !== before.timelinePresets) project.timelinePresets = candidate.timelinePresets;
  if (candidate.extensions !== before.extensions) project.extensions = candidate.extensions;
  if (candidate.gamePresets !== before.gamePresets) project.gamePresets = candidate.gamePresets;
  project.schemaVersion = candidate.schemaVersion;
  return result;
}
