import type { LinePerformanceCue, VisualObject } from './model';
import { visualPose } from './visual-object';

export const lineVisualLabels = { x: '横向位置', y: '纵向位置', scale: '缩放', scaleX: '横向缩放', scaleY: '纵向缩放', rotation: '旋转', opacity: '不透明度' } as const;
export type LineVisualProperty = keyof typeof lineVisualLabels;
export type LineVisualPatch = Partial<Record<LineVisualProperty, number>>;

export function recordLineVisualPose(object: VisualObject, seconds: number, patch: LineVisualPatch): VisualObject {
  if (!Number.isFinite(seconds) || seconds < 0) throw new Error('请将播放头移到图片片段内。');
  if (object.duration > 0 && seconds > object.duration + 1e-7) throw new Error('播放头已超出图片片段，请先延长片段。');
  const curves = { ...object.curves }, initial = visualPose(object, 0);
  for (const property of Object.keys(lineVisualLabels) as LineVisualProperty[]) {
    const value = patch[property];
    if (value === undefined) continue;
    if (!Number.isFinite(value)) throw new Error('关键帧数值需要是有限数字。');
    const frames = [...curves[property] ?? []];
    const index = frames.findIndex(frame => Math.abs(frame.at - seconds) < 1e-7);
    if (index < 0 && frames.length >= 64) throw new Error('每条图片属性轨最多 64 个关键帧。');
    const frame = { at: seconds, value: property === 'opacity' ? Math.max(0, Math.min(1, value)) : value, mode: 'fixed' as const, easing: frames[index]?.easing ?? 'linear' as const };
    if (index >= 0) frames[index] = frame;
    else {
      if (!frames.length && seconds > 0) frames.push({ at: 0, value: initial[property] ?? 1, mode: 'fixed', easing: 'linear' });
      frames.push(frame);
    }
    curves[property] = frames.sort((left, right) => left.at - right.at);
  }
  return { ...object, curves };
}

export function lineVisualCueAt(cues: readonly LinePerformanceCue[], seconds: number, preferred?: string) {
  const available = cues.filter(cue => cue.action.kind === 'visual' && cue.at <= seconds && (cue.action.duration <= 0 || seconds <= cue.at + cue.action.duration));
  return available.find(cue => cue.id === preferred) ?? available.at(-1);
}
