import type { Project, UiComponent } from './model';
import { managedListNames, managedListSlotKinds, managedListSlotNames, managedListTypes, type ManagedList, type ManagedListControl, type ManagedListItem, type ManagedListKind, type ManagedListRow, type ManagedListSlot } from './ui-managed-list-schema';

export function managedListItemLabel(project: Pick<Project, 'assets' | 'characters'>, item: ManagedListItem): string {
  return item.label?.trim() || (item.narrator ? '旁白' : item.characterId ? project.characters.find(character => character.id === item.characterId)?.name : project.assets.find(asset => asset.id === (item.assetId ?? item.variants?.[0]))?.name) || '来源缺失';
}

export function managedListDescendants(components: readonly UiComponent[], rootId: string): UiComponent[] {
  const children = new Map<string, UiComponent[]>();
  for (const component of components) {
    const parent = component.objectId ?? component.parentId;
    if (!parent) continue;
    const bucket = children.get(parent);
    if (bucket) bucket.push(component); else children.set(parent, [component]);
  }
  const root = components.find(component => component.id === rootId), result: UiComponent[] = root ? [root] : [], seen = new Set([rootId]);
  for (let index = 0; index < result.length; index++) for (const child of children.get(result[index].id) ?? []) if (!seen.has(child.id)) { seen.add(child.id); result.push(child); }
  return result;
}

