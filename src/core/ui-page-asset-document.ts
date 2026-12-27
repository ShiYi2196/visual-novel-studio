import { z } from 'zod';
import { blueprintCallName } from './blueprint-names';
import { blueprintGraphSchema, blueprintVariableSchema, customUiPageSchema, uiAnimationClipSchema, uiComponentLimit, uiComponentSchema, uiPageInterfaceSchema, uiPageSettingsSchema, uiPrefabInstanceSchema, type BlueprintGraph, type Project, type UiComponent, type UiInstance, type UiTheme } from './model';
import { projectShape, referenceContext, visitReferences, type ReferenceKind, type ReferencePath } from './project-references';
import { isTimelineResource, projectGraphs } from './project-resources';
import { uiClickPlanSchema } from './ui-interaction-stack-schema';
import { builtinUiPages, uiPageHiddenByDefault, type BuiltinUiPage } from './ui-page-catalog';

const systemPages = Object.keys(builtinUiPages).map(slot => 'ui:' + slot);
const systemIds = new Set(systemPages);
function canOmitEmptyPage(theme: UiTheme, pageId: string) {
  if (!systemIds.has(pageId)) return false;
  const role = pageId.slice(3) as BuiltinUiPage;
  return uiPageHiddenByDefault(role) || !!theme.disabledPages?.includes(role);
}

const identity = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);
const pageIdSchema = z.string().refine(id => systemIds.has(id) || identity.safeParse(id).success, '页面标识无效。');
const layer = z.strictObject({ settings: uiPageSettingsSchema.optional(), components: z.array(uiComponentSchema).max(uiComponentLimit).optional() });
const schemeLayer = layer.extend({ schemeId: identity, hiddenComponentIds: z.array(identity).max(uiComponentLimit).optional() });

export const uiPageAssetDocumentSchema = z.strictObject({
  pageId: pageIdSchema, displayName: z.string().min(1).max(120).optional(), custom: customUiPageSchema.optional(), base: layer.optional(), schemes: z.array(schemeLayer).max(64).optional(),
  pageInterface: uiPageInterfaceSchema.optional(), pageVariables: z.array(blueprintVariableSchema).max(128).optional(),
  blueprints: z.array(blueprintGraphSchema).max(256).optional(), timelinePresets: z.array(blueprintGraphSchema).max(256).optional(),
  animations: z.array(uiAnimationClipSchema).max(256).optional(), prefabInstances: z.array(uiPrefabInstanceSchema).max(1024).optional(),
  clickPlans: z.array(uiClickPlanSchema).max(4096).optional(),
});
export type UiPageAssetDocument = z.infer<typeof uiPageAssetDocumentSchema>;

// Each run takes the next N entries from one page (or the shared project for null).
const runs = z.array(z.tuple([pageIdSchema.nullable(), z.number().int().positive()]));
const recordKey = z.string().min(1).max(80);
const recordOrder = z.union([runs, z.strictObject({ keys: z.array(z.union([recordKey, z.strictObject({ undefinedKey: recordKey })])) })]);
const layerOrder = z.strictObject({ components: runs.optional(), settings: recordOrder.optional() });
const schemeOrder = layerOrder.extend({ schemeId: identity, hiddenComponentIds: runs.optional() });
export const uiPageAssetOrderSchema = z.strictObject({
  pageIds: z.array(pageIdSchema).max(systemPages.length + 64), base: layerOrder.optional(), schemes: z.array(schemeOrder).max(64).optional(),
  omittedBuiltins: z.array(z.string().refine(id => systemIds.has(id))).max(systemPages.length).optional(),
  systemPageNames: recordOrder.optional(), pageInterfaces: recordOrder.optional(), pageVariables: recordOrder.optional(), blueprints: runs.optional(), timelinePresets: runs.optional(),
  animations: runs.optional(), prefabInstances: runs.optional(), clickPlans: runs.optional(),
});
export type UiPageAssetOrder = z.infer<typeof uiPageAssetOrderSchema>;
export interface SplitUiPageDocuments { project: Project; pages: UiPageAssetDocument[]; order: UiPageAssetOrder }
type Runs = z.infer<typeof runs>;
type RecordOrder = z.infer<typeof recordOrder>;
type Layer = z.infer<typeof layer> & Pick<z.infer<typeof schemeLayer>, 'hiddenComponentIds'>;
type LayerOrder = z.infer<typeof layerOrder> & Pick<z.infer<typeof schemeOrder>, 'hiddenComponentIds'>;
type LayoutSource = Pick<UiTheme, 'components' | 'pages'> & Pick<UiInstance, 'hiddenComponentIds'>;
const slotOf = (component: UiComponent) => component.page === 'custom' ? undefined : 'ui:' + component.page;
const invalid = (problem: string): never => { throw new Error('界面页面文档：' + problem); };

