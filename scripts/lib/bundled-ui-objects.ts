import { createHash } from 'node:crypto';
import { blueprintUiPropertyDefinition } from '../../src/core/blueprint-ui-property-batch';
import { uiComponentLimit, type BlueprintGraph, type BlueprintNode, type Project, type UiAnimationClip, type UiComponent } from '../../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import { projectIdentities } from '../../src/core/project-references';
import { uiSkinAsset, uiStateColor } from '../../src/core/ui';
import { preserveUiButtonTooltipDefault, uiButtonTooltipFollowsText } from '../../src/core/ui-button-behavior-state';
import { uiLayoutObservationProperties, uiLayoutPropertyFields } from '../../src/core/ui-layout';
import { componentKindName, componentName } from '../../src/core/ui-names';
import { uiObjectComponentHasInput } from '../../src/core/ui-object-projection';
import { uiPageTheme } from '../../src/core/ui-page-settings';
import { uiProperties, type UiProperty } from '../../src/core/ui-properties';
import { migrateBundledUiPrefabs } from './bundled-ui-prefabs';
import { migrateBundledUiRoutes } from './bundled-ui-routes';

export interface BundledUiObjectIds {
  owner: string;
  primary: string;
  visual?: string;
  text?: string;
  image?: string;
  interaction?: string;
}
export type BundledUiObjectMap = ReadonlyMap<string, BundledUiObjectIds>;
export interface BundledUiObjectHooks {
  afterObjects?: (project: Project, ids: BundledUiObjectMap, original: Project) => void;
}

const digestPrefix = (value: string) => createHash('sha256').update(value).digest('hex').slice(0, 12);

export function bundledUiObjectId(sourceId: string, role: Exclude<keyof BundledUiObjectIds, 'primary'>, occupied: ReadonlySet<string> = new Set()): string {
  const stem = /^[a-z][a-z0-9_]*$/.test(sourceId) ? sourceId : `ui_${digestPrefix(sourceId)}`;
  const prefix = `${stem}_${role}`;
  if (prefix.length <= 64 && !occupied.has(prefix)) return prefix;
  for (let attempt = 0; ; attempt++) {
    const digest = digestPrefix(`${sourceId}:${role}:${attempt}`);
    const suffix = `_${role}_${digest}`, candidate = `${stem.slice(0, 64 - suffix.length)}${suffix}`;
    if (!occupied.has(candidate)) return candidate;
  }
}

type Style = NonNullable<UiComponent['style']>;
const sharedRect = { x: 0, y: 0, width: 1, height: 1 };
const transparent = '#00000000';
const placement = ['parentId', 'childLayer', 'inheritState', 'layout', 'layer', 'editor', 'active', 'visible', 'visibleWhen', 'saveMode', 'repeat', 'controller'] as const;
const surfaceFields = ['background', 'hoverBackground', 'pressedBackground', 'selectedBackground', 'disabledBackground', 'borderColor', 'borderWidth', 'radius'] as const;
const states = { idle: 'background', hover: 'hoverBackground', pressed: 'pressedBackground', selected: 'selectedBackground', disabled: 'disabledBackground' } as const;
const stateNames = Object.keys(states) as (keyof typeof states)[];
const layoutProperties = new Set(['active', 'visible', 'opacity', 'layer', 'x', 'y', 'width', 'height', ...Object.keys(uiLayoutPropertyFields), ...uiLayoutObservationProperties]);

function fields<Item extends object, Key extends keyof Item>(source: Item, keys: readonly Key[]): Partial<Pick<Item, Key>> {
  return Object.fromEntries(keys.filter(key => source[key] !== undefined).map(key => [key, source[key]])) as Partial<Pick<Item, Key>>;
}

function isFlat(component: UiComponent) { return !component.objectId && !component.objectRoot; }

function hasButtonImage(component: UiComponent) {
  return !!(component.assetId || component.assetParameterId || component.imageEffects || stateNames.some(state => component.skin?.[state])
    || Object.keys(component.propertyControls ?? {}).some(key => key === 'idleImage' || key === 'image' || key.startsWith('image')));
}

