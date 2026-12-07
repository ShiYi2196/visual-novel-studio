import type { AnimationKeyframe, BlueprintGraph, StageAction, VisualObject, VisualVariableMode, VisualCurveKeyframe } from './model';

export type VisualPoseProperty = 'x' | 'y' | 'scale' | 'scaleX' | 'scaleY' | 'rotation' | 'opacity';

export const visualVariableModes = {
  add: '叠加',
  fixed: '固定',
} as const satisfies Record<VisualVariableMode, string>;

export type VisualNumericValue = number;

/** A variable mode is deliberately separate from a blueprint link. The link
 * still owns the source value, while this field only describes how that value
 * participates in the authored track. */
export function resolveVisualVariableValue(authored: number, incoming: number, mode: VisualVariableMode) {
  return mode === 'add' ? authored + incoming : incoming;
}

export function visualVariableKey(path: readonly (string | number)[]) {
  let offset = 0;
  while (path[offset] === 'children') offset += 2;
  const local = path.slice(offset);
  if (local.length === 3 && local[0] === 'keyframes' && local[1] === 0 && typeof local[2] === 'string') return `pose_${local[2]}`;
  return local.join('/');
}

export function visualVariableFrameValue(base: number, frame: Pick<VisualCurveKeyframe, 'value' | 'mode'>) {
  return frame.mode === 'add' ? base + frame.value : frame.value;
}

/** Resolve a variable into a visual pose without mutating authored data. */
export function resolveVisualVariablePose(frames: readonly AnimationKeyframe[], property: VisualPoseProperty, incoming: number, mode: VisualVariableMode) {
  const result = frames.map(frame => ({ ...frame }));
  const authoredBase = Number(result[0]?.[property] ?? 1);
  const base = resolveVisualVariableValue(authoredBase, incoming, mode);
  for (const frame of result) frame[property] = mode === 'add' ? Number(frame[property] ?? 1) + incoming : base;
  return result;
}

export function isVisualVariableMode(value: unknown): value is VisualVariableMode {
  return value === 'add' || value === 'fixed';
}

/** Format-upgrade predicates intentionally inspect authored data only. */
export function visualVariableFormatUsedInVisualObject(object: VisualObject): boolean {
  if (Object.keys(object.variableModes ?? {}).length > 0) return true;
  if (Object.values(object.curves ?? {}).some(frames => frames?.some(frame => isVisualVariableMode(frame.mode)))) return true;
  return object.children?.some(visualVariableFormatUsedInVisualObject) ?? false;
}

export function visualVariableFormatUsedInAction(action: StageAction): boolean {
  return action.kind === 'visual' ? visualVariableFormatUsedInVisualObject(action) : action.kind === 'linePerformance' && action.cues.some(cue => visualVariableFormatUsedInAction(cue.action));
}

/** Includes serialized `savedAction` nodes without requiring callers to first
 * materialize a timeline action (which would lose the authored/linked shape). */
export function visualVariableFormatUsedInGraph(graph: BlueprintGraph): boolean {
  return graph.nodes.some(node => {
    if (node.type !== 'savedAction' || typeof node.properties.action !== 'string') return false;
    try { return visualVariableFormatUsedInAction(JSON.parse(node.properties.action) as StageAction); } catch { return false; }
  });
}

export const usesVisualVariableModes = visualVariableFormatUsedInVisualObject;

