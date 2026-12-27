import { assetFiles, makeId, projectSchema, type Asset, type Project } from './model';
import { availableBlueprintName, blueprintCallName, blueprintCommandReference } from './blueprint-names';
import { keepParameterLink } from './extension-pages';
import { clearExtensionCreditTarget, retainExtensionOrigins } from './extension-provenance';
import { assertRetainedConfirmationMappings, retainedInteractionConsumers } from './extension-interaction-contracts';
import { parameterSets } from './parameter-sets';
import { gameRuntimeProblems } from './game-runtime';
import { pageAndBindingFormat, requireProjectFormat } from './project-format';
import { collectReferences, projectIdentities, projectShape, referenceContext, referenceKindNames, referenceScopes, rewriteReferences, type CollectedReference, type ReferenceKind } from './project-references';
import { projectGraphs } from './project-resources';
import { splitUiPageDocuments } from './ui-page-asset-document';
import { builtinUiPages, type BuiltinUiPage } from './ui-page-catalog';
import { sameUiPageParameterContract, uiPageInterface } from './ui-page-interface';
import { validateProject } from './validate';
import { mapShareAssetFiles, parseResourceShareData, shareContextProject, type ResourceShareBody } from './resource-share-data';
import type { ResourceShareData, ResourceShareImportOptions, ResourceShareImportResult } from './resource-share-types';

const keyKinds: Record<string, ReferenceKind> = { asset: 'asset', blueprint: 'graph', timeline: 'graph', character: 'character', parameterSet: 'parameterSet', prefab: 'uiPrefab', 'ui-page': 'customPage', clickPlan: 'uiClickPlan', animationPreset: 'uiAnimationPreset', textPreset: 'textPreset', gamePreset: 'gamePreset', dataTable: 'dataTable', editorPage: 'editorPage', flowStyle: 'flowStyle', effect: 'effect', folder: 'folder' };
const pair = (kind: ReferenceKind, id: string) => kind + ':' + id;
const reserved = new Set(['__proto__', 'constructor', 'prototype']);

function uniqueName(used: Set<string>, requested: string, limit = 120) {
  let name = requested.slice(0, limit);
  for (let counter = 2; used.has(name); counter++) { const suffix = ' ' + counter; name = requested.slice(0, limit - suffix.length).trimEnd() + suffix; }
  used.add(name); return name;
}

