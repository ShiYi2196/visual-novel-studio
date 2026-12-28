import { type BlueprintGraph, type Project } from './model';
import { managedResourceOrigins, extensionOriginKey } from './extension-provenance';
import { splitResourceAssetDocuments, type ResourceAssetDocument } from './resource-asset-document';
import { actionShape, collectReferences, graphShape, projectIdentities, projectShape, referenceContext, referenceKindNames, referenceScopes, undescribedIdentities, type CollectedReference, type ReferenceKind } from './project-references';
import { graphResourceKey, projectGraphs } from './project-resources';
import { dataTableProblems } from './data-table';
import { parameterResetsWithSettings } from './parameter-sets';
import { mapShareAssetFiles, shareAssetSlot, shareBodyItems, describeResourceShare, normalizeResourceShareKey, parseResourceShareData, type ResourceShareBody, type ResourceShareUi } from './resource-share-data';
import type { ResourceShareAsset, ResourceShareData, ResourceSharePlan } from './resource-share-types';
import type { UiPageAssetDocument } from './ui-page-asset-document';
import { textCommandAction } from './text-script';
import { uiParameterBindingMarker } from './ui-parameter-links';

export type * from './resource-share-types';
export { describeResourceShare } from './resource-share-data';
export { mergeResourceShare } from './resource-share-merge';

interface Entry { key: string; name: string; body: ResourceShareBody; refs: CollectedReference[]; depends: string[]; members: string[]; invalid: string[] }
const identityKey = (kind: ReferenceKind, id: string) => `${kind}:${id}`;
const storyKinds = new Set<ReferenceKind>(['scene', 'chapter', 'node', 'line', 'storyGroup', 'gameFlowStep', 'minigame']);
const values = <T>(map: Map<string, T[]>, key: string, value: T) => { const items = map.get(key); if (items) items.push(value); else map.set(key, [value]); };

function pageBody(project: Project, doc: UiPageAssetDocument): ResourceShareBody {
  const slot = doc.pageId.slice(3), ui: ResourceShareUi = {};
  if (doc.custom) ui.customPages = [doc.custom];
  else {
    if (doc.base?.components) ui.components = doc.base.components;
    if (doc.base?.settings) ui.pages = { [slot]: doc.base.settings };
    if (doc.displayName) ui.systemPageNames = { [slot]: doc.displayName };
  }
  if (doc.pageInterface) ui.pageInterfaces = { [doc.pageId]: doc.pageInterface };
  if (doc.pageVariables) ui.pageVariables = { [doc.pageId]: doc.pageVariables };
  if (doc.animations) ui.animations = doc.animations;
  if (doc.prefabInstances) ui.prefabInstances = doc.prefabInstances;
  if (doc.clickPlans) ui.clickPlans = doc.clickPlans;
  if (doc.schemes?.length) ui.instances = doc.schemes.map(layer => {
    const original = project.ui.instances!.find(scheme => scheme.id === layer.schemeId)!;
    return { ...original, components: layer.components ?? [], hiddenComponentIds: layer.hiddenComponentIds, pages: layer.settings && { [slot]: layer.settings } };
  });
  return { ui, ...(doc.blueprints?.length && { blueprints: doc.blueprints }), ...(doc.timelinePresets?.length && { timelinePresets: doc.timelinePresets }) };
}

function resourceBody(project: Project, doc: ResourceAssetDocument): ResourceShareBody | undefined {
  switch (doc.type) {
    case 'uiPage': return pageBody(project, doc.data);
    case 'parameterSet': return { parameterSets: [doc.data.set] };
    case 'asset': return { assets: [doc.data] };
    case 'character': return { characters: [doc.data] };
    case 'blueprint': case 'component': return { blueprints: [doc.data] };
    case 'timeline': return { timelinePresets: [doc.data] };
    case 'prefab': return { ui: { prefabs: [doc.data] } };
    case 'animationPreset': return { ui: { animationPresets: [doc.data] } };
    case 'editorPage': return { editorPages: [doc.data] };
    case 'dataTable': return { dataTables: [doc.data] };
    case 'gameRuntime': return { gameRuntime: doc.data };
  }
}

