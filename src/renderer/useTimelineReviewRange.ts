import { useContext, useLayoutEffect, useMemo, useState, type KeyboardEvent } from 'react';
import { activeTimelineRange, adjacentTimelineEditPoint, changeTimelineRange, emptyTimelineRange, timelineEditPoints, timelineSelectionBounds, type TimelineRangeState } from '../core/timeline-review-range';
import { TimelineRangeContext } from './TimelineRangeContext';
import type { TimelinePreviewClock } from '../core/timeline-preview-clock';
import { useTimelineValue } from './TimelineClock';

type ReviewClip = { id: string; at: number; duration: number };
type RangeCommand = Parameters<typeof changeTimelineRange>[1];

export function useTimelineReviewRange({ scope, active = true, clock, limit, offset = 0, clips, selectedIds, onSeek, gestureActive }: {
  scope: string; active?: boolean; clock: TimelinePreviewClock; limit: number; offset?: number;
  clips: readonly ReviewClip[]; selectedIds: readonly string[]; onSeek: (time: number) => void; gestureActive: () => boolean;
}) {
  const publishRange = useContext(TimelineRangeContext);
  const [stored, setStored] = useState<{ scope: string; active: boolean; state: TimelineRangeState }>({ scope, active, state: emptyTimelineRange });
  const sameScope = stored.scope === scope && stored.active === active;
  if (!sameScope) setStored({ scope, active, state: emptyTimelineRange });
  const state = sameScope ? stored.state : emptyTimelineRange;

  const range = activeTimelineRange({ ...state, enabled: true }, limit);
  const looping = state.enabled && !!range;
  const previewStart = looping && range ? offset + range.start : undefined;
  const previewEnd = looping && range ? offset + range.end : undefined;
  useLayoutEffect(() => {
    if (active) return () => publishRange();
  }, [active, scope, publishRange]);
  useLayoutEffect(() => {
    if (active) publishRange(previewStart === undefined || previewEnd === undefined ? undefined : { start: previewStart, end: previewEnd });
  }, [active, scope, publishRange, previewStart, previewEnd]);

  const selection = useMemo(() => {
    const bounds = timelineSelectionBounds(clips, selectedIds);
    return bounds && activeTimelineRange({ ...bounds, enabled: true }, limit);
  }, [clips, selectedIds, limit]);
  const points = useMemo(() => timelineEditPoints(clips, limit), [clips, limit]);
  const localTime = () => Math.max(0, clock.getTime() - offset);
  const previous = useTimelineValue(clock, time => active && adjacentTimelineEditPoint(points, Math.max(0, time - offset), -1) !== undefined);
  const next = useTimelineValue(clock, time => active && adjacentTimelineEditPoint(points, Math.max(0, time - offset), 1) !== undefined);
  const command = (name: RangeCommand) => {
    if (!active || gestureActive()) return;
    const time = localTime();
    setStored(current => {
      if (current.scope !== scope || !current.active) return current;
      const changed = changeTimelineRange(current.state, name, time, limit, selection);
      return changed === current.state ? current : { ...current, state: changed };
    });
  };
  const jump = (direction: -1 | 1) => {
    const point = adjacentTimelineEditPoint(points, localTime(), direction);
    if (!active || point === undefined || gestureActive()) return false;
    onSeek(point + offset);
    return true;
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (!active || event.defaultPrevented || event.nativeEvent.isComposing || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || gestureActive()) return false;
    const target = event.target;
    if (target instanceof Element && target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"], [role="spinbutton"], .timeline-keyframe-marker, .property-frame-marker, .lifetime-span')) return false;
    const key = event.key.toLowerCase();
    if (key === '[' || key === ']') {
      if (!jump(key === '[' ? -1 : 1)) return false;
    } else if (key === 'i' || key === 'o' || key === 'l') {
      if (event.repeat || (key === 'l' ? !range : limit <= 0)) return false;
      command(key === 'i' ? 'in' : key === 'o' ? 'out' : 'toggle');
    } else return false;
    event.preventDefault(); event.stopPropagation();
    return true;
  };
  const marker = (point: number | undefined) => point !== undefined && limit > 0 ? Math.min(point, limit) : undefined;
  return { start: range?.start ?? marker(state.start), end: range?.end ?? marker(state.end), range, looping, limit, selection, points, previous, next, command, jump, onKeyDown };
}
