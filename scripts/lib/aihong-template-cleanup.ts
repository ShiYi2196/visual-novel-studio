import { isDeepStrictEqual } from 'node:util';
import { assetCategoryNames, resourceFolderTrail } from '../../src/core/asset-library';
import type { Asset, Project, UiComponent } from '../../src/core/model';
import { projectIdentities, projectReferences, projectShape, referenceContext, rewriteReferences, undescribedIdentities, type CollectedReference, type ReferenceKind } from '../../src/core/project-references';
import { reparentUiComponent } from '../../src/core/ui-hierarchy';
import { uiPageNames } from '../../src/core/ui-names';

const sharedNavigationPages = new Set(['gallery', 'musicRoom', 'voiceCollection']);
const categoryRootIds = new Set([
  'folder_ebeebb6c7b844485a1e549d7bfc18bc6', 'folder_c2121544bb3742ad8731651fcf8a3fb3',
  'folder_1e2ae47de27847a7a154f4a09f3b2ba6', 'folder_b3c8eecc0aa7463fac74e565afea1780',
]);

const musicAliases = [
  ['ai_music_room_1', 'ai_story_music_city'], ['ai_music_room_7', 'ai_story_music_wine'], ['ai_music_room_9', 'ai_story_music_memory'],
] as const;

export const aihongImageAliases = [
  ['ai_ui_46f5e26b757b7c56', 'ai_ui_c0a911ea261b03db'],
  ['ai_ui_534e9ab9eba041de', 'ai_ui_8bfb06cb96d911a1'], ['ai_ui_740a85ff05471952', 'ai_ui_d030d9b3fa6929af'],
  ['ai_ui_14d8e574246c60b8', 'ai_ui_6860406b8d6940f1'], ['ai_ui_66a289483b9e0fd9', 'ai_ui_6860406b8d6940f1'],
] as const;

const emptyImageStyle = {
  background: '#00000000', hoverBackground: '#00000000', pressedBackground: '#00000000',
  selectedBackground: '#00000000', disabledBackground: '#00000000',
};

function unnamedReference(project: Project, id: string, kind: ReferenceKind) {
  const context = referenceContext(projectIdentities(project), project.variables, project);
  return undescribedIdentities(project, projectShape, new Set([id]), context).some(found => !found.path.includes('contentBrowser')) ||
    projectReferences(project).some(ref => ref.role === 'use' && ref.id === id && ref.kind !== kind);
}

function isReferencedOutsideFolder(project: Project, id: string, kind: ReferenceKind, literal?: string, allow?: (reference: CollectedReference) => boolean) {
  return projectReferences(project).some(ref => ref.role === 'use' && ref.id === id && ref.kind === kind && !ref.path.includes('assignments') && !allow?.(ref)) ||
    unnamedReference(project, id, kind) || (literal ? JSON.stringify({ ...project, blueprints: project.blueprints.filter(graph => graph.id !== id), contentBrowser: undefined }).includes(literal) : false);
}

function canMerge(project: Project, from: Asset, to: Asset, fingerprints: ReadonlyMap<string, string>) {
  if (from.externalPath || from.externalFiles || to.externalPath || to.externalFiles || project.extensions?.installed.length || project.extensions?.adoptions.length) return false;
  if (unnamedReference(project, from.id, 'asset')) return false;
  const { id: fromId, name: fromName, path: fromPath, ...fromShape } = from;
  const { id: toId, name: toName, path: toPath, ...toShape } = to;
  if (!isDeepStrictEqual(fromShape, toShape)) return false;
  if (fromPath === toPath) return fromName === toName;
  const fingerprint = fingerprints.get(fromPath);
  return from.category === 'ui' && !!fingerprint && fingerprint === fingerprints.get(toPath) &&
    !JSON.stringify({ ...project, assets: [], contentBrowser: undefined }).includes(fromPath);
}

function mergeAssets(project: Project, fingerprints: ReadonlyMap<string, string>) {
  const replacements = new Map<string, string>();
  for (const [fromId, toId] of [...musicAliases, ...aihongImageAliases]) {
    const from = project.assets.find(asset => asset.id === fromId), to = project.assets.find(asset => asset.id === toId);
    if (from && to && canMerge(project, from, to, fingerprints)) replacements.set(fromId, toId);
  }
  if (!replacements.size) return { project, replacements };
  const assignments = project.contentBrowser?.assignments;
  for (const [from, to] of replacements) {
    if (assignments?.[`asset:${from}`] && assignments[`asset:${to}`]) delete assignments[`asset:${from}`];
  }
  const context = referenceContext(projectIdentities(project), project.variables, project);
  project = rewriteReferences(project, projectShape, ref => ref.kind === 'asset' && ref.role === 'use' ? replacements.get(ref.id) : undefined, context);
  project.assets = project.assets.filter(asset => !replacements.has(asset.id));
  if (project.contentBrowser) project.contentBrowser.favorites = [...new Set(project.contentBrowser.favorites)];
  return { project, replacements };
}

