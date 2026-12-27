import { projectSchema, type BlueprintGraph, type Project } from './model';
import { extensionCommandSchema, extensionManifestSchema, unknownPackageContent, type ExtensionAdoption, type ExtensionCommand, type ExtensionManifest, type ExtensionPageContent, type InstalledExtension, type ManagedExtensionResource, type ProjectExtensions } from './extension-state';
import { dropPageVariables, keepPageVariation, logicSummary, pageContent, pageName, protectOtherSchemes, rememberPage, restorePage, samePage, schemeName, setAdoptedPage, variationParent, visiblePage, type ManagedPage } from './extension-pages';
import { addPageContract, adoptedContract, keepPageContract, releasePageContract, replacePageContract, syncPageContract } from './extension-page-contract';
import { applyTheme, detachTheme, protectThemeFiles, themeModified } from './extension-theme-lifecycle';
import { checkFlowStyleUses, installFlowStyle, protectFlowStyleFiles } from './extension-flow-styles';
import { extensionThemeNames, writeThemeSetting } from './extension-theme';
import { packageContents, placePackage, selfContainedGamePage, selfContainedPage, type ExtensionSource } from './extension-package';
import { bindingTargetName, extensionBindingMatches, pageUsesParameter } from './extension-bindings';
import { sameProjectValue } from './project-history';
import { validateProject } from './validate';
import { blueprintUsages, type BlueprintUsage } from './blueprint-usages';
import { availableBlueprintName, blueprintCallName, blueprintNameError } from './blueprint-names';
import { applyTextScript } from './text-script';
import { projectGraphs, setProjectGraphs } from './project-resources';
import { pageAndBindingFormat, requireProjectFormat } from './project-format';
import { addGameDataParameter, gameDataEntry, gameDataParameter } from './game-data';
import { parameterUsages } from './parameter-usages';
import { parameterKindNames } from './parameter-sets';
import { collectReferences, gamePageShape, graphShape, projectIdentities, projectReferences, referenceContext, uiClickPlanShape, uiPrefabShape, type CollectedReference, type ReferenceShape } from './project-references';
import { clearExtensionCreditTarget, managedResourceOrigins, packageResourceOrigins, retainExtensionOrigins, type ExtensionCreditTargets } from './extension-provenance';
import { uiPrefabUses } from './ui-prefab';
import { gamePresetCalls } from './game-presets';
import { checkedExtensionAppearance } from './extension-bundle';
import { builtinUiAnimationPresets } from './ui-animation-presets';
import { assertRetainedInteractionContracts, retainedInteractionConsumers } from './extension-interaction-contracts';
import { editorPageLimit } from './editor-page-schema';

export { extensionCommandSchema, extensionManifestSchema };
export type { ExtensionCommand, ExtensionManifest, ExtensionSource, InstalledExtension, ProjectExtensions };
export interface ExtensionPlan { canApply: boolean; changed: boolean; impacts: string[]; problems: string[]; candidate?: Project }

export function compareExtensionVersions(first: string, second: string) {
  const right = second.split('.').map(Number);
  return first.split('.').map(Number).reduce((result, part, index) => result || part - right[index], 0);
}

/** A package written in the first format, which described its content in a reduced form of its own. */
export class OutdatedExtensionError extends Error {
  constructor() { super('这个扩展是用早期开发版制作的，其格式已不再读取。请用当前版本的「制作扩展」重新生成。'); this.name = 'OutdatedExtensionError'; }
}

export function parseExtensionManifest(input: unknown): ExtensionManifest {
  if (input && typeof input === 'object' && 'format' in input && input.format === 'vns-extension' && 'formatVersion' in input && input.formatVersion === 1) throw new OutdatedExtensionError();
  const result = extensionManifestSchema.safeParse(input);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new Error(`扩展清单不兼容或内容无效（${issue.path.join('.') || '清单'}）：${issue.message}`);
  }
  const manifest = result.data, problems: string[] = [];
  const unique = (ids: string[]) => new Set(ids).size === ids.length;
  if (!unique(manifest.dependencies.map(item => item.id)) || !unique(manifest.bindings.map(item => item.id))) problems.push('依赖或参数接口编号重复。');
  if (!unique(manifest.provides.map(item => item.id))) problems.push('清单提供的内容编号重复。');
  if (!unique(manifest.files.map(item => item.path.toLowerCase()))) problems.push('清单里的文件路径重复。');
  if (manifest.dependencies.some(dependency => dependency.id === manifest.id)) problems.push('扩展不能依赖自己。');
  if (manifest.project === unknownPackageContent) problems.push('清单缺少扩展工程的校验值。');
  if (problems.length) throw new Error(problems.join('；'));
  return manifest;
}

function identifierFactory(project: Project, packageId: string, map: Record<string, string>) {
  const used = new Set<string>([...Object.values(map), ...(project.extensions?.installed.flatMap(item => Object.values(item.idMap)) ?? [])]);
  const visit = (value: unknown) => {
    if (!value || typeof value !== 'object') return;
    if ('id' in value && typeof value.id === 'string') used.add(value.id);
    for (const child of Object.values(value)) visit(child);
  };
  visit(project);
  return (key: string) => {
    if (Object.hasOwn(map, key)) return map[key];
    let hash = 2166136261;
    for (const char of `${packageId}/${key}`) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619) >>> 0;
    const root = `ext_${hash.toString(36)}`;
    let id = root, index = 0;
    while (used.has(id)) id = `${root}_${++index}`;
    used.add(id); map[key] = id; return id;
  };
}

function adoptions(project: Project, packageId: string, resourceId: string) {
  return project.extensions?.adoptions.filter(item => item.packageId === packageId && item.resourceId === resourceId) ?? [];
}

function schemeExists(project: Project, id: string) {
  return id === 'base' || !!project.ui.instances?.some(scheme => scheme.id === id);
}

export function adoptedPage(project: Project, resource: ManagedPage, adoption: ExtensionAdoption, useProjectMetadata = true): ExtensionPageContent {
  const visible = visiblePage(project, adoption.schemeId, resource.slot), pageInterface = adoptedContract(project, resource, adoption, useProjectMetadata);
  return pageInterface ? { ...visible, pageInterface } : visible;
}

export function extensionResourceModified(project: Project, packageId: string, resourceId: string): boolean {
  const resource = project.extensions?.installed.find(entry => entry.id === packageId)?.resources.find(item => item.id === resourceId);
  if (!resource) return false;
  if (resource.kind === 'theme') return themeModified(project, resource);
  if (resource.kind === 'page') return !!resource.local && !samePage(resource.local, resource.baseline)
    || adoptions(project, packageId, resourceId).some(item => !schemeExists(project, item.schemeId) || !samePage(adoptedPage(project, resource, item, false), resource.baseline));
  const live = resource.kind === 'asset' ? project.assets.find(asset => asset.id === resource.projectId)
    : resource.kind === 'prefab' ? project.ui.prefabs?.find(prefab => prefab.id === resource.projectId)
    : resource.kind === 'gamePage' ? selfContainedGamePage(project, resource.projectId)
    : resource.kind === 'dataTable' ? project.dataTables?.find(table => table.id === resource.projectId)
    : resource.kind === 'gamePreset' ? project.gamePresets?.find(preset => preset.id === resource.projectId)
    : resource.kind === 'editorPage' ? project.editorPages?.find(page => page.id === resource.projectId)
    : resource.kind === 'animationPreset' ? project.ui.animationPresets?.find(preset => preset.id === resource.projectId)
    : resource.kind === 'clickPlan' ? project.ui.clickPlans?.find(plan => plan.id === resource.projectId)
    : resource.kind === 'flowStyle' ? project.ui.flowStyles?.find(style => style.id === resource.projectId) : projectGraphs(project).find(graph => graph.id === resource.projectId);
  return !sameProjectValue(live, resource.baseline);
}

function dependencies(manifests: ExtensionManifest[]) {
  const byId = new Map(manifests.map(item => [item.id, item])), done = new Set<string>();
  const walk = (item: ExtensionManifest, chain: string[]) => {
    if (chain.includes(item.id)) throw new Error(`扩展依赖循环：${[...chain, item.id].join(' → ')}。`);
    if (done.has(item.id)) return;
    const next = [...chain, item.id];
    for (const dependency of item.dependencies) {
      const target = byId.get(dependency.id);
      if (target?.version !== dependency.version) throw new Error(`依赖未满足：${next.join(' → ')} → ${dependency.id} v${dependency.version}${target ? `（项目中是 v${target.version}）` : '（尚未添加）'}。`);
      walk(target, next);
    }
    done.add(item.id);
  };
  for (const item of manifests) walk(item, []);
}

