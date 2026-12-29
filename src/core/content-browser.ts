import { cloneData } from "./project-mutation";
import { gameRuntimeDisplayName, gameRuntimeResourceName } from './game-runtime-schema';
import { unboundPlayerPreferences } from './game-runtime';
import { graphResourceKey, isTimelineResource, projectGraphs, withProjectGraphs, setProjectGraphs } from './project-resources';
import { makeId, type Asset, type BlueprintGraph, type Project } from './model';
import { blueprintKindNames } from './blueprint';
import { builtinParameterSets, gameParametersId, parameterSets, parameterSetFor, removeParameterSet, renameParameterSet } from './parameter-sets';
import { categoryAcceptsKind, folderCategory, projectAssetRootId } from './asset-library';
import { blueprintCallName, renameBlueprint, blueprintCommandReference } from './blueprint-names';
import { collectReferences, dataTableShape, projectIdentities, projectShape, referenceContext, rewriteReferences, type ReferenceKind, type ReferencePath } from './project-references';
import { dataTableProjectFormat, requireProjectFormat, tableRowReferenceProjectFormat } from './project-format';
import { createEmptyDataTable, createItemTable, type DataTable } from './data-table';
import { packageGraphContent, packagePageGraphs } from './content-package-page-graphs';
import { renameUiPage, uiPageContentKey } from './ui-pages';
import { uiAuthoringPages } from './ui-page-authoring-visibility';
import { projectPrivateUiEventGraphIds } from './ui-page-asset-document';
import { editorPageExtension, renameEditorPage } from './editor-pages';
export { uiPageContentKey, uiPageContentKeyPrefix } from './ui-pages';

export type ContentKind = Asset['kind'] | 'blueprint' | 'component' | 'timeline' | 'character' | 'variable' | 'parameterSet' | 'dataTable' | 'prefab' | 'uiPage' | 'editorPage' | 'gameRuntime';
export type UiPageContentView = 'design' | 'events' | 'animation';
export const uiPageContentViewNames: Record<UiPageContentView, string> = { design: '设计', events: '事件图', animation: '动画' };
export interface ContentItem { key: string; id: string; kind: ContentKind; name: string; detail: string; assetId?: string; path?: string; callName?: string; readOnly?: true; pageOwned?: true; extensionManaged?: true }
export const contentKindNames: Record<ContentKind, string> = { image: '图片', audio: '音频', video: '视频', font: '字体', spine: '骨骼动画', script: '脚本', blueprint: '蓝图', component: '组件', timeline: '时间轴预设', character: '角色', variable: '状态', parameterSet: '参数集', dataTable: '数据表', prefab: '控件预制体', uiPage: '界面蓝图', editorPage: '编辑页', gameRuntime: gameRuntimeResourceName };
export const canOrganizeContent = (item: ContentItem) => !item.readOnly && !item.pageOwned;
export const canRenameContent = (item: ContentItem) => canOrganizeContent(item) && !item.extensionManaged;
export const canRemoveContent = (item: ContentItem) => canRenameContent(item) && item.kind !== 'uiPage' && item.kind !== 'gameRuntime' && !(item.kind === 'parameterSet' && builtinParameterSets.some(set => set.id === item.id));

export function graphContentItem(graph: BlueprintGraph, callers?: string[]): ContentItem {
  const timeline = isTimelineResource(graph), callName = blueprintCallName(graph);
  const kind = timeline ? 'timeline' : graph.componentDefinition ? 'component' : 'blueprint';
  const detail = timeline ? `${graph.timeline?.tracks.length ?? 0} 轨道 · ${graph.exposedInputs.length} 参数${callers?.length ? ` · 调用方：${callers.join('、')}` : ''}`
    : graph.componentDefinition ? `${graph.script ? '脚本实现' : '蓝图实现'} · ${graph.exposedInputs.length} 个字段 · @${callName}` : graph.script ? `脚本函数 · ${graph.exposedInputs.length} 输入 · @${callName}` : `${blueprintKindNames[graph.kind]} · ${graph.nodes.length} 节点 · @${callName}`;
  return { key: graphResourceKey(graph), id: graph.id, kind, name: graph.name, callName, detail };
}

