import { makeId, uiComponentLimit, uiComponentSchema, uiCustomComponentSchema, uiPrefabInternalIds, type Project, type UiComponent, type UiPrefab, type UiPrefabInstance } from './model';
import { assertUnlocked, editTarget, templatePage, type TemplatePage } from './ui-component-templates';
import { managedUiListFormat, pageAndBindingFormat, requireProjectFormat } from './project-format';
import { cloneData } from './project-mutation';
import { sameProjectValue } from './project-history';
import { collectReferences, projectShape } from './project-references';
import { materializeUiPrefab, uiPrefabProblems } from './ui-prefab';
import { managedListDescendants, managedListItemLabel } from './ui-managed-list';
import { buildManagedUiList, copyManagedRow, reconcileManagedRows, removeManagedParts } from './ui-managed-list-build';
import { managedListSchema, type ManagedList, type ManagedListKind } from './ui-managed-list-schema';
import { uiComponentPageProblems } from './ui-component-page';
import { componentSystemRoles } from './ui-system-presenters';

export { buildManagedUiList, defaultManagedItems, managedListCellRect, type ManagedListBuildOptions } from './ui-managed-list-build';
export { managedListNames, managedListSlotKinds } from './ui-managed-list-schema';

function ensureLocalPage(project: Project, pageId: string, hostId: string) {
  const page = templatePage(project, pageId), host = page?.components.find(node => node.id === hostId);
  if (!page || !host) throw new Error('列表对象已不存在。');
  return { page, target: editTarget(project, page, host) };
}

export function addManagedUiList(project: Project, pageId: string, hostId: string, kind: ManagedListKind) {
  const { page, target } = ensureLocalPage(project, pageId, hostId), nodes = buildManagedUiList(project, target, kind);
  if (page.local.length + nodes.length > uiComponentLimit) throw new Error('当前方案的对象数量已达到上限。');
  page.local.push(...nodes); requireProjectFormat(project, managedUiListFormat);
}

function materializeRowPrefab(project: Project, prefab: UiPrefab, page: TemplatePage, pageId: string, hostId: string, list: ManagedList) {
  const root = prefab.components.find(component => component.id === prefab.rootId);
  if (!root?.objectRoot || prefab.graphs.length || prefab.animations.length || prefab.bindings.length || prefab.components.some(component => !['panel','text','image','preference','button'].includes(component.kind) || component.controller || component.scriptBehaviors?.length || component.events || component.repeat || component.blueprintId || component.propertyControls || component.action || component.audioSource || component.stageDisplay || component.dialogueIndicator)) throw new Error('请选择由普通对象、文字、图像、滑条和按钮组成的外观预制体。');
  const problem = uiPrefabProblems(project, prefab)[0]; if (problem) throw new Error(problem);
  const scheme = page.page === 'custom' ? undefined : project.ui.activeInstanceId ?? 'base';
  const old = project.ui.prefabInstances?.find(instance => instance.pageId === pageId && instance.uiInstanceId === scheme && instance.rootId === list.templateRootId);
  if (old?.prefabId === prefab.id) throw new Error('已使用此来源，请用“同步行预制体”接收更新。');
  if (!old && (project.ui.prefabInstances?.length ?? 0) >= 1024) throw new Error('预制体实例数量已达上限。');
  const ids = Object.fromEntries(uiPrefabInternalIds(prefab).map(id => [id, id === prefab.rootId ? list.templateRootId : makeId('ui')]));
  const instance: UiPrefabInstance = { id: makeId('prefab_instance'), prefabId: prefab.id, pageId, uiInstanceId: scheme, rootId: list.templateRootId, ids, bindings: {}, baseline: cloneData(prefab) };
  const placed = materializeUiPrefab(project, prefab, instance);
  placed.components.find(node => node.id === list.templateRootId)!.parentId = hostId;
  return { components: placed.components, instances: [...(project.ui.prefabInstances ?? []).filter(item => item.id !== old?.id), instance] };
}

