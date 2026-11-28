import { useCallback, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from 'react';
import type { ParticleEmissionRect, ParticleRegionAxis } from '../core/particle-authoring';
import { particleRegionBounds, particleRegionDragPatch, particleRegionEditableAxes, type ParticleRegionCorner, type ParticleRegionHandle } from '../core/particle-region-drag';
import './ParticleEmissionGuide.css';

export interface ParticleRegionEditing {
  instanceId: string;
  rootId: string;
  locked: ReadonlySet<ParticleRegionAxis>;
  commit: (region: Partial<ParticleEmissionRect>) => void;
  revision: object;
}

type Projection = { matrix: DOMMatrix; inverse: DOMMatrix; scaleX: number; scaleY: number; sine: number };
type RegionGesture = { element: SVGElement; pointerId: number; handle: ParticleRegionHandle; projection: Projection; clientX: number; clientY: number };

function projectRegion(matrix: DOMMatrix | null | undefined): Projection | undefined {
  if (!matrix || matrix.is2D === false) return;
  const scaleX = Math.hypot(matrix.a, matrix.b), scaleY = Math.hypot(matrix.c, matrix.d);
  const sine = Math.abs(matrix.a * matrix.d - matrix.b * matrix.c) / (scaleX * scaleY);
  if (!Number.isFinite(sine) || sine < 1e-6) return;
  const inverse = matrix.inverse();
  if (![inverse.a, inverse.b, inverse.c, inverse.d].every(Number.isFinite)) return;
  return { matrix, inverse, scaleX, scaleY, sine };
}

function sameBasis(previous: Projection | undefined, next: Projection | undefined) {
  const left = previous?.matrix, right = next?.matrix;
  return left?.a === right?.a && left?.b === right?.b && left?.c === right?.c && left?.d === right?.d;
}

function releaseGesture(gesture: RegionGesture) {
  if (gesture.element.hasPointerCapture(gesture.pointerId)) gesture.element.releasePointerCapture(gesture.pointerId);
}

const arrowDeltas: Readonly<Record<string, readonly [number, number] | undefined>> = {
  ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
};

export function useParticleRegionDrag({ anchor, region, width, height, elapsed, editing }: {
  anchor: RefObject<SVGGElement | null>; region: ParticleEmissionRect; width: number; height: number; elapsed: number; editing?: ParticleRegionEditing;
}) {
  const [draft, setDraft] = useState<Partial<ParticleEmissionRect>>();
  const gesture = useRef<RegionGesture | undefined>(undefined);
  const cancel = useCallback((pointerId?: number) => {
    const current = gesture.current;
    if (pointerId !== undefined && current?.pointerId !== pointerId) return;
    gesture.current = undefined;
    setDraft(undefined);
    if (current) releaseGesture(current);
  }, []);
  const workingBounds = editing && particleRegionBounds(region, width, height), gestureTime = editing ? elapsed : undefined;
  const lockMask = editing && (['x', 'y', 'width', 'height'] as const).map(axis => editing.locked.has(axis) ? '1' : '0').join('');
  useLayoutEffect(() => { cancel(); }, [cancel, editing?.revision, editing?.rootId, editing?.instanceId, gestureTime, width, height, region.x, region.y, region.width, region.height, lockMask]);
  useLayoutEffect(() => {
    if (!editing) return;
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || !gesture.current) return;
      event.preventDefault(); event.stopPropagation(); cancel();
    };
    const blur = () => cancel();
    window.addEventListener('keydown', escape, true);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', escape, true);
      window.removeEventListener('blur', blur);
      const current = gesture.current; gesture.current = undefined;
      if (current) releaseGesture(current);
    };
  }, [!!editing, cancel]);

  const minimumSize = (projection: Projection) => ({ width: 1 / (width * projection.scaleX), height: 1 / (height * projection.scaleY) });
  const enabled = (projection: Projection) => {
    const screenWidth = width * projection.scaleX * projection.sine, screenHeight = height * projection.scaleY * projection.sine;
    return Number.isFinite(screenWidth) && Number.isFinite(screenHeight) && screenWidth >= 1 && screenHeight >= 1;
  };
  const patchAt = (event: PointerEvent<SVGElement>, current: RegionGesture) => {
    const { inverse } = current.projection, horizontal = event.clientX - current.clientX, vertical = event.clientY - current.clientY;
    return editing ? particleRegionDragPatch(region, current.handle, { x: (inverse.a * horizontal + inverse.c * vertical) / width, y: (inverse.b * horizontal + inverse.d * vertical) / height }, editing.locked, minimumSize(current.projection)) : {};
  };
  const bind = (handle: ParticleRegionHandle) => ({
    onPointerDown: (event: PointerEvent<SVGElement>) => {
      event.stopPropagation();
      if (event.button !== 0 || gesture.current || !editing || !workingBounds) return;
      const projection = projectRegion(anchor.current?.getScreenCTM());
      if (!projection || !enabled(projection)) return;
      event.preventDefault();
      const element = event.currentTarget;
      element.focus({ preventScroll: true });
      element.setPointerCapture(event.pointerId);
      gesture.current = { element, pointerId: event.pointerId, handle, projection, clientX: event.clientX, clientY: event.clientY };
    },
    onPointerMove: (event: PointerEvent<SVGElement>) => {
      const current = gesture.current;
      if (!current || current.pointerId !== event.pointerId || !editing) return;
      event.stopPropagation();
      const next = patchAt(event, current);
      setDraft(previous => previous?.x === next.x && previous?.y === next.y && previous?.width === next.width && previous?.height === next.height ? previous : next);
    },
    onPointerUp: (event: PointerEvent<SVGElement>) => {
      event.stopPropagation();
      const current = gesture.current;
      if (!current || current.pointerId !== event.pointerId || !editing) return;
      const actual = projectRegion(anchor.current?.getScreenCTM()), initial = current.projection.matrix;
      const patch = actual && sameBasis(current.projection, actual) && actual.matrix.e === initial.e && actual.matrix.f === initial.f ? patchAt(event, current) : {};
      cancel();
      if (Object.keys(patch).length) editing.commit(patch);
    },
    onPointerCancel: (event: PointerEvent<SVGElement>) => { event.stopPropagation(); cancel(event.pointerId); },
    onLostPointerCapture: (event: PointerEvent<SVGElement>) => cancel(event.pointerId),
    onBlur: () => cancel(),
    onClick: (event: React.MouseEvent<SVGElement>) => event.stopPropagation(),
    onDoubleClick: (event: React.MouseEvent<SVGElement>) => event.stopPropagation(),
    onKeyDown: (event: KeyboardEvent<SVGElement>) => {
      const delta = arrowDeltas[event.key];
      if (!delta || !editing || !workingBounds || event.altKey || event.ctrlKey || event.metaKey) return;
      event.preventDefault(); event.stopPropagation();
      if (gesture.current) return;
      const projection = projectRegion(anchor.current?.getScreenCTM());
      if (!projection || !enabled(projection)) return;
      const step = event.shiftKey ? .05 : .01;
      const patch = particleRegionDragPatch(region, handle, { x: delta[0] * step, y: delta[1] * step }, editing.locked, minimumSize(projection));
      if (Object.keys(patch).length) editing.commit(patch);
    },
  });
  return { draft, bind };
}