export function projectContent(project: Project): ContentItem[] {
  const sets = parameterSets(project), setIds = new Set(sets.map(set => set.id)), parameterCounts = new Map<string, number>();
  parameterCounts.set(gameParametersId, unboundPlayerPreferences(project).length);
  for (const variable of project.variables) {
    if (variable.source) continue;
    const id = variable.parameterSetId && setIds.has(variable.parameterSetId) ? variable.parameterSetId : builtinParameterSets[0].id;
    parameterCounts.set(id, (parameterCounts.get(id) ?? 0) + 1);
  }
  const graphs = projectGraphs(project), privateEvents = projectPrivateUiEventGraphIds(project, graphs);
  const listedGraphs = graphs.filter(graph => !privateEvents.has(graph.id)), graphIds = new Set(graphs.map(graph => graph.id));
  const timelineIds = new Set(listedGraphs.filter(isTimelineResource).map(graph => graph.id));
  const timelineCallers = new Map<string, string[]>();
  if (timelineIds.size) for (const graph of graphs) {
    const targets = new Set<string>();
    for (const node of graph.nodes) {
      const target = node.properties.graphId;
      if (typeof target === 'string' && target !== graph.id && timelineIds.has(target)) targets.add(target);
    }
    for (const target of targets) {
      const names = timelineCallers.get(target) ?? [];
      names.push(graph.name); timelineCallers.set(target, names);
    }
  }
  return [
    ...(project.gameRuntime ? [{ key: 'gameRuntime:game_runtime', id: 'game_runtime', kind: 'gameRuntime' as const, name: gameRuntimeDisplayName(project.gameRuntime), detail: `${project.gameRuntime.objects.length} 个常驻对象` }] : []),
    ...project.assets.map(a => ({ key: `asset:${a.id}`, id: a.id, kind: a.kind, name: a.name, assetId: a.id, path: a.path,
      detail: a.width && a.height ? `${a.width} × ${a.height}` : a.kind === 'spine' ? `${a.spine?.animations.length ?? 0} 段动画` : contentKindNames[a.kind] })),
    ...listedGraphs.map(graph => graphContentItem(graph, timelineCallers.get(graph.id))),
    ...(project.dataTables ?? []).map(table => ({ key: 'dataTable:' + table.id, id: table.id, kind: 'dataTable' as const, name: table.name,
      detail: [table.structure.name, table.rows.length + ' 行 · ' + table.structure.columns.length + ' 列', table.description].filter(Boolean).join(' · ') })),
    ...(project.extensions?.installed ?? []).flatMap(record => [...packagePageGraphs(record).values()].filter(({ graph }) => !graphIds.has(graph.id)).map(preview => packageGraphContent(record.id, preview))),
    ...uiAuthoringPages(project).map(page => ({ key: uiPageContentKey(page.id), id: page.id, kind: 'uiPage' as const, name: page.name,
      detail: `界面蓝图 · ${page.template ? '内置页面' : '自定义页面'}${page.disabled ? ' · 已停用' : ''}` })),
    ...(project.editorPages ?? []).map(page => ({ key: `editorPage:${page.id}`, id: page.id, kind: 'editorPage' as const, name: page.name,
      detail: [`${page.presetIds.length} 个起步模板`, page.description].filter(Boolean).join(' · '),
      ...(editorPageExtension(project, page.id) ? { extensionManaged: true as const } : {}) })),
    ...(project.ui.prefabs ?? []).map(prefab => ({ key: `prefab:${prefab.id}`, id: prefab.id, kind: 'prefab' as const, name: prefab.name,
      detail: `${prefab.components.length} 个控件 · ${prefab.exposed.length} 个公开字段 · ${prefab.bindings.length} 个变量接口` })),
    ...project.characters.map(c => ({ key: `character:${c.id}`, id: c.id, kind: 'character' as const, name: c.name, detail: `${c.expressions.length} 个表情`, assetId: c.expressions[0]?.assetId })),
    ...sets.map(set => ({ key: `parameterSet:${set.id}`, id: set.id, kind: 'parameterSet' as const, name: set.name, detail: `${parameterCounts.get(set.id) ?? 0} 项参数 · ${set.kind === 'settings' ? '游戏设置' : '故事状态'}` })),
  ];
}

export function contentState(project: Project) {
  return project.contentBrowser ??= { folders: [], assignments: {}, favorites: [] };
}

