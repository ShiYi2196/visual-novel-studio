import { z } from 'zod';
import { uiControllerSlotSourceSchema } from './ui-controller-schema';
import { builtinComponentSchema, componentCapabilitiesSchema, componentEventSchema, componentEventTypes, componentFieldSchema, componentListItemSchema, componentListItemTypes, componentMessageSchema, componentStateSchema, componentValueSchema } from './component-v2-schema';

const identity = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);
export const uiComponentKinds = ['text', 'button', 'image', 'video', 'spine', 'panel', 'progress', 'choiceList', 'saveSlots', 'preference', 'preferenceChoice', 'pauseMenu', 'historyList', 'galleryGrid', 'musicTrackList', 'voiceCollection', 'chapterList', 'chapterTitle', 'messageBox', 'staffRoll', 'keyboard', 'flowchart', 'gameOver'] as const;
export const uiBehaviorTargetKinds = [...uiComponentKinds, 'stageDisplay'] as const;
const definitionBase = {
  targets: z.record(identity, z.enum(uiBehaviorTargetKinds)).refine(fields => Object.keys(fields).length <= 128).optional(),
  routes: z.record(identity, uiControllerSlotSourceSchema).refine(fields => Object.keys(fields).length <= 128).optional(),
};
export const uiBehaviorDefinitionV2Schema = z.strictObject({
  ...definitionBase,
  version: z.literal(2),
  fields: z.record(identity, componentFieldSchema).refine(fields => Object.keys(fields).length <= 128).optional(),
  events: z.array(componentEventSchema).max(64).optional(),
  state: z.array(componentStateSchema).max(128).optional(),
  messages: z.array(componentMessageSchema).max(128).optional(),
  capabilities: componentCapabilitiesSchema.optional(),
});
export const uiBehaviorDefinitionSchema = uiBehaviorDefinitionV2Schema;
export const behaviorScriptSchema = z.object({ language: z.literal('vns-ts'), version: z.literal([1, 2]), source: z.string().max(32768) });
export const uiScriptInputSchema = z.discriminatedUnion('source', [
  z.object({ source: z.enum(['value', 'previous', 'self', 'message', 'count', 'elapsed', 'source', 'messageName']) }),
  z.object({ source: z.literal('constant'), value: componentValueSchema }),
  z.object({ source: z.literal('component'), componentId: identity }),
  z.object({ source: z.literal('parameter'), parameterId: identity }),
  z.object({ source: z.literal('asset'), assetId: identity }),
  z.object({ source: z.literal('object'), objectId: identity }),
  z.object({ source: z.literal('variable'), variableId: identity, access: z.enum(['read', 'readWrite']).optional() }),
  z.object({ source: z.literal('pageInput'), pageId: z.union([identity, z.string().regex(/^ui:[a-zA-Z]+$/)]), parameterId: identity }),
  z.object({ source: z.literal('list'), itemType: z.enum(componentListItemTypes), values: z.array(componentListItemSchema).max(1024), access: z.enum(['read', 'readWrite']).optional() }).superRefine((input, context) => {
    if (input.access !== undefined && input.itemType !== 'variable') context.addIssue({ code: 'custom', path: ['access'], message: '读写权限只用于作品变量引用列表。' });
    const reference = ['asset', 'variable', 'object', 'component'].includes(input.itemType);
    input.values.forEach((value, index) => {
      const matches = reference ? identity.safeParse(value).success : input.itemType === 'uiTransform' ? typeof value === 'object' && !Array.isArray(value) : typeof value === input.itemType;
      if (!matches) context.addIssue({ code: 'custom', path: ['values', index], message: '列表项与声明类型不一致。' });
    });
  }),
]);
export const uiScriptBehaviorSchema = z.object({
  id: identity, graphId: z.union([identity, z.literal('')]), event: z.enum(componentEventTypes),
  version: z.literal(2).optional(), builtin: builtinComponentSchema.optional(),
  eventSources: z.record(identity, identity).refine(sources => Object.keys(sources).length <= 64).optional(),
  enabled: z.boolean().optional(),
  definition: z.literal(true).optional(), name: z.string().trim().min(1).max(120).optional(), sourceId: identity.optional(),
  inputs: z.record(identity, uiScriptInputSchema),
}).superRefine((behavior, context) => {
  if (!behavior.graphId && !behavior.builtin) context.addIssue({ code: 'custom', path: ['graphId'], message: '自定义组件必须选择组件定义。' });
  if (!behavior.builtin && (!behavior.definition || behavior.version !== 2)) context.addIssue({ code: 'custom', path: ['version'], message: '自定义组件必须使用当前组件定义和实例格式，请重新添加组件。' });
  if (behavior.builtin && (behavior.graphId || behavior.definition || Object.keys(behavior.inputs).length)) context.addIssue({ code: 'custom', path: ['builtin'], message: '内置组件的字段必须保存在描述中，不能同时引用自定义定义。' });
});
export type BehaviorScript = z.infer<typeof behaviorScriptSchema>;
export type UiScriptInput = z.infer<typeof uiScriptInputSchema>;
export type UiScriptBehavior = z.infer<typeof uiScriptBehaviorSchema>;
export type UiBehaviorDefinitionV2 = z.infer<typeof uiBehaviorDefinitionV2Schema>;
export type UiBehaviorDefinition = z.infer<typeof uiBehaviorDefinitionSchema>;
