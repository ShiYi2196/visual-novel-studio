import { z } from 'zod';
import { assetSchema, blueprintGraphSchema, blueprintVariableSchema, customUiPageSchema, flowStyleSchema, maxBlueprintInputs, maxBlueprintOutputs, uiAnimationClipSchema, uiComponentSchema, uiPageInterfaceSchema, uiPageInterfaceVersion, uiPageParameterSchema, uiPageSettingsSchema, uiPrefabSchema, uiPrefabInstanceSchema } from './model';
import { builtinUiPages, type BuiltinUiPage } from './ui-page-catalog';
import { extensionThemeAssetKinds, extensionThemeSlots, matchesThemeAsset, validThemeNumber } from './extension-theme';
import { gamePresetSchema } from './game-preset-schema';
import { customUiAnimationPresetSchema } from './ui-animation-preset-schema';
import { uiClickPlanSchema } from './ui-interaction-stack-schema';

const safeKey = (key: string) => !['__proto__', 'prototype', 'constructor'].includes(key);
export const packageIdSchema = z.string().max(80).regex(/^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/).refine(safeKey);
/** Names a resource inside one package. Assets and blueprints use the identity they have in the package's project. */
export const localExtensionId = z.string().max(64).regex(/^[a-z][a-z0-9_]*$/).refine(safeKey);
const projectId = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/).refine(safeKey);
export const extensionVersionSchema = z.string().regex(/^(?:0|[1-9]\d{0,7})(?:\.(?:0|[1-9]\d{0,7})){2}$/);
const version = extensionVersionSchema;
const name = z.string().trim().min(1).max(120);
const license = z.string().trim().min(1).max(2000);
export const extensionOriginSchema = z.strictObject({ id: packageIdSchema, name, version, author: name, license });
export type ExtensionOrigin = z.infer<typeof extensionOriginSchema>;
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const dependency = z.strictObject({ id: packageIdSchema, version });
export const extensionBindingTypes = ['number', 'boolean', 'string', 'image', 'audio', 'video'] as const;
/** A variable of the package's project that the adopting work supplies from its own. */
const binding = z.strictObject({ id: projectId, name, type: z.enum(extensionBindingTypes), access: z.enum(['read', 'readWrite']) });
export type ExtensionBinding = z.infer<typeof binding>;

/** Pages an author lays out. The legacy chapter layout is edited as a timeline instead. */
export const extensionPageSlots = (Object.keys(builtinUiPages) as BuiltinUiPage[]).filter(page => builtinUiPages[page].group !== 'legacy');
export type ExtensionPageSlot = BuiltinUiPage;
const slot = z.enum(extensionPageSlots as [BuiltinUiPage, ...BuiltinUiPage[]]);
const themeSlot = z.enum(extensionThemeSlots);
const provided = z.discriminatedUnion('kind', [
  // `scheme` picks one of the package project's interface schemes, so a package can offer several pages for one slot.
  z.strictObject({ kind: z.literal('page'), id: localExtensionId, name, slot, scheme: projectId.optional() }),
  z.strictObject({ kind: z.literal('blueprint'), id: projectId, name }),
  z.strictObject({ kind: z.literal('component'), id: projectId, name }),
  z.strictObject({ kind: z.literal('prefab'), id: projectId, name }),
  z.strictObject({ kind: z.literal('flowStyle'), id: projectId, name }),
  z.strictObject({ kind: z.literal('animationPreset'), id: projectId, name }),
  z.strictObject({ kind: z.literal('clickPlan'), id: projectId, name }),
  z.strictObject({ kind: z.literal('gamePreset'), id: projectId, name }),
  z.strictObject({ kind: z.literal('theme'), id: localExtensionId, name, slot: themeSlot }),
]);
export type ExtensionProvided = z.infer<typeof provided>;

