import { z } from 'zod';
import { animationEasingIds } from './animation-easing';

export const uiAnimationPresetProperties = ['opacity', 'scaleX', 'scaleY', 'x', 'y', 'layoutRotation'] as const;
export const builtinUiAnimationPresetIds = ['builtin_fade_in', 'builtin_fade_out', 'builtin_scale_in', 'builtin_scale_out', 'builtin_slide_up', 'builtin_slide_down', 'builtin_shake'] as const;
export const isBuiltinUiAnimationPresetId = (id: string): boolean => (builtinUiAnimationPresetIds as readonly string[]).includes(id);

export const uiAnimationPresetKeySchema = z.strictObject({
  time: z.number().finite().nonnegative(), value: z.number().finite(), easing: z.enum(animationEasingIds),
});
export const uiAnimationPresetTrackSchema = z.strictObject({
  property: z.enum(uiAnimationPresetProperties), keys: z.array(uiAnimationPresetKeySchema).min(1).max(1024),
});
export const uiAnimationPresetSchema = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/).refine(id => id !== 'constructor' && id !== 'prototype', '预设标识无效。'), name: z.string().trim().min(1).max(120),
  duration: z.number().finite().nonnegative(), tracks: z.array(uiAnimationPresetTrackSchema).min(1).max(uiAnimationPresetProperties.length),
}).superRefine((preset, context) => {
  const properties = new Set<string>();
  preset.tracks.forEach((track, trackIndex) => {
    if (properties.has(track.property)) context.addIssue({ code: 'custom', path: ['tracks', trackIndex, 'property'], message: '同一属性只能有一条预设轨道。' });
    properties.add(track.property);
    track.keys.forEach((key, index) => {
      if (key.time > preset.duration || index > 0 && key.time <= track.keys[index - 1].time) context.addIssue({ code: 'custom', path: ['tracks', trackIndex, 'keys', index, 'time'], message: '关键帧必须按时间递增且不能超出预设时长。' });
      if (track.property === 'opacity' && (key.value < 0 || key.value > 1)) context.addIssue({ code: 'custom', path: ['tracks', trackIndex, 'keys', index, 'value'], message: '不透明度系数必须在 0～1 之间。' });
    });
  });
});
export const customUiAnimationPresetSchema = uiAnimationPresetSchema.refine(preset => !preset.id.startsWith('builtin_'), { path: ['id'], message: '官方动画预设标识不能用于作者预设。' });
export const uiAnimationPresetLibrarySchema = z.array(customUiAnimationPresetSchema).max(256).superRefine((presets, context) => {
  const ids = new Set<string>();
  presets.forEach(({ id }, index) => {
    if (ids.has(id)) context.addIssue({ code: 'custom', path: [index, 'id'], message: '动画预设标识重复。' });
    ids.add(id);
  });
});

export type UiAnimationPreset = z.infer<typeof uiAnimationPresetSchema>;
export type UiAnimationPresetTrack = z.infer<typeof uiAnimationPresetTrackSchema>;
export type UiAnimationPresetKey = z.infer<typeof uiAnimationPresetKeySchema>;
export type UiAnimationPresetProperty = UiAnimationPresetTrack['property'];