function removeEmptyLegacyImages(project: Project) {
  const removed: string[] = [];
  const fields = new Set(['id', 'objectId', 'kind', 'page', 'name', 'text', 'style', 'x', 'y', 'width', 'height']);
  const components = project.ui.components;
  project.ui.components = components.filter(component => {
    if (!component.id.startsWith('ai_') || component.id !== component.objectId?.replace(/_owner$/, '_visual') ||
      component.kind !== 'image' || component.name !== '图像' || component.text ||
      Object.keys(component).some(field => !fields.has(field)) || !isDeepStrictEqual(component.style, emptyImageStyle) ||
      !components.some(image => image !== component && image.objectId === component.objectId && image.kind === 'image' && !!image.assetId) ||
      isReferencedOutsideFolder(project, component.id, 'component')) return true;
    removed.push(component.id);
    return false;
  });
  return removed;
}

function groupSettingsLabels(project: Project) {
  const moved: { id: string; parentId: string }[] = [];
  const viewport = { width: project.width, height: project.height };
  const page = project.ui.components.filter(component => component.page === 'preferences');
  for (const heading of page.filter(component => component.id.startsWith('ai_settings_heading_') && component.id.endsWith('_background_owner'))) {
    const label = page.find(component => component.id === heading.id.replace('_background_owner', '_owner'));
    const ownMountedPart = (owner: UiComponent, kind: 'image' | 'text') => ({ path }: CollectedReference) => {
      if (path.length !== 4 || path[0] !== 'ui' || path[1] !== 'components' || typeof path[2] !== 'number' || path[3] !== 'objectId') return false;
      const part = project.ui.components[path[2]];
      return part?.id === owner.id.replace(/_owner$/, '') && part.objectId === owner.id && part.page === owner.page && part.kind === kind;
    };
    if (!heading.objectRoot || !label?.objectRoot || heading.parentId || label.parentId || heading.layout || label.layout ||
      heading.editor?.locked || label.editor?.locked || heading.controller || heading.scriptBehaviors?.length ||
      heading.visible !== undefined || heading.active !== undefined || heading.visibleWhen || heading.propertyControls || heading.style?.opacity !== undefined || heading.style?.playerOpacity ||
      heading.layer !== label.layer || page.indexOf(label) !== page.indexOf(heading) + 1 ||
      isReferencedOutsideFolder(project, heading.id, 'component', undefined, ownMountedPart(heading, 'image')) ||
      isReferencedOutsideFolder(project, label.id, 'component', undefined, ownMountedPart(label, 'text'))) continue;
    if (page.some(component => component.id !== label.id && component.parentId === heading.id)) continue;
    const change = reparentUiComponent(page, label.id, heading.id, viewport);
    Object.assign(label, change, { inheritState: false });
    heading.name = label.name;
    label.name = '标题文字';
    moved.push({ id: label.id, parentId: heading.id });
  }
  return moved;
}

