import { z } from 'zod';
import { componentIdentitySchema } from './component-v2-schema';
import { uiScriptBehaviorSchema } from './behavior-script-schema';
import { playerPreferenceKeys } from './preferences';

export const gameRuntimeResourceId = 'game_runtime';
export const gameRuntimeResourceName = '游戏运行时常驻对象';
export const gameRuntimeBuiltinTypes = ['audioSettings', 'windowSettings', 'dialogueSettings', 'characterVolume', 'characterVolumeList'] as const;
export const gameRuntimeAuthoringBuiltinTypes = ['audioSettings', 'windowSettings', 'dialogueSettings', 'characterVolumeList'] as const;
export type GameRuntimeBuiltinType = typeof gameRuntimeBuiltinTypes[number];
export const gameRuntimeBuiltinNames: Record<GameRuntimeBuiltinType, string> = {
  audioSettings: '音频设置', windowSettings: '窗口设置', dialogueSettings: '对白播放设置', characterVolume: '角色音量', characterVolumeList: '角色音量管理',
};
export const gameRuntimeBindingSchema = z.discriminatedUnion('source', [
  z.strictObject({ source: z.literal('constant'), value: z.union([z.number().finite(), z.boolean(), z.string().max(32768)]) }),
  z.strictObject({ source: z.literal('parameter'), parameterId: componentIdentitySchema, inheritPlayerValue: z.literal(true).optional() }),
]);
export const gameRuntimeVolumeEntrySchema = z.strictObject({
  id: componentIdentitySchema, characterId: componentIdentitySchema,
  enabled: z.boolean().optional(), binding: gameRuntimeBindingSchema.optional(),
});
export const gameRuntimeComponentSchema = z.strictObject({
  id: componentIdentitySchema, enabled: z.boolean().optional(),
  builtin: z.strictObject({
    type: z.enum(gameRuntimeBuiltinTypes), version: z.literal(1),
    fields: z.partialRecord(z.enum(playerPreferenceKeys), gameRuntimeBindingSchema),
    characterId: componentIdentitySchema.optional(),
    entries: z.array(gameRuntimeVolumeEntrySchema).max(4096).optional(),
  }).optional(),
  behavior: uiScriptBehaviorSchema.optional(),
}).superRefine((component, context) => {
  if (!!component.builtin === !!component.behavior) context.addIssue({ code: 'custom', message: '选择一种组件实现。' });
  if (component.behavior && (component.behavior.builtin || component.behavior.id !== component.id)) context.addIssue({ code: 'custom', path: ['behavior'], message: '自定义组件挂载标识必须一致，且不能冒充内置组件。' });
  if (component.builtin?.type === 'characterVolumeList') {
    const entries = component.builtin.entries;
    if (!entries || component.builtin.characterId || Object.keys(component.builtin.fields).length) context.addIssue({ code: 'custom', path: ['builtin'], message: '角色音量管理使用角色列表配置。' });
    if (entries && new Set(entries.map(entry => entry.id)).size !== entries.length) context.addIssue({ code: 'custom', path: ['builtin', 'entries'], message: '角色音量列表条目标识不能重复。' });
  } else if (component.builtin?.entries !== undefined) context.addIssue({ code: 'custom', path: ['builtin', 'entries'], message: '只有角色音量管理组件使用角色列表。' });
});
export const gameRuntimeObjectSchema = z.strictObject({
  id: componentIdentitySchema, name: z.string().trim().min(1).max(120), enabled: z.boolean().optional(),
  uiObjectId: componentIdentitySchema.optional(),
  components: z.array(gameRuntimeComponentSchema).max(32),
});
export const gameRuntimeSchema = z.strictObject({
  version: z.literal(1), id: z.literal(gameRuntimeResourceId), name: z.string().trim().min(1).max(120),
  pageId: componentIdentitySchema.optional(),
  objects: z.array(gameRuntimeObjectSchema).max(128),
}).superRefine((resource, context) => {
  const identities = resource.objects.flatMap(object => [object.id, ...object.components.map(component => component.id)]);
  if (new Set(identities).size !== identities.length) context.addIssue({ code: 'custom', path: ['objects'], message: '常驻对象和组件不能使用重复标识。' });
  const roots = resource.objects.flatMap(object => object.uiObjectId ? [object.uiObjectId] : []);
  if (roots.length && !resource.pageId) context.addIssue({ code: 'custom', path: ['pageId'], message: '挂载可视对象需要常驻画布。' });
  if (new Set(roots).size !== roots.length) context.addIssue({ code: 'custom', path: ['objects'], message: '一个可视对象只能关联到一个常驻对象。' });
});
export type GameRuntime = z.infer<typeof gameRuntimeSchema>;
export const gameRuntimeDisplayName = (resource?: Pick<GameRuntime, 'name'>) => !resource || resource.name === '游戏运行' ? gameRuntimeResourceName : resource.name;
export type GameRuntimeObject = z.infer<typeof gameRuntimeObjectSchema>;
export type GameRuntimeComponent = z.infer<typeof gameRuntimeComponentSchema>;
export type GameRuntimeBinding = z.infer<typeof gameRuntimeBindingSchema>;