export function editManagedUiList(project: Project, pageId: string, hostId: string, mountId: string, edit: (list: ManagedList, context: { localize: (id: string) => void; usePrefab: (prefab: UiPrefab) => void }) => void) {
  const page = templatePage(project, pageId), target = page?.components.find(node => node.id === hostId), mount = target?.scriptBehaviors?.find(item => item.id === mountId)?.builtin;
  if (!page || !target) throw new Error('列表对象已不存在。');
  assertUnlocked(page,target);
  if (!mount?.list) throw new Error('列表组件已不存在。');
  const previous = mount.list, list = cloneData(previous), peers = managedListDescendants(page.components, hostId);
  const originals = new Map(peers.map(node => [node.id, node])), working = peers.map(node => cloneData(node));
  let template = managedListDescendants(working, list.templateRootId);
  let replacedInstances: UiPrefabInstance[] | undefined;
  edit(list, { localize(id) {
    const index = list.items.findIndex(item => item.id === id); if (index < 0) throw new Error('条目已移除。');
    const entry = list.items[index]; entry.row ??= copyManagedRow(template, list, working, makeId, index, managedListItemLabel(project, entry));
  }, usePrefab(prefab) {
    const placed = materializeRowPrefab(project, prefab, page, pageId, hostId, list), source = placed.components, oldIds = new Set(template.map(node => node.id));
    replacedInstances = placed.instances;
    for (let index = working.length - 1; index >= 0; index--) if (oldIds.has(working[index].id)) working.splice(index, 1);
    working.push(...source); template = source; list.slots = {};
  } });
  managedListSchema.parse(list);
  const entries = new Set(list.items.map(item => item.id));
  for (const entry of previous.items) if (entry.row && !entries.has(entry.id)) removeManagedParts(working, entry.row, list.viewportId);
  reconcileManagedRows(project, working, list, template, makeId, previous);
  const kept = new Set(working.map(node => node.id)), localIds = new Set(page.local.map(node => node.id));
  const removed = [...originals.values()].filter(node => node.id !== hostId && !kept.has(node.id));
  const changed = working.filter(node => node.id !== hostId && !sameProjectValue(originals.get(node.id), node));
  if (localIds.size - removed.filter(node => localIds.has(node.id)).length + changed.filter(node => !localIds.has(node.id)).length > uiComponentLimit) throw new Error('当前方案空间不足，请减少条目或使用分页。');
  for (const node of [...removed, ...changed.filter(node => originals.has(node.id))]) assertUnlocked(page, originals.get(node.id)!);
  if (removed.length) {
    const deleting = new Set(removed.map(node => node.id));
    const linked = collectReferences(project, projectShape).find(ref => ref.kind === 'component' && ref.role === 'use' && deleting.has(ref.id) && !ref.path.includes('baseline') && !ref.path.includes('parts') && !ref.path.includes('ids') && !ref.path.includes('slots') && !['parentId','objectId','rootId'].includes(String(ref.path.at(-1))));
    if (linked) throw new Error(`“${originals.get(linked.id)?.name || linked.id}”仍被 ${linked.path.join('.')} 使用，请先解除关联。`);
  }
  if (replacedInstances) project.ui.prefabInstances = replacedInstances;
  editTarget(project,page,target).scriptBehaviors!.find(item => item.id === mountId)!.builtin!.list = list;
  for (const node of removed) {
    const index = page.local.findIndex(component => component.id === node.id);
    if (index >= 0) page.local.splice(index, 1);
    const scheme = page.page !== 'custom' && project.ui.instances?.find(item => item.id === project.ui.activeInstanceId);
    if (scheme && !scheme.hiddenComponentIds?.includes(node.id)) (scheme.hiddenComponentIds ??= []).push(node.id);
  }
  for (const node of changed) {
    const original = originals.get(node.id);
    if (!original) { page.local.push(node); continue; }
    const updated = editTarget(project, page, original);
    for (const field of Object.keys(updated) as (keyof UiComponent)[]) if (!Object.hasOwn(node, field)) delete updated[field];
    Object.assign(updated, node);
  }
  requireProjectFormat(project, managedUiListFormat);
}