interface OptionalParts { text: boolean; image: boolean }

function prefabOptionalParts(project: Project, liveCollections: readonly UiComponent[][]) {
  const definitions = new Map<string, Map<string, OptionalParts>>(), live = new Map<string, OptionalParts>();
  const sources = new Map<string, UiComponent[]>();
  for (const components of liveCollections) for (const component of components) {
    if (!isFlat(component) || component.kind !== 'button') continue;
    const group = sources.get(component.id);
    if (group) group.push(component); else sources.set(component.id, [component]);
  }
  const instances = project.ui.prefabInstances ?? [];
  for (const prefab of [...(project.ui.prefabs ?? []), ...instances.map(instance => instance.baseline)]) {
    let roles = definitions.get(prefab.id);
    if (!roles) definitions.set(prefab.id, roles = new Map());
    for (const component of prefab.components) {
      if (!isFlat(component) || component.kind !== 'button') continue;
      let parts = roles.get(component.id);
      if (!parts) roles.set(component.id, parts = { text: false, image: false });
      parts.text ||= !component.skin?.hideText; parts.image ||= hasButtonImage(component);
    }
  }
  for (const instance of instances) for (const [internal, local] of Object.entries(instance.ids)) {
    const parts = definitions.get(instance.prefabId)?.get(internal);
    if (!parts) continue;
    for (const component of sources.get(local) ?? []) {
      parts.text ||= !component.skin?.hideText; parts.image ||= hasButtonImage(component);
    }
    live.set(local, parts);
  }
  return { definitions, live };
}

function allocateParts(collections: readonly UiComponent[][], reserved: ReadonlySet<string>, optional?: ReadonlyMap<string, OptionalParts>): BundledUiObjectMap {
  const copies = new Map<string, UiComponent[]>(), occupied = new Set(reserved), result = new Map<string, BundledUiObjectIds>();
  for (const components of collections) for (const source of components) {
    occupied.add(source.id);
    if (!isFlat(source)) continue;
    const group = copies.get(source.id);
    if (group) group.push(source); else copies.set(source.id, [source]);
  }
  for (const id of [...copies.keys()].sort()) {
    const group = copies.get(id)!, source = group[0];
    if (group.some(copy => copy.kind !== source.kind || copy.page !== source.page)) throw new Error(`“${id}”在不同方案中的功能类型或所属页不一致，不能安全转换。`);
    const allocate = (role: Exclude<keyof BundledUiObjectIds, 'primary'>) => {
      const next = bundledUiObjectId(id, role, occupied); occupied.add(next); return next;
    };
    const ids: BundledUiObjectIds = { owner: allocate('owner'), primary: id };
    if (source.kind === 'button') {
      ids.interaction = id;
      ids.visual = allocate('visual');
      if (optional?.get(id)?.text || group.some(copy => !copy.skin?.hideText)) ids.text = allocate('text');
      ids.image = ids.visual;
    } else {
      if (source.kind === 'text') ids.text = id;
      if (source.kind === 'image') ids.image = id;
      if (uiObjectComponentHasInput(source)) ids.interaction = id;
      else ids.visual = id;
    }
    result.set(id, ids);
  }
  return result;
}

export function bundledUiPropertyTarget(ids: BundledUiObjectIds, property: string): { id: string; property: string } {
  if (layoutProperties.has(property)) return { id: ids.owner, property };
  if (ids.interaction !== ids.primary || !ids.visual) return { id: ids.primary, property };
  const path = Object.hasOwn(uiProperties, property) ? uiProperties[property as UiProperty].path : undefined;
  const need = (id?: string, key = property) => {
    if (!id) throw new Error(`“${ids.primary}”的属性“${property}”没有对应的组件，不能无损转换。`);
    return { id, property: key };
  };
  if (property === 'idleImage') return need(ids.image, 'image');
  if (path?.[0] === 'skin') throw new Error(`“${ids.primary}”的“${property}”不能转换为独立图片上等价的动态属性。`);
  if (path?.[0] === 'imageEffects' || property === 'image' || property === 'imageFit') return need(ids.image);
  if (path?.[0] === 'style' && surfaceFields.some(key => key === path[1])) return need(ids.visual);
  if (path?.[0] === 'style' || property === 'text') return need(ids.text);
  return { id: ids.primary, property };
}

