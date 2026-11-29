import { effectiveUiComponents, effectiveUiTheme, type BlueprintGraph, type BlueprintVariable, type Project, type UiAnimationClip, type UiComponent, type UiInstance, type UiPageSettings, type UiTheme } from './model';
import type { ExtensionAdoption, ExtensionPageContent, ExtensionPageLogic, ExtensionPageSlot, ManagedExtensionResource } from './extension-state';
import { availableBlueprintName } from './blueprint-names';
import { blueprintStatePageId } from './blueprint-state';
import { sameProjectValue } from './project-history';
import { collectReferences, componentShape, graphShape, list, object, pageSettingsShape, projectIdentities, projectReferences, referenceContext, rewriteReferences, uiAnimationShape, uiClickPlanShape, type CollectedReference } from './project-references';
import { projectGraphs, setProjectGraphs } from './project-resources';
import { uiGraphOnPage } from './ui-logic';
import { markUiParameterBindingGraph, uiParameterBindingMarker } from './ui-parameter-links';
import { mergeUiPageCancellation, resolveUiPageCancellation } from './ui-page-cancellation';
import { builtinUiPages } from './ui-page-catalog';
import { isUiPageInterfaceNode } from './ui-page-interface';
import { uiPrefabClickPlanProblems } from './ui-prefab-interaction';

export type ManagedPage = Extract<ManagedExtensionResource, { kind: 'page' }>;
type Slot = ExtensionPageSlot;
type Logic = ExtensionPageLogic;
export const pageName = (slot: Slot) => `${builtinUiPages[slot].name}页`;
const address = (slot: Slot) => 'ui:' + slot;

function owner(project: Project, schemeId: string): UiInstance | UiTheme {
  if (schemeId === 'base') return project.ui;
  const scheme = project.ui.instances?.find(instance => instance.id === schemeId);
  if (!scheme) throw new Error('采用此页的界面方案已不存在。请先解除关联。');
  return scheme;
}

/** Settings that say nothing are the same as no settings. */
export function pageSettings(settings?: UiPageSettings): UiPageSettings {
  const { appearance, cancellation, ...rest } = settings ?? {};
  const kept = Object.fromEntries(Object.entries(rest).filter(([, value]) => value !== undefined)) as UiPageSettings;
  const look = Object.fromEntries(Object.entries(appearance ?? {}).filter(([, value]) => value !== undefined));
  const cancel = mergeUiPageCancellation(cancellation);
  return { ...kept, ...(Object.keys(look).length ? { appearance: look } : {}), ...(cancel ? { cancellation: cancel } : {}) };
}

function comparableSettings(settings?: UiPageSettings): UiPageSettings {
  const next = pageSettings(settings);
  if (next.stageViewport === null) delete next.stageViewport;
  if (next.dialogMotion?.preset === 'none' && next.dialogMotion.duration === 0 && !next.dialogMotion.windowId) delete next.dialogMotion;
  return next;
}

function replacementSettings(inherited: UiPageSettings, slot: Slot, settings: UiPageSettings): UiPageSettings {
  if (slot === 'say' && settings.stageViewport === undefined && inherited.stageViewport) return { ...settings, stageViewport: null };
  if (slot === 'messageBox' && settings.dialogMotion === undefined && inherited.dialogMotion) return { ...settings, dialogMotion: { preset: 'none', duration: 0 } };
  return settings;
}

const sorted = <T extends { id: string }>(items: readonly T[]) => [...items].sort((first, second) => first.id < second.id ? -1 : first.id > second.id ? 1 : 0);
/**
 * Two graphs of a work cannot share a name, nor two variables of a page, so a
 * page's may be renamed where they arrive. Neither a name nor the order they
 * are kept in makes two pages different.
 */