const bodyLists = ['assets', 'characters', 'parameterSets', 'variables', 'blueprints', 'timelinePresets', 'effects', 'textPresets', 'gamePresets', 'dataTables', 'editorPages'] as const;
const uiLists = ['components', 'customPages', 'prefabs', 'prefabInstances', 'animations', 'animationPresets', 'clickPlans', 'flowStyles'] as const;
export function appendShareBody(target: ResourceShareBody, source: ResourceShareBody) {
  if (source.gameRuntime) target.gameRuntime = source.gameRuntime;
  for (const field of bodyLists) if (source[field]?.length) Object.assign(target, { [field]: [...target[field] ?? [], ...source[field]!] });
  if (!source.ui) return;
  const ui = target.ui ??= {};
  for (const field of uiLists) if (source.ui[field]?.length) Object.assign(ui, { [field]: [...ui[field] ?? [], ...source.ui[field]!] });
  for (const field of ['pages', 'pageVariables', 'pageInterfaces', 'systemPageNames'] as const) if (source.ui[field]) Object.assign(ui, { [field]: { ...ui[field], ...source.ui[field] } });
  if (source.ui.instances) for (const next of source.ui.instances) {
    const existing = (ui.instances ??= []).find(scheme => next.id === scheme.id);
    if (!existing) ui.instances.push(structuredClone(next));
    else {
      existing.components.push(...next.components);
      if (next.pages) existing.pages = { ...existing.pages, ...next.pages };
      if (next.hiddenComponentIds) existing.hiddenComponentIds = [...existing.hiddenComponentIds ?? [], ...next.hiddenComponentIds];
    }
  }
}