export const managedListSlots = (kind: ManagedListKind): ManagedListSlot[] => kind === 'voice' ? ['label', 'slider', 'activate'] : kind === 'gallery' ? ['label', 'image', 'activate'] : ['label', 'activate'];
const authoredSlider = Symbol('managedListAuthoredSlider');
type ProjectedSlider = UiComponent & { [authoredSlider]?: UiComponent };
const authoredListPart = (component: ProjectedSlider) => component[authoredSlider] ?? component;
export function managedListValidationComponent(component: UiComponent): UiComponent {
  const authored = (component as ProjectedSlider)[authoredSlider];
  return authored ? { ...component, kind: authored.kind, preference: authored.preference, preferenceCharacterId: authored.preferenceCharacterId, parameterId: authored.parameterId } : component;
}
const rowFields = new Set(['id','page','name','kind','text','x','y','width','height','parentId','objectId','objectRoot','style','assetId','imageMode','imageEffects','skin','slider','active','visible','disabled','tooltip','editor','layout','layer','childLayer','inheritState']);
export function managedRowTemplateProblem(template: readonly UiComponent[]) {
  for (const node of template) {
    if (!['panel','text','image','preference','button'].includes(node.kind)) return `行预制体不支持“${node.name || node.id}”的组件类型。`;
    const field = Object.keys(node).find(key => !rowFields.has(key) && node[key as keyof UiComponent] !== undefined);
    if (field) return `行预制体“${node.name || node.id}”的 ${field} 不是可重复的外观配置。请将逻辑或绑定添加到列表对象或独立条目行。`;
  }
}
export const managedChromeNames: Record<ManagedListControl, string> = { previousPage: '上一页', nextPage: '下一页', pageLabel: '页码文字', viewerRoot: '大图查看器', viewerImage: '大图图像', previousImage: '上一张', nextImage: '下一张', close: '关闭大图', zoom: '缩放', stop: '停止试听' };
export const managedChromeControls = (kind: ManagedListKind): ManagedListControl[] => ['previousPage', 'nextPage', 'pageLabel', ...(kind === 'gallery' ? ['viewerRoot', 'viewerImage', 'previousImage', 'nextImage', 'close', 'zoom'] as const : ['stop'] as const)];
export function managedUiListProblems(project: Project, host: UiComponent, list: ManagedList, components: readonly UiComponent[]): string[] {
  const issues: string[] = [];
  const characters = new Set(project.characters.map(character => character.id)), assets = new Map(project.assets.map(asset => [asset.id, asset.kind]));
  if (host.scriptBehaviors?.filter(behavior => behavior.builtin?.list).length !== 1) issues.push('一个列表对象只能挂载一个列表功能组件。');
  if (components.length) {
    const within = new Set(managedListDescendants(components, host.id).map(component => component.id));
    const byId = new Map(components.filter(component => within.has(component.id)).map(component => [component.id, authoredListPart(component)]));
    const template = managedListDescendants(components, list.templateRootId).map(authoredListPart), source = new Map(template.map(component => [component.id, component]));
    const templateProblem = managedRowTemplateProblem(template); if (templateProblem) issues.push(templateProblem);
    if (!byId.get(list.templateRootId)?.objectRoot) issues.push('行预制体对象缺失，请重新选择。');
    if (!byId.get(list.viewportId)?.objectRoot) issues.push('列表显示区域缺失，请恢复该对象。');
    if (list.legacyWidgetId && !components.some(component => component.id === list.legacyWidgetId && component.objectId === host.id && component.kind === (list.kind === 'gallery' ? 'galleryGrid' : 'musicTrackList'))) issues.push('原页面列表呈现组件已缺失，请恢复该组件。');
    for (const key of managedListSlots(list.kind)) {
      const id = list.slots[key];
      if (!id && (key === 'activate' && list.kind === 'voice' || key === 'label' && list.kind === 'gallery')) continue;
      if (!id || !within.has(id) || source.get(id)?.kind !== managedListSlotKinds[key]) issues.push(`行预制体的${managedListSlotNames[key]}缺失或类型已改变，请重新连接。`);
    }
    for (const [role, target] of Object.entries(list.chrome) as [ManagedListControl, string][]) {
      const kind = role === 'viewerRoot' ? 'panel' : role === 'viewerImage' ? 'image' : role === 'pageLabel' ? 'text' : 'button';
      if (byId.get(target)?.kind !== kind) issues.push(`${managedChromeNames[role]}的目标已缺失或类型已改变。`);
    }
    if (list.kind === 'gallery' && !list.legacyWidgetId) for (const role of ['viewerRoot','viewerImage','close'] as const) if (!list.chrome[role]) issues.push(`查看器的${managedChromeNames[role]}未指定，请重新连接。`);
    for (const row of [...list.cells, ...list.items.flatMap(entry => entry.row ? [entry.row] : [])]) {
      if (!byId.get(row.rootId)?.objectRoot || row.parts[list.templateRootId] !== row.rootId) { issues.push('已生成的行对象缺失。'); break; }
      if ((Object.entries(list.slots) as [ManagedListSlot, string][]).some(([role, slot]) => byId.get(row.parts[slot])?.kind !== managedListSlotKinds[role])) { issues.push('已生成行中的指定组件缺失或类型已改变，请恢复原目标或重新生成该行。'); break; }
    }
  }
  for (const item of list.items) {
    if (item.characterId && !characters.has(item.characterId)) issues.push(`条目“${item.label || item.characterId}”的角色缺失，请重新指定。`);
    if ([item.assetId, item.sampleAssetId].some(id => id && assets.get(id) !== 'audio')) issues.push(`条目“${item.label || item.id}”的音频缺失。`);
    if ([item.thumbnailAssetId, ...(item.variants ?? [])].some(id => id && assets.get(id) !== 'image')) issues.push(`条目“${item.label || item.id}”的图片缺失。`);
  }
  if (list.lockedAssetId && assets.get(list.lockedAssetId) !== 'image') issues.push('锁定占位图缺失。');
  return issues;
}

export type ManagedPartRole = ManagedListSlot | ManagedListControl | 'template' | 'cell' | 'part' | 'viewport';
export interface ManagedPart { owner: string; role: ManagedPartRole; item?: string; cell?: number; row?: string }
export interface ManagedListSpec { owner: string; enabled: boolean; list: ManagedList; labels: Record<string, string>; missingCharacters: Set<string>; positions: Map<string, number>; variantIds: Set<string> }
export interface ManagedListIndex { parts: Map<string, ManagedPart>; specs: Map<string, ManagedListSpec>; disabledWidgets: Set<string> }

