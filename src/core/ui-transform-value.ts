import { z } from 'zod';

const finite = z.number().finite();
const fraction = finite.min(0).max(1);
const plainDictionary = (value: unknown) => value !== null && typeof value === 'object' && (Object.getPrototypeOf(value) === null || Object.getPrototypeOf(value) === Object.prototype);
export const uiTransformSchema = z.preprocess(value => plainDictionary(value) ? value : null, z.strictObject({
  x: finite.optional(), y: finite.optional(), width: finite.nonnegative().optional(), height: finite.nonnegative().optional(),
  anchorX: fraction.optional(), anchorY: fraction.optional(), pivotX: fraction.optional(), pivotY: fraction.optional(),
  scaleX: finite.optional(), scaleY: finite.optional(), rotation: finite.optional(), opacity: fraction.optional(),
}));
export type UiTransform = z.infer<typeof uiTransformSchema>;
export type UiTransformField = keyof UiTransform;
export const uiTransformFieldNames = {
  x: '横向位置', y: '纵向位置', width: '宽度', height: '高度', anchorX: '横向锚点', anchorY: '纵向锚点',
  pivotX: '横向轴心', pivotY: '纵向轴心', scaleX: '横向缩放', scaleY: '纵向缩放', rotation: '旋转角度', opacity: '不透明度',
} as const satisfies Record<UiTransformField, string>;
export const uiTransformFields = Object.keys(uiTransformFieldNames) as UiTransformField[];
export const isUiTransform = (value: unknown): value is UiTransform => !!value && typeof value === 'object' && uiTransformSchema.safeParse(value).success;
export const blueprintValueSchema = z.union([z.string(), finite, z.boolean(), uiTransformSchema]);
export type BlueprintValue = z.infer<typeof blueprintValueSchema>;
export type PageValue = BlueprintValue;

export function equalBlueprintValues(left: BlueprintValue | undefined, right: BlueprintValue | undefined): boolean {
  if (left === right) return true;
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false;
  return uiTransformFields.every(field => left[field] === right[field]);
}
