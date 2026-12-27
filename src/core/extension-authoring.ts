/**
 * Making a package from a work: the chosen pages, components and blueprints, with what they
 * use, are copied into a small project of their own. The same rules that decide
 * whether a package can be added decide whether it can be made.
 */
import { z } from 'zod';
import { assetFiles, createProject, effectiveUiComponents, effectiveUiTheme, projectSchema, type Asset, type BlueprintGraph, type Project } from './model';
import { extensionManifestSchema, extensionPageSlots, extensionVersionSchema, packageIdSchema, packagePathProblem, type ExtensionManifest, type ExtensionPageSlot } from './extension-state';
import { packageContents, packagePageInterface, type PackageContents } from './extension-package';
import { pageName } from './extension-pages';
import { projectGraphs, setProjectGraphs } from './project-resources';
import { extensionThemeIds, extensionThemeNames, extensionThemeSlots, writeThemeSetting, type ExtensionThemeSlot } from './extension-theme';
import { retainResourceOrigins } from './extension-provenance';
import { pageAndBindingFormat, requireProjectFormat } from './project-format';
import { editorPageIdSchema, editorPageLimit } from './editor-page-schema';

export interface ExtensionSelection { pages: ExtensionPageSlot[]; blueprints: string[]; components?: string[]; themes?: ExtensionThemeSlot[]; flowStyles?: string[]; animationPresets?: string[]; clickPlans?: string[]; prefabs?: string[]; gamePresets?: string[]; dataTables?: string[]; editorPages?: string[] }
export interface ExtensionMetadata { id: string; name: string; version: string; author: string; license: string; description?: string }
export const extensionMetadataSchema = z.strictObject({
  id: packageIdSchema, name: z.string().trim().min(1).max(120), version: extensionVersionSchema,
  author: z.string().trim().min(1).max(120), license: z.string().trim().min(1).max(2000), description: z.string().trim().max(2000).default(''),
});
export const extensionSelectionSchema = z.strictObject({
  pages: z.array(z.enum(extensionPageSlots as [ExtensionPageSlot, ...ExtensionPageSlot[]])).max(extensionPageSlots.length),
  blueprints: z.array(z.string().regex(/^[a-z][a-z0-9_]{0,63}$/)).max(128).refine(ids => ids.length === new Set(ids).size, '不能重复选择同一张蓝图。'),
  components: z.array(z.string().regex(/^[a-z][a-z0-9_]{0,63}$/)).max(128).refine(ids => ids.length === new Set(ids).size, '不能重复选择同一个组件。').optional(),
  themes: z.array(z.enum(extensionThemeSlots)).max(extensionThemeSlots.length).refine(slots => slots.length === new Set(slots).size, '不能重复选择同一种主题项。').optional(),
  flowStyles: z.array(z.string().regex(/^[a-z][a-z0-9_]{0,63}$/)).max(128).refine(ids => ids.length === new Set(ids).size, '不能重复选择同一个节点外观预设。').optional(),
  animationPresets: z.array(z.string().regex(/^[a-z][a-z0-9_]{0,63}$/)).max(128).refine(ids => ids.length === new Set(ids).size, '不能重复选择同一个界面动画预设。').optional(),
  clickPlans: z.array(z.string().regex(/^[a-z][a-z0-9_]{0,63}$/)).max(128).refine(ids => ids.length === new Set(ids).size, '不能重复选择同一个点击步骤预设。').optional(),
  prefabs: z.array(z.string().regex(/^[a-z][a-z0-9_]{0,63}$/)).max(128).refine(ids => ids.length === new Set(ids).size, '不能重复选择同一个预制体。').optional(),
  gamePresets: z.array(z.string().regex(/^[a-z][a-z0-9_]{0,63}$/)).max(128).refine(ids => ids.length === new Set(ids).size, '不能重复选择同一个玩法预设。').optional(),
  dataTables: z.array(z.string().regex(/^[a-z][a-z0-9_]{0,63}$/)).max(128).refine(ids => ids.length === new Set(ids).size, '不能重复选择同一张数据表。').optional(),
  editorPages: z.array(editorPageIdSchema).max(editorPageLimit).refine(ids => ids.length === new Set(ids).size, '不能重复选择同一个编辑页。').optional(),
}).refine(selection => {
  const selectedGraphIds = [...selection.blueprints, ...selection.components ?? []];
  return selectedGraphIds.length === new Set(selectedGraphIds).size;
}, '同一个图资源不能同时按蓝图和组件重复分享。')
  .refine(selection => Object.values(selection).some(items => items?.length), '请至少选择一项要分享的内容。');