export function managedListIndex(project: Project, components: readonly UiComponent[]): ManagedListIndex {
  const parts = new Map<string, ManagedPart>(), specs = new Map<string, ManagedListSpec>(), disabledWidgets = new Set<string>();
  let characters: Map<string, string> | undefined, assets: Map<string, string> | undefined;
  for (const host of components) for (const behavior of host.scriptBehaviors ?? []) {
    const list = behavior.builtin?.list;
    if (!list || behavior.builtin?.type !== managedListTypes[list.kind]) continue;
    if (list.legacyWidgetId) {
      const kind = list.kind === 'gallery' ? 'galleryGrid' : list.kind === 'music' ? 'musicTrackList' : undefined;
      if (behavior.enabled === false && kind && components.some(node => node.id === list.legacyWidgetId && node.objectId === host.id && node.page === host.page && (node.kind === kind || node.kind === 'panel'))) disabledWidgets.add(list.legacyWidgetId);
      continue;
    }
    const names = characters ??= new Map(project.characters.map(item => [item.id, item.name])); const library = assets ??= new Map(project.assets.map(item => [item.id, item.name]));
    const labels = Object.fromEntries(list.items.map(item => [item.id, item.label?.trim() || (item.narrator ? '旁白' : item.characterId ? names.get(item.characterId) : library.get(item.assetId ?? item.variants?.[0] ?? '')) || '来源缺失']));
    specs.set(host.id, { owner: host.id, enabled: behavior.enabled !== false, list, labels, missingCharacters: new Set(list.items.filter(item => item.characterId && !names.has(item.characterId)).map(item => item.id)), positions: new Map(list.items.map((item, index) => [item.id, index])), variantIds: new Set(list.items.flatMap(item => item.variants ?? [])) });
    const part = (id: string, role: ManagedPartRole, data: Partial<ManagedPart> = {}) => parts.set(id, { owner: host.id, role, ...data });
    part(list.viewportId, 'viewport');
    for (const node of managedListDescendants(components, list.templateRootId)) part(node.id, 'template');
    const mapRow = (row: ManagedListRow, meta: Partial<ManagedPart>) => {
      const data = { ...meta, row: row.rootId };
      for (const id of Object.values(row.parts)) part(id, 'part', data);
      part(row.rootId, 'cell', data);
      for (const [slot, source] of Object.entries(list.slots)) if (row.parts[source]) part(row.parts[source], slot as ManagedListSlot, data);
    };
    list.items.forEach(entry => { if (entry.row) mapRow(entry.row, { item: entry.id }); });
    list.cells.forEach((row, cell) => mapRow(row, { cell }));
    if (list.chrome.viewerRoot) for (const node of managedListDescendants(components, list.chrome.viewerRoot)) part(node.id, 'viewerRoot');
    for (const [key, id] of Object.entries(list.chrome)) {
      const owner = components.find(node => node.id === id)?.objectId;
      if (owner && owner !== host.id && owner !== list.chrome.viewerRoot && !parts.get(owner)?.row && key !== 'viewerImage') for (const node of managedListDescendants(components, owner)) part(node.id, key as ManagedListControl);
      part(id, key as ManagedListControl);
    }
  }
  return { parts, specs, disabledWidgets };
}

