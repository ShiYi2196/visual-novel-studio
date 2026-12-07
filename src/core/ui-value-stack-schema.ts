import { z } from 'zod';
import { componentIdentitySchema as id, componentListItemSchema, componentValueSchema } from './component-v2-schema';
import { playerPreferenceKeys } from './preferences';
import { systemRowData } from './ui-system-list-schema';
import { globalGameDataKeys } from './game-data-keys';
import { uiTextFormatSchema } from './ui-text-format';
import { uiTransformFieldNames, uiTransformSchema } from './ui-transform-value';

export const uiValueResourceTypes = ['asset', 'scene', 'character', 'story', 'ui', 'component', 'object', 'variable'] as const;
export const uiValueItemTypes = ['string', 'number', 'boolean', 'color', ...uiValueResourceTypes, 'uiTransform'] as const;
export const uiValueTypeSchema = z.enum([...uiValueItemTypes, 'list']);
export const uiValueItemTypeSchema = z.enum(uiValueItemTypes);
export const uiValueRowFields = ['historySpeaker', 'historyHasSpeaker', 'historyDialogue', 'choiceText', 'choiceEnabled', 'choiceSelected', ...systemRowData] as const;
export const uiValueSystemFields = ['operation', 'message', 'slot', 'slotName', 'slotPage', 'slotIndex', 'slotOccupied', 'slotTime', 'slotTitle'] as const;
export const uiValueContentBindings = ['title', 'tooltip', 'confirmation'] as const;
export const uiValuePageIdSchema = z.union([id, z.string().max(80).regex(/^ui:[a-zA-Z]+$/)]);
const color = z.string().regex(/^#[\da-f]{6}(?:[\da-f]{2})?$/i);
const finite = z.number().finite();
const ratio = finite.min(0).max(1);
const text = z.string().max(32768);

export const uiValueAtomSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('design') }),
  z.strictObject({ kind: z.literal('literal'), value: componentValueSchema }),
  z.strictObject({ kind: z.literal('content'), binding: z.enum(uiValueContentBindings) }),
  z.strictObject({ kind: z.literal('resource'), resource: z.enum(uiValueResourceTypes), id: uiValuePageIdSchema }).refine(atom => atom.resource === 'ui' || !atom.id.startsWith('ui:'), { path: ['id'], message: '内置页面地址只能用于页面引用。' }),
  z.strictObject({ kind: z.literal('variable'), variableId: id }),
  z.strictObject({ kind: z.literal('gameData'), field: z.enum(globalGameDataKeys) }),
  z.strictObject({ kind: z.literal('pageInput'), pageId: uiValuePageIdSchema, parameterId: id }),
  z.strictObject({ kind: z.literal('pageState'), pageId: uiValuePageIdSchema, variableId: id }),
  z.strictObject({ kind: z.literal('preference'), key: z.enum(playerPreferenceKeys), characterId: id.optional() }).refine(atom => !atom.characterId || atom.key === 'characterVolume', { path: ['characterId'], message: '只有角色单独音量可以指定角色。' }),
  z.strictObject({ kind: z.literal('row'), field: z.enum(uiValueRowFields) }),
  z.strictObject({ kind: z.literal('stepOutput'), stepId: id, outputId: z.union([id, z.literal('actionId')]) }),
  z.strictObject({ kind: z.literal('planInput'), inputId: id }),
  z.strictObject({ kind: z.literal('system'), field: z.enum(uiValueSystemFields) }),
]);

export const uiValueSourceSchema = z.discriminatedUnion('kind', [
  ...uiValueAtomSchema.options,
  z.strictObject({ kind: z.literal('template'), parts: z.array(z.union([text, uiValueAtomSchema])).min(1).max(64) }).refine(source => source.parts.reduce((length, part) => length + (typeof part === 'string' ? part.length : 0), 0) <= 32768, { path: ['parts'], message: '文字模板的固定文字过长。' }),
  z.strictObject({ kind: z.literal('select'), condition: uiValueAtomSchema, whenTrue: uiValueAtomSchema, whenFalse: uiValueAtomSchema }),
]);

const modifier = { id, enabled: z.boolean().optional() };
const transformKeys = Object.keys(uiTransformFieldNames) as [keyof typeof uiTransformFieldNames, ...(keyof typeof uiTransformFieldNames)[]];
const transformDelta = z.partialRecord(z.enum(transformKeys), finite);
export const uiValueModifierSchema = z.discriminatedUnion('kind', [
  z.strictObject({ ...modifier, kind: z.literal('number'), operation: z.enum(['add', 'subtract', 'multiply', 'divide']), value: finite }).refine(row => row.operation !== 'divide' || row.value !== 0, { path: ['value'], message: '除数不能为零。' }),
  z.strictObject({ ...modifier, kind: z.literal('clamp'), min: finite, max: finite }).refine(row => row.min <= row.max, { path: ['max'], message: '上限不能低于下限。' }),
  z.strictObject({ ...modifier, kind: z.literal('transform'), operation: z.enum(['offset', 'scale', 'override']), value: transformDelta }).refine(row => row.operation !== 'override' || uiTransformSchema.safeParse(row.value).success, { path: ['value'], message: '覆盖值必须是有效的界面变换。' }),
  z.strictObject({ ...modifier, kind: z.literal('affix'), prefix: z.string().max(200).optional(), suffix: z.string().max(200).optional() }),
  z.strictObject({ ...modifier, kind: z.literal('format'), format: uiTextFormatSchema }),
  z.strictObject({ ...modifier, kind: z.literal('color'), color, amount: ratio }),
  z.strictObject({ ...modifier, kind: z.literal('opacity'), factor: ratio }),
]);

