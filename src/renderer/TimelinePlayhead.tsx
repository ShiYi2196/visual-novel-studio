import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent, type RefObject } from 'react';
import { formatScrubTime, scrubTimeAtPixel } from '../core/timeline-scrub';
import type { TimelinePreviewClock } from '../core/timeline-preview-clock';
import { useTimelineValue } from './TimelineClock';
import { releaseTimelinePointer, type TimelinePointerCapture } from './useTimelineGestureCancellation';
import './timeline-playhead.css';

export type TimelineScrubCapture = TimelinePointerCapture & {
  x: number; shift: boolean; startX: number; startScroll: number; grabTime?: number;
  limit: number; maxScroll: number; lastScroll: number; lastTime?: number; moved: boolean; pending: boolean;
};

const halfHit = 13;

export function useTimelineScrub({ surface, capture, labelWidth, gutterWidth = labelWidth, zoom, clock, offset = 0, extent, points, snapping, busy, onSeek }: {
  surface: RefObject<HTMLDivElement | null>; capture: RefObject<TimelineScrubCapture | undefined>;
  labelWidth: number; gutterWidth?: number; zoom: number; clock: TimelinePreviewClock; offset?: number; extent: () => number; points: readonly number[]; snapping: boolean;
  busy: () => boolean; onSeek: (value: number) => void;
}) {
  const handleRef = useRef<HTMLDivElement>(null);
  const startRoom = labelWidth - gutterWidth;
  const localTime = () => Math.max(0, clock.getTime() - offset);
  const hoverSettings = useRef({ extent, busy }); hoverSettings.current = { extent, busy };
  const hoverRef = useCallback((line: HTMLDivElement | null) => {
    const scroll = line?.closest<HTMLElement>('.timeline-scroll');
    const ruler = line?.parentElement?.querySelector<HTMLElement>(':scope > :is(.timeline-ruler, .composition-ruler-main)');
    if (!line || !scroll || !ruler) return;
    let position: number | undefined, scrollAtMove = scroll.scrollLeft, topAtMove = scroll.scrollTop;
    const clear = () => { position = undefined; if (!line.hidden) line.hidden = true; };
    const refresh = () => {
      if (position === undefined) return;
      const pixels = localTime() * zoom, start = labelWidth + pixels - Math.min(halfHit, startRoom + pixels);
      const hidden = position >= start && position < start + halfHit * 2;
      if (line.hidden !== hidden) line.hidden = hidden;
    };
    const move = (event: globalThis.PointerEvent) => {
      if (!event.isPrimary || event.pointerType === 'touch' || event.buttons || capture.current || hoverSettings.current.busy()) { clear(); return; }
      const origin = scroll.getBoundingClientRect().left + scroll.clientLeft;
      const offset = event.clientX - origin, next = Math.round(event.clientX * window.devicePixelRatio) / window.devicePixelRatio - origin + scroll.scrollLeft;
      if (offset < gutterWidth || offset >= scroll.clientWidth || next < labelWidth || next > labelWidth + Math.max(hoverSettings.current.extent(), localTime()) * zoom) { clear(); return; }
      scrollAtMove = scroll.scrollLeft; topAtMove = scroll.scrollTop;
      if (position !== next) { position = next; line.style.transform = `translateX(${next}px)`; }
      refresh();
    };
    const listeners = new AbortController(), options = { signal: listeners.signal, passive: true };
    ruler.addEventListener('pointermove', move, options);
    ruler.addEventListener('pointerleave', clear, options);
    scroll.addEventListener('scroll', () => { if (scrollAtMove !== scroll.scrollLeft || topAtMove !== scroll.scrollTop) clear(); }, options);
    window.addEventListener('pointerdown', clear, { ...options, capture: true });
    window.addEventListener('pointercancel', clear, { ...options, capture: true });
    window.addEventListener('blur', clear, options);
    clear(); const unsubscribe = clock.subscribe(refresh);
    return () => { listeners.abort(); unsubscribe(); clear(); };
  }, [capture, labelWidth, gutterWidth, startRoom, zoom, clock, offset]);
  const [viewport, setViewport] = useState<{ left: number; right: number }>();
  const cancel = () => {
    const active = capture.current;
    capture.current = undefined;
    setViewport(undefined);
    releaseTimelinePointer(active);
  };
  const sync = (active: TimelineScrubCapture, element: HTMLElement) => {
    const left = element.scrollLeft + gutterWidth, right = element.scrollLeft + element.clientWidth;
    setViewport(previous => previous?.left === left && previous.right === right ? previous : { left, right });
    const delta = active.x - active.startX + (element.scrollLeft - active.startScroll);
    const pixel = active.grabTime === undefined ? active.x - element.getBoundingClientRect().left - element.clientLeft + element.scrollLeft - labelWidth : active.grabTime * zoom + delta;
    const value = active.grabTime !== undefined && delta === 0 ? active.grabTime : scrubTimeAtPixel(pixel, zoom, active.limit, snapping && !active.shift ? points : []);
    active.lastScroll = element.scrollLeft; active.pending = false;
    if (active.lastTime !== value) { active.lastTime = value; onSeek(value); }
  };
  const tick = () => {
    const active = capture.current, element = surface.current;
    if (!active || !element) return;
    if (active.moved) {
      const pointer = active.x - element.getBoundingClientRect().left - element.clientLeft;
      const delta = pointer > element.clientWidth - 26 ? Math.min(18, (pointer - element.clientWidth + 26) / 2) : pointer < gutterWidth + 20 ? -Math.min(18, (gutterWidth + 20 - pointer) / 2) : 0;
      if (delta) element.scrollLeft = Math.max(0, Math.min(active.maxScroll, element.scrollLeft + delta));
    }
    if (active.pending || active.lastScroll !== element.scrollLeft) sync(active, element);
  };
  const latestTick = useRef(tick); latestTick.current = tick;
  const dragging = !!viewport;
  useEffect(() => {
    if (!dragging) return;
    let frame: number;
    const next = () => { if (capture.current) { latestTick.current(); frame = requestAnimationFrame(next); } };
    frame = requestAnimationFrame(next); return () => cancelAnimationFrame(frame);
  }, [capture, dragging]);
  const record = (active: TimelineScrubCapture, event: PointerEvent<HTMLElement>) => {
    active.x = event.clientX; active.shift = event.shiftKey; active.pending = true;
    if (Math.abs(active.x - active.startX) > 2) active.moved = true;
  };
  const events = {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      const element = surface.current;
      if (!element || capture.current || busy() || event.button !== 0 || !event.isPrimary) return;
      if (event.clientX < element.getBoundingClientRect().left + element.clientLeft + gutterWidth) return;
      const grab = event.target instanceof Node && handleRef.current?.contains(event.target);
      event.preventDefault(); event.stopPropagation();
      handleRef.current?.focus({ preventScroll: true });
      event.currentTarget.setPointerCapture(event.pointerId);
      const time = localTime();
      const active: TimelineScrubCapture = {
        element: event.currentTarget, pointerId: event.pointerId, startX: event.clientX, x: event.clientX, shift: event.shiftKey,
        startScroll: element.scrollLeft, lastScroll: element.scrollLeft, maxScroll: element.scrollWidth - element.clientWidth,
        limit: Math.max(extent(), time), grabTime: grab ? time : undefined, moved: false, pending: false,
      };
      capture.current = active; sync(active, element);
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      if (capture.current?.pointerId === event.pointerId) record(capture.current, event);
    },
    onPointerUp: (event: PointerEvent<HTMLElement>) => {
      const active = capture.current, element = surface.current;
      if (!active || active.pointerId !== event.pointerId) return;
      if (element) { record(active, event); sync(active, element); }
      cancel();
    },
  };
  const reveal = (value: number) => {
    const element = surface.current; if (!element) return;
    const x = labelWidth + value * zoom - element.scrollLeft;
    if (x < gutterWidth + 13) element.scrollLeft += x - gutterWidth - 13;
    else if (x > element.clientWidth - 13) element.scrollLeft += x - element.clientWidth + 13;
  };
  return { handleRef, hoverRef, viewport, events, cancel, reveal, startRoom, busy: () => busy() || !!capture.current };
}