function splitComponent(source: UiComponent, ids: BundledUiObjectIds, map: BundledUiObjectMap, accent: string): [UiComponent, UiComponent[]] {
  if (source.template || source.templatePart || source.templateFontSize !== undefined) throw new Error(`“${source.id}”仍依赖旧模板的联动字段，请先拆解模板。`);
  const style = source.style ?? {}, { opacity, playerOpacity, ...memberStyle } = style;
  const owner: UiComponent = { ...fields(source, placement), id: ids.owner, page: source.page, kind: 'panel', text: '', objectRoot: true,
    name: componentName(source).slice(0, 120), x: source.x, y: source.y, width: source.width, height: source.height };
  if (owner.parentId) owner.parentId = map.get(owner.parentId)?.owner ?? owner.parentId;
  if (opacity !== undefined || playerOpacity !== undefined) owner.style = fields(style, ['opacity', 'playerOpacity']);
  const member: UiComponent = { ...source, ...sharedRect, objectId: ids.owner };
  for (const key of placement) delete member[key];
  delete member.propertyControls;
  if (Object.keys(memberStyle).length) member.style = memberStyle; else delete member.style;
  const parts: UiComponent[] = [];
  const part = (id: string, kind: UiComponent['kind'], name: string, data: Partial<UiComponent> = {}) => ({ id, kind, name, objectId: ids.owner, page: source.page, ...sharedRect, text: '', ...data });
  if (source.kind !== 'button') {
    member.name = componentKindName(source);
    if (!uiObjectComponentHasInput(member)) for (const key of ['disabled', 'selectedWhen', 'enabledWhen'] as const) {
      if (source[key] !== undefined) Object.assign(owner, { [key]: source[key] });
      delete member[key];
    }
    if (member.kind === 'panel') { member.kind = 'image'; member.name = '图像'; }
    parts.push(member);
  } else {
    const background: Style = fields(style, surfaceFields);
    const pictures = { ...source.skin, idle: source.assetId ?? source.skin?.idle };
    for (const state of stateNames) background[states[state]] = uiSkinAsset(pictures, state) ? transparent : uiStateColor(source, state, accent);
    const image = part(ids.visual!, 'image', '图像', { ...fields(source, ['assetParameterId', 'imageEffects']), style: { ...background, imageFit: source.skin?.fit ?? style.imageFit ?? 'stretch' } });
    if (ids.image) {
      if (pictures.idle) image.assetId = pictures.idle;
      if (source.skin) {
        const skin = fields(source.skin, ['hover', 'pressed', 'selected', 'disabled', 'brightness', 'borders']);
        if (Object.keys(skin).length) image.skin = skin;
      }
    }
    parts.push(image);
    if (source.skin?.hideText && source.binding) throw new Error(`隐藏按钮“${source.id}”的标题仍关联动态数据，不能改成可见文字。`);
    if (ids.text) {
      const caption: Style = { ...memberStyle, align: style.align ?? 'center', textBox: 'caption' };
      for (const key of [...surfaceFields, 'imageFit'] as const) delete caption[key];
      if (source.skin?.hideText) caption.opacity = 0;
      parts.push(part(ids.text, 'text', '文字', { ...fields(source, ['binding']), text: source.text, style: caption }));
    }
    if (source.tooltip === undefined && uiButtonTooltipFollowsText(source) && source.text) {
      if (source.text.length > 200) throw new Error(`“${source.id}”按钮标题超过悬停提示的长度上限，未截短内容。`);
      member.tooltip = source.text;
    }
    preserveUiButtonTooltipDefault(member, 'button', true);
    member.name = '点击交互'; member.text = ''; member.skin = { hideText: true };
    member.style = { background: transparent, hoverBackground: transparent, pressedBackground: transparent, selectedBackground: transparent, disabledBackground: transparent, borderWidth: 0 };
    for (const key of ['assetId', 'assetParameterId', 'imageEffects', 'binding'] as const) delete member[key];
    parts.push(member);
  }
  const byId = new Map([owner, ...parts].map(component => [component.id, component]));
  for (const [key, control] of Object.entries(source.propertyControls ?? {})) {
    const target = bundledUiPropertyTarget(ids, key), receiver = byId.get(target.id)!;
    (receiver.propertyControls ??= {})[target.property] = control;
  }
  return [owner, parts];
}

