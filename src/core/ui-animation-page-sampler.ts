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
  let lastValues: number[] | undefined, lastTarget: string | undefined, lastRows = baseline;
  const sample = (time: number, override?: UiMotionPoseOverride) => {
    const entries = override && affected.has(override.componentId) ? uiAnimationProperties.flatMap(property => {
      const value = override.values[property];
      return value !== undefined && Number.isFinite(value) ? [{ property, value }] : [];
    }) : [];
    if (!curves.length && !entries.length) return baseline;
    const values = curves.map(curve => curve.sample(time));
    const signature = entries.length ? values.concat(uiAnimationProperties.map(property => override!.values[property] ?? NaN)) : values;
    if (lastValues && lastTarget === override?.componentId && lastValues.length === signature.length && signature.every((value, index) => Object.is(value, lastValues![index]))) return lastRows;
    const changes = new Map<string, UiComponent>();
    function write(id: string, property: UiAnimationProperty, value: number) {
      const original = source.get(id)!;
      const target = changes.get(original.id) ?? { ...original, ...(original.style && { style: { ...original.style } }), ...(original.layout && { layout: { ...original.layout } }) };
      applyUiPropertySnapshot(target, property, value); changes.set(original.id, target);
    }
    curves.forEach((curve, index) => write(curve.componentId, curve.property, values[index]));
    for (const entry of entries) write(override!.componentId, entry.property, entry.value);
    const rows = new Map(resolveUiHierarchy(trees.map(component => changes.get(component.id) ?? component), options).map(row => [row.component.id, row]));
    lastValues = signature; lastTarget = override?.componentId;
    lastRows = baseline.map(row => rows.get(row.component.id) ?? row);
    return lastRows;
  };
  return { baseline: new Map(baseline.map(({ component }) => [component.id, component])), localPose, sample };
}