function removeSystemLayouts(target: Project, addresses: string[], incoming: ResourceShareBody['ui']) {
  if (!addresses.length) return;
  const requested = new Set(addresses), selected = (slot?: string) => !!slot && requested.has('ui:' + slot);
  if (target.extensions?.adoptions.some(adoption => selected(adoption.slot))) throw new Error('目标系统页面正在使用扩展布局，请先在扩展管理中恢复该页面，再导入。');
  const docs = splitUiPageDocuments(target).pages.filter(doc => requested.has(doc.pageId));
  const privateGraphs = new Set(docs.flatMap(doc => [...doc.blueprints ?? [], ...doc.timelinePresets ?? []].map(graph => graph.id)));
  const plans = new Set(docs.flatMap(doc => doc.clickPlans?.map(plan => plan.id) ?? []));
  const affectedComponents = new Set(target.ui.components.filter(component => selected(component.page)).map(component => component.id));
  const previousInterface = new Map(addresses.map(address => [address, uiPageInterface(target, address)]));
  const originalIdentities = projectIdentities(target), originalGraphs = projectGraphs(target);
  if (target.ui.instances?.some(instance => instance.components.some(component => selected(component.page)) || Object.keys(instance.pages ?? {}).some(selected) || instance.hiddenComponentIds?.some(id => affectedComponents.has(id)))) throw new Error('目标系统页面在其他界面方案中仍有覆盖。为保留这些编辑，请先在新工程导入，或处理相应覆盖。');
  target.ui.components = target.ui.components.filter(component => !selected(component.page));
  if (target.ui.animations) target.ui.animations = target.ui.animations.filter(clip => !requested.has(clip.pageId));
  if (target.ui.prefabInstances) target.ui.prefabInstances = target.ui.prefabInstances.filter(instance => !requested.has(instance.pageId));
  if (target.ui.clickPlans) target.ui.clickPlans = target.ui.clickPlans.filter(plan => !plans.has(plan.id));
  target.blueprints = target.blueprints.filter(graph => !privateGraphs.has(graph.id));
  if (target.timelinePresets) target.timelinePresets = target.timelinePresets.filter(graph => !privateGraphs.has(graph.id));
  for (const address of addresses) {
    const slot = address.slice(3) as BuiltinUiPage;
    delete target.ui.pages?.[slot]; delete target.ui.systemPageNames?.[slot]; delete target.ui.pageVariables?.[address];
    delete target.ui.pageInterfaces?.[address];
    if (target.extensions) clearExtensionCreditTarget(target.extensions, { schemeId: 'base', slot });
  }
  const removed = new Set([...affectedComponents].map(id => pair('component', id)));
  for (const doc of docs) { for (const clip of doc.animations ?? []) removed.add(pair('uiAnimation', clip.id)); }
  for (const doc of docs) { for (const mount of doc.prefabInstances ?? []) removed.add(pair('uiPrefabInstance', mount.id)); }
  for (const id of privateGraphs) removed.add(pair('graph', id));
  for (const id of plans) removed.add(pair('uiClickPlan', id));
  if (target.contentBrowser) {
    target.contentBrowser.favorites = target.contentBrowser.favorites.filter(key => ![...privateGraphs].some(id => ['blueprint:' + id, 'timeline:' + id].includes(key)));
    for (const id of privateGraphs) { delete target.contentBrowser.assignments['blueprint:' + id]; delete target.contentBrowser.assignments['timeline:' + id]; }
  }
  const remaining = collectReferences(target, projectShape, referenceContext(originalIdentities, target.variables, target));
  const used = remaining.find(ref => ref.role === 'use' && removed.has(pair(ref.kind, ref.id)));
  if (used) throw new Error(`目标作品的其他内容仍使用此系统页面的${referenceKindNames[used.kind]}「${used.id}」，请先解除或改接引用。`);
  const commands = [target.scriptText?.content ?? '', ...target.effects.flatMap(effect => effect.commands), ...projectGraphs(target).flatMap(graph => graph.nodes.flatMap(node => node.type === 'sceneAction' ? [String(node.properties.command ?? '')] : []))];
  if (privateGraphs.size && commands.some(text => text.split(/\r?\n/).some(line => privateGraphs.has(blueprintCommandReference(originalGraphs, line)?.id ?? '')))) throw new Error('目标作品的文字指令仍调用此系统页面的蓝图，请先解除或改接引用。');
  const next = { ...target, ui: { ...target.ui, pageInterfaces: incoming?.pageInterfaces } };
  for (const ref of remaining) {
    const address = ref.owner?.kind === 'page' ? ref.owner.id : undefined;
    if (ref.role !== 'use' || !address || !requested.has(address)) continue;
    if (ref.kind === 'pageVariable') throw new Error(`目标作品的其他内容仍使用此系统页面的变量「${ref.id}」，请先解除或改接引用。`);
    const before = previousInterface.get(address), after = uiPageInterface(next, address);
    if (ref.kind === 'pageInput' || ref.kind === 'pageOutput') {
      const field = ref.kind === 'pageInput' ? 'inputs' : 'outputs';
      const oldPort = before?.[field].find(port => port.id === ref.id), newPort = after?.[field].find(port => port.id === ref.id);
      if (oldPort && (!newPort || !sameUiPageParameterContract(oldPort, newPort))) throw new Error(`目标作品的其他内容仍使用系统页面的「${oldPort.name}」，资源包提供的接口不兼容。`);
    }
    if (ref.kind === 'uiDialogAction' && before?.dialogActions?.some(action => action.id === ref.id) && !after?.dialogActions?.some(action => action.id === ref.id)) throw new Error(`目标作品的其他内容仍使用此系统页面的弹窗结果「${ref.id}」。`);
  }
}

