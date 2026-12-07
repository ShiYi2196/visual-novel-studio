import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent } from 'react';
import { ChevronDown, ChevronRight, Diamond, DiamondPlus, Layers, SkipBack, SkipForward } from 'lucide-react';
import type { UiAnimationProperty } from '../core/ui-animation';
import { animationEditTime, type UiMotionKey } from '../core/ui-animation-timeline';
import { uiMotionPresetCanvasValue, type UiMotionDragHandle } from '../core/ui-motion-drag-preview';
import { timelineRulerScale } from '../core/timeline-ruler';
import { formatScrubTime } from '../core/timeline-scrub';
import { keyframeCopyTime } from '../core/timeline-keyframe-edit';
import type { UiAnimationClock } from './UiAnimationClock';
import { useUiMotionCanvasValue, useUiMotionDragPreview, useUiMotionDragSession } from './UiMotionDragPreview';
import { useTimelineValue } from './TimelineClock';
import { NumberInput } from './NumberInput';
import { TimelineRulerTicks } from './TimelineRulerTicks';
import { TimelinePlayhead, TimelinePlayheadLine, useTimelineScrub, type TimelineScrubCapture } from './TimelinePlayhead';
import { TimelineZoomTools } from './TimelineZoomTools';
import { timelineSpaceShortcut } from './TimelineKeyboard';
import { focusEditedKeyframe, useKeyframeContextMenu, type KeyframeMenuTarget } from './KeyframeContextMenu';
import { releaseTimelinePointer, useTimelineGestureCancellation, type TimelinePointerCapture } from './useTimelineGestureCancellation';
import './ui-motion-timeline.css';

export interface MotionTimelineTrack { id: string; group: string; owner: string; label: string; componentId?: string; property?: UiAnimationProperty; presetCanvasBase?: number; keys: readonly (UiMotionKey & { id: string })[]; sample(time: number): number; min?: number; max?: number }
interface TimelineProps {
  scope: 'page' | 'preset'; player: UiAnimationClock; tracks: readonly MotionTimelineTrack[]; selectedTrack?: string; selectedKey?: string; readOnly?: boolean;
  selectedOwner?: string; ownerName?: string;
  select(trackId: string, keyId?: string): void; record(trackId: string, at: number, value?: number): boolean;
  edit(trackId: string, keyId: string, patch: Partial<UiMotionKey>): boolean; remove(trackId: string, keyId: string): boolean;
  duplicate(trackId: string, keyId: string): boolean;
}
type KeyDrag = TimelinePointerCapture & { row: MotionTimelineTrack; id: string; before: number; at: number; startX: number; scroll: number; preview?: UiMotionDragHandle };
const readable = (time: number) => Number(time.toFixed(4));
const leadingInset = 16;

function MotionTimelineTools({ player, scope, track, readOnly, record, points }: Pick<TimelineProps, 'player' | 'scope' | 'readOnly' | 'record'> & { track?: MotionTimelineTrack; points: readonly number[] }) {
  const time = useTimelineValue(player.clock, current => current), at = animationEditTime(time, player.duration, track?.keys);
  const preview = useUiMotionDragPreview();
  const dragged = track && preview && preview.trackId === track.id && preview.previewTime === time ? track.keys.find(key => key.id === preview.keyId && key.time === preview.originalTime) : undefined;
  const absolute = useUiMotionCanvasValue(track?.componentId, time, track?.property);
  const canvasValue = scope === 'preset' ? uiMotionPresetCanvasValue(track?.property, track?.presetCanvasBase, absolute) : absolute;
  const value = canvasValue ?? dragged?.value ?? track?.sample(time), transient = absolute !== undefined || !!dragged;
  const existing = track?.keys.some(key => key.time === at), canRecord = !!track && !readOnly && !transient && (existing || track.keys.length < 1024);
  return <div className="ui-motion-time-tools"><button type="button" className="icon-button" aria-label="回到起点" title="回到起点" onClick={() => player.seek(0)}><SkipBack size={14}/></button>
    <label>播放头<NumberInput aria-label={scope === 'page' ? '动画播放头秒数' : '预设播放头秒数'} min={0} max={player.duration} step={.01} value={readable(time)} onChange={event => player.seek(event.currentTarget.valueAsNumber)}/><span>秒</span></label>
    <button type="button" className="icon-button" title="下一个关键帧" aria-label="下一个关键帧" disabled={!points.some(point => point > time)} onClick={() => player.seek(points.find(point => point > time) ?? player.duration)}><SkipForward size={14}/></button>
    {track && <><label title={track.label}>当前值<NumberInput aria-label="播放头属性值" data-project-history="true" undoWithProject data-preset-number={scope === 'preset' ? value : undefined} value={value} min={track.min} max={track.max} disabled={readOnly || player.playing || transient} step={.01} onChange={event => record(track.id, at, event.currentTarget.valueAsNumber)}/></label>
    <button type="button" className="icon-button" disabled={!canRecord || player.playing} title="在播放头添加或选择关键帧" aria-label={scope === 'page' ? '在播放头添加关键帧' : '在预设播放头添加关键帧'} onClick={() => record(track.id, at)}><DiamondPlus size={15}/></button></>}
  </div>;
}