const comparable = (logic?: Logic) => ({
  graphs: sorted(logic?.graphs ?? []).map(({ name: _name, ...graph }) => ({ ...graph, nodes: graph.nodes.map(node => isUiPageInterfaceNode(node.type) ? { ...node, pins: [] } : node) })),
  variables: sorted(logic?.variables ?? []).map(({ name: _name, ...variable }) => variable),
  animations: sorted(logic?.animations ?? []),
});
export const samePage = (first: ExtensionPageContent, second: ExtensionPageContent) =>
  sameProjectValue(first.components, second.components) && sameProjectValue(comparableSettings(first.settings), comparableSettings(second.settings))
  && sameProjectValue(comparable(first.logic), comparable(second.logic)) && sameProjectValue(first.pageInterface, second.pageInterface) && sameProjectValue(first.prefabInstances ?? [], second.prefabInstances ?? []);

/** Each page variable `graph` reads or sets, with the page whose variable it is. */
export function pageVariableUses(graph: BlueprintGraph): { id: string; pageId: string }[] {
  return collectReferences(graph, graphShape).flatMap(found => {
    const node = found.kind === 'pageVariable' && found.role === 'use' && found.path[0] === 'nodes' && typeof found.path[1] === 'number' ? graph.nodes[found.path[1]] : undefined;
    return node ? [{ id: found.id, pageId: blueprintStatePageId(graph, node) }] : [];
  });
}
/** A page's variables are shared by every scheme, so a page takes along only the ones its own graphs use. */
function variablesUsed(project: Project, slot: Slot, graphs: readonly BlueprintGraph[], components: readonly UiComponent[]): BlueprintVariable[] {
  const page = address(slot), variables = project.ui.pageVariables?.[page];
  if (!variables?.length) return [];
  const context = referenceContext(projectIdentities(project), project.variables, project);
  const catalog = new Map(project.ui.clickPlans?.map(plan => [plan.id, plan]));
  const used = new Set(graphs.flatMap(graph => pageVariableUses(graph).filter(use => use.pageId === page).map(use => use.id)));
  const plans = new Set<string>();
  const record = (found: CollectedReference) => {
    if (found.role !== 'use') return;
    if (found.kind === 'uiClickPlan') plans.add(found.id);
    if (found.kind === 'pageVariable' && found.owner?.id === page) used.add(found.id);
  };
  for (const component of components) collectReferences(component, componentShape, context).forEach(record);
  for (const graph of graphs) collectReferences(graph, graphShape, context).forEach(record);
  for (const id of plans) {
    const plan = catalog.get(id);
    if (plan) collectReferences(plan, uiClickPlanShape, context).forEach(record);
  }
  return variables.filter(variable => used.has(variable.id));
}
const ownClips = (project: Project, schemeId: string, slot: Slot) => (project.ui.animations ?? []).filter(clip => clip.pageId === address(slot) && (clip.uiInstanceId ?? 'base') === schemeId);
/** What a scheme itself holds for a page. Graphs every scheme shares are the work's, not one scheme's page. */
function ownLogic(project: Project, schemeId: string, slot: Slot): Logic {
  const graphs = projectGraphs(project).filter(graph => graph.uiPageId === address(slot) && graph.uiInstanceId === schemeId);
  return { graphs, variables: variablesUsed(project, slot, graphs, owner(project, schemeId).components.filter(item => item.page === slot)), animations: ownClips(project, schemeId, slot) };
}
/** The page's event graphs that run while a scheme is in use: its own, those of the schemes it derives from and those every scheme shares. */
function runningGraphs(project: Project, schemeId: string, slot: Slot): BlueprintGraph[] {
  const shown = { ...project, ui: { ...project.ui, activeInstanceId: schemeId === 'base' ? undefined : schemeId } };
  return projectGraphs(project).filter(graph => graph.uiPageId === address(slot) && uiGraphOnPage(shown, graph, address(slot)));
}
/** What a page does while a scheme is in use, as a package made from that scheme takes it along. */
export function activeLogic(project: Project, schemeId: string, slot: Slot): Logic {
  const graphs = runningGraphs(project, schemeId, slot);
  const components = effectiveUiComponents({ ...project.ui, activeInstanceId: schemeId === 'base' ? undefined : schemeId }).filter(item => item.page === slot);
  return { graphs, variables: variablesUsed(project, slot, graphs, components), animations: ownClips(project, schemeId, slot) };
}
const hasLogic = (logic?: Logic) => !!logic && logic.graphs.length + logic.variables.length + logic.animations.length > 0;
/** "2 张事件蓝图、1 个页面变量", for telling an author what comes with a page. */
export function logicSummary(logic: Logic): string {
  return [[logic.graphs.length, '张事件蓝图'], [logic.variables.length, '个页面变量'], [logic.animations.length, '段界面动画']].filter(([count]) => count).map(([count, unit]) => `${count} ${unit}`).join('、');
}

