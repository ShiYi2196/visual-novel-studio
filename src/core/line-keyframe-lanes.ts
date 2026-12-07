import { actorCurveProperties } from './actor-animation';
import { resolveActorClip } from './actor-motion';
import { lineActorLabels } from './line-actor-keys';
import { lineCueDuration } from './line-performance';
import type { LinePerformanceCue, Project } from './model';
import { editPoseKeyframe, poseKeyframeTimes, type CurveEdit, type CurveFrames } from './timeline-keyframe-edit';
import { visualCurveFields, type VisualCurveProperty } from './visual-object';

export interface LineKeyframeLane {
  key: string;
  label: string;
  kind: 'motion' | 'curve' | 'pose';
  property: VisualCurveProperty | 'zoom';
  frames: CurveFrames;
  duration: number;
  readOnly: boolean;
}

export function lineCueKeyframeLanes(project: Project, cue: LinePerformanceCue): LineKeyframeLane[] {
  const action = cue.action;
  if (action.kind === 'playActorMotion') {
    let motion: ReturnType<typeof resolveActorClip>;
    try { motion = resolveActorClip(project, action); } catch { return []; }
    return actorCurveProperties.flatMap(property => motion.curves[property]?.length ? [{
      key: property, label: lineActorLabels[property], kind: 'motion' as const, property,
      frames: motion.curves[property]!.map(frame => ({ ...frame, at: frame.at * motion.duration })),
      duration: motion.duration, readOnly: action.motion.source === 'preset',
    }] : []);
  }
  if (action.kind !== 'visual' && action.kind !== 'animate' && action.kind !== 'camera') return [];
  const duration = lineCueDuration(project, action);
  const lanes: LineKeyframeLane[] = Object.entries(action.curves ?? {}).flatMap(([key, frames]) => frames?.length ? [{
    key, label: key === 'zoom' ? '镜头缩放' : visualCurveFields[key as VisualCurveProperty][0].replace(/ [%度]$/u, ''), kind: 'curve' as const, property: key as LineKeyframeLane['property'],
    frames, duration, readOnly: false,
  }] : []);
  if (action.kind !== 'camera' && action.keyframes.length > 1) {
    const times = poseKeyframeTimes(action.keyframes);
    lanes.push({ key: 'pose', label: '变换', kind: 'pose', property: 'x', frames: action.keyframes.map((frame, index) => ({ at: times[index], value: frame.x, easing: frame.easing })), duration, readOnly: false });
  }
  return lanes;
}

export function editLineObjectFrames(cue: LinePerformanceCue, lane: LineKeyframeLane, frames: CurveFrames, operation: CurveEdit, index: number): boolean {
  const action = cue.action;
  if (lane.readOnly || action.kind !== 'visual' && action.kind !== 'animate' && action.kind !== 'camera') return false;
  if (lane.kind === 'curve') {
    if (!Object.hasOwn(action.curves ?? {}, lane.property)) return false;
    if (frames.some(frame => !Number.isFinite(frame.at) || frame.at < 0) || new Set(frames.map(frame => frame.at)).size !== frames.length) return false;
    const curves = { ...action.curves };
    if (frames.length) Object.assign(curves, { [lane.property]: [...frames].sort((left, right) => left.at - right.at) });
    else delete curves[lane.property as keyof typeof curves];
    action.curves = curves;
    return true;
  }
  if (lane.kind !== 'pose' || action.kind === 'camera') return false;
  if (operation.kind !== 'move') {
    const result = editPoseKeyframe(action.keyframes, index, operation, lane.duration);
    if (!result) return false;
    action.keyframes = result.frames;
    return true;
  }
  const times = poseKeyframeTimes(action.keyframes), at = frames[index]?.at;
  if (!Number.isFinite(at) || at < (times[index - 1] ?? 0) || at >= (times[index + 1] ?? Infinity) || at > lane.duration) return false;
  action.keyframes = action.keyframes.map((frame, offset) => offset === index ? { ...frame, duration: at - (times[index - 1] ?? 0) }
    : offset === index + 1 ? { ...frame, duration: times[index + 1] - at } : frame);
  return true;
}
