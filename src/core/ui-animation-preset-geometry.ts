import type { UiComponent } from './model';
import { uiAnimationInitial } from './ui-animation-clips';
import { applyUiAnimationPresetValue, uiAnimationPresetNeutral, type UiAnimationPreset, type UiAnimationPresetProperty } from './ui-animation-presets';
import { applyUiPropertySnapshot } from './ui-properties';

export const presetGeometryProblem = '界面动画预设叠加后超过可计算的布局范围。请缩小位置、旋转或缩放。';
export type UiPresetSample = Partial<Record<UiAnimationPresetProperty, number>>;

export function finiteUiGeometry(value: unknown): boolean {
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(finiteUiGeometry);
  return value === null || typeof value !== 'object' || Object.values(value).every(finiteUiGeometry);
}

export function applyUiPresetSample(base: UiComponent, sample?: UiPresetSample): UiComponent {
  if (!sample) return base;
  const result = { ...base, style: { ...base.style }, layout: base.layout && { ...base.layout } };
  for (const property of Object.keys(sample) as UiAnimationPresetProperty[]) {
    const value = applyUiAnimationPresetValue(property, uiAnimationInitial(base, property), sample[property]!);
    if (!Number.isFinite(value)) throw new Error(presetGeometryProblem);
    applyUiPropertySnapshot(result, property, value);
  }
  return result;
}

export function uiAnimationPresetProbeTimes(preset: UiAnimationPreset): number[] {
  const times = new Set([0, preset.duration]);
  for (const track of preset.tracks) {
    let minimum = track.keys[0], maximum = minimum, previous: number = uiAnimationPresetNeutral(track.property);
    for (const key of track.keys) {
      if (key.time > 0 && !Number.isFinite(key.value - previous)) throw new Error(presetGeometryProblem);
      if (key.value < minimum.value) minimum = key;
      if (key.value > maximum.value) maximum = key;
      previous = key.value;
    }
    times.add(minimum.time); times.add(maximum.time);
  }
  return [...times];
}
