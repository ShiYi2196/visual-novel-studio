import { z } from 'zod';
import { uiTransformSchema } from './ui-transform-value';
import { isManagedListType, managedListSchema, managedListTypes } from './ui-managed-list-schema';

export const componentIdentitySchema = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/).refine(value => value !== 'constructor' && value !== 'prototype', '此名称属于保留字段。');
const scalar = z.union([z.string().max(32768), z.number().finite(), z.boolean()]);
export const componentListItemSchema = z.union([scalar, uiTransformSchema]);
export const componentValueSchema = z.union([scalar, uiTransformSchema, z.array(componentListItemSchema).max(1024)]);
export const componentFieldTypes = ['string', 'number', 'boolean', 'enum', 'color', 'asset', 'variable', 'object', 'component', 'list', 'uiTransform'] as const;
export const componentListItemTypes = ['string', 'number', 'boolean', 'asset', 'variable', 'object', 'component', 'uiTransform'] as const;
export const componentEventTypes = ['show', 'hide', 'click', 'valueChanged', 'textCommitted', 'timer', 'message'] as const;
const name = z.string().trim().min(1).max(120);
const message = z.string().trim().min(1).max(120).regex(/^[\p{L}\p{N}_:.-]+$/u);
const targetKind = z.string().min(1).max(80);

export const componentFieldSchema = z.strictObject({
  type: z.enum(componentFieldTypes),
  description: z.string().max(2000).optional(), group: name.optional(),
  defaultValue: componentValueSchema.optional(),
  min: z.number().finite().optional(), max: z.number().finite().optional(), step: z.number().finite().positive().optional(),
  width: z.enum(['full', 'half', 'third']).optional(),
  visibleWhen: z.strictObject({ fieldId: componentIdentitySchema, equals: scalar }).optional(),
  options: z.array(z.strictObject({ value: z.string().max(200), label: name })).min(1).max(128).optional(),
  assetKind: z.enum(['image', 'audio', 'video', 'font', 'spine']).optional(),
  variableType: z.enum(['string', 'number', 'boolean', 'asset']).optional(),
  access: z.enum(['read', 'readWrite']).optional(), targetKind: targetKind.optional(),
  itemType: z.enum(componentListItemTypes).optional(), maxItems: z.number().int().min(0).max(1024).optional(),
}).superRefine((field, context) => {
  if (field.min !== undefined && field.max !== undefined && field.min > field.max) context.addIssue({ code: 'custom', path: ['max'], message: '最大值不能小于最小值。' });
  if (field.type === 'enum' && !field.options?.length) context.addIssue({ code: 'custom', path: ['options'], message: '选项字段至少需要一个选项。' });
  if (field.options && (field.type !== 'enum' || new Set(field.options.map(option => option.value)).size !== field.options.length)) context.addIssue({ code: 'custom', path: ['options'], message: '选项只能用于选项字段，且值不能重复。' });
  if (field.type === 'list' && !field.itemType) context.addIssue({ code: 'custom', path: ['itemType'], message: '列表字段必须声明每项的类型。' });
  if (field.type !== 'list' && (field.itemType !== undefined || field.maxItems !== undefined)) context.addIssue({ code: 'custom', path: ['itemType'], message: '只有列表字段可以声明列表项。' });
  if (field.access !== undefined && field.type !== 'variable' && !(field.type === 'list' && field.itemType === 'variable')) context.addIssue({ code: 'custom', path: ['access'], message: '读写权限只用于作品变量字段。' });
});

export const componentEventSchema = z.strictObject({
  id: componentIdentitySchema, event: z.enum(componentEventTypes),
  entryNodeId: componentIdentitySchema.optional(), scriptFunction: z.string().regex(/^[A-Za-z_][A-Za-z_0-9]{0,63}$/).refine(value => !['constructor', 'prototype', '__proto__'].includes(value), '此名称属于保留字段。').optional(),
  intervalSeconds: z.number().finite().min(.01).max(86400).optional(), message: message.optional(),
}).superRefine((event, context) => {
  if (event.event === 'timer' && event.intervalSeconds === undefined) context.addIssue({ code: 'custom', path: ['intervalSeconds'], message: '定时事件需要大于零的间隔秒数。' });
  if (event.event === 'message' && !event.message) context.addIssue({ code: 'custom', path: ['message'], message: '消息事件需要选择具名消息。' });
  if (event.entryNodeId && event.scriptFunction) context.addIssue({ code: 'custom', message: '同一事件只能选择蓝图入口或脚本函数之一。' });
});

export const componentStateSchema = z.strictObject({
  id: componentIdentitySchema, name, description: z.string().max(2000).optional(),
  type: z.enum(['string', 'number', 'boolean', 'list', 'uiTransform']), initial: componentValueSchema,
  itemType: z.enum(['string', 'number', 'boolean', 'uiTransform']).optional(),
}).superRefine((state, context) => {
  const matches = state.type === 'list' ? Array.isArray(state.initial) && !!state.itemType && state.initial.every(item => state.itemType === 'uiTransform' ? uiTransformSchema.safeParse(item).success : typeof item === state.itemType)
    : state.type === 'uiTransform' ? uiTransformSchema.safeParse(state.initial).success : typeof state.initial === state.type;
  if (!matches) context.addIssue({ code: 'custom', path: ['initial'], message: '实例状态的初始值与声明类型不一致。' });
  if (state.type !== 'list' && state.itemType !== undefined) context.addIssue({ code: 'custom', path: ['itemType'], message: '只有列表状态可以声明列表项。' });
});

export const componentMessageSchema = z.strictObject({
  name: message, payloadType: z.enum(['string', 'number', 'boolean', 'asset', 'component', 'uiTransform', 'list']).optional(), description: z.string().max(2000).optional(),
});
export const componentCapabilitiesSchema = z.strictObject({
  variables: z.array(z.strictObject({ fieldId: componentIdentitySchema, access: z.enum(['read', 'readWrite']) })).max(128).optional(),
  objects: z.array(z.strictObject({ fieldId: componentIdentitySchema, access: z.enum(['read', 'write']) })).max(128).optional(),
  emits: z.array(message).max(128).optional(), receives: z.array(message).max(128).optional(),
  functions: z.array(componentIdentitySchema).max(128).optional(),
});

export const builtinComponentSchema = z.strictObject({
  type: z.string().regex(/^[a-z][a-zA-Z0-9.]{0,79}$/), version: z.number().int().min(1).max(999),
  fields: z.record(componentIdentitySchema, componentValueSchema).refine(fields => Object.keys(fields).length <= 128),
  list: managedListSchema.optional(),
}).superRefine((mount, context) => {
  if (mount.list ? managedListTypes[mount.list.kind] !== mount.type : isManagedListType(mount.type)) context.addIssue({ code: 'custom', path: ['list'], message: '列表配置与内置组件类型不符。' });
});

export type ComponentValue = z.infer<typeof componentValueSchema>;
export type ComponentField = z.infer<typeof componentFieldSchema>;
export type ComponentEvent = z.infer<typeof componentEventSchema>;
export type ComponentState = z.infer<typeof componentStateSchema>;
export type ComponentMessage = z.infer<typeof componentMessageSchema>;
export type ComponentCapabilities = z.infer<typeof componentCapabilitiesSchema>;
export type BuiltinComponent = z.infer<typeof builtinComponentSchema>;
