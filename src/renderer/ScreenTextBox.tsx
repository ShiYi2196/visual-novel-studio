import { useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { dragScreenText, nudgeScreenText, type ScreenTextDrag, type ScreenTextPlacement } from '../core/screen-text-placement';
import { historyShortcut } from './history-shortcut';
import { useStoryCanvasDraft } from './useStoryCanvasDraft';
import { releaseTimelinePointer, useTimelineGestureCancellation, type TimelinePointerCapture } from './useTimelineGestureCancellation';

export type TextPlacement = Partial<ScreenTextPlacement>;
interface Drag extends TimelinePointerCapture {
  owner?: string;
  start: ScreenTextPlacement;
  bounds: DOMRect;
  clientX: number;
  clientY: number;
  mode: ScreenTextDrag;
  moved: boolean;
}

const previewOwner = (surface: HTMLElement) => surface.closest<HTMLElement>('[data-preview-key]')?.dataset.previewKey;
const instructions = '拖动调整位置；两侧手柄调整宽度；按住 Alt 不吸附中线；Esc 取消拖动；方向键微调 0.5%，按住 Shift 调整 5%';

/** Screen text the author can drag straight on the preview: the box moves the text centre,
 * the side handles change its width around the centre. Centre lines snap; Alt turns that off. */
export function ScreenTextBox({ placement, fontSize, align, onPlace, children }: { placement: ScreenTextPlacement; fontSize: number; align: 'left' | 'center' | 'right'; onPlace?: (placement: TextPlacement) => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<ScreenTextPlacement>();
  useStoryCanvasDraft(draft && { kind: 'text', ...draft });
  const drag = useRef<Drag>(undefined);
  const shown = draft ?? placement;
  const editable = !!onPlace;
  const cancel = () => {
    const active = drag.current;
    if (!active) return;
    drag.current = undefined;
    releaseTimelinePointer(active);
    setDraft(undefined);
  };
  useTimelineGestureCancellation(cancel, () => [drag.current], [editable, placement.x, placement.y, placement.width]);
  useLayoutEffect(() => {
    const active = drag.current;
    if (active && active.owner !== previewOwner(active.element)) cancel();
  });
  const begin = (event: ReactPointerEvent<HTMLElement>, mode: ScreenTextDrag) => {
    const surface = box.current;
    if (!onPlace || !surface || drag.current || !event.isPrimary || event.button !== 0) return;
    const bounds = surface.parentElement?.getBoundingClientRect();
    if (!bounds?.width || !bounds.height) return;
    event.preventDefault();
    event.stopPropagation();
    surface.focus({ preventScroll: true });
    surface.setPointerCapture(event.pointerId);
    drag.current = { element: surface, owner: previewOwner(surface), pointerId: event.pointerId, start: placement, bounds, clientX: event.clientX, clientY: event.clientY, mode, moved: false };
  };
  const update = (event: ReactPointerEvent<HTMLDivElement>) => {
    const active = drag.current;
    if (!active || active.pointerId !== event.pointerId) return;
    const horizontal = event.clientX - active.clientX, vertical = event.clientY - active.clientY;
    if (!active.moved && Math.abs(horizontal) + Math.abs(vertical) < 3) {
      if (event.type === 'pointerup') cancel();
      return;
    }
    active.moved = true;
    const change = dragScreenText(active.start, active.mode, horizontal / active.bounds.width, vertical / active.bounds.height, event.altKey);
    if (event.type === 'pointerup') {
      cancel();
      if (change && active.owner === previewOwner(active.element)) onPlace?.(change);
    } else setDraft({ ...active.start, ...change });
  };
  const nudge = (event: ReactKeyboardEvent) => {
    if (!onPlace || event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.ctrlKey || event.metaKey || event.altKey) {
      if (historyShortcut(event.nativeEvent) || !event.altKey && event.key.toLowerCase() === 's') cancel();
      return;
    }
    const change = nudgeScreenText(placement, event.key, event.shiftKey);
    if (!change) return;
    event.preventDefault();
    event.stopPropagation();
    if (!drag.current) onPlace(change);
  };
  return <>
    {draft?.x === .5 && <div className="dialogue-screen-guide is-vertical" aria-hidden="true" />}
    {draft?.y === .5 && <div className="dialogue-screen-guide is-horizontal" aria-hidden="true" />}
    <div ref={box} className={`dialogue-screen-text${editable ? ' is-draggable' : ''}${draft ? ' is-dragging' : ''}`} data-text-placement="screen"
      style={{ left: `${shown.x * 100}%`, top: `${shown.y * 100}%`, width: `${shown.width * 100}%`, fontSize, textAlign: align }}
      {...(editable ? { role: 'group', tabIndex: 0, 'aria-label': '画面文字位置，可拖动或用方向键调整', 'aria-description': instructions, title: instructions } : {})}
      onPointerDown={event => begin(event, 'move')} onPointerMove={update} onPointerUp={update}
      onBlur={cancel} onClick={editable ? event => event.stopPropagation() : undefined} onKeyDown={editable ? nudge : undefined}>
      {children}
      {editable && <><span className="dialogue-screen-handle is-left" aria-hidden="true" onPointerDown={event => begin(event, 'left')} /><span className="dialogue-screen-handle is-right" aria-hidden="true" onPointerDown={event => begin(event, 'right')} /></>}
    </div>
  </>;
}