function checkGraphChanges(project: Project, before: Project, priorGraphs: ReadonlySet<BlueprintGraph>, removed: ReadonlySet<string>, changed?: ReadonlySet<string>) {
  const affected = projectGraphs(before).filter(({ id }) => removed.has(id) || changed?.has(id));
  if (!affected.length) return;
  const retained = new Set(projectGraphs(project).filter(graph => priorGraphs.has(graph)).map(graph => graph.id));
  const parsed = before.scriptText && applyTextScript(before, before.scriptText.content);
  if (parsed?.issues.some(issue => issue.severity === 'error')) throw new Error('剧本中有尚未解决的文字指令，不能确定蓝图是否仍被调用。请修正指令或保留内容并解除关联。');
  for (const { id } of affected) {
    const retainedCaller = ({ location }: BlueprintUsage) => location.kind === 'blueprint' && location.graphId !== id && retained.has(location.graphId);
    const use = blueprintUsages(project, id).find(usage => usage.clickStep ? removed.has(id)
      : usage.location.kind !== 'blueprint' || usage.location.graphId !== id && (removed.has(id) || retainedCaller(usage)))
      ?? blueprintUsages(before, id).find(usage => retainedCaller(usage) || usage.location.kind === 'effect')
      ?? (parsed ? blueprintUsages(parsed.project, id).find(usage => ['story', 'scene', 'effect'].includes(usage.location.kind)) : undefined);
    if (use) throw new Error(`蓝图仍被“${use.label}”使用。请先更换引用，或保留内容并解除关联。`);
  }
}

function componentDefinitionUse(project: Project, graphId: string): string | undefined {
  for (const minigame of project.minigames) {
    const mount = minigame.stageObjects?.flatMap(object => object.components).find(component => component.graphId === graphId);
    if (mount) return mount.name ? `${minigame.name}的舞台组件「${mount.name}」` : `${minigame.name}的舞台组件`;
  }
  for (const reference of projectReferences(project)) {
    if (reference.kind !== 'graph' || reference.role !== 'use' || reference.id !== graphId || reference.path.at(-3) !== 'scriptBehaviors' || reference.path.at(-1) !== 'graphId') continue;
    let current: unknown = project;
    for (const key of reference.path.slice(0, -1)) current = current && typeof current === 'object' ? (current as Record<string | number, unknown>)[key] : undefined;
    if (!current || typeof current !== 'object' || !('definition' in current) || current.definition !== true) continue;
    return 'name' in current && typeof current.name === 'string' && current.name || reference.path.join('.');
  }
}

function componentDefinitionContract(graph: BlueprintGraph) {
  const definition = graph.componentDefinition;
  if (!definition) return;
  const legacy = {
    version: definition.version,
    targets: definition.targets ?? {},
    routes: definition.routes ?? {},
    inputs: Object.fromEntries(graph.exposedInputs.map(pin => [pin.id, { type: pin.dataType, required: !!pin.required }])),
  };
  if (definition.version !== 2) return legacy;
  const fields = Object.fromEntries(Object.entries(definition.fields ?? {}).sort(([first], [second]) => first.localeCompare(second)).map(([id, field]) => [id, {
    type: field.type,
    defaultValue: field.defaultValue ?? graph.exposedInputs.find(pin => pin.id === id)?.defaultValue,
    ...(field.min !== undefined ? { min: field.min } : {}), ...(field.max !== undefined ? { max: field.max } : {}),
    ...(field.options ? { options: [...field.options].map(option => option.value).sort() } : {}),
    ...(field.assetKind ? { assetKind: field.assetKind } : {}), ...(field.variableType ? { variableType: field.variableType } : {}),
    ...(field.access ? { access: field.access } : {}), ...(field.targetKind ? { targetKind: field.targetKind } : {}),
    ...(field.itemType ? { itemType: field.itemType } : {}), ...(field.maxItems !== undefined ? { maxItems: field.maxItems } : {}),
  }]));
  const events = (definition.events ?? []).map(event => ({ id: event.id, event: event.event, entryNodeId: event.entryNodeId, scriptFunction: event.scriptFunction,
    intervalSeconds: event.intervalSeconds, message: event.message }));
  const state = [...definition.state ?? []].map(item => ({ id: item.id, type: item.type, itemType: item.itemType })).sort((first, second) => first.id.localeCompare(second.id));
  const messages = [...definition.messages ?? []].map(item => ({ name: item.name, payloadType: item.payloadType })).sort((first, second) => first.name.localeCompare(second.name));
  const capabilities = {
    variables: [...definition.capabilities?.variables ?? []].map(item => ({ fieldId: item.fieldId, access: item.access })).sort((first, second) => first.fieldId.localeCompare(second.fieldId)),
    objects: [...definition.capabilities?.objects ?? []].map(item => ({ fieldId: item.fieldId, access: item.access })).sort((first, second) => first.fieldId.localeCompare(second.fieldId)),
    emits: [...definition.capabilities?.emits ?? []].sort(), receives: [...definition.capabilities?.receives ?? []].sort(), functions: [...definition.capabilities?.functions ?? []].sort(),
  };
  return { ...legacy,
    inputs: Object.fromEntries(graph.exposedInputs.map(pin => [pin.id, { type: pin.dataType, required: !!pin.required, defaultValue: pin.defaultValue }])),
    outputs: Object.fromEntries(graph.exposedOutputs.map(pin => [pin.id, { type: pin.dataType, required: !!pin.required, ...(graph.actionModule ? { defaultValue: pin.defaultValue } : {}) }])), fields, events, state, messages, capabilities,
    ...(graph.actionModule ? { actionModule: graph.actionModule } : {}) };
}

export function componentCapabilityLabels(graph: BlueprintGraph, graphs: readonly BlueprintGraph[] = []): string[] {
  const definition = graph.componentDefinition;
  if (definition?.version !== 2 || !definition.capabilities) return [];
  const capabilities = definition.capabilities, inputName = (id: string) => graph.exposedInputs.find(pin => pin.id === id)?.name ?? id;
  return [
    ...(capabilities.variables ?? []).map(item => `${item.access === 'readWrite' ? '读写' : '读取'}变量字段“${inputName(item.fieldId)}”`),
    ...(capabilities.objects ?? []).map(item => `${item.access === 'write' ? '修改' : '读取'}对象字段“${inputName(item.fieldId)}”`),
    ...(capabilities.emits ?? []).map(name => `发出消息“${name}”`),
    ...(capabilities.receives ?? []).map(name => `接收消息“${name}”`),
    ...(capabilities.functions ?? []).map(id => `调用蓝图“${graphs.find(candidate => candidate.id === id)?.name ?? id}”`),
  ];
}

type ManagedBlueprint = Extract<ManagedExtensionResource, { kind: 'blueprint' }>;
type ManagedAnimationPreset = Extract<ManagedExtensionResource, { kind: 'animationPreset' }>;
type ManagedClickPlan = Extract<ManagedExtensionResource, { kind: 'clickPlan' }>;

function installClickPlan(project: Project, resource: ManagedClickPlan, previous: ManagedClickPlan | undefined, impacts: string[]) {
  const catalog = project.ui.clickPlans ?? [], live = catalog.find(plan => plan.id === resource.projectId);
  const original = resource.baseline.name, stem = previous?.name === resource.name ? previous.baseline.name : original;
  const taken = new Set(catalog.filter(plan => plan.id !== resource.projectId).map(plan => plan.name));
  let name = stem, number = 2;
  while (taken.has(name)) {
    const suffix = ` ${number++}`;
    name = `${stem.slice(0, 120 - suffix.length).trimEnd()}${suffix}`;
  }
  resource.baseline.name = name;
  project.ui.clickPlans = live ? catalog.map(plan => plan === live ? structuredClone(resource.baseline) : plan) : [...catalog, structuredClone(resource.baseline)];
  if (name !== original) impacts.push(`点击步骤“${original}”在作品中使用名称“${name}”，保留已有的同名方案。`);
}