function uniqueBy<Value>(values: readonly Value[], idOf: (item: Value) => string, label: string) {
  const map = new Map(values.map(item => [idOf(item), item]));
  if (map.size !== values.length) invalid(label + '标识重复。');
  return map;
}

function pageComponents(project: Project) {
  const base = new Map(project.ui.components.map(component => [component.id, component]));
  const schemes = uniqueBy(project.ui.instances ?? [], scheme => scheme.id, '方案');
  const local = new Map([...schemes].map(([id, scheme]) => [id, new Map(scheme.components.map(component => [component.id, component]))]));
  const pages = new Map<string, Set<string | null>>();
  const index = (component: UiComponent, pageId = slotOf(component)) => {
    const set = pages.get(component.id) ?? new Set(); set.add(pageId ?? null); pages.set(component.id, set);
  };
  project.ui.components.forEach(component => index(component));
  schemes.forEach(scheme => scheme.components.forEach(component => index(component)));
  const customOwners = new Map<string, string[]>();
  for (const page of project.ui.customPages) for (const component of page.components) {
    index(component, page.id);
    const owners = customOwners.get(component.id) ?? []; owners.push(page.id); customOwners.set(component.id, owners);
  }
  const hiddenOwner = (scheme: UiInstance, id: string) => {
    const seen = new Set<string>();
    for (let current: UiInstance | undefined = scheme; current && !seen.has(current.id); current = current.baseUiId ? schemes.get(current.baseUiId) : undefined) {
      const component = local.get(current.id)?.get(id);
      if (component) return slotOf(component);
      seen.add(current.id);
    }
    const component = base.get(id); return component && slotOf(component);
  };
  const descendants = new Map<string, UiInstance[]>();
  const eventOwners = (id: string, scope: unknown): Iterable<string | null> => {
    if (typeof scope !== 'string' || !scope) return pages.get(id) ?? [null];
    if (scope !== 'base' && !schemes.has(scope)) return [null];
    const found = new Set<string | null>(customOwners.get(id));
    if (scope === 'base') { const component = base.get(id); if (component) found.add(slotOf(component) ?? null); }
    else {
      if (!descendants.size) for (const instance of schemes.values()) {
        const seen = new Set<string>();
        for (let parent: UiInstance | undefined = instance; parent && !seen.has(parent.id); parent = parent.baseUiId ? schemes.get(parent.baseUiId) : undefined) {
          seen.add(parent.id);
          const items = descendants.get(parent.id) ?? []; items.push(instance); descendants.set(parent.id, items);
        }
      }
      for (const instance of descendants.get(scope) ?? []) { const page = hiddenOwner(instance, id); if (page) found.add(page); }
    }
    return found.size ? found : [null];
  };
  return { eventOwners, hiddenOwner };
}

type Owner = string | null | undefined;
interface Resource { owner: Owner; calls: Set<Resource> }
const pageEvents = new Set(['eventKey', 'eventTimer', 'eventPage', 'eventComponentMessage']);
const controlEvents = new Set(['eventClick', 'eventButton', 'eventValueChanged', 'eventTextCommitted', 'eventImage', 'eventVideo', 'eventSpine']);

function recordCallbacks(ids: Set<string>, components: readonly UiComponent[], pageShow?: string) {
  if (pageShow) ids.add(pageShow);
  for (const component of components) {
    for (const graph of Object.values(component.events ?? {})) if (graph) ids.add(graph);
    for (const mount of component.scriptBehaviors ?? []) if (mount.graphId && !mount.definition) ids.add(mount.graphId);
  }
}