/**
 * A link between a parameter and a control is recognised by a stamp of the graph
 * that carries it out, which names the graph, its nodes and its scheme. A copy
 * under other names is stamped again. A stamp that no longer matched marks a
 * graph its author has edited since, and stays as it is.
 */
export function keepParameterLink(before: BlueprintGraph, after: BlueprintGraph) {
  const stamp = (graph: BlueprintGraph) => graph.nodes.find(node => node.type === 'event')?.properties[uiParameterBindingMarker];
  if (typeof stamp(before) !== 'string') return;
  try {
    const check = structuredClone(before);
    markUiParameterBindingGraph(check);
    if (stamp(check) === stamp(before)) markUiParameterBindingGraph(after);
  } catch { /* No longer the generated graph: it is the author's own now. */ }
}

/** `logic` as the scheme `scheme` holds it. A page's logic belongs to one scheme throughout. */
export function scopedLogic(logic: Logic, scheme: string): Logic {
  return {
    graphs: logic.graphs.map(graph => {
      const next = structuredClone(graph);
      next.uiInstanceId = scheme;
      for (const node of next.nodes) if (Object.hasOwn(node.properties, 'uiInstanceId')) node.properties.uiInstanceId = scheme;
      keepParameterLink(graph, next);
      return next;
    }),
    variables: structuredClone(logic.variables),
    animations: logic.animations.map(clip => ({ ...structuredClone(clip), uiInstanceId: scheme })),
  };
}

function shownPage(project: Project, schemeId: string, slot: Slot): ExtensionPageContent {
  const theme = { ...project.ui, activeInstanceId: schemeId === 'base' ? undefined : schemeId };
  const prefabInstances = project.ui.prefabInstances?.filter(instance => instance.pageId === address(slot) && (instance.uiInstanceId ?? 'base') === schemeId).map(instance => ({ ...instance, uiInstanceId: 'base' }));
  return { components: effectiveUiComponents(theme).filter(component => component.page === slot), settings: pageSettings(effectiveUiTheme(theme).pages?.[slot]), ...(prefabInstances?.length ? { prefabInstances } : {}) };
}
/**
 * The page as a scheme shows it, with inherited controls and settings applied,
 * and the logic the scheme itself holds for it written as a package writes it.
 */
export function visiblePage(project: Project, schemeId: string, slot: Slot): ExtensionPageContent {
  const logic = scopedLogic(ownLogic(project, schemeId, slot), 'base');
  return { ...shownPage(project, schemeId, slot), ...(hasLogic(logic) ? { logic } : {}) };
}

function setSettings(target: UiTheme | UiInstance, slot: Slot, settings?: UiPageSettings) {
  const next = pageSettings(settings);
  if (Object.keys(next).length) { (target.pages ??= {})[slot] = structuredClone(next); return; }
  if (!target.pages) return;
  delete target.pages[slot];
  if (!Object.keys(target.pages).length) delete target.pages;
}

function setControls(target: UiInstance | UiTheme, slot: Slot, controls: UiComponent[], positions?: number[]) {
  const pos = target.components.findIndex(control => control.page === slot);
  const other = target.components.filter(control => control.page !== slot);
  if (positions) controls.forEach((control, index) => other.splice(Math.min(positions[index], other.length), 0, structuredClone(control)));
  else other.splice(pos < 0 ? other.length : pos, 0, ...structuredClone(controls));
  target.components = other;
}

