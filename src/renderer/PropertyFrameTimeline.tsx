import { useMemo, useRef, useState } from 'react';
import type { VisualObject } from '../core/model';
import { editCurveKeyframe, keyframeCopyTime, type CurveEdit, type KeyframeEdit } from '../core/timeline-keyframe-edit';
import { focusEditedKeyframe, useKeyframeContextMenu, type KeyframeMenuTarget } from './KeyframeContextMenu';
import { releaseTimelinePointer, useTimelineGestureCancellation, type TimelinePointerCapture } from './useTimelineGestureCancellation';
import type { ParameterMenuAction } from './ParameterContextMenu';

type Frames = NonNullable<NonNullable<VisualObject['curves']>['x']>;
export function PropertyFrameTimeline({ frames, duration, label, start, onChange, onSeek, onSelect, zoom, unit = '秒', labelWidth = 130, maxTime = Infinity, context, readOnly = false, extraActions, fineTiming = false }: { frames: Frames; duration: number; label: string; start: number; onChange: (frames: Frames, edit: CurveEdit, index: number, focusAt?: number) => boolean | void; onSeek?: (time: number) => void; onSelect?: () => void; zoom?: number; unit?: string; labelWidth?: number; maxTime?: number; context?: unknown; readOnly?: boolean; extraActions?: (index: number) => ParameterMenuAction[]; fineTiming?: boolean }) {
  // Some callers resolve equivalent frame arrays on every render. Compare their
  // content, while retaining an explicit owner revision for project/undo changes.
  const frameValues = useMemo(() => JSON.stringify(frames), [frames]);
  const revision = useMemo(() => ({}), [context, frameValues, duration, label, start, zoom, unit, labelWidth, maxTime, readOnly, fineTiming]);
  const keyMenu = useKeyframeContextMenu(revision);
  const lane = useRef<HTMLDivElement>(null);
  const gesture = useRef<(TimelinePointerCapture & { index: number; x: number; at: number; scale: number; value: number; moved: boolean; revision: object }) | undefined>(undefined);
  const [draft, setDraft] = useState<{ index: number; at: number }>();
  const end = useMemo(() => Math.max(1, duration, ...frames.map(frame => frame.at)), [duration, frames]);
  const cancel = () => { const current = gesture.current; gesture.current = undefined; setDraft(undefined); releaseTimelinePointer(current); };
  useTimelineGestureCancellation(cancel, () => [gesture.current], [revision]);
  const bounded = (at: number) => Math.max(0, Math.min(at, maxTime));
  const commit = (index: number, at: number) => {
    const next = bounded(at);
    if (readOnly || next === frames[index]?.at) return;
    if (onChange(frames.map((frame, frameIndex) => frameIndex === index ? { ...frame, at: next } : frame), { kind: 'move', index }, index, next) !== false && fineTiming) {
      onSeek?.(start + next); focusEditedKeyframe(lane.current, '.property-frame-marker', next);
    }
  };
  const copyStep = unit === '%' ? 1 : unit === '寿命比例' ? .05 : .1;
  const apply = (index: number, operation: KeyframeEdit) => {
    if (readOnly) return;
    const result = editCurveKeyframe(frames, index, operation, maxTime, copyStep);
    if (!result) return;
    const owner = lane.current;
    if (onChange(result.frames, operation, index, result.focusAt) === false) return;
    if (result.focusAt !== undefined && operation.kind !== 'easing') onSeek?.(start + result.focusAt);
    if (operation.kind !== 'easing') focusEditedKeyframe(owner, '.property-frame-marker', result.focusAt);
  };
  const targets = (index: number): KeyframeMenuTarget[] => {
    if (gesture.current) return [];
    onSelect?.(); onSeek?.(start + frames[index].at);
    return [{ label: `${label} · 帧 ${index + 1}`, easing: frames[index].easing,
    onEasing: readOnly ? undefined : easing => apply(index, { kind: 'easing', easing }),
    extraActions: readOnly ? undefined : extraActions?.(index),
    onDuplicate: !readOnly && frames.length < 64 && keyframeCopyTime(frames.map(frame => frame.at), index, maxTime, copyStep) !== undefined ? () => apply(index, { kind: 'duplicate' }) : undefined,
    onDelete: readOnly ? undefined : () => apply(index, { kind: 'delete' }),
    }];
  };
  const move = (x: number) => {
    const g = gesture.current; if (!g) return;
    if (g.revision !== revision) { cancel(); return; }
    if (Math.abs(x - g.x) >= 3) g.moved = true;
    if (!g.moved) return;
    const ticks = fineTiming ? 100 : 20;
    const next = bounded(Math.round((g.at + (x - g.x) / g.scale) * ticks) / ticks);
    if (g.value === next) return;
    g.value = next;
    setDraft({ index: g.index, at: g.value });
  };
  return <div ref={lane} tabIndex={-1} aria-label={`${label}关键帧时间轴`} className={'property-frame-timeline' + (zoom ? ' property-frame-shared' : '')}>
    {!zoom && <div className="composition-ruler"><span>0 {unit}</span><span>{end.toFixed(2)} {unit}</span></div>}
    <div className="property-frame-track">
      {frames.map((frame, index) => { const at = draft?.index === index ? draft.at : frame.at;
        return <button type="button" key={index} className="property-frame-marker" aria-label={`${label}时间轴帧 ${index + 1}`} aria-haspopup="menu" aria-keyshortcuts="Shift+F10 ContextMenu Enter Space ArrowLeft ArrowRight Delete" data-easing={frame.easing} data-frame-mode={frame.mode} data-time={at} data-absolute-time={start + at} title={`${(zoom ? start + at : at).toFixed(2)} ${unit}${extraActions ? frame.mode === 'fixed' ? ' · 固定' : ' · 叠加' : ''}；右键编辑关键帧`} style={{ left: zoom ? labelWidth + (start + at) * zoom : `${at / end * 100}%` }}
          onContextMenu={event => keyMenu.onContextMenu(event, targets(index))}
          onPointerDown={event => { if (event.button !== 0 || !event.isPrimary || gesture.current) return; const scale = zoom ?? event.currentTarget.parentElement!.getBoundingClientRect().width / end; if (scale <= 0) return; event.preventDefault(); event.stopPropagation(); event.currentTarget.focus({ preventScroll: true }); if (readOnly) { onSeek?.(start + frame.at); return; } event.currentTarget.setPointerCapture(event.pointerId); gesture.current = { index, x: event.clientX, at: frame.at, value: frame.at, scale, moved: false, revision, element: event.currentTarget, pointerId: event.pointerId }; }}
          onPointerMove={event => { if (gesture.current?.index === index && gesture.current.pointerId === event.pointerId) move(event.clientX); }}
          onPointerUp={event => { const g = gesture.current; if (!g || g.index !== index || g.pointerId !== event.pointerId) return; move(event.clientX); if (gesture.current !== g) return; cancel(); if (g.moved) commit(index, g.value); else onSeek?.(start + g.at); }}
          onKeyDown={event => {
            if (keyMenu.onKeyDown(event, () => targets(index))) return;
            if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
            if (gesture.current) return;
            if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); event.stopPropagation(); if (!event.repeat) apply(index, { kind: 'delete' }); }
            if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); event.stopPropagation(); const step = (event.shiftKey ? 1 : .1) * (fineTiming ? .1 : 1); commit(index, Math.max(0, Math.round((at + (event.key === 'ArrowLeft' ? -1 : 1) * step) * 100) / 100)); }
            if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); if (!event.repeat) onSeek?.(start + at); }
          }}>◆</button>;
      })}
    </div>
    {keyMenu.menu}
    {!zoom && <p className="muted">拖动菱形或用方向键调整{unit === '秒' ? '时间' : unit}，{onSeek ? 'Enter 定位，' : ''}Esc 取消拖动。</p>}
  </div>;
}
