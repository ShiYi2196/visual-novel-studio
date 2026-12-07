import { systemRowData, systemRowLists } from './ui-system-list-schema';

export const globalGameDataKeys = ['speaker', 'hasSpeaker', 'dialogue', 'chapter', 'scene', 'skipping', 'autoForward'] as const;
export const gameListKeys = ['history', 'choices', ...systemRowLists] as const;
export const gameDataKeys = [...globalGameDataKeys, 'historySpeaker', 'historyHasSpeaker', 'historyDialogue', 'choiceText', 'choiceEnabled', 'choiceSelected', ...systemRowData] as const;
export type GlobalGameDataKey = typeof globalGameDataKeys[number];
export type GameDataKey = typeof gameDataKeys[number];
export type GameListKey = typeof gameListKeys[number];
export const isGlobalGameDataKey = (value: unknown): value is GlobalGameDataKey => globalGameDataKeys.some(key => key === value);
