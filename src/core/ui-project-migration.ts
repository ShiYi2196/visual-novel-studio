import { blueprintUiPropertyDefinition } from './blueprint-ui-property-batch';
import { effectiveUiComponents, effectiveUiTheme, uiComponentLimit, type BlueprintGraph, type BlueprintNode, type Project, type UiAnimationClip, type UiComponent } from './model';
import { pageAndBindingFormat, requireProjectFormat } from './project-format';
import { sameProjectValue } from './project-history';
import { cloneData } from './project-mutation';
import { projectIdentities } from './project-references';
import { uiSkinAsset, uiStateColor } from './ui';
import { materializeUiBehaviorRouteNodesInPlace, needsUiBehaviorRouteProjection, parseUiComponentRouteProperty } from './ui-behavior-graph';
import { collectUiBehaviorRoutes } from './ui-behavior-routes';
import { preserveUiButtonTooltipDefault, uiButtonTooltipFollowsText } from './ui-button-behavior-state';
import { resolveUiControllerPage } from './ui-controller-routes';
import { uiControllerRouteSchema, type UiControllerRoute } from './ui-controller-schema';
import { uiLayoutObservationProperties, uiLayoutPropertyFields } from './ui-layout';
import { componentKindName, componentName, uiPageNames } from './ui-names';
import { uiHierarchyDepthLimit, uiObjectComponentHasInput } from './ui-object-projection';
import { confirmationSlot } from './ui-native-confirmation';
import { pageAudioSetting, pageSoundSetting, uiTitleBackgroundSlot } from './ui-page-media';
import { uiPageTheme } from './ui-page-settings';
import { uiProperties, type UiProperty } from './ui-properties';
import { migrateBundledUiPrefabs } from '../../scripts/lib/bundled-ui-prefabs';
import { migrateBundledUiRoutes } from '../../scripts/lib/bundled-ui-routes';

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

const sha256Constants = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

function digestPrefix(value: string): string {
  const bytes = new TextEncoder().encode(value), buffer = new Uint8Array(Math.ceil((bytes.length + 9) / 64) * 64);
  buffer.set(bytes); buffer[bytes.length] = 0x80;
  const view = new DataView(buffer.buffer);
  view.setBigUint64(buffer.length - 8, BigInt(bytes.length) * 8n);
  const state = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const words = new Uint32Array(64), rotate = (word: number, count: number) => word >>> count | word << (32 - count);
  for (let start = 0; start < buffer.length; start += 64) {
    for (let index = 0; index < 64; index++) {
      if (index < 16) words[index] = view.getUint32(start + 4 * index);
      else {
        const first = words[index - 15], second = words[index - 2];
        words[index] = words[index - 16] + (rotate(first, 7) ^ rotate(first, 18) ^ first >>> 3) + words[index - 7] + (rotate(second, 17) ^ rotate(second, 19) ^ second >>> 10);
      }
    }
    const work = state.slice();
    for (let index = 0; index < 64; index++) {
      const [first, second, third, fourth, fifth, sixth, seventh, eighth] = work;
      const sum = eighth + (rotate(fifth, 6) ^ rotate(fifth, 11) ^ rotate(fifth, 25)) + ((fifth & sixth) ^ (~fifth & seventh)) + sha256Constants[index] + words[index];
      work.copyWithin(1, 0, 7);
      work[4] = fourth + sum;
      work[0] = sum + (rotate(first, 2) ^ rotate(first, 13) ^ rotate(first, 22)) + ((first & second) ^ (first & third) ^ (second & third));
    }
    for (let index = 0; index < 8; index++) state[index] += work[index];
  }
  return [...state.slice(0, 2)].map(word => word.toString(16).padStart(8, '0')).join('').slice(0, 12);
}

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

type ConfigureParts = (source: UiComponent, owner: UiComponent, members: UiComponent[]) => void;

