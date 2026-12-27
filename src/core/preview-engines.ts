import type { PreviewMode } from './bridge';

export const defaultPreviewEngine = 'godot';
export type PreviewEngine = typeof defaultPreviewEngine;
export const previewModes = ['embedded', 'window'] as const;
export const previewFlowStarts = ['launch', 'title', 'newGame'] as const;
export type PreviewFlowStart = typeof previewFlowStarts[number];
export const previewFlowNames: Record<PreviewFlowStart, string> = { launch: '启动', title: '标题', newGame: '新游戏' };

export function isPreviewEngine(value: unknown): value is PreviewEngine {
  return value === defaultPreviewEngine;
}

export function previewModeFor(preferred?: PreviewMode): PreviewMode {
  return preferred && previewModes.includes(preferred) ? preferred : previewModes[0];
}
