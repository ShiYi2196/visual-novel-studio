import { z } from 'zod';

export const audioMixerNames = { music: '音乐', sound: '音效', ambient: '环境音', voice: '语音' } as const;
export const audioSourceSchema = z.strictObject({
  version: z.literal(1),
  assetId: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/).optional(),
  mixer: z.enum(['music', 'sound', 'ambient', 'voice']).default('sound'),
  autoplay: z.boolean().default(false),
  loop: z.boolean().default(false),
  volume: z.number().finite().min(0).max(1).default(1),
  fadeIn: z.number().finite().nonnegative().default(0),
  fadeOut: z.number().finite().nonnegative().default(0),
  background: z.literal(true).optional(),
}).superRefine((source, context) => {
  if (source.background && source.mixer !== 'music') context.addIssue({ code: 'custom', path: ['mixer'], message: '默认背景音乐源使用音乐混音分组。' });
});
export type AudioSource = z.infer<typeof audioSourceSchema>;
export const audioSourceNodeTypes = ['playAudio', 'pauseAudio', 'stopAudio'] as const;
export type AudioSourceOperation = typeof audioSourceNodeTypes[number];