const place = <T>(list: T[], items: readonly T[], positions?: readonly number[]) =>
  items.forEach((item, index) => positions ? list.splice(Math.min(positions[index], list.length), 0, item) : list.push(item));

/**
 * Makes `held` the graphs and animations the scheme itself has for the page.
 * What it had, and anything else going by an arriving identity, leaves the work.
 * `at` puts them back where they sat among the work's own.
 */
function setOwnLogic(project: Project, schemeId: string, slot: Slot, held: Pick<Logic, 'graphs' | 'animations'>, at?: { graphs: readonly number[]; animations: readonly number[] }) {
  const page = address(slot), graphIds = new Set(held.graphs.map(graph => graph.id)), clipIds = new Set(held.animations.map(clip => clip.id));
  const graphs = projectGraphs(project), kept = graphs.filter(graph => !(graph.uiPageId === page && graph.uiInstanceId === schemeId) && !graphIds.has(graph.id));
  if (kept.length !== graphs.length || held.graphs.length) {
    const arriving: BlueprintGraph[] = [];
    for (const graph of held.graphs) {
      // A work cannot hold two graphs of one name.
      const among = { ...project, blueprints: [...kept, ...arriving], timelinePresets: [] };
      const free = availableBlueprintName(among, graph.name);
      arriving.push({ ...structuredClone(graph), name: free.length <= 120 ? free : availableBlueprintName(among, graph.name.slice(0, 110).trimEnd()) });
    }
    place(kept, arriving, at?.graphs);
    setProjectGraphs(project, kept);
    if (project.blueprints.length > 256 || (project.timelinePresets?.length ?? 0) > 256) throw new Error(`作品的蓝图数量已达上限，放不下${pageName(slot)}的事件蓝图。请先整理蓝图。`);
  }
  const clips = project.ui.animations ?? [], rest = clips.filter(clip => !(clip.pageId === page && (clip.uiInstanceId ?? 'base') === schemeId) && !clipIds.has(clip.id));
  if (rest.length === clips.length && !held.animations.length) return;
  place(rest, structuredClone(held.animations), at?.animations);
  if (rest.length > 256) throw new Error(`作品的界面动画数量已达上限，放不下${pageName(slot)}的界面动画。请先整理界面动画。`);
  if (rest.length) project.ui.animations = rest; else delete project.ui.animations;
}

/** Adds to the page variables every scheme shares. One already there keeps its place, and is defined anew only when `redefine` says so. */
function addPageVariables(project: Project, slot: Slot, variables: readonly BlueprintVariable[], redefine: boolean) {
  const page = address(slot), list = [...(project.ui.pageVariables?.[page] ?? [])];
  let changed = false;
  for (const variable of variables) {
    const index = list.findIndex(item => item.id === variable.id);
    if (index >= 0 && !redefine) continue;
    // A page cannot hold two variables of one name.
    const taken = new Set(list.filter(item => item.id !== variable.id).map(item => item.name));
    let name = variable.name, suffix = 2;
    while (taken.has(name)) name = `${variable.name.slice(0, 110).trimEnd()} ${suffix++}`;
    const next = { ...structuredClone(variable), name };
    if (index < 0) list.push(next);
    else if (sameProjectValue(list[index], next)) continue;
    else list[index] = next;
    changed = true;
  }
  if (!changed) return;
  if (list.length > 128) throw new Error(`${pageName(slot)}的页面变量已达上限，放不下这一页带来的变量。请先整理页面变量。`);
  (project.ui.pageVariables ??= {})[page] = list;
}