export const extensionMediaTypes = ['png', 'jpg', 'jpeg', 'webp', 'avif', 'ogg', 'opus', 'wav', 'mp3', 'flac', 'webm', 'mp4', 'ogv', 'ttf', 'otf', 'json', 'atlas'] as const;
const mediaType = new RegExp('\\.(?:' + extensionMediaTypes.join('|') + ')$');
const unsafePathCharacter = /[<>:"\\|?*]/;
const hasControlCharacter = (text: string) => [...text].some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127);
/** A file inside the package folder, named the way the package's project names it. */
export function packagePathProblem(value: string): string | undefined {
  const parts = value.split('/');
  const safePart = (part: string) => part.length > 0 && part.length <= 120 && part !== '.' && part !== '..' && !unsafePathCharacter.test(part) && !hasControlCharacter(part)
    && !/[. ]$/.test(part) && !/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(part);
  if (!value || value.length > 240 || parts.length > 12 || !parts.every(safePart)) return '素材必须使用包内相对路径，不能使用绝对路径、链接或上级目录。';
  if (!mediaType.test(value)) return '扩展只能携带图片、音频、视频、字体和骨骼动画文件，文件后缀请使用小写。';
}
const packagePath = z.string().superRefine((value, context) => {
  const problem = packagePathProblem(value);
  if (problem) context.addIssue({ code: 'custom', message: problem });
});

/**
 * A package is this manifest beside an ordinary project file. `provides` names
 * what an author can add from it; whatever those items use comes with them.
 */
export const extensionManifestSchema = z.strictObject({
  format: z.literal('vns-extension'), formatVersion: z.literal(2), id: packageIdSchema, name, version,
  author: name, license, description: z.string().trim().max(2000), dependencies: z.array(dependency).max(32),
  bindings: z.array(binding).max(64), provides: z.array(provided).min(1).max(128).refine(items => {
    const slots = items.flatMap(item => item.kind === 'theme' ? [item.slot] : []);
    return slots.length === new Set(slots).size;
  }, '清单中同一种主题项只能提供一次。'),
  /** SHA-256 of the package's `project.vns.json`, so one version always means the same content. */
  project: digest,
  /** Every asset file the provided content needs, with its SHA-256. */
  files: z.array(z.strictObject({ path: packagePath, sha256: digest })).max(4096),
});
export type ExtensionManifest = z.infer<typeof extensionManifestSchema>;
/** Recorded for packages added by the first format, which had no project file to identify. */
export const unknownPackageContent = '0'.repeat(64);

const components = z.array(z.lazy(() => uiComponentSchema)).max(4096);
const settings = z.lazy(() => uiPageSettingsSchema);
/**
 * What a page does, kept with it: its own event graphs, the page variables those
 * use and its animations. A package and its records write the scheme these
 * belong to as the base interface; adopting gives them the adopting scheme.
 */
const logic = z.strictObject({
  graphs: z.array(z.lazy(() => blueprintGraphSchema)).max(256),
  variables: z.array(z.lazy(() => blueprintVariableSchema)).max(128),
  animations: z.array(z.lazy(() => uiAnimationClipSchema)).max(256),
});
export type ExtensionPageLogic = z.infer<typeof logic>;
const storedInterface = z.lazy(() => {
  const port = uiPageParameterSchema.strict();
  return uiPageInterfaceSchema.extend({ inputs: z.array(port).max(maxBlueprintInputs), outputs: z.array(port).max(maxBlueprintOutputs) }).strict()
    .refine(value => value.version === uiPageInterfaceVersion && value.recovery === undefined, '扩展记录含有未知版本的页面接口或未处理的恢复数据。');
});
const prefabInstances = z.array(z.lazy(() => uiPrefabInstanceSchema)).max(1024);
const page = z.strictObject({ components, settings, logic: logic.optional(), pageInterface: storedInterface.optional(), prefabInstances: prefabInstances.optional() });
export type ExtensionPageContent = z.infer<typeof page>;
export const extensionGamePageSchema = z.strictObject({ page: z.lazy(() => customUiPageSchema), logic: logic.optional(), pageInterface: storedInterface.optional(), prefabInstances: prefabInstances.optional() });
export type ExtensionGamePage = z.infer<typeof extensionGamePageSchema>;
const entry = { id: localExtensionId, name, projectId, baselineVersion: version, attribution: z.strictObject({ name, author: name, license }).optional(), sources: z.array(extensionOriginSchema).max(512).optional() };
const themeSetting = z.strictObject({ assetId: projectId.optional(), value: z.number().nonnegative().optional() });
const storedFlowStyle = z.lazy(() => {
  const skin = flowStyleSchema.shape.skin.unwrap(), style = flowStyleSchema.shape.style.unwrap();
  return flowStyleSchema.extend({
    skin: skin.extend({ borders: skin.shape.borders.unwrap().strict().optional(), brightness: skin.shape.brightness.unwrap().strict().optional() }).strict().optional(),
    style: style.extend({ captionParts: z.array(style.shape.captionParts.unwrap().element.strict()).max(8).optional() }).strict().optional(),
  }).strict();
});
const managedResource = z.discriminatedUnion('kind', [
  // `local` keeps the author's edits to a page that is not in use at the moment.
  z.strictObject({ ...entry, kind: z.literal('page'), slot, baseline: page, local: page.optional() }),
  z.strictObject({ ...entry, kind: z.literal('blueprint'), baseline: z.lazy(() => blueprintGraphSchema) }),
  z.strictObject({ ...entry, kind: z.literal('prefab'), baseline: z.lazy(() => uiPrefabSchema) }),
  z.strictObject({ ...entry, kind: z.literal('asset'), baseline: z.lazy(() => assetSchema) }),
  z.strictObject({ ...entry, kind: z.literal('theme'), slot: themeSlot, baseline: themeSetting, local: themeSetting.optional(), previous: themeSetting.optional() }),
  z.strictObject({ ...entry, kind: z.literal('flowStyle'), baseline: storedFlowStyle }),
  z.strictObject({ ...entry, kind: z.literal('animationPreset'), baseline: customUiAnimationPresetSchema }),
  z.strictObject({ ...entry, kind: z.literal('clickPlan'), baseline: uiClickPlanSchema }),
  z.strictObject({ ...entry, kind: z.literal('gamePreset'), baseline: gamePresetSchema }),
  z.strictObject({ ...entry, kind: z.literal('gamePage'), baseline: extensionGamePageSchema }),
]);
export type ManagedExtensionResource = z.infer<typeof managedResource>;