function installAnimationPreset(project: Project, resource: ManagedAnimationPreset, previous: ManagedAnimationPreset | undefined, impacts: string[]) {
  const catalog = project.ui.animationPresets ?? [], live = catalog.find(preset => preset.id === resource.projectId);
  if (!live && catalog.length >= 256) throw new Error('界面动画预设已达 256 个，请先移除未使用的预设后再添加扩展。');
  const original = resource.baseline.name, stem = previous?.name === resource.name ? previous.baseline.name : original;
  const taken = new Set([...builtinUiAnimationPresets, ...catalog.filter(preset => preset.id !== resource.projectId)].map(preset => preset.name));
  let name = stem, number = 2;
  while (taken.has(name)) {
    const suffix = ` ${number++}`;
    name = `${stem.slice(0, 120 - suffix.length).trimEnd()}${suffix}`;
  }
  resource.baseline.name = name;
  project.ui.animationPresets = live ? catalog.map(preset => preset === live ? structuredClone(resource.baseline) : preset) : [...catalog, structuredClone(resource.baseline)];
  if (name !== original) impacts.push(`界面动画预设“${original}”在作品中使用名称“${name}”，保留已有的同名预设。`);
}

function nameImportedBlueprint(project: Project, resource: ManagedBlueprint, previous: ManagedBlueprint | undefined, impacts: string[]): void {
  const graph = resource.baseline, { name, callName } = graph;
  const invalid = blueprintNameError({ ...project, blueprints: [], timelinePresets: [] }, graph.id, name, callName);
  if (invalid) throw new Error(`蓝图“${name}”：${invalid}`);
  const marker = ` · ${graph.id}`;
  const aliased = (value: string, suffix: string) => `${value.trim().slice(0, 120 - suffix.length).trimEnd()}${suffix}`;
  const assign = (value: string, prior?: string) => {
    const available = (candidate: string) => !blueprintNameError(project, graph.id, candidate);
    const priorSuffix = prior?.slice(prior.lastIndexOf(marker));
    if (prior && priorSuffix?.startsWith(marker) && prior === aliased(value, priorSuffix) && available(prior)) return prior;
    if (available(value)) return value;
    let candidate = aliased(value, marker), number = 2;
    while (!available(candidate)) candidate = aliased(value, `${marker} ${number++}`);
    return candidate;
  };
  graph.name = assign(name, previous?.baseline.name);
  if (callName) graph.callName = assign(callName, previous?.baseline.callName);
  if (graph.name !== name || graph.callName !== callName) impacts.push(`蓝图“${name}”在作品中使用名称“${graph.name}”${graph.callName && graph.callName !== graph.name ? `（调用名“${graph.callName}”）` : ''}，不会替换已有的同名蓝图。`);
}

function removeLive(project: Project, resource: ManagedExtensionResource) {
  if (resource.kind === 'gamePreset') {
    const use = gamePresetCalls(project, resource.projectId)[0];
    if (use) throw new Error(`玩法预设“${resource.name}”仍被剧情“${use.name}”使用。请先更换该剧情节点的预设，或保留内容并解除关联。`);
    project.gamePresets = project.gamePresets?.filter(item => item.id !== resource.projectId);
    if (!project.gamePresets?.length) delete project.gamePresets;
  }
  if (resource.kind === 'dataTable') {
    project.dataTables = project.dataTables?.filter(table => table.id !== resource.projectId);
    if (!project.dataTables?.length) delete project.dataTables;
  }
  if (resource.kind === 'editorPage') {
    project.editorPages = project.editorPages?.filter(page => page.id !== resource.projectId);
    if (!project.editorPages?.length) delete project.editorPages;
  }
  if (resource.kind === 'gamePage') {
    const pageId = resource.projectId;
    project.ui.customPages = project.ui.customPages.filter(page => page.id !== pageId);
    if (project.ui.pageVariables) delete project.ui.pageVariables[pageId];
    if (project.ui.pageInterfaces) delete project.ui.pageInterfaces[pageId];
    if (project.ui.animations) project.ui.animations = project.ui.animations.filter(clip => clip.pageId !== pageId);
    if (project.ui.prefabInstances) project.ui.prefabInstances = project.ui.prefabInstances.filter(instance => instance.pageId !== pageId);
    const graphs = projectGraphs(project);
    if (project.contentBrowser) for (const graph of graphs.filter(item => item.uiPageId === pageId)) for (const key of [`blueprint:${graph.id}`, `timeline:${graph.id}`]) {
      delete project.contentBrowser.assignments[key];
      project.contentBrowser.favorites = project.contentBrowser.favorites.filter(item => item !== key);
    }
    setProjectGraphs(project, graphs.filter(graph => graph.uiPageId !== pageId));
  }
  if (resource.kind === 'prefab') project.ui.prefabs = project.ui.prefabs?.filter(prefab => prefab.id !== resource.projectId);
  if (resource.kind === 'blueprint') setProjectGraphs(project, projectGraphs(project).filter(item => item.id !== resource.projectId));
  if (resource.kind === 'asset') project.assets = project.assets.filter(item => item.id !== resource.projectId);
  if (resource.kind === 'flowStyle') {
    project.ui.flowStyles = project.ui.flowStyles?.filter(item => item.id !== resource.projectId);
    if (!project.ui.flowStyles?.length) delete project.ui.flowStyles;
  }
  if (resource.kind === 'animationPreset') {
    project.ui.animationPresets = project.ui.animationPresets?.filter(item => item.id !== resource.projectId);
    if (!project.ui.animationPresets?.length) delete project.ui.animationPresets;
  }
  if (resource.kind === 'clickPlan') {
    project.ui.clickPlans = project.ui.clickPlans?.filter(item => item.id !== resource.projectId);
    if (!project.ui.clickPlans?.length) delete project.ui.clickPlans;
  }
  if ((resource.kind === 'asset' || resource.kind === 'blueprint' || resource.kind === 'prefab' || resource.kind === 'dataTable' || resource.kind === 'editorPage') && project.contentBrowser) {
    for (const key of resource.kind === 'blueprint' ? [`blueprint:${resource.projectId}`, `timeline:${resource.projectId}`] : [`${resource.kind}:${resource.projectId}`]) {
      delete project.contentBrowser.assignments[key]; project.contentBrowser.favorites = project.contentBrowser.favorites.filter(item => item !== key);
    }
  }
}

function installGamePage(project: Project, resource: Extract<ManagedExtensionResource, { kind: 'gamePage' }>, previous?: Extract<ManagedExtensionResource, { kind: 'gamePage' }>) {
  const pageId = resource.projectId, { page, logic, pageInterface, prefabInstances } = structuredClone(resource.baseline);
  const index = project.ui.customPages.findIndex(item => item.id === pageId);
  if (index === -1) project.ui.customPages.push(page);
  else project.ui.customPages[index] = page;
  if (pageInterface) (project.ui.pageInterfaces ??= {})[pageId] = pageInterface;
  else if (project.ui.pageInterfaces) delete project.ui.pageInterfaces[pageId];
  if (logic?.variables.length) (project.ui.pageVariables ??= {})[pageId] = logic.variables;
  else if (project.ui.pageVariables) delete project.ui.pageVariables[pageId];
  if (project.ui.animations || logic?.animations.length) project.ui.animations = [...(project.ui.animations ?? []).filter(clip => clip.pageId !== pageId), ...(logic?.animations ?? [])];
  if (project.ui.prefabInstances || prefabInstances?.length) project.ui.prefabInstances = [...(project.ui.prefabInstances ?? []).filter(instance => instance.pageId !== pageId), ...(prefabInstances ?? [])];
  const kept = projectGraphs(project).filter(graph => graph.uiPageId !== pageId), incoming: BlueprintGraph[] = [];
  for (const graph of logic?.graphs ?? []) {
    const name = previous?.baseline.logic?.graphs.find(item => item.id === graph.id)?.name ?? graph.name;
    const next = { ...graph, name: availableBlueprintName({ ...project, blueprints: [...kept, ...incoming], timelinePresets: [] }, name) };
    if (next.name.length > 120) next.name = availableBlueprintName({ ...project, blueprints: [...kept, ...incoming], timelinePresets: [] }, name.slice(0, 110).trimEnd());
    incoming.push(next);
  }
  setProjectGraphs(project, [...kept, ...incoming]);
  if (resource.baseline.logic) resource.baseline.logic.graphs = structuredClone(incoming);
}

const gamePageIds = (baseline: Extract<ManagedExtensionResource, { kind: 'gamePage' }>['baseline']) => new Set(collectReferences(baseline, gamePageShape)
  .filter(reference => reference.role === 'define' && ['customPage', 'component', 'graph', 'uiAnimation', 'uiPrefabInstance', 'uiScriptBehavior'].includes(reference.kind)).map(reference => reference.id));