const corners: readonly [ParticleRegionCorner, string][] = [['nw', '左上'], ['ne', '右上'], ['sw', '左下'], ['se', '右下']];
const cursors = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'] as const;
const cursorDirection = (horizontal: number, vertical: number) => cursors[(Math.round(Math.atan2(vertical, horizontal) / (Math.PI / 4)) + 4) % 4];

export function ParticleEmissionGuide({ instanceId, bounds, basis, editing, bind }: {
  instanceId: string; bounds: ParticleEmissionRect | undefined; basis: string; editing?: ParticleRegionEditing; bind: ReturnType<typeof useParticleRegionDrag>['bind'];
}) {
  const group = useRef<SVGGElement>(null);
  const [projection, setProjection] = useState<Projection>();
  useLayoutEffect(() => {
    const element = group.current;
    if (!editing || !element) return;
    const measure = () => {
      const next = projectRegion(element.getScreenCTM());
      setProjection(previous => sameBasis(previous, next) ? previous : next);
    };
    measure();
    const surface = element.ownerSVGElement;
    if (!surface) return;
    const observer = new ResizeObserver(measure); observer.observe(surface);
    return () => observer.disconnect();
  }, [editing, basis, !!bounds]);
  if (!bounds) return null;
  const move = editing && particleRegionEditableAxes('move', editing.locked);
  const showMove = move && (move.horizontal || move.vertical);
  const unscale = projection && `matrix(${projection.inverse.a} ${projection.inverse.b} ${projection.inverse.c} ${projection.inverse.d} 0 0)`;
  const radius = projection && Math.min(6, Math.min(bounds.width * projection.scaleX, bounds.height * projection.scaleY) * projection.sine / 4);
  return <g ref={group} pointerEvents="none">
    <g pointerEvents="none" aria-hidden="true" fill="none" strokeDasharray="7 4">
      <rect {...bounds} stroke="#352510" strokeWidth={4} vectorEffect="non-scaling-stroke" />
      <rect {...bounds} data-particle-emission-region={instanceId} pointerEvents="none" stroke="#ffd166" strokeWidth={2} vectorEffect="non-scaling-stroke" />
    </g>
    {showMove && projection && <rect {...bounds} className="particle-region-move" data-particle-region-move={instanceId} role="button" tabIndex={0} aria-label="移动发射区域" {...bind('move')}><title>移动发射区域</title></rect>}
    {editing && !showMove && projection && <rect {...bounds} className="particle-region-locked" aria-hidden="true" onPointerDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}><title>发射区域位置由蓝图计算</title></rect>}
    {editing && projection && radius !== undefined && corners.map(([corner, label]) => {
      const { horizontal, vertical } = particleRegionEditableAxes(corner, editing.locked);
      if (!horizontal && !vertical) return null;
      const west = corner.endsWith('w'), north = corner.startsWith('n');
      const left = bounds.x + (west ? 0 : bounds.width), top = bounds.y + (north ? 0 : bounds.height);
      const directionX = horizontal ? (west ? -1 : 1) / projection.scaleX : 0, directionY = vertical ? (north ? -1 : 1) / projection.scaleY : 0;
      const { a: horizontalX, b: horizontalY, c: verticalX, d: verticalY } = projection.matrix;
      const cursor = cursorDirection(horizontalX * directionX + verticalX * directionY, horizontalY * directionX + verticalY * directionY);
      return <g key={corner} transform={`translate(${left} ${top}) ${unscale}`}>
        <circle r={radius} strokeWidth={Math.min(1.5, radius / 3)} className="particle-region-grip" data-particle-region-resize={corner} data-instance-id={instanceId} role="button" tabIndex={0} aria-label={`${label}缩放发射区域`} style={{ cursor }} {...bind(corner)}><title>{label}缩放发射区域</title></circle>
      </g>;
    })}
  </g>;
}