const bindingMap = z.record(projectId, projectId).refine(value => Object.keys(value).length <= 64);
export const extensionCommandSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('install'), packageId: packageIdSchema, bindings: bindingMap.optional(), useIncoming: z.array(localExtensionId).max(4096).optional() }),
  z.strictObject({ kind: z.literal('adopt'), packageId: packageIdSchema, resourceId: localExtensionId }),
  z.strictObject({ kind: z.literal('restore'), packageId: packageIdSchema, resourceId: localExtensionId }),
  z.strictObject({ kind: z.literal('adopt-bundle'), packageId: packageIdSchema, schemeId: projectId, resourceIds: z.array(localExtensionId).min(1).max(4096) }),
  z.strictObject({ kind: z.literal('remove'), packageId: packageIdSchema }),
  z.strictObject({ kind: z.literal('detach'), packageId: packageIdSchema }),
]);
export type ExtensionCommand = z.infer<typeof extensionCommandSchema>;

const installed = z.strictObject({
  id: packageIdSchema, name, version, manifest: extensionManifestSchema, bindings: bindingMap,
  development: z.strictObject({ fingerprint: digest, release: extensionManifestSchema }).optional(),
  // The work's parameter for each game value the content reads. `added` are the ones adding this extension created; removing it takes them away again.
  gameData: z.strictObject({ parameters: bindingMap, added: z.array(projectId).max(64) }).optional(),
  idMap: z.record(z.string().min(1).max(256).refine(safeKey), projectId), resources: z.array(managedResource).max(4096),
});
export type InstalledExtension = z.infer<typeof installed>;
const positions = z.array(z.number().int().nonnegative()).max(4096);
const adoption = z.strictObject({
  packageId: packageIdSchema, resourceId: localExtensionId, schemeId: projectId, slot,
  interfaceChanges: z.strictObject({ inputs: z.array(projectId).max(128), outputs: z.array(projectId).max(32), dialogActions: z.literal(true).optional(), created: z.boolean().optional() }).optional(),
  // What the scheme itself held for this page, and for a derived scheme what it showed with inheritance applied.
  previous: z.strictObject({ components, positions, maskedIds: z.array(projectId).max(4096), settings: settings.optional(), effective: page.optional(), prefabInstances: prefabInstances.optional(),
    // The scheme's own logic for the page exactly as it was, with where its graphs and animations sat among the work's.
    logic: logic.extend({ graphPositions: positions, animationPositions: positions }).optional() }),
});
export type ExtensionAdoption = z.infer<typeof adoption>;
export const extensionCreditSchema = z.strictObject({ ...extensionOriginSchema.shape, resourceIds: z.array(projectId).max(8192),
  pages: z.array(z.strictObject({ schemeId: projectId, slot })).max(128).optional(), themes: z.array(themeSlot).max(extensionThemeSlots.length).optional() });