export function TimelinePlayheadLine({ clock, offset = 0, labelWidth, zoom, className }: { clock: TimelinePreviewClock; offset?: number; labelWidth: number; zoom: number; className: string }) {
  const time = useTimelineValue(clock, value => Math.max(0, value - offset));
  return <div className={className + ' timeline-scrub-line'} style={{ left: labelWidth, transform: `translateX(${time * zoom}px)` }} aria-hidden="true" />;
}

export function TimelinePlayhead({ controller, label, labelWidth, clock, offset = 0, zoom, extent, end, onSeek }: {
  controller: ReturnType<typeof useTimelineScrub>; label: string; labelWidth: number; clock: TimelinePreviewClock; offset?: number; zoom: number;
  extent: number; end: number; onSeek: (value: number) => void;
}) {
  const time = useTimelineValue(clock, value => Math.max(0, value - offset));
  const { viewport } = controller, pixels = time * zoom, position = labelWidth + pixels, code = formatScrubTime(time);
  const anchor = Math.min(halfHit, controller.startRoom + pixels), capInset = Math.min(6, controller.startRoom + pixels);
  const width = `(${code.length}ch + 12px)`;
  const hintLeft = viewport && `clamp(${viewport.left + 2}px, ${position < (viewport.left + viewport.right) / 2 ? `${position + 12}px` : `calc(${position - 12}px - ${width})`}, calc(${viewport.right - 2}px - ${width}))`;
  return <>
    <div ref={controller.handleRef} className="timeline-scrub-handle" role="slider" tabIndex={0} aria-label={label} aria-valuemin={0} aria-valuemax={Math.max(extent, time)} aria-valuenow={Number(time.toFixed(3))} aria-valuetext={code} data-dragging={!!viewport}
      style={{ left: labelWidth, transform: `translateX(${pixels}px)`, '--scrub-anchor': anchor + 'px' } as CSSProperties} title="拖动播放头定位；Shift 暂时不吸附" onKeyDown={event => {
        if (controller.busy() || event.nativeEvent.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
        const step = event.shiftKey ? 1 : .05;
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? end : event.key === 'ArrowLeft' ? time - step : event.key === 'ArrowRight' ? time + step : undefined;
        if (next === undefined) return;
        const value = Math.min(Math.max(extent, time), Math.max(0, Math.round(next * 1000) / 1000));
        event.preventDefault(); event.stopPropagation(); controller.reveal(value); onSeek(value);
      }}><svg className="timeline-scrub-grip" width="12" height="18" viewBox="0 0 12 18" style={{ left: anchor - capInset }} aria-hidden="true"><polygon points={`1.5,1.5 10.5,1.5 10.5,12 ${Math.max(1.5, capInset)},16.5 1.5,12`} /></svg></div>
    {hintLeft && <div className="timeline-scrub-timecode" aria-hidden="true" style={{ left: hintLeft }}>{code}</div>}
  </>;
}
