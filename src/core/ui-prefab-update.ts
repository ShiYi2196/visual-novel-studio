import { declaredUiComponents, makeId, projectSchema, uiComponentSchema, uiPrefabInternalIds, uiPrefabSchema, type ComponentValue, type Project, type UiComponent, type UiPrefab, type UiPrefabInstance } from './model';
import { sameProjectValue } from './project-history';
import { collectReferences, componentShape, projectReferences, rewriteReferences, uiPrefabShape } from './project-references';
import { cloneData } from './project-mutation';
import { adaptSystemConfirmationPrefab } from './ui-system-prefabs';
import { confirmationMessageInputId } from './ui-confirmation';
import { captureUiSelection } from './ui-component-clipboard';
import { materializeUiPrefab, prefabBindingsFor, uiControllerPrefabPageProblem, uiControllerPrefabSlots, uiPrefabContext, uiPrefabInteractionPlacementProblem, uiPrefabPage, uiPrefabPartReference, uiPrefabProblems, unwiredUiPrefabController, validatePrefabBindings } from './ui-prefab';
import { availableBlueprintName } from './blueprint-names';
import { validateProject } from './validate';
import { pageAndBindingFormat, requireProjectFormat, uiConfirmationProjectFormat } from './project-format';
import { uiSubtreeIds } from './ui-hierarchy';
import { uiPageComponents } from './ui-logic';
import { builtinUiPages } from './ui-page-catalog';
import { uiLayoutObservationProperties, uiLayoutPropertyFields } from './ui-layout';
import { uiObjectComponentHasInput } from './ui-object-projection';
import { uiControllerRouteKey } from './ui-controller-routes';
import type { UiController, UiControllerSlotSource } from './ui-controller-schema';
import { uiPageMediaChangeProblems, uiPageMediaPlacementProblems } from './ui-page-media-transfer';
import { uiBehaviorReferencesComponents } from './component-v2-references';
import { uiBuiltinDescription, uiBuiltinFieldProblem, uiBuiltinPrefabPublicField, uiBuiltinPrefabPublicFields, uiBuiltinUniqueness } from './ui-builtin-components';
import { assertUnlocked, templatePage, type TemplatePage } from './ui-object-authoring';
import { reservedUiPrefabFieldKey, validUiPrefabFieldKey, validUiPrefabFieldPath } from './ui-prefab-field-path';
import { uiPrefabProperty } from './ui-prefab-fields';
import { uiPropertyValueProblem } from './ui-properties';

type JsonObject = Record<string, unknown>;
const object = (value: unknown): value is JsonObject => !!value && typeof value === 'object' && !Array.isArray(value);
const own = (value: unknown, key: string) => object(value) && Object.hasOwn(value, key) ? value[key] : undefined;
const placement = new Set(['id', 'page', 'parentId', 'childLayer', 'x', 'y', 'editor', 'nativeSlot']);
function fieldPath(path: string) {
  if (!validUiPrefabFieldPath(path)) throw new Error('属性路径无效。');
  return path.split('.');
}

export function uiPrefabFieldValue(value: unknown, path: string): unknown {
  const parts = fieldPath(path);
  if (path.startsWith('scriptBehaviors.')) return object(value) ? uiBuiltinPrefabPublicField(value as UiComponent, path)?.value : undefined;
  let current = value;
  for (const key of parts) current = own(current, key);
  return current;
}

function setField(target: unknown, path: string, value: unknown) {
  const parts = fieldPath(path);
  if (!object(target)) throw new Error('属性路径无效。');
  if (path.startsWith('scriptBehaviors.')) {
    const builtin = uiBuiltinPrefabPublicField(target as UiComponent, path);
    if (!builtin) throw new Error('内置组件公开字段的实例已不存在。');
    if (value === undefined) delete builtin.builtin.fields[builtin.fieldId];
    else builtin.builtin.fields[builtin.fieldId] = cloneData(value) as ComponentValue;
    return;
  }
  let current = target;
  for (const key of parts.slice(0, -1)) {
    if (!object(own(current, key))) current[key] = {};
    current = current[key] as JsonObject;
  }
  const key = parts.at(-1)!;
  if (value === undefined) delete current[key]; else current[key] = cloneData(value);
}

function fields(before: unknown, after: unknown, prefix = ''): string[] {
  if (sameProjectValue(before, after)) return [];
  if ((object(before) || before === undefined) && (object(after) || after === undefined) && (object(before) || object(after))) {
    const keys = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])];
    if (keys.some(reservedUiPrefabFieldKey)) throw new Error('属性路径无效。');
    if (prefix && keys.some(key => !validUiPrefabFieldKey(prefix, key))) return [prefix];
    return keys.flatMap(key => {
      if (!prefix && key === 'scriptBehaviors' && object(before) && object(after)) {
        const prior = before as UiComponent, next = after as UiComponent;
        const publicFields = uiBuiltinPrefabPublicFields(prior);
        if (publicFields.length) {
          const strippedPrior = cloneData(prior), strippedNext = cloneData(next);
          const changed = publicFields.flatMap(field => {
            const base = uiBuiltinPrefabPublicField(strippedPrior, field.path), local = uiBuiltinPrefabPublicField(strippedNext, field.path);
            if (!base || !local || base.behavior.id !== local.behavior.id) return [];
            delete base.builtin.fields[field.fieldId]; delete local.builtin.fields[field.fieldId];
            return sameProjectValue(field.value, local.value) ? [] : [field.path];
          });
          if (sameProjectValue(strippedPrior.scriptBehaviors, strippedNext.scriptBehaviors)) return changed;
        }
      }
      return fields(own(before, key), own(after, key), prefix ? `${prefix}.${key}` : key);
    });
  }
  return prefix ? [prefix] : [];
}

type Mount = NonNullable<UiComponent['scriptBehaviors']>[number];