export type ExtensionCredit = z.infer<typeof extensionCreditSchema>;
/** A page's logic names the page it runs on, and one scheme throughout. */
const logicBelongs = (held: Pick<ExtensionPageLogic, 'graphs' | 'animations'> | undefined, page: string, scheme: string) => !held
  || held.graphs.every(graph => graph.uiPageId === 'ui:' + page && graph.uiInstanceId === scheme) && held.animations.every(clip => clip.pageId === 'ui:' + page && (clip.uiInstanceId ?? 'base') === scheme);
export const projectExtensionsSchema = z.strictObject({
  formatVersion: z.literal(2), installed: z.array(installed).max(128), adoptions: z.array(adoption).max(128), credits: z.array(extensionCreditSchema).max(512).optional(),
}).superRefine((state, context) => {
  const issue = (message: string) => context.addIssue({ code: 'custom', message });
  const unique = (ids: string[]) => new Set(ids).size === ids.length;
  if (!unique(state.installed.map(item => item.id)) || !unique(state.adoptions.map(item => `${item.schemeId}:${item.slot}`))) issue('扩展或页面采用记录重复。');
  const mapped = state.installed.flatMap(item => Object.values(item.idMap));
  if (!unique(mapped)) issue('扩展来源的项目标识重复。');
  const activeThemes = state.installed.flatMap(item => item.resources.flatMap(resource => resource.kind === 'theme' && resource.previous !== undefined ? [resource.slot] : []));
  if (!unique(activeThemes)) issue('同一种基础主题项不能同时采用两次。');
  for (const item of state.installed) {
    if (item.development && item.development.release.id !== item.id) issue('开发包的发行来源与扩展编号不一致。');
    if (item.id !== item.manifest.id || item.version !== item.manifest.version || item.name !== item.manifest.name || !unique(item.resources.map(resource => resource.id))) issue('扩展版本与资源记录不一致。');
    if (item.gameData && (!unique(item.gameData.added) || item.gameData.added.some(id => !Object.values(item.gameData!.parameters).includes(id)))) issue('扩展读取的游戏数据记录不一致。');
    for (const offered of item.manifest.provides) {
      const held = item.resources.find(resource => resource.id === offered.id);
      const componentGraph = offered.kind === 'component' && held?.kind === 'blueprint' && !!held.baseline.componentDefinition;
      if (!componentGraph && (held?.kind !== offered.kind || held.kind === 'theme' && offered.kind === 'theme' && held.slot !== offered.slot)) issue('扩展提供的内容缺少对应的资源记录。');
      if (offered.kind === 'clickPlan' && held?.kind === 'clickPlan' && held.baseline.reusable !== true) issue('扩展清单只能直接提供可重复使用的点击步骤预设。');
    }
    for (const resource of item.resources) {
      const presetPageId = resource.kind === 'gamePreset' ? resource.baseline.pageId : undefined;
      const consistent = resource.kind === 'theme' ? item.manifest.provides.some(offered => offered.kind === 'theme' && offered.id === resource.id && offered.slot === resource.slot)
        && [resource.baseline, resource.local, resource.previous].every(setting => !setting || validThemeNumber(resource.slot, setting.value) && (!!extensionThemeAssetKinds[resource.slot] || setting.assetId === undefined))
        && (!extensionThemeAssetKinds[resource.slot] || item.resources.some(asset => asset.kind === 'asset' && asset.projectId === resource.baseline.assetId && matchesThemeAsset(resource.slot, asset.baseline)))
        : resource.kind === 'page' ? [resource.baseline, resource.local].every(content => !content || (resource.slot === 'say' || content.settings.stageViewport === undefined) && content.components.every(control => control.page === resource.slot) && logicBelongs(content.logic, resource.slot, 'base'))
        : resource.kind === 'gamePage' ? resource.baseline.page.id === resource.projectId && resource.baseline.page.components.every(control => control.page === 'custom')
          && (!resource.baseline.logic || resource.baseline.logic.graphs.every(graph => graph.uiPageId === resource.projectId) && resource.baseline.logic.animations.every(clip => clip.pageId === resource.projectId))
        : resource.kind === 'gamePreset' ? resource.baseline.id === resource.projectId && item.resources.some(held => held.kind === 'gamePage' && held.projectId === presetPageId)
        : resource.baseline.id === resource.projectId;
      if (item.idMap[resource.id] !== resource.projectId || !consistent) issue('扩展资源的来源标识或基准不一致。');
    }
  }
  for (const item of state.adoptions) {
    const { previous } = item, held = previous.logic;
    const owned = item.interfaceChanges, source = state.installed.find(entry => entry.id === item.packageId)?.resources.find(resource => resource.kind === 'page' && resource.id === item.resourceId);
    if (owned && (!unique([...owned.inputs, ...owned.outputs]) || source?.kind !== 'page' || (['inputs', 'outputs'] as const).some(direction => owned[direction].some(id => !(source.local ?? source.baseline).pageInterface?.[direction].some(parameter => parameter.id === id))))) issue('扩展页面新增接口的来源记录不一致。');
    if (owned?.dialogActions && (source?.kind !== 'page' || !(source.local ?? source.baseline).pageInterface?.dialogActions?.length)) issue('扩展页面弹窗动作的来源记录不一致。');
    if (item.slot !== 'say' && (previous.settings?.stageViewport !== undefined || previous.effective?.settings.stageViewport !== undefined)) issue('演出区域只能保存在对话页的还原记录。');
    if (previous.positions.length !== previous.components.length || [...previous.components, ...(previous.effective?.components ?? [])].some(control => control.page !== item.slot)
      || held && (held.graphPositions.length !== held.graphs.length || held.animationPositions.length !== held.animations.length || !logicBelongs(held, item.slot, item.schemeId))
      || !state.installed.find(source => source.id === item.packageId)?.resources.some(resource => resource.kind === 'page' && resource.id === item.resourceId && resource.slot === item.slot)) issue('扩展页面的还原记录不完整。');
  }
});
export type ProjectExtensions = z.infer<typeof projectExtensionsSchema>;

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => !!value && typeof value === 'object' && !Array.isArray(value);
const list = (value: unknown): Json[] => Array.isArray(value) ? value.filter(isObject) : [];

