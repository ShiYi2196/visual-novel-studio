import type { UiComponent } from './model';

export const uiDialogueIndicatorName = '对白继续提示';
export const uiPageMediaFields = { indicator: 'dialogueIndicator' } as const;
export type UiPageMediaKind = keyof typeof uiPageMediaFields;
export const isUiPageMedia = (component?: Partial<UiComponent>) => !!component?.dialogueIndicator;