export function removeManagedUiList(project: Project, pageId: string, hostId: string, mountId: string) {
  const page = templatePage(project, pageId), host = page?.components.find(node => node.id === hostId), mount = host?.scriptBehaviors?.find(item => item.id === mountId);
  if (!page || !host) throw new Error('列表对象已不存在。');
  if (!mount?.builtin?.list) throw new Error('列表组件已不存在。');
  const list = mount.builtin.list, components = new Map(page.components.map(node => [node.id,node]));
  const updates = new Map<string, Partial<UiComponent>>(), characters = new Set(project.characters.map(character => character.id));
  const presenterRoles = page.page === 'custom' ? new Set(componentSystemRoles(page.components, true)) : undefined;
  if (list.legacyWidgetId) {
    const widget = components.get(list.legacyWidgetId);
    if (!widget || widget.objectId !== hostId || widget.kind !== (list.kind === 'gallery' ? 'galleryGrid' : 'musicTrackList')) throw new Error('原外观控件已缺失或类型改变，无法安全写回名单。');
    const collection = { ...widget.list };
    if (list.items.some(item => item.unlocked || item.row || list.kind === 'music' && item.label)) throw new Error('名单含有原外观控件无法表达的配置，保留列表组件。');
    if (list.kind === 'gallery') {
      const previous = new Map(collection.galleryGroups?.map(group => [group.id,group]));
      collection.galleryGroups = list.items.map(item => {
        const old = previous.get(item.id), variants = item.variants ?? [];
        return { ...old, id: item.id, name: item.label ?? managedListItemLabel(project,item), assetIds: [...variants], thumbnailAssetId: item.thumbnailAssetId, ...(old?.variantUnlockWhen ? { variantUnlockWhen: Object.fromEntries(Object.entries(old.variantUnlockWhen).filter(([id]) => variants.includes(id))) } : {}) };
      });
      delete collection.assetIds;
    } else collection.assetIds = list.items.map(item => { if (!item.assetId) throw new Error('曲目来源缺失，无法写回原名单。'); return item.assetId; });
    const candidate = { ...widget, list: collection }, schema = page.page === 'custom' ? uiCustomComponentSchema : uiComponentSchema;
    const checked = schema.safeParse(candidate), problem = checked.success ? uiComponentPageProblems(candidate, presenterRoles)[0] : checked.error.issues[0];
    if (problem) throw new Error(`原外观控件无法保存当前名单，列表组件已保留：${problem.message}`);
    updates.set(widget.id, { list: collection });
  }
  for (const entry of list.items) {
    if (!entry.row) continue;
    const label = list.slots.label && components.get(entry.row.parts[list.slots.label]);
    if (label && label.kind === 'text') updates.set(label.id, { text: managedListItemLabel(project,entry) });
    const slider = list.kind === 'voice' && list.slots.slider && components.get(entry.row.parts[list.slots.slider]);
    if (slider && slider.kind === 'preference') {
      const binding = { preference: 'characterVolume' as const, preferenceCharacterId: entry.characterId, parameterId: undefined };
      const valid = (entry.narrator || entry.characterId && characters.has(entry.characterId)) && !uiComponentPageProblems({ ...slider, ...binding }, presenterRoles).length;
      updates.set(slider.id, valid ? { ...binding, ...(mount.enabled === false ? { active: false } : {}) } : { active: false, readOnly: true });
    }
    if (list.kind === 'gallery' && components.has(entry.row.rootId)) updates.set(entry.row.rootId, { visible: false });
  }
  for (const id of [list.templateRootId, list.chrome.viewerRoot, ...list.cells.map(row => row.rootId)]) if (id && components.has(id)) updates.set(id, { visible: false });
  assertUnlocked(page, host);
  for (const id of updates.keys()) assertUnlocked(page, components.get(id)!);
  for (const [id, fields] of updates) Object.assign(editTarget(project,page,components.get(id)!),fields);
  const target = editTarget(project,page,host);
  target.scriptBehaviors = target.scriptBehaviors!.filter(item => item.id !== mountId);
  if (!target.scriptBehaviors.length) delete target.scriptBehaviors;
  requireProjectFormat(project, pageAndBindingFormat(project));
}
