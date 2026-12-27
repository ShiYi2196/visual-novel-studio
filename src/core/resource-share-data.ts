import { z } from 'zod';
import { assetFiles, assetSchema, blueprintGraphSchema, blueprintVariableSchema, characterSchema, customUiPageSchema, effectDefinitionSchema, flowStyleSchema, parameterSetSchema, textPresetSchema, uiAnimationClipSchema, uiComponentSchema, uiInstanceSchema, uiPageInterfaceSchema, uiPageSettingsSchema, uiPrefabInstanceSchema, uiPrefabSchema, variableSchema, type Asset, type Project } from './model';
import { gamePresetSchema } from './game-preset-schema';
import { dataTableSchema } from './data-table-schema';
import { editorPageLibrarySchema } from './editor-page-schema';
import { gameRuntimeSchema } from './game-runtime-schema';
import { customUiAnimationPresetSchema } from './ui-animation-preset-schema';
import { uiClickPlanSchema } from './ui-interaction-stack-schema';
import { extensionOriginSchema, localExtensionId } from './extension-state';
import { builtinUiPages } from './ui-page-catalog';
import { gameAssetPolicy } from './game-asset-policy';
import { graphResourceKey } from './project-resources';
import { uiPageContentKey } from './ui-pages';
import type { ResourceShareData, ResourceShareItem, ResourceShareSummary } from './resource-share-types';

const pageAddress = z.string().refine(value => localExtensionId.safeParse(value).success || value.startsWith('ui:') && Object.hasOwn(builtinUiPages, value.slice(3)));
const systemSlot = z.string().refine(slot => Object.hasOwn(builtinUiPages, slot));
const records = <T extends z.ZodType>(element: T, max = 4096) => z.array(element).max(max).optional();
const portableAsset = assetSchema.omit({ externalFiles: true, externalPath: true, sourcePath: true }).strict();
const subsetUi = z.strictObject({
  components: records(uiComponentSchema), customPages: records(customUiPageSchema, 64), instances: records(uiInstanceSchema, 64),
  pages: z.record(systemSlot, uiPageSettingsSchema).optional(),
  systemPageNames: z.record(systemSlot, z.string().min(1).max(120)).optional(),
  pageInterfaces: z.record(pageAddress, uiPageInterfaceSchema).optional(), pageVariables: z.record(pageAddress, z.array(blueprintVariableSchema).max(128)).optional(),
  animations: records(uiAnimationClipSchema, 256), prefabInstances: records(uiPrefabInstanceSchema, 1024), prefabs: records(uiPrefabSchema, 1024),
  clickPlans: records(uiClickPlanSchema), flowStyles: records(flowStyleSchema, 128), animationPresets: records(customUiAnimationPresetSchema, 256),
});
const shareBodySchema = z.strictObject({
  assets: records(portableAsset), characters: records(characterSchema), variables: records(variableSchema), parameterSets: records(parameterSetSchema, 128),
  blueprints: records(blueprintGraphSchema, 256), timelinePresets: records(blueprintGraphSchema, 256), effects: records(effectDefinitionSchema),
  dataTables: records(dataTableSchema, 256),
  textPresets: records(textPresetSchema, 128), gamePresets: records(gamePresetSchema, 128), editorPages: editorPageLibrarySchema.optional(), gameRuntime: gameRuntimeSchema.optional(), ui: subsetUi.optional(),
});
export type ResourceShareBody = z.infer<typeof shareBodySchema>;
export type ResourceShareUi = NonNullable<ResourceShareBody['ui']>;
const folderSchema = z.strictObject({ id: localExtensionId, name: z.string().trim().min(1).max(80), parentId: localExtensionId.optional(), category: assetSchema.shape.category });
const item = z.strictObject({ key: z.string().min(1).max(200), name: z.string().max(1024), kind: z.string().min(1).max(50) });
export const resourceShareDataSchema = z.strictObject({
  format: z.literal('vns-resource-share'), version: z.literal(1), roots: z.array(z.string().min(1).max(200)).min(1).max(8192),
  entries: z.array(item).max(16384), body: shareBodySchema, missingAssets: z.array(z.strictObject({ id: localExtensionId, name: z.string().max(1024), kind: assetSchema.shape.kind })).max(4096),
  folders: z.array(folderSchema).max(512), assignments: z.record(z.string().max(200), localExtensionId),
  systemPages: z.array(z.string().refine(value => value.startsWith('ui:') && Object.hasOwn(builtinUiPages, value.slice(3)))).max(Object.keys(builtinUiPages).length),
  origins: z.array(z.strictObject({ origin: extensionOriginSchema, keys: z.array(z.string().max(200)).max(16384) })).max(512).optional(),
});