export function folderTrail(project: Project, folderId?: string) {
  const folders = project.contentBrowser?.folders ?? [];
  const trail: typeof folders = [];
  const seen = new Set<string>();
  let current = folders.find(f => f.id === folderId);
  while (current && !seen.has(current.id)) {
    trail.unshift(current); seen.add(current.id);
    current = folders.find(f => f.id === current!.parentId);
  }
  return trail;
}

export function createContentFolder(project: Project, name: string, parentId?: string) {
  const state = contentState(project);
  const cleanName = name.trim().slice(0, 80);
  if (!cleanName || state.folders.length >= 512 || (parentId && !state.folders.some(f => f.id === parentId))) return;
  if (state.folders.some(f => f.parentId === parentId && f.name === cleanName)) return;
  const folder = { id: makeId('folder'), name: cleanName, parentId };
  state.folders.push(folder);
  return folder.id;
}

export function moveContent(project: Project, keys: string[], folderId?: string) {
  if (folderId && !project.contentBrowser?.folders.some(f => f.id === folderId)) return;
  const existing = new Set(projectContent(project).filter(canOrganizeContent).map(item => item.key));
  keys = keys.filter(key => existing.has(key));
  if (!keys.length) return 0;
  const state = contentState(project);
  const category = folderCategory(project, folderId);
  const packagedAssets = new Set(project.extensions?.installed.flatMap(entry => entry.resources.filter(resource => resource.kind === 'asset').map(resource => resource.projectId)) ?? []);
  let count = 0;
  for (const key of keys) {
    const asset = key.startsWith('asset:') ? project.assets.find(item => key === `asset:${item.id}`) : undefined;
    if (category && asset && categoryAcceptsKind(category, asset.kind)) asset.category = category;
    if (folderId || asset && !packagedAssets.has(asset.id)) state.assignments[key] = folderId ?? projectAssetRootId; else delete state.assignments[key];
    count++;
  }
  return count;
}

export function moveContentFolder(project: Project, folderId: string, parentId?: string) {
  const state = contentState(project);
  const folder = state.folders.find(f => f.id === folderId);
  if (!folder || (parentId && !state.folders.some(f => f.id === parentId))) return false;
  if (folderTrail(project, parentId).some(f => f.id === folderId)) return false;
  if (state.folders.some(f => f.id !== folderId && f.parentId === parentId && f.name === folder.name)) return false;
  const category = folderCategory(project, parentId);
  const descendants = new Set(state.folders.filter(item => folderTrail(project, item.id).some(ancestor => ancestor.id === folderId)).map(item => item.id));
  const contents = Object.entries(state.assignments).filter(([, id]) => descendants.has(id)).map(([key]) => key);
  const assets = project.assets.filter(asset => contents.includes(`asset:${asset.id}`));
  folder.parentId = parentId;
  if (category) assets.filter(asset => categoryAcceptsKind(category, asset.kind)).forEach(asset => { asset.category = category; });
  return true;
}

/** Folder deletion includes every descendant, independent of current search/filter state. */
export function removeContentFolder(project: Project, folderId: string) {
  return removeContentSelection(project, ['folder:' + folderId]);
}

export function renameContent(project: Project, item: ContentItem, name: string) {
  const clean = name.trim().slice(0, 120);
  if (!clean || !canRenameContent(item)) return;
  if (item.kind === 'uiPage') {
    renameUiPage(project, item.id, clean);
    return;
  }
  if (item.kind === 'parameterSet') { renameParameterSet(project, item.id, clean); return; }
  if (item.kind === 'dataTable') {
    const table = project.dataTables?.find(entry => entry.id === item.id);
    if (table) table.name = clean;
    return;
  }
  if (item.kind === 'editorPage') { renameEditorPage(project, item.id, clean); return; }
  if (item.kind === 'gameRuntime') { if (project.gameRuntime) project.gameRuntime.name = clean; return; }
  if (item.kind === 'blueprint' || item.kind === 'component' || item.kind === 'timeline') { renameBlueprint(project, item.id, { name: clean }); return; }
  const collection = item.kind === 'prefab' ? project.ui.prefabs ?? [] : item.kind === 'character' ? project.characters : item.kind === 'variable' ? project.variables : project.assets;
  const target = collection.find(entry => entry.id === item.id);
  if (target) target.name = clean;
}

