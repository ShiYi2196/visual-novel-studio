import type { UiAnimationClip, UiComponent } from './model';
import { uiAnimationInitial } from './ui-animation-clips';
import { uiAnimationProperties, type UiAnimationProperty } from './ui-animation';
import { prepareUiMotionSampler } from './ui-animation-timeline';
import { resolveUiHierarchy, uiSubtreeIds } from './ui-hierarchy';
import { uiObjectParentId } from './ui-object-projection';
import { applyUiPropertySnapshot } from './ui-properties';

export type UiMotionPose = Partial<Record<UiAnimationProperty, number>>;
export type UiMotionPoseOverride = { componentId: string; values: Readonly<UiMotionPose> };

export function prepareUiPageMotion(components: readonly UiComponent[], tracks: UiAnimationClip['tracks'], options: Parameters<typeof resolveUiHierarchy>[1], editableTarget?: string) {
  const baseline = resolveUiHierarchy(components, options), source = new Map(components.map(component => [component.id, component]));
  const roots = new Set<string>();
  function includeTree(target: UiComponent) {
    let root = target, parent: UiComponent | undefined;
    const seen = new Set([root.id]);
    while ((parent = source.get(uiObjectParentId(root) ?? '')) && !seen.has(parent.id)) { root = parent; seen.add(root.id); }
    roots.add(root.id);
  }
  const selected = source.get(editableTarget ?? '');
  if (selected) includeTree(selected);
  const curves = tracks.flatMap(track => {
    const target = source.get(track.componentId); if (!target) return [];
    includeTree(target);
    return [{ componentId: target.id, property: track.property, sample: prepareUiMotionSampler(track.keys, uiAnimationInitial(target, track.property)) }];
  });
  const affected = uiSubtreeIds(components, [...roots]), trees = components.filter(component => affected.has(component.id));
  const localPose = (id: string, time: number): UiMotionPose => {
    const target = source.get(id);
    if (!target) return {};
    const pose: UiMotionPose = Object.fromEntries(uiAnimationProperties.map(property => [property, uiAnimationInitial(target, property)]));
    for (const curve of curves) if (curve.componentId === id) pose[curve.property] = curve.sample(time);
    return pose;
  };
  const resting = { rows: baseline, motion: [] as UiMotionPoseOverride[] };
  let lastValues: number[] | undefined, lastTarget: string | undefined, lastFrame = resting;
  const sampleFrame = (time: number, override?: UiMotionPoseOverride) => {
    const entries = override && affected.has(override.componentId) ? uiAnimationProperties.flatMap(property => {
      const value = override.values[property];
      return value !== undefined && Number.isFinite(value) ? [{ property, value }] : [];
    }) : [];
    if (!curves.length && !entries.length) return resting;
    const values = curves.map(curve => curve.sample(time));
    const signature = entries.length ? values.concat(uiAnimationProperties.map(property => override!.values[property] ?? NaN)) : values;
    if (lastValues && lastTarget === override?.componentId && lastValues.length === signature.length && signature.every((value, index) => Object.is(value, lastValues![index]))) return lastFrame;
    // Godot 自行解析层级，传入局部属性，避免对子对象重复应用父级变换和透明度。
    const changes = new Map<string, { component: UiComponent; values: UiMotionPose }>();
    const motion: UiMotionPoseOverride[] = [];
    function write(id: string, property: UiAnimationProperty, value: number) {
      let change = changes.get(id);
      if (!change) {
        const original = source.get(id)!;
        const component = { ...original, ...(original.style && { style: { ...original.style } }), ...(original.layout && { layout: { ...original.layout } }) };
        change = { component, values: {} };
        changes.set(id, change);
        motion.push({ componentId: id, values: change.values });
      }
      change.values[property] = value;
      applyUiPropertySnapshot(change.component, property, value);
    }
    curves.forEach((curve, index) => write(curve.componentId, curve.property, values[index]));
    for (const entry of entries) write(override!.componentId, entry.property, entry.value);
    const rows = new Map(resolveUiHierarchy(trees.map(component => changes.get(component.id)?.component ?? component), options).map(row => [row.component.id, row]));
    lastValues = signature; lastTarget = override?.componentId;
    lastFrame = { rows: baseline.map(row => rows.get(row.component.id) ?? row), motion };
    return lastFrame;
  };
  const sample = (time: number, override?: UiMotionPoseOverride) => sampleFrame(time, override).rows;
  return { baseline: new Map(baseline.map(({ component }) => [component.id, component])), localPose, sample, sampleFrame };
}