export interface ManagedListView { page: number; detail?: string; variant?: string; zoom?: boolean; playing?: string }
export const initialManagedListView = (): ManagedListView => ({ page: 0 });
export function managedListPage(list: ManagedList, view: ManagedListView) {
  const size = list.rows * list.columns, pages = Math.max(1, Math.ceil(list.items.length / size)), page = Math.max(0, Math.min(pages - 1, view.page));
  return { page, pages, size, first: list.mode === 'scroll' ? 0 : page * size };
}
export function managedListItemFor(list: ManagedList, view: ManagedListView, part: ManagedPart, positions?: ReadonlyMap<string, number>) {
  const { first, size } = managedListPage(list, view);
  if (part.item) {
    const index = positions?.get(part.item);
    if (index !== undefined) return list.mode === 'scroll' || first <= index && index < first + size ? list.items[index] : undefined;
    const items = list.mode === 'scroll' ? list.items : list.items.slice(first, first + size);
    return items.find(item => item.id === part.item);
  }
  if (part.cell === undefined) return;
  const item = list.items[first + part.cell];
  return item && !item.row ? item : undefined;
}
export const managedListVariants = (item: ManagedListItem, unlocks?: ReadonlySet<string>) => item.variants?.filter(id => item.unlocked || !unlocks || unlocks.has(id)) ?? [];
export function managedListPresentation(spec: ManagedListSpec, part: ManagedPart, view: ManagedListView, unlocks?: ReadonlySet<string>) {
  const { list } = spec, { role } = part, { page, pages } = managedListPage(list, view);
  const info: { visible: boolean; enabled?: boolean; selected?: boolean; text?: string; image?: string | null; zoom?: boolean; item?: ManagedListItem } = { visible: spec.enabled };
  if (role === 'template' || !spec.enabled) return { ...info, visible: false };
  if (['previousPage', 'nextPage', 'pageLabel'].includes(role)) return { ...info, visible: !view.detail && list.mode === 'pages' && pages > 1, enabled: role === 'previousPage' ? page > 0 : role === 'nextPage' ? page + 1 < pages : true, text: role === 'pageLabel' ? `${page + 1} / ${pages}` : undefined };
  if (role === 'viewport' || role === 'stop') return { ...info, visible: !view.detail, enabled: role === 'stop' ? !!view.playing : undefined };
  if (part.row) {
    const item = managedListItemFor(list, view, part, spec.positions);
    if (view.detail || !item) return { ...info, visible: false };
    const variants = managedListVariants(item, unlocks);
    const unlocked = list.kind === 'voice' ? !spec.missingCharacters.has(item.id) : list.kind === 'gallery' ? !!variants.length : !!item.assetId && (item.unlocked || !unlocks || unlocks.has(item.assetId));
    const thumb = item.thumbnailAssetId;
    return { ...info, item, text: role === 'label' ? spec.labels[item.id] : undefined, image: role === 'image' ? (unlocked ? thumb && (!spec.variantIds.has(thumb) || variants.includes(thumb) || unlocks?.has(thumb)) ? thumb : variants[0] : list.lockedAssetId) ?? null : undefined,
      selected: role === 'activate' && list.kind !== 'gallery' ? view.playing === item.id : undefined, enabled: role === 'slider' ? unlocked : role === 'activate' ? unlocked && (list.kind !== 'voice' || !!item.sampleAssetId) : undefined };
  }
  const selected = list.items.find(item => item.id === view.detail), variants = selected ? managedListVariants(selected, unlocks) : [], variant = variants.includes(view.variant ?? '') ? view.variant : variants[0];
  return { ...info, visible: !!variant, enabled: role === 'previousImage' || role === 'nextImage' ? variants.length > 1 : undefined, image: role === 'viewerImage' ? variant ?? null : undefined, zoom: role === 'viewerImage' && !!view.zoom };
}

export interface ManagedDesignSelection {
  selectedId?: string;
  hostId?: string;
  itemId?: string;
  sample?: 'unlocked' | 'locked' | 'empty';
}