export function UiMotionTimeline({ scope, player, tracks, selectedTrack, selectedKey, selectedOwner, ownerName, readOnly, select, record, edit, remove, duplicate }: TimelineProps) {
  const surface = useRef<HTMLDivElement>(null), scrub = useRef<TimelineScrubCapture | undefined>(undefined), drag = useRef<KeyDrag | undefined>(undefined);
  const session = useUiMotionDragSession();
  const endLabel = useRef<HTMLSpanElement>(null), [endLabelWidth, setEndLabelWidth] = useState(52);
  const [viewWidth, setViewWidth] = useState(600), [zoomPercent, setZoom] = useState(100), [autoFit, setFit] = useState(true);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const menu = useKeyframeContextMenu(useMemo(() => ({ tracks, readOnly }), [tracks, readOnly]));
  const duration = player.duration, labelWidth = Math.max(64, Math.min(160, Math.floor(viewWidth * .28))), origin = labelWidth + leadingInset;
  const endText = Number.isSafeInteger(Math.round(duration * 100)) && Math.round(duration * 100) / 100 === duration ? formatScrubTime(duration).replace(/\.00$/, '') : `${duration}s`;
  const trailingInset = Math.max(16, endLabelWidth + 16), available = Math.max(64, viewWidth - origin - trailingInset);
  const extent = duration || 1, timeWidth = Math.max(1, available * zoomPercent / 100), zoom = timeWidth / extent;
  const scale = useMemo(() => timelineRulerScale(zoom), [zoom]);
  const selected = tracks.find(item => item.id === selectedTrack);
  const groups = useMemo(() => { const result = new Map<string, MotionTimelineTrack[]>(); for (const row of tracks) { const group = result.get(row.group) ?? []; group.push(row); result.set(row.group, group); } return [...result]; }, [tracks]);
  const untrackedOwner = selectedOwner && !groups.some(([group]) => group === selectedOwner);
  const activeGroup = useRef<HTMLDivElement>(null);
  const points = useMemo(() => [...new Set(tracks.flatMap(row => row.keys.map(key => key.time)))].sort((left, right) => left - right), [tracks]);
  useLayoutEffect(() => {
    const target = surface.current, text = endLabel.current; if (!target || !text) return;
    const update = () => { setViewWidth(target.clientWidth); setEndLabelWidth(Math.ceil(text.offsetWidth)); };
    update(); const observer = new ResizeObserver(update); observer.observe(target); observer.observe(text); return () => observer.disconnect();
  }, [endText]);
  useLayoutEffect(() => { if (!selected) return; setCollapsed(previous => { if (!previous.has(selected.group)) return previous; const next = new Set(previous); next.delete(selected.group); return next; }); }, [selected?.group, selectedKey]);
  useLayoutEffect(() => {
    const container = surface.current, group = activeGroup.current;
    if (!container || !group) return;
    const bounds = container.getBoundingClientRect(), heading = group.getBoundingClientRect(), ruler = container.querySelector('.ui-motion-ruler');
    const top = bounds.top + (ruler?.clientHeight ?? 0);
    if (heading.top < top) container.scrollTop += heading.top - top;
    else if (heading.bottom > bounds.top + container.clientHeight) container.scrollTop += heading.bottom - bounds.top - container.clientHeight;
  }, [selectedOwner, untrackedOwner]);
  const controller = useTimelineScrub({ surface, capture: scrub, labelWidth: origin, gutterWidth: labelWidth, zoom, clock: player.clock, extent: () => duration, points, snapping: true, busy: () => !!drag.current, onSeek: player.seek });
  const finishDrag = (mode: 'commit' | 'cancel' | 'leave') => {
    const active = drag.current; if (!active) return;
    drag.current = undefined; active.preview?.finish(); active.element.style.removeProperty('--motion-key-drag-x'); releaseTimelinePointer(active);
    if (mode === 'cancel' || mode === 'commit' && active.at !== active.before && !edit(active.row.id, active.id, { time: active.at })) player.seek(active.before);
  };
  useLayoutEffect(() => () => finishDrag('leave'), []);
  useLayoutEffect(() => {
    const active = drag.current;
    if (active && (active.row.id !== selectedTrack || active.id !== selectedKey || collapsed.has(active.row.group) || !tracks.includes(active.row))) finishDrag('leave');
  }, [selectedTrack, selectedKey, tracks, collapsed]);
  useTimelineGestureCancellation(() => { finishDrag('cancel'); if (scrub.current) controller.cancel(); }, () => [drag.current, scrub.current], [tracks, zoom, readOnly, player.clock, duration]);
  const choose = (row: MotionTimelineTrack, key: MotionTimelineTrack['keys'][number]) => { select(row.id, key.id); player.seek(key.time); };
  const coordinate = (event: MouseEvent<HTMLElement>) => animationEditTime((event.clientX - event.currentTarget.getBoundingClientRect().left) / zoom, duration);
  const trackDrag = (event: PointerEvent<HTMLButtonElement>) => {
    const active = drag.current; if (!active || active.pointerId !== event.pointerId) return;
    const dx = event.clientX - active.startX + (surface.current?.scrollLeft ?? 0) - active.scroll;
    if (Math.abs(dx) < 2 && active.at === active.before) return;
    const at = dx === 0 ? active.before : animationEditTime(active.before + dx / zoom, duration);
    if (at === active.at || !Number.isFinite(at)) return;
    active.at = at; active.element.style.setProperty('--motion-key-drag-x', `${at * zoom}px`); active.preview?.move(at); player.seek(at);
  };
  const keyMenu = (row: MotionTimelineTrack, key: MotionTimelineTrack['keys'][number], lane: HTMLElement | null): KeyframeMenuTarget[] => {
    choose(row, key);
    const index = row.keys.indexOf(key), at = keyframeCopyTime(row.keys.map(item => item.time), index, duration);
    return [{ label: `${row.owner} · ${row.label} · ${readable(key.time)} 秒`, easing: key.easing,
      onEasing: readOnly ? undefined : easing => { edit(row.id, key.id, { easing }); },
      onDuplicate: readOnly || row.keys.length >= 1024 || at === undefined ? undefined : () => { if (duplicate(row.id, key.id)) focusEditedKeyframe(lane, '[data-time]', at); },
      onDelete: readOnly || row.keys.length <= 1 ? undefined : () => { const next = row.keys[index + 1] ?? row.keys[index - 1]; if (remove(row.id, key.id)) { choose(row, next); focusEditedKeyframe(lane, '[data-time]', next.time); } },
    }];
  };
  return <div className="ui-motion-sheet" data-ui-motion-timeline={scope} tabIndex={-1} onKeyDown={event => { if (timelineSpaceShortcut(event)) { event.preventDefault(); event.stopPropagation(); if (!event.repeat) player.playback(); } }}>
    <div className="ui-motion-tools timeline-toolbar"><MotionTimelineTools player={player} scope={scope} track={selected} readOnly={readOnly} record={record} points={points}/><TimelineZoomTools scope="root" zoom={zoomPercent} autoFit={autoFit} onZoom={value => { setFit(false); setZoom(value); }} onFit={() => { setFit(true); setZoom(100); if (surface.current) surface.current.scrollLeft = 0; }}/></div>
    <div ref={surface} className="timeline-scroll ui-motion-scroll"><div className="ui-motion-lanes" style={{ width: Math.max(viewWidth, origin + timeWidth + trailingInset), '--motion-label': `${labelWidth}px`, '--motion-inset': `${leadingInset}px`, '--motion-width': `${timeWidth}px`, '--motion-grid': `${scale.spacing}px` } as CSSProperties}>
      <div className="timeline-ruler ui-motion-ruler" aria-label={scope === 'page' ? '动画时间标尺' : '预设时间标尺'} {...controller.events}><span className="ui-motion-gutter">轨道</span><TimelineRulerTicks labelWidth={origin} end={duration} scale={scale} terminal={{ text: endText, ref: endLabel, clearance: trailingInset }}/><TimelinePlayhead controller={controller} label={scope === 'page' ? '动画播放头' : '预设预演播放头'} clock={player.clock} labelWidth={origin} zoom={zoom} extent={duration} end={duration} onSeek={player.seek}/></div>
      {untrackedOwner && <div className="ui-motion-group" data-motion-group={selectedOwner} data-selected-owner="true"><div ref={activeGroup} className="ui-motion-group-heading ui-motion-untracked"><span className="ui-motion-gutter" title={ownerName}><Layers size={12}/><span>{ownerName}</span></span><small>未添加属性轨道</small></div></div>}
      {groups.map(([group, rows]) => <div key={group} className="ui-motion-group" data-motion-group={group} data-selected-owner={group === selectedOwner || undefined}><div ref={group === selectedOwner ? activeGroup : undefined} className="ui-motion-group-heading"><button className="ui-motion-gutter" type="button" aria-expanded={!collapsed.has(group)} title={rows[0].owner} onClick={() => setCollapsed(previous => { const next = new Set(previous); if (next.has(group)) next.delete(group); else next.add(group); return next; })}>{collapsed.has(group) ? <ChevronRight size={12}/> : <ChevronDown size={12}/>}<Layers size={12}/><span>{rows[0].owner}</span></button></div>
        {!collapsed.has(group) && rows.map(row => <div key={row.id} data-animation-track={row.id} className={'ui-motion-row ui-animation-track' + (selectedTrack === row.id ? ' selected' : '')}>
          <button type="button" className="ui-motion-gutter ui-animation-track-label" title={row.owner + ' · ' + row.label} aria-pressed={selectedTrack === row.id} onClick={() => { player.pause(); select(row.id); }}><Diamond size={10}/><span>{row.label}</span></button>
          <div className="ui-motion-lane ui-animation-lane" tabIndex={-1} onClick={event => { if (event.target !== event.currentTarget) return; select(row.id); player.seek(coordinate(event)); }} onDoubleClick={event => { if (!readOnly && event.target === event.currentTarget) record(row.id, coordinate(event)); }}>
            {row.keys.map(key => <button type="button" key={key.id} data-animation-key={key.id} data-time={key.time} className={'ui-motion-key ui-animation-key' + (selectedTrack === row.id && selectedKey === key.id ? ' selected' : '')} aria-pressed={selectedTrack === row.id && selectedKey === key.id} title={`${row.label} · ${readable(key.time)} 秒 · ${key.value}`} aria-label={`${row.owner} · ${row.label} · ${readable(key.time)} 秒关键帧`} style={{ left: `var(--motion-key-drag-x, ${key.time * zoom}px)` }}
              onClick={event => { event.stopPropagation(); if (!event.detail) choose(row, key); }} onContextMenu={event => menu.onContextMenu(event, keyMenu(row, key, event.currentTarget.parentElement))} onPointerDown={event => { if (event.button || !event.isPrimary || drag.current || scrub.current) return; event.stopPropagation(); choose(row, key); if (readOnly) return; event.currentTarget.setPointerCapture(event.pointerId); drag.current = { row, id: key.id, before: key.time, at: key.time, startX: event.clientX, scroll: surface.current?.scrollLeft ?? 0, pointerId: event.pointerId, element: event.currentTarget, preview: session?.begin(row.id, key, row.keys, duration) }; }} onPointerMove={trackDrag} onPointerUp={event => { if (drag.current?.pointerId !== event.pointerId) return; trackDrag(event); finishDrag('commit'); }} onKeyDown={event => {
                if (menu.onKeyDown(event, () => keyMenu(row, key, event.currentTarget.parentElement))) return;
                if (readOnly || event.nativeEvent.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
                if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); event.stopPropagation(); if (!event.repeat) keyMenu(row, key, event.currentTarget.parentElement)[0].onDelete?.(); }
                if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); event.stopPropagation(); const lane = event.currentTarget.parentElement, at = animationEditTime(key.time + (event.key === 'ArrowRight' ? 1 : -1) * (event.shiftKey ? .1 : .01), duration); if (at !== key.time && edit(row.id, key.id, { time: at })) focusEditedKeyframe(lane, '[data-time]', at); }
              }}><Diamond size={12} strokeWidth={1.7} fill="currentColor"/></button>)}
          </div></div>)}
      </div>)}
      {!tracks.length && !untrackedOwner && <p className="ui-motion-empty">尚无属性轨道</p>}
      <TimelinePlayheadLine className="ui-motion-head-line" labelWidth={origin} zoom={zoom} clock={player.clock}/><div ref={controller.hoverRef} className="timeline-scrub-guide" aria-hidden="true" hidden/>
    </div></div>
    {menu.menu}
  </div>;
}