export function moveContentSelection(project: Project, keys: string[], destination?: string) {
  let count = moveContent(project, keys.filter(key => !key.startsWith('folder:')), destination) ?? 0;
  const folderIds = keys.filter(key => key.startsWith('folder:')).map(key => key.slice(7));
  for (const id of folderIds) {
    if (folderTrail(project, id).slice(0, -1).some(parent => folderIds.includes(parent.id))) continue;
    if (moveContentFolder(project, id, destination)) count++;
  }
  return count;
}

function addTableResource(project: Project, table: DataTable, folderId?: string) {
  if (folderId && !project.contentBrowser?.folders.some(folder => folder.id === folderId)) throw new Error('目标文件夹已不存在。');
  const tables = project.dataTables ??= [];
  if (tables.length >= 256) throw new Error('数据表数量已达上限（256 张）。');
  const names = new Set(tables.map(item => item.name));
  const requested = table.name;
  for (let index = 2; names.has(table.name); index++) {
    const suffix = ' ' + index;
    table.name = requested.slice(0, 120 - suffix.length).trimEnd() + suffix;
  }
  requireProjectFormat(project, table.structure.columns.some(column => column.type === 'tableRow') ? tableRowReferenceProjectFormat : dataTableProjectFormat);
  tables.push(table);
  if (folderId) contentState(project).assignments['dataTable:' + table.id] = folderId;
  return table.id;
}

export const dataTableTemplates = ['blank', 'items'] as const;
export type DataTableTemplate = typeof dataTableTemplates[number];

export function createDataTableResource(project: Project, template: DataTableTemplate, folderId?: string) {
  return addTableResource(project, template === 'items' ? createItemTable() : createEmptyDataTable(), folderId);
}

export function createItemTableResource(project: Project, folderId?: string) {
  return createDataTableResource(project, 'items', folderId);
}

/** 同一结构创建空表。列标识可沿用在同构表之间，行和单元格属于各自的数据表。 */
export function createTableFromStructure(project: Project, sourceId: string) {
  const source = project.dataTables?.find(item => item.id === sourceId);
  if (!source) throw new Error('来源数据表已移除。');
  const structure = cloneData(source.structure);
  structure.id = makeId('struct');
  const id = makeId('table');
  for (const column of structure.columns) {
    if (column.targetTableId === sourceId) {
      column.targetTableId = id;
      column.defaultValue = '';
    }
  }
  const folder = project.contentBrowser?.assignments['dataTable:' + sourceId];
  const folderId = project.contentBrowser?.folders.find(item => item.id === folder)?.id;
  return addTableResource(project, { id, name: source.name, version: 1, structure, rows: [], description: '' }, folderId);
}