/** Everything of a page that leaves the work with it. Page variables are not listed: one stays while a graph of the work still uses it. */
const contentIds = (content?: ExtensionPageContent) => [...(content?.components ?? []), ...(content?.logic?.graphs ?? []), ...(content?.logic?.animations ?? [])].map(item => item.id);
/** The page variables a page of this package has brought into the work, in any version of it. */
const broughtVariables = (record: Pick<InstalledExtension, 'idMap'>, pageId: string) => Object.entries(record.idMap).flatMap(([key, id]) => key.startsWith(`${pageId}/variable/`) ? [id] : []);

/**
 * Gives up game-data parameters that adding an extension created. One that
 * another extension reads passes to it, and one the work has come to use stays
 * as the work's own. The rest leave, so that removing an extension leaves the
 * work as it was. Returns how many left.
 */
function releaseGameData(project: Project, state: ProjectExtensions, ids: readonly string[], impacts: string[]): number {
  let left = 0;
  for (const id of ids) {
    const variable = project.variables.find(item => item.id === id);
    if (!variable) continue;
    const heir = state.installed.find(record => record.gameData && Object.values(record.gameData.parameters).includes(id))?.gameData;
    if (heir) { if (!heir.added.includes(id)) heir.added.push(id); continue; }
    // Where the author filed it in the resource library is not a use of it.
    const used = parameterUsages(project, id).length > 0 || projectReferences(project).some(found => found.kind === 'variable' && found.role === 'use' && found.id === id && found.path[0] !== 'contentBrowser');
    if (used) { impacts.push(`游戏数据参数“${variable.name}”仍被作品的其他内容读取，保留为作品自己的参数。`); continue; }
    project.variables = project.variables.filter(item => item.id !== id);
    if (project.contentBrowser) {
      delete project.contentBrowser.assignments[`variable:${id}`];
      project.contentBrowser.favorites = project.contentBrowser.favorites.filter(item => item !== `variable:${id}`);
    }
    impacts.push(`移除随扩展加入的游戏数据参数：${variable.name}。`);
    left++;
  }
  return left;
}

/**
 * Removal is checked against any stored text, not only the fields known to hold
 * identities, so a reference this version cannot follow still blocks it.
 */
function assertUnused(project: Project, before: Project, removedIds: Set<string>) {
  if (!removedIds.size) return;
  const usedPage = project.gamePresets?.find(preset => preset.editorPageId && removedIds.has(preset.editorPageId));
  if (usedPage) throw new Error(`玩法预设“${usedPage.name}”仍归属将要移除的编辑页。请先解除归属，或保留内容并解除扩展关联。`);
  const usedPreset = project.editorPages?.find(page => page.presetIds.some(id => removedIds.has(id)));
  if (usedPreset) throw new Error(`编辑页“${usedPreset.name}”仍引用将要移除的玩法预设。请先调整该页的模板，或保留内容并解除扩展关联。`);
  const removedPresets = new Map((before.ui.animationPresets ?? []).filter(preset => removedIds.has(preset.id)).map(preset => [preset.id, preset.name]));
  if (removedPresets.size) {
    const use = projectReferences(project).find(found => found.kind === 'uiAnimationPreset' && found.role === 'use' && removedPresets.has(found.id)
      && !(found.path[0] === 'extensions' && (found.path[1] === 'credits' || found.path[1] === 'installed' && found.path[3] === 'idMap')));
    if (use) throw new Error(`界面动画预设“${removedPresets.get(use.id)}”仍被蓝图、预制体或还原记录引用。请先更换引用，或保留内容并解除关联。`);
  }
  const removedPlans = new Map((before.ui.clickPlans ?? []).filter(plan => removedIds.has(plan.id)).map(plan => [plan.id, plan.name]));
  if (removedPlans.size) {
    const use = projectReferences(project).find(found => found.kind === 'uiClickPlan' && found.role === 'use' && removedPlans.has(found.id)
      && !(found.path[0] === 'extensions' && (found.path[1] === 'credits' || found.path[1] === 'installed' && found.path[3] === 'idMap')));
    if (use) throw new Error(`点击步骤“${removedPlans.get(use.id)}”仍被按钮、蓝图、预制体或还原记录引用。请先更换引用，或保留内容并解除关联。`);
  }
  const removedStyles = before.ui.flowStyles?.filter(style => removedIds.has(style.id)) ?? [];
  if (removedStyles.length) {
    const { components, instances, customPages } = project.ui;
    const withOriginalNames = { ...before, ui: { ...before.ui, components, instances, customPages } };
    for (const style of removedStyles) checkFlowStyleUses(withOriginalNames, style.id);
  }
  for (const prefab of before.ui.prefabs ?? []) if (removedIds.has(prefab.id)) {
    const uses = uiPrefabUses(project, prefab.id);
    if (uses.length) throw new Error(`预制体仍有 ${uses.length} 个实例：${uses.slice(0, 8).join('、')}。请先解除这些实例的关联。`);
  }
  const undeclared = (id: string) => removedIds.has(id) && !removedPresets.has(id) && !removedPlans.has(id);
  const check = (value: unknown): boolean => typeof value === 'string' ? undeclared(value) : !!value && typeof value === 'object' && Object.entries(value).some(([key, child]) => undeclared(key) || check(child));
  const { extensions, contentBrowser, ...authored } = project;
  if (check(authored) || check(extensions?.adoptions) || extensions?.installed.some(record => record.resources.some(resource => check(resource.baseline) || (resource.kind === 'page' || resource.kind === 'theme') && check(resource.local) || resource.kind === 'theme' && check(resource.previous)))) throw new Error('仍有界面、蓝图或还原记录引用将要移除的资源。请先更换引用，或选择保留内容并解除关联。');
}

function keptBindingConflict(project: Project, previous: InstalledExtension, resource: ManagedExtensionResource, manifest: ExtensionManifest, bindings: Record<string, string>) {
  if (resource.kind === 'asset' || resource.kind === 'theme' || resource.kind === 'flowStyle' || resource.kind === 'animationPreset' || resource.kind === 'gamePreset' || resource.kind === 'dataTable' || resource.kind === 'editorPage') return false;
  const unavailable = new Set<string>(), readOnly = new Set<string>();
  for (const old of previous.manifest.bindings) {
    const target = previous.bindings[old.id], next = manifest.bindings.find(binding => binding.id === old.id);
    if (!next || old.type !== next.type || bindings[old.id] !== target) unavailable.add(target);
    else if (next.access === 'read' && old.access === 'readWrite') readOnly.add(target);
  }
  if (!unavailable.size && !readOnly.size) return false;
  const context = referenceContext(projectIdentities(project), project.variables, project);
  const saved = context.installationContext?.(previous, context) ?? context;
  const incompatible = (use: CollectedReference) => use.role === 'use' && use.kind === 'variable' && (unavailable.has(use.id) || !!use.writes && readOnly.has(use.id));
  const uses = (baseline: unknown, current: unknown, shape: ReferenceShape) => collectReferences(baseline, shape, saved).some(incompatible)
    || !!current && collectReferences(current, shape, context).some(incompatible);
  if (resource.kind === 'blueprint') return uses(resource.baseline, projectGraphs(project).find(graph => graph.id === resource.projectId), graphShape);
  if (resource.kind === 'prefab') return uses(resource.baseline, project.ui.prefabs?.find(prefab => prefab.id === resource.projectId), uiPrefabShape);
  if (resource.kind === 'clickPlan') return uses(resource.baseline, project.ui.clickPlans?.find(plan => plan.id === resource.projectId), uiClickPlanShape);
  if (resource.kind === 'gamePage') return uses(resource.baseline, selfContainedGamePage(project, resource.projectId), gamePageShape);
  const pageUses = (page: ExtensionPageContent) => pageUsesParameter(page, incompatible, context);
  return pageUsesParameter(resource.baseline, incompatible, saved) || !!resource.local && pageUses(resource.local)
    || adoptions(project, previous.id, resource.id).some(item => !schemeExists(project, item.schemeId) || pageUses(visiblePage(project, item.schemeId, resource.slot)));
}

