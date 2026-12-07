import type { AnimationEasing } from './animation-easing';
import type { AnimationKeyframe, VisualObject } from './model';

export type KeyframeEdit = { kind: 'easing'; easing: AnimationEasing } | { kind: 'duplicate' } | { kind: 'delete' };
export type CurveEdit = KeyframeEdit | { kind: 'move'; index: number };
export type CurveFrames = NonNullable<NonNullable<VisualObject['curves']>['x']>;

export function movedFrameLast<T>(frames: T[], edit: CurveEdit) {
  return edit.kind === 'move' ? [...frames.filter((_, index) => index !== edit.index), frames[edit.index]] : frames;
}

export function keyframeCopyTime(times: readonly number[], index: number, maxTime = Infinity, step = .1): number | undefined {
  const at = times[index];
  if (!Number.isFinite(at) || at < 0 || !(at <= maxTime) || !(step > 0) || !Number.isFinite(step)) return;
  const later = times.filter(time => time > at), earlier = times.filter(time => time < at);
  const right = Math.min(maxTime, ...later), left = Math.max(0, ...earlier);
  const fit = (bound: number) => {
    const distance = bound - at;
    const offset = Math.min(Math.abs(distance) / (times.includes(bound) ? 2 : 1), step);
    const candidate = at + Math.sign(distance) * offset;
    const midpoint = at + distance / 2;
    return [candidate, midpoint].find(value => Number.isFinite(value) && value !== at && value >= 0 && value <= maxTime && !times.includes(value));
  };
  return fit(right) ?? fit(left);
}

export function editCurveKeyframe(frames: CurveFrames, index: number, operation: KeyframeEdit, maxTime = Infinity, step = .1) {
  const frame = frames[index];
  if (!frame) return;
  if (operation.kind === 'easing') return { frames: frames.map((item, offset) => offset === index ? { ...item, easing: operation.easing } : item), focusAt: frame.at };
  if (operation.kind === 'delete') return { frames: frames.filter((_, offset) => offset !== index), focusAt: (frames[index + 1] ?? frames[index - 1])?.at };
  const at = frames.length < 64 ? keyframeCopyTime(frames.map(item => item.at), index, maxTime, step) : undefined;
  if (at === undefined) return;
  return { frames: [...frames, { ...frame, at }].sort((left, right) => left.at - right.at), focusAt: at };
}

export function poseKeyframeTimes(frames: readonly AnimationKeyframe[]) {
  let at = 0;
  return frames.map(frame => at += frame.duration);
}

export function editPoseKeyframe(frames: AnimationKeyframe[], index: number, operation: KeyframeEdit, maxTime = Infinity) {
  const frame = frames[index];
  if (!frame) return;
  const times = poseKeyframeTimes(frames), next = [...frames];
  if (operation.kind === 'easing') next[index] = { ...frame, easing: operation.easing };
  else if (operation.kind === 'delete') {
    if (next.length <= 1) return;
    next.splice(index, 1);
    if (next[index]) next[index] = { ...next[index], duration: next[index].duration + frame.duration };
    return { frames: next, focusAt: times[index + 1] ?? times[index - 1] };
  } else {
    const at = frames.length < 32 ? keyframeCopyTime(times, index, maxTime) : undefined;
    if (at === undefined) return;
    const later = times.findIndex(time => time > at), insert = later < 0 ? frames.length : later;
    const duration = at - (times[insert - 1] ?? 0);
    if (next[insert]) next[insert] = { ...next[insert], duration: Math.max(0, next[insert].duration - duration) };
    next.splice(insert, 0, { ...frame, duration });
    return { frames: next, focusAt: at };
  }
  return { frames: next, focusAt: times[index] };
}