export function copyAssetSelection(project: Project, source: Project, keys: string[], destination?: string): string[] {
  const state = contentState(project), sourceState = contentState(source), result: string[] = [];
  if (destination && !state.folders.some(folder => folder.id === destination)) return result;
  const rootFolders = keys.filter(key => key.startsWith('folder:')).map(key => key.slice(7)).filter(id => !folderTrail(source, id).slice(0, -1).some(folder => keys.includes('folder:' + folder.id)));
  const folderMap = new Map<string, string>();
  const uniqueName = (name: string, names: string[]) => { let candidate = name, index = 2; while (names.includes(candidate)) candidate = `${name.slice(0, 65)} ${index++}`; return candidate; };
  const cloneFolder = (id: string, parent?: string) => {
    const original = sourceState.folders.find(folder => folder.id === id); if (!original) return;
    if (state.folders.length >= 512) throw new Error('文件夹数量已达上限。');
    const name = uniqueName(original.name, state.folders.filter(folder => folder.parentId === parent).map(folder => folder.name));
    const newId = createContentFolder(project, name, parent)!;
    folderMap.set(id, newId);
    if (!parent || !folderCategory(project, parent)) state.folders.find(folder => folder.id === newId)!.category = original.category;
    for (const child of sourceState.folders.filter(folder => folder.parentId === id)) cloneFolder(child.id, newId);
  };
  rootFolders.forEach(id => cloneFolder(id, destination));
  const copiedAssets = new Map<string, string>();
  for (const asset of source.assets) {
    const sourceFolder = sourceState.assignments['asset:' + asset.id];
    if (!keys.includes('asset:' + asset.id) && !folderMap.has(sourceFolder)) continue;
    const targetFolder = folderMap.get(sourceFolder) ?? destination, category = folderCategory(project, targetFolder);
    const copy = cloneData(asset);
    copy.id = makeId('asset');
    copiedAssets.set(asset.id, copy.id);
    copy.name = uniqueName(asset.name + ' 副本', project.assets.map(item => item.name));
    if (category && categoryAcceptsKind(category, asset.kind)) copy.category = category;
    project.assets.push(copy);
    state.assignments['asset:' + copy.id] = targetFolder ?? projectAssetRootId;
    result.push('asset:' + copy.id);
  }
  const selectedTables = (source.dataTables ?? []).filter(table => {
    const key = 'dataTable:' + table.id;
    return keys.includes(key) || folderMap.has(sourceState.assignments[key]);
  });
  // 先分配整组表的新标识，保证自引用和互相引用都指向同组副本。
  const copiedTables = new Map(selectedTables.map(table => [table.id, makeId('table')]));
  for (const table of selectedTables) {
    const folder = sourceState.assignments['dataTable:' + table.id];
    const copy = rewriteReferences(table, dataTableShape, ref => {
      if (ref.kind === 'asset') return copiedAssets.get(ref.id);
      if (ref.kind === 'dataTable') return copiedTables.get(ref.id);
    });
    copy.name = table.name.slice(0, 117).trimEnd() + ' 副本';
    result.push('dataTable:' + addTableResource(project, copy, folderMap.get(folder) ?? destination));
  }
  return [...rootFolders.flatMap(id => folderMap.has(id) ? ['folder:' + folderMap.get(id)] : []), ...result];
}

export function contentRemovalSelection(project: Project, selection: string[]) {
  const selected = new Set(selection);
  const folders = (project.contentBrowser?.folders ?? []).filter(folder => folderTrail(project, folder.id).some(ancestor => selected.has('folder:' + ancestor.id)));
  const folderIds = new Set(folders.map(folder => folder.id));
  const assigned = (item: ContentItem) => folderIds.has(project.contentBrowser?.assignments[item.key] ?? '');
  const contents = projectContent(project);
  const items = contents.filter(item => canRemoveContent(item) && (selected.has(item.key) || assigned(item)));
  const unfiledPages = contents.filter(item => item.kind === 'uiPage' && assigned(item)).length;
  const removedSets = new Set(items.filter(item => item.kind === 'parameterSet').map(item => item.id));
  const retainedParameters = project.variables.filter(variable => removedSets.has(parameterSetFor(project, variable).id)).length;
  return { items, folders, unfiledPages, retainedParameters, keys: [...folders.map(folder => 'folder:' + folder.id), ...items.map(item => item.key)] };
}

