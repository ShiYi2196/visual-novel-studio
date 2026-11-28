import type { UiComponent } from './model';

/** New controls opt into page sounds only when the author asks; old missing keys still inherit. */
export const silentUiSounds = { clickSoundId: null, hoverSoundId: null } as const;
export const uiButtonBehaviorNames = { sound: '按钮音效', tooltip: '悬停提示', shortcut: '快捷键' } as const;
export type UiButtonBehavior = keyof typeof uiButtonBehaviorNames;

/** Reading legacy controls must neither migrate them nor disable existing blueprint writes. */
export function uiButtonBehaviorInstalled(component: UiComponent, behavior: UiButtonBehavior): boolean {
  if (component.kind !== 'button') return false;
  const explicit = component.buttonBehaviors?.[behavior];
  if (explicit !== undefined) return explicit;
  if (behavior === 'sound') return true;
  if (behavior === 'tooltip') return component.tooltip !== undefined || uiButtonTooltipFollowsText(component) || !!component.propertyControls?.tooltip;
  return !!component.shortcut;
}

export function uiButtonPropertyBehavior(property: string): 'sound' | 'tooltip' | undefined {
  if (property === 'tooltip') return 'tooltip';
  if (property === 'hoverSound' || property === 'clickSound') return 'sound';
}

export function uiButtonPropertyRemoved(component: UiComponent, property: string): boolean {
  if (component.kind !== 'button' || !component.buttonBehaviors) return false;
  const behavior = uiButtonPropertyBehavior(property);
  return !!behavior && component.buttonBehaviors[behavior] === false;
}

/** Missing source metadata preserves the caption fallback of untouched old buttons. */
export function uiButtonTooltipFollowsText(component: UiComponent): boolean {
  return component.kind === 'button' && component.buttonBehaviors?.tooltip !== false
    && (component.buttonBehaviors?.tooltipFromText ?? !!component.skin?.hideText);
}

export function uiButtonTooltipDefault(component: UiComponent): string {
  if (component.kind !== 'button' || uiButtonPropertyRemoved(component, 'tooltip')) return '';
  return component.tooltip ?? (uiButtonTooltipFollowsText(component) ? component.text : '');
}

/** Before an authored type/visibility edit, pin only a legacy inference that would change.
 * Keep the property writable: an empty default is distinct from removing the capability. */
export function preserveUiButtonTooltipDefault(component: UiComponent, nextKind: UiComponent['kind'], nextHideText: boolean): void {
  if (nextKind !== 'button' || component.buttonBehaviors?.tooltip === false || component.buttonBehaviors?.tooltipFromText !== undefined) return;
  const followedText = component.kind === 'button' && !!component.skin?.hideText;
  if (followedText !== nextHideText) component.buttonBehaviors = { ...component.buttonBehaviors, tooltipFromText: followedText };
}

export function uiButtonShortcut(component: UiComponent): string | undefined {
  return component.kind === 'button' && component.buttonBehaviors?.shortcut !== false ? component.shortcut : undefined;
}
