export function createTimelinePreviewClock() {
  let time = 0;
  const listeners = new Set<() => void>();
  const seeks = new Set<(seconds: number) => void>();
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  };
  const notify = () => listeners.forEach(listener => listener());
  return {
    subscribe, getTime: () => time,
    onSeek(listener: (seconds: number) => void) {
      seeks.add(listener);
      return () => { seeks.delete(listener); };
    },
    publish(value: number) {
      if (!Number.isFinite(value) || value < 0 || value === time) return;
      time = value; notify();
    },
    seek(value: number) {
      if (!Number.isFinite(value) || value < 0) return;
      const changed = value !== time;
      time = value; seeks.forEach(listener => listener(value));
      if (changed) notify();
    },
  };
}

export type TimelinePreviewClock = ReturnType<typeof createTimelinePreviewClock>;