function install(project: Project, state: ProjectExtensions, command: Extract<ExtensionCommand, { kind: 'install' }>, source: ExtensionSource | undefined, impacts: string[], development?: { fingerprint?: string; release: ExtensionManifest }) {
  if (!source) throw new Error('找不到扩展的内容，请重新选择扩展。');
  const manifest = parseExtensionManifest(source.manifest);
  if (manifest.id !== command.packageId) throw new Error('所选扩展和预览的来源不一致。');
  const contents = packageContents({ manifest, project: source.project });
  if (contents.problems.length) throw new Error(`这个扩展还不能加入作品：\n${contents.problems.join('\n')}`);
  const previous = state.installed.find(item => item.id === manifest.id);
  const incoming = new Set(command.useIncoming);
  if ([...incoming].some(key => !contents.resources.some(resource => resource.id === key))) throw new Error('选择的资源已不在此版本中。');
  const sameVersion = !development && previous?.version === manifest.version;
  if (previous?.development && !development) throw new Error('此扩展正在使用开发快照，请先在开发包面板核对并切回发行版本。');
  if (development?.fingerprint && previous?.development?.fingerprint === development.fingerprint && sameProjectValue(previous.manifest, manifest) && !incoming.size && sameProjectValue(previous.bindings, command.bindings ?? previous.bindings)) {
    impacts.push('当前作品已采用这个开发快照，没有需要更新的内容。');
    return false;
  }
  if (previous && compareExtensionVersions(previous.version, manifest.version) > 0 && !development) throw new Error('不能将项目扩展降级。');
  if (previous && sameVersion && !development) {
    if (!sameProjectValue(previous.manifest, manifest)) throw new Error('同一版本的内容不同，原版本保持不变。请让扩展作者提高版本号。');
    if (command.bindings && !sameProjectValue(previous.bindings, command.bindings)) throw new Error('不能用重复安装更改参数绑定。');
    if (!incoming.size) {
      const live = new Set(projectGraphs(project).map(graph => graph.id));
      const missing = previous.resources.filter(resource => resource.kind === 'blueprint' && resource.baseline.componentDefinition && !live.has(resource.projectId));
      if (!missing.length) { impacts.push('相同版本已在本项目中，不会重复添加。'); return false; }
      const restored = [...projectGraphs(project)];
      for (const resource of missing) if (resource.kind === 'blueprint') {
        if (resource.baselineVersion !== manifest.version || resource.baseline.id !== resource.projectId) throw new Error(`“${resource.name}”的定义缺失，但本地记录使用其他版本。请先核对该版本，不会覆盖实例配置。`);
        const nameProblem = blueprintNameError({ ...project, blueprints: restored, timelinePresets: [] }, resource.projectId, resource.baseline.name, resource.baseline.callName);
        if (nameProblem) throw new Error(`无法恢复“${resource.name}”的定义：${nameProblem}`);
        restored.push(structuredClone(resource.baseline));
        impacts.push(`恢复自定义组件定义：${resource.name}。保留已有实例配置。`);
      }
      setProjectGraphs(project, restored);
      return true;
    }
    if ([...incoming].some(id => previous.resources.find(resource => resource.id === id)?.baselineVersion === manifest.version)) throw new Error('只能在此版本中重新选择上次更新时保留的旧版资源。');
  }
  dependencies([...state.installed.filter(item => item.id !== manifest.id).map(item => item.manifest), manifest]);
  const bindings: Record<string, string> = {};
  for (const binding of manifest.bindings) {
    const targetId = command.bindings ? command.bindings[binding.id] : previous?.bindings[binding.id];
    const target = project.variables.find(variable => variable.id === targetId);
    if (!target || !extensionBindingMatches(binding, target)) throw new Error(`请为“${binding.name}”选择作品里${binding.access === 'read' ? '可读取的' : '可写入的'}${parameterKindNames[binding.type]}参数。不会按名称自动绑定。`);
    if (target.persistent) requireProjectFormat(project, 5);
    bindings[binding.id] = target.id;
    const prior = previous?.manifest.bindings.find(item => item.id === binding.id);
    if (prior?.access === 'read' && binding.access === 'readWrite') impacts.push(`权限扩大：“${binding.name}”从只读改为可读写，确认更新后扩展可以在游戏中修改“${target.name}”的值。`);
    if (previous && binding.access === 'readWrite' && !prior) impacts.push(`新增写入权限：“${binding.name}”可以在游戏中修改“${target.name}”的值。`);
    if (prior && previous!.bindings[prior.id] !== target.id) {
      const earlier = project.variables.find(variable => variable.id === previous!.bindings[prior.id]);
      impacts.push(`更换绑定：${binding.name} 原为“${earlier?.name ?? '原参数不可用'}”，改为“${target.name}”。`);
    }
    impacts.push(`${binding.access === 'read' ? '读取' : '读写'}作品参数：${binding.name} → ${bindingTargetName(target)}。`);
  }
  if (Object.keys(command.bindings ?? {}).some(key => !Object.hasOwn(bindings, key))) throw new Error('存在未声明的参数绑定。');
  // Game values need no choosing: a work has one parameter for each, made here when it has none yet.
  const supplied: Record<string, string> = {}, created: string[] = [], told = new Set<string>();
  for (const item of contents.gameData) {
    const existing = gameDataParameter(project, item.source), value = gameDataEntry(item.source).name;
    supplied[item.id] = existing?.id ?? addGameDataParameter(project, item.source);
    if (!existing) created.push(supplied[item.id]);
    if (!told.has(item.source)) impacts.push(existing ? `读取游戏数据：${value}（作品已有的“${existing.name}”）。` : `读取游戏数据：${value}（为作品添加这项只读参数）。`);
    told.add(item.source);
  }
  if (source.project.width !== project.width || source.project.height !== project.height) {
    impacts.push(`此扩展按 ${source.project.width}×${source.project.height} 制作，本作品是 ${project.width}×${project.height}：位置和大小按比例适配，字号、边框等以像素计的数值保持原样，采用后可能需要调整。`);
  }
  const before = structuredClone(project), record: InstalledExtension = { id: manifest.id, name: manifest.name, version: manifest.version, manifest, bindings, idMap: { ...previous?.idMap }, resources: [],
    ...(development?.fingerprint ? { development: { fingerprint: development.fingerprint, release: development.release } } : {}) };
  const targets = new Map(project.variables.map(variable => [variable.id, variable]));
  const placed = placePackage({ manifest, project: source.project }, contents, { idFor: identifierFactory(project, manifest.id, record.idMap),
    variables: new Map(Object.entries({ ...bindings, ...supplied }).map(([id, target]) => [id, targets.get(target)!])) });
  const priorGraphs = new Set(projectGraphs(project)), changedGraphs = new Set<string>();
  const removedIds = new Set<string>(), affectedSchemes = new Map<ExtensionAdoption['slot'], Set<string>>(), affectedContracts = new Set<ExtensionAdoption['slot']>(), retained: ManagedExtensionResource[] = [];
  for (const old of previous?.resources ?? []) if (!placed.some(item => item.id === old.id)) {
    if (old.kind === 'theme' && (old.previous !== undefined || themeModified(before, old))) throw new Error(`新版不再提供“${old.name}”，但它仍在采用或保有本地修改。请先恢复此项或保留当前主题并解除关联。`);
    if (extensionResourceModified(before, manifest.id, old.id) || adoptions(before, manifest.id, old.id).length) throw new Error(`新版不再提供“${old.name}”，但本地已修改或采用。请先恢复原页或保留内容并解除关联。`);
    removeLive(project, old); removedIds.add(old.projectId);
    if (old.kind === 'gamePage') for (const id of gamePageIds(old.baseline)) removedIds.add(id);
    if (old.kind === 'page') {
      for (const id of contentIds(old.baseline)) removedIds.add(id);
      dropPageVariables(project, old.slot, broughtVariables(previous!, old.id));
    }
    impacts.push(`移除新版不再提供的资源：${old.name}。`);
  }
  for (const item of placed) {
    const old = previous?.resources.find(resource => resource.id === item.id);
    if (old && sameVersion && !incoming.has(old.id)) { record.resources.push(old); retained.push(old); continue; }
    if (old && (old.kind !== item.kind || old.kind === 'page' && item.kind === 'page' && old.slot !== item.slot || old.kind === 'theme' && item.kind === 'theme' && old.slot !== item.slot)) throw new Error(`“${item.name}”改变了资源种类或用途，需要使用新的资源编号。`);
    if (old && !incoming.has(item.id) && extensionResourceModified(before, manifest.id, item.id)) {
      if (keptBindingConflict(before, previous!, old, manifest, bindings)) throw new Error(`“${item.name}”的本地改稿仍使用旧版的参数或写入权限。请保留原绑定，或选择「用新版替换本地修改」。`);
      const { name, author, license } = previous!.manifest;
      record.resources.push({ ...old, attribution: old.attribution ?? { name, author, license } }); retained.push(old); impacts.push(`保留本地修改：${item.name}（基准 v${old.baselineVersion}）。`); continue;
    }
    const resource: ManagedExtensionResource = { ...item, baselineVersion: manifest.version };
    record.resources.push(resource);
    const used = resource.kind === 'page' ? state.adoptions.filter(item => item.packageId === manifest.id && item.resourceId === resource.id) : [];
    if (resource.kind === 'page') {
      const replacing = new Set(contentIds(resource.baseline));
      if (old?.kind === 'page') for (const id of [...contentIds(old.baseline), ...contentIds(old.local), ...used.flatMap(slot => contentIds(visiblePage(before, slot.schemeId, resource.slot)))]) if (!replacing.has(id)) removedIds.add(id);
      for (const slot of used) {
        const earlier = old?.kind === 'page' ? pageContent(old).pageInterface : undefined, next = resource.baseline.pageInterface;
        replacePageContract(project, state, slot, earlier, next, impacts);
        setAdoptedPage(project, slot.schemeId, resource);
        if (earlier || next || project.ui.pageInterfaces?.['ui:' + resource.slot]) affectedContracts.add(resource.slot);
        affectedSchemes.set(resource.slot, (affectedSchemes.get(resource.slot) ?? new Set()).add(slot.schemeId));
      }
      // Page variables of the earlier version that the new graphs no longer use.
      if (old) dropPageVariables(project, resource.slot, broughtVariables(previous!, old.id));
    } else if (resource.kind === 'theme') {
      if (old?.kind === 'theme' && old.previous !== undefined) {
        resource.previous = old.previous;
        writeThemeSetting(project.ui, resource.slot, resource.baseline);
      }
    } else if (resource.kind === 'gamePage') {
      if (old?.kind === 'gamePage') {
        const replacing = gamePageIds(resource.baseline);
        for (const id of gamePageIds(old.baseline)) if (!replacing.has(id)) removedIds.add(id);
        const incoming = resource.baseline.pageInterface;
        for (const preset of before.gamePresets?.filter(item => item.pageId === resource.projectId) ?? []) {
          const calls = gamePresetCalls(before, preset.id);
          for (const [direction, used] of [
            ['inputs', new Set([...Object.keys(preset.inputs ?? {}), ...(preset.editorLayout?.sections.flatMap(section => section.fields.map(field => field.inputId)) ?? []), ...calls.flatMap(call => Object.keys(call.presetInputs ?? {}))])],
            ['outputs', new Set(calls.flatMap(call => Object.keys(call.presetOutputs ?? {})))],
          ] as const) {
            for (const port of old.baseline.pageInterface?.[direction] ?? []) {
              if (!used.has(port.id) || incoming?.[direction].some(candidate => candidate.id === port.id && candidate.dataType === port.dataType)) continue;
              const label = direction === 'inputs' ? '页面输入' : '页面结果';
              throw new Error(`新版游戏页面“${resource.name}”的${label}定义已不存在或类型已改变：“${port.name}”仍被玩法预设“${preset.name}”或其剧情调用使用。请先迁移引用。`);
            }
          }
        }
      }
      installGamePage(project, resource, old?.kind === 'gamePage' ? old : undefined);
    } else if (resource.kind === 'gamePreset') {
      const usage = gamePresetCalls(before, resource.projectId)[0];
      if (old?.kind === 'gamePreset' && usage && old.baseline.pageId !== resource.baseline.pageId) throw new Error(`新版玩法预设“${resource.name}”更换了页面，仍被剧情“${usage.name}”使用。请先迁移调用。`);
      const presets = project.gamePresets ?? [], index = presets.findIndex(item => item.id === resource.projectId);
      if (index !== -1) presets[index] = structuredClone(resource.baseline);
      else presets.push(structuredClone(resource.baseline));
      project.gamePresets = presets;
    } else if (resource.kind === 'dataTable') {
      const tables = project.dataTables ??= [];
      const index = tables.findIndex(table => table.id === resource.projectId);
      if (index < 0 && tables.length >= 256) throw new Error('数据表数量已达上限（256 张）。');
      tables[index < 0 ? tables.length : index] = structuredClone(resource.baseline);
    } else if (resource.kind === 'editorPage') {
      const pages = project.editorPages ?? [], index = pages.findIndex(page => page.id === resource.projectId);
      if (index < 0 && pages.length >= editorPageLimit) throw new Error('编辑页数量已达上限，请先移除未使用的编辑页。');
      if (index < 0) pages.push(structuredClone(resource.baseline));
      else pages[index] = structuredClone(resource.baseline);
      project.editorPages = pages;
    } else if (resource.kind === 'flowStyle') {
      installFlowStyle(project, resource, old?.kind === 'flowStyle' ? old : undefined, impacts);
    } else if (resource.kind === 'animationPreset') {
      installAnimationPreset(project, resource, old?.kind === 'animationPreset' ? old : undefined, impacts);
    } else if (resource.kind === 'clickPlan') {
      installClickPlan(project, resource, old?.kind === 'clickPlan' ? old : undefined, impacts);
    } else if (resource.kind === 'prefab') {
      const index = project.ui.prefabs?.findIndex(prefab => prefab.id === resource.projectId) ?? -1;
      if (index >= 0) project.ui.prefabs![index] = structuredClone(resource.baseline);
      else (project.ui.prefabs ??= []).push(structuredClone(resource.baseline));
      requireProjectFormat(project, 11);
      impacts.push(`“${resource.name}”已加入预制体库。已有实例保持原样，在实例属性中检查更新后应用。`);
    } else if (resource.kind === 'blueprint') {
      const graphs = projectGraphs(project), live = graphs.find(graph => graph.id === resource.projectId);
      if (resource.baseline.componentDefinition) {
        nameImportedBlueprint(project, resource, old?.kind === 'blueprint' ? old : undefined, impacts);
      } else {
        const { name, callName } = resource.baseline;
        const nameProblem = blueprintNameError(project, resource.projectId, name, callName);
        if (nameProblem) throw new Error(`蓝图“${name}”：${nameProblem}`);
      }
      const priorDefinition = live?.componentDefinition ? live : old?.kind === 'blueprint' && old.baseline.componentDefinition ? old.baseline : undefined;
      if (priorDefinition && !sameProjectValue(componentDefinitionContract(priorDefinition), componentDefinitionContract(resource.baseline))) {
        const usedBy = componentDefinitionUse(before, priorDefinition.id);
        if (usedBy) throw new Error(`自定义组件“${resource.name}”的接口已经改变，仍被“${usedBy}”使用。请先迁移现有实例，或以新编号发布此定义。`);
      }
      if (live) {
        const contract = (graph: typeof live) => [graph.exposedInputs, graph.exposedOutputs].map(ports => ports.map(port => [port.id, port.dataType]));
        if (!sameProjectValue(contract(live), contract(resource.baseline)) || live.name !== resource.baseline.name || blueprintCallName(live) !== blueprintCallName(resource.baseline)) changedGraphs.add(live.id);
      }
      setProjectGraphs(project, live ? graphs.map(graph => graph.id === resource.projectId ? structuredClone(resource.baseline) : graph) : [...graphs, structuredClone(resource.baseline)]);
    } else {
      protectThemeFiles(before, previous, incoming, resource);
      protectFlowStyleFiles(before, previous, incoming, resource, sameVersion);
      const index = project.assets.findIndex(asset => asset.id === resource.projectId);
      if (index >= 0) project.assets[index] = structuredClone(resource.baseline); else project.assets.push(structuredClone(resource.baseline));
    }
    // Images and sounds come along with what uses them; listing each would bury what the author chose.
    if (resource.kind !== 'asset' || old) impacts.push(`${old ? incoming.has(resource.id) ? '采用新版，替换本地内容' : '更新' : '添加'}：${resource.name}${resource.kind === 'page' && !used.length ? '（未采用，不改变当前页面）' : ''}。`);
    if (resource.kind === 'page' && resource.baseline.logic) impacts.push(`“${resource.name}”带有 ${logicSummary(resource.baseline.logic)}，${used.length ? '已随页面一起更新' : '采用时随页面一起生效'}。`);
    if (resource.kind === 'page' && !used.length && resource.baseline.pageInterface) impacts.push(`“${resource.name}”声明 ${resource.baseline.pageInterface.inputs.length} 项页面输入、${resource.baseline.pageInterface.outputs.length} 项返回结果。仅安装不会更改作品的页面接口，采用时会核对并合并。`);
    if (resource.kind === 'blueprint') {
      const rights = componentCapabilityLabels(resource.baseline, placed.flatMap(item => item.kind === 'blueprint' ? [item.baseline] : []));
      if (rights.length) impacts.push(`组件“${resource.name}”声明的能力：${rights.join('、')}。安装或更新不会自动将组件挂载到当前页面。`);
    }
    if (resource.kind === 'theme') impacts.push(resource.previous !== undefined ? `已采用的${extensionThemeNames[resource.slot]}随所选新版更新，仍可恢复采用前的设置。` : `“${resource.name}”尚未采用，不改变作品的基础主题。`);
    if (resource.kind === 'flowStyle' && !old) impacts.push(`“${resource.baseline.name}”已加入节点外观预设库，可以在界面或剧情图中选择哪些节点使用；不会更改已有剧情的外观分配。`);
  }
  const added = placed.filter(item => item.kind === 'asset' && !previous?.resources.some(resource => resource.id === item.id)).length;
  if (added) impacts.push(`随内容加入 ${added} 项素材；普通添加使用工程外的共享包库，另存作品或创建开发副本时会复制所需文件。`);
  for (const [slot, schemes] of affectedSchemes) protectOtherSchemes(before, project, schemes, slot);
  for (const slot of affectedContracts) syncPageContract(project, slot);
  // Content kept from the earlier version goes on reading the game values that version asked for.
  const mentions = (value: unknown, id: string): boolean => typeof value === 'string' ? value === id : !!value && typeof value === 'object' && Object.entries(value).some(([key, child]) => key === id || mentions(child, id));
  for (const [key, id] of Object.entries(previous?.gameData?.parameters ?? {})) {
    if (!project.variables.some(variable => variable.id === id) || !retained.some(resource => mentions(resource, id))) continue;
    if (Object.hasOwn(bindings, key) || Object.hasOwn(supplied, key) && supplied[key] !== id) throw new Error('旧版的游戏数据在新版中已改为其他来源。请明确用新版替换仍使用旧数据的本地内容。');
    supplied[key] = id;
  }
  // Those an earlier version of this extension created stay its own while it still reads them.
  const introduced = [...new Set([...(previous?.gameData?.added ?? []).filter(id => Object.values(supplied).includes(id)), ...created])];
  if (Object.keys(supplied).length) record.gameData = { parameters: supplied, added: introduced };
  state.installed = [...state.installed.filter(item => item.id !== manifest.id), record];
  checkGraphChanges(project, before, priorGraphs, removedIds, changedGraphs);
  assertUnused(project, before, removedIds);
  releaseGameData(project, state, (previous?.gameData?.added ?? []).filter(id => !introduced.includes(id)), impacts);
  impacts.unshift(`${sameVersion ? '采用先前保留资源的新版：' : previous ? `更新 v${previous.version} →` : '添加到本项目：'} v${manifest.version} · ${manifest.name}`);
  return true;
}

