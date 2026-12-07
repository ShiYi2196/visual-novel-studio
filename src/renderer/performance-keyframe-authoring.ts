import type { BlueprintGraph, BlueprintNode, Project, StageAction } from '../core/model';
import { rawSavedBlueprintAction } from '../core/blueprint-authoring';
import { compositionObject, editCompositionEffects, setCompositionCurve } from '../core/composition-timeline';
import { nodeAfterOffsets, nodeMoveOffsets, setAfterOffsetCurve, setMoveOffsetCurve } from '../core/move-offsets';
import { actorCurveProperties } from '../core/actor-animation';
import { cameraCurveProperties } from '../core/camera-animation';
import { visualCurveFields, type VisualCurveProperty } from '../core/visual-object';
import { editCurveKeyframe, editPoseKeyframe, keyframeCopyTime, poseKeyframeTimes, type KeyframeEdit } from '../core/timeline-keyframe-edit';

type ActorProperty = typeof actorCurveProperties[number];
type Source = { kind: 'pose' } | { kind: 'curve'; property: VisualCurveProperty } | { kind: 'camera'; property: typeof cameraCurveProperties[number] } | { kind: 'entrance' | 'after'; property: ActorProperty };
export interface PerformanceKey { source: Source; index: number; label: string; easing: string; canDuplicate: boolean; canDelete: boolean }
const offsetLabels = { x: '横向偏移', y: '纵向偏移', scale: '缩放偏移', rotation: '旋转偏移', opacity: '不透明度偏移' };

export function performanceKeyframeGroups(action: StageAction, entranceDuration = 0) {
  const groups = new Map<number, PerformanceKey[]>();
  const add = (source: Source, label: string, frames: { easing: string }[], times: number[], maxTime: number, start = 0, scale = 1) => {
    frames.forEach((frame, index) => {
      if (!Number.isFinite(times[index]) || times[index] > maxTime) return;
      const at = start + times[index] * scale, entries = groups.get(at) ?? [];
      entries.push({ source, index, easing: frame.easing, label: `${label} · 帧 ${index + 1}`, canDelete: source.kind !== 'pose' || frames.length > 1,
        get canDuplicate() { return frames.length < (source.kind === 'pose' ? 32 : 64) && keyframeCopyTime(times, index, maxTime, .1 / scale) !== undefined; } });
      groups.set(at, entries);
    });
  };
  if (action.kind === 'visual' || action.kind === 'animate') {
    const maxTime = action.kind === 'visual' ? action.duration : Infinity;
    if (action.kind === 'animate' || action.keyframes.length > 1 || action.keyframes[0].duration > 0) add({ kind: 'pose' }, action.kind === 'visual' ? '对象整帧' : '角色整帧', action.keyframes, poseKeyframeTimes(action.keyframes), maxTime);
    for (const [key, frames] of Object.entries(action.curves ?? {})) {
      const property = key as VisualCurveProperty;
      add({ kind: 'curve', property }, visualCurveFields[property][0], frames, frames.map(frame => frame.at), maxTime);
    }
  } else if (action.kind === 'camera') {
    for (const property of cameraCurveProperties) {
      const frames = action.curves?.[property];
      if (frames?.length) add({ kind: 'camera', property }, `镜头${property === 'zoom' ? '缩放' : visualCurveFields[property][0]}`, frames, frames.map(frame => frame.at), Infinity);
    }
  } else if (action.kind === 'show') {
    for (const property of actorCurveProperties) {
      const entrance = action.moveOffsets?.[property], after = action.afterOffsets?.[property];
      if (entrance?.length && entranceDuration > 0) add({ kind: 'entrance', property }, '入场' + offsetLabels[property], entrance, entrance.map(frame => frame.at), 1, 0, entranceDuration);
      if (after?.length) add({ kind: 'after', property }, '入场后' + offsetLabels[property], after, after.map(frame => frame.at), Infinity, entranceDuration);
    }
  }
  return [...groups].sort(([left], [right]) => left - right);
}

export function editPerformanceKey(project: Project, graph: BlueprintGraph, node: BlueprintNode, key: PerformanceKey, operation: KeyframeEdit, entranceDuration: number) {
  const { source, index } = key;
  if (source.kind === 'entrance' || source.kind === 'after') {
    const entrance = source.kind === 'entrance', frames = (entrance ? nodeMoveOffsets(node) : nodeAfterOffsets(node))?.[source.property];
    const result = frames && (!entrance || entranceDuration > 0) ? editCurveKeyframe(frames, index, operation, entrance ? 1 : Infinity, entrance ? .1 / entranceDuration : .1) : undefined;
    if (!result) throw new Error('此偏移关键帧不可编辑。');
    (entrance ? setMoveOffsetCurve : setAfterOffsetCurve)(node, source.property, result.frames);
    return result.focusAt === undefined ? undefined : entrance ? result.focusAt * entranceDuration : entranceDuration + result.focusAt;
  }
  const raw = rawSavedBlueprintAction(node);
  if (source.kind === 'camera') {
    const frames = raw?.kind === 'camera' ? raw.curves?.[source.property] : undefined;
    const result = frames && editCurveKeyframe(frames, index, operation);
    if (!result || raw?.kind !== 'camera') throw new Error('此镜头关键帧不可编辑。');
    const curves = { ...raw.curves, [source.property]: result.frames.length ? result.frames : undefined };
    node.properties.action = JSON.stringify({ ...raw, curves: Object.values(curves).some(Boolean) ? curves : undefined });
    return result.focusAt;
  }
  if (raw?.kind !== 'visual' && raw?.kind !== 'animate') throw new Error('请在关键帧所属的原始片段中编辑。');
  const view = raw.kind === 'visual' ? compositionObject(project, graph, node.id, raw.instanceId) : undefined;
  const action = view?.action ?? raw, maxTime = view?.action.duration ?? Infinity;
  if (source.kind === 'pose') {
    const result = editPoseKeyframe(action.keyframes, index, operation, maxTime);
    if (!result) throw new Error('此整帧不可编辑。');
    if (view) editCompositionEffects(project, graph, node.id, view.object.instanceId, { ...view.action, keyframes: result.frames });
    else node.properties.action = JSON.stringify({ ...raw, keyframes: result.frames });
    return result.focusAt;
  }
  if (source.kind !== 'curve') throw new Error('无法识别关键帧来源。');
  const frames = view ? view.action.curves?.[source.property] : raw.kind === 'animate' ? raw.curves?.[source.property as ActorProperty] : undefined;
  const result = frames && editCurveKeyframe(frames, index, operation, maxTime);
  if (!result) throw new Error('此属性关键帧不可编辑。');
  if (view) setCompositionCurve(project, graph, node.id, view.object.instanceId, source.property, result.frames);
  else {
    const curves = { ...raw.curves, [source.property]: result.frames.length ? result.frames : undefined };
    node.properties.action = JSON.stringify({ ...raw, curves: Object.values(curves).some(Boolean) ? curves : undefined });
  }
  return result.focusAt;
}
