import type { ActorMotionPose } from './actor-motion';
import type { LineActorProperty, LineInlineMotion } from './line-actor-keys';

type LaneFrames = NonNullable<LineInlineMotion['curves'][LineActorProperty]>;
export type LineFrameEdit = { kind: 'mode'; mode: 'add' | 'fixed' } | { kind: 'move' | 'duplicate'; seconds: number } | { kind: 'easing'; easing: LaneFrames[number]['easing'] } | { kind: 'delete' };

export function editLineMotionFrame(motion: LineInlineMotion, property: LineActorProperty, index: number, edit: LineFrameEdit, base?: ActorMotionPose, amountMultiplier = 1): LaneFrames | undefined {
  const frames = motion.curves[property], frame = frames?.[index];
  if (!frames || !frame) return;
  if (edit.kind === 'delete') return frames.filter((_, position) => position !== index);
  const changed = (patch: Partial<typeof frame>) => frames.map((item, position) => position === index ? { ...item, ...patch } : item);
  if (edit.kind === 'easing') return frame.easing === edit.easing ? undefined : changed({ easing: edit.easing });
  if (edit.kind === 'mode') {
    if (!base || (frame.mode ?? 'add') === edit.mode) return;
    const amount = (motion.amount ?? 1) * amountMultiplier, initial = base[property];
    const target = frame.mode === 'fixed' ? frame.value : initial + frame.value * amount;
    if (edit.mode === 'add' && amount === 0 && target !== initial) return;
    const value = edit.mode === 'fixed' ? target : amount === 0 ? 0 : (target - initial) / amount;
    return Number.isFinite(value) ? changed({ mode: edit.mode, value }) : undefined;
  }
  if (!(motion.duration > 0) || !Number.isFinite(edit.seconds)) return;
  const at = Math.min(1, Math.max(0, edit.seconds / motion.duration));
  if (frames.some((item, position) => (edit.kind === 'duplicate' || position !== index) && Math.abs(item.at - at) < 1e-7)) return;
  if (edit.kind === 'duplicate' && frames.length >= 64 || edit.kind === 'move' && frame.at === at) return;
  return (edit.kind === 'duplicate' ? [...frames, { ...frame, at }] : changed({ at })).sort((left, right) => left.at - right.at);
}