function shareCatalog(project: Project) {
  const identities = projectIdentities(project), context = referenceContext(identities, project.variables, project);
  const split = splitResourceAssetDocuments(project), rows = new Map<string, Entry>(), owners = new Map<string, string[]>();
  const seenIds = new Set([...identities.values()].flatMap(ids => [...ids]));
  function row(key: string, name: string, body: ResourceShareBody) {
    if (rows.has(key)) throw new Error(`资源标识「${key}」重复。`);
    const refs = collectReferences(body, projectShape, context);
    const entry: Entry = { key, name, body, refs, depends: [], members: [], invalid: [] };
    rows.set(key, entry);
    for (const ref of refs) if (ref.role === 'define') values(owners, identityKey(ref.kind, ref.id), key);
    return entry;
  }
  for (const { document, name } of split.entries.values()) {
    const body = resourceBody(project, document);
    if (!body) continue;
    const entry = row(document.key, name, body);
    if (document.type === 'parameterSet') for (const variable of document.data.variables) {
      const value = { ...variable, parameterSetId: document.data.set.id, resetWithSettings: variable.source ? variable.resetWithSettings : parameterResetsWithSettings(project, variable) };
      entry.members.push(row('variable:' + variable.id, variable.name, { variables: [value] }).key);
    }
  }
  for (const asset of project.assets) if (!rows.has('asset:' + asset.id)) row('asset:' + asset.id, asset.name, { assets: [asset] });
  for (const item of split.project.ui.clickPlans ?? []) row('clickPlan:' + item.id, item.name, { ui: { clickPlans: [item] } });
  for (const item of project.ui.flowStyles ?? []) row('flowStyle:' + item.id, item.name, { ui: { flowStyles: [item] } });
  for (const item of project.textPresets ?? []) row('textPreset:' + item.id, item.name, { textPresets: [item] });
  for (const item of project.effects) row('effect:' + item.id, item.name, { effects: [item] });
  for (const item of project.gamePresets ?? []) row('gamePreset:' + item.id, item.name, { gamePresets: [item] });
  for (const scheme of project.ui.instances ?? []) {
    const key = 'uiScheme:' + scheme.id;
    row(key, scheme.name, { ui: { instances: [{ ...scheme, components: [], hiddenComponentIds: undefined, pages: undefined }] } });
  }
  const eventKinds = new Set(['eventClick', 'eventButton', 'eventValueChanged', 'eventTextCommitted', 'eventImage', 'eventVideo', 'eventSpine', 'eventKey', 'eventTimer', 'eventPage', 'eventComponentMessage']);
  const byControl = new Map<string, Set<string>>();
  for (const entry of rows.values()) if (entry.key.startsWith('ui-page:')) {
    for (const item of entry.refs) if (item.role === 'define' && item.kind === 'component') {
      const pages = byControl.get(item.id) ?? new Set(); pages.add(entry.key); byControl.set(item.id, pages);
    }
    const pageId = entry.key.slice(8);
    if (project.minigames.some(game => game.uiPageId === pageId && game.stageObjects?.length)) entry.invalid.push('此页的舞台对象与点击逻辑挂载在作品的小游戏中，请先将相关逻辑改为可共享组件。');
  }
  for (const graph of projectGraphs(project)) {
    const graphKey = graphResourceKey(graph), parents = new Set<string>();
    if (graph.uiPageId) parents.add('ui-page:' + graph.uiPageId);
    for (const node of graph.nodes) if (eventKinds.has(node.type)) {
      if (node.properties.pageId) parents.add('ui-page:' + node.properties.pageId);
      for (const owner of byControl.get(String(node.properties.componentId)) ?? []) parents.add(owner);
    }
    for (const parent of parents) if (rows.has(graphKey)) rows.get(parent)?.depends.push(graphKey);
  }
  const graphProblems = (graph: BlueprintGraph, errors: Set<string>) => {
    if (graph.native) errors.add(`「${graph.name}」需要高级代码扩展 ${graph.native.packageId}，请通过高级代码扩展渠道安装。`);
    for (const node of graph.nodes) if (node.type === 'sceneAction' && node.properties.command) {
      const action = textCommandAction(project, String(node.properties.command));
      if (!action || collectReferences(action, actionShape, context).some(ref => ref.role === 'use')) errors.add(`「${graph.name}」的「${node.name}」按名称执行文字指令，跨作品时无法确认目标。请改用带目标引脚的动作节点。`);
    }
    for (const gap of undescribedIdentities(graph, graphShape, seenIds, context)) {
      const [nodes, index, field, property] = gap.path;
      if (nodes !== 'nodes' || typeof index !== 'number' || field !== 'properties' || typeof property !== 'string' || property === uiParameterBindingMarker) continue;
      const node = graph.nodes[index];
      if (node.type === 'comment' || !gap.key && (node.pins.find(pin => pin.id === property)?.dataType === 'string' || node.type === 'setUiProperty' && property === 'value' && node.properties.property === 'text')) continue;
      errors.add(`「${graph.name}」的「${node.name}」有无法安全重映射的引用 ${property}（${gap.id}）。`);
    }
  };
  return { rows, owners, graphProblems };
}