function commandGraphScanner(graphs: readonly BlueprintGraph[]) {
  const byId = new Set(graphs.map(graph => graph.id)), byName = new Map<string, string>();
  const normalized = (name: string) => name.trim().normalize('NFKC').toLocaleLowerCase();
  for (const graph of graphs) for (const label of [graph.name, blueprintCallName(graph)]) {
    const key = normalized(label); if (!byName.has(key)) byName.set(key, graph.id);
  }
  const lookup = (value: string, allowId = false) => {
    const target = value.trim().replace(/^(["'])(.*)\1$/, '$2'), suffix = /【([a-z][a-z0-9_]{0,63})】$/.exec(target);
    if (suffix) return byId.has(suffix[1]) ? suffix[1] : undefined;
    return allowId && byId.has(target) ? target : byName.get(normalized(target));
  };
  const targetOf = (line: string, depth = 0): string | undefined => {
    if (depth > 16 || line.startsWith('//')) return;
    const marked = /^[@／/]/.test(line), text = line.replace(/^[@／/]\s*/, '').trimEnd(), colon = text.search(/[:：]/);
    if (!marked && colon < 0 && (text.endsWith('】') || !/\s/.test(text))) return;
    if (marked && colon < 0 && (text.endsWith('】') || !/[,，]/.test(text))) {
      const direct = lookup(text); if (direct || text.endsWith('】')) return direct;
    }
    const at = colon < 0 ? text.search(/\s/) : colon;
    const head = (at < 0 ? text : text.slice(0, at)).trimEnd(), body = at < 0 ? '' : text.slice(at + 1).trimStart();
    if (head === '动作') return targetOf(body, depth + 1);
    if (head === '独立演出') return;
    if (head === '场景蓝图') return lookup(body, true);
    if (['蓝图', '通用蓝图', 'blueprint'].includes(head.toLowerCase())) {
      const comma = body.search(/[,，]/); return lookup(comma < 0 ? body : body.slice(0, comma));
    }
    return lookup(head);
  };
  return (text: string, story: boolean, visit: (id: string) => void) => {
    let effectBody = false;
    for (let offset = 0; offset < text.length;) {
      const newline = text.indexOf('\n', offset), end = newline < 0 ? text.length : newline;
      const line = text.slice(offset, end).trimStart(); offset = end + 1;
      if (!line || line.startsWith('//')) continue;
      if (story) {
        if (/^[@／/]?\s*效果定义(?:\s|[:：])/.test(line)) { effectBody = true; continue; }
        if (/^[@／/]?\s*效果结束\s*$/.test(line)) { effectBody = false; continue; }
        if (!effectBody && !/^[@／/]/.test(line)) continue;
      }
      const graph = targetOf(line); if (graph) visit(graph);
    }
  };
}

function resourceOwners(project: Project, pages: Pick<ReadonlySet<string>, 'has'>, controls: ReturnType<typeof pageComponents>, graphs = projectGraphs(project)) {
  const resources = new Map<string, Resource>(), plans = project.ui.clickPlans ?? [], queue: Resource[] = [];
  const graphKey = (id: string) => 'graph:' + id, planKey = (id: string) => 'uiClickPlan:' + id;
  const addOwner = (resource: Resource, owner: Owner) => {
    if (owner === undefined || resource.owner === null || owner === resource.owner) return;
    resource.owner = resource.owner === undefined ? owner : null; queue.push(resource);
  };
  const register = (key: string, owner?: Owner) => {
    const existing = resources.get(key);
    if (existing) { addOwner(existing, null); return; }
    const resource: Resource = { owner: undefined, calls: new Set() }; resources.set(key, resource); addOwner(resource, owner);
  };
  const pageOwner = (id?: string) => id && pages.has(id) ? id : null;
  const callbacks = new Set<string>();
  recordCallbacks(callbacks, project.ui.components);
  for (const scheme of project.ui.instances ?? []) recordCallbacks(callbacks, scheme.components);
  for (const page of project.ui.customPages) recordCallbacks(callbacks, page.components, page.onShowBlueprintId);
  for (const graph of graphs) {
    const publicGraph = graph.componentDefinition || graph.actionModule || graph.native || isTimelineResource(graph) || (!graph.uiPageId && graph.kind !== 'ui' && !(graph.kind === 'function' && callbacks.has(graph.id)));
    register(graphKey(graph.id), publicGraph ? null : graph.uiPageId ? pageOwner(graph.uiPageId) : undefined);
  }
  for (const plan of plans) register(planKey(plan.id), plan.reusable ? null : undefined);
  const owners = { graph: (graph: BlueprintGraph) => resources.get(graphKey(graph.id))?.owner, plan: (id: string) => resources.get(planKey(id))?.owner };
  if (![...resources.values()].some(resource => resource.owner !== null)) return owners;

  const sourceAt = (path: ReferencePath): Resource | string | null => {
    const [root, field, index, child, offset] = path;
    if ((root === 'blueprints' || root === 'timelinePresets') && typeof field === 'number') return resources.get(graphKey(project[root]![field].id))!;
    if (root === 'gamePresets' && typeof field === 'number' && index === 'scene') return pageOwner(project.gamePresets?.[field]?.pageId);
    if (root !== 'ui') return null;
    if (field === 'clickPlans' && typeof index === 'number') return resources.get(planKey(plans[index].id))!;
    if (field === 'components' && typeof index === 'number') return pageOwner(slotOf(project.ui.components[index]));
    if (field === 'instances' && typeof index === 'number' && child === 'components' && typeof offset === 'number') return pageOwner(slotOf(project.ui.instances![index].components[offset]));
    if (field === 'customPages' && typeof index === 'number') return pageOwner(project.ui.customPages[index].id);
    if (field === 'prefabInstances' && typeof index === 'number') return pageOwner(project.ui.prefabInstances![index].pageId);
    if ((field === 'pageVariables' || field === 'pageInterfaces') && typeof index === 'string') return pageOwner(index);
    return null;
  };
  const call = (source: Resource | string | null, target?: Resource) => {
    if (!target) return;
    if (source !== null && typeof source === 'object') source.calls.add(target);
    else addOwner(target, source);
  };
  // History, extension snapshots and library favorites are not live call sites.
  const ports = project.ui.pageInterfaces;
  const ui = ports && Object.values(ports).some(value => value === undefined) ? { ...project.ui, pageInterfaces: Object.fromEntries(Object.entries(ports).filter(([, value]) => value !== undefined)) } : project.ui;
  const live = { ...project, ui, extensions: undefined, contentBrowser: undefined };
  const identities = new Map<ReferenceKind, Set<string>>([['graph', new Set(graphs.map(graph => graph.id))], ['uiClickPlan', new Set(plans.map(plan => plan.id))]]);
  visitReferences(live, projectShape, found => {
    if (found.role === 'use' && (found.kind === 'graph' || found.kind === 'uiClickPlan')) call(sourceAt(found.path), resources.get(found.kind + ':' + found.id));
  }, referenceContext(identities, project.variables, live));
  for (const record of project.extensions?.installed ?? []) for (const imported of record.resources) {
    if (imported.kind === 'blueprint' || imported.kind === 'clickPlan') call(null, resources.get(imported.kind === 'blueprint' ? graphKey(imported.projectId) : planKey(imported.projectId)));
  }
  const scan = graphs.some(graph => owners.graph(graph) !== null) ? commandGraphScanner(graphs) : undefined;
  const commands = (text: string, source: Resource | null, story = false) => scan?.(text, story, id => call(source, resources.get(graphKey(id))));
  if (project.scriptText) commands(project.scriptText.content, null, true);
  for (const effect of project.effects) for (const command of effect.commands) commands(command, null);
  for (const graph of graphs) {
    const resource = resources.get(graphKey(graph.id))!;
    for (const node of graph.nodes) {
      if (node.type === 'sceneAction' && typeof node.properties.command === 'string') commands(node.properties.command, resource);
      if (graph.uiPageId || resource.owner === null) continue;
      if (pageEvents.has(node.type) && typeof node.properties.pageId === 'string' && node.properties.pageId) addOwner(resource, pageOwner(node.properties.pageId));
      if (controlEvents.has(node.type)) for (const owner of controls.eventOwners(String(node.properties.componentId), node.properties.uiInstanceId)) addOwner(resource, owner);
    }
  }
  const propagate = () => {
    for (let index = 0; index < queue.length; index++) for (const called of queue[index].calls) addOwner(called, queue[index].owner);
    queue.length = 0;
  };
  propagate();
  // An otherwise unowned graph can still call into a page's graph (including through a cycle).
  for (const resource of resources.values()) if (resource.owner === undefined) addOwner(resource, null);
  propagate();
  return owners;
}

export function projectPrivateUiEventGraphIds(project: Project, graphs = projectGraphs(project)): ReadonlySet<string> {
  const events = graphs.filter(graph => graph.kind === 'ui' && !graph.componentDefinition && !graph.actionModule && !graph.native && !isTimelineResource(graph));
  if (!events.length) return new Set();
  const pages = new Set([...systemPages, ...project.ui.customPages.map(page => page.id)]);
  const schemes = project.ui.instances ?? [];
  if (pages.size !== systemPages.length + project.ui.customPages.length || new Set(schemes.map(scheme => scheme.id)).size !== schemes.length) return new Set();
  const owners = resourceOwners(project, pages, pageComponents(project), graphs);
  return new Set(events.filter(graph => typeof owners.graph(graph) === 'string').map(graph => graph.id));
}

function takeItems<Value>(source: Value[], pageOf: (value: Value) => Owner, take: (page: string, value: Value) => void, saveOrder: (order: Runs) => void) {
  const kept: Value[] = [], order: Runs = [];
  for (const value of source) {
    const page = pageOf(value) ?? null, last = order.at(-1);
    if (last && last[0] === page) last[1]++; else order.push([page, 1]);
    if (page === null) kept.push(value); else take(page, value);
  }
  if (kept.length === source.length) return source;
  saveOrder(order); return kept;
}

function takeRecord<Value>(source: Record<string, Value>, pageOf: (key: string) => Owner, take: (page: string, value: NonNullable<Value>) => void, saveOrder: (order: RecordOrder) => void) {
  const entries = Object.entries(source);
  const kept = takeItems(entries, ([key, value]) => value === undefined ? undefined : pageOf(key), (id, [, value]) => take(id, value!), order => {
    saveOrder(entries.some(([, value]) => value === undefined) ? { keys: entries.map(([key, value]) => value === undefined ? { undefinedKey: key } : key) } : order);
  });
  return kept === entries ? source : Object.fromEntries(kept);
}

export function splitUiPageDocuments(source: Project, omitEmptyPages = false): SplitUiPageDocuments {
  const pageIds = [...systemPages, ...source.ui.customPages.map(page => page.id)];
  const pages = uniqueBy<UiPageAssetDocument>(pageIds.map(pageId => ({ pageId })), doc => doc.pageId, '页面');
  const order: UiPageAssetOrder = { pageIds }, controls = pageComponents(source), owners = resourceOwners(source, pages, controls);
  const page = (id: string) => pages.get(id)!, known = (id: string) => pages.has(id) ? id : undefined;
  for (const custom of source.ui.customPages) page(custom.id).custom = custom;
  const splitLayer = <Source extends LayoutSource>(raw: Source, scheme?: UiInstance): Source => {
    const result = { ...raw }, position: LayerOrder = {}, local = new Map<string, Layer>();
    const part = (id: string): Layer => {
      const doc = page(id);
      if (!scheme) return doc.base ??= {};
      let item = local.get(id);
      if (!item) { const variant: z.infer<typeof schemeLayer> = { schemeId: scheme.id }; (doc.schemes ??= []).push(variant); item = variant; local.set(id, item); }
      return item;
    };
    result.components = takeItems(raw.components, slotOf, (id, component) => (part(id).components ??= []).push(component), runs => position.components = runs);
    if (raw.pages) result.pages = takeRecord(raw.pages, slot => known('ui:' + slot), (id, settings) => { part(id).settings = settings; }, order => position.settings = order);
    if (scheme && raw.hiddenComponentIds) result.hiddenComponentIds = takeItems(raw.hiddenComponentIds, id => controls.hiddenOwner(scheme, id), (id, hidden) => (part(id).hiddenComponentIds ??= []).push(hidden), runs => position.hiddenComponentIds = runs);
    if (Object.keys(position).length) {
      if (scheme) (order.schemes ??= []).push({ schemeId: scheme.id, ...position }); else order.base = position;
    }
    return result;
  };
  const project = { ...source, ui: splitLayer(source.ui) }, ui = project.ui;
  ui.customPages = [];
  if (ui.systemPageNames) ui.systemPageNames = takeRecord(ui.systemPageNames, slot => known('ui:' + slot), (id, name) => { page(id).displayName = name; }, keys => order.systemPageNames = keys);
  if (source.ui.instances) ui.instances = source.ui.instances.map(scheme => splitLayer(scheme, scheme));
  if (ui.pageInterfaces) ui.pageInterfaces = takeRecord(ui.pageInterfaces, known, (id, value) => { page(id).pageInterface = value; }, keys => order.pageInterfaces = keys);
  if (ui.pageVariables) ui.pageVariables = takeRecord(ui.pageVariables, known, (id, value) => { page(id).pageVariables = value; }, keys => order.pageVariables = keys);
  project.blueprints = takeItems(source.blueprints, owners.graph, (id, graph) => (page(id).blueprints ??= []).push(graph), runs => order.blueprints = runs);
  if (source.timelinePresets) project.timelinePresets = takeItems(source.timelinePresets, owners.graph, (id, graph) => (page(id).timelinePresets ??= []).push(graph), runs => order.timelinePresets = runs);
  if (ui.animations) ui.animations = takeItems(ui.animations, clip => known(clip.pageId), (id, clip) => (page(id).animations ??= []).push(clip), runs => order.animations = runs);
  if (ui.prefabInstances) ui.prefabInstances = takeItems(ui.prefabInstances, mount => known(mount.pageId), (id, mount) => (page(id).prefabInstances ??= []).push(mount), runs => order.prefabInstances = runs);
  if (ui.clickPlans) ui.clickPlans = takeItems(ui.clickPlans, plan => owners.plan(plan.id), (id, plan) => (page(id).clickPlans ??= []).push(plan), runs => order.clickPlans = runs);
  const documents = [...pages.values()].filter(doc => !omitEmptyPages || Object.keys(doc).length > 1 || !canOmitEmptyPage(source.ui, doc.pageId));
  order.pageIds = documents.map(doc => doc.pageId);
  if (documents.length !== pages.size) order.omittedBuiltins = [...pages.keys()].filter(id => !order.pageIds.includes(id));
  return { project, pages: documents, order };
}

const shellRecord = z.record(z.string(), z.unknown());
const shellLayer = z.object({ components: z.array(z.object({ page: z.string() })), pages: shellRecord.optional() });
const shellGraph = z.object({ id: z.string() });
const shellPageResource = z.object({ id: z.string(), pageId: z.string() });
const splitInput = z.strictObject({ order: uiPageAssetOrderSchema, pages: z.array(uiPageAssetDocumentSchema).max(systemPages.length + 64), project: z.object({
  blueprints: z.array(shellGraph), timelinePresets: z.array(shellGraph).optional(), ui: shellLayer.extend({
    customPages: z.array(z.never()), instances: z.array(shellLayer.extend({ id: identity, hiddenComponentIds: z.array(z.string()).optional() })).optional(),
    systemPageNames: shellRecord.optional(), pageInterfaces: shellRecord.optional(), pageVariables: shellRecord.optional(), animations: z.array(shellPageResource).optional(),
    prefabInstances: z.array(shellPageResource).optional(), clickPlans: z.array(shellGraph).optional(),
  }),
}) });

function restoreItems<Value>(remaining: Value[] | undefined, order: Runs | undefined, pages: ReadonlyMap<string, readonly Value[]>, label: string): Value[] | undefined {
  if (!order) {
    if (pages.size) invalid(label + '有页面正文但缺少顺序索引。');
    return remaining;
  }
  if (!remaining) return invalid(label + '缺少主文件集合。');
  const cursors = new Map<string | null, number>(), result: Value[] = [];
  for (const [pageId, count] of order) {
    const source = pageId === null ? remaining : pages.get(pageId), cursor = cursors.get(pageId) ?? 0;
    if (!source || count > source.length - cursor) return invalid(label + '顺序索引与内容数量不匹配。');
    for (let index = cursor; index < cursor + count; index++) result.push(source[index]);
    cursors.set(pageId, cursor + count);
  }
  if ((cursors.get(null) ?? 0) !== remaining.length || [...pages].some(([id, values]) => (cursors.get(id) ?? 0) !== values.length)) invalid(label + '有未列入顺序索引的内容。');
  return result;
}

function pageParts<Part, Value>(parts: ReadonlyMap<string, Part>, get: (part: Part, id: string) => readonly Value[] | undefined) {
  const found = new Map<string, readonly Value[]>();
  for (const [page, part] of parts) { const values = get(part, page); if (values) found.set(page, values); }
  return found;
}

function restoreRecord<Value>(remaining: Partial<Record<string, Value>> | undefined, order: RecordOrder | undefined, parts: ReadonlyMap<string, readonly (readonly [string, Value])[]>, label: string) {
  if (!order && !parts.size) return remaining;
  if (order && !Array.isArray(order)) {
    if (!remaining) return invalid(label + '缺少主文件集合。');
    const available = new Map(Object.entries(remaining)), entries: [string, Value | undefined][] = [], seen = new Set<string>();
    for (const values of parts.values()) for (const [key, value] of values) {
      if (available.has(key)) invalid(label + '的定义同时出现在多个位置。');
      available.set(key, value);
    }
    for (const token of order.keys) {
      const key = typeof token === 'string' ? token : token.undefinedKey, value = available.get(key);
      if (seen.has(key) || (typeof token === 'string') !== (value !== undefined)) invalid(label + '键索引与正文不一致。');
      seen.add(key);
      if (available.has(key)) { entries.push([key, value]); available.delete(key); }
    }
    if (available.size) invalid(label + '有未列入顺序索引的内容。');
    return Object.fromEntries(entries);
  }
  const entries = restoreItems<readonly [string, Value | undefined]>(remaining && Object.entries(remaining), order, parts, label);
  if (!entries) return;
  const record = Object.fromEntries(entries) as Partial<Record<string, Value>>;
  if (Object.keys(record).length !== entries.length) invalid(label + '的定义同时出现在多个位置。');
  return record;
}

export function joinUiPageDocuments(input: unknown): Project {
  const checked = splitInput.safeParse(input);
  if (!checked.success) { const issue = checked.error.issues[0]; return invalid(`结构不正确（${issue.path.join('.')}）：${issue.message}`); }
  // Validation is not a migration. Do not install schema defaults or trim any values while splicing.
  const { project: shared, pages: documents, order } = input as SplitUiPageDocuments;
  const pages = uniqueBy(documents, page => page.pageId, '页面文档'), ids = uniqueBy(order.pageIds, id => id, '索引中的页面');
  const omitted = new Set(order.omittedBuiltins ?? []);
  if (omitted.size !== (order.omittedBuiltins?.length ?? 0) || [...omitted].some(id => ids.has(id) || !canOmitEmptyPage(shared.ui, id))
    || ids.size !== pages.size || [...ids.keys()].some(id => !pages.has(id)) || systemPages.some(id => !ids.has(id) && !omitted.has(id))) invalid('页面文档集合与索引不一致，有缺页或多余页面。');
  const schemes = uniqueBy(shared.ui.instances ?? [], scheme => scheme.id, '方案'), schemePositions = uniqueBy(order.schemes ?? [], position => position.schemeId, '索引中的方案');
  const bases = new Map<string, Layer>(), variants = new Map<string, Map<string, Layer>>();
  if ([...schemePositions.keys()].some(id => !schemes.has(id))) invalid('顺序索引引用了不存在的方案。');
  for (const [id, doc] of pages) {
    if (systemIds.has(id) ? doc.custom !== undefined : doc.custom?.id !== id || doc.base !== undefined || doc.schemes !== undefined || doc.displayName !== undefined) invalid(id + ' 的页面类型或自定义页面标识不匹配。');
    if (doc.base) bases.set(id, doc.base);
    const layers = uniqueBy(doc.schemes ?? [], variant => variant.schemeId, id + ' 的方案');
    for (const [schemeId, variant] of layers) {
      if (!schemes.has(schemeId)) invalid(id + ' 引用了不存在的方案。');
      let parts = variants.get(schemeId); if (!parts) variants.set(schemeId, parts = new Map()); parts.set(id, variant);
    }
    for (const part of [doc.base, ...layers.values()]) if (part?.components?.some(component => slotOf(component) !== id)) invalid(id + ' 含有其他页面的组件。');
    if (doc.animations?.some(clip => clip.pageId !== id) || doc.prefabInstances?.some(instance => instance.pageId !== id)) invalid(id + ' 含有其他页面的动画或预制体实例。');
    const callbacks = new Set<string>();
    recordCallbacks(callbacks, doc.custom?.components ?? [], doc.custom?.onShowBlueprintId);
    for (const part of [doc.base, ...layers.values()]) if (part?.components) recordCallbacks(callbacks, part.components);
    for (const graph of [...(doc.blueprints ?? []), ...(doc.timelinePresets ?? [])]) {
      const foreign = graph.uiPageId ? graph.uiPageId !== id : graph.kind !== 'ui' && !(graph.kind === 'function' && callbacks.has(graph.id));
      if (graph.componentDefinition || graph.actionModule || graph.native || isTimelineResource(graph) || foreign) invalid(id + ' 的蓝图页面归属不匹配。');
    }
    if (doc.clickPlans?.some(plan => plan.reusable)) invalid(id + ' 含有应保留在主文件的公共点击步骤。');
  }
  const assertRemaining = (condition: boolean) => { if (condition) invalid('主文件仍包含已拆分的页面正文。'); };
  const restoreLayer = <Source extends LayoutSource>(raw: Source, position: LayerOrder | undefined, parts: ReadonlyMap<string, Layer>, scheme?: string): Source => {
    const result = { ...raw };
    assertRemaining(raw.components.some(component => systemIds.has('ui:' + component.page)) || Object.entries(raw.pages ?? {}).some(([slot, settings]) => settings !== undefined && systemIds.has('ui:' + slot)));
    result.components = restoreItems(raw.components, position?.components, pageParts(parts, part => part.components), '方案控件')!;
    const settings = restoreRecord(raw.pages, position?.settings, pageParts(parts, (part, id) => part.settings === undefined ? undefined : [[id.slice(3), part.settings] as const]), '页面设置');
    if (settings !== undefined) result.pages = settings;
    if (scheme) {
      const hidden = restoreItems(raw.hiddenComponentIds, position?.hiddenComponentIds, pageParts(parts, part => part.hiddenComponentIds), '隐藏控件');
      if (hidden !== undefined) result.hiddenComponentIds = hidden;
    }
    return result;
  };
  const project = { ...shared, ui: restoreLayer(shared.ui, order.base, bases) }, ui = project.ui;
  const verifyStorageOwner = (retained: readonly { id: string }[], held: (page: UiPageAssetDocument) => readonly { id: string }[]) => {
    const owners = new Map<string, string | null>(retained.map(item => [item.id, null]));
    for (const [pageId, doc] of pages) for (const item of held(doc)) {
      if (owners.has(item.id) && owners.get(item.id) !== pageId) invalid(item.id + ' 的正文同时出现在不同文件。');
      owners.set(item.id, pageId);
    }
  };
  verifyStorageOwner(projectGraphs(shared), page => [...(page.blueprints ?? []), ...(page.timelinePresets ?? [])]);
  verifyStorageOwner(ui.clickPlans ?? [], page => page.clickPlans ?? []);
  ui.customPages = order.pageIds.flatMap(id => { const custom = pages.get(id)!.custom; return custom ? [custom] : []; });
  assertRemaining(Object.entries(ui.systemPageNames ?? {}).some(([slot, value]) => value !== undefined && systemIds.has('ui:' + slot)));
  const names = restoreRecord(ui.systemPageNames, order.systemPageNames, pageParts(pages, (doc, id) => doc.displayName === undefined ? undefined : [[id.slice(3), doc.displayName] as const]), '页面名称');
  if (names !== undefined) ui.systemPageNames = names;
  if (ui.instances) ui.instances = ui.instances.map(scheme => restoreLayer(scheme, schemePositions.get(scheme.id), variants.get(scheme.id) ?? new Map(), scheme.id));
  assertRemaining([...(ui.animations ?? []), ...(ui.prefabInstances ?? [])].some(resource => ids.has(resource.pageId)));
  assertRemaining([ui.pageInterfaces, ui.pageVariables].some(record => Object.entries(record ?? {}).some(([id, value]) => value !== undefined && ids.has(id))));
  const interfaces = restoreRecord(ui.pageInterfaces, order.pageInterfaces, pageParts(pages, (doc, id) => doc.pageInterface === undefined ? undefined : [[id, doc.pageInterface] as const]), '页面接口');
  if (interfaces !== undefined) ui.pageInterfaces = interfaces as UiTheme['pageInterfaces'];
  const variables = restoreRecord(ui.pageVariables, order.pageVariables, pageParts(pages, (doc, id) => doc.pageVariables === undefined ? undefined : [[id, doc.pageVariables] as const]), '页面状态');
  if (variables !== undefined) ui.pageVariables = variables as UiTheme['pageVariables'];
  project.blueprints = restoreItems(shared.blueprints, order.blueprints, pageParts(pages, doc => doc.blueprints), '蓝图')!;
  const timelines = restoreItems(shared.timelinePresets, order.timelinePresets, pageParts(pages, doc => doc.timelinePresets), '时间轴库');
  if (timelines !== undefined) project.timelinePresets = timelines;
  const animations = restoreItems(ui.animations, order.animations, pageParts(pages, doc => doc.animations), '页面动画');
  if (animations !== undefined) ui.animations = animations;
  const instances = restoreItems(ui.prefabInstances, order.prefabInstances, pageParts(pages, doc => doc.prefabInstances), '预制体实例');
  if (instances !== undefined) ui.prefabInstances = instances;
  const plans = restoreItems(ui.clickPlans, order.clickPlans, pageParts(pages, doc => doc.clickPlans), '点击步骤');
  if (plans !== undefined) ui.clickPlans = plans;
  if (variants.size || [...schemes.values()].some(scheme => scheme.hiddenComponentIds?.length)) {
    const controls = pageComponents(project);
    for (const [schemeId, parts] of variants) for (const [page, part] of parts) {
      if (part.hiddenComponentIds?.some(id => controls.hiddenOwner(schemes.get(schemeId)!, id) !== page)) invalid('隐藏控件不属于页面 ' + page + '。');
    }
    for (const scheme of schemes.values()) assertRemaining(scheme.hiddenComponentIds?.some(id => controls.hiddenOwner(scheme, id) !== undefined) ?? false);
  }
  return project;
}
