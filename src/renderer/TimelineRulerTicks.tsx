import { memo, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { timelineRulerLabelScale, timelineRulerTickLabel, timelineRulerTickRange, type TimelineRulerScale } from '../core/timeline-ruler';
import './timeline-ruler.css';

const emptyRange = { first: 0, last: -1 };

export const TimelineRulerTicks = memo(function TimelineRulerTicks({ labelWidth, end, scale }: {
  labelWidth: number;
  end: number;
  scale: TimelineRulerScale;
}) {
  const layer = useRef<HTMLDivElement>(null);
  const lastRange = useRef(emptyRange);
  const [range, setRange] = useState(emptyRange);
  const labels = useMemo(() => timelineRulerLabelScale(scale), [scale]);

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
      return <i key={index} style={{ left: labelWidth + index * labels.spacing, '--ruler-after-end': `${pastEnd}px` } as CSSProperties}><span>{timelineRulerTickLabel(index, labels)}</span></i>;
    })}
  </div>;
});