function rejectNewErrors(before: Project, after: Project) {
  const existing = new Map<string, number>();
  const diagnostics = (project: Project) => validateProject(project).filter(issue => issue.severity === 'error');
  const next = diagnostics(after); if (!next.length) return;
  const issueKey = (issue: typeof next[number]) => JSON.stringify([issue.nodeId, issue.lineId, issue.message]);
  for (const issue of diagnostics(before)) { const key = issueKey(issue); existing.set(key, (existing.get(key) ?? 0) + 1); }
  for (const issue of next) {
    const key = issueKey(issue), count = existing.get(key) ?? 0;
    if (!count) throw new Error(`资源包不能完整导入：${issue.message}`);
    existing.set(key, count - 1);
  }
}

export function prepareResourceShareImport(project: Project, input: ResourceShareData, options: ResourceShareImportOptions = {}) {
  const data = parseResourceShareData(input), warnings: string[] = [];
  if (data.systemPages.length && !options.replaceSystemPages) throw new Error('资源包包含系统页面，请先明确确认替换对应的基础布局。');
  if (options.destinationFolderId && !project.contentBrowser?.folders.some(folder => folder.id === options.destinationFolderId)) throw new Error('导入目标文件夹已不存在。');
  const names = new Map<string, string>(), identities = projectIdentities(data.body), source = shareContextProject(data.body);
  identities.set('asset', new Set([...(identities.get('asset') ?? []), ...data.missingAssets.map(asset => asset.id)]));
  const context = referenceContext(identities, source.variables, source), refs = collectReferences(data.body, projectShape, context);
  const globals = new Set([...projectIdentities(project).values()].flatMap(ids => [...ids]));
  const generate = (kind: ReferenceKind) => { let id: string; do { id = makeId(kind.toLowerCase()); } while (globals.has(id)); globals.add(id); return id; };
  const address = (ref: CollectedReference) => ref.kind === 'pageVariable' && ref.owner ? `${pair(ref.kind, ref.id)}@${ref.owner.id}` : pair(ref.kind, ref.id);
  const map = (kind: ReferenceKind, id: string) => names.get(pair(kind, id));
  for (const ref of refs) {
    if (reserved.has(ref.id)) throw new Error('资源包包含无法安全使用的标识。');
    if (ref.role === 'define' && !['contract', 'engine'].includes(referenceScopes[ref.kind]) && !names.has(address(ref))) names.set(address(ref), generate(ref.kind));
  }
  const skippedVariables = new Set<string>();
  for (const variable of data.body.variables ?? []) if (variable.source) {
    const matches = project.variables.filter(item => item.source === variable.source);
    if (matches.length > 1 || matches.some(item => item.type !== variable.type || item.assetKind !== variable.assetKind)) throw new Error(`内置游戏数据「${variable.name}」在目标作品中重复或类型不兼容。`);
    if (matches[0]) { names.set(pair('variable', variable.id), matches[0].id); skippedVariables.add(matches[0].id); }
  }
  for (const [id] of Object.entries(options.assetMappings ?? {})) if (!data.missingAssets.some(asset => asset.id === id)) throw new Error('素材对应表含有资源包没有声明的条目。');
  for (const asset of data.missingAssets) {
    const mappings = options.assetMappings, id = mappings && Object.hasOwn(mappings, asset.id) ? mappings[asset.id] : undefined, target = project.assets.find(item => item.id === id);
    if (!target || target.kind !== asset.kind) throw new Error(`请为未附带的素材「${asset.name}」（${asset.id}）明确选择同类型素材。`);
    names.set(pair('asset', asset.id), target.id);
  }
  for (const ref of refs) {
    if (ref.role !== 'use') continue;
    if ((referenceScopes[ref.kind] === 'project' || ref.kind === 'pageVariable' && ref.owner) && !names.has(address(ref)) && !(ref.kind === 'uiScheme' && ref.id === 'base')) {
      throw new Error(`资源包缺少${referenceKindNames[ref.kind]}「${ref.id}」，不能连接到目标工程的同名或同编号资源。`);
    }
  }
  const remapped = rewriteReferences(data.body, projectShape, ref => names.get(address(ref)), context);
  for (const instance of remapped.ui?.prefabInstances ?? []) instance.bindings = Object.fromEntries(Object.entries(instance.bindings).map(([key, id]) => [map('variable', key) ?? key, id]));
  const candidate = structuredClone(project), interactionConsumers = retainedInteractionConsumers(candidate);
  removeSystemLayouts(candidate, data.systemPages, remapped.ui);
  const moved = (key: string) => { const at = key.indexOf(':'), prefix = key.slice(0, at), id = key.slice(at + 1); return prefix + ':' + (map(keyKinds[prefix], id) ?? id); };
  const batch = makeId('share'), media: { source: string; destination: string; asset: Asset }[] = [];
  for (const asset of remapped.assets ?? []) {
    const directory = candidate.resourceSettings?.directory.replaceAll('\\', '/') ?? 'assets';
    const placed = mapShareAssetFiles(asset, (file, index) => `${directory}/${batch}/${asset.id}/${index}.${file.slice(file.lastIndexOf('.') + 1)}`);
    const destinations = assetFiles(placed);
    assetFiles(asset).forEach((file, index) => media.push({ source: file, destination: destinations[index], asset: placed }));
    candidate.assets.push(placed);
  }
  const appendNamed = <Value extends { name: string }>(target: Value[], incoming: Value[] | undefined, used = new Set(target.map(item => item.name))) => {
    for (const item of incoming ?? []) { item.name = uniqueName(used, item.name); target.push(item); }
  };
  if (remapped.parameterSets?.length) appendNamed(candidate.parameterSets ??= [], remapped.parameterSets, new Set(parameterSets(candidate).map(set => set.name)));
  appendNamed(candidate.variables, remapped.variables?.filter(variable => !skippedVariables.has(variable.id)));
  appendNamed(candidate.characters, remapped.characters);
  appendNamed(candidate.effects, remapped.effects);
  if (remapped.textPresets?.length) appendNamed(candidate.textPresets ??= [], remapped.textPresets);
  if (remapped.gamePresets?.length) appendNamed(candidate.gamePresets ??= [], remapped.gamePresets);
  if (remapped.dataTables?.length) appendNamed(candidate.dataTables ??= [], remapped.dataTables);
  if (remapped.editorPages?.length) appendNamed(candidate.editorPages ??= [], remapped.editorPages);
  if (remapped.gameRuntime) {
    if (candidate.gameRuntime) {
      if (candidate.gameRuntime.pageId && remapped.gameRuntime.pageId) throw new Error('来源与目标作品各有常驻画布。请单独分享界面或预制体，再添加到目标常驻画布中。');
      candidate.gameRuntime.pageId ??= remapped.gameRuntime.pageId;
      candidate.gameRuntime.objects.push(...remapped.gameRuntime.objects);
    } else candidate.gameRuntime = remapped.gameRuntime;
  }
  for (const field of ['blueprints', 'timelinePresets'] as const) for (const [index, graph] of (remapped[field] ?? []).entries()) {
    const original = data.body[field]![index], used = new Set(projectGraphs(candidate).flatMap(item => [item.name, blueprintCallName(item)]).map(value => value.trim().normalize('NFKC').toLowerCase()));
    if (used.has(graph.name.trim().normalize('NFKC').toLowerCase())) graph.name = availableBlueprintName(candidate, graph.name.slice(0, 110));
    if (graph.callName && used.has(graph.callName.trim().normalize('NFKC').toLowerCase())) delete graph.callName;
    keepParameterLink(original, graph); (candidate[field] ??= []).push(graph);
  }
  const ui = remapped.ui;
  if (ui) {
    candidate.ui.components.push(...ui.components ?? []);
    appendNamed(candidate.ui.customPages, ui.customPages, new Set([...candidate.ui.customPages.map(page => page.name), ...Object.values(builtinUiPages).map(page => page.name), ...Object.values(candidate.ui.systemPageNames ?? {})]));
    for (const field of ['prefabs', 'animations', 'flowStyles', 'clickPlans', 'animationPresets', 'instances'] as const) if (ui[field]?.length) {
      const used = new Set((candidate.ui[field] ?? []).map(item => item.name));
      for (const item of ui[field]!) item.name = uniqueName(used, item.name);
      Object.assign(candidate.ui, { [field]: [...candidate.ui[field] ?? [], ...ui[field]!] });
    }
    if (ui.prefabInstances?.length) (candidate.ui.prefabInstances ??= []).push(...ui.prefabInstances);
    for (const field of ['pages', 'pageInterfaces', 'pageVariables', 'systemPageNames'] as const) if (ui[field]) Object.assign(candidate.ui, { [field]: { ...candidate.ui[field], ...ui[field] } });
  }
  if (data.folders.length || options.destinationFolderId) {
    const state = candidate.contentBrowser ??= { folders: [], assignments: {}, favorites: [] };
    for (const folder of data.folders) names.set(pair('folder', folder.id), generate('folder'));
    for (const folder of data.folders) {
      const parentId = folder.parentId ? map('folder', folder.parentId) : options.destinationFolderId;
      const used = new Set(state.folders.filter(item => item.parentId === parentId).map(item => item.name));
      state.folders.push({ ...folder, id: map('folder', folder.id)!, name: uniqueName(used, folder.name, 80), parentId });
    }
    for (const entry of data.entries) {
      if (entry.key.startsWith('asset:') && data.missingAssets.some(asset => entry.key === 'asset:' + asset.id)) continue;
      const destination = data.assignments[entry.key] ? map('folder', data.assignments[entry.key]) : options.destinationFolderId;
      if (destination) state.assignments[moved(entry.key)] = destination;
    }
  }
  for (const { origin, keys } of data.origins ?? []) {
    const pages = keys.filter(key => key.startsWith('ui-page:ui:')).map(key => ({ schemeId: 'base', slot: key.slice(11) as BuiltinUiPage }));
    const resourceIds = keys.filter(key => !key.startsWith('ui-page:ui:') && !data.missingAssets.some(asset => 'asset:' + asset.id === key)).map(moved).map(key => key.slice(key.indexOf(':') + 1));
    if (pages.length || resourceIds.length) retainExtensionOrigins(candidate.extensions ??= { formatVersion: 2, installed: [], adoptions: [] }, [origin], { resourceIds, ...(pages.length && { pages }) });
  }
  assertRetainedConfirmationMappings(project, candidate, interactionConsumers);
  requireProjectFormat(candidate, pageAndBindingFormat(candidate));
  const runtimeProblems = gameRuntimeProblems(project);
  const runtimeProblem = gameRuntimeProblems(candidate).find(problem => !runtimeProblems.some(previous => previous.componentId === problem.componentId && previous.message === problem.message));
  if (runtimeProblem) throw new Error('游戏运行时常驻对象不能导入：' + runtimeProblem.message);
  const valid = projectSchema.safeParse(candidate);
  if (!valid.success) throw new Error(`导入后工程超出容量或结构无效（${valid.error.issues[0].path.join('.')}）：${valid.error.issues[0].message}`);
  rejectNewErrors(project, candidate);
  const result: ResourceShareImportResult = { project: candidate, keys: data.roots.map(moved), warnings };
  return { result, media };
}

export function mergeResourceShare(project: Project, data: ResourceShareData, options: ResourceShareImportOptions = {}): ResourceShareImportResult {
  return prepareResourceShareImport(project, data, options).result;
}