export function extensionIdFromProject(projectId: string) {
  return `author.${projectId.slice(0, 70).replaceAll('_', '-')}`;
}

/** Pages of the current interface scheme that have a layout of their own to share. */
export function shareablePages(project: Project): { slot: ExtensionPageSlot; name: string; controls: number; stageViewport?: true; native?: true; pageInterface?: true }[] {
  const theme = effectiveUiTheme(project.ui), components = effectiveUiComponents(project.ui);
  return extensionPageSlots.flatMap(slot => {
    if (theme.disabledPages?.includes(slot)) return [];
    const settings = theme.pages?.[slot], controls = components.filter(component => component.page === slot).length;
    const stageOnly = slot === 'say' && !!settings?.stageViewport && !controls;
    const definition = packagePageInterface(project, slot), native = settings?.layout !== 'custom';
    const hasPorts = !!(definition?.inputs.length || definition?.outputs.length);
    if (!(stageOnly || native && !controls && hasPorts || !native && controls)) return [];
    return [{ slot, name: pageName(slot), controls, ...(stageOnly ? { stageViewport: true as const } : {}), ...(native ? { native: true as const } : {}), ...(hasPorts ? { pageInterface: true as const } : {}) }];
  });
}

/** Standalone blueprints an author can offer by name. Page event graphs travel with their page instead. */
export function shareableBlueprints(project: Project): { id: string; name: string }[] {
  return projectGraphs(project).filter(graph => graph.kind !== 'ui' && !graph.componentDefinition).map(graph => ({ id: graph.id, name: graph.name }));
}

export function shareableComponents(project: Project): { id: string; name: string; implementation: 'blueprint' | 'script'; actionModule: boolean }[] {
  return projectGraphs(project).filter(graph => graph.kind !== 'ui' && !!graph.componentDefinition)
    .map(graph => ({ id: graph.id, name: graph.name, implementation: graph.script ? 'script' as const : 'blueprint' as const, actionModule: graph.actionModule?.version === 1 }));
}

export function normalizeExtensionSelection(project: Project, selection: ExtensionSelection): ExtensionSelection {
  const definitions = new Set(projectGraphs(project).filter(graph => graph.componentDefinition).map(graph => graph.id));
  const blueprints = selection.blueprints.filter(id => !definitions.has(id));
  const components = [...selection.components ?? [], ...selection.blueprints.filter(id => definitions.has(id))];
  return components.length ? { ...selection, blueprints, components } : selection;
}

export function shareableFlowStyles(project: Project): { id: string; name: string }[] {
  return (project.ui.flowStyles ?? []).map(style => ({ id: style.id, name: style.name }));
}

export function shareableAnimationPresets(project: Project): { id: string; name: string }[] {
  return (project.ui.animationPresets ?? []).map(({ id, name }) => ({ id, name }));
}

export function shareableClickPlans(project: Project): { id: string; name: string }[] {
  return (project.ui.clickPlans ?? []).filter(plan => plan.reusable).map(({ id, name }) => ({ id, name }));
}

export function uiActionAdditionSources(project: Project) {
  const installed = new Map(project.extensions?.installed.flatMap(extension => extension.resources.map(resource => [resource.projectId, extension] as const)));
  const identify = <T extends { id: string }>(item: T) => {
    const extension = installed.get(item.id);
    return { item, source: extension ? 'extension' as const : 'mine' as const, extensionId: extension?.id, extensionName: extension?.name };
  };
  return {
    plans: (project.ui.clickPlans ?? []).filter(plan => plan.reusable).map(identify),
    modules: projectGraphs(project).filter(graph => graph.actionModule?.version === 1 && graph.componentDefinition?.version === 2).map(identify),
  };
}

export function shareablePrefabs(project: Project): { id: string; name: string }[] {
  return (project.ui.prefabs ?? []).map(prefab => ({ id: prefab.id, name: prefab.name }));
}

