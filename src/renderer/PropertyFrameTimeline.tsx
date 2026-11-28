import { useMemo, useRef, useState } from 'react';
import type { VisualObject } from '../core/model';
import { releaseTimelinePointer, useTimelineGestureCancellation, type TimelinePointerCapture } from './useTimelineGestureCancellation';

type Frames = NonNullable<NonNullable<VisualObject['curves']>['x']>;
export function PropertyFrameTimeline({ frames, duration, label, start, onChange, onSeek, zoom, unit = '秒', labelWidth = 130, maxTime = Infinity, context }: { frames: Frames; duration: number; label: string; start: number; onChange: (frames: Frames) => void; onSeek?: (time: number) => void; zoom?: number; unit?: string; labelWidth?: number; maxTime?: number; context?: unknown }) {
  // Some callers resolve equivalent frame arrays on every render. Compare their
  // content, while retaining an explicit owner revision for project/undo changes.
  const frameValues = useMemo(() => JSON.stringify(frames), [frames]);
  const revision = useMemo(() => ({}), [context, frameValues, duration, label, start, zoom, unit, labelWidth, maxTime]);
  const gesture = useRef<(TimelinePointerCapture & { index: number; x: number; at: number; scale: number; value: number; moved: boolean; revision: object }) | undefined>(undefined);
  const [draft, setDraft] = useState<{ index: number; at: number }>();
  const end = useMemo(() => Math.max(1, duration, ...frames.map(frame => frame.at)), [duration, frames]);
  const cancel = () => { const current = gesture.current; gesture.current = undefined; setDraft(undefined); releaseTimelinePointer(current); };
  useTimelineGestureCancellation(cancel, () => [gesture.current], [revision]);
  const bounded = (at: number) => Math.max(0, Math.min(at, maxTime));
  const commit = (index: number, at: number) => {
    const next = bounded(at);
    if (next !== frames[index]?.at) onChange(frames.map((frame, frameIndex) => frameIndex === index ? { ...frame, at: next } : frame));
  };
  const move = (x: number) => {
    const g = gesture.current; if (!g) return;
    if (g.revision !== revision) { cancel(); return; }
    if (Math.abs(x - g.x) >= 3) g.moved = true;
    if (!g.moved) return;
    const next = bounded(Math.round((g.at + (x - g.x) / g.scale) * 20) / 20);
    if (g.value === next) return;
    g.value = next;
    setDraft({ index: g.index, at: g.value });
  };
  return <div aria-label={`${label}关键帧时间轴`} className={'property-frame-timeline' + (zoom ? ' property-frame-shared' : '')}>
    {!zoom && <div className="composition-ruler"><span>0 {unit}</span><span>{end.toFixed(2)} {unit}</span></div>}
    <div className="property-frame-track">
      {frames.map((frame, index) => { const at = draft?.index === index ? draft.at : frame.at;
        return <button type="button" key={index} className="property-frame-marker" aria-label={`${label}时间轴帧 ${index + 1}`} aria-keyshortcuts={onSeek ? 'Enter Space ArrowLeft ArrowRight Delete' : 'ArrowLeft ArrowRight Delete'} data-time={at} data-absolute-time={start + at} title={`${(zoom ? start + at : at).toFixed(2)} ${unit}；拖动或用方向键调整，${onSeek ? 'Enter 定位，' : ''}Esc 取消`} style={{ left: zoom ? labelWidth + (start + at) * zoom : `${at / end * 100}%` }}
          onPointerDown={event => { if (event.button !== 0 || !event.isPrimary || gesture.current) return; const scale = zoom ?? event.currentTarget.parentElement!.getBoundingClientRect().width / end; if (scale <= 0) return; event.preventDefault(); event.stopPropagation(); event.currentTarget.focus({ preventScroll: true }); event.currentTarget.setPointerCapture(event.pointerId); gesture.current = { index, x: event.clientX, at: frame.at, value: frame.at, scale, moved: false, revision, element: event.currentTarget, pointerId: event.pointerId }; }}
          onPointerMove={event => { if (gesture.current?.index === index && gesture.current.pointerId === event.pointerId) move(event.clientX); }}
          onPointerUp={event => { const g = gesture.current; if (!g || g.index !== index || g.pointerId !== event.pointerId) return; move(event.clientX); if (gesture.current !== g) return; cancel(); if (g.moved) commit(index, g.value); else onSeek?.(start + g.at); }}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
            if (gesture.current) return;
            if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); event.stopPropagation(); onChange(frames.filter((_, i) => i !== index)); }
            if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); event.stopPropagation(); commit(index, Math.max(0, Math.round((at + (event.key === 'ArrowLeft' ? -1 : 1) * (event.shiftKey ? 1 : .1)) * 100) / 100)); }
            if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); if (!event.repeat) onSeek?.(start + at); }
          }}>◆</button>;
      })}
    </div>
    {!zoom && <p className="muted">拖动菱形或用方向键调整{unit === '秒' ? '时间' : unit}，{onSeek ? 'Enter 定位，' : ''}Esc 取消拖动。</p>}
  </div>;
}