function mergePrefabMounts(baseline: Mount[], current: Mount[], incoming: Mount[]): Mount[] {
  const byId = (mounts: Mount[]) => new Map(mounts.map(mount => [mount.id, mount]));
  const baseById = byId(baseline), localById = byId(current), sourceById = byId(incoming), merged = new Map<string, Mount>();
  for (const id of new Set([...baseById.keys(), ...localById.keys(), ...sourceById.keys()])) {
    const base = baseById.get(id), local = localById.get(id), source = sourceById.get(id);
    const name = (base?.builtin && uiBuiltinDescription(base.builtin.type)?.name) || base?.name || local?.name || source?.name || id;
    let result: Mount | undefined;
    if (sameProjectValue(base, local)) result = cloneData(source);
    else if (sameProjectValue(base, source) || sameProjectValue(local, source)) result = cloneData(local);
    else if (!base) throw new Error(`实例和来源新增了相同标识但内容不同的组件挂载“${name}”，请先调整其中一方或解除关联。`);
    else if (!source || !local) throw new Error(`组件挂载“${name}”已被${source ? '实例删除、来源修改' : '来源删除、实例修改'}，请先处理该修改或解除实例关联。`);
    else if (base.builtin || local.builtin || source.builtin) {
      if (!base.builtin || local.builtin?.type !== base.builtin.type || source.builtin?.type !== base.builtin.type
        || local.builtin.version !== base.builtin.version || source.builtin.version !== base.builtin.version) {
        throw new Error(`组件挂载“${name}”的类型或版本已改变，不能与另一方的修改合并。请先处理该修改或解除实例关联。`);
      }
      result = mergeFields(base, local, source) as Mount;
    } else result = cloneData(local);
    if (result) merged.set(id, result);
  }
  const keys = new Set<string>();
  for (const { builtin } of merged.values()) if (builtin) {
    const { key, role } = uiBuiltinUniqueness(builtin);
    if (keys.has(key)) {
      const purpose = role ? `，用途均为“${builtinUiPages[role].name}”` : '';
      throw new Error(`合并后同一对象会有两个“${uiBuiltinDescription(builtin.type)?.name ?? builtin.type}”${purpose}，请先移除重复挂载或解除实例关联。`);
    }
    keys.add(key);
  }
  const sharedOrder = (mounts: Mount[]) => mounts.map(mount => mount.id).filter(id => baseById.has(id) && merged.has(id));
  const reordered = !sameProjectValue(sharedOrder(baseline), sharedOrder(current));
  const order = (reordered ? current : incoming).map(mount => mount.id).filter(id => merged.has(id));
  let nextId: string | undefined;
  for (const { id } of [...(reordered ? incoming : current)].reverse()) if (merged.has(id)) {
    if (!order.includes(id)) order.splice(nextId === undefined ? order.length : order.indexOf(nextId), 0, id);
    nextId = id;
  }
  return order.map(id => merged.get(id)!);
}

function mergeFields(baseline: unknown, current: unknown, incoming: unknown, path = ''): unknown {
  if (sameProjectValue(current, baseline)) return cloneData(incoming);
  if (sameProjectValue(incoming, baseline) || sameProjectValue(current, incoming)) return cloneData(current);
  if (path === 'scriptBehaviors') {
    const mounts = mergePrefabMounts((baseline as Mount[] | undefined) ?? [], (current as Mount[] | undefined) ?? [], (incoming as Mount[] | undefined) ?? []);
    return mounts.length || current !== undefined && incoming !== undefined ? mounts : undefined;
  }
  if (object(baseline) && object(current) && object(incoming)) {
    const result: JsonObject = {};
    for (const key of new Set([...Object.keys(baseline), ...Object.keys(current), ...Object.keys(incoming)])) {
      if (reservedUiPrefabFieldKey(key)) throw new Error('属性路径无效。');
      const next = mergeFields(own(baseline, key), own(current, key), own(incoming, key), path ? `${path}.${key}` : key);
      if (next !== undefined) result[key] = next;
    }
    return result;
  }
  return cloneData(current);
}