export type UiValueType = z.infer<typeof uiValueTypeSchema>;
export type UiValueItemType = z.infer<typeof uiValueItemTypeSchema>;
export type UiValueAtom = z.infer<typeof uiValueAtomSchema>;
export type UiValueSource = z.infer<typeof uiValueSourceSchema>;
export type UiValueModifier = z.infer<typeof uiValueModifierSchema>;

export function uiValueTypeMatches(type: UiValueType, value: unknown, itemType?: UiValueItemType): boolean {
  switch (type) {
    case 'list': {
      if (!Array.isArray(value) || value.length > 1024 || Reflect.ownKeys(value).length !== value.length + 1) return false;
      for (let index = 0; index < value.length; index++) {
        const entry = Object.getOwnPropertyDescriptor(value, index);
        if (!entry || !('value' in entry) || !(itemType ? uiValueTypeMatches(itemType, entry.value) : componentListItemSchema.safeParse(entry.value).success)) return false;
      }
      return true;
    }
    case 'uiTransform': return uiTransformSchema.safeParse(value).success;
    case 'boolean': return typeof value === 'boolean';
    case 'number': return typeof value === 'number' && Number.isFinite(value);
    case 'string': return typeof value === 'string' && value.length <= 32768;
    case 'color': return color.safeParse(value).success;
    default: return value === '' || (type === 'ui' ? uiValuePageIdSchema : id).safeParse(value).success;
  }
}

export function uiValueSourceAtoms(source: UiValueSource): UiValueAtom[] {
  if (source.kind === 'template') return source.parts.filter((part): part is UiValueAtom => typeof part !== 'string');
  if (source.kind === 'select') return [source.condition, source.whenTrue, source.whenFalse];
  return [source];
}

export const uiValueStackSchema = z.strictObject({
  version: z.literal(1), type: uiValueTypeSchema, itemType: uiValueItemTypeSchema.optional(),
  base: uiValueSourceSchema, modifiers: z.array(uiValueModifierSchema).max(32).optional(),
}).superRefine((stack, context) => {
  if (stack.type !== 'list' && stack.itemType !== undefined) context.addIssue({ code: 'custom', path: ['itemType'], message: '仅列表可以指定项目类型。' });
  const ids = new Set<string>();
  stack.modifiers?.forEach((row, index) => {
    if (ids.has(row.id)) context.addIssue({ code: 'custom', path: ['modifiers', index, 'id'], message: '同一属性堆栈内的修改器标识不能重复。' });
    ids.add(row.id);
  });
  const hasModifier = stack.modifiers?.some(row => row.enabled !== false);
  if (stack.base.kind === 'select' && stack.base.condition.kind === 'literal' && typeof stack.base.condition.value !== 'boolean') context.addIssue({ code: 'custom', path: ['base', 'condition'], message: '条件选择需要开关值。' });
  if (hasModifier) {
    if (stack.type === 'list' || stack.type === 'boolean' || (uiValueResourceTypes as readonly string[]).includes(stack.type)) context.addIssue({ code: 'custom', path: ['modifiers'], message: '这些修改器不能生成列表、开关或资源引用。' });
    return;
  }
  const check = (atom: UiValueAtom, path: string[]) => {
    if (atom.kind === 'literal' && (!uiValueTypeMatches(stack.type, atom.value, stack.itemType)
      || (uiValueResourceTypes as readonly string[]).includes(stack.type) && atom.value !== '')) context.addIssue({ code: 'custom', path, message: '固定值与声明类型不符；非空资源请选择资源引用。' });
    if (atom.kind === 'resource' && stack.type !== atom.resource) context.addIssue({ code: 'custom', path, message: '资源引用与参数的资源类型不同。' });
    if (atom.kind === 'content' && stack.type !== 'string' && stack.type !== 'color') context.addIssue({ code: 'custom', path, message: '动态文字来源输出文字。' });
  };
  if (stack.base.kind === 'select') {
    check(stack.base.whenTrue, ['base', 'whenTrue']); check(stack.base.whenFalse, ['base', 'whenFalse']);
  } else if (stack.base.kind === 'template') {
    if (stack.type !== 'string') context.addIssue({ code: 'custom', path: ['base'], message: '文字模板输出文字。' });
  } else check(stack.base, ['base']);
});
export type UiValueStack = z.infer<typeof uiValueStackSchema>;
export function uiValueStackContentBinding(stack: UiValueStack | undefined): typeof uiValueContentBindings[number] | undefined {
  return stack?.base.kind === 'content' ? stack.base.binding : undefined;
}
export function uiValueStackUsesContent(stack: UiValueStack | undefined, binding?: typeof uiValueContentBindings[number]): boolean {
  return !!stack && uiValueSourceAtoms(stack.base).some(atom => atom.kind === 'content' && (!binding || atom.binding === binding));
}
export const uiStackInputsSchema = z.record(id, uiValueStackSchema).refine(inputs => Object.keys(inputs).length <= 128, '实参最多 128 项。');
export type UiStackInputs = z.infer<typeof uiStackInputsSchema>;