/** Takes away those of the listed page variables that no graph of the work reads or sets any more. */
export function dropPageVariables(project: Project, slot: Slot, ids: Iterable<string>) {
  const page = address(slot), list = project.ui.pageVariables?.[page], listed = new Set(ids);
  if (!list?.some(variable => listed.has(variable.id))) return;
  // Graphs put aside while a page is adopted come back, and must find their variables.
  const graphs = [...projectGraphs(project), ...(project.extensions?.adoptions.flatMap(item => item.previous.logic?.graphs ?? []) ?? [])];
  const used = new Set(graphs.flatMap(graph => pageVariableUses(graph).filter(use => use.pageId === page).map(use => use.id)));
  for (const found of projectReferences(project)) if (found.role === 'use' && found.kind === 'pageVariable' && found.owner?.id === page
    && !(found.path[0] === 'extensions' && found.path[1] === 'installed')) used.add(found.id);
  const kept = list.filter(variable => !listed.has(variable.id) || used.has(variable.id));
  if (kept.length === list.length) return;
  const all = project.ui.pageVariables!;
  if (kept.length) { all[page] = kept; return; }
  delete all[page];
  if (!Object.keys(all).length) delete project.ui.pageVariables;
}

/**
 * Gives the scheme `logic` as its own for the page. `brought` are the variables
 * the content defines; any other it uses is the work's and is only added when missing.
 */
function setLogic(project: Project, schemeId: string, slot: Slot, logic: Logic | undefined, brought: ReadonlySet<string> = new Set()) {
  const held = scopedLogic(logic ?? { graphs: [], variables: [], animations: [] }, schemeId);
  addPageVariables(project, slot, held.variables.filter(variable => brought.has(variable.id)), true);
  addPageVariables(project, slot, held.variables.filter(variable => !brought.has(variable.id)), false);
  setOwnLogic(project, schemeId, slot, held);
}

export const pageContent = (resource: ManagedPage): ExtensionPageContent => resource.local ?? resource.baseline;

export function setAdoptedPage(project: Project, schemeId: string, resource: ManagedPage) {
  const target = owner(project, schemeId), content = pageContent(resource);
  let settings = content.settings;
  if ('id' in target) {
    const inherited = shownPage(project, target.baseUiId ?? 'base', resource.slot);
    const local = new Set(content.components.map(control => control.id));
    target.hiddenComponentIds = [...new Set([...(target.hiddenComponentIds ?? []), ...inherited.components.map(control => control.id)])].filter(id => !local.has(id));
    settings = replacementSettings(inherited.settings, resource.slot, settings);
  }
  setControls(target, resource.slot, content.components);
  setSettings(target, resource.slot, settings);
  // A derived scheme can add to the settings it inherits but cannot clear them.
  if (!sameProjectValue(comparableSettings(shownPage(project, schemeId, resource.slot).settings), comparableSettings(content.settings))) {
    throw new Error(`当前界面方案从上级方案继承了${pageName(resource.slot)}的背景或外观设置，无法按扩展的页面显示。请到设置这些内容的方案中采用，或先清除那里的页面设置。`);
  }
  setLogic(project, schemeId, resource.slot, content.logic, new Set(resource.baseline.logic?.variables.map(variable => variable.id)));
  setPagePrefabs(project, schemeId, resource.slot, content.prefabInstances);
}

function setPagePrefabs(project: Project, schemeId: string, slot: Slot, instances?: ExtensionPageContent['prefabInstances']) {
  const rest = project.ui.prefabInstances?.filter(instance => instance.pageId !== address(slot) || (instance.uiInstanceId ?? 'base') !== schemeId) ?? [];
  project.ui.prefabInstances = [...rest, ...(instances ?? []).map(instance => ({ ...structuredClone(instance), uiInstanceId: schemeId }))];
  if (!project.ui.prefabInstances.length) delete project.ui.prefabInstances;
}

