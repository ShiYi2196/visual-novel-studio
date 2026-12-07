import { actorKey, type ActorReference } from './actor-instance';
import { recordActorMotionPose, type ActorMotionPose, type PlayActorMotion } from './actor-motion';
import { addLineTrack, lineCueTime, putLineCue } from './line-performance';
import type { LinePerformance, LinePerformanceCue } from './model';

export type LineActorProperty = keyof ActorMotionPose;
export type LineActorPatch = Partial<ActorMotionPose>;
export type LineInlineMotion = Extract<PlayActorMotion['motion'], {source: 'inline'}>;
export const lineActorLabels = { x: '横向位置', y: '纵向位置', scale: '缩放', rotation: '旋转', opacity: '不透明度' } as const;

export function lineActorClipAt(sheet: LinePerformance, actor: ActorReference, time: number, preferred?: string) {
  const matches = sheet.cues.filter(cue => cue.action.kind === 'playActorMotion' && cue.action.motion.source === 'inline' && actorKey(cue.action) === actorKey(actor) && cue.at <= time + .000001);
  return matches.find(cue => cue.id === preferred) ?? matches.filter(cue => cue.action.kind === 'playActorMotion' && cue.action.motion.source === 'inline' && cue.at + cue.action.motion.duration >= time - .000001).at(-1);
}

export function putLineActorKeys(sheet: LinePerformance, actor: ActorReference, name: string, localSeconds: number, base: ActorMotionPose, values: LineActorPatch, mode: 'add' | 'fixed', preferred?: string, amountMultiplier = 1): LinePerformanceCue | undefined {
  const entries = Object.entries(values) as [LineActorProperty, number][];
  if (!entries.length || !Number.isFinite(localSeconds) || localSeconds < 0 || entries.some(([, value]) => !Number.isFinite(value))) return;
  const time = lineCueTime(localSeconds);
  let cue = lineActorClipAt(sheet, actor, time, preferred);
  if (!cue) {
    const track = sheet.tracks.find(item => item.kind === 'actor' && item.characterId && actorKey({ characterId: item.characterId, instanceId: item.instanceId }) === actorKey(actor)) ?? addLineTrack(sheet, 'actor', { ...actor, name });
    cue = putLineCue(sheet, track.id, time, { kind: 'playActorMotion', ...actor, wait: false, motion: { source: 'inline', duration: 0, curves: {} } });
  }
  if (cue.action.kind !== 'playActorMotion' || cue.action.motion.source !== 'inline') return;
  const motion = cue.action.motion, seconds = lineCueTime(time - cue.at), duration = Math.max(seconds, motion.duration);
  if (duration !== motion.duration) for (const frames of Object.values(motion.curves)) for (const frame of frames ?? []) frame.at *= motion.duration / duration;
  motion.duration = duration;
  const at = duration ? seconds / duration : 0;
  const amount = (motion.amount ?? 1) * amountMultiplier;
  if (!Number.isFinite(amount)) throw new Error('动画幅度需要是有限数字。');
  if (amount === 0 && mode === 'add') throw new Error('此片段或整段动画的幅度为 0。请先改幅度或使用固定帧。');
  for (const [property] of entries) { const frames = motion.curves[property]; if (frames && frames.length >= 64 && !frames.some(frame => Math.abs(frame.at-at)<1e-7)) throw new Error('单条角色属性轨最多 64 个关键帧。'); }
  motion.curves = recordActorMotionPose(motion.curves, at, base, values, mode, amount);
  return cue;
}
