export interface TimelineRange { start: number; end: number }
export interface TimelineRangeState { start?: number; end?: number; enabled: boolean }
export const emptyTimelineRange: TimelineRangeState = { enabled: false };
const precision = 1000;
const rounded = (value: number) => Math.round(value * precision) / precision;
const bounded = (value: number, limit: number) => Math.max(0, Math.min(limit, rounded(value)));

export function activeTimelineRange(state: TimelineRangeState, limit: number): TimelineRange | undefined {
  if (!state.enabled || state.start === undefined || state.end === undefined || !Number.isFinite(state.start) || !Number.isFinite(state.end) || !Number.isFinite(limit) || limit <= 0) return;
  const start = bounded(state.start, limit), end = bounded(state.end, limit);
  return rounded(end - start) >= .05 ? { start, end } : undefined;
}

export function changeTimelineRange(state: TimelineRangeState, command: 'in' | 'out' | 'clear' | 'toggle' | 'selection', time: number, limit: number, selection?: TimelineRange): TimelineRangeState {
  if (command === 'clear') return emptyTimelineRange;
  if (command === 'toggle') {
    const next = { ...state, enabled: !state.enabled };
    return state.enabled || activeTimelineRange(next, limit) ? next : state;
  }
  if (command === 'selection') {
    const range = selection && activeTimelineRange({ ...selection, enabled: true }, limit);
    return range ? { ...range, enabled: state.enabled } : state;
  }
  if (!Number.isFinite(time) || !Number.isFinite(limit) || limit <= 0) return state;
  const value = bounded(time, limit);
  const next = command === 'in' ? { start: value, end: state.end } : { start: state.start, end: value };
  const valid = activeTimelineRange({ ...next, enabled: true }, limit);
  if (valid) return { ...valid, enabled: state.enabled };
  return command === 'in' ? { start: value, enabled: false } : { end: value, enabled: false };
}

export function timelineEditPoints(clips: readonly { at: number; duration: number }[], limit: number): number[] {
  if (!clips.length || !Number.isFinite(limit) || limit <= 0) return [];
  const points = new Set<number>();
  for (const clip of clips) if (Number.isFinite(clip.at) && Number.isFinite(clip.duration)) {
    points.add(bounded(clip.at, limit)); points.add(bounded(clip.at + Math.max(0, clip.duration), limit));
  }
  if (points.size) { points.add(0); points.add(bounded(limit, limit)); }
  return [...points].sort((left, right) => left - right);
}

export function timelineSelectionBounds(clips: readonly { id: string; at: number; duration: number }[], selectedIds: readonly string[]): TimelineRange | undefined {
  if (!selectedIds.length) return;
  const selected = new Set(selectedIds);
  let start = Infinity, end = -Infinity;
  for (const clip of clips) if (selected.has(clip.id) && Number.isFinite(clip.at) && Number.isFinite(clip.duration)) {
    start = Math.min(start, clip.at);
    end = Math.max(end, clip.at + Math.max(0, clip.duration));
  }
  return Number.isFinite(start) && Number.isFinite(end) ? { start, end } : undefined;
}

export function adjacentTimelineEditPoint(points: readonly number[], time: number, direction: -1 | 1): number | undefined {
  const from = rounded(time);
  if (direction > 0) return points.find(point => rounded(point) > from);
  for (let index = points.length - 1; index >= 0; index--) if (rounded(points[index]) < from) return points[index];
}

export function wrapTimelinePlayback(time: number, range: TimelineRange): number {
  if (time < range.start || range.end <= range.start) return range.start;
  return time < range.end ? time : range.start + (time - range.start) % (range.end - range.start);
}
