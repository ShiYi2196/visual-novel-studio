import { makeId, uiComponentLimit, type Project, type UiComponent } from './model';
import { cloneData } from './project-mutation';
import { managedListDescendants, managedListItemLabel, managedChromeNames, managedRowTemplateProblem } from './ui-managed-list';
import { managedListNames, managedListSchema, managedListSlotKinds, managedListTypes, type ManagedList, type ManagedListControl, type ManagedListItemInput, type ManagedListKind, type ManagedListRow } from './ui-managed-list-schema';

type IdFactory = (prefix: string) => string;
type Rect = [number, number, number, number];
const whole: Rect = [0, 0, 1, 1];
const rect = ([x, y, width, height]: Rect) => ({ x, y, width, height });
export interface ManagedListBuildOptions { makeId?: IdFactory; rows?: number; columns?: number; mode?: ManagedList['mode']; gapX?: number; gapY?: number; lockedAssetId?: string }

export function managedListCellRect(list: ManagedList, index: number) {
  const slot = list.mode === 'pages' ? index % (list.rows * list.columns) : index;
  const gapX = Math.min(list.gapX, .8 / list.columns), gapY = Math.min(list.gapY, .8 / list.rows);
  const width = (1 - (list.columns - 1) * gapX) / list.columns, height = (1 - (list.rows - 1) * gapY) / list.rows;
  return { x: slot % list.columns * (width + gapX), y: Math.floor(slot / list.columns) * (height + gapY), width, height };
}

export function copyManagedRow(template: UiComponent[], list: ManagedList, nodes: UiComponent[], newId: IdFactory, index: number, name: string): ManagedListRow {
  const problem = managedRowTemplateProblem(template); if (problem) throw new Error(problem);
  const parts = Object.fromEntries(template.map(part => [part.id, newId('ui')]));
  for (const source of template) {
    const child = cloneData(source); child.id = parts[source.id];
    if (source.id === list.templateRootId) { child.parentId = list.viewportId; child.name = name; Object.assign(child, managedListCellRect(list, index)); }
    else if (child.objectId) child.objectId = parts[child.objectId]; else if (child.parentId) child.parentId = parts[child.parentId];
    nodes.push(child);
  }
  return { rootId: parts[list.templateRootId], parts };
}

export function buildManagedUiList(project: Project, host: UiComponent, kind: ManagedListKind, items: readonly ManagedListItemInput[] = [], options: ManagedListBuildOptions = {}): UiComponent[] {
  if (!host.objectRoot || host.kind !== 'panel' || host.objectId || host.scriptBehaviors?.some(behavior => behavior.builtin?.list)) throw new Error('请选择尚未挂载列表组件的空对象。');
  const newId = options.makeId ?? makeId, nodes: UiComponent[] = [];
  const object = (parent: string, name: string, bounds: Rect = whole) => { const node: UiComponent = { id: newId('ui'), page: host.page, kind: 'panel', objectRoot: true, parentId: parent, name, text: '', ...rect(bounds) }; nodes.push(node); return node; };
  const attach = (parent: UiComponent, kind: UiComponent['kind'], name: string, fields?: Partial<UiComponent>) => { const node: UiComponent = { id: newId('ui'), page: host.page, kind, objectId: parent.id, name, text: '', ...rect(whole), ...fields }; nodes.push(node); return node; };
  const title = (parent: UiComponent, text: string) => attach(parent, 'text', '文字', { text, style: { textBox: 'caption', fontSize: 21, align: 'center' } });
  const button = (parent: string, text: string, bounds: Rect) => {
    const owner = object(parent, text, bounds);
    attach(owner, 'image', '图像', { imageMode: 'color', childLayer: 'background', inheritState: true, style: { background: '#364347', hoverBackground: '#4d6065', pressedBackground: '#27393c', disabledBackground:'#32383a' } });
    title(owner, text).inheritState = true;
    return attach(owner, 'button', '点击交互', { skin: { hideText: true }, style: { background:'#00000000', hoverBackground:'#00000000', pressedBackground:'#00000000', disabledBackground:'#00000000', borderWidth:0 } });
  };
  const template = object(host.id, '行预制体', [0, 0, 1, .15]), viewport = object(host.id, '列表显示区域', [0, 0, 1, .88]);
  viewport.layout = { version: 1, clip: true, scroll: kind === 'voice' ? 'vertical' : 'none' };
  const list: ManagedList = { kind, templateRootId: template.id, viewportId: viewport.id, slots: {}, items: items.map(item => ({ ...cloneData(item), id: item.id ?? newId('entry') })), cells: [], chrome: {}, columns: options.columns ?? (kind === 'gallery' ? 3 : 1), rows: options.rows ?? (kind === 'gallery' ? 2 : 5), gapX: options.gapX ?? .025, gapY: options.gapY ?? .025, mode: options.mode ?? (kind === 'voice' ? 'scroll' : 'pages'), ...(options.lockedAssetId ? { lockedAssetId: options.lockedAssetId } : {}) };
  if (kind === 'gallery') {
    const image = object(template.id, '缩略图', [0, 0, 1, .79]);
    list.slots.image = attach(image, 'image', '图像', { imageMode: 'image', style: { imageFit: 'contain', background: '#283135' } }).id;
    list.slots.label = title(object(template.id, '条目名称', [0, .8, 1, .2]), '图片名称').id;
    list.slots.activate = attach(template, 'button', '查看图片', { skin: { hideText: true }, style: { background: '#00000000', hoverBackground: '#ffffff15' } }).id;
  } else if (kind === 'voice') {
    list.slots.label = title(object(template.id, '角色名称', [0, 0, .27, 1]), '角色名称').id;
    list.slots.slider = attach(object(template.id, '音量', [.285, .12, .49, .76]), 'preference', '音量滑条', { slider: { showLabel: false, showPercentage: true }, style: { background: '#00000000' } }).id;
    list.slots.activate = button(template.id, '试听', [.8, .1, .2, .8]).id;
  } else {
    list.slots.label = title(object(template.id, '曲目名称', [0, 0, .74, 1]), '曲目名称').id;
    list.slots.activate = button(template.id, '播放', [.77, .09, .23, .82]).id;
  }
  const nav = (key: ManagedListControl, label: string, bounds: Rect, parent = host.id) => { list.chrome[key] = button(parent, label, bounds).id; };
  nav('previousPage', '上一页', [.16, .905, .18, .09]); nav('nextPage', '下一页', [.62, .905, .18, .09]);
  list.chrome.pageLabel = title(object(host.id, '页码', [.36, .905, .24, .09]), '1 / 1').id;
  if (kind === 'music' || kind === 'voice') nav('stop', '停止', [.815, .905, .185, .09]);
  if (kind === 'gallery') {
    const viewer = object(host.id, managedChromeNames.viewerRoot);
    viewer.layer = 50;
    list.chrome.viewerRoot = viewer.id;
    attach(viewer, 'image', '查看器底色', { imageMode: 'color', style: { background: '#15191b' } });
    list.chrome.viewerImage = attach(object(viewer.id, '大图画面', [0, 0, 1, .86]), 'image', '大图图像', { imageMode: 'image', style: { imageFit: 'contain', background: '#00000000' } }).id;
    nav('previousImage', '上一张', [.055, .89, .2, .095], viewer.id); nav('nextImage', '下一张', [.285, .89, .2, .095], viewer.id);
    nav('zoom', '缩放', [.515, .89, .2, .095], viewer.id); nav('close', '关闭', [.745, .89, .2, .095], viewer.id);
  }
  const sources = managedListDescendants(nodes, template.id);
  reconcileManagedRows(project, nodes, list, sources, newId);
  if (nodes.length > uiComponentLimit) throw new Error('列表生成的对象超过当前方案上限，请缩小显示行数。');
  managedListSchema.parse(list);
  (host.scriptBehaviors ??= []).push({ id: newId('builtin'), graphId: '', event: 'show', inputs: {}, builtin: { type: managedListTypes[kind], version: 1, fields: {}, list } });
  return nodes;
}

