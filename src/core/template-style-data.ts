import { templateVoiceCollectionComponents } from './template-voice-collection';
import { softTextBackdrop } from './ui-text-effects';

export const templateVoiceArtworkAssetIds = [...new Set(JSON.stringify(templateVoiceCollectionComponents).match(/ai_ui_[a-f0-9]+/g) ?? [])];
export const templateFlowFontId = 'ai_ui_3510f58115c3cc3c';
export const templateFlowSoftShadow = softTextBackdrop;
