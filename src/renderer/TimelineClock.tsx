import { useSyncExternalStore } from 'react';
import type { TimelinePreviewClock } from '../core/timeline-preview-clock';

export function useTimelineValue<Value>(clock: TimelinePreviewClock, select: (seconds: number) => Value) {
  return useSyncExternalStore(clock.subscribe, () => select(clock.getTime()));
}

export function TimelineTimeOutput({ clock, offset = 0, duration }: { clock: TimelinePreviewClock; offset?: number; duration?: number }) {
  const value = useTimelineValue(clock, time => Math.max(0, time - offset).toFixed(2));
  return duration === undefined ? <output className="timeline-time" aria-label="当前时间">{value} 秒</output> : <output aria-label="组合当前时间">{value} / {duration.toFixed(2)} 秒</output>;
}