/** 两种设计画布共享编辑焦点、锁定样例、详情与名单翻页规则。 */
export function managedListDesign(project: Project, components: readonly UiComponent[], request?: ManagedDesignSelection) {
  const selectedId = request?.selectedId;
  const result = new Map<string, { visible: boolean; text?: string; image?: string | null; zoom?: boolean; scrollY?: number }>();
  const index = managedListIndex(project, components), selection = selectedId && index.parts.get(selectedId), locked = new Set<string>();
  for (const id of index.disabledWidgets) result.set(id, { visible: false });
  for (const spec of index.specs.values()) {
    const current = request?.hostId === spec.owner ? request : undefined;
    const source = !!selection && selection.owner === spec.owner && selection.role === 'template';
    const viewer = !!selection && selection.owner === spec.owner && !selection.row && ['viewerRoot','viewerImage','previousImage','nextImage','close','zoom'].includes(selection.role);
    const entryId = current?.itemId ?? (selection && selection.owner === spec.owner && selection.item);
    const position = spec.list.items.findIndex(entry => entry.id === entryId), entry = spec.list.items[Math.max(0, position)];
    const page = Math.max(0, Math.floor(position / (spec.list.rows * spec.list.columns)));
    const view = { page, detail: viewer ? entry?.id : undefined, variant: viewer ? entry?.variants?.[0] : undefined };
    const sample = current?.sample === 'locked' ? { ...spec, list: { ...spec.list, items: spec.list.items.map(item => ({ ...item, unlocked: undefined })) } } : spec;
    for (const [id, part] of index.parts) {
      if (part.owner !== spec.owner) continue;
      const value = managedListPresentation(sample, part, view, current?.sample === 'locked' ? locked : undefined);
      const visible = source ? part.role === 'template' : current?.sample === 'empty' ? !part.row && part.role === 'viewport' : viewer && !entry ? !part.row && !['viewport','template','pageLabel','previousPage','nextPage','stop'].includes(part.role) : value.visible;
      const scrollY = part.role === 'viewport' && spec.list.mode === 'scroll' && position >= spec.list.rows * spec.list.columns ? Math.floor(position / spec.list.columns) * project.height * (components.find(node => node.id === spec.owner)?.height ?? 1) * .88 / spec.list.rows : undefined;
      result.set(id, { ...value, visible, scrollY });
    }
  }
  return result;
}

export function managedListAction(spec: ManagedListSpec, part: ManagedPart, view: ManagedListView, identity: string | undefined, unlocks?: ReadonlySet<string>): ManagedListView {
  const presented = managedListPresentation(spec, part, view, unlocks);
  if (!presented.visible || presented.enabled === false || part.row && presented.item?.id !== identity) return view;
  const { list } = spec, page = managedListPage(list, view).page;
  switch (part.role) {
    case 'previousPage': return { ...view, page: page - 1 };
    case 'nextPage': return { ...view, page: page + 1 };
    case 'activate': {
      if (!presented.item) return view;
      return list.kind === 'gallery' ? { ...view, detail: presented.item.id, variant: managedListVariants(presented.item, unlocks)[0], zoom: false } : { ...view, playing: presented.item.id };
    }
    case 'previousImage': case 'nextImage': {
      const item = list.items.find(entry => entry.id === view.detail);
      if (!item) return view;
      const variants = managedListVariants(item, unlocks), index = variants.indexOf(view.variant ?? '');
      return variants.length ? { ...view, variant: variants[(index + (part.role === 'nextImage' ? 1 : -1) + variants.length) % variants.length], zoom: false } : view;
    }
    case 'zoom': return { ...view, zoom: !view.zoom };
    case 'close': return { ...view, detail: undefined, variant: undefined, zoom: false };
    case 'stop': return { ...view, playing: undefined };
    default: return view;
  }
}

export const managedListTitle = (kind: ManagedListKind) => managedListNames[kind];

export function projectManagedVoiceSliders(project: Project, components: readonly UiComponent[]): readonly UiComponent[] {
  const bindings = new Map<string, { characterId?: string; text: string } | undefined>();
  for (const host of components) for (const behavior of host.scriptBehaviors ?? []) {
    const list = behavior.builtin?.list;
    if (list?.kind !== 'voice' || !list.slots.slider) continue;
    bindings.set(list.slots.slider, undefined);
    for (const item of list.items) {
      const slider = item.row?.parts[list.slots.slider];
      if (slider) bindings.set(slider, behavior.enabled !== false && (item.narrator || project.characters.some(character => character.id === item.characterId)) ? { characterId: item.characterId, text: managedListItemLabel(project, item) } : undefined);
    }
  }
  return bindings.size ? components.map((component): UiComponent => {
    if (component.kind !== 'preference' || !bindings.has(component.id)) return component;
    const binding = bindings.get(component.id);
    const projected: ProjectedSlider = { ...component, [authoredSlider]: authoredListPart(component), ...(binding ? { text: binding.text, preference: 'characterVolume' as const, preferenceCharacterId: binding.characterId, parameterId: undefined } : {}) };
    return projected;
  }) : components;
}
