import { memo, useLayoutEffect, useRef, useState } from 'react';
import { filmstripBitmapHeight, filmstripBitmapWidth, requestFilmstrip, visibleFilmstripFrames, type FilmstripFrame } from './timeline-filmstrip';
import './timeline-filmstrip.css';

export const TimelineVideoThumbnail = memo(function TimelineVideoThumbnail({ src, offset = 0, duration, loop = false, start }: { src?: string; offset?: number; duration: number; loop?: boolean; start: number }) {
  const container = useRef<HTMLSpanElement>(null), measured = useRef<FilmstripFrame[]>([]);
  const [frames, setFrames] = useState<FilmstripFrame[]>([]);

  useLayoutEffect(() => {
    const element = container.current, view = element?.closest<HTMLElement>('.timeline-scroll');
    if (!element || !view) return;
    const heading = element.closest('.timeline-track, .composition-track-row')?.querySelector('.timeline-track-name, .composition-track-head');
    let scheduled = 0, intersects = true;
    const update = () => {
      scheduled = 0;
      const bounds = element.getBoundingClientRect(), viewport = view.getBoundingClientRect();
      const left = Math.max(viewport.left, heading?.getBoundingClientRect().right ?? viewport.left);
      const frames = intersects && bounds.bottom > viewport.top && bounds.top < viewport.bottom
        ? visibleFilmstripFrames(bounds.width, bounds.height, duration, viewport.right - left, left - bounds.left, viewport.right - bounds.left) : [];
      const previous = measured.current;
      if (previous.length === frames.length && frames.every((frame, ordinal) => frame.index === previous[ordinal].index && frame.left === previous[ordinal].left && frame.width === previous[ordinal].width && frame.elapsed === previous[ordinal].elapsed)) return;
      measured.current = frames; setFrames(frames);
    };
    const schedule = () => { if (intersects && !scheduled) scheduled = requestAnimationFrame(update); };
    const resize = new ResizeObserver(schedule); resize.observe(element); resize.observe(view);
    if (heading) resize.observe(heading);
    const visibility = new IntersectionObserver(([entry]) => { intersects = entry.isIntersecting; cancelAnimationFrame(scheduled); update(); }, { root: view });
    visibility.observe(element);
    view.addEventListener('scroll', schedule, { passive: true });
    update();
    return () => { cancelAnimationFrame(scheduled); view.removeEventListener('scroll', schedule); resize.disconnect(); visibility.disconnect(); };
  }, [duration, start]);

  useLayoutEffect(() => {
    const element = container.current;
    if (!element || !src || !frames.length) return;
    const canvases = new Map(Array.from(element.querySelectorAll('canvas'), canvas => {
      delete canvas.dataset.sourceTime; delete canvas.dataset.sourceDuration;
      return [Number(canvas.dataset.frameIndex), canvas] as const;
    }));
    return requestFilmstrip(src, offset, duration, loop, frames, (index, time, sourceDuration, bitmap) => {
      const canvas = canvases.get(index), context = canvas?.getContext('2d');
      if (!canvas || !context) return;
      context.drawImage(bitmap, 0, 0); canvas.dataset.sourceTime = String(time); canvas.dataset.sourceDuration = String(sourceDuration);
    });
  }, [src, offset, duration, loop, frames]);

  return <span ref={container} className="timeline-video-thumbnail" aria-hidden="true" data-filmstrip-offset={offset} data-filmstrip-duration={duration}>
    {src && frames.map(frame => <canvas key={frame.index} className="timeline-film-frame" data-frame-index={frame.index} width={filmstripBitmapWidth} height={filmstripBitmapHeight} style={{ left: frame.left * 100 + '%', width: frame.width * 100 + '%' }} />)}
  </span>;
});