function countControllerSlots(slots: readonly UiControllerSlotSource[] = []) {
  const counts = new Map<string, number>();
  for (const slot of slots) {
    const key = uiControllerRouteKey(slot);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

function mergeControllerSlots(base: UiController, local: UiController, incoming: UiController): Pick<UiController, 'routes' | 'openSlots'> {
  const baselineCounts = countControllerSlots(base.openSlots), incomingCounts = countControllerSlots(incoming.openSlots);
  const connected = countControllerSlots(local.routes);
  const localCounts = countControllerSlots([...(local.openSlots ?? []), ...local.routes]);
  const replacements = new Map<string, number>();
  for (const [key, count] of baselineCounts) replacements.set(key, Math.min(count, incomingCounts.get(key) ?? 0, connected.get(key) ?? 0));
  const accepted = new Map<string, number>();
  const openSlots = (local.openSlots ?? []).filter(slot => {
    const key = uiControllerRouteKey(slot), retainedConnections = replacements.get(key) ?? 0;
    const baseUnconnected = Math.max(0, (baselineCounts.get(key) ?? 0) - (connected.get(key) ?? 0));
    const index = accepted.get(key) ?? 0;
    accepted.set(key, index + 1);
    return index >= baseUnconnected || index < (incomingCounts.get(key) ?? 0) - retainedConnections;
  });
  const visited = new Map<string, number>();
  for (const slot of incoming.openSlots ?? []) {
    const key = uiControllerRouteKey(slot), index = visited.get(key) ?? 0;
    if (index >= Math.max(baselineCounts.get(key) ?? 0, localCounts.get(key) ?? 0)) openSlots.push(slot);
    visited.set(key, index + 1);
  }
  return { routes: cloneData(local.routes), openSlots: openSlots.length ? cloneData(openSlots) : undefined };
}

function owningProject(project: Project, instance: UiPrefabInstance): Project {
  return { ...project, ui: { ...project.ui, activeInstanceId: instance.uiInstanceId === 'base' ? undefined : instance.uiInstanceId } };
}

function instanceRecord(project: Project, instanceId: string) {
  const instance = project.ui.prefabInstances?.find(instance => instance.id === instanceId);
  if (!instance) throw new Error('预制体实例已不存在。');
  return instance;
}

export interface UiPrefabOverride { componentId: string; componentName: string; path: string; current: unknown; baseline: unknown }
export function uiPrefabOverrides(project: Project, instanceId: string): UiPrefabOverride[] {
  const instance = instanceRecord(project, instanceId), owner = uiPrefabPage(owningProject(project, instance), instance.pageId);
  const baseline = materializeUiPrefab(project, instance.baseline, instance);
  return baseline.components.flatMap(component => {
    const current = owner.components.find(item => item.id === component.id);
    if (!current) return [{ componentId: component.id, componentName: component.name || component.text || component.id, path: '(已删除)', current: undefined, baseline: component }];
    return fields(component, current).filter(path => !['id', 'page', 'editor', 'nativeSlot'].includes(path.split('.')[0]) && !(component.id === instance.rootId && placement.has(path.split('.')[0])))
      .map(path => ({ componentId: current.id, componentName: current.name || current.text || current.id, path, current: uiPrefabFieldValue(current, path), baseline: uiPrefabFieldValue(component, path) }));
  });
}

export function uiPrefabFieldTarget(page: TemplatePage | undefined, componentId: string) {
  const component = page?.local.find(item => item.id === componentId && item.page === page.page);
  if (!page || !component) return { component, problem: '目标控件已不存在。' };
  if (!page.components.some(item => item.id === componentId)) return { component, problem: '目标控件已在本方案隐藏。' };
  try { assertUnlocked(page, component); }
  catch (error) { return { component, problem: error instanceof Error ? error.message : String(error) }; }
  return { component, problem: undefined };
}

export function uiPrefabRestoreProblem(instance: UiPrefabInstance, path: string): string | undefined {
  if (path === '(已删除)') return '控件已不存在，请恢复整个实例或先解除关联。';
  const head = path.split('.')[0];
  if (['id', 'page', 'parentId', 'objectId', 'objectRoot', 'editor', 'nativeSlot'].includes(head)) return '不能通过恢复字段更改实例身份、所属对象或页面。';
  if (instance.baseline.controllerOnly && head === 'controller' && path !== 'controller.enabled') return '请在页面控制器中调整接线；如需整组恢复，请明确恢复整个预制体实例。';
}

export function restoreUiPrefabField(project: Project, instanceId: string, componentId: string, path: string): void {
  const instance = instanceRecord(project, instanceId), scoped = owningProject(project, instance);
  const problem = uiPrefabRestoreProblem(instance, path);
  if (problem) throw new Error(problem);
  const { component, problem: targetProblem } = uiPrefabFieldTarget(templatePage(scoped, instance.pageId), componentId);
  if (targetProblem) throw new Error(targetProblem);
  const base = materializeUiPrefab(project, instance.baseline, instance).components.find(item => item.id === componentId);
  if (!component || !base) throw new Error('控件已不存在，请恢复整个实例或先解除关联。');
  const changed = cloneData(component);
  if (path.startsWith('scriptBehaviors.')) {
    const source = uiBuiltinPrefabPublicField(base, path), target = uiBuiltinPrefabPublicField(changed, path);
    if (!source || !target || source.behavior.id !== target.behavior.id) throw new Error('内置组件挂载不再匹配来源，请恢复整个实例。');
    setField(changed, path, source.builtin.fields[source.fieldId]);
  } else {
    const value = uiPrefabFieldValue(base, path);
    setField(changed, path, value);
    if (value === undefined) {
      const parents = path.split('.').slice(0, -1);
      while (parents.length) {
        const parentPath = parents.join('.'), remaining = uiPrefabFieldValue(changed, parentPath);
        if (uiPrefabFieldValue(base, parentPath) !== undefined || !object(remaining) || Object.keys(remaining).length) break;
        setField(changed, parentPath, undefined); parents.pop();
      }
    }
  }
  const parsed = uiComponentSchema.parse(changed);
  if (['audioSource', 'dialogueIndicator'].includes(path.split('.')[0])) {
    const problems = uiPageMediaPlacementProblems(scoped, instance.pageId, [parsed], new Set([componentId]));
    if (problems.length) throw new Error(`不能恢复页面媒体属性：${problems.join('；')}`);
  }
  Object.assign(component, parsed);
  for (const key of Object.keys(component) as (keyof UiComponent)[]) if (!Object.hasOwn(changed, key)) delete component[key];
}

export function uiPrefabExposedFieldProblem(component: UiComponent, path: string): string | undefined {
  const head = path.split('.')[0];
  if (head === 'scriptBehaviors') return uiBuiltinPrefabPublicField(component, path) ? undefined : '此内置组件字段不允许公开，或所属挂载实例已不存在。';
  if (head === 'binding') return '旧系统文字绑定只读。如需输入固定文字，请在文字属性中解除旧绑定；如需指定系统文字，请在页面控制器中接线。';
  if (head === 'controller') return '页面控制器引用不能公开为字面值，请在页面控制器中编辑联动。';
  if (path === 'dialogueIndicator' || path === 'dialogueIndicator.targetId') return '对白继续提示的目标不能公开为字面值，请在组件属性中选择台词文字。';
  if (component.objectId && ['x', 'y', 'width', 'height', 'layout', 'layer'].includes(head)) return '同一对象上的组件共用位置与大小，请公开所属对象的布局字段。';
  if (component.objectRoot && ['text', 'assetId', 'skin', 'tooltip', 'style'].includes(head) && !['style.opacity', 'style.playerOpacity'].includes(path)) return '空对象只管理布局和整体显示，请在对应组件中公开内容与外观字段。';
}

export function setUiPrefabInstanceField(project: Project, instanceId: string, fieldId: string, value: string | number | boolean): void {
  const instance = instanceRecord(project, instanceId), field = instance.baseline.exposed.find(field => field.id === fieldId);
  if (!field) throw new Error('此公开字段已不存在，请先检查预制体更新。');
  const page = templatePage(owningProject(project, instance), instance.pageId);
  const { component, problem: targetProblem } = uiPrefabFieldTarget(page, instance.ids[field.componentId]);
  if (targetProblem || !component || !page) throw new Error(targetProblem ?? '目标控件已不存在。');
  const problem = uiPrefabExposedFieldProblem(component, field.path);
  if (problem) throw new Error(problem);
  const property = uiPrefabProperty(component, field.path);
  const valueProblem = property && uiPropertyValueProblem(project, property, value);
  if (valueProblem) throw new Error('「' + field.name + '」的值无效。' + valueProblem);
  const changed = cloneData(component);
  setField(changed, field.path, field.path === 'assetId' && value === '' ? undefined : value);
  const parsed = uiComponentSchema.safeParse(changed);
  if (!parsed.success) throw new Error(`“${field.name}”的值无效：${parsed.error.issues[0].message}`);
  if (field.path === 'assetId' && typeof value === 'string' && value && !project.assets.some(asset => asset.id === value)) throw new Error('找不到此素材，请选择作品中已有的素材标识。');
  const exposedBuiltin = uiBuiltinPrefabPublicField(parsed.data, field.path);
  if (exposedBuiltin) {
    const problem = uiBuiltinFieldProblem(project, parsed.data, exposedBuiltin.builtin, page.components);
    if (problem) throw new Error(`“${field.name}”的值无效：${problem}`);
  }
  Object.assign(component, parsed.data);
  for (const key of Object.keys(component) as (keyof UiComponent)[]) if (!Object.hasOwn(parsed.data, key)) delete component[key];
  if (field.path === 'visible') requireProjectFormat(project, uiConfirmationProjectFormat);
}

export function setUiPrefabExposedField(project: Project, prefabId: string, componentId: string, path: string, name: string): void {
  const prefab = project.ui.prefabs?.find(prefab => prefab.id === prefabId);
  if (!prefab) throw new Error('预制体已不存在。');
  if (prefab.controllerOnly) throw new Error('控制器逻辑预制体只提供联动槽位，不公开外观字段。');
  const component = prefab.components.find(component => component.id === componentId);
  if (!component) throw new Error('预制体目标控件已不存在。');
  const problem = uiPrefabExposedFieldProblem(component, path);
  if (problem) throw new Error(problem);
  const next = cloneData(prefab), existing = next.exposed.find(field => field.componentId === componentId && field.path === path);
  if (next.exposed.some(field => field !== existing && field.name === name.trim())) throw new Error('已有同名公开字段，请区分用途。');
  if (existing?.name === name.trim()) return;
  if (existing) existing.name = name.trim();
  else next.exposed.push({ id: makeId('prefab_field'), componentId, path, name: name.trim() });
  next.revision++;
  Object.assign(prefab, uiPrefabSchema.parse(next));
}

export function removeUiPrefabExposedField(project: Project, prefabId: string, fieldId: string): void {
  const prefab = project.ui.prefabs?.find(prefab => prefab.id === prefabId);
  if (!prefab) throw new Error('预制体已不存在。');
  const uses = project.ui.prefabInstances?.filter(instance => instance.prefabId === prefabId && instance.baseline.exposed.some(field => field.id === fieldId)) ?? [];
  if (uses.length) throw new Error(`公开字段仍由 ${uses.length} 个实例使用。请先解除这些实例关联，避免更新时丢失接口。`);
  prefab.exposed = prefab.exposed.filter(field => field.id !== fieldId); prefab.revision++;
}

function outsideUses(project: Project, instance: UiPrefabInstance, removed: Set<string>): string[] {
  if (!removed.size) return [];
  const ownedGraphs = new Set(instance.baseline.graphs.map(graph => instance.ids[graph.id])), ownedClips = new Set(instance.baseline.animations.map(clip => instance.ids[clip.id]));
  const ownedControls = new Set(instance.baseline.components.map(component => instance.ids[component.id]));
  return projectReferences(project).flatMap(found => {
    if (found.role !== 'use' || !removed.has(found.id) || found.path[0] === 'contentBrowser' || !uiPrefabPartReference(found.kind)) return [];
    if (found.path[0] === 'extensions' && !found.path.includes('scriptBehaviors')) return [];
    if (found.path[0] === 'ui' && found.path[1] === 'prefabInstances' && typeof found.path[2] === 'number' && project.ui.prefabInstances?.[found.path[2]]?.id === instance.id) return [];
    if (found.path[0] === 'blueprints' && typeof found.path[1] === 'number' && ownedGraphs.has(project.blueprints[found.path[1]].id)) return [];
    if (found.path[0] === 'ui' && found.path[1] === 'animations' && typeof found.path[2] === 'number' && ownedClips.has(project.ui.animations![found.path[2]].id)) return [];
    let cursor: unknown = project;
    for (const segment of found.path.slice(0, -1)) {
      cursor = cursor && typeof cursor === 'object' ? (cursor as Record<string | number, unknown>)[segment] : undefined;
      if (object(cursor) && typeof cursor.id === 'string' && ownedControls.has(cursor.id)) return [];
    }
    return [found.path.join('.')];
  });
}

const ownerFields = new Set(['name', 'parentId', 'childLayer', 'inheritState', 'editor', 'layout', 'x', 'y', 'width', 'height', 'layer', 'saveMode', 'visibleWhen', 'repeat', 'controller']);
const ownerProperties = new Set(['visible', 'opacity', 'layer', 'x', 'y', 'width', 'height', ...Object.keys(uiLayoutPropertyFields), ...uiLayoutObservationProperties]);

interface OwnershipChange { base: UiComponent; owner?: UiComponent; member?: UiComponent }

function samePrefabFunction(base: UiComponent, member: UiComponent) {
  return member.kind === base.kind && !!member.stageDisplay === !!base.stageDisplay
    && !!member.audioSource === !!base.audioSource && !!member.dialogueIndicator === !!base.dialogueIndicator;
}

function ownershipConflict(reason: string): never {
  throw new Error(`来源已改变预制体的对象结构。${reason}原实例没有被修改；可保留旧实例，或先解除关联，再放入新版并重新接线。`);
}

function prefabOwnershipChanges(before: UiPrefab, incoming: UiPrefab) {
  const oldIds = new Set(before.components.map(component => component.id)), next = new Map(incoming.components.map(component => [component.id, component]));
  const members = new Map<string, UiComponent[]>(), changes = new Map<string, OwnershipChange>();
  for (const member of incoming.components) if (member.objectId) {
    const group = members.get(member.objectId);
    if (group) group.push(member); else members.set(member.objectId, [member]);
  }
  for (const base of before.components) {
    if (base.objectRoot || base.objectId) continue;
    const target = next.get(base.id);
    if (target?.objectRoot) {
      const receivers = (members.get(target.id) ?? []).filter(member => !oldIds.has(member.id) && samePrefabFunction(base, member));
      if (receivers.length > 1 || !receivers.length && base.kind !== 'panel') return ownershipConflict(`“${base.name || base.id}”没有唯一对应的新增同类组件。`);
      changes.set(base.id, { base, owner: target, member: receivers[0] });
    } else if (target?.objectId) {
      const owner = next.get(target.objectId);
      if (!owner?.objectRoot || !samePrefabFunction(base, target)) return ownershipConflict(`“${base.name || base.id}”没有唯一对应的新版对象和同类组件。`);
      if (oldIds.has(owner.id)) {
        if (base.parentId !== owner.id) return ownershipConflict(`“${base.name || base.id}”的新版组件不再属于原父对象。`);
        changes.set(base.id, { base, member: target });
      } else {
        if (members.get(owner.id)?.length !== 1) return ownershipConflict(`“${base.name || base.id}”没有唯一对应的新版对象和同类组件。`);
        changes.set(base.id, { base, owner, member: target });
      }
    }
  }
  if (before.rootId !== incoming.rootId && changes.get(before.rootId)?.owner?.id !== incoming.rootId) return ownershipConflict('新根不是原根组件的所属对象。');
  return changes;
}

function alignPrefabOwnership(project: Project, instance: UiPrefabInstance, before: UiPrefab, incoming: UiPrefab, live: UiComponent[], reset: boolean) {
  const changes = prefabOwnershipChanges(before, incoming);
  if (!changes.size) return;
  const lists = [project.ui.components, ...project.ui.customPages.map(page => page.components), ...(project.ui.instances ?? []).map(scheme => scheme.components)];
  if (lists.some(list => list !== live && list.some(component => changes.has(component.id)))) return ownershipConflict('其他页面或方案仍有原对象的覆盖。');
  const external = outsideUses(project, instance, new Set(changes.keys()));
  if (external.length) return ownershipConflict(`外部仍引用原控件，不能判断该保留组件还是改接对象：${external.slice(0, 6).join('、')}。`);
  if (!reset) for (const [items, local] of [[before.graphs, project.blueprints], [before.animations, project.ui.animations ?? []]] as const) for (const original of items) {
    const edited = local.find(item => item.id === original.id);
    if (edited && !sameProjectValue(original, edited)) return ownershipConflict(`实例修改了“${edited.name}”的蓝图或动画，无法保证旧目标在拆分后的用途。`);
  }
  const previous = new Map(live.map(component => [component.id, component]));
  if (!reset) for (const base of before.components) {
    const local = previous.get(base.id);
    if (!local || changes.has(base.id)) continue;
    const rewired = (['controller', 'dialogueIndicator', 'scriptBehaviors', 'parentId', 'objectId'] as const).filter(key => !sameProjectValue(base[key], local[key]));
    if (rewired.length && collectReferences(Object.fromEntries(rewired.map(key => [key, local[key]])), componentShape)
      .some(reference => reference.kind === 'component' && changes.has(reference.id))) return ownershipConflict(`“${local.name || local.id}”的本地接线或层级仍引用结构已改变的控件。`);
  }

  const incomingFields = new Map(incoming.exposed.map(field => [field.id, field]));
  const aligned = live.flatMap(local => {
    const change = changes.get(local.id);
    if (!change) return [local];
    if (local.objectId || local.objectRoot || local.kind !== change.base.kind) return ownershipConflict(`“${local.name || local.id}”的本地结构已变更。`);
    const owner = change.owner && cloneData(change.owner), member = change.member && cloneData(change.member);
    const exposed = before.exposed.filter(field => field.componentId === local.id);
    for (const path of fields(change.base, local)) {
      const [head, key] = path.split('.');
      if (['id', 'kind', 'page', 'objectRoot', 'objectId'].includes(head)) return ownershipConflict(`“${local.name || local.id}”的本地身份与原基准不同。`);
      if (reset && !(local.id === before.rootId && placement.has(head))) continue;
      if (['controller', 'scriptBehaviors'].includes(head)) return ownershipConflict(`“${local.name || local.id}”的页面逻辑或组件挂载在本地改过，不能自动迁移。`);
      const onOwner = ownerFields.has(head) || head === 'style' && ['opacity', 'playerOpacity'].includes(key)
        || head === 'propertyControls' && ownerProperties.has(key) || !uiObjectComponentHasInput(local) && ['disabled', 'enabledWhen', 'selectedWhen'].includes(head);
      if (onOwner && !owner && head !== 'name' && head !== 'style') return ownershipConflict(`“${local.name || local.id}”本地修改了独立布局或对象状态（${path}），新版组件与父对象共用布局，不能无损合并。`);
      const receiver = onOwner && owner ? owner : member;
      if (!receiver) return ownershipConflict(`“${local.name || local.id}”的本地属性“${path}”没有对应的功能组件，不能写到空对象。`);
      for (const field of exposed) if (field.path === path || path.startsWith(`${field.path}.`)) {
        const nextField = incomingFields.get(field.id);
        if (nextField && (nextField.componentId !== receiver.id || nextField.path !== field.path)) return ownershipConflict(`公开字段“${field.name}”在新版已转交其他组件或属性，不能把本地修改写入原接收端。`);
      }
      const value = uiPrefabFieldValue(local, path);
      setField(receiver, path, head === 'parentId' && typeof value === 'string' ? changes.get(value)?.owner?.id ?? value : value);
    }
    if (owner && local.id === before.rootId) {
      owner.x = local.x; owner.y = local.y;
      for (const key of ['parentId', 'childLayer', 'editor'] as const) setField(owner, key, local[key]);
    }
    return [owner, member].filter((component): component is UiComponent => !!component);
  });
  // Align both sides of the three-way merge without ever publishing the intermediate hierarchy.
  live.splice(0, live.length, ...aligned);
  before.components = before.components.flatMap(base => {
    const change = changes.get(base.id);
    return change ? [change.owner, change.member].filter((component): component is UiComponent => !!component).map(component => cloneData(component)) : [base];
  });
  instance.rootId = incoming.rootId;
  return previous;
}

function requireSafePrefabRemovals(project: Project, instance: UiPrefabInstance, before: UiPrefab, incoming: UiPrefab, controls: readonly UiComponent[]): Set<string> {
  const removed = new Set<string>();
  for (const [kind, live] of [['components', controls], ['graphs', project.blueprints], ['animations', project.ui.animations ?? []]] as const) {
    const nextIds = new Set(incoming[kind].map(item => item.id));
    for (const item of before[kind]) if (!nextIds.has(item.id)) {
      removed.add(item.id);
      const current = live.find(candidate => candidate.id === item.id);
      if (current && !sameProjectValue(current, item)) throw new Error(`来源删除了已在实例中修改的${kind === 'components' ? '控件' : kind === 'graphs' ? '蓝图' : '动画'}“${item.name || item.id}”。请先保留为独立对象或解除关联。`);
    }
  }
  const removedExposed = before.exposed.filter(field => !incoming.exposed.some(next => next.id === field.id));
  if (removedExposed.length) throw new Error(`来源移除了公开字段：${removedExposed.map(field => field.name).join('、')}。请先修复接口或解除实例关联。`);
  const uses = outsideUses(project, instance, removed);
  if (uses.length) throw new Error(`将移除的对象仍被引用：${uses.slice(0, 8).join('、')}。`);
  return removed;
}

function appendPrefabMembers<Item extends { id: string }>(before: readonly Item[], incoming: readonly Item[]): Item[] {
  const ids = new Set(before.map(item => item.id));
  return [...before, ...incoming.filter(item => !ids.has(item.id)).map(item => cloneData(item))];
}

function extendPrefabBaseline(before: UiPrefab, incoming: UiPrefab): UiPrefab {
  const baseline = cloneData(before);
  baseline.components = appendPrefabMembers(baseline.components, incoming.components);
  for (const component of baseline.components) {
    const next = incoming.components.find(item => item.id === component.id);
    if (!next) continue;
    if (next.scriptBehaviors?.length) component.scriptBehaviors = appendPrefabMembers(component.scriptBehaviors ?? [], next.scriptBehaviors);
    if (next.list?.galleryGroups?.length) component.list = { ...component.list, galleryGroups: appendPrefabMembers(component.list?.galleryGroups ?? [], next.list.galleryGroups) };
  }
  baseline.graphs = appendPrefabMembers(baseline.graphs, incoming.graphs);
  for (const graph of baseline.graphs) {
    const next = incoming.graphs.find(item => item.id === graph.id);
    if (!next) continue;
    graph.nodes = appendPrefabMembers(graph.nodes, next.nodes);
    graph.links = appendPrefabMembers(graph.links, next.links);
    if (next.localVariables?.length) graph.localVariables = appendPrefabMembers(graph.localVariables ?? [], next.localVariables);
    if (next.timeline?.tracks.length) graph.timeline = graph.timeline
      ? { ...graph.timeline, tracks: appendPrefabMembers(graph.timeline.tracks, next.timeline.tracks) }
      : cloneData(next.timeline);
  }
  baseline.animations = appendPrefabMembers(baseline.animations, incoming.animations);
  for (const animation of baseline.animations) {
    const next = incoming.animations.find(item => item.id === animation.id);
    if (!next) continue;
    animation.tracks = appendPrefabMembers(animation.tracks, next.tracks);
    for (const track of animation.tracks) {
      const nextTrack = next.tracks.find(item => item.id === track.id);
      if (nextTrack) track.keys = appendPrefabMembers(track.keys, nextTrack.keys);
    }
  }
  baseline.bindings = appendPrefabMembers(baseline.bindings, incoming.bindings);
  const parsed = uiPrefabSchema.safeParse(baseline);
  if (!parsed.success) throw new Error(`新增成员与实例原基准的结构不兼容：${parsed.error.issues[0].message}请先解除实例关联，再创建新的预制体。`);
  return parsed.data;
}

function requireCompletePrefabCapture(project: Project, instance: UiPrefabInstance): void {
  const owner = owningProject(project, instance), peers = uiPageComponents(owner, instance.pageId);
  const includingHidden = { ...owner, ui: { ...owner.ui, instances: owner.ui.instances?.map(scheme => ({ ...scheme, hiddenComponentIds: undefined })) } };
  const original = uiPageComponents(includingHidden, instance.pageId), rawById = new Map(declaredUiComponents(owner).map(component => [component.id, component]));
  for (const component of original) rawById.set(component.id, component);
  const originalMembers = uiSubtreeIds(original, instance.rootId), currentMembers = uiSubtreeIds(peers, instance.rootId), visibleIds = new Set(peers.map(component => component.id));
  for (const component of instance.baseline.components) originalMembers.add(instance.ids[component.id]);
  const missing = [...originalMembers].find(id => rawById.has(id) && (!visibleIds.has(id) || !currentMembers.has(id)));
  if (missing) {
    const component = rawById.get(missing)!;
    throw new Error(`实例成员“${component.name || component.text || component.id}”已隐藏或移出根对象，不能写回来源。请先恢复该成员的位置或显示，或解除实例关联后再保存为新的预制体。`);
  }
}

export interface UiPrefabUpdatePlan { problems: string[]; changes: number; overrides: number; candidate?: Project }
export function planUiPrefabUpdate(project: Project, instanceId: string, bindings?: Record<string, string>, reset = false): UiPrefabUpdatePlan {
  try {
    const draft = cloneData(project), instance = instanceRecord(draft, instanceId), prefab = draft.ui.prefabs?.find(prefab => prefab.id === instance.prefabId);
    if (!prefab) throw new Error('来源预制体已不存在；可解除关联后继续编辑控件。');
    if (!!instance.baseline.controllerOnly !== !!prefab.controllerOnly) throw new Error('来源已改变预制体类型。请先解除实例关联，再放入新预制体。');
    const problems = uiPrefabProblems(draft, prefab);
    if (problems.length) throw new Error(problems.join('\n'));
    const old = materializeUiPrefab(draft, instance.baseline, instance), suppliedBindings = bindings ?? instance.bindings;
    const nextBindings = prefab.controllerOnly ? Object.fromEntries(prefab.bindings.flatMap(binding =>
      Object.hasOwn(suppliedBindings, binding.id) ? [[binding.id, suppliedBindings[binding.id]]] : [])) : suppliedBindings;
    validatePrefabBindings(draft, prefab, nextBindings);
    const mapped = { ...instance.ids };
    for (const id of uiPrefabInternalIds(prefab)) mapped[id] ??= makeId('prefab_item');
    const nextInstance = { ...instance, ids: mapped, bindings: { ...nextBindings } }, incoming = materializeUiPrefab(draft, prefab, nextInstance);
    for (const graph of incoming.graphs) {
      const current = draft.blueprints.find(item => item.id === graph.id);
      graph.name = current?.name ?? availableBlueprintName(draft, graph.name.slice(0, 105));
    }
    const owner = uiPrefabPage(owningProject(draft, instance), instance.pageId), pageProblem = uiControllerPrefabPageProblem(prefab, owner.page, { project: draft, pageId: instance.pageId });
    if (pageProblem) throw new Error(pageProblem);
    const previousControls = alignPrefabOwnership(draft, instance, old, incoming, owner.components, reset);
    const removed = requireSafePrefabRemovals(draft, instance, old, incoming, owner.components);
    let changes = 0;
    const merge = <Item extends { id: string; name?: string }>(before: Item[], current: Item[], after: Item[], components = false): Item[] => {
      const oldIds = new Set(before.map(item => item.id)), nextIds = new Set(after.map(item => item.id));
      const merged = current.filter(item => !oldIds.has(item.id) || nextIds.has(item.id));
      for (const next of after) {
        const base = before.find(item => item.id === next.id), index = merged.findIndex(item => item.id === next.id), local = merged[index];
        if (index < 0 && base && !reset) throw new Error(`实例中的“${next.name || next.id}”已删除。请恢复整个实例或解除关联。`);
        const result = (reset || !base || !local ? cloneData(next) : mergeFields(base, local, next)) as Item;
        if (components && next.id === instance.rootId && local) for (const key of placement) {
          const record = result as unknown as JsonObject, previous = local as unknown as JsonObject;
          if (Object.hasOwn(previous, key)) record[key] = cloneData(previous[key]); else delete record[key];
        }
        if (components && prefab.controllerOnly && base && local && !reset) {
          const oldController = (base as unknown as UiComponent).controller!, localController = (local as unknown as UiComponent).controller;
          const nextController = (next as unknown as UiComponent).controller!;
          const mergedController = (result as unknown as UiComponent).controller;
          if (localController && mergedController) Object.assign(mergedController, mergeControllerSlots(oldController, localController, nextController));
        }
        if (!sameProjectValue(components && previousControls ? previousControls.get(next.id) : local, result)) changes++;
        if (index < 0) merged.push(result); else merged[index] = result;
      }
      return merged;
    };
    const components = merge(old.components, owner.components, incoming.components, true);
    const graphs = merge(old.graphs, draft.blueprints, incoming.graphs), animations = merge(old.animations, draft.ui.animations ?? [], incoming.animations);
    const orphan = components.find(component => component.objectId && removed.has(component.objectId));
    if (orphan) throw new Error(`组件“${orphan.name || orphan.text || orphan.id}”仍属于来源将移除的对象。请先调整组件归属，或解除实例关联。`);
    const controller = components.find(component => component.controller?.routes.some(route => removed.has(route.targetId)));
    if (controller) throw new Error(`页面控制器“${controller.name || controller.id}”仍引用来源将移除的对象。请先更换目标、解除联动或解除实例关联。`);
    const scripted = components.find(component => component.scriptBehaviors?.some(behavior => removed.has(behavior.graphId)
      || uiBehaviorReferencesComponents(behavior, removed)));
    if (scripted) throw new Error(`“${scripted.name || scripted.id}”挂载的组件或旧版脚本仍引用即将移除的定义、触发来源或目标。请先调整引用或解除预制体实例关联。`);
    if (components.length > 4096 || graphs.length > 256 || animations.length > 256) throw new Error('更新后的控件、蓝图或动画数量超过上限。');
    owner.components.splice(0, owner.components.length, ...components);
    const mediaProblems = uiPageMediaChangeProblems(project.ui, draft.ui, instance.pageId, instance.uiInstanceId ?? 'base');
    if (mediaProblems.length) throw new Error(`不能更新预制体实例：${mediaProblems.join('；')}`);
    draft.blueprints = graphs; draft.ui.animations = animations;
    const interactionProblem = uiPrefabInteractionPlacementProblem(owningProject(draft, instance), {
      ...incoming, components: components.filter(item => incoming.components.some(part => part.id === item.id)),
      graphs: graphs.filter(item => incoming.graphs.some(part => part.id === item.id)),
    }, instance.pageId);
    if (interactionProblem) throw new Error(interactionProblem);
    instance.ids = Object.fromEntries(uiPrefabInternalIds(prefab).map(id => [id, mapped[id]]));
    instance.bindings = { ...nextBindings }; instance.baseline = cloneData(prefab);
    for (const graph of incoming.graphs) {
      const template = instance.baseline.graphs.find(item => instance.ids[item.id] === graph.id);
      if (template) { template.name = graph.name; delete template.callName; }
    }
    requireProjectFormat(draft, pageAndBindingFormat(draft));
    const parsed = projectSchema.safeParse(draft);
    if (!parsed.success) throw new Error(`更新会产生无效工程：${parsed.error.issues[0].message}`);
    const priorErrors = new Set(validateProject(project).filter(item => item.severity === 'error').map(item => item.message));
    const newErrors = validateProject(draft).filter(item => item.severity === 'error' && !priorErrors.has(item.message));
    if (newErrors.length) throw new Error(`更新会产生无效引用：${newErrors.slice(0, 8).map(item => item.message).join('；')}`);
    const overrides = uiPrefabOverrides(draft, instanceId).length;
    return { problems: [], changes, overrides, candidate: draft };
  } catch (error) { return { problems: [error instanceof Error ? error.message : String(error)], changes: 0, overrides: 0 }; }
}

export function updateUiPrefabInstance(project: Project, instanceId: string, bindings?: Record<string, string>, reset = false): void {
  const plan = planUiPrefabUpdate(project, instanceId, bindings, reset);
  if (!plan.candidate) throw new Error(plan.problems.join('\n'));
  project.ui = plan.candidate.ui; project.blueprints = plan.candidate.blueprints; project.schemaVersion = plan.candidate.schemaVersion;
}

export function updateUiPrefabFromInstance(project: Project, instanceId: string): void {
  const instance = instanceRecord(project, instanceId), prefab = project.ui.prefabs?.find(prefab => prefab.id === instance.prefabId);
  if (!prefab) throw new Error('来源预制体已不存在。');
  if (prefab.revision !== instance.baseline.revision) throw new Error('来源已有较新版本，请先检查并更新此实例，再写回来源。');
  if (prefab.controllerOnly) return writeControllerPrefab(project, instance, prefab);
  requireCompletePrefabCapture(project, instance);
  const captured = captureUiSelection(owningProject(project, instance), instance.pageId, [instance.rootId]);
  const inverse = new Map(Object.entries(instance.ids).map(([original, local]) => [local, original]));
  const variableIds = new Map(Object.entries(instance.bindings).map(([original, local]) => [local, original]));
  if (variableIds.size !== Object.keys(instance.bindings).length) throw new Error('多个入口绑定了同一作品变量，无法反推出写回关系。请先为入口选择不同变量。');
  const graphs = captured.events.map(({ managedBinding: _managed, ...graph }) => graph);
  for (const baseline of instance.baseline.graphs) {
    const live = project.blueprints.find(graph => graph.id === instance.ids[baseline.id]);
    if (live && !graphs.some(graph => graph.id === live.id)) graphs.push(cloneData(live));
  }
  const source: UiPrefab = { ...cloneData(prefab), revision: prefab.revision + 1, rootId: instance.rootId, components: captured.components, graphs, animations: captured.animations, bindings: [], exposed: [] };
  for (const id of uiPrefabInternalIds(source)) if (!inverse.has(id)) inverse.set(id, makeId('prefab_part'));
  const next = rewriteReferences(source, uiPrefabShape, found => found.kind === 'variable' ? variableIds.get(found.id) : uiPrefabPartReference(found.kind) ? inverse.get(found.id) : undefined, uiPrefabContext(project, source));
  adaptSystemConfirmationPrefab(prefab, next.components, instance.pageId, 'source', confirmationMessageInputId(project, instance.pageId) ?? false);
  const previousRoot = prefab.components.find(component => component.id === prefab.rootId)!, root = next.components.find(component => component.id === next.rootId)!;
  root.x = previousRoot.x; root.y = previousRoot.y; delete root.editor;
  next.exposed = cloneData(prefab.exposed);
  for (const graph of next.graphs) {
    const original = prefab.graphs.find(candidate => candidate.id === graph.id);
    if (original) { graph.name = original.name; graph.uiPageId = original.uiPageId; graph.uiInstanceId = original.uiInstanceId; }
    for (const node of graph.nodes) if (node.type.startsWith('event')) { delete node.properties.uiInstanceId; if (node.type === 'eventTimer') node.properties.pageId = 'ui:main'; }
  }
  for (const animation of next.animations) { animation.pageId = 'ui:main'; delete animation.uiInstanceId; }
  next.bindings = prefabBindingsFor(project, next);
  const problems = uiPrefabProblems(project, next);
  if (problems.length) throw new Error(problems.join('\n'));
  const parsed = uiPrefabSchema.parse(next);
  const localIds = new Map([...inverse].map(([local, original]) => [original, local]));
  const incomingIds = Object.fromEntries(uiPrefabInternalIds(parsed).map(id => [id, localIds.get(id)!]));
  const incomingBindings = Object.fromEntries(parsed.bindings.map(binding => [binding.id, instance.bindings[binding.id] ?? binding.id]));
  const before = materializeUiPrefab(project, instance.baseline, instance), incoming = materializeUiPrefab(project, parsed, { ...instance, ids: incomingIds, bindings: incomingBindings });
  requireSafePrefabRemovals(project, instance, before, incoming, uiPrefabPage(owningProject(project, instance), instance.pageId).components);
  const trial = cloneData(project), at = trial.ui.prefabs!.findIndex(item => item.id === prefab.id);
  trial.ui.prefabs![at] = parsed;
  const writingInstance = trial.ui.prefabInstances!.find(candidate => candidate.id === instance.id)!;
  writingInstance.baseline = extendPrefabBaseline(instance.baseline, parsed);
  writingInstance.ids = Object.fromEntries(uiPrefabInternalIds(writingInstance.baseline).map(id => [id, localIds.get(id)!]));
  writingInstance.bindings = Object.fromEntries(writingInstance.baseline.bindings.map(binding => [binding.id, instance.bindings[binding.id] ?? binding.id]));
  const previousGraphs = new Set(instance.baseline.graphs.map(graph => graph.id));
  for (const graph of writingInstance.baseline.graphs.filter(graph => !previousGraphs.has(graph.id))) {
    const current = trial.blueprints.find(candidate => candidate.id === writingInstance.ids[graph.id]);
    if (current) { graph.name = current.name; delete graph.callName; }
  }
  requireProjectFormat(trial, pageAndBindingFormat(trial));
  let pending = trial;
  for (const sibling of trial.ui.prefabInstances ?? []) if (sibling.prefabId === prefab.id) {
    const plan = planUiPrefabUpdate(pending, sibling.id);
    if (!plan.candidate) throw new Error(`实例“${sibling.rootId}”不能接收此更新：${plan.problems.join('\n')}`);
    pending = plan.candidate;
  }
  Object.assign(prefab, parsed);
  Object.assign(instance, writingInstance);
  requireProjectFormat(project, pageAndBindingFormat(project));
}

function writeControllerPrefab(project: Project, instance: UiPrefabInstance, prefab: UiPrefab): void {
  const root = uiPrefabPage(owningProject(project, instance), instance.pageId).components.find(item => item.id === instance.rootId);
  if (!root?.controller) throw new Error('实例的页面控制器已不存在，不能写回来源。');
  const inverse = new Map(Object.entries(instance.bindings).map(([source, local]) => [local, source]));
  if (inverse.size !== Object.keys(instance.bindings).length) throw new Error('多个入口映射到同一个作品变量，不能反推出来源。请先选择不同变量。');
  const next = cloneData(prefab), template = next.components[0];
  const pending = uiControllerPrefabSlots(root).map(slot =>
    slot.kind === 'input' || slot.kind === 'display' ? { ...slot, parameterId: inverse.get(slot.parameterId) ?? slot.parameterId } : slot);
  const slots = (template.controller?.openSlots ?? []).filter(slot => {
    const index = pending.findIndex(candidate => uiControllerRouteKey(candidate) === uiControllerRouteKey(slot));
    if (index < 0) return false;
    pending.splice(index, 1);
    return true;
  });
  slots.push(...pending);
  template.controller = unwiredUiPrefabController(root.controller, slots);
  const pageProblem = uiControllerPrefabPageProblem(next, root.page, { project, pageId: instance.pageId });
  if (pageProblem) throw new Error(pageProblem);
  next.bindings = prefabBindingsFor(project, next);
  const problems = uiPrefabProblems(project, next);
  if (problems.length) throw new Error(problems.join('\n'));
  if (sameProjectValue(prefab, next)) return;
  next.revision++;
  const parsed = uiPrefabSchema.parse(next), trial = cloneData(project);
  trial.ui.prefabs![trial.ui.prefabs!.findIndex(item => item.id === prefab.id)] = parsed;
  requireProjectFormat(trial, pageAndBindingFormat(trial));
  for (const sibling of trial.ui.prefabInstances ?? []) if (sibling.prefabId === prefab.id) {
    const bindings = Object.fromEntries(parsed.bindings.map(binding => [binding.id, sibling.bindings[binding.id] ?? binding.id]));
    const plan = planUiPrefabUpdate(trial, sibling.id, bindings);
    if (plan.problems.length) throw new Error(`实例“${sibling.rootId}”不能接收此更新：${plan.problems.join('\n')}`);
  }
  Object.assign(prefab, parsed);
  requireProjectFormat(project, pageAndBindingFormat(project));
}