function projectComponents(components: UiComponent[], ids: BundledUiObjectMap, accent: (component: UiComponent) => string) {
  const owners: UiComponent[] = [], parts: UiComponent[] = [];
  for (const source of components) {
    const target = ids.get(source.id);
    if (target && isFlat(source)) {
      const [owner, members] = splitComponent(source, target, ids, source.kind === 'button' ? accent(source) : '');
      owners.push(owner); parts.push(...members);
    } else {
      if (source.parentId) source.parentId = ids.get(source.parentId)?.owner ?? source.parentId;
      owners.push(source);
    }
  }
  const result = [...owners, ...parts];
  if (result.length > uiComponentLimit) throw new Error(`对象化后需要 ${result.length} 个位置，超过单组 ${uiComponentLimit} 的上限。`);
  for (const component of result) for (const route of component.controller?.routes ?? []) {
    const target = ids.get(route.targetId);
    if (!target) continue;
    if (route.kind === 'text') route.targetId = bundledUiPropertyTarget(target, 'text').id;
    else if (route.kind === 'display' || route.kind === 'pageInput') route.targetId = bundledUiPropertyTarget(target, route.property === 'asset' ? 'image' : route.property).id;
    else route.targetId = route.kind === 'stage' ? target.owner : target.primary;
  }
  return result;
}

function projectAnimations(animations: UiAnimationClip[] | undefined, ids: BundledUiObjectMap) {
  for (const clip of animations ?? []) for (const track of clip.tracks) {
    const parts = ids.get(track.componentId);
    if (parts) track.componentId = bundledUiPropertyTarget(parts, track.property).id;
  }
}

const propertyNodes = new Set<BlueprintNode['type']>(['setUiProperty', 'getUiProperty', 'getUiDefault', 'resetUiProperty', 'animateUiProperty', 'stopUiAnimation', 'resetUiComponent']);

function projectPropertyNode(graph: BlueprintGraph, node: BlueprintNode, ids: BundledUiObjectMap) {
  if (!propertyNodes.has(node.type)) return;
  const fail = (reason: string): never => { throw new Error(`蓝图“${graph.name}”的节点“${node.name}”：${reason}`); };
  const pin = node.pins.find(pin => pin.id === 'componentId' && pin.direction === 'input');
  const reference = node.properties.componentId ?? pin?.defaultValue;
  const target = typeof reference === 'string' ? ids.get(reference) : undefined;
  const definition = node.type === 'setUiProperty' ? blueprintUiPropertyDefinition(node) : undefined;
  if (definition?.problems.length) fail(definition.problems.join('；'));
  const properties = definition?.rows?.map(row => row.property) ?? [String(node.properties.property ?? (node.type === 'stopUiAnimation' ? 'all' : 'visible'))];
  const dynamic = graph.links.some(link => link.toNodeId === node.id && link.toPinId === 'componentId');
  if (dynamic && ids.size && (node.type === 'resetUiComponent' || properties.some(key => layoutProperties.has(key) || key === 'all' || key === 'text' || key === 'idleImage' || !!Object.hasOwn(uiProperties, key) && ['style', 'skin'].includes(uiProperties[key as UiProperty].path[0])))) fail('组件目标由连线动态传入；请明确改接到对象或相应功能组件，再发布。');
  if (!target) return;
  if (node.type === 'resetUiComponent' || node.type === 'stopUiAnimation' && properties[0] === 'all') fail('该操作作用于旧控件的全部属性；请分别设置对象与功能组件，避免只重置其中一部分。');
  const targets = properties.map(property => bundledUiPropertyTarget(target, property));
  if (new Set(targets.map(item => item.id)).size !== 1) fail('一次赋值的属性落在多个组件上，不能拆开已有的原子操作。请分别指定接收组件后发布。');
  const next = targets[0];
  if (node.properties.componentId !== undefined) node.properties.componentId = next.id;
  if (pin?.defaultValue !== undefined && typeof pin.defaultValue === 'string') {
    const fallback = ids.get(pin.defaultValue);
    if (fallback) pin.defaultValue = bundledUiPropertyTarget(fallback, properties[0]).id;
  }
  if (targets.some((item, index) => item.property !== properties[index])) {
    if (!definition || definition.legacy) node.properties.property = next.property;
    else node.properties.propertyWrites = JSON.stringify(definition.rows!.map((row, index) => ({ ...row, property: targets[index].property })));
  }
}

