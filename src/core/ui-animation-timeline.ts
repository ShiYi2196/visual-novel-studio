import { makeId, type UiAnimationKey, type UiAnimationTrack } from './model';
import { uiAnimationValue, validUiAnimation, type UiAnimationEasing } from './ui-animation';
import { keyframeCopyTime } from './timeline-keyframe-edit';
import { sampleUiAnimationTrack } from './ui-animation-clips';
import { addUiPresetKey } from './ui-animation-preset-authoring';
import type { UiAnimationPreset, UiAnimationPresetProperty } from './ui-animation-presets';

export interface UiMotionKey { time: number; value: number; easing: UiAnimationEasing }
export function animationEditTime(time: number, duration: number, keys?: readonly UiMotionKey[]) {
  if (!Number.isFinite(time) || !Number.isFinite(duration) || duration < 0) return NaN;
  if (time <= 0) return 0;
  if (time >= duration) return duration;
  return keys?.some(key => key.time === time) ? time : Math.min(duration, Math.round(time * 1000) / 1000);
}

export function editUiMotionKey<Key extends UiMotionKey>(keys: Key[], key: Key | undefined, patch: Partial<UiMotionKey>, duration: number) {
  if (!key || !keys.includes(key)) throw new Error('所选关键帧已不存在。');
  const at = patch.time ?? key.time;
  if (!Number.isFinite(at) || at < 0 || at > duration || keys.some(other => other !== key && other.time === at)) throw new Error('同一轨道不能在同一时间有多个关键帧，时间必须在动画范围内。');
  if (patch.value !== undefined && !Number.isFinite(patch.value)) throw new Error('关键帧必须是有限数值。');
  Object.assign(key, patch); keys.sort((before, after) => before.time - after.time);
  return key;
}

export function duplicateUiMotionKey<Key extends UiMotionKey>(keys: Key[], index: number, duration: number) {
  const key = keys[index], at = key && keys.length < 1024 ? keyframeCopyTime(keys.map(item => item.time), index, duration) : undefined;
  if (!key || at === undefined) throw new Error('当前轨道无法复制此关键帧。');
  const copy = { ...key, time: at, ...('id' in key ? { id: makeId('ui_key') } : {}) };
  keys.push(copy); keys.sort((before, after) => before.time - after.time); return copy;
}

export function recordUiPageKey(track: UiAnimationTrack, time: number, duration: number, initial: number, value?: number): UiAnimationKey {
  const at = animationEditTime(time, duration, track.keys), existing = track.keys.find(key => key.time === at);
  if (!Number.isFinite(at) || value !== undefined && !validUiAnimation(track.property, value, at, 'linear')) throw new Error('当前时间或属性值超出有效范围。');
  if (existing) { if (value !== undefined) editUiMotionKey(track.keys, existing, { value }, duration); return existing; }
  if (track.keys.length >= 1024) throw new Error('轨道已达 1024 帧上限。');
  const key = { id: makeId('ui_key'), time: at, value: value ?? sampleUiAnimationTrack(track, at, initial), easing: 'linear' as const };
  track.keys.push(key); track.keys.sort((before, after) => before.time - after.time); return key;
}

export function recordUiPresetKey(preset: UiAnimationPreset, property: UiAnimationPresetProperty, time: number, value?: number) {
  const track = preset.tracks.find(item => item.property === property), at = animationEditTime(time, preset.duration, track?.keys);
  if (!track || !Number.isFinite(at) || value !== undefined && (!Number.isFinite(value) || property === 'opacity' && (value < 0 || value > 1))) throw new Error('轨道、关键帧时间或属性值无效。');
  const existing = track.keys.find(key => key.time === at);
  if (!existing && !addUiPresetKey(preset, property, at)) throw new Error('当前轨道无法增加关键帧。');
  const key = existing ?? track.keys.find(item => item.time === at)!;
  if (value !== undefined) key.value = value;
  return key;
}

export function prepareUiMotionSampler(keys: readonly UiMotionKey[], initial: number) {
  const ordered = [...keys].sort((before, after) => before.time - after.time);
  return (time: number) => {
    let low = 0, high = ordered.length;
    while (low < high) { const middle = low + Math.floor((high - low) / 2); if (ordered[middle].time <= time) low = middle + 1; else high = middle; }
    const previous = ordered[low - 1], next = ordered[low];
    if (!next) return previous?.value ?? initial;
    const start = previous?.time ?? 0;
    return uiAnimationValue(previous?.value ?? initial, next.value, (time - start) / (next.time - start), next.easing);
  };
}
