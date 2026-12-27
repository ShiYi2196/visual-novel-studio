import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import type { InteractionHotspot, Project } from '../core/model';
import { hotspotLimit, type HotspotRect, type InteractionNode } from '../core/interaction-stage-edit';
import { drawnHotspotRect, transformHotspot, type HotspotTransform } from './interaction-stage-geometry';

type SurfaceEvent = ReactPointerEvent<HTMLDivElement>;
type Gesture = {
  surface: HTMLDivElement;
  pointerId: number;
  bounds: DOMRect;
  start: { x: number; y: number };
} & ({ mode: 'draw' } | { mode: HotspotTransform; hotspot: InteractionHotspot });
type Draft = { id?: string; rect: HotspotRect };
type Controls = {
  project: Project;
  node: InteractionNode;
  referenceId?: string;
  editable: boolean;
  select: (id: string) => void;
  add: (rect: HotspotRect) => void;
  update: (before: InteractionHotspot, rect: HotspotRect) => void;
};

const movement: Partial<Record<string, readonly [number, number]>> = {
  ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
};

function gestureRect({ clientX, clientY }: SurfaceEvent, gesture: Gesture) {
  const { start, bounds } = gesture;
  const end = { x: clientX - bounds.left, y: clientY - bounds.top };
  if (gesture.mode === 'draw') return drawnHotspotRect(start, end, bounds);
  return transformHotspot(gesture.hotspot, gesture.mode, (end.x - start.x) / bounds.width, (end.y - start.y) / bounds.height);
}

export function useInteractionStageGestures({ project, node, referenceId, editable, select, add, update }: Controls) {
  const drag = useRef<Gesture>(undefined);
  const [draft, setDraft] = useState<Draft>();
  const [armed, setArmed] = useState(false);
  const canAdd = editable && node.hotspots.length < hotspotLimit;
  const release = useCallback(() => {
    const current = drag.current;
    drag.current = undefined;
    if (current?.surface.hasPointerCapture(current.pointerId)) current.surface.releasePointerCapture(current.pointerId);
  }, []);
  const cancel = useCallback(() => {
    release();
    setDraft(undefined);
    setArmed(false);
  }, [release]);

  useLayoutEffect(() => { cancel(); return release; }, [project, node, editable, referenceId, cancel, release]);
  useEffect(() => {
    if (!editable) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || (!drag.current && !armed)) return;
      event.preventDefault();
      event.stopPropagation();
      cancel();
    };
    window.addEventListener('keydown', escape, true);
    window.addEventListener('blur', cancel);
    return () => {
      window.removeEventListener('keydown', escape, true);
      window.removeEventListener('blur', cancel);
    };
  }, [editable, armed, cancel]);

  const onPointerDown = (event: SurfaceEvent) => {
    if (!editable || !event.isPrimary || event.button !== 0 || drag.current) return;
    const surface = event.currentTarget;
    const bounds = surface.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    const hit = (event.target as Element).closest<HTMLElement>('[data-hotspot-id]');
    const hotspot = !armed && hit ? node.hotspots.find(item => item.id === hit.dataset.hotspotId) : undefined;
    if (!hotspot && !canAdd) return;
    event.preventDefault();
    event.stopPropagation();
    if (hotspot?.objectTarget && hit) {
      hit.focus({ preventScroll: true });
      select(hotspot.id);
      return;
    }
    const start = { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
    const pointerId = event.pointerId;
    surface.setPointerCapture(pointerId);
    if (hotspot && hit) {
      const mode = (event.target as Element).closest('[data-resize]') ? 'resize' : 'move';
      drag.current = { surface, pointerId, bounds, start, mode, hotspot };
      hit.focus({ preventScroll: true });
      select(hotspot.id);
    } else {
      drag.current = { surface, pointerId, bounds, start, mode: 'draw' };
      surface.focus({ preventScroll: true });
    }
  };
  const onPointerMove = (event: SurfaceEvent) => {
    const current = drag.current;
    if (!editable || current?.pointerId !== event.pointerId) return;
    const rect = gestureRect(event, current);
    setDraft(rect && { id: current.mode === 'draw' ? undefined : current.hotspot.id, rect });
  };
  const onPointerUp = (event: SurfaceEvent) => {
    const current = drag.current;
    if (current?.pointerId !== event.pointerId) return;
    cancel();
    const rect = gestureRect(event, current);
    if (!editable || !rect) return;
    if (current.mode === 'draw') add(rect);
    else update(current.hotspot, rect);
  };
  const onPointerCancel = (event: SurfaceEvent) => {
    if (drag.current?.pointerId === event.pointerId) cancel();
  };
  const onHotspotKey = (event: ReactKeyboardEvent<HTMLDivElement>, hotspot: InteractionHotspot) => {
    if (!editable || drag.current || event.altKey || event.nativeEvent.isComposing) return;
    const direction = movement[event.key];
    if (!direction && event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    event.stopPropagation();
    select(hotspot.id);
    if (!direction || hotspot.objectTarget) return;
    const amount = event.shiftKey ? .05 : .01;
    update(hotspot, transformHotspot(hotspot, event.ctrlKey ? 'resize' : 'move', direction[0] * amount, direction[1] * amount));
  };

  return {
    canAdd, draft, armed, cancel, onHotspotKey,
    toggleDrawing: () => { if (canAdd && !drag.current) setArmed(value => !value); },
    surfaceProps: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onLostPointerCapture: onPointerCancel },
  };
}