export function rememberPage(project: Project, schemeId: string, slot: Slot): ExtensionAdoption['previous'] {
  const target = owner(project, schemeId);
  const inherited = 'id' in target ? shownPage(project, target.baseUiId ?? 'base', slot).components : [];
  const ownedIds = new Set([...inherited, ...target.components.filter(control => control.page === slot)].map(control => control.id));
  const settings = pageSettings(target.pages?.[slot]);
  const held = ownLogic(project, schemeId, slot), graphs = projectGraphs(project), clips = project.ui.animations ?? [];
  return { components: structuredClone(target.components.filter(control => control.page === slot)),
    ...(project.ui.prefabInstances?.some(instance => instance.pageId === address(slot) && (instance.uiInstanceId ?? 'base') === schemeId) ? { prefabInstances: structuredClone(project.ui.prefabInstances.filter(instance => instance.pageId === address(slot) && (instance.uiInstanceId ?? 'base') === schemeId)) } : {}),
    positions: target.components.flatMap((control, index) => control.page === slot ? [index] : []),
    maskedIds: 'id' in target ? (target.hiddenComponentIds ?? []).filter(id => ownedIds.has(id)) : [],
    ...(Object.keys(settings).length ? { settings: structuredClone(settings) } : {}),
    ...('id' in target ? { effective: structuredClone(shownPage(project, schemeId, slot)) } : {}),
    ...(hasLogic(held) ? { logic: { ...structuredClone(held), graphPositions: held.graphs.map(graph => graphs.indexOf(graph)), animationPositions: held.animations.map(clip => clips.indexOf(clip)) } } : {}) };
}

export function restorePage(project: Project, adoption: ExtensionAdoption) {
  const { schemeId, slot, previous } = adoption, target = owner(project, schemeId);
  if ('id' in target) {
    const inherited = shownPage(project, target.baseUiId ?? 'base', slot).components.map(control => control.id);
    const remove = new Set([...inherited, ...target.components.filter(control => control.page === slot).map(control => control.id)]);
    target.hiddenComponentIds = [...new Set([...(target.hiddenComponentIds ?? []).filter(id => !remove.has(id)), ...previous.maskedIds])];
    if (!target.hiddenComponentIds.length) delete target.hiddenComponentIds;
  }
  setControls(target, slot, previous.components, previous.positions);
  setPagePrefabs(project, schemeId, slot, previous.prefabInstances);
  setSettings(target, slot, previous.settings);
  const held = previous.logic;
  // The work keeps its page variables while a page is adopted, unless the author deleted one since.
  if (held) addPageVariables(project, slot, held.variables, false);
  setOwnLogic(project, schemeId, slot, { graphs: held?.graphs ?? [], animations: held?.animations ?? [] }, held && { graphs: held.graphPositions, animations: held.animationPositions });
}

/** `schemeId` and the schemes it derives from, nearest first. The base interface is not among them. */
function lineage(project: Project, schemeId: string): string[] {
  const line: string[] = [];
  for (let id: string | undefined = schemeId; id && id !== 'base' && !line.includes(id);) {
    const scheme = project.ui.instances?.find(instance => instance.id === id);
    if (!scheme) break;
    line.push(id); id = scheme.baseUiId;
  }
  return line;
}
/** The page's event graphs a scheme derived from `schemeId` would run without holding them. Those of the base interface run in no other scheme. */
function inheritedGraphs(project: Project, schemeId: string, slot: Slot): string[] {
  return schemeId === 'base' ? [] : runningGraphs(project, schemeId, slot).filter(graph => graph.uiInstanceId && graph.uiInstanceId !== 'base').map(graph => graph.id);
}
const parentOf = (project: Project, schemeId: string) => project.ui.instances?.find(instance => instance.id === schemeId)?.baseUiId ?? 'base';
export const schemeName = (project: Project, schemeId: string) => project.ui.instances?.find(instance => instance.id === schemeId)?.name ?? '基础界面';

/**
 * The scheme a kept page should derive from so that it shows and does exactly
 * `contents`: the nearest of `wanted` and the schemes above it that adds no page
 * event graphs beyond `ran`, and has not hidden a control the page still shows.
 * `ran` is omitted for the page as `wanted` had it before taking a page in.
 */
