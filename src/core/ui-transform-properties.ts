import type { UiTransformField } from './ui-transform-value';
import type { UiProperty } from './ui-properties';

export const uiTransformPropertyFields = {
  x: 'x', y: 'y', width: 'width', height: 'height', anchorX: 'anchorX', anchorY: 'anchorY',
  pivotX: 'pivotX', pivotY: 'pivotY', scaleX: 'scaleX', scaleY: 'scaleY', layoutRotation: 'rotation', opacity: 'opacity',
} as const satisfies Partial<Record<UiProperty, UiTransformField>>;

export type UiTransformProperty = keyof typeof uiTransformPropertyFields;

export function uiTransformPropertyField(property: string): UiTransformField | undefined {
  return Object.hasOwn(uiTransformPropertyFields, property) ? uiTransformPropertyFields[property as UiTransformProperty] : undefined;
}