export function shareableGamePresets(project: Project): { id: string; name: string }[] {
  return (project.gamePresets ?? []).map(({ id, name }) => ({ id, name }));
}

export function shareableEditorPages(project: Project): { id: string; name: string }[] {
  return (project.editorPages ?? []).map(({ id, name }) => ({ id, name }));
}

export interface ExtensionDraft { problems: string[]; contents?: PackageContents; manifest?: Omit<ExtensionManifest, 'project' | 'files'> }

/** What the package would contain, before any file has been read. */
export function draftExtension(project: Project, selection: ExtensionSelection, metadata: ExtensionMetadata): ExtensionDraft {
  const problems: string[] = [];
  const described = extensionMetadataSchema.safeParse(metadata), chosen = extensionSelectionSchema.safeParse(normalizeExtensionSelection(project, selection));
  if (!described.success) problems.push(described.error.issues[0].path[0] === 'id' ? '扩展编号格式无效，请使用小写字母开头的英文、数字、点或连字符。'
    : described.error.issues[0].path[0] === 'version' ? '版本号需要三段数字，例如 1.0.0。' : '请填写名称、作者和许可。');
  if (!chosen.success) problems.push(chosen.error.issues[0].message);
  if (!described.success || !chosen.success) return { problems };
  const graphs = new Map(projectGraphs(project).map(graph => [graph.id, graph]));
  const provides: ExtensionManifest['provides'] = [
    ...chosen.data.pages.map(slot => ({ kind: 'page' as const, id: `page_${slot.toLowerCase()}`, name: pageName(slot), slot, ...(project.ui.activeInstanceId ? { scheme: project.ui.activeInstanceId } : {}) })),
    ...chosen.data.blueprints.map(id => ({ kind: 'blueprint' as const, id, name: graphs.get(id)?.name ?? id })),
    ...(chosen.data.components ?? []).map(id => ({ kind: 'component' as const, id, name: graphs.get(id)?.name ?? id })),
    ...(chosen.data.themes ?? []).map(slot => ({ kind: 'theme' as const, id: extensionThemeIds[slot], name: extensionThemeNames[slot], slot })),
    ...(chosen.data.flowStyles ?? []).map(id => ({ kind: 'flowStyle' as const, id, name: project.ui.flowStyles?.find(style => style.id === id)?.name ?? id })),
    ...(chosen.data.animationPresets ?? []).map(id => ({ kind: 'animationPreset' as const, id, name: project.ui.animationPresets?.find(preset => preset.id === id)?.name ?? id })),
    ...(chosen.data.clickPlans ?? []).map(id => ({ kind: 'clickPlan' as const, id, name: project.ui.clickPlans?.find(plan => plan.id === id)?.name ?? id })),
    ...(chosen.data.prefabs ?? []).map(id => ({ kind: 'prefab' as const, id, name: project.ui.prefabs?.find(prefab => prefab.id === id)?.name ?? id })),
    ...(chosen.data.gamePresets ?? []).map(id => ({ kind: 'gamePreset' as const, id, name: project.gamePresets?.find(preset => preset.id === id)?.name ?? id })),
    ...(chosen.data.dataTables ?? []).map(id => ({ kind: 'dataTable' as const, id, name: project.dataTables?.find(table => table.id === id)?.name ?? id })),
    ...(chosen.data.editorPages ?? []).map(id => ({ kind: 'editorPage' as const, id, name: project.editorPages?.find(page => page.id === id)?.name ?? id })),
  ];
  const manifest = (bindings: ExtensionManifest['bindings']) => ({ format: 'vns-extension' as const, formatVersion: 2 as const, ...described.data, dependencies: [], bindings, provides });
  const contents = packageContents({ manifest: { ...manifest([]), project: '0'.repeat(64), files: [] }, project }, true);
  if (contents.problems.length) return { problems: contents.problems };
  const parsed = extensionManifestSchema.omit({ project: true, files: true }).safeParse(manifest(contents.bindings));
  if (!parsed.success) return { problems: [`扩展信息无效：${parsed.error.issues[0].message}`] };
  return { problems: [], contents, manifest: parsed.data };
}

const fnv = (text: string) => { let hash = 2166136261; for (const char of text) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619) >>> 0; return hash.toString(36); };
const portable = (file: string) => file.replaceAll('\\', '/');
/** Where a file sits inside the package folder: by content, so two assets sharing a file ship it once. */
export const packageFilePath = (sha256: string, file: string) => `assets/${sha256}${file.slice(file.lastIndexOf('.')).toLowerCase()}`;