function projectComponents(components: UiComponent[], ids: BundledUiObjectMap, accent: (component: UiComponent) => string, configure?: ConfigureParts) {
  const owners: UiComponent[] = [], parts: UiComponent[] = [];
  for (const source of components) {
    const target = ids.get(source.id);
    if (target && isFlat(source)) {
      const [owner, members] = splitComponent(source, target, ids, source.kind === 'button' ? accent(source) : '');
      configure?.(source, owner, members);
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
  let changed = 0;
  for (const clip of animations ?? []) for (const track of clip.tracks) {
    const parts = ids.get(track.componentId);
    if (parts) {
      const next = bundledUiPropertyTarget(parts, track.property).id;
      if (track.componentId !== next) changed++;
      track.componentId = next;
    }
  }
  return changed;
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

export interface LegacyUiMigrationOptions {
  scope?: 'all' | { pageId: string };
  includePageMedia?: boolean;
  skipUnsupported?: boolean;
}

export interface LegacyUiMigrationPageSummary {
  pageId: string; pageName: string; legacyCount: number; buttonSplitCount: number; controlCount: number; skippedCount: number;
}

export interface LegacyUiMigrationPlan {
  scope: 'all' | { pageId: string };
  legacyCount: number; buttonSplitCount: number; controlCount: number;
  pages: LegacyUiMigrationPageSummary[];
  remappedAnimations: number; remappedBlueprints: number;
  legacyMediaItems: { kind: 'audio' | 'indicator' | 'background' | 'sound'; label: string }[];
  skipped: { componentId: string; name: string; pageId: string; reason: string }[];
  canApply: boolean;
}

type MigrationCollection = { components: UiComponent[]; customId?: string; schemeId?: string };
type MigrationGroup = { component: UiComponent; pageId: string; copies: UiComponent[] };
type RejectMigration = (id: string, reason: string) => void;

function migrationCollections(project: Project): MigrationCollection[] {
  return [{ components: project.ui.components }, ...project.ui.customPages.map(page => ({ components: page.components, customId: page.id })),
    ...(project.ui.instances ?? []).map(instance => ({ components: instance.components, schemeId: instance.id }))];
}

function reservedIds(project: Project) {
  const occupied = new Set([...projectIdentities(project).values()].flatMap(group => [...group]));
  for (const instance of project.ui.prefabInstances ?? []) for (const id of Object.values(instance.ids)) occupied.add(id);
  for (const extension of project.extensions?.installed ?? []) for (const id of Object.values(extension.idMap)) occupied.add(id);
  return occupied;
}

function managedPages(project: Project) {
  const pages = new Set(project.extensions?.adoptions.map(adoption => 'ui:' + adoption.slot));
  for (const entry of project.extensions?.installed ?? []) for (const resource of entry.resources) {
    if (resource.kind === 'gamePage') { pages.add(resource.projectId); pages.add(resource.baseline.page.id); }
  }
  return pages;
}

function routeReceiver(parts: BundledUiObjectIds, route: Omit<UiControllerRoute, 'targetId'> & { property?: string }) {
  if (route.kind === 'stage') return parts.owner;
  if (route.kind === 'text') return bundledUiPropertyTarget(parts, 'text').id;
  if (route.kind === 'display' || route.kind === 'pageInput') return bundledUiPropertyTarget(parts, route.property === 'asset' ? 'image' : route.property!).id;
  return parts.primary;
}

function connectMigratedParts(source: UiComponent, owner: UiComponent, members: UiComponent[], alreadyWired = false) {
  const caption = members.find(component => component.kind === 'text' && component.binding);
  if (caption?.binding) {
    if (!alreadyWired) (owner.controller ??= { version: 1, routes: [] }).routes.push({ kind: 'text', binding: caption.binding, targetId: caption.id });
    delete caption.binding;
  }
  if (source.kind === 'button' && source.skin?.hideText) members.find(member => member.id === source.id)!.text = source.text;
}

function checkSource(source: UiComponent): string | undefined {
  if (source.template || source.templatePart || source.templateFontSize !== undefined) return '使用旧版模板或模板部件，拆分会破坏模板联动。';
  if (source.repeat || source.recordAction || source.recordImage) return '使用重复记录、行内图片或本行操作，需要保留原来的行结构。';
  if (source.binding && source.propertyControls?.text) return '文字同时使用系统绑定和属性控制，不能改变两个来源的优先顺序。';
  if (source.kind === 'button' && source.assetId && source.skin?.idle && source.assetId !== source.skin.idle) return '按钮同时保存了不同的默认图片和普通态皮肤，不能合并为同一图片字段。';
  if (source.kind === 'button' && source.scriptBehaviors?.some(behavior => Object.values(behavior.inputs).some(input => input.source === 'self'))) return '按钮脚本以自身为输入，拆分后无法确认它需要图文还是交互组件。';
}

function graphReceiver(parts: BundledUiObjectIds, node: BlueprintNode, pinId: string, graphs: ReadonlyMap<string, BlueprintGraph>) {
  if (node.type === 'eventImage') return parts.image ?? parts.primary;
  const graph = typeof node.properties.graphId === 'string' ? graphs.get(node.properties.graphId) : undefined;
  return behaviorReceiver(parts, pinId, graph) ?? parts.primary;
}

function behaviorReceiver(parts: BundledUiObjectIds, pinId: string, graph?: BlueprintGraph) {
  const route = graph?.componentDefinition?.routes?.[pinId], kind = graph?.componentDefinition?.targets?.[pinId];
  if (route) return routeReceiver(parts, route);
  if (kind === 'text') return parts.text;
  if (kind === 'image') return parts.image;
  return kind ? parts.primary : undefined;
}

function projectBehaviorInputs(components: UiComponent[], ids: BundledUiObjectMap, graphs: ReadonlyMap<string, BlueprintGraph>, reject?: (source: UiComponent, id: string, reason?: string) => void) {
  for (const component of components) for (const behavior of component.scriptBehaviors ?? []) for (const [key, input] of Object.entries(behavior.inputs)) {
    if (input.source !== 'component') continue;
    const parts = ids.get(input.componentId);
    if (!parts) continue;
    try {
      const receiver = behaviorReceiver(parts, key, graphs.get(behavior.graphId));
      if (!receiver) throw new Error('脚本输入没有可确认的接收组件，不能保证读写目标不变。');
      if (receiver !== input.componentId) {
        if (reject) reject(component, input.componentId);
        else input.componentId = receiver;
      }
    } catch (error) {
      if (!reject) throw error;
      reject(component, input.componentId, migrationMessage(error));
    }
  }
}

function migrationPropertyFields(node: BlueprintNode) {
  const definition = node.type === 'setUiProperty' ? blueprintUiPropertyDefinition(node) : undefined;
  const fields = definition?.rows?.map(row => row.property) ?? [String(node.properties.property ?? (node.type === 'stopUiAnimation' ? 'all' : 'visible'))];
  return { definition, fields };
}

function migrationPropertyReceivers(parts: BundledUiObjectIds, node: BlueprintNode, property: ReturnType<typeof migrationPropertyFields>) {
  if (property.definition?.problems.length) throw new Error(property.definition.problems.join('；'));
  if (node.type === 'resetUiComponent' || node.type === 'stopUiAnimation' && property.fields.includes('all')) throw new Error('操作涉及整个旧控件，不能只重置拆分后的某一个组件。');
  const targets = property.fields.map(field => bundledUiPropertyTarget(parts, field));
  if (new Set(targets.map(target => target.id)).size !== 1) throw new Error('原子属性操作不能无损分配给多个组件。');
  return targets;
}

function linkedMigrationLiterals(graph: BlueprintGraph, ids: BundledUiObjectMap, reject?: RejectMigration, protectedGraph = false) {
  const nodes = new Map(graph.nodes.map(node => [node.id, node]));
  const fixedTargets = new Map<string, string>(), rewrites = new Map<string, string>();
  const inputs = new Map<string, typeof graph.links[number]>(), consumers = new Map<string, typeof graph.links>();
  for (const link of graph.links) {
    if (link.toPinId === 'componentId' && !inputs.has(link.toNodeId)) inputs.set(link.toNodeId, link);
    if (link.fromPinId !== 'value') continue;
    const node = nodes.get(link.fromNodeId);
    if (node?.type !== 'literal' || typeof node.properties.value !== 'string' || !node.pins.some(pin => pin.id === 'value' && pin.direction === 'output' && pin.dataType === 'component')) continue;
    const group = consumers.get(node.id);
    if (group) group.push(link); else consumers.set(node.id, [link]);
  }
  for (const [literalId, uses] of consumers) {
    const literal = nodes.get(literalId)!, id = literal.properties.value as string, parts = ids.get(id);
    const targetFor = (link: typeof graph.links[number]) => {
      const node = nodes.get(link.toNodeId);
      return node && propertyNodes.has(node.type) && inputs.get(node.id) === link ? node : undefined;
    };
    for (const link of uses) {
      const target = targetFor(link);
      if (target) fixedTargets.set(target.id, id);
    }
    if (!parts) continue;
    try {
      const receivers = uses.map(link => {
        const target = targetFor(link);
        return target ? migrationPropertyReceivers(parts, target, migrationPropertyFields(target))[0].id : id;
      });
      const next = receivers[0];
      if (receivers.some(receiver => receiver !== next)) throw new Error('同一个固定组件值接入了不同的功能，拆分后需要不同的接收端。');
      if (next === id) continue;
      if (protectedGraph) throw new Error('固定值属于扩展托管蓝图，不能改写它的引用。');
      rewrites.set(literalId, next);
    } catch (error) {
      if (!reject) throw error;
      reject(id, `蓝图“${graph.name}”的“${literal.name}”：${migrationMessage(error)}`);
    }
  }
  return { fixedTargets, rewrites };
}

function migrateGraphReferences(graphs: BlueprintGraph[], ids: BundledUiObjectMap, pageOf: (id: string) => string | undefined, reject?: RejectMigration, protectedGraphs: ReadonlySet<string> = new Set()) {
  let count = 0;
  const definitions = new Map(graphs.map(graph => [graph.id, graph]));
  for (const graph of graphs) {
    const { fixedTargets, rewrites } = linkedMigrationLiterals(graph, ids, reject, protectedGraphs.has(graph.id));
    for (const original of graph.nodes) {
      const literalReceiver = rewrites.get(original.id);
      if (literalReceiver) {
        count++;
        if (!reject) {
          const pin = original.pins.find(pin => pin.id === 'value' && pin.direction === 'output');
          if (pin?.defaultValue !== undefined && pin.defaultValue === original.properties.value) pin.defaultValue = literalReceiver;
          original.properties.value = literalReceiver;
        }
        continue;
      }
      const propertyNode = propertyNodes.has(original.type);
      const typedPins = original.pins.filter(pin => pin.dataType === 'component');
      const keys = new Set(['componentId', ...typedPins.map(pin => pin.id)]);
      if (propertyNode || original.type.startsWith('event') || original.type === 'uiComponentRoute') keys.add('target');
      const fixedTarget = fixedTargets.get(original.id);
      const references = new Set<string>();
      for (const value of [fixedTarget, ...Array.from(keys, key => original.properties[key]), ...typedPins.map(pin => pin.defaultValue)]) {
        if (typeof value === 'string' && ids.has(value)) references.add(value);
      }
      const linked = propertyNode && graph.links.some(link => link.toNodeId === original.id && keys.has(link.toPinId) && (fixedTarget === undefined || link.toPinId !== 'componentId'));
      if (linked && reject) {
        const { fields } = migrationPropertyFields(original);
        for (const [id, parts] of ids) {
          if (graph.uiPageId && graph.uiPageId !== pageOf(id)) continue;
          const unsafe = fields.some(property => {
            try { return property === 'all' || original.type === 'resetUiComponent' || bundledUiPropertyTarget(parts, property).id !== id; } catch { return true; }
          });
          if (unsafe) reject(id, `蓝图“${graph.name}”动态选择属性目标，无法保证拆分后仍指向同一对象。`);
        }
      }
      if (!references.size) continue;
      const node = structuredClone(original);
      try {
        const route = parseUiComponentRouteProperty(original);
        const property = migrationPropertyFields(original), { definition, fields } = property;
        let propertyNames: string[] | undefined;
        const remap = (value: unknown, pinId: string) => {
          const parts = typeof value === 'string' && ids.get(value);
          if (!parts) return;
          if (!propertyNode) return route && pinId === 'target' ? routeReceiver(parts, route) : graphReceiver(parts, node, pinId, definitions);
          const targets = migrationPropertyReceivers(parts, node, property), names = targets.map(target => target.property);
          if (propertyNames && !sameProjectValue(names, propertyNames)) throw new Error('原子属性操作不能无损分配给多个组件。');
          propertyNames = names;
          return targets[0].id;
        };
        remap(fixedTarget, 'componentId');
        for (const key of keys) {
          const target = remap(node.properties[key], key);
          if (target) node.properties[key] = target;
        }
        for (const pin of node.pins.filter(pin => pin.dataType === 'component')) {
          const target = remap(pin.defaultValue, pin.id);
          if (target) pin.defaultValue = target;
        }
        if (propertyNames && !sameProjectValue(fields, propertyNames)) {
          const names: string[] = propertyNames;
          if (!definition || definition.legacy) node.properties.property = names[0];
          else node.properties.propertyWrites = JSON.stringify(definition.rows!.map((row, index) => ({ ...row, property: names[index] })));
        }
        if (!sameProjectValue(node, original)) {
          if (protectedGraphs.has(graph.id)) throw new Error('节点属于扩展托管蓝图，不能改写它的引用。');
          count++;
          if (!reject) Object.assign(original, node);
        }
      } catch (error) {
        if (!reject) throw error;
        for (const id of references) reject(id, `蓝图“${graph.name}”的“${node.name}”：${migrationMessage(error)}`);
      }
    }
  }
  return count;
}

function migrationMessage(error: unknown) {
  return error instanceof Error && error.name !== 'ZodError' && /[\u4e00-\u9fff]/u.test(error.message) ? error.message : '配置或引用不符合新组件的要求，已保留原配置。';
}

function migratePrefabGroup(project: Project, id: string, live: BundledUiObjectMap, optional: ReturnType<typeof prefabOptionalParts>, summary: Pick<LegacyUiMigrationPlan, 'remappedAnimations' | 'remappedBlueprints'>) {
  const subset = { ...project, ui: { ...project.ui, prefabs: project.ui.prefabs?.filter(prefab => prefab.id === id), prefabInstances: project.ui.prefabInstances?.filter(instance => instance.prefabId === id) } };
  const result = { ...subset, ui: { ...subset.ui } };
  migrateBundledUiPrefabs(result, live, subset, (prefab, occupied) => {
    for (const component of prefab.components.filter(isFlat)) {
      const reason = checkSource(component);
      if (reason) throw new Error(reason);
      if (prefab.exposed.some(field => field.componentId === component.id && field.path === 'binding')) throw new Error('预制体公开了旧文字绑定字段，请先明确接线再迁移。');
    }
    const parts = allocateParts([prefab.components], occupied, optional.definitions.get(id));
    const components = projectComponents(prefab.components, parts, pageAccents(project), connectMigratedParts);
    projectBehaviorInputs(components, parts, new Map([...project.blueprints, ...prefab.graphs].map(graph => [graph.id, graph])));
    const reject = (_id: string, reason: string): never => { throw new Error(reason); };
    migrateGraphReferences(prefab.graphs, parts, () => undefined, reject);
    summary.remappedBlueprints += migrateGraphReferences(prefab.graphs, parts, () => undefined);
    summary.remappedAnimations += projectAnimations(prefab.animations, parts);
    return { components, ids: parts, animations: prefab.animations, graphs: prefab.graphs };
  });
  return result.ui;
}

function wireLegacyActions(project: Project, ids: BundledUiObjectMap) {
  const linked = new Set(project.ui.prefabInstances?.flatMap(instance => Object.values(instance.ids)));
  const candidates = new Map<UiComponent, { owner: UiComponent; route: UiControllerRoute; target: UiComponent }>();
  for (const { components } of migrationCollections(project)) {
    const local = new Map(components.map(component => [component.id, component]));
    for (const component of components) {
      const action = component.action, owner = component.objectId && local.get(component.objectId);
      if (component.kind !== 'button' || !action || !owner || !ids.has(component.id) || linked.has(component.id)) continue;
      const parsed = uiControllerRouteSchema.safeParse({ kind: 'action', targetId: component.id, action,
        ...(action === 'blueprint' ? { blueprintId: component.blueprintId } : {}),
        ...(action === 'setPlayerPreference' ? { preference: component.preference, preferenceValue: component.preferenceValue, characterId: component.preferenceCharacterId } : {}) });
      if (!parsed.success) continue;
      const target = { ...component }; delete target.action;
      if (action === 'blueprint') delete target.blueprintId;
      if (action === 'setPlayerPreference') { delete target.preference; delete target.preferenceValue; delete target.preferenceCharacterId; }
      candidates.set(component, { owner, target, route: parsed.data });
    }
  }
  if (!candidates.size) return;
  const approved = new Set<UiComponent>(), denied = new Set<UiComponent>();
  const inspect = (scoped: Project, pageId: string, peers: UiComponent[]) => {
    const replacements = new Map<UiComponent, UiComponent>(), sources = peers.filter(component => candidates.has(component));
    if (!sources.length) return;
    for (const source of sources) {
      const { owner, route, target } = candidates.get(source)!;
      replacements.set(owner, { ...owner, controller: { version: 1, routes: [...owner.controller?.routes ?? [], route] } });
      replacements.set(source, target);
    }
    const old = resolveUiControllerPage(scoped, peers, pageId), next = resolveUiControllerPage(scoped, peers.map(component => replacements.get(component) ?? component), pageId);
    const before = new Map(old.components.map(component => [component.id, component])), after = new Map(next.components.map(component => [component.id, component]));
    for (const source of sources) {
      const { owner } = candidates.get(source)!;
      if (!next.actionTargets?.has(source.id) || next.problems.some(problem => problem.ownerId === owner.id) || !sameProjectValue(before.get(source.id), after.get(source.id))) denied.add(source);
      else approved.add(source);
    }
  };
  for (const scheme of [undefined, ...project.ui.instances ?? []]) {
    const scoped = { ...project, ui: { ...project.ui, activeInstanceId: scheme?.id } }, effective = effectiveUiComponents(scoped.ui);
    for (const page of new Set(effective.filter(component => candidates.has(component)).map(component => component.page))) inspect(scoped, 'ui:' + page, effective.filter(component => component.page === page));
    for (const page of project.ui.customPages) inspect(scoped, page.id, page.components);
  }
  for (const { components } of migrationCollections(project)) for (const [index, component] of components.entries()) {
    if (!approved.has(component) || denied.has(component)) continue;
    const { owner, route, target } = candidates.get(component)!;
    (owner.controller ??= { version: 1, routes: [] }).routes.push(route);
    components[index] = target;
  }
}

function migratePageMedia(project: Project, plan: LegacyUiMigrationPlan, protectedPages: ReadonlySet<string>, occupied: Set<string>) {
  const { ui } = project, active = ui.instances?.find(instance => instance.id === ui.activeInstanceId);
  if (ui.activeInstanceId && !active) return;
  const schemes = [undefined, ...(ui.instances ?? [])];
  const affected = schemes.filter(scheme => {
    if (!active) return true;
    const seen = new Set<string>();
    for (let current = scheme; current && !seen.has(current.id); current = ui.instances?.find(item => item.id === current!.baseUiId)) {
      if (current.id === active.id) return true;
      seen.add(current.id);
    }
    return false;
  }).map(scheme => ({ ...project, ui: { ...ui, activeInstanceId: scheme?.id } }));
  const local = active?.components ?? ui.components, theme = effectiveUiTheme(ui);
  const assetName = (id: string | undefined, kind: 'audio' | 'image') => project.assets.find(asset => asset.id === id && asset.kind === kind)?.name;
  const themeOwned = (slot: string) => project.extensions?.installed.some(entry => entry.resources.some(resource => resource.kind === 'theme' && resource.slot === slot && resource.previous));
  const prepare = (page: 'main' | 'say') => affected.map(scoped => ({ scoped, theme: effectiveUiTheme(scoped.ui), components: effectiveUiComponents(scoped.ui).filter(component => component.page === page) }));
  const allow = (page: string) => !protectedPages.has(page) && (plan.scope === 'all' || plan.scope.pageId === page);
  const mount = (page: 'main' | 'say', kind: LegacyUiMigrationPlan['legacyMediaItems'][number]['kind'], name: string, label: string, patch: Partial<UiComponent>, layer?: number) => {
    if (local.length + 2 > uiComponentLimit || affected.some(scoped => effectiveUiComponents(scoped.ui).length + 2 > uiComponentLimit)) return false;
    const stem = `legacy_${page}_${kind}`, owner = bundledUiObjectId(stem, 'owner', occupied); occupied.add(owner);
    const member = bundledUiObjectId(stem, kind === 'background' ? 'image' : 'visual', occupied); occupied.add(member);
    local.push({ ...sharedRect, id: owner, page, kind: 'panel', name, text: '', objectRoot: true, ...(layer === undefined ? { width: 0, height: 0 } : { layer }) },
      { ...sharedRect, id: member, page, kind: 'panel', name, text: '', objectId: owner, style: { background: transparent, borderWidth: 0 }, ...patch });
    plan.legacyMediaItems.push({ kind, label });
    return true;
  };
  if (allow('ui:main')) {
    const branches = prepare('main');
    if (theme.menuMusicId && assetName(theme.menuMusicId, 'audio') && !themeOwned('menuMusic') && branches.every(branch => !branch.components.some(component => component.pageAudio)
      && branch.theme.menuMusicId === theme.menuMusicId && branch.theme.menuMusicFade === theme.menuMusicFade)) {
      if (mount('main', 'audio', '标题音乐', `标题音乐：${assetName(theme.menuMusicId, 'audio')}`, { pageAudio: pageAudioSetting(project, 'ui:main')!.setting }) && !active) {
        delete ui.menuMusicId; delete ui.menuMusicFade;
      }
    }
    const background = theme.menuBackgroundId;
    if (background && assetName(background, 'image') && branches.every(branch => branch.theme.menuBackgroundId === background && !branch.theme.pages?.main?.backgroundId
      && !branch.components.some(component => component.nativeSlot === uiTitleBackgroundSlot))) {
      const floor = branches.reduce((minimum, branch) => branch.components.reduce((lowest, component, index) => Math.min(lowest, component.layer ?? index), minimum), 0);
      const layer = floor - Math.max(1, Math.abs(floor) * Number.EPSILON);
      if (Number.isFinite(layer) && layer < floor && mount('main', 'background', '标题背景', `标题背景：${assetName(background, 'image')}`, { kind: 'image', assetId: background, nativeSlot: uiTitleBackgroundSlot, style: { imageFit: 'cover' } }, layer)) {
        if (!active) delete ui.menuBackgroundId;
        else (active.parameters ??= {}).menuBackgroundId = '';
      }
    }
    const sound = pageSoundSetting(project, 'ui:main');
    if ((ui.hoverSoundId || ui.clickSoundId) && (sound.hoverSoundId || sound.clickSoundId) && (!sound.hoverSoundId || assetName(sound.hoverSoundId, 'audio')) && (!sound.clickSoundId || assetName(sound.clickSoundId, 'audio'))
      && branches.every(branch => !branch.components.some(component => component.pageSound) && sameProjectValue(pageSoundSetting(branch.scoped, 'ui:main', branch.components), sound))) {
      mount('main', 'sound', '页面交互音效', '标题页按钮默认音效（其他页面继续继承原设置）', { pageSound: { version: 1, ...sound } });
    }
  }
  if (allow('ui:say') && theme.continueIndicatorId && assetName(theme.continueIndicatorId, 'image') && !themeOwned('continueIndicator')) {
    const branches = prepare('say');
    const targets = branches.map(branch => resolveUiControllerPage(branch.scoped, branch.components, 'ui:say').components.filter(component => component.kind === 'text' && component.binding === 'dialogue'));
    const target = targets[0]?.[0];
    if (target?.objectId && targets.every(group => group.length === 1 && group[0].id === target.id && group[0].objectId) && branches.every(branch => !branch.components.some(component => component.dialogueIndicator)
      && branch.theme.continueIndicatorId === theme.continueIndicatorId && branch.theme.continueIndicatorWidth === theme.continueIndicatorWidth)) {
      if (mount('say', 'indicator', '对白继续提示', `对白继续提示：${assetName(theme.continueIndicatorId, 'image')}`, { dialogueIndicator: { version: 1, targetId: target.id, assetId: theme.continueIndicatorId, ...(theme.continueIndicatorWidth !== undefined ? { width: theme.continueIndicatorWidth } : {}) } }) && !active) {
        delete ui.continueIndicatorId; delete ui.continueIndicatorWidth;
      }
    }
  }
}

function prepareLegacyMigration(original: Project, options: LegacyUiMigrationOptions) {
  const project = cloneData(original), { ui } = project, collections = migrationCollections(project), scope = options.scope ?? 'all';
  const summary: LegacyUiMigrationPlan = { scope, pages: [], legacyCount: 0, buttonSplitCount: 0, controlCount: 0, remappedAnimations: 0, remappedBlueprints: 0, legacyMediaItems: [], skipped: [], canApply: false };
  const groups = new Map<string, MigrationGroup>(), reasons = new Map<string, string>(), protectedPages = managedPages(project);
  const origins = new Map<UiComponent, MigrationCollection>(), wiring = new Map<UiComponent, boolean>();
  const scopeIncludes = (pageId: string) => scope === 'all' || scope.pageId === pageId;
  const reject: RejectMigration = (id, reason) => { if (groups.has(id) && !reasons.has(id)) reasons.set(id, reason); };
  for (const collection of collections) for (const component of collection.components) {
    origins.set(component, collection);
    const pageId = collection.customId ?? 'ui:' + component.page;
    if (!isFlat(component) || !scopeIncludes(pageId)) continue;
    const group = groups.get(component.id);
    if (!group) groups.set(component.id, { component, pageId, copies: [component] });
    else {
      group.copies.push(component);
      if (group.pageId !== pageId || group.component.kind !== component.kind) reject(component.id, '其他界面方案对同一编号使用了不同的页面或类型。');
    }
    if (protectedPages.has(pageId)) reject(component.id, '此页由扩展托管；请在扩展来源中修改，或先解除关联。');
    const reason = checkSource(component);
    if (reason) reject(component.id, reason);
  }
  for (const [component, collection] of origins) if (groups.has(component.id) && (!isFlat(component) || !scopeIncludes(collection.customId ?? 'ui:' + component.page))) reject(component.id, '该编号也用于范围外控件或已对象化的组件，不能单独改写。');
  const placedPrefabs = new Set(ui.prefabInstances?.map(instance => instance.prefabId));
  const libraryPrefabs = scope === 'all' ? (ui.prefabs ?? []).filter(prefab => !placedPrefabs.has(prefab.id) && prefab.components.some(isFlat)) : [];
  if (!groups.size && !libraryPrefabs.length && !options.includePageMedia) return { project, summary };
  const occupied = reservedIds(project), optional = prefabOptionalParts(project, collections.map(collection => collection.components));
  const candidates = allocateParts(collections.map(collection => collection.components.filter(component => groups.has(component.id) && !reasons.has(component.id) && isFlat(component))), occupied, optional.live);
  const graphs = [...project.blueprints, ...project.timelinePresets ?? []], pageOf = (id: string) => groups.get(id)?.pageId;
  const managedIds = new Set(project.extensions?.installed.flatMap(entry => Object.values(entry.idMap)));
  const protectedGraphs = new Set(graphs.filter(graph => managedIds.has(graph.id) || graph.uiPageId && protectedPages.has(graph.uiPageId)).map(graph => graph.id));
  migrateGraphReferences(graphs, candidates, pageOf, reject, protectedGraphs);
  const related = new Map<string, Set<string>>(), dependencies = new Map<string, Set<string>>();
  const protectReference = (source: UiComponent, targetId: string) => {
    if (!groups.has(targetId)) return;
    const references = dependencies.get(source.id) ?? new Set<string>(); references.add(targetId); dependencies.set(source.id, references);
    const sourcePage = origins.get(source)?.customId ?? 'ui:' + source.page;
    if (protectedPages.has(sourcePage) || !scopeIncludes(sourcePage)) reject(targetId, '范围外或扩展托管的页面仍引用此控件；不能改写该页面。');
  };
  const relate = (first: string, second: string) => {
    for (const [from, to] of [[first, second], [second, first]]) {
      const neighbors = related.get(from) ?? new Set<string>(); neighbors.add(to); related.set(from, neighbors);
    }
  };
  const graphMap = new Map(graphs.map(graph => [graph.id, graph]));
  for (const collection of collections) for (const component of collection.components) {
    if (component.parentId && groups.has(component.id) && groups.has(component.parentId)) protectReference(component, component.parentId);
    for (const route of component.controller?.routes ?? []) {
      const parts = candidates.get(route.targetId);
      if (parts) try { if (routeReceiver(parts, route) !== route.targetId) protectReference(component, route.targetId); } catch (error) { reject(route.targetId, migrationMessage(error)); }
    }
  }
  for (const collection of collections) projectBehaviorInputs(collection.components, candidates, graphMap, (source, id, reason) => reason ? reject(id, reason) : protectReference(source, id));
  for (const [id, group] of groups) {
    const parts = candidates.get(id);
    if (!parts) continue;
    for (const copy of group.copies) try { splitComponent(copy, parts, candidates, ''); } catch (error) { reject(id, migrationMessage(error)); }
  }
  const checkPage = (components: UiComponent[], scoped: Project, customId?: string) => {
    const byId = new Map(components.map(component => [component.id, component]));
    const parents = new Set(components.map(component => component.parentId).filter(Boolean));
    const existingRoutes = components.flatMap(owner => [...owner.controller?.routes ?? [], ...collectUiBehaviorRoutes(graphMap, owner, byId).routes.map(item => item.route)]);
    const native = new Map<string, number>();
    for (const component of components) if (component.binding) {
      const key = component.page + ':' + component.binding; native.set(key, (native.get(key) ?? 0) + 1);
    }
    for (const component of components) {
      if (!groups.has(component.id)) continue;
      if (component.binding === 'tooltip' && (component.parentId || parents.has(component.id))) reject(component.id, '悬停提示仍参与独立的父子布局，拆分会改变原显示范围。');
      if (uiObjectComponentHasInput(component) && (component.parentId && component.inheritState || parents.has(component.id) && (component.disabled || component.enabledWhen || component.propertyControls?.enabled))) reject(component.id, '该输入控件与父子项共用交互状态，不能把互动和布局独立拆分。');
      let parent = component, depth = 1;
      while (parent.parentId && depth < uiHierarchyDepthLimit) {
        const ancestor = byId.get(parent.parentId);
        if (!ancestor) break;
        parent = ancestor; depth++;
        if (parent.repeat || parent.template || parent.templatePart) reject(component.id, '所属层级依赖重复行或旧版模板，整组保留原样。');
      }
      if (depth >= uiHierarchyDepthLimit) reject(component.id, '再增加一层功能组件会超出层级上限。');
      if (component.binding && ['title', 'speaker', 'dialogue', 'confirmation'].includes(component.binding) && native.get(component.page + ':' + component.binding)! > 1) reject(component.id, '同页有多个相同的系统主文字，不能自动选择唯一的接线目标。');
      if (component.binding) {
        if (component.binding === 'confirmation' && component.nativeSlot !== confirmationSlot.confirmation && effectiveUiTheme(scoped.ui).pages?.messageBox?.layout !== 'custom') reject(component.id, '确认提示会接管原生文字位置，保留原来的文字绑定。');
        const connected = existingRoutes.some(route => route.kind === 'text' && route.targetId === component.id && route.binding === component.binding);
        if (existingRoutes.some(route => route.kind === 'text' && (route.targetId === component.id && route.binding !== component.binding || route.targetId !== component.id && route.binding === component.binding && ['title', 'speaker', 'dialogue', 'confirmation'].includes(route.binding) && byId.get(route.targetId)?.page === component.page))) reject(component.id, '已有控制器连接了不同的文字或接收端，不能覆盖原接线。');
        if (wiring.has(component) && wiring.get(component) !== connected) reject(component.id, '继承方案使用了不同的文字接线，不能只保留其中一套。');
        wiring.set(component, connected);
      }
      const origin = origins.get(component);
      if (component.kind === 'button' && origin && scoped.ui.activeInstanceId !== origin.schemeId) {
        const originalAccent = pageAccents(project, origin.schemeId, customId)(component), currentAccent = uiPageTheme(scoped, customId ?? 'ui:' + component.page).accent;
        if (currentAccent !== originalAccent && stateNames.some(state => !uiSkinAsset({ ...component.skin, idle: component.assetId ?? component.skin?.idle }, state) && uiStateColor(component, state, originalAccent) !== uiStateColor(component, state, currentAccent))) reject(component.id, '派生方案为继承按钮使用了不同的默认状态颜色，保留原来的动态取色。');
      }
    }
  };
  const checkCapacity = (components: UiComponent[]) => {
    const additions = components.reduce((count, component) => {
      const parts = !reasons.has(component.id) && candidates.get(component.id);
      return count + (parts ? 1 + Number(component.kind === 'button') + Number(component.kind === 'button' && !!parts.text) + Number(component.kind === 'button' && !!parts.image) : 0);
    }, 0);
    if (components.length + additions > uiComponentLimit) for (const component of components) reject(component.id, '拆分后的组件数量将超过界面方案上限，已保留此组。');
  };
  for (const scheme of [undefined, ...(ui.instances ?? [])]) {
    const scoped = { ...project, ui: { ...ui, activeInstanceId: scheme?.id } };
    const effective = effectiveUiComponents(scoped.ui);
    checkPage(effective, scoped); checkCapacity(effective);
    if (scheme) checkCapacity(scheme.components);
    for (const page of ui.customPages) if (scopeIncludes(page.id)) checkPage(page.components, scoped, page.id);
  }
  for (const page of ui.customPages) if (scopeIncludes(page.id)) checkCapacity(page.components);
  const prefabIds = new Map<string, string[]>();
  for (const instance of ui.prefabInstances ?? []) {
    const members = instance.baseline.components.map(component => instance.ids[component.id]);
    const family = prefabIds.get(instance.prefabId) ?? []; family.push(...members); prefabIds.set(instance.prefabId, family);
  }
  const converted = new Map<string, { ui: Project['ui']; counts: Pick<LegacyUiMigrationPlan, 'remappedAnimations' | 'remappedBlueprints'> }>();
  for (const [prefabId, members] of prefabIds) {
    const affected = members.filter(id => groups.has(id));
    if (!affected.length) continue;
    for (const id of affected.slice(1)) relate(affected[0], id);
    const instances = ui.prefabInstances!.filter(instance => instance.prefabId === prefabId);
    if (managedIds.has(prefabId) || instances.some(instance => !scopeIncludes(instance.pageId) || protectedPages.has(instance.pageId))) {
      reject(affected[0], '该预制体属于扩展或在范围外还有实例；请解除关联或改为迁移整个作品。'); continue;
    }
    try {
      const counts = { remappedAnimations: 0, remappedBlueprints: 0 };
      converted.set(prefabId, { ui: migratePrefabGroup(project, prefabId, candidates, optional, counts), counts });
    } catch (error) { reject(affected[0], `关联预制体不能无损拆分：${migrationMessage(error)}`); }
  }
  const visited = new Set(reasons.keys()), pending = [...visited];
  while (pending.length) {
    const id = pending.pop()!;
    for (const other of [...(related.get(id) ?? []), ...(dependencies.get(id) ?? [])]) if (!visited.has(other)) {
      visited.add(other); pending.push(other); reject(other, '与保留的控件存在层级、接线或预制体关联，不能单独改写。');
    }
  }
  const ids = new Map([...candidates].filter(([id]) => !reasons.has(id)));
  const pages = new Map<string, LegacyUiMigrationPageSummary>();
  const pageSummary = (pageId: string, kind: UiComponent['page']) => {
    let page = pages.get(pageId);
    if (!page) { page = { pageId, pageName: ui.customPages.find(item => item.id === pageId)?.name ?? uiPageNames[kind], legacyCount: 0, buttonSplitCount: 0, controlCount: 0, skippedCount: 0 }; pages.set(pageId, page); }
    return page;
  };
  for (const [id, { component, pageId }] of groups) {
    const page = pageSummary(pageId, component.page), reason = reasons.get(id);
    page.legacyCount++; summary.legacyCount++;
    if (reason) { page.skippedCount++; summary.skipped.push({ componentId: id, name: componentName(component), pageId, reason }); }
    else if (component.kind === 'button') { page.buttonSplitCount++; summary.buttonSplitCount++; }
    else { page.controlCount++; summary.controlCount++; }
  }
  let convertedLibrary = false;
  for (const prefab of libraryPrefabs) {
    const pageId = 'prefab:' + prefab.id, page = pageSummary(pageId, 'custom'); page.pageName = `预制体：${prefab.name}`;
    let reason: string | undefined;
    try {
      if (managedIds.has(prefab.id)) throw new Error('预制体由扩展托管，请在扩展来源中修改。');
      const counts = { remappedAnimations: 0, remappedBlueprints: 0 };
      const converted = migratePrefabGroup(project, prefab.id, ids, optional, counts).prefabs![0];
      ui.prefabs![ui.prefabs!.indexOf(prefab)] = converted; convertedLibrary = true;
      summary.remappedAnimations += counts.remappedAnimations; summary.remappedBlueprints += counts.remappedBlueprints;
    } catch (error) { reason = `整份预制体保留原样：${migrationMessage(error)}`; }
    for (const component of prefab.components.filter(isFlat)) {
      page.legacyCount++; summary.legacyCount++;
      if (reason) { page.skippedCount++; summary.skipped.push({ pageId, componentId: component.id, name: componentName(component), reason }); }
      else if (component.kind === 'button') { page.buttonSplitCount++; summary.buttonSplitCount++; }
      else { page.controlCount++; summary.controlCount++; }
    }
  }
  if (ids.size) {
    for (const collection of collections) {
      const output = projectComponents(collection.components, ids, pageAccents(project, collection.schemeId, collection.customId), (source, owner, members) => connectMigratedParts(source, owner, members, wiring.get(source)));
      projectBehaviorInputs(output, ids, graphMap);
      collection.components.splice(0, collection.components.length, ...output);
    }
    for (const instance of ui.instances ?? []) {
      if (instance.hiddenComponentIds) instance.hiddenComponentIds = instance.hiddenComponentIds.map(id => ids.get(id)?.owner ?? id);
      projectStage(instance.pages, ids);
    }
    projectStage(ui.pages, ids);
    summary.remappedAnimations += projectAnimations(ui.animations, ids);
    summary.remappedBlueprints += migrateGraphReferences(graphs, ids, pageOf);
    for (const [id, change] of converted) {
      if (!prefabIds.get(id)?.some(member => ids.has(member))) continue;
      const byId = new Map(change.ui.prefabInstances?.map(instance => [instance.id, instance]));
      if (ui.prefabInstances) ui.prefabInstances = ui.prefabInstances.map(instance => byId.get(instance.id) ?? instance);
      if (ui.prefabs) ui.prefabs = ui.prefabs.map(prefab => prefab.id === id ? change.ui.prefabs?.[0] ?? prefab : prefab);
      summary.remappedAnimations += change.counts.remappedAnimations; summary.remappedBlueprints += change.counts.remappedBlueprints;
    }
    wireLegacyActions(project, ids);
  }
  for (const parts of ids.values()) for (const id of Object.values(parts)) occupied.add(id);
  if (options.includePageMedia) migratePageMedia(project, summary, protectedPages, occupied);
  let materializedBlueprints = 0;
  const scopedBehaviorIds = options.scope && options.scope !== 'all'
    ? new Set(collections.flatMap(collection => collection.components).filter(component => scopeIncludes(origins.get(component)?.customId ?? 'ui:' + component.page)).flatMap(component => (component.scriptBehaviors ?? []).map(behavior => behavior.graphId)))
    : undefined;
  for (const graph of project.blueprints) {
    if (protectedGraphs.has(graph.id) || !needsUiBehaviorRouteProjection(graph)) continue;
    if (scopedBehaviorIds && !scopedBehaviorIds.has(graph.id)) continue;
    materializeUiBehaviorRouteNodesInPlace(graph);
    materializedBlueprints++;
  }
  summary.remappedBlueprints += materializedBlueprints;
  for (const item of summary.legacyMediaItems) { const page = item.kind === 'indicator' ? 'say' : 'main'; pageSummary('ui:' + page, page); }
  summary.pages = [...pages.values()];
  summary.canApply = (convertedLibrary || !!ids.size || !!summary.legacyMediaItems.length || materializedBlueprints > 0) && !(options.skipUnsupported === false && summary.skipped.length);
  if (summary.canApply) requireProjectFormat(project, pageAndBindingFormat(project));
  return { project, summary };
}

export function inspectLegacyUiMigration(project: Project, options: LegacyUiMigrationOptions = {}): LegacyUiMigrationPlan {
  return prepareLegacyMigration(project, options).summary;
}

export function migrateLegacyUiProject(project: Project, options: LegacyUiMigrationOptions = {}): { project: Project; summary: LegacyUiMigrationPlan } {
  const result = prepareLegacyMigration(project, options);
  if (options.skipUnsupported === false && result.summary.skipped.length) {
    const first = result.summary.skipped[0]; throw new Error(`未迁移作品：“${first.name}”${first.reason}`);
  }
  return result;
}