export function variationParent(project: Project, wanted: string, slot: Slot, contents: ExtensionPageContent, ran?: readonly string[]): string {
  const expected = [...(ran ?? inheritedGraphs(project, parentOf(project, wanted), slot))].sort();
  const declared = new Set([...project.ui.components, ...(project.ui.instances ?? []).flatMap(instance => instance.components)].map(component => component.id));
  for (const id of lineage(project, wanted)) {
    if (!sameProjectValue(inheritedGraphs(project, id, slot).sort(), expected)) continue;
    // A control declared above and hidden since cannot be declared again under the same scheme.
    const shown = new Set(effectiveUiComponents({ ...project.ui, activeInstanceId: id }).map(component => component.id));
    if (contents.components.every(component => !declared.has(component.id) || shown.has(component.id))) return id;
  }
  return 'base';
}

const variationItems = object({ components: list(componentShape), settings: pageSettingsShape, logic: object({ graphs: list(graphShape), animations: list(uiAnimationShape) }) });

function copyPageContents(project: Project, contents: ExtensionPageContent, schemeId: string, parent: string, slot: Slot, idFor: (key: string) => string): ExtensionPageContent {
  const schemes = new Set(['base', ...(project.ui.instances ?? []).map(scheme => scheme.id)]);
  const instances = project.ui.prefabInstances ?? [];
  const live = { ...project, extensions: undefined, blueprints: project.blueprints.filter(graph => schemes.has(graph.uiInstanceId ?? 'base')),
    timelinePresets: project.timelinePresets?.filter(graph => schemes.has(graph.uiInstanceId ?? 'base')),
    ui: { ...project.ui, animations: project.ui.animations?.filter(clip => schemes.has(clip.uiInstanceId ?? 'base')), prefabInstances: instances.filter(instance => schemes.has(instance.uiInstanceId ?? 'base')) } };
  const liveIds = new Set([...projectIdentities(live).values()].flatMap(ids => [...ids]));
  const inherited = new Set(shownPage(project, parent, slot).components.map(component => component.id));
  const internal = collectReferences(contents, variationItems).filter(found => found.role === 'define' && !['graphInput', 'graphOutput'].includes(found.kind));
  const remap = new Map<string, string>();
  for (const found of internal) {
    if (!liveIds.has(found.id) || found.kind === 'component' && inherited.has(found.id)) continue;
    remap.set(`${found.kind}:${found.id}`, idFor(`unlinked/${schemeId}/part/${found.kind}/${found.id}`));
  }
  const prefabInstances = contents.prefabInstances?.map(instance => {
    const key = `unlinked/${schemeId}/prefab/${instance.id}`;
    const values = Object.values(instance.ids);
    const copied = new Map<string, string>();
    if (values.some(id => liveIds.has(id))) {
      const definitions = collectReferences({ components: instance.baseline.components, logic: { graphs: instance.baseline.graphs, animations: instance.baseline.animations } }, variationItems);
      for (const found of definitions) {
        const actual = instance.ids[found.id];
        if (found.role !== 'define' || !actual) continue;
        const next = idFor(`${key}/part/${actual}`);
        remap.set(`${found.kind}:${actual}`, next); copied.set(actual, next);
      }
    }
    return {
      ...structuredClone(instance), id: idFor(key), uiInstanceId: schemeId,
      rootId: copied.get(instance.rootId) ?? instance.rootId,
      ids: Object.fromEntries(Object.entries(instance.ids).map(([part, id]) => [part, copied.get(id) ?? id])),
    };
  });
  const replaced = new Set(contents.prefabInstances?.map(instance => instance.id));
  if (instances.some(instance => replaced.has(instance.id) && !schemes.has(instance.uiInstanceId ?? 'base'))) {
    project.ui.prefabInstances = instances.filter(instance => !replaced.has(instance.id) || schemes.has(instance.uiInstanceId ?? 'base'));
  }
  if (!remap.size) return prefabInstances ? { ...contents, prefabInstances } : contents;
  const identities = projectIdentities(project);
  for (const found of collectReferences(contents, variationItems)) if (found.role === 'define') {
    if (!identities.has(found.kind)) identities.set(found.kind, new Set());
    identities.get(found.kind)!.add(found.id);
  }
  const rewrite = (found: CollectedReference) => remap.get(`${found.kind}:${found.id}`);
  const context = referenceContext(identities, project.variables, project);
  const references = collectReferences(contents, variationItems, context);
  const unsafe = uiPrefabClickPlanProblems(project, references, { context, samePage: true,
    remappedComponents: new Set(internal.filter(found => found.kind === 'component' && rewrite(found)).map(found => found.id)),
    remappedGraphs: new Set(internal.filter(found => found.kind === 'graph' && rewrite(found)).map(found => found.id)) });
  if (unsafe.length) throw new Error(`不能保留独立页面：${unsafe.join('；')}`);
  const copy = rewriteReferences(contents, variationItems, rewrite, context);
  copy.logic?.graphs.forEach((graph, index) => {
    if (graph.id !== contents.logic!.graphs[index].id) delete graph.callName;
    keepParameterLink(contents.logic!.graphs[index], graph);
  });
  return prefabInstances ? { ...copy, prefabInstances } : copy;
}

