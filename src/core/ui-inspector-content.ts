import type { UiComponent } from './model';
import type { UiProperty } from './ui-properties';

/** Formatting stays with the installed text component. Content and source
 * changes keep their dedicated fields and are not part of formatting resets. */
export const uiInspectorTextEffectProperties = [
  'outlineWidth', 'outlineColor', 'outlineOpacity',
  'shadowX', 'shadowY', 'shadowColor', 'shadowOpacity', 'shadowBlur', 'shadowSpread',
] as const satisfies readonly UiProperty[];

/** Pressed text shares the hover color; it does not have a separate field. */
export const uiInspectorTextStateProperties = [
  'hoverTextColor', 'selectedTextColor', 'disabledTextColor',
] as const satisfies readonly UiProperty[];

export const uiInspectorTextProperties = [
  'font', 'fontSize', 'align', 'textColor', ...uiInspectorTextStateProperties,
  ...uiInspectorTextEffectProperties,
] as const satisfies readonly UiProperty[];

/** Name the source section after the function it edits. Hidden button captions
 * remain restoration data and do not represent an installed text component. */
export function uiInspectorContentTitle(component: UiComponent): string | undefined {
  if (component.kind === 'button') return component.skin?.hideText ? undefined : '文字';
  if (component.kind === 'text' || component.kind === 'staffRoll') return '文字';
  if (component.kind === 'image') return '图像';
  if (component.kind === 'video') return '视频';
  if (component.kind === 'spine') return '骨骼动画';
  if (component.kind === 'progress') return '进度';
  return '内容';
}

/** Native and collection controls keep their shared text defaults in appearance. */
export function uiInspectorUsesTextSection(component: UiComponent): boolean {
  return uiInspectorContentTitle(component) === '文字';
}
