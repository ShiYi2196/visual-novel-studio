import { z } from 'zod';
import { packageGraphKey, packagePageGraphs } from './content-package-page-graphs';
import { packageIdSchema } from './extension-state';
import { assetSchema, blueprintGraphSchema, characterSchema, parameterSetSchema, projectSchema, uiPrefabSchema, variableSchema, type Project, type Variable } from './model';
import { builtinParameterSets, parameterSets, storyParametersId } from './parameter-sets';
import { graphResourceKey, isTimelineResource, projectGraphs } from './project-resources';
import { customUiAnimationPresetSchema } from './ui-animation-preset-schema';
import { joinUiPageDocuments, splitUiPageDocuments, uiPageAssetDocumentSchema, type UiPageAssetOrder } from './ui-page-asset-document';
import { uiPageContentKey, uiPages } from './ui-pages';
import { editorPageLimit, editorPageSchema } from './editor-page-schema';
import { gameRuntimeDisplayName, gameRuntimeSchema } from './game-runtime-schema';
import { dataTableSchema } from './data-table-schema';

const identity = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);
const folderSchema = projectSchema.shape.contentBrowser.unwrap().shape.folders.removeDefault().element;
const header = z.strictObject({ kind: z.literal('vns-resource'), version: z.literal(1), key: z.string().min(1).max(192) });
const resource = <Kind extends string, Data extends z.ZodType>(type: Kind, data: Data) => header.extend({ type: z.literal(type), data });

export const resourceAssetDocumentSchema = z.discriminatedUnion('type', [
  resource('uiPage', uiPageAssetDocumentSchema),
  resource('parameterSet', z.strictObject({ set: parameterSetSchema, stored: z.boolean(), variables: z.array(variableSchema) })),
  resource('character', characterSchema),
  resource('dataTable', dataTableSchema),
  resource('blueprint', blueprintGraphSchema),
  resource('component', blueprintGraphSchema),
  resource('timeline', blueprintGraphSchema),
  resource('prefab', uiPrefabSchema),
  resource('animationPreset', customUiAnimationPresetSchema),
  resource('editorPage', editorPageSchema),
  resource('gameRuntime', gameRuntimeSchema),
  resource('folder', folderSchema),
  resource('asset', assetSchema),
  resource('packageGraph', z.strictObject({ packageId: packageIdSchema, graph: blueprintGraphSchema })),
]);

export type ResourceAssetDocument = z.infer<typeof resourceAssetDocumentSchema>;
export type ResourceAssetType = ResourceAssetDocument['type'];
type ResourceAssetData = { [Type in ResourceAssetType]: Extract<ResourceAssetDocument, { type: Type }>['data'] };
export type ResourceAssetDescriptor = { document: ResourceAssetDocument; name: string; folderId?: string };

const envelope = <Type extends ResourceAssetType>(type: Type, key: string, data: Extract<ResourceAssetDocument, { type: Type }>['data']) =>
  ({ kind: 'vns-resource', version: 1, key, type, data } as Extract<ResourceAssetDocument, { type: Type }>);
const collection = z.array(header.shape.key);
export const resourceAssetOrderSchema = z.strictObject({
  blueprints: collection.max(256), timelinePresets: collection.max(256).optional(), characters: collection,
  parameterSets: collection.max(128).optional(), variables: z.array(z.tuple([identity, z.number().int().nonnegative()])),
  prefabs: collection.max(256).optional(), animationPresets: collection.max(256).optional(), folders: collection.max(512).optional(),
  editorPages: collection.max(editorPageLimit).optional(),
  dataTables: collection.max(256).optional(),
  gameRuntime: header.shape.key.optional(),
});
export type ResourceAssetOrder = z.infer<typeof resourceAssetOrderSchema>;

const builtinSets = new Map(builtinParameterSets.map(set => [set.id, set]));
const parameterOwner = (ids: Pick<ReadonlySet<string>, 'has'>, variable: Variable) => variable.parameterSetId && ids.has(variable.parameterSetId) ? variable.parameterSetId : storyParametersId;
const graphType = (graph: Project['blueprints'][number]) => isTimelineResource(graph) ? 'timeline' : graph.componentDefinition ? 'component' : 'blueprint';