function revert(project: Project, state: ProjectExtensions, adoption: ExtensionAdoption, impacts: string[]) {
  const entry = state.installed.find(item => item.id === adoption.packageId);
  const old = entry?.resources.find(item => item.kind === 'page' && item.id === adoption.resourceId);
  if (!entry || old?.kind !== 'page') throw new Error('找不到原来的页面来源，工程未改变。');
  const earlier = pageContent(old).pageInterface, current = adoptedPage(project, old, adoption, false);
  if (!samePage(current, old.baseline)) {
    old.local = structuredClone(current);
    impacts.push('当前页的本地改稿保留在扩展中，再次采用时仍可继续编辑。');
  } else delete old.local;
  restorePage(project, adoption);
  state.adoptions = state.adoptions.filter(item => item !== adoption);
  releasePageContract(project, state, adoption, earlier, impacts);
  // The page's own variables leave with its graphs, unless the work has come to use one.
  dropPageVariables(project, old.slot, broughtVariables(entry, old.id));
}

function applyPage(project: Project, before: Project, state: ProjectExtensions, entry: InstalledExtension, command: Extract<ExtensionCommand, { kind: 'adopt' | 'restore' }>, impacts: string[]) {
  const page = entry.resources.find(item => item.id === command.resourceId);
  if (page?.kind !== 'page') throw new Error('所选页面不在此扩展中。');
  const schemeId = project.ui.activeInstanceId ?? 'base', slotName = pageName(page.slot);
  if (project.ui.instances?.some(instance => instance.id === 'base')) throw new Error('现有名为 base 的方案标识与基础方案冲突，无法安全区分。');
  const current = state.adoptions.find(item => item.slot === page.slot && item.schemeId === schemeId);
  const same = current?.resourceId === page.id && current.packageId === entry.id;
  if (command.kind === 'restore') {
    if (!current || !same) throw new Error('当前方案没有采用此扩展页。');
    revert(project, state, current, impacts);
    impacts.push(`恢复采用前的${slotName}。`);
  } else {
    if (same) { impacts.push('当前方案已采用此页，无需再次替换。'); return false; }
    if (project.ui.disabledPages?.includes(page.slot)) throw new Error(`当前${slotName}已停用，请在界面工作区先启用此页。`);
    if (adoptions(project, entry.id, page.id).length) throw new Error('此布局已在另一个方案中采用。请先到原方案恢复页面，避免在两个方案间混用本地改稿。');
    if (current) revert(project, state, current, impacts);
    const previous = rememberPage(project, schemeId, page.slot), { logic, pageInterface } = pageContent(page);
    const previousSources = packageResourceOrigins(project, { kind: 'page', id: page.id, name: page.name, slot: page.slot, content: selfContainedPage(project, schemeId === 'base' ? undefined : schemeId, page.slot) }, schemeId);
    retainExtensionOrigins(state, previousSources, { resourceIds: [], pages: [{ schemeId, slot: page.slot }] });
    const interfaceChanges = addPageContract(project, page.slot, pageInterface, impacts);
    state.adoptions.push({ packageId: entry.id, resourceId: page.id, schemeId, slot: page.slot, previous, ...(interfaceChanges ? { interfaceChanges } : {}) });
    setAdoptedPage(project, schemeId, page);
    impacts.push(`只替换当前界面方案的${slotName}，保留原布局以便恢复。剧本、分支和作品参数不变。`);
    if (logic) impacts.push(`这一页带来 ${logicSummary(logic)}，只在当前界面方案中生效。`);
    if (previous.logic) impacts.push(`当前方案在这一页原有的 ${logicSummary({ ...previous.logic, variables: [] })}先收起，恢复原页时放回。`);
  }
  protectOtherSchemes(before, project, new Set([schemeId]), page.slot);
  if (before.ui.pageInterfaces?.['ui:' + page.slot] || project.ui.pageInterfaces?.['ui:' + page.slot]) syncPageContract(project, page.slot);
  return true;
}