export const resourceShareSetKey = (id: string) => `parameterSet:${id}`;
export const normalizeResourceShareKey = (key: string) => key.replace(/^parameter-set:/, 'parameterSet:');
export function describeResourceShare(data: ResourceShareData): ResourceShareSummary {
  const roots = new Set(data.roots), missing = new Set(data.missingAssets.map(asset => asset.id));
  const assets = (data.body.assets ?? []).map(({ id, name, kind }) => ({ id, name, kind }));
  const source = [...data.entries, ...data.folders.map(folder => ({ key: 'folder:' + folder.id, kind: '文件夹', name: folder.name }))];
  const warnings: string[] = [];
  if (missing.size) warnings.push(`${missing.size} 项素材未附文件，请在导入时为每项指定对应素材。`);
  if (data.systemPages.length) warnings.push('资源包包含系统页面。导入这些页面会替换目标工程中对应的基础页面布局。');
  if (data.body.gameRuntime) warnings.push('资源包包含游戏运行时常驻对象及组件。目标作品已有的同类系统功能不会被覆盖；冲突时需要先在游戏运行时常驻对象中解除对应功能。');
  if (data.body.assets?.some(asset => asset.kind === 'script')) warnings.push('旧版脚本仅作为文件保留。请先将调用改为蓝图，才能试玩或导出。');
  return { items: source.filter(item => roots.has(item.key)), dependencies: data.entries.filter(item => !roots.has(item.key)), assets,
    missingAssets: data.missingAssets, systemPages: data.systemPages, warnings, problems: [] };
}

export function mapShareAssetFiles(asset: Asset, map: (file: string, index: number) => string): Asset {
  const { sourcePath: _source, externalPath: _external, externalFiles: _files, ...rest } = asset;
  const names = new Map(assetFiles(asset).map((file, index) => [file, map(file, index)]));
  return { ...rest, path: names.get(asset.path)!, ...(asset.spine && { spine: { ...asset.spine, atlasPath: names.get(asset.spine.atlasPath)!, pages: asset.spine.pages.map(page => ({ ...page, path: names.get(page.path)! })) } }) };
}

const imageSuffixes = new Set(['png', 'jpg', 'jpeg', 'webp', 'avif', 'gif', 'bmp']);
const suffixes: Readonly<Record<Exclude<Asset['kind'], 'spine'>, ReadonlySet<string>>> = {
  image: imageSuffixes, audio: new Set(['ogg', 'opus', 'wav', 'mp3', 'flac', 'm4a']), video: new Set(['webm', 'mp4', 'ogv']),
  font: new Set(['ttf', 'otf', 'ttc']), script: new Set(['rpy', 'py', 'pyd', 'dll']),
};

export function shareAssetSlot(asset: Asset, sourceFile: string, index: number) {
  const suffix = /\.([a-z0-9]{1,8})$/i.exec(sourceFile)?.[1].toLowerCase();
  if (!localExtensionId.safeParse(asset.id).success || !suffix) throw new Error(`素材「${asset.name}」的标识或文件后缀无效。`);
  const compatible = asset.kind !== 'spine' ? !asset.spine && suffixes[asset.kind].has(suffix)
    : !!asset.spine && (sourceFile === asset.path ? suffix === 'json' : sourceFile === asset.spine.atlasPath ? suffix === 'atlas' : imageSuffixes.has(suffix));
  if (!compatible) throw new Error(`素材「${asset.name}」的文件后缀与素材类型不符。`);
  const slot = `assets/share/${asset.id}/${index}.${suffix}`;
  const declared = asset.externalFiles?.[sourceFile] ?? (sourceFile === asset.path ? asset.externalPath : undefined);
  const policy = gameAssetPolicy(slot, [sourceFile, ...(declared ? [declared] : [])]);
  if (policy.problem || policy.code !== (asset.kind === 'script')) throw new Error(`素材「${asset.name}」：${policy.problem ?? '文件种类与本机代码后缀不一致，请按高级代码素材登记。'}`);
  return slot;
}

export function shareBodyItems(body: ResourceShareBody, systemPages: readonly string[]): ResourceShareItem[] {
  const simple = (items: readonly { id: string; name: string }[] | undefined, prefix: string, kind: string) => (items ?? []).map(item => ({ key: prefix + ':' + item.id, name: item.name, kind }));
  return [...(body.assets ?? []).map(asset => ({ key: 'asset:' + asset.id, name: asset.name, kind: asset.kind })),
    ...[...body.blueprints ?? [], ...body.timelinePresets ?? []].map(graph => ({ key: graphResourceKey(graph), name: graph.name, kind: graph.timeline || graph.timelineComponent ? '时间轴' : graph.componentDefinition ? '组件' : '蓝图' })),
    ...simple(body.characters, 'character', '角色'), ...simple(body.parameterSets, 'parameterSet', '参数集'), ...simple(body.ui?.customPages, 'ui-page', '界面'),
    ...simple(body.ui?.prefabs, 'prefab', '预制体'), ...simple(body.effects, 'effect', '演出效果'), ...simple(body.textPresets, 'textPreset', '文字预设'),
    ...simple(body.dataTables, 'dataTable', '数据表'),
    ...simple(body.gamePresets, 'gamePreset', '玩法预设'), ...simple(body.editorPages, 'editorPage', '编辑页'), ...simple(body.gameRuntime ? [body.gameRuntime] : [], 'gameRuntime', '游戏运行时常驻对象'), ...simple(body.ui?.clickPlans, 'clickPlan', '按钮步骤'), ...simple(body.ui?.animationPresets, 'animationPreset', '动画预设'),
    ...simple(body.ui?.flowStyles, 'flowStyle', '节点外观'), ...systemPages.map(id => ({ key: uiPageContentKey(id), name: builtinUiPages[id.slice(3) as keyof typeof builtinUiPages].name, kind: '系统界面' }))];
}