export function resourceAssetDocumentKey(document: ResourceAssetDocument): string {
  switch (document.type) {
    case 'uiPage': return uiPageContentKey(document.data.pageId);
    case 'parameterSet': return `parameterSet:${document.data.set.id}`;
    case 'blueprint': case 'component': case 'timeline': return graphResourceKey(document.data);
    case 'packageGraph': return packageGraphKey(document.data.packageId, document.data.graph.id);
    default: return `${document.type}:${document.data.id}`;
  }
}

export function parseResourceAssetDocument(input: unknown): ResourceAssetDocument {
  if (input && typeof input === 'object' && 'kind' in input && input.kind === 'vns-ui-blueprint' && 'version' in input && input.version === 1 && 'pageId' in input && typeof input.pageId === 'string') {
    const { kind: _kind, version: _version, ...data } = input;
    return parseResourceAssetDocument({ kind: 'vns-resource', version: 1, key: uiPageContentKey(input.pageId), type: 'uiPage', data });
  }
  const check = resourceAssetDocumentSchema.safeParse(input);
  if (!check.success) {
    const issue = check.error.issues[0];
    throw new Error(`资源文档结构无效（${issue.path.join('.')}）：${issue.message}`);
  }
  const document = input as ResourceAssetDocument;
  const graph = document.type === 'blueprint' || document.type === 'component' || document.type === 'timeline';
  if (document.key !== resourceAssetDocumentKey(document) || graph && graphType(document.data) !== document.type) throw new Error('资源文档类型或稳定标识与索引不一致。');
  return document;
}

export function splitResourceAssetDocuments(source: Project) {
  const { project: shared, pages, order: pageOrder } = splitUiPageDocuments(source, true);
  const project = { ...shared, ui: { ...shared.ui }, ...(shared.contentBrowser ? { contentBrowser: { ...shared.contentBrowser } } : {}) };
  const entries = new Map<string, ResourceAssetDescriptor>();
  const add = (document: ResourceAssetDocument, name: string) => {
    if (entries.has(document.key)) throw new Error(`资源标识「${document.key}」重复。`);
    const folderId = document.type === 'folder' ? document.data.parentId : source.contentBrowser?.assignments[document.key];
    entries.set(document.key, { name, document, ...(folderId ? { folderId } : {}) });
    return document.key;
  };
  const names = new Map(uiPages(source).map(page => [page.id, page.name]));
  for (const page of pages) add(envelope('uiPage', uiPageContentKey(page.pageId), page), names.get(page.pageId) ?? page.pageId);
  const graphs = (values: Project['blueprints']) => values.map(graph => add(envelope(graphType(graph), graphResourceKey(graph), graph), graph.name));
  const settings = parameterSets(source), storedSets = new Set(source.parameterSets?.map(set => set.id));
  const variablesBySet = new Map(settings.map(set => [set.id, [] as Variable[]]));
  const vars = source.variables.map(variable => {
    const id = parameterOwner(variablesBySet, variable), group = variablesBySet.get(id)!;
    const offset = group.length;
    group.push(variable);
    return [id, offset] as [string, number];
  });
  if (storedSets.size !== (source.parameterSets?.length ?? 0)) throw new Error('参数集标识重复。');
  for (const set of settings) add(envelope('parameterSet', `parameterSet:${set.id}`, { set, stored: storedSets.has(set.id), variables: variablesBySet.get(set.id)! }), set.name);
  const order: ResourceAssetOrder = {
    blueprints: graphs(shared.blueprints),
    characters: source.characters.map(character => add(envelope('character', `character:${character.id}`, character), character.name)),
    variables: vars,
  };
  project.blueprints = [];
  project.characters = [];
  project.variables = [];
  if (source.dataTables !== undefined) {
    order.dataTables = source.dataTables.map(table => add(envelope('dataTable', 'dataTable:' + table.id, table), table.name));
    project.dataTables = [];
  }
  if (shared.timelinePresets !== undefined) { order.timelinePresets = graphs(shared.timelinePresets); project.timelinePresets = []; }
  if (source.parameterSets !== undefined) { order.parameterSets = source.parameterSets.map(set => `parameterSet:${set.id}`); project.parameterSets = []; }
  if (source.ui.prefabs !== undefined) {
    order.prefabs = source.ui.prefabs.map(prefab => add(envelope('prefab', `prefab:${prefab.id}`, prefab), prefab.name));
    project.ui.prefabs = [];
  }
  if (source.ui.animationPresets !== undefined) {
    order.animationPresets = source.ui.animationPresets.map(preset => add(envelope('animationPreset', `animationPreset:${preset.id}`, preset), preset.name));
    project.ui.animationPresets = [];
  }
  if (source.editorPages !== undefined) {
    order.editorPages = source.editorPages.map(page => add(envelope('editorPage', `editorPage:${page.id}`, page), page.name));
    project.editorPages = [];
  }
  if (source.gameRuntime) {
    order.gameRuntime = add(envelope('gameRuntime', `gameRuntime:${source.gameRuntime.id}`, source.gameRuntime), gameRuntimeDisplayName(source.gameRuntime));
    delete project.gameRuntime;
  }
  if (project.contentBrowser) {
    order.folders = project.contentBrowser.folders.map(folder => add(envelope('folder', `folder:${folder.id}`, folder), folder.name));
    project.contentBrowser.folders = [];
  }
  return { project, entries, order, pageOrder };
}

