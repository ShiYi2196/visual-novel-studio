import type { UiComponent } from './model';

export const uiPageAudioName = '页面音乐';
export const uiDialogueIndicatorName = '对白继续提示';
export const uiPageSoundName = '页面交互音效';
export const uiPageMediaFields = { audio: 'pageAudio', indicator: 'dialogueIndicator', sound: 'pageSound' } as const;
export type UiPageMediaKind = keyof typeof uiPageMediaFields;
export const isUiPageMedia = (component?: Partial<UiComponent>) => !!(component?.pageAudio || component?.dialogueIndicator || component?.pageSound);
