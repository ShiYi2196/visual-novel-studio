import { z } from 'zod';

export const editorPageIdSchema = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/).refine(value => !['constructor', 'prototype'].includes(value));
export const editorPageLimit = 128;
const unique = (ids: readonly string[]) => new Set(ids).size === ids.length;

export const editorPageSchema = z.strictObject({
  id: editorPageIdSchema,
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(1000).optional(),
  kind: z.literal('gamePresets'),
  presetIds: z.array(editorPageIdSchema).min(1).max(editorPageLimit).refine(unique, '不能重复选择同一个玩法预设。'),
});
export const editorPageLibrarySchema = z.array(editorPageSchema).max(editorPageLimit).refine(pages => unique(pages.map(page => page.id)), '编辑页标识不能重复。');
export type EditorPage = z.infer<typeof editorPageSchema>;
