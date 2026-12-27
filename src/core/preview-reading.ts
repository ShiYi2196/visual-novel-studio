import { z } from 'zod';

export const previewReadingRequest = z.strictObject({
  sessionId: z.string().uuid(),
  action: z.enum(['back', 'history', 'auto', 'skip', 'save', 'load', 'slots', 'clean']),
});

export const previewReadingState = z.strictObject({
  mode: z.enum(['', 'auto', 'skip']),
  menu: z.enum(['startup', 'startupPage', 'title', 'slots', 'gallery', 'ending', 'preferences', 'voiceSettings', 'staff', 'pause', 'chapterSelect', 'flowchart', 'confirmation', 'uiWait']).optional(),
  canSlots: z.boolean().optional(),
  canBack: z.boolean(), canAuto: z.boolean(), canSkip: z.boolean(), canSave: z.boolean(), canLoad: z.boolean(),
  clean: z.boolean(), reviewing: z.boolean(),
});

export type PreviewReadingRequest = z.infer<typeof previewReadingRequest>;
export type PreviewReadingAction = PreviewReadingRequest['action'];
export type PreviewReadingState = z.infer<typeof previewReadingState>;

export function readingActionVisible(reading: PreviewReadingState, action: PreviewReadingAction) {
  if (action === 'slots') return reading.canSlots !== undefined && (!reading.menu || reading.menu === 'title' || reading.menu === 'slots');
  return !reading.menu || (reading.menu === 'title' && action === 'load' && reading.canLoad);
}

export function readingActionEnabled(reading: PreviewReadingState, action: PreviewReadingAction, playback: { paused: boolean; debugPaused: boolean }) {
  if (!readingActionVisible(reading, action)) return false;
  if (reading.reviewing) return action === 'history' && !playback.debugPaused;
  if (action === 'clean') return true;
  if (playback.paused || playback.debugPaused) return false;
  switch (action) {
    case 'back': return reading.canBack;
    case 'history': return true;
    case 'auto': return reading.canAuto;
    case 'skip': return reading.canSkip;
    case 'save': return reading.canSave;
    case 'load': return reading.canLoad;
    case 'slots': return !!reading.canSlots;
    default: return false;
  }
}
