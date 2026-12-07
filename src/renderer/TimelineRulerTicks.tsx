import { memo, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { timelineRulerLabelScale, timelineRulerTickLabel, timelineRulerTickRange, type TimelineRulerScale } from '../core/timeline-ruler';
import './timeline-ruler.css';

const emptyRange = { first: 0, last: -1 };

export const TimelineRulerTicks = memo(function TimelineRulerTicks({ labelWidth, end, scale, terminal }: {
  labelWidth: number;
  end: number;
  scale: TimelineRulerScale;
  terminal?: { text: string; ref: RefObject<HTMLSpanElement | null>; clearance: number };
}) {
  const layer = useRef<HTMLDivElement>(null);
  const lastRange = useRef(emptyRange);
  const [range, setRange] = useState(emptyRange);
  const labels = useMemo(() => timelineRulerLabelScale(scale), [scale]);
  const endPixel = end * (scale.spacing / scale.step);

  useLayoutEffect(() => {
    const scroll = layer.current?.closest<HTMLElement>('.timeline-scroll');
    if (!scroll) return;
    const update = () => {
      const next = timelineRulerTickRange(scroll.scrollLeft, scroll.clientWidth, labelWidth, end, labels);
      if (next.first === lastRange.current.first && next.last === lastRange.current.last) return;
      lastRange.current = next;
      setRange(next);
    };
    const observer = new ResizeObserver(update);
    observer.observe(scroll);
    scroll.addEventListener('scroll', update, { passive: true });
    update();
    return () => {
      observer.disconnect();
      scroll.removeEventListener('scroll', update);
    };
  }, [end, labelWidth, labels]);

  return <div ref={layer} className="timeline-ruler-ticks" aria-hidden="true" style={{ '--ruler-major-spacing': `${labels.spacing}px`, '--ruler-minor-spacing': `${labels.minorSpacing}px` } as CSSProperties}>
    {Array.from({ length: Math.max(0, range.last - range.first + 1) }, (_, offset) => {
      const index = range.first + offset;
      const pastEnd = Math.max(0, (index + 1 - end / labels.step) * labels.spacing);
      const pixel = index * labels.spacing, gap = endPixel - pixel, label = timelineRulerTickLabel(index, labels);
      if (terminal && gap < .5) return null;
      return <i key={index} data-ruler-start={index === 0 || undefined} style={{ left: labelWidth + pixel, '--ruler-after-end': `${pastEnd}px` } as CSSProperties}><span hidden={terminal && gap < (index === 0 ? 40 : Math.max(terminal.clearance, 8 * label.length))}>{label}</span></i>;
    })}
    {terminal && <i data-ruler-terminal style={{ left: labelWidth + endPixel }}><span ref={terminal.ref}>{terminal.text}</span></i>}
  </div>;
});
