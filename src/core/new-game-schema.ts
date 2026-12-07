import { z } from 'zod';
import { blueprintValueSchema } from './ui-transform-value';

const id = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);
export const storyEntryTargetSchema = z.strictObject({ kind: z.enum(['chapter', 'scene', 'passage']), id });
export type StoryEntryTarget = z.infer<typeof storyEntryTargetSchema>;
export const storyEntryTransitionSchema = z.strictObject({ mode: z.enum(['none', 'dissolve', 'fade']), duration: z.number().finite().nonnegative().max(3600).default(.5), color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#000000') });
export type StoryEntryTransition = z.infer<typeof storyEntryTransitionSchema>;
export const newGameOptionsSchema = z.strictObject({
  resetParameters: z.boolean().optional(),
  graphId: id.optional(),
  inputs: z.record(z.string(), blueprintValueSchema).optional(),
  target: storyEntryTargetSchema.optional(),
  transition: storyEntryTransitionSchema.optional(),
});
export type NewGameOptions = z.infer<typeof newGameOptionsSchema>;