function organizeLibrary(project: Project) {
  const state = project.contentBrowser;
  if (!state) return;
  const uiRoot = state.folders.find(folder => folder.category === 'ui' && !folder.parentId);
  const assignments = state.assignments;
  const usedPages = new Map<string, Set<string>>();
  for (const ref of projectReferences(project)) {
    if (ref.role !== 'use' || ref.kind !== 'asset' || ref.path[0] === 'contentBrowser') continue;
    const page = ref.path[0] === 'ui' && ref.path[1] === 'components' && typeof ref.path[2] === 'number' ? project.ui.components[ref.path[2]]?.page
      : ref.path[0] === 'ui' && ref.path[1] === 'pages' && typeof ref.path[2] === 'string' ? ref.path[2] : undefined;
    const sources = usedPages.get(ref.id) ?? new Set<string>();
    sources.add(page ?? 'shared'); usedPages.set(ref.id, sources);
  }
  for (const asset of project.assets) {
    if (asset.category !== 'ui' || !uiRoot) continue;
    const key = `asset:${asset.id}`, trail = resourceFolderTrail(project, assignments[key]);
    if (trail.length && (trail[0]?.id !== uiRoot.id || (trail.length > 1 && !/^template-\d+$/.test(trail[1].name)))) continue;
    const pages = [...(usedPages.get(asset.id) ?? [])];
    const name = pages.length === 0 ? '备用素材' : pages.every(page => sharedNavigationPages.has(page)) ? '收藏与鉴赏'
      : pages.length > 1 || pages[0] === 'shared' ? '共用' : uiPageNames[pages[0] as UiComponent['page']] ?? '共用';
    const categoryKey = name === '备用素材' ? 'spare' : name === '收藏与鉴赏' ? 'collection' : name === '共用' ? 'shared' : pages[0];
    let folder = state.folders.find(folder => folder.parentId === uiRoot.id && folder.name === name);
    if (!folder) {
      const id = `ai_folder_ui_${categoryKey.toLowerCase()}`;
      if (state.folders.some(folder => folder.id === id) || state.folders.length >= 512) throw new Error('哀鸿模板素材目录标识或数量冲突。');
      folder = { id, name, parentId: uiRoot.id }; state.folders.push(folder);
    }
    assignments[key] = folder.id;
  }
  const legacyChapterFolders = new Set(['ai_folder_ch1', 'ai_folder_ch2']);
  for (const [key, id] of Object.entries(assignments)) if (key.startsWith('scene:ai_scene_') && legacyChapterFolders.has(id)) delete assignments[key];
  if (assignments['blueprint:blueprint_d64eaedd31c84d6798b9e5e3d8d4759d'] && !project.blueprints.some(graph => graph.id === 'blueprint_d64eaedd31c84d6798b9e5e3d8d4759d')) {
    delete assignments['blueprint:blueprint_d64eaedd31c84d6798b9e5e3d8d4759d'];
  }
  const retired = new Set([...categoryRootIds, ...legacyChapterFolders, 'ai_folder_story', 'folder_5030ccf9a59b4226af5e0fec6240bbf6']);
  if (uiRoot) for (const folder of state.folders) {
    const trail = resourceFolderTrail(project, folder.id);
    if (trail[0]?.id === uiRoot.id && /^template-\d+$/.test(trail[1]?.name ?? '') && (trail.length === 2 || trail.length === 3 && folder.name === 'assets')) retired.add(folder.id);
  }
  for (;;) {
    const count = state.folders.length;
    state.folders = state.folders.filter(folder => !retired.has(folder.id) || (folder.category && folder.name !== assetCategoryNames[folder.category]) ||
      state.folders.some(child => child.parentId === folder.id) || Object.values(assignments).includes(folder.id));
    if (state.folders.length === count) break;
  }
  const blueprintFolder = state.folders.find(folder => folder.id === 'ai_folder_blueprints' && folder.name === '02 蓝图');
  if (blueprintFolder && !state.folders.some(folder => !folder.parentId && folder.name === '蓝图')) blueprintFolder.name = '蓝图';
}

export function organizeAihongTemplate(source: Project, fingerprints: ReadonlyMap<string, string> = new Map()) {
  const { project, replacements } = mergeAssets(structuredClone(source), fingerprints);
  const removedComponents = removeEmptyLegacyImages(project);
  const groupedObjects = groupSettingsLabels(project);
  const graph = project.blueprints.find(graph => graph.id === 'ai_settings_confirmation' && graph.name === '设置示例 · 确认语音延续');
  const removedBlueprints: string[] = [];
  if (graph && !isReferencedOutsideFolder(project, graph.id, 'graph', graph.callName ?? graph.name)) {
    project.blueprints = project.blueprints.filter(item => item !== graph);
    if (project.contentBrowser) delete project.contentBrowser.assignments[`blueprint:${graph.id}`];
    removedBlueprints.push(graph.id);
  }
  organizeLibrary(project);
  const before = source.contentBrowser, after = project.contentBrowser;
  const assignmentKeys = [...new Set([...Object.keys(before?.assignments ?? {}), ...Object.keys(after?.assignments ?? {})])];
  return { project, summary: {
    mergedAssets: [...replacements].map(([from, to]) => ({ from, to })), removedComponents, groupedObjects, removedBlueprints,
    foldersAdded: after?.folders.filter(folder => !before?.folders.some(previous => previous.id === folder.id)) ?? [],
    foldersRemoved: before?.folders.filter(folder => !after?.folders.some(next => next.id === folder.id)) ?? [],
    foldersRenamed: after?.folders.flatMap(folder => {
      const previous = before?.folders.find(item => item.id === folder.id);
      return previous && previous.name !== folder.name ? [{ id: folder.id, from: previous.name, to: folder.name }] : [];
    }) ?? [],
    assignments: assignmentKeys.flatMap(key => {
      const from = before?.assignments[key], to = after?.assignments[key];
      return from !== to ? [{ key, from, to }] : [];
    }),
  } };
}

export type AihongCleanupSummary = ReturnType<typeof organizeAihongTemplate>['summary'];
