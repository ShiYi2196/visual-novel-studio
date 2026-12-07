import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createTimelinePreviewClock } from '../core/timeline-preview-clock';
import { useTimelineValue } from './TimelineClock';
import { TimelinePlayerTransport } from './TimelinePlayerTransport';
import { useUiDesignerMotionSlots } from './UiDesignerMotionSlots';

export function useUiAnimationClock(duration: number, revision: unknown, initialTime = 0) {
  const [clock] = useState(() => { const instance = createTimelinePreviewClock(); instance.publish(initialTime); return instance; });
  const frame = useRef<number | undefined>(undefined);
  const [playing, setPlaying] = useState(false);
  const pause = useCallback(() => { if (frame.current !== undefined) cancelAnimationFrame(frame.current); frame.current = undefined; setPlaying(false); }, []);
  const seek = useCallback((value: number) => { pause(); clock.seek(Math.max(0, Math.min(duration, value))); }, [pause, clock, duration]);
  const playback = () => {
    if (frame.current !== undefined) { pause(); return; }
    if (!(duration > 0)) return;
    const from = clock.getTime() >= duration ? 0 : clock.getTime(), begin = performance.now(); clock.publish(from); setPlaying(true);
    const tick = (now: number) => { const position = Math.min(duration, from + (now - begin) / 1000); clock.publish(position); if (position >= duration) pause(); else frame.current = requestAnimationFrame(tick); };
    frame.current = requestAnimationFrame(tick);
  };
  useLayoutEffect(() => { pause(); if (clock.getTime() > duration) clock.seek(duration); }, [revision, clock, duration, pause]);
  useEffect(() => () => { if (frame.current !== undefined) cancelAnimationFrame(frame.current); }, []);
  return { clock, playing, seek, pause, playback, duration };
}
export type UiAnimationClock = ReturnType<typeof useUiAnimationClock>;

export function UiAnimationMonitor({ player, width, height, children, onNotice }: { player: UiAnimationClock; width: number; height: number; children: ReactNode; onNotice(message: string): void }) {
  const local = useRef<HTMLDivElement>(null), slots = useUiDesignerMotionSlots(), time = useTimelineValue(player.clock, value => value);
  return <div ref={local} data-playing={player.playing} className="ui-motion-monitor timeline-player">{children}<TimelinePlayerTransport monitor={slots?.monitor ?? local} current={time} duration={player.duration} playing={player.playing} disabled={!player.duration} width={width} height={height} onPlayback={player.playback} onStop={() => player.seek(0)} onSeek={player.seek} onNotice={onNotice}/></div>;
}