export function reconcileManagedRows(project: Project, nodes: UiComponent[], list: ManagedList, template: UiComponent[], newId: IdFactory, previous?: ManagedList) {
  if (list.legacyWidgetId) return;
  const pooled = list.kind !== 'voice' && list.mode === 'pages';
  const count = pooled ? Math.min(list.items.length, list.columns * list.rows) : 0;
  const toAdd = Math.max(0, count - list.cells.length) + (pooled ? 0 : list.items.filter(entry => !entry.row).length);
  const toRemove = list.cells.slice(count).reduce((total, row) => total + Object.keys(row.parts).length, 0);
  if (nodes.length - toRemove + toAdd * template.length > uiComponentLimit) throw new Error('列表超出方案对象上限，请使用分页或缩小排列容量。');
  for (let index = list.cells.length; index < count; index++) list.cells.push(copyManagedRow(template, list, nodes, newId, index, `显示格 ${index + 1}`));
  for (const removed of list.cells.splice(count)) removeManagedParts(nodes, removed, list.viewportId);
  const roots = new Map(nodes.map(node => [node.id, node]));
  const oldPositions = new Map(previous?.items.map((item, index) => [item.id, index]));
  const position = (row: ManagedListRow, index: number, previousIndex?: number) => {
    const root = roots.get(row.rootId);
    if (!root || !previous || previousIndex === undefined) return;
    const prior = managedListCellRect(previous, previousIndex), next = managedListCellRect(list, index);
    for (const key of ['x','y','width','height'] as const) if (prior[key] !== next[key]) {
      root[key] = key === 'width' || key === 'height' ? Math.max(.0001, root[key] * next[key] / prior[key]) : root[key] + next[key] - prior[key];
    }
  };
  list.items.forEach((entry, index) => {
    if (!pooled && !entry.row) entry.row = copyManagedRow(template, list, nodes, newId, index, managedListItemLabel(project, entry));
    if (entry.row) position(entry.row, index, oldPositions.get(entry.id));
  });
  list.cells.forEach((row, index) => { if (previous?.cells[index]?.rootId === row.rootId) position(row, index, index); });
  const viewport = nodes.find(component => component.id === list.viewportId);
  if (viewport && (!previous || previous.mode !== list.mode)) viewport.layout = { ...viewport.layout, version: 1, clip: list.mode === 'scroll' || (viewport.layout?.clip ?? true), scroll: list.mode === 'scroll' ? 'vertical' : 'none' };
}

export function removeManagedParts(nodes: UiComponent[], row: ManagedListRow, parent: string) {
  const ids = new Set(Object.values(row.parts));
  for (let index = nodes.length - 1; index >= 0; index--) {
    const component = nodes[index];
    if (ids.has(component.id)) nodes.splice(index, 1);
    else if (component.parentId && ids.has(component.parentId)) component.parentId = parent;
    else if (component.objectId && ids.has(component.objectId)) { delete component.objectId; component.parentId = parent; }
  }
}

export function defaultManagedItems(project: Project, kind: ManagedListKind): ManagedListItemInput[] {
  if (kind !== 'voice') return [];
  const used = new Set(project.characters.map(character => character.id)); let narrator = 'narrator', suffix = 0;
  while (used.has(narrator)) narrator = `narrator_${++suffix}`;
  return [{ id: narrator, narrator: true }, ...project.characters.map(character => ({ id: character.id, characterId: character.id }))];
}
export { managedListNames, managedListSlotKinds };
