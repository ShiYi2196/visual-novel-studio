import type { UiTheme } from './model';
import { uiAnimationValue } from './ui-animation-easing';
import { builtinUiAnimationPresetIds, type UiAnimationPreset, type UiAnimationPresetKey, type UiAnimationPresetProperty, type UiAnimationPresetTrack } from './ui-animation-preset-schema';

export * from './ui-animation-preset-schema';

const track = (property: UiAnimationPresetProperty, frames: [time: number, value: number, easing?: UiAnimationPresetKey['easing']][]): UiAnimationPresetTrack => ({
  property, keys: frames.map(([time, value, easing = 'linear']) => ({ time, value, easing })),
});
const preset = (id: typeof builtinUiAnimationPresetIds[number], name: string, duration: number, tracks: UiAnimationPresetTrack[]): UiAnimationPreset => ({ id, name, duration, tracks });
export const builtinUiAnimationPresets: readonly UiAnimationPreset[] = Object.freeze([
  preset('builtin_fade_in', '淡入', .24, [track('opacity', [[0, 0], [.24, 1, 'easeout']])]),
  preset('builtin_fade_out', '淡出', .2, [track('opacity', [[0, 1], [.2, 0, 'easein']])]),
  preset('builtin_scale_in', '中心缩放弹出', .26, [track('scaleX', [[0, .84], [.17, 1.035, 'easeout'], [.26, 1, 'ease']]), track('scaleY', [[0, .84], [.17, 1.035, 'easeout'], [.26, 1, 'ease']]), track('opacity', [[0, 0], [.17, 1, 'easeout']])]),
  preset('builtin_scale_out', '中心缩放收起', .18, [track('scaleX', [[0, 1], [.18, .84, 'easein']]), track('scaleY', [[0, 1], [.18, .84, 'easein']]), track('opacity', [[0, 1], [.18, 0, 'easein']])]),
  preset('builtin_slide_up', '上浮滑入', .26, [track('y', [[0, .06], [.26, 0, 'easeout']]), track('opacity', [[0, 0], [.2, 1, 'easeout']])]),
  preset('builtin_slide_down', '下滑退出', .2, [track('y', [[0, 0], [.2, .06, 'easein']]), track('opacity', [[0, 1], [.2, 0, 'easein']])]),
  preset('builtin_shake', '轻抖提示', .34, [track('x', [[0, 0], [.05, -.014, 'easeout'], [.115, .012, 'ease'], [.18, -.009, 'ease'], [.25, .005, 'ease'], [.34, 0, 'easeout']])]),
]);
for (const entry of builtinUiAnimationPresets) {
  for (const curve of entry.tracks) { curve.keys.forEach(Object.freeze); Object.freeze(curve.keys); Object.freeze(curve); }
  Object.freeze(entry.tracks); Object.freeze(entry);
}
const official = new Map(builtinUiAnimationPresets.map(entry => [entry.id, entry]));
type PresetLibrary = Pick<UiTheme, 'animationPresets'>;
export const uiAnimationPresets = (theme: PresetLibrary): readonly UiAnimationPreset[] => [...builtinUiAnimationPresets, ...(theme.animationPresets ?? [])];
export const findUiAnimationPreset = (theme: PresetLibrary, id: string): UiAnimationPreset | undefined => official.get(id) ?? theme.animationPresets?.find(entry => entry.id === id);

export const uiAnimationPresetNeutral = (property: UiAnimationPresetProperty): 0 | 1 => property === 'scaleX' || property === 'scaleY' || property === 'opacity' ? 1 : 0;
export const applyUiAnimationPresetValue = (property: UiAnimationPresetProperty, base: number, relative: number): number => uiAnimationPresetNeutral(property) === 1 ? base * relative : base + relative;

export function sampleUiAnimationPreset(preset: UiAnimationPreset, time: number): Partial<Record<UiAnimationPresetProperty, number>> {
  const sampled: Partial<Record<UiAnimationPresetProperty, number>> = {};
  const position = Math.max(0, Math.min(preset.duration, time));
  for (const { property, keys } of preset.tracks) {
    let previousTime = 0, value: number = uiAnimationPresetNeutral(property);
    for (const key of keys) {
      if (position < key.time) {
        value = uiAnimationValue(value, key.value, (position - previousTime) / (key.time - previousTime), key.easing);
        break;
      }
      previousTime = key.time;
      value = key.value;
    }
    sampled[property] = value;
  }
  return sampled;
}

export function uiAnimationPresetPlaybackDuration(preset: Pick<UiAnimationPreset, 'duration'>, duration: unknown = -1, speed: unknown = 1): number {
  if (typeof duration !== 'number' || !Number.isFinite(duration) || duration < 0 && duration !== -1) throw new Error('预设播放时长必须为非负数，或 -1 表示沿用预设。');
  if (typeof speed !== 'number' || !Number.isFinite(speed) || speed <= 0) throw new Error('预设播放倍速必须为有限的正数。');
  const seconds = (duration === -1 ? preset.duration : duration) / speed;
  if (!Number.isFinite(seconds)) throw new Error('预设播放时长超出有效范围。');
  return seconds;
}
