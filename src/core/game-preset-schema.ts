import { z } from 'zod';
import { gamePresetLayoutSchema } from './game-preset-layout';
import { investigationSceneSchema } from './investigation-scene-schema';
import { editorPageIdSchema } from './editor-page-schema';

const id = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/).refine(value => !['constructor', 'prototype'].includes(value));
export const gamePresetInputSchema = z.record(id, z.union([z.string().max(32768), z.number(), z.boolean()])).refine(value => Object.keys(value).length <= 128);
export const gamePresetOutputSchema = z.record(id, id).refine(value => Object.keys(value).length <= 32);

export const gamePresetSchema = z.strictObject({
  id,
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(1000).optional(),
  pageId: id,
  editorPageId: editorPageIdSchema.optional(),
  inputs: gamePresetInputSchema.optional(),
  editorLayout: gamePresetLayoutSchema.optional(),
  scene: investigationSceneSchema.optional(),
});
export type GamePreset = z.infer<typeof gamePresetSchema>;
export type GamePresetInputs = z.infer<typeof gamePresetInputSchema>;
export type GamePresetOutputs = z.infer<typeof gamePresetOutputSchema>;