function uninstall(project: Project, before: Project, state: ProjectExtensions, entry: InstalledExtension, detach: boolean, impacts: string[]) {
  const dependent = state.installed.find(item => item.manifest.dependencies.some(dependency => dependency.id === entry.id));
  if (dependent) throw new Error(`“${dependent.name}”依赖此扩展。请先处理该扩展。`);
  const active = state.adoptions.filter(item => item.packageId === entry.id);
  const activeTheme = entry.resources.find(item => item.kind === 'theme' && item.previous !== undefined);
  if (!detach && activeTheme?.kind === 'theme') throw new Error(`正在采用“${activeTheme.name}”。请先恢复${extensionThemeNames[activeTheme.slot]}，或保留当前主题并解除关联。`);
  if (!detach && active.length) throw new Error(`扩展正在提供${pageName(active[0].slot)}。请先恢复原页，或保留当前内容并解除关联。`);
  const removed = new Set<string>(), priorGraphs = new Set(projectGraphs(project));
  const idFor = identifierFactory(project, entry.id, { ...entry.idMap });
  let assets = 0;
  const keptContracts = new Set<ExtensionAdoption['slot']>();
  if (!detach) for (const resource of entry.resources) {
    if (extensionResourceModified(before, entry.id, resource.id)) throw new Error(`“${resource.name}”已经在本项目修改。请保留内容并解除关联。`);
  }
  for (const resource of entry.resources) {
    const { name } = resource;
    if (!detach) {
      removeLive(project, resource); removed.add(resource.projectId);
      if (resource.kind === 'gamePage') for (const id of gamePageIds(resource.baseline)) removed.add(id);
      if (resource.kind === 'page') {
        for (const id of contentIds(resource.baseline)) removed.add(id);
        dropPageVariables(project, resource.slot, broughtVariables(entry, resource.id));
      }
      if (resource.kind === 'asset') assets++; else impacts.push(`移除：${name}。`);
      continue;
    }
    const targets: ExtensionCreditTargets = { resourceIds: [] };
    if (resource.kind === 'page') {
      const adoption = active.find(item => item.resourceId === resource.id), slotName = pageName(resource.slot);
      const activeScheme = !!adoption && schemeExists(project, adoption.schemeId);
      keepPageContract(project, state, resource.slot, pageContent(resource).pageInterface, impacts, activeScheme);
      if (project.ui.pageInterfaces?.['ui:' + resource.slot]) keptContracts.add(resource.slot);
      // A scheme also runs the page events of the schemes above it, so a kept page derives from the nearest one that leaves it exactly as it is.
      const under = (wanted: string, parent: string) => parent === wanted ? '' : `它以“${schemeName(project, parent)}”为上级，其他页面沿用那里的样子，不带上“${schemeName(project, wanted)}”的页面事件。`;
      if (adoption && schemeExists(project, adoption.schemeId)) {
        const restored = structuredClone(project); restorePage(restored, adoption);
        restored.extensions!.adoptions = restored.extensions!.adoptions.filter(item => item.packageId !== adoption.packageId || item.resourceId !== adoption.resourceId || item.schemeId !== adoption.schemeId);
        const earlier = visiblePage(restored, adoption.schemeId, resource.slot), parent = variationParent(project, adoption.schemeId, resource.slot, earlier);
        const beforeId = idFor(`unlinked/before/${resource.id}`);
        const earlierSources = packageResourceOrigins(restored, { kind: 'page', id: resource.id, name, slot: resource.slot, content: earlier }, adoption.schemeId);
        const kept = keepPageVariation(project, `采用前 · ${name}`, beforeId, parent, resource.slot, earlier, idFor);
        retainExtensionOrigins(state, earlierSources, { resourceIds: contentIds(kept), pages: [{ schemeId: beforeId, slot: resource.slot }] });
        clearExtensionCreditTarget(state, { schemeId: adoption.schemeId, slot: resource.slot });
        targets.resourceIds = contentIds(visiblePage(project, adoption.schemeId, resource.slot));
        targets.pages = [{ schemeId: adoption.schemeId, slot: resource.slot }];
        impacts.push(`保留当前${slotName}；原布局另存为“采用前 · ${name}”方案。${under(adoption.schemeId, parent)}`);
      } else {
        const content = pageContent(resource);
        const wanted = project.ui.activeInstanceId && schemeExists(project, project.ui.activeInstanceId) ? project.ui.activeInstanceId : 'base';
        if (adoption) {
          const { effective, components, settings, logic, prefabInstances } = adoption.previous;
          const earlier = { ...(effective ?? { components, settings: settings ?? {}, prefabInstances }), ...(logic ? { logic: { graphs: logic.graphs, variables: logic.variables, animations: logic.animations } } : {}) };
          const beforeId = idFor(`unlinked/before/${resource.id}`);
          const earlierSources = state.credits?.filter(credit => credit.resourceIds.some(id => contentIds(earlier).includes(id)) || credit.pages?.some(page => page.schemeId === adoption.schemeId && page.slot === resource.slot)) ?? [];
          const kept = keepPageVariation(project, `采用前 · ${name}`, beforeId, variationParent(project, wanted, resource.slot, earlier, []), resource.slot, earlier, idFor);
          retainExtensionOrigins(state, earlierSources, { resourceIds: contentIds(kept), pages: [{ schemeId: beforeId, slot: resource.slot }] });
          clearExtensionCreditTarget(state, { schemeId: adoption.schemeId, slot: resource.slot });
          impacts.push(`采用此页的界面方案已删除，将采用前备份另存为“采用前 · ${name}”。`);
        }
        const parent = variationParent(project, wanted, resource.slot, content, []);
        const copyId = idFor(`unlinked/copy/${resource.id}`);
        const kept = keepPageVariation(project, `项目副本 · ${name}`, copyId, parent, resource.slot, content, idFor);
        targets.resourceIds = contentIds(kept);
        targets.pages = [{ schemeId: copyId, slot: resource.slot }];
        impacts.push(`“${name}”保留为可编辑的独立界面方案。${under(wanted, parent)}`);
      }
    } else if (resource.kind === 'theme') {
      detachTheme(project, resource, impacts);
      if (resource.previous !== undefined) {
        clearExtensionCreditTarget(state, resource.slot);
        targets.themes = [resource.slot];
      }
    } else {
      targets.resourceIds = [resource.projectId];
      if (resource.kind === 'asset') assets++; else impacts.push(`“${name}”保留为作品自己的资源。`);
    }
    retainExtensionOrigins(state, managedResourceOrigins(entry, resource), targets);
  }
  if (assets) impacts.push(detach ? `${assets} 项素材保留为作品自己的资源。` : `移除随扩展加入的 ${assets} 项素材。`);
  state.installed = state.installed.filter(item => item.id !== entry.id);
  state.adoptions = state.adoptions.filter(item => item.packageId !== entry.id);
  for (const slot of keptContracts) syncPageContract(project, slot);
  checkGraphChanges(project, before, priorGraphs, removed);
  assertUnused(project, before, removed);
  // Kept content goes on reading the game values, so their parameters stay with it.
  const released = detach ? 0 : releaseGameData(project, state, entry.gameData?.added ?? [], impacts);
  impacts.push(`${released ? '作品的其他参数' : '作品参数'}与玩家存档不变；不删除磁盘素材或旧备份。`);
}