export function projectResourceDocument(project: Project, key: string): ResourceAssetDescriptor | undefined {
  if (key.startsWith('asset:')) {
    const asset = project.assets.find(item => `asset:${item.id}` === key);
    return asset ? { name: asset.name, document: envelope('asset', key, asset), folderId: project.contentBrowser?.assignments[key] } : undefined;
  }
  if (key.startsWith('package-graph:')) {
    const [, packageId, graphId, extra] = key.split(':');
    const extension = extra === undefined ? project.extensions?.installed.find(entry => entry.id === packageId) : undefined;
    const preview = extension ? packagePageGraphs(extension).get(graphId) : undefined;
    return preview ? { name: preview.graph.name, document: envelope('packageGraph', key, { packageId, graph: preview.graph }) } : undefined;
  }
  const descriptor = splitResourceAssetDocuments(project).entries.get(key);
  if (descriptor) return descriptor;
  if (key.startsWith('blueprint:') || key.startsWith('timeline:')) return resourceGraphDocument(project, key);
}

function resourceGraphDocument(project: Project, key: string): ResourceAssetDescriptor | undefined {
  const graph = projectGraphs(project).find(item => graphResourceKey(item) === key);
  return graph ? { name: graph.name, document: envelope(graphType(graph), key, graph) } : undefined;
}

export function resourceAssetDocumentOwner(entries: ReadonlyMap<string, ResourceAssetDescriptor>, key: string) {
  for (const item of entries.values()) {
    if (item.document.type !== 'uiPage') continue;
    const page = item.document.data;
    if (page.blueprints?.some(graph => graphResourceKey(graph) === key) || page.timelinePresets?.some(graph => graphResourceKey(graph) === key) || page.animations?.some(clip => `animation:${clip.id}` === key)) return item;
  }
}

const emptyCollection = z.array(z.never());
const shellSchema = z.object({
  blueprints: emptyCollection, timelinePresets: emptyCollection.optional(), characters: emptyCollection, variables: emptyCollection,
  parameterSets: emptyCollection.optional(), ui: z.object({ prefabs: emptyCollection.optional(), animationPresets: emptyCollection.optional() }),
  editorPages: emptyCollection.optional(),
  dataTables: emptyCollection.optional(),
  gameRuntime: z.never().optional(),
  contentBrowser: z.object({ folders: emptyCollection }).optional(),
});

