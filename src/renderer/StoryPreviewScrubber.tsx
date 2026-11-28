import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import { formatScrubTime } from '../core/timeline-scrub';
import { NumberInput } from './NumberInput';
import './story-preview-scrubber.css';

type ScrubHint = { mode: 'hover'; fraction: number } | { mode: 'drag'; pointerId: number };

export function StoryPreviewScrubber({ value, duration, continuous, onSeek, onGrab }: {
  value: number; duration: number; continuous: boolean; onSeek: (seconds: number) => void; onGrab?: () => void;
}) {
  const lane = useRef<HTMLSpanElement>(null);
  const [hint, setHint] = useState<ScrubHint>();
  const showingHint = hint !== undefined;
  useEffect(() => {
    if (!showingHint) return;
    const dismiss = () => setHint(undefined);
    const finish = (event: PointerEvent) => setHint(previous => previous?.mode === 'drag' && previous.pointerId === event.pointerId ? undefined : previous);
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') dismiss(); };
    window.addEventListener('blur', dismiss);
    window.addEventListener('keydown', key, true);
    window.addEventListener('pointerup', finish, true);
    window.addEventListener('pointercancel', dismiss, true);
    return () => {
      window.removeEventListener('blur', dismiss);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('pointerup', finish, true);
      window.removeEventListener('pointercancel', dismiss, true);
    };
  }, [showingHint]);

  const hover = (event: ReactPointerEvent<HTMLInputElement>) => {
    if (event.buttons || !event.isPrimary || event.pointerType === 'touch') return;
    const bounds = lane.current?.getBoundingClientRect();
    if (!bounds?.width) return;
    const fraction = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width));
    setHint({ mode: 'hover', fraction });
  };
  const progress = duration > 0 ? Math.max(0, Math.min(1, value / duration)) : 0;
  const hintFraction = hint?.mode === 'hover' ? hint.fraction : progress;
  const timecode = hint ? formatScrubTime(hint.mode === 'hover' ? hint.fraction * duration : value) : '';
  const hintStyle = hint ? { '--story-hint-at': `${hintFraction * 100}%`, '--story-hint-width': `calc(${timecode.length}ch + 14px)` } as CSSProperties : undefined;

  return <div className="preview-transport story-scrub-transport">
    <div className="story-preview-scrubber" data-scrub-state={hint?.mode}>
      <span className="story-scrub-lane" ref={lane} style={hintStyle}>
        <span className="story-scrub-track" aria-hidden="true"><span className="story-scrub-fill" style={{ width: `${progress * 100}%` }} /></span>
        {hint && <span className="story-scrub-tip" role="tooltip">{timecode}</span>}
      </span>
      <input type="range" aria-label="演出预览进度" aria-valuetext={formatScrubTime(value)} min={0} max={duration} step={.01} value={value}
        onChange={event => onSeek(event.currentTarget.valueAsNumber)} onBlur={() => setHint(undefined)}
        onPointerEnter={hover} onPointerMove={hover} onPointerLeave={() => setHint(previous => previous?.mode === 'drag' ? previous : undefined)}
        onPointerDown={event => { if (event.isPrimary && event.button === 0) { onGrab?.(); setHint({ mode: 'drag', pointerId: event.pointerId }); } }}
        onLostPointerCapture={event => { const pointerId = event.pointerId; setHint(previous => previous?.mode === 'drag' && previous.pointerId === pointerId ? undefined : previous); }} />
    </div>
    <span className="story-scrub-readout">
      <NumberInput className="preview-seek-time" aria-label="定位演出时间（秒）" title="定位演出时间（秒），可超出当前结尾添加后续关键帧" type="number" min={0} step={.1} value={value} onChange={event => onSeek(event.currentTarget.valueAsNumber)} />
      <output>{continuous ? '持续播放' : `/ ${duration.toFixed(2)} 秒`}</output>
    </span>
  </div>;
}