function projectGraphs(graphs: BlueprintGraph[], ids: BundledUiObjectMap) {
  for (const graph of graphs) for (const node of graph.nodes) projectPropertyNode(graph, node, ids);
}

function projectStage(pages: Project['ui']['pages'], ids: BundledUiObjectMap) {
  const stage = pages?.say?.stageViewport;
  if (stage?.objectId) stage.objectId = ids.get(stage.objectId)?.owner ?? stage.objectId;
}

function pageAccents(project: Project, instanceId?: string, customId?: string) {
  const scoped = { ...project, ui: { ...project.ui, activeInstanceId: instanceId } }, cache = new Map<string, string>();
  return (component: UiComponent) => {
    const id = customId ?? `ui:${component.page}`;
    let value = cache.get(id);
    if (value === undefined) { value = uiPageTheme(scoped, id).accent; cache.set(id, value); }
    return value;
  };
}

export function migrateBundledUiObjects(original: Project, hooks: BundledUiObjectHooks = {}): Project {
  const project = structuredClone(original), ui = project.ui;
  const collections = [ui.components, ...ui.customPages.map(page => page.components), ...(ui.instances ?? []).map(instance => instance.components)];
  const prefabContents = [...(ui.prefabs ?? []), ...(ui.prefabInstances ?? []).map(instance => instance.baseline)];
  if (!collections.some(components => components.some(isFlat)) && !prefabContents.some(prefab => prefab.components.some(isFlat))) return project;
  if (project.extensions?.installed.length || project.extensions?.adoptions.length) throw new Error('随附内容转换器不能改写已安装扩展的用户历史或采用记录；请从扩展发布源生成。');
  const reserved = new Set([...projectIdentities(project).values()].flatMap(group => [...group]));
  for (const instance of ui.prefabInstances ?? []) for (const id of Object.values(instance.ids)) reserved.add(id);
  const optional = prefabOptionalParts(original, collections);
  const ids = allocateParts(collections, reserved, optional.live);
  ui.components = projectComponents(ui.components, ids, pageAccents(original));
  projectStage(ui.pages, ids);
  for (const page of ui.customPages) page.components = projectComponents(page.components, ids, pageAccents(original, undefined, page.id));
  for (const instance of ui.instances ?? []) {
    instance.components = projectComponents(instance.components, ids, pageAccents(original, instance.id));
    if (instance.hiddenComponentIds) instance.hiddenComponentIds = [...new Set(instance.hiddenComponentIds.map(id => ids.get(id)?.owner ?? id))];
    projectStage(instance.pages, ids);
  }
  projectAnimations(ui.animations, ids);
  projectGraphs([...project.blueprints, ...(project.timelinePresets ?? [])], ids);
  migrateBundledUiPrefabs(project, ids, original, (prefab, reservedIds) => {
    const parts = allocateParts([prefab.components], reservedIds, optional.definitions.get(prefab.id));
    const components = projectComponents(prefab.components, parts, pageAccents(original));
    projectGraphs(prefab.graphs, parts); projectAnimations(prefab.animations, parts);
    return { components, graphs: prefab.graphs, animations: prefab.animations, ids: parts };
  });
  migrateBundledUiRoutes(project, ids, original);
  hooks.afterObjects?.(project, ids, original);
  requireProjectFormat(project, pageAndBindingFormat(project));
  return project;
}