export function joinResourceAssetDocuments(input: { project: unknown; documents: readonly unknown[]; order: unknown; pageOrder: UiPageAssetOrder }): Project {
  const order = resourceAssetOrderSchema.parse(input.order);
  shellSchema.parse(input.project);
  const shared = input.project as Project, project = { ...shared, ui: { ...shared.ui } };
  const docs = new Map<string, ResourceAssetDocument>();
  for (const raw of input.documents) {
    const document = parseResourceAssetDocument(raw);
    if (docs.has(document.key)) throw new Error(`工程索引包含重复资源「${document.key}」。`);
    docs.set(document.key, document);
  }
  const take = <Type extends ResourceAssetType>(key: string, ...types: Type[]): ResourceAssetData[Type] => {
    const matched = docs.get(key);
    if (!matched || !types.some(type => type === matched.type)) throw new Error(`工程索引中缺少资源「${key}」，或资源类型不匹配。`);
    docs.delete(key);
    return matched.data as ResourceAssetData[Type];
  };
  const optional = <Value>(keys: string[] | undefined, remaining: unknown[] | undefined, label: string, get: (key: string) => Value) => {
    if ((keys === undefined) !== (remaining === undefined)) throw new Error(`${label}的正文与顺序索引不一致。`);
    return keys?.map(get);
  };
  project.blueprints = order.blueprints.map(key => take(key, 'blueprint', 'component', 'timeline'));
  if (shared.timelinePresets !== undefined || order.timelinePresets !== undefined) project.timelinePresets = optional(order.timelinePresets, shared.timelinePresets, '时间轴', key => take(key, 'blueprint', 'component', 'timeline'));
  project.characters = order.characters.map(key => take(key, 'character'));
  if (shared.dataTables !== undefined || order.dataTables !== undefined) project.dataTables = optional(order.dataTables, shared.dataTables, '数据表', key => take(key, 'dataTable'));
  const groups = new Map<string, Extract<ResourceAssetDocument, { type: 'parameterSet' }>['data']>();
  for (const document of docs.values()) if (document.type === 'parameterSet') groups.set(document.data.set.id, document.data);
  const stored = optional(order.parameterSets, shared.parameterSets, '参数集', key => {
    const data = take(key, 'parameterSet');
    if (!data.stored) throw new Error('内置参数集的保存状态与索引不一致。');
    return data.set;
  });
  if (stored !== undefined) project.parameterSets = stored;
  for (const [id, builtin] of builtinSets) {
    if (!groups.has(id)) throw new Error(`缺少内置参数集「${builtin.name}」。`);
    const key = `parameterSet:${id}`;
    if (!docs.has(key)) continue;
    const data = take(key, 'parameterSet');
    if (data.stored || data.set.name !== builtin.name || data.set.kind !== builtin.kind || data.set.description !== builtin.description || data.set.defaults !== undefined) throw new Error('内置参数集的默认定义与索引不一致。');
  }
  const next = new Map<string, number>();
  project.variables = order.variables.map(([id, offset]) => {
    const variable = groups.get(id)?.variables[offset];
    if (!variable || offset !== (next.get(id) ?? 0) || parameterOwner(groups, variable) !== id) throw new Error('参数集成员与顺序索引不一致。');
    next.set(id, offset + 1);
    return variable;
  });
  if ([...groups].some(([id, group]) => (next.get(id) ?? 0) !== group.variables.length)) throw new Error('存在未列入顺序索引的参数。');
  if (shared.ui.prefabs !== undefined || order.prefabs !== undefined) project.ui.prefabs = optional(order.prefabs, shared.ui.prefabs, '预制体', key => take(key, 'prefab'));
  if (shared.ui.animationPresets !== undefined || order.animationPresets !== undefined) project.ui.animationPresets = optional(order.animationPresets, shared.ui.animationPresets, '界面动画预设', key => take(key, 'animationPreset'));
  if (shared.editorPages !== undefined || order.editorPages !== undefined) project.editorPages = optional(order.editorPages, shared.editorPages, '编辑页', key => take(key, 'editorPage'));
  if (order.gameRuntime !== undefined) project.gameRuntime = take(order.gameRuntime, 'gameRuntime');
  const folders = optional(order.folders, shared.contentBrowser?.folders, '资源文件夹', key => take(key, 'folder'));
  if (shared.contentBrowser && folders) project.contentBrowser = { ...shared.contentBrowser, folders };
  const pages = [];
  for (const document of docs.values()) if (document.type === 'uiPage') pages.push(take(document.key, 'uiPage'));
  if (docs.size) throw new Error('存在未列入工程索引的资源正文。');
  return joinUiPageDocuments({ project, pages, order: input.pageOrder });
}