function unique<T>(values: readonly T[], label: string) {
  if (new Set(values).size !== values.length) throw new Error('资源包包含重复的' + label + '。');
}

export function parseResourceShareData(value: unknown): ResourceShareData {
  const parsed = resourceShareDataSchema.safeParse(value);
  if (!parsed.success) throw new Error(`资源包格式不受支持或内容无效（${parsed.error.issues[0].path.join('.')}）。`);
  const data = parsed.data;
  unique(data.roots, '根资源'); unique(data.systemPages, '系统页面'); unique(data.entries.map(item => item.key), '条目'); unique(data.folders.map(item => item.id), '文件夹');
  unique([...data.body.assets ?? [], ...data.missingAssets].map(asset => asset.id), '素材');
  const actual = [...shareBodyItems(data.body, data.systemPages).map(item => item.key), ...data.missingAssets.map(asset => 'asset:' + asset.id)];
  unique(actual, '资源标识');
  const known = new Set(actual);
  if (known.size !== data.entries.length || !data.entries.every(item => known.has(item.key))) throw new Error('资源清单与实际内容不一致。');
  const folders = new Map(data.folders.map(folder => [folder.id, folder]));
  for (const folder of data.folders) {
    const seen = new Set<string>([folder.id]); let parent = folder.parentId;
    while (parent) { if (seen.has(parent) || !folders.has(parent)) throw new Error('资源包的文件夹层级不完整。'); seen.add(parent); parent = folders.get(parent)?.parentId; }
  }
  if (data.roots.some(key => !known.has(key) && !(key.startsWith('folder:') && folders.has(key.slice(7)))) || Object.entries(data.assignments).some(([key, id]) => !known.has(key) || !folders.has(id))) throw new Error('资源包选择或归档位置不完整。');
  const address = new Set([...data.systemPages, ...(data.body.ui?.customPages ?? []).map(page => page.id)]);
  const system = (slot: string) => data.systemPages.includes('ui:' + slot);
  const ui = data.body.ui;
  if (Object.keys(ui?.pageInterfaces ?? {}).some(id => !address.has(id)) || Object.keys(ui?.pageVariables ?? {}).some(id => !address.has(id))
    || Object.keys(ui?.pages ?? {}).some(slot => !system(slot)) || Object.keys(ui?.systemPageNames ?? {}).some(slot => !system(slot)) || ui?.components?.some(component => !system(component.page))
    || ui?.instances?.some(scheme => scheme.components.some(component => !system(component.page)) || Object.keys(scheme.pages ?? {}).some(slot => !system(slot)))
    || ui?.animations?.some(clip => !address.has(clip.pageId)) || ui?.prefabInstances?.some(instance => !address.has(instance.pageId))) throw new Error('资源包包含未声明的页面内容。');
  const graphs = [...data.body.blueprints ?? [], ...data.body.timelinePresets ?? [], ...ui?.prefabs?.flatMap(prefab => prefab.graphs) ?? [], ...ui?.prefabInstances?.flatMap(instance => instance.baseline.graphs) ?? []];
  if (graphs.some(graph => graph.native)) throw new Error('资源包不能包含高级代码扩展的蓝图入口。');
  if (data.origins?.some(credit => credit.keys.some(key => !known.has(key)))) throw new Error('资源包来源记录指向未声明的资源。');
  for (const asset of data.body.assets ?? []) for (const [index, file] of assetFiles(asset).entries()) if (shareAssetSlot(asset, file, index) !== file) throw new Error('资源包中的素材路径不是受控的文件槽。');
  return data;
}

export function shareContextProject(body: ResourceShareBody): Pick<Project, 'variables' | 'gamePresets'> & { ui: NonNullable<ResourceShareBody['ui']>; blueprints: Project['blueprints']; timelinePresets: Project['blueprints'] } {
  return { ...body, ui: body.ui ?? {}, variables: body.variables ?? [], blueprints: body.blueprints ?? [], timelinePresets: body.timelinePresets ?? [] };
}