/**
 * Rewrites the records of the first extension format, which described pages by
 * a reduced control list and kept only a page's layout mode. Runs on the stored
 * project before it is validated; anything unexpected is left for validation to report.
 */
export function upgradeExtensionState<T>(source: T): T {
  if (!isObject(source) || !isObject(source.extensions) || source.extensions.formatVersion !== 1) return source;
  const state = source.extensions, ui = isObject(source.ui) ? source.ui : {};
  const pageSettings = (layout: unknown, rest?: unknown): Json | undefined => {
    const { layout: _current, ...kept } = isObject(rest) ? rest : {};
    const next = { ...kept, ...(layout === 'native' || layout === 'custom' ? { layout } : {}) };
    return Object.keys(next).length ? next : undefined;
  };
  const content = (controls: unknown, layout: unknown) => ({ components: controls, settings: pageSettings(layout) ?? {} });
  const installedRecords = list(state.installed).map(record => {
    const manifest = isObject(record.manifest) ? record.manifest : {};
    const sources = new Map(list(manifest.resources).map(resource => [resource.id, resource]));
    const { resources: _resources, ...described } = manifest;
    return { ...record,
      manifest: { ...described, formatVersion: 2, project: unknownPackageContent, files: [],
        provides: list(manifest.resources).flatMap(resource => resource.kind === 'page' ? [{ kind: 'page', id: resource.id, name: resource.name, slot: resource.slot }]
          : resource.kind === 'blueprint' ? [{ kind: 'blueprint', id: resource.id, name: resource.name }] : []) },
      resources: list(record.resources).map(resource => {
        const named: Json = { ...resource, name: sources.get(resource.id)?.name ?? resource.id };
        if (resource.kind === 'image') { const { sha256: _sha256, ...asset } = named; return { ...asset, kind: 'asset' }; }
        if (resource.kind !== 'page') return named;
        const { localPage, localLayout, ...kept } = named;
        return { ...kept, baseline: content(resource.baseline, 'custom'), ...(localPage ? { local: content(localPage, localLayout ?? 'custom') } : {}) };
      }) };
  });
  const adoptions = list(state.adoptions).map(record => {
    const previous = isObject(record.previous) ? record.previous : {};
    // The first format changed a page's layout mode only, so the owner's other page settings are as they were before.
    const owner = record.schemeId === 'base' ? ui : list(ui.instances).find(scheme => scheme.id === record.schemeId);
    const current = isObject(owner?.pages) ? owner.pages[String(record.slot)] : undefined;
    const { layout, effective, ...kept } = previous;
    const settings = pageSettings(layout, current);
    return { ...record, previous: { ...kept, ...(settings ? { settings } : {}),
      ...(isObject(effective) ? { effective: content(effective.components, effective.layout) } : {}) } };
  });
  return { ...source, extensions: { ...state, formatVersion: 2, installed: installedRecords, adoptions } };
}
