import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react';
import { Move } from 'lucide-react';
import type { StageViewport } from '../core/model';
import './ui-stage-viewport-guide.css';

const corners = [['nw', '左上'], ['ne', '右上'], ['sw', '左下'], ['se', '右下']] as const;
type ViewportHandle = 'move' | typeof corners[number][0];
interface Gesture { pointerId: number; element: HTMLDivElement; handle: ViewportHandle; start: StageViewport; origin: { x: number; y: number } }
const rounded = (value: number) => Number(value.toFixed(8));

function offset(start: StageViewport, handle: ViewportHandle, deltaX: number, deltaY: number): StageViewport {
  if (handle === 'move') return { ...start, x: rounded(start.x + deltaX), y: rounded(start.y + deltaY) };
  const left = handle.endsWith('w'), top = handle.startsWith('n');
  const width = Math.max(Math.min(start.width, .001), rounded(start.width + (left ? -deltaX : deltaX)));
  const height = Math.max(Math.min(start.height, .001), rounded(start.height + (top ? -deltaY : deltaY)));
  return { ...start, width, height, x: left ? rounded(start.x + start.width - width) : start.x, y: top ? rounded(start.y + start.height - height) : start.y };
}

export function UiStageViewportGuide({ viewport, onChange }: { viewport: StageViewport; onChange: (viewport: StageViewport) => void }) {
  const [draft, setDraft] = useState<StageViewport>();
  const gesture = useRef<Gesture>(undefined);
  const point = (element: HTMLDivElement, event: PointerEvent) => {
    const { left, top, width, height } = element.getBoundingClientRect();
    return { x: (event.clientX - left) / width, y: (event.clientY - top) / height };
  };
  const release = useCallback(() => {
    const drag = gesture.current;
    gesture.current = undefined;
    if (drag?.element.hasPointerCapture(drag.pointerId)) drag.element.releasePointerCapture(drag.pointerId);
  }, []);
  const cancel = useCallback(() => { release(); setDraft(undefined); }, [release]);
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (gesture.current && event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancel(); }
    };
    window.addEventListener('keydown', escape, true);
    window.addEventListener('blur', cancel);
    return () => { window.removeEventListener('keydown', escape, true); window.removeEventListener('blur', cancel); release(); };
  }, [cancel, release]);
  useEffect(cancel, [cancel, viewport.x, viewport.y, viewport.width, viewport.height, viewport.fit]);
  const begin = (event: PointerEvent<HTMLDivElement>) => {
    const target = (event.target as Element).closest<HTMLButtonElement>('[data-stage-viewport-handle]');
    if (event.button !== 0 || !event.isPrimary || !target || gesture.current) return;
    const element = event.currentTarget;
    event.preventDefault(); event.stopPropagation(); target.focus({ preventScroll: true });
    gesture.current = { pointerId: event.pointerId, element, origin: point(element, event), start: viewport, handle: target.dataset.stageViewportHandle as ViewportHandle };
    element.setPointerCapture(event.pointerId);
  };
  const update = (event: PointerEvent<HTMLDivElement>, finish: boolean) => {
    const drag = gesture.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.preventDefault(); event.stopPropagation();
    const current = point(drag.element, event), dx = current.x - drag.origin.x, dy = current.y - drag.origin.y;
    if (!finish && !dx && !dy) { setDraft(undefined); return; }
    const result = dx || dy ? offset(drag.start, drag.handle, dx, dy) : drag.start;
    if (!finish) { setDraft(result); return; }
    cancel();
    if (result.x !== viewport.x || result.y !== viewport.y || result.width !== viewport.width || result.height !== viewport.height) onChange(result);
  };
  const region = draft ?? viewport;
  return <div className="ui-stage-viewport-overlay" onPointerDown={begin} onPointerMove={event => update(event, false)} onPointerUp={event => update(event, true)} onPointerCancel={cancel} onLostPointerCapture={cancel}>
    <div className="ui-stage-viewport-guide" data-stage-viewport-guide style={{ left: region.x * 100 + '%', top: region.y * 100 + '%', width: region.width * 100 + '%', height: region.height * 100 + '%' }}>
      <button type="button" className="ui-stage-viewport-move" aria-label="移动演出区域" data-stage-viewport-handle="move" tabIndex={-1}><Move size={18} aria-hidden="true" /></button>
      {corners.map(([handle, label]) => <button key={handle} type="button" className="ui-stage-viewport-handle" aria-label={`缩放演出区域${label}`} data-stage-viewport-handle={handle} tabIndex={-1} />)}
    </div>
  </div>;
}
