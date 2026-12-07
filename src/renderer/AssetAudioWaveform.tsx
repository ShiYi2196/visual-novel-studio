import { useEffect, useLayoutEffect, useRef, type PointerEvent } from 'react';
import { changeAudioEdits, type AudioEdits } from '../core/asset-audio-edit';
import { waveformPeakBetween, type WaveformData } from './audio-waveform';

export function AssetAudioWaveform({ data, edits, position, disabled, onChange, onSeek, begin, finish }: {
  data: WaveformData; edits: AudioEdits; position: number; disabled: boolean;
  onChange: (patch: Partial<AudioEdits>) => void; onSeek: (time: number) => void; begin: () => void; finish: (cancel?: boolean) => void;
}) {
  const surface = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null);
  const gesture = useRef<{ pointer: number; start: number; mode: string; moved: boolean } | undefined>(undefined);
  const current = useRef({ edits, onChange, begin, finish, onSeek }); current.current = { edits, onChange, begin, finish, onSeek };
  useEffect(() => {
    const cancel = () => { if (gesture.current) { const pointer = gesture.current.pointer; gesture.current = undefined; current.current.finish(true); if (surface.current?.hasPointerCapture(pointer)) surface.current.releasePointerCapture(pointer); } };
    window.addEventListener('blur', cancel); return () => { window.removeEventListener('blur', cancel); cancel(); };
  }, []);
  useLayoutEffect(() => {
    const element = surface.current!, image = canvas.current!;
    const draw = () => {
      const bounds = element.getBoundingClientRect(), ratio = Math.min(2, devicePixelRatio || 1), style = getComputedStyle(element);
      image.width = Math.max(1, Math.round(bounds.width * ratio)); image.height = Math.max(1, Math.round(bounds.height * ratio));
      const context = image.getContext('2d'); if (!context) return;
      context.scale(ratio, ratio); context.fillStyle = style.getPropertyValue('--editor-accent').trim() || '#79b9cc';
      for (let pixel = 0; pixel < bounds.width; pixel++) {
        const peak = waveformPeakBetween(data, pixel / bounds.width * data.duration, (pixel + 1) / bounds.width * data.duration);
        const height = Math.max(1, Math.min(1, peak) * (bounds.height - 26));
        context.fillRect(pixel, (bounds.height - height) / 2, 1, height);
      }
    };
    draw(); const observer = new ResizeObserver(draw); observer.observe(element);
    const theme = new MutationObserver(draw); theme.observe(document.documentElement, { attributes: true });
    return () => { observer.disconnect(); theme.disconnect(); };
  }, [data]);
  const time = (event: PointerEvent<HTMLDivElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    return Math.max(0, Math.min(data.duration, (event.clientX - bounds.left) / bounds.width * data.duration));
  };
  const drag = (event: PointerEvent<HTMLDivElement>) => {
    const active = gesture.current; if (!active || active.pointer !== event.pointerId) return;
    const target = time(event);
    if (Math.abs(target - active.start) > data.duration / 500) active.moved = true;
    if (active.mode === 'start' || active.mode === 'end') onChange({ [active.mode]: target });
    else if (active.moved) onChange({ start: Math.min(active.start, target), end: Math.max(active.start, target) });
  };
  return <div className="asset-audio-wave-area">
    <div ref={surface} className="asset-audio-wave" role="group" aria-label="音频波形选区" tabIndex={0} data-start={edits.start} data-end={edits.end} data-position={position}
      onKeyDown={event => {
        if (event.key === 'Escape' && gesture.current) { event.preventDefault(); event.stopPropagation(); const pointer = gesture.current.pointer; gesture.current = undefined; finish(true); if (surface.current?.hasPointerCapture(pointer)) surface.current.releasePointerCapture(pointer); return; }
        if (disabled || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
        event.preventDefault(); event.stopPropagation();
        const edge = (event.target as HTMLElement).dataset.audioEdge as 'start' | 'end' | undefined;
        const amount = (event.key === 'ArrowLeft' ? -1 : 1) * (event.shiftKey ? 1 : .01);
        if (edge) { begin(); onChange(changeAudioEdits(edits, { [edge]: edits[edge] + amount }, data.duration)); finish(); }
        else onSeek(Math.max(edits.start, Math.min(edits.end, position + amount)));
      }}
      onPointerDown={event => {
        if (disabled || event.button !== 0 || !event.isPrimary) return;
        const handle = (event.target as HTMLElement).closest<HTMLElement>('[data-audio-edge]');
        event.preventDefault(); (handle ?? event.currentTarget).focus({ preventScroll: true }); event.currentTarget.setPointerCapture(event.pointerId); begin();
        gesture.current = { pointer: event.pointerId, start: time(event), mode: handle?.dataset.audioEdge ?? 'draw', moved: false };
      }} onPointerMove={drag}
      onPointerUp={event => {
        const active = gesture.current; if (!active || active.pointer !== event.pointerId) return;
        drag(event); gesture.current = undefined; finish();
        if (!active.moved && active.mode === 'draw') onSeek(Math.max(edits.start, Math.min(edits.end, active.start)));
        event.currentTarget.releasePointerCapture(event.pointerId);
      }} onPointerCancel={() => { gesture.current = undefined; finish(true); }} onLostPointerCapture={() => { if (gesture.current) { gesture.current = undefined; finish(true); } }}>
      <canvas ref={canvas} aria-label="原始音频波形" />
      <div className="asset-audio-selection" style={{ left: `${edits.start / data.duration * 100}%`, width: `${(edits.end - edits.start) / data.duration * 100}%` }}>
        {(['start', 'end'] as const).map(edge => <button key={edge} type="button" disabled={disabled} data-audio-edge={edge} aria-label={edge === 'start' ? '拖动剪辑起点' : '拖动剪辑终点'} title={edge === 'start' ? '拖动起点；方向键微调' : '拖动终点；方向键微调'} />)}
      </div>
      <span className="asset-audio-playhead" style={{ left: `${position / data.duration * 100}%` }} />
    </div>
    <div className="asset-audio-ruler" aria-hidden="true">{Array.from({ length: 5 }, (_, index) => <span key={index}>{(data.duration * index / 4).toFixed(2)}s</span>)}</div>
  </div>;
}