function resourceSharePlan(project: Project, keys: readonly string[], includeAssets: boolean): ResourceSharePlan {
  const selection = [...new Set(keys.map(normalizeResourceShareKey))];
  if (!selection.length || selection.length > 8192) throw new Error('请选择 1 至 8192 项要分享的资源。');
  const { rows, owners, graphProblems } = shareCatalog(project), chosen = new Set<string>(), explicit = new Set<string>(), problems = new Set<string>();
  const queue = new Set<string>(), sourceFolders = project.contentBrowser?.folders ?? [], assignments = project.contentBrowser?.assignments ?? {};
  const folders = new Set<string>(), roots = new Set<string>();
  for (const root of selection) {
    const legacySetId = root.startsWith('variable:') ? rows.get(root)?.body.variables?.[0]?.parameterSetId : undefined;
    if (legacySetId) { queue.add(root); roots.add('parameterSet:' + legacySetId); continue; }
    if (root.startsWith('folder:') && sourceFolders.some(folder => root === 'folder:' + folder.id)) folders.add(root.slice(7));
    else if (rows.has(root) && !root.startsWith('variable:') && !root.startsWith('uiScheme:')) { queue.add(root); explicit.add(root); }
    else throw new Error(root.startsWith('package-graph:') ? '这是扩展内的页面事件预览。请先采用该页面，再从资源管理器分享页面及其事件。' : `未找到所选资源「${root}」。`);
    roots.add(root);
  }
  for (const folder of folders) for (const child of sourceFolders) if (child.parentId === folder) folders.add(child.id);
  for (const [key, folder] of Object.entries(assignments)) if (folders.has(folder) && rows.has(key) && !key.startsWith('variable:') && !key.startsWith('uiScheme:')) { queue.add(key); explicit.add(key); }
  const missing: ResourceShareAsset[] = [], body: ResourceShareBody = {}, systemPages: string[] = [];
  for (const key of queue) {
    const entry = rows.get(key)!; chosen.add(key); entry.invalid.forEach(problem => problems.add(problem));
    if (entry.body.dataTables) for (const issue of dataTableProblems(project, entry.body.dataTables)) problems.add(issue.message);
    for (const graph of [...entry.body.blueprints ?? [], ...entry.body.timelinePresets ?? [], ...entry.body.ui?.prefabs?.flatMap(prefab => prefab.graphs) ?? [], ...entry.body.ui?.prefabInstances?.flatMap(instance => instance.baseline.graphs) ?? []]) graphProblems(graph, problems);
    for (const effect of entry.body.effects ?? []) if (effect.commands.length && !effect.actions?.length) problems.add(`演出效果「${effect.name}」仍按文本指令寻找当前作品的资源，请先转换为结构化动作。`);
    entry.depends.forEach(other => queue.add(other));
    if (explicit.has(key)) entry.members.forEach(other => queue.add(other));
    const selfDefined = new Set(entry.refs.filter(ref => ref.role === 'define').map(ref => identityKey(ref.kind, ref.id)));
    for (const ref of entry.refs) {
      if (ref.role !== 'use' || selfDefined.has(identityKey(ref.kind, ref.id))) continue;
      if (storyKinds.has(ref.kind)) { const label = project.nodes.find(node => node.id === ref.id)?.name ?? project.scenes.find(scene => scene.id === ref.id)?.name ?? ref.id; problems.add(`「${entry.name}」引用原作品的${referenceKindNames[ref.kind]}「${label}」（${ref.id}），不能随资源包跨作品导入。`); continue; }
      if (ref.kind === 'uiScheme') { if (ref.id !== 'base' && rows.has('uiScheme:' + ref.id)) queue.add('uiScheme:' + ref.id); continue; }
      if (referenceScopes[ref.kind] === 'engine') continue;
      if (ref.owner?.kind === 'page' && ['pageInput', 'pageOutput', 'pageVariable', 'uiDialogAction'].includes(ref.kind)) {
        const page = ref.owner.id;
        const definition = project.ui.pageInterfaces?.[page];
        if (rows.has('ui-page:' + page) && (!page.startsWith('ui:') || ref.kind === 'pageVariable'
          || ref.kind === 'uiDialogAction' && definition?.dialogActions?.some(action => action.id === ref.id)
          || ref.kind === 'pageInput' && definition?.inputs.some(port => port.id === ref.id)
          || ref.kind === 'pageOutput' && definition?.outputs.some(port => port.id === ref.id))) queue.add('ui-page:' + page);
        continue;
      }
      if (referenceScopes[ref.kind] === 'contract') continue;
      const candidates = new Set(owners.get(identityKey(ref.kind, ref.id)) ?? []);
      if (candidates.size === 1) queue.add([...candidates][0]);
      else if (referenceScopes[ref.kind] === 'project') problems.add(`「${entry.name}」的${referenceKindNames[ref.kind]}「${ref.id}」${candidates.size ? '来源不唯一' : '已不存在'}，请先修复引用。`);
    }
    if (key.startsWith('ui-page:ui:')) systemPages.push(key.slice(8));
    if (entry.body.assets?.length) {
      const asset = entry.body.assets[0];
      if (!includeAssets && !explicit.has(key)) missing.push({ id: asset.id, name: asset.name, kind: asset.kind });
      else appendShareBody(body, { assets: [mapShareAssetFiles(asset, (file, index) => shareAssetSlot(asset, file, index))] });
    } else appendShareBody(body, entry.body);
  }
  const entries = [...shareBodyItems(body, systemPages), ...missing.map(asset => ({ key: 'asset:' + asset.id, name: asset.name, kind: asset.kind }))];
  for (const item of entries) item.name = rows.get(item.key)?.name ?? item.name;
  const byId = new Map<string, string[]>();
  for (const entry of entries) values(byId, entry.key.slice(entry.key.indexOf(':') + 1), entry.key);
  const listed = new Set(entries.map(item => item.key));
  for (const entry of chosen) {
    const row = rows.get(entry)!;
    const visible = listed.has(entry) ? entry : row.body.variables?.[0]?.parameterSetId && 'parameterSet:' + row.body.variables[0].parameterSetId;
    if (visible) for (const ref of row.refs) if (ref.role === 'define' && referenceScopes[ref.kind] === 'project') values(byId, ref.id, visible);
  }
  const origins = new Map<string, NonNullable<ResourceShareData['origins']>[number]>();
  const retain = (origin: NonNullable<ResourceShareData['origins']>[number]['origin'], ids: string[]) => {
    const keys = [...new Set(ids.flatMap(id => byId.get(id) ?? []))]; if (!keys.length) return;
    const identity = extensionOriginKey(origin), earlier = origins.get(identity);
    if (earlier) earlier.keys = [...new Set([...earlier.keys, ...keys])];
    else {
      const { id, name, version, author, license } = origin;
      origins.set(identity, { origin: { id, name, version, author, license }, keys });
    }
  };
  for (const credit of project.extensions?.credits ?? []) retain(credit, [...credit.resourceIds, ...(credit.pages ?? []).map(page => 'ui:' + page.slot)]);
  for (const installed of project.extensions?.installed ?? []) for (const resource of installed.resources) {
    const ids = [resource.projectId, ...(resource.kind === 'page' ? resource.baseline.components.map(component => component.id) : [])];
    if (ids.some(id => byId.has(id))) for (const origin of managedResourceOrigins(installed, resource)) retain(origin, ids);
  }
  const data: ResourceShareData = { format: 'vns-resource-share', version: 1, roots: [...roots], entries, body, missingAssets: missing, systemPages,
    folders: sourceFolders.filter(folder => folders.has(folder.id)).map(folder => ({ ...folder, parentId: folder.parentId && folders.has(folder.parentId) ? folder.parentId : undefined })),
    assignments: Object.fromEntries(entries.filter(item => folders.has(assignments[item.key])).map(item => [item.key, assignments[item.key]])), ...(origins.size && { origins: [...origins.values()] }) };
  const summary = describeResourceShare(data);
  if (problems.size) return { ...summary, problems: [...problems] };
  return { ...summary, data: parseResourceShareData(data) };
}

export function planResourceShare(project: Project, keys: readonly string[], includeAssets = true): ResourceSharePlan {
  try { return resourceSharePlan(project, keys, includeAssets); }
  catch (error) { return { items: [], dependencies: [], assets: [], missingAssets: [], systemPages: [], warnings: [], problems: [error instanceof Error ? error.message : String(error)] }; }
}