/** Keeps a page as a scheme of its own, derived from `parent` and showing exactly `contents`. */
export function keepPageVariation(project: Project, name: string, id: string, parent: string, slot: Slot, source: ExtensionPageContent, idFor: (key: string) => string): ExtensionPageContent {
  if ((project.ui.instances?.length ?? 0) >= 64) throw new Error('界面方案已满，无法保留独立页面。请先整理界面方案。');
  const contents = copyPageContents(project, source, id, parent, slot, idFor);
  const visible = new Set(contents.components.map(component => component.id));
  const inherited = shownPage(project, parent, slot);
  const mask = inherited.components.filter(component => !visible.has(component.id)).map(component => component.id);
  const settings = replacementSettings(inherited.settings, slot, pageSettings(contents.settings));
  const cancellation = { ...settings.cancellation };
  if (inherited.settings.cancellation) {
    const defaults = resolveUiPageCancellation({ ...project.ui, activeInstanceId: undefined, pages: undefined }, address(slot));
    for (const key of ['escape', 'backdrop'] as const) {
      const inheritedValue = inherited.settings.cancellation[key];
      if (cancellation[key] === undefined && inheritedValue !== undefined && inheritedValue !== defaults[key]) cancellation[key] = defaults[key];
    }
  }
  // Without a layout of its own the new scheme would take its parent's.
  (project.ui.instances ??= []).push({ id, name: name.slice(0, 120), ...(parent !== 'base' ? { baseUiId: parent } : {}), components: structuredClone(contents.components), hiddenComponentIds: mask,
    pages: { [slot]: structuredClone(pageSettings({ layout: 'native', ...settings, cancellation })) } });
  setLogic(project, id, slot, contents.logic);
  const storedGraphs = new Map(projectGraphs(project).map(graph => [graph.id, graph]));
  const copiedGraphs = new Map(contents.logic?.graphs.map(graph => [graph.id, graph]));
  for (const instance of contents.prefabInstances ?? []) for (const template of instance.baseline.graphs) {
    const graphId = instance.ids[template.id], copied = copiedGraphs.get(graphId), stored = storedGraphs.get(graphId);
    if (copied && stored && template.name === copied.name) template.name = stored.name;
  }
  setPagePrefabs(project, id, slot, contents.prefabInstances);
  return contents;
}

export function protectOtherSchemes(before: Project, next: Project, targets: Set<string>, slot: Slot) {
  for (const scheme of [{ id: 'base', name: '基础界面' }, ...(before.ui.instances ?? [])]) {
    if (targets.has(scheme.id)) continue;
    // A scheme also runs the page graphs of the schemes it derives from.
    if (!samePage(visiblePage(before, scheme.id, slot), visiblePage(next, scheme.id, slot)) || !sameProjectValue(runningGraphs(before, scheme.id, slot), runningGraphs(next, scheme.id, slot))) {
      throw new Error(`此操作也会改变继承此${pageName(slot)}的“${scheme.name}”。请先切换到不被其他方案继承的界面方案，再单独采用或恢复。`);
    }
  }
}
