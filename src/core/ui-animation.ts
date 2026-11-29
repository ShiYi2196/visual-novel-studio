import { uiAnimationEasings } from './ui-animation-easing';
import { uiProperties, type UiProperty } from './ui-properties';

export { uiAnimationEasings, uiAnimationValue, type UiAnimationEasing } from './ui-animation-easing';

export const uiAnimationProperties = ['x', 'y', 'width', 'height', 'opacity', 'value', 'scaleX', 'scaleY', 'layoutRotation'] as const;
export type UiAnimationProperty = (typeof uiAnimationProperties)[number];
export const isUiAnimationProperty = (property: string): property is UiAnimationProperty => (uiAnimationProperties as readonly string[]).includes(property);
export function validUiAnimation(property: string, value: unknown, duration: unknown, easing: string): boolean {
  return isUiAnimationProperty(property) && typeof value === 'number' && Number.isFinite(value)
    && (!['opacity', 'value'].includes(property) || value >= 0 && value <= 1)
    && typeof duration === 'number' && Number.isFinite(duration) && duration >= 0
    && Object.hasOwn(uiAnimationEasings, easing);
}
export const uiAnimationPropertyNames = Object.fromEntries(uiAnimationProperties.map(key => [key, uiProperties[key as UiProperty].name]));