export interface BuiltExtension { problems: string[]; manifest?: Omit<ExtensionManifest, 'project'>; project?: Project; files?: { asset: Asset; source: string; path: string }[] }
export interface ExtensionBuildOptions {
  assetPath?: (asset: Asset, source: string, digest: string) => string;
  organize?: (built: Project) => void;
}

/**
 * The package's project and manifest. `hashes` gives the SHA-256 of each asset
 * file by the path the work stores it under. The same work, selection and
 * metadata always produce the same package.
 */
export function buildExtension(project: Project, selection: ExtensionSelection, metadata: ExtensionMetadata, hashes: Readonly<Record<string, string>>, options: ExtensionBuildOptions = {}): BuiltExtension {
  const draft = draftExtension(project, selection, metadata);
  if (!draft.contents || !draft.manifest) return { problems: draft.problems };
  const problems: string[] = [], files: NonNullable<BuiltExtension['files']> = [], destinations = new Map<string, { path: string; digest: string }>();
  const placed = (asset: Asset, file: string) => {
    const digest = hashes[portable(file)];
    if (!digest) { problems.push(`没有读到素材“${asset.name}”的文件：${portable(file)}`); return file; }
    const path = options.assetPath ? options.assetPath(asset, portable(file), digest) : packageFilePath(digest, file);
    const newProblem = !path.startsWith('assets/') || path.slice(path.lastIndexOf('.')) !== file.slice(file.lastIndexOf('.')).toLowerCase() || packagePathProblem(path);
    if (newProblem) { problems.push(`素材“${asset.name}”的导出路径无效：${path}`); return file; }
    const key = path.toLowerCase(), prior = destinations.get(key);
    if (prior && (prior.digest !== digest || prior.path !== path)) problems.push(`扩展素材导出路径重复：${path}`);
    if (!prior) { files.push({ asset, source: file, path }); destinations.set(key, { path, digest }); }
    return path;
  };
  // Fixed identities for the parts every project must have keep the package reproducible.
  const base = createProject(draft.manifest.name), key = fnv(draft.manifest.id);
  const [start, passage, end] = base.nodes, scene = `pkg_scene_${key}`, chapter = `pkg_chapter_${key}`;
  const built: Project = { ...base, id: `pkg_${key}`, width: project.width, height: project.height,
    chapters: [{ id: chapter, name: base.chapters[0].name }], scenes: [{ id: scene, chapterId: chapter, name: base.scenes[0].name }], entryId: `pkg_start_${key}`,
    nodes: [
      { ...start, id: `pkg_start_${key}`, sceneId: scene, ...(start.kind === 'start' ? { next: `pkg_passage_${key}` } : {}) },
      { ...passage, id: `pkg_passage_${key}`, sceneId: scene, ...(passage.kind === 'passage' ? { next: `pkg_end_${key}`, lines: [{ id: `pkg_line_${key}`, text: '', actions: [] }] } : {}) },
      { ...end, id: `pkg_end_${key}`, sceneId: scene },
    ] as Project['nodes'],
    variables: [
      ...draft.manifest.bindings.map(binding => {
        const variable = project.variables.find(item => item.id === binding.id)!;
        return { id: variable.id, name: variable.name, type: variable.type, ...(variable.type === 'asset' ? { assetKind: variable.assetKind } : {}),
          initial: variable.type === 'asset' ? '' : variable.initial, persistent: variable.persistent };
      }),
      // Game data stays what it is; the group it was filed under belongs to the work.
      ...draft.contents.gameData.map(item => {
        const { parameterSetId: _set, ...variable } = project.variables.find(variable => variable.id === item.id)!;
        return structuredClone(variable);
      }),
    ],
  };
  const graphs: BlueprintGraph[] = [];
  for (const resource of draft.contents.resources) {
    if (resource.kind === 'page') {
      const logic = resource.content.logic;
      built.ui.components.push(...structuredClone(resource.content.components));
      if (resource.content.prefabInstances?.length) (built.ui.prefabInstances ??= []).push(...structuredClone(resource.content.prefabInstances));
      (built.ui.pages ??= {})[resource.slot] = structuredClone(resource.content.settings);
      if (resource.content.pageInterface) (built.ui.pageInterfaces ??= {})['ui:' + resource.slot] = structuredClone(resource.content.pageInterface);
      // What the page does is stored where a project keeps it for a page of its own.
      graphs.push(...structuredClone(logic?.graphs ?? []));
      if (logic?.variables.length) (built.ui.pageVariables ??= {})['ui:' + resource.slot] = structuredClone(logic.variables);
      if (logic?.animations.length) (built.ui.animations ??= []).push(...structuredClone(logic.animations));
    } else if (resource.kind === 'gamePage') {
      const { page, logic, pageInterface, prefabInstances } = structuredClone(resource.content);
      built.ui.customPages.push(page);
      if (pageInterface) (built.ui.pageInterfaces ??= {})[page.id] = pageInterface;
      graphs.push(...logic?.graphs ?? []);
      if (logic?.variables.length) (built.ui.pageVariables ??= {})[page.id] = logic.variables;
      if (logic?.animations.length) (built.ui.animations ??= []).push(...logic.animations);
      if (prefabInstances?.length) (built.ui.prefabInstances ??= []).push(...prefabInstances);
    } else if (resource.kind === 'gamePreset') (built.gamePresets ??= []).push(structuredClone(resource.content));
    else if (resource.kind === 'dataTable') (built.dataTables ??= []).push(structuredClone(resource.content));
    else if (resource.kind === 'editorPage') (built.editorPages ??= []).push(structuredClone(resource.content));
    else if (resource.kind === 'theme') writeThemeSetting(built.ui, resource.slot, resource.content);
    else if (resource.kind === 'flowStyle') (built.ui.flowStyles ??= []).push(structuredClone(resource.content));
    else if (resource.kind === 'animationPreset') (built.ui.animationPresets ??= []).push(structuredClone(resource.content));
    else if (resource.kind === 'clickPlan') (built.ui.clickPlans ??= []).push(structuredClone(resource.content));
    else if (resource.kind === 'prefab') { (built.ui.prefabs ??= []).push(structuredClone(resource.content)); requireProjectFormat(built, 11); }
    else if (resource.kind === 'blueprint') graphs.push(structuredClone(resource.graph));
    else {
      const { sourcePath: _source, externalPath: _external, externalFiles: _files, ...asset } = resource.asset;
      built.assets.push({ ...asset, path: placed(resource.asset, asset.path),
        ...(asset.spine ? { spine: { ...asset.spine, atlasPath: placed(resource.asset, asset.spine.atlasPath), pages: asset.spine.pages.map(page => ({ ...page, path: placed(resource.asset, page.path) })) } } : {}) });
    }
  }
  setProjectGraphs(built, graphs);
  options.organize?.(built);
  const { id, name, version, author, license } = draft.manifest;
  for (const resource of draft.contents.resources) retainResourceOrigins(built, { ...resource, sources: [...(resource.sources ?? []), { id, name, version, author, license }] });
  if (built.extensions?.credits?.length) requireProjectFormat(built, 9);
  if (problems.length) return { problems };
  requireProjectFormat(built, pageAndBindingFormat(built));
  const valid = projectSchema.safeParse(built);
  if (!valid.success) return { problems: [`扩展内容无效（${valid.error.issues[0].path.join('.')}）：${valid.error.issues[0].message}`] };
  const manifest = { ...draft.manifest, provides: draft.manifest.provides.map(item => item.kind === 'page' ? (({ scheme: _scheme, ...page }) => page)(item) : item),
    files: files.map(file => ({ path: file.path, sha256: hashes[portable(file.source)] })).sort((first, second) => first.path.localeCompare(second.path)) };
  // What was made must read back as the same package.
  const check = packageContents({ manifest: { ...manifest, project: '0'.repeat(64) }, project: valid.data });
  if (check.problems.length) return { problems: check.problems };
  return { problems: [], manifest, project: valid.data, files };
}

/** The work's files the package needs, as the work stores them. */
export function extensionSourceFiles(contents: PackageContents): { asset: Asset; file: string }[] {
  return contents.resources.flatMap(resource => resource.kind === 'asset' ? assetFiles(resource.asset).map(file => ({ asset: resource.asset, file })) : []);
}
