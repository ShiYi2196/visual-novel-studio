import { uiPrefabInstanceSchema, uiPrefabInternalIds, uiPrefabSchema, type Project, type UiComponent, type UiPrefab, type UiPrefabInstance } from '../../src/core/model';
import { sameProjectValue } from '../../src/core/project-history';
import { uiObjectComponentHasInput } from '../../src/core/ui-object-projection';
import { bundledUiPropertyTarget, type BundledUiObjectIds, type BundledUiObjectMap } from './bundled-ui-objects';

export interface BundledUiPrefabProjection {
  components: UiComponent[];
  graphs: UiPrefab['graphs'];
  animations: UiPrefab['animations'];
  ids: BundledUiObjectMap;
}

export type ProjectBundledUiPrefab = (source: UiPrefab, reserved: ReadonlySet<string>) => BundledUiPrefabProjection;

const placement = new Set(['name', 'x', 'y', 'width', 'height', 'layer', 'layout', 'childLayer', 'inheritState', 'visibleWhen', 'saveMode', 'repeat']);
const surface = new Set(['background', 'hoverBackground', 'pressedBackground', 'selectedBackground', 'disabledBackground', 'borderColor', 'borderWidth', 'radius']);

function exposedTarget(source: UiComponent, ids: BundledUiObjectIds, path: string): { componentId: string; path: string } | undefined {
  const [head, key, ...rest] = path.split('.');
  const target = (componentId?: string, newPath = path) => componentId ? { componentId, path: newPath } : undefined;
  if (placement.has(head) || head === 'style' && (key === 'opacity' || key === 'playerOpacity')) return target(ids.owner);
  if (head === 'style' && !key || head === 'propertyControls' && !key) return;
  if (head === 'propertyControls') {
    const receiver = bundledUiPropertyTarget(ids, key);
    return target(receiver.id, [head, receiver.property, ...rest].join('.'));
  }
  if (!uiObjectComponentHasInput(source) && ['disabled', 'enabledWhen', 'selectedWhen'].includes(head)) return target(ids.owner);
  if (source.kind !== 'button') return target(ids.primary);
  if (head === 'text' || head === 'binding') return target(ids.text);
  if (head === 'assetId' || head === 'assetParameterId' || head === 'imageEffects') return target(ids.image);
  if (head === 'skin') {
    if (key === 'idle') return target(ids.image, 'assetId');
    if (key === 'fit') return target(ids.image, 'style.imageFit');
    if (!key || key === 'hideText') return;
    return target(ids.image);
  }
  if (head === 'style') {
    if (key === 'imageFit') return target(ids.image);
    return target(surface.has(key) ? ids.visual : ids.text);
  }
  return target(ids.interaction ?? ids.primary);
}

function convertDefinition(source: UiPrefab, projectParts: ProjectBundledUiPrefab, reserved: ReadonlySet<string>) {
  if (!source.components.some(component => !component.objectRoot && !component.objectId)) return { prefab: structuredClone(source), ids: new Map<string, BundledUiObjectIds>() };
  const projected = projectParts(structuredClone(source), reserved), originals = new Map(source.components.map(component => [component.id, component]));
  const rootId = projected.ids.get(source.rootId)?.owner ?? source.rootId;
  const exposed = source.exposed.map(field => {
    const ids = projected.ids.get(field.componentId);
    if (!ids) return { ...field };
    const target = exposedTarget(originals.get(field.componentId)!, ids, field.path);
    if (!target) throw new Error(`预制体“${source.name}”的公开字段“${field.name}”（${field.path}）没有对应的目标组件，不能无损转换。`);
    return { ...field, ...target };
  });
  const prefab = uiPrefabSchema.parse({ ...source, components: projected.components, graphs: projected.graphs, animations: projected.animations, exposed, rootId });
  if (!sameProjectValue(source, prefab)) prefab.revision++;
  return { prefab, ids: projected.ids };
}

function convertInstance(source: UiPrefabInstance, live: BundledUiObjectMap, converted: ReturnType<typeof convertDefinition>): UiPrefabInstance {
  const ids = new Map(Object.entries(source.ids));
  for (const [original, roles] of converted.ids) {
    const oldLocal = source.ids[original], placed = live.get(oldLocal);
    if (!oldLocal || !placed) throw new Error(`预制体实例“${source.id}”中的原控件“${original}”在本页没有对应对象，不能安全转换。`);
    for (const role of Object.keys(roles) as (keyof BundledUiObjectIds)[]) {
      const templateId = roles[role];
      if (!templateId) continue;
      const localId = placed[role];
      if (!localId) throw new Error(`预制体实例“${source.id}”的“${oldLocal}”缺少 ${role} 对应的组件，不能忽略该实例的差异。`);
      const previous = ids.get(templateId);
      if (previous && previous !== localId) throw new Error(`预制体实例“${source.id}”的“${templateId}”同时指向“${previous}”和“${localId}”，未转换。`);
      ids.set(templateId, localId);
    }
  }
  const baseline = converted.prefab, mapped = Object.fromEntries(uiPrefabInternalIds(baseline).map(id => {
    const local = ids.get(id);
    if (!local) throw new Error(`预制体实例“${source.id}”缺少新成员“${id}”的映射。`);
    return [id, local];
  }));
  return uiPrefabInstanceSchema.parse({ ...source, baseline, rootId: mapped[baseline.rootId], ids: mapped });
}

export function migrateBundledUiPrefabs(project: Project, live: BundledUiObjectMap, original: Project, projectParts: ProjectBundledUiPrefab): void {
  const definitions = original.ui.prefabs, instances = original.ui.prefabInstances;
  if (!definitions?.length && !instances?.length) return;
  const reservedByPrefab = new Map<string, Set<string>>();
  for (const prefab of [...(definitions ?? []), ...(instances ?? []).map(instance => instance.baseline)]) {
    let reserved = reservedByPrefab.get(prefab.id);
    if (!reserved) reservedByPrefab.set(prefab.id, reserved = new Set());
    for (const id of uiPrefabInternalIds(prefab)) reserved.add(id);
  }
  const convert = (source: UiPrefab) => convertDefinition(source, projectParts, reservedByPrefab.get(source.id)!);
  const nextDefinitions = definitions?.map(prefab => convert(prefab).prefab);
  const nextInstances = instances?.map(instance => convertInstance(instance, live, convert(instance.baseline)));
  if (nextDefinitions) project.ui.prefabs = nextDefinitions;
  if (nextInstances) project.ui.prefabInstances = nextInstances;
}