/** Delete the complete selection atomically; references outside it must be resolved first. */
export function removeContentSelection(project: Project, keys: string[]) {
  const removal = contentRemovalSelection(project, keys), chosen = removal.items;
  if (!removal.keys.length) return 0;
  keys = removal.keys;
  const retained = withProjectGraphs({ ...project, assets: project.assets.filter(item => !keys.includes('asset:' + item.id)), characters: project.characters.filter(item => !keys.includes('character:' + item.id)), variables: project.variables.filter(item => !keys.includes('variable:' + item.id)), ui: project.ui.prefabs ? { ...project.ui, prefabs: project.ui.prefabs.filter(item => !keys.includes('prefab:' + item.id)) } : project.ui }, projectGraphs(project).filter(item => !keys.includes(graphResourceKey(item))));
  if (project.editorPages) retained.editorPages = project.editorPages.filter(page => !keys.includes(`editorPage:${page.id}`));
  if (project.dataTables) retained.dataTables = project.dataTables.filter(table => !keys.includes('dataTable:' + table.id));
  const references = collectReferences(retained, projectShape, referenceContext(projectIdentities(project), project.variables, project));
  const described = new Set(references.filter(reference => !reference.key).map(reference => JSON.stringify(reference.path)));
  const typedUses = new Set(references.filter(reference => {
    const [root, field, , collection] = reference.path;
    return reference.role === 'use' && root !== 'contentBrowser'
      && !((reference.kind === 'editorPage' || reference.kind === 'dataTable') && root === 'extensions' && (field === 'credits' || field === 'installed' && collection === 'idMap'));
  }).map(reference => `${reference.kind}:${reference.id}`));
  const used = new Set<string>();
  const inspect = (value: unknown, key = '', path: ReferencePath = []): void => {
    // The table shape already covers every project reference. Cell text and local IDs can match unrelated resources.
    if (path[0] === 'dataTables' || key === 'tableFieldId' || path.at(-2) === 'tableRepeat' && key === 'filterFieldId'
      || path.at(-2) === 'tableControl' && key === 'role') return;
    if (['id', 'name', 'text', 'subtitle', 'sourcePath', 'path', 'scriptText', 'contentBrowser'].includes(key)) return;
    if (typeof value === 'string') {
      if (described.has(JSON.stringify(path))) return;
      used.add(value);
      for (const match of value.matchAll(/【([a-z][a-z0-9_]{0,63})】/g)) used.add(match[1]);
      if (key === 'action') { try { inspect(JSON.parse(value), key, path); } catch { /* Not a saved action. */ } }
    } else if (Array.isArray(value)) value.forEach((item, index) => inspect(item, '', [...path, index]));
    else if (value && typeof value === 'object') Object.entries(value).forEach(([name, item]) => inspect(item, name, [...path, name]));
  };
  inspect(retained);
  const graphs = projectGraphs(project);
  const commandSources = [project.scriptText?.content ?? '', ...retained.effects.flatMap(effect => effect.commands),
    ...projectGraphs(retained).flatMap(graph => graph.nodes.flatMap(node => node.type === 'sceneAction' && typeof node.properties.command === 'string' ? [node.properties.command] : []))];
  for (const source of commandSources) for (const row of source.split(/\r?\n/)) {
    const called = blueprintCommandReference(graphs, row);
    if (called) used.add(called.id);
    if (/^\s*[@／/](?!\/)/.test(row)) inspect(row);
  }
  const referenceKind = (item: ContentItem): ReferenceKind => item.kind === 'prefab' ? 'uiPrefab' : item.kind === 'blueprint' || item.kind === 'component' || item.kind === 'timeline' ? 'graph' : item.kind === 'character' || item.kind === 'variable' || item.kind === 'editorPage' || item.kind === 'dataTable' ? item.kind : 'asset';
  const deletingPages = new Set(chosen.filter(item => item.kind === 'editorPage').map(item => item.id));
  const localUse = retained.gamePresets?.find(preset => preset.editorPageId && deletingPages.has(preset.editorPageId));
  if (localUse) throw new Error(`编辑页仍被玩法预设“${localUse.name}”使用，请先解除归属。`);
  const blocked = chosen.filter(item => item.kind !== 'parameterSet' && (item.kind !== 'dataTable' && used.has(item.id) || typedUses.has(`${referenceKind(item)}:${item.id}`)));
  if (blocked.length) throw new Error('仍被所选范围之外的剧情、蓝图、时间轴或界面引用，无法删除：' + blocked.map(item => item.name).join('、') + '。请先解除引用。');
  project.assets = retained.assets; setProjectGraphs(project, projectGraphs(retained)); project.characters = retained.characters; project.variables = retained.variables;
  if (project.ui.prefabs) project.ui.prefabs = retained.ui.prefabs;
  if (project.dataTables && retained.dataTables?.length !== project.dataTables.length) {
    if (retained.dataTables?.length) project.dataTables = retained.dataTables;
    else delete project.dataTables;
  }
  if (deletingPages.size) {
    if (retained.editorPages?.length) project.editorPages = retained.editorPages;
    else delete project.editorPages;
  }
  for (const item of chosen) if (item.kind === 'parameterSet') removeParameterSet(project, item.id);
  const state = contentState(project);
  const removedFolders = new Set(removal.folders.map(folder => folder.id));
  for (const [key, folder] of Object.entries(state.assignments)) if (keys.includes(key) || removedFolders.has(folder)) delete state.assignments[key];
  state.favorites = state.favorites.filter(key => !keys.includes(key));
  state.folders = state.folders.filter(folder => !removedFolders.has(folder.id));
  return chosen.length;
}