export function planExtension(original: Project, raw: ExtensionCommand, source?: ExtensionSource, development?: { fingerprint?: string; release: ExtensionManifest }): ExtensionPlan {
  const impacts: string[] = [];
  try {
    const request = extensionCommandSchema.safeParse(raw);
    if (!request.success) throw new Error('这项扩展操作的内容不完整或无效，请返回后重新选择。');
    const command = request.data;
    const candidate = structuredClone(original), state: ProjectExtensions = candidate.extensions ??= { formatVersion: 2, installed: [], adoptions: [] };
    const interactionConsumers = retainedInteractionConsumers(candidate);
    const installed = state.installed.find(item => item.id === command.packageId);
    let changed = true;
    if (command.kind === 'install') {
      if (development && (!installed || development.release.id !== command.packageId || development.fingerprint && !/^[a-f0-9]{64}$/.test(development.fingerprint))) throw new Error('请先添加对应发行版本，再挂载开发工程。');
      changed = install(candidate, state, command, source, impacts, development);
    }
    else if (!installed) throw new Error('当前项目未使用此扩展。');
    else if (command.kind === 'adopt' || command.kind === 'restore') {
      const resource = installed.resources.find(item => item.id === command.resourceId);
      changed = resource?.kind === 'theme' ? applyTheme(candidate, state, resource, command.kind, impacts) : applyPage(candidate, original, state, installed, command, impacts);
    }
    else if (command.kind === 'adopt-bundle') {
      const resources = checkedExtensionAppearance(candidate, installed, command.schemeId, command.resourceIds);
      changed = false;
      impacts.push(`整套采用：${installed.name}；页面范围为“${schemeName(candidate, command.schemeId)}”。`);
      impacts.push(`已选择：${resources.map(resource => resource.name).join('、')}。全部项目检查通过后才一起应用。`);
      for (const resource of resources) {
        const applied = resource.kind === 'theme' ? applyTheme(candidate, state, resource, 'adopt', impacts)
          : applyPage(candidate, original, state, installed, { kind: 'adopt', packageId: installed.id, resourceId: resource.id }, impacts);
        changed = applied || changed;
      }
      impacts.push('整套更改一起生效或一起取消；保留剧情、角色、剧情配乐和玩家存档。应用后尚未保存，可在主窗口的“编辑 → 撤销”中一次撤销本次替换。');
    }
    else uninstall(candidate, original, state, installed, command.kind === 'detach', impacts);
    if (!changed) return { canApply: true, changed: false, impacts, problems: [], candidate: original };
    assertRetainedInteractionContracts(original, candidate, interactionConsumers, componentDefinitionContract);
    requireProjectFormat(candidate, pageAndBindingFormat(candidate));
    if (!state.installed.length && !state.adoptions.length && !state.credits?.length) delete candidate.extensions;
    const parsed = projectSchema.safeParse(candidate);
    if (!parsed.success) throw new Error(`应用后工程无效（${parsed.error.issues[0].path.join('.')}）：${parsed.error.issues[0].message}`);
    const errors = (project: Project) => validateProject(project).filter(issue => issue.severity === 'error').map(issue => JSON.stringify(issue));
    const prior = new Set(errors(original));
    const added = errors(candidate).find(issue => !prior.has(issue));
    if (added) throw new Error(`此操作会破坏作品中的引用：${JSON.parse(added).message}`);
    return { canApply: true, changed: true, impacts, problems: [], candidate };
  } catch (error) { return { canApply: false, changed: false, impacts, problems: (error instanceof Error ? error.message : String(error)).split('\n') }; }
}
