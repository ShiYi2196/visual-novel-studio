import type { HotspotRect } from '../core/interaction-stage-edit';

type Point = { x: number; y: number };
type Size = { width: number; height: number };
export type HotspotTransform = 'move' | 'resize';
const minimumSize = .01;
const minimumDrawPixels = 4;
const clamp = (value: number, maximum: number) => Math.max(0, Math.min(maximum, value));

export function sameHotspotRect(left: HotspotRect, right: HotspotRect) {
  return left.x === right.x && left.y === right.y && left.width === right.width && left.height === right.height;
}

export function drawnHotspotRect(start: Point, end: Point, bounds: Size): HotspotRect | undefined {
  if (![start.x, start.y, end.x, end.y, bounds.width, bounds.height].every(Number.isFinite) || bounds.width <= 0 || bounds.height <= 0) return;
  const left = clamp(Math.min(start.x, end.x), bounds.width);
  const top = clamp(Math.min(start.y, end.y), bounds.height);
  const width = clamp(Math.max(start.x, end.x), bounds.width) - left;
  const height = clamp(Math.max(start.y, end.y), bounds.height) - top;
  if (width < Math.max(minimumDrawPixels, bounds.width * minimumSize) || height < Math.max(minimumDrawPixels, bounds.height * minimumSize)) return;
  return { x: left / bounds.width, y: top / bounds.height, width: width / bounds.width, height: height / bounds.height };
}

export function transformHotspot(rect: HotspotRect, mode: HotspotTransform, deltaX: number, deltaY: number): HotspotRect {
  const { width, height } = rect;
  if (mode === 'move') return { x: clamp(rect.x + deltaX, 1 - width), y: clamp(rect.y + deltaY, 1 - height), width, height };
  return { x: rect.x, y: rect.y, width: clamp(Math.max(minimumSize, width + deltaX), 1 - rect.x), height: clamp(Math.max(minimumSize, height + deltaY), 1 - rect.y) };
}
