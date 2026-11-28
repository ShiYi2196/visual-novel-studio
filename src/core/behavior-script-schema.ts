import { z } from 'zod';
import { uiControllerSlotSourceSchema } from './ui-controller-schema';

const identity = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);
const scalar = z.union([z.string().max(32768), z.number().finite(), z.boolean()]);
export const uiComponentKinds = ['text', 'button', 'image', 'video', 'spine', 'panel', 'progress', 'choiceList', 'saveSlots', 'preference', 'preferenceChoice', 'pauseMenu', 'historyList', 'galleryGrid', 'musicTrackList', 'voiceCollection', 'chapterList', 'chapterTitle', 'messageBox', 'staffRoll', 'keyboard', 'flowchart', 'gameOver'] as const;
export const uiBehaviorTargetKinds = [...uiComponentKinds, 'stageDisplay'] as const;
export const uiBehaviorDefinitionSchema = z.strictObject({
  version: z.literal(1),
  targets: z.record(identity, z.enum(uiBehaviorTargetKinds)).refine(fields => Object.keys(fields).length <= 128).optional(),
  routes: z.record(identity, uiControllerSlotSourceSchema).refine(fields => Object.keys(fields).length <= 128).optional(),
});
export const behaviorScriptSchema = z.object({ language: z.literal('vns-ts'), version: z.literal(1), source: z.string().max(32768) });
export const uiScriptInputSchema = z.discriminatedUnion('source', [
  z.object({ source: z.enum(['value', 'previous', 'self']) }),
  z.object({ source: z.literal('constant'), value: scalar }),
  z.object({ source: z.literal('component'), componentId: identity }),
  z.object({ source: z.literal('parameter'), parameterId: identity }),
]);
export const uiScriptBehaviorSchema = z.object({
  id: identity, graphId: identity, event: z.enum(['click', 'valueChanged', 'textCommitted', 'show']),
  enabled: z.boolean().optional(),
  definition: z.literal(true).optional(), name: z.string().trim().min(1).max(120).optional(), sourceId: identity.optional(),
  inputs: z.record(identity, uiScriptInputSchema),
});
export type BehaviorScript = z.infer<typeof behaviorScriptSchema>;
export type UiScriptInput = z.infer<typeof uiScriptInputSchema>;
export type UiScriptBehavior = z.infer<typeof uiScriptBehaviorSchema>;
