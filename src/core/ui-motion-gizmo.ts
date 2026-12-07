import type { UiAnimationProperty } from './ui-animation';
import type { UiMotionPose } from './ui-animation-page-sampler';
import { uiInverse, uiLayoutLocalDelta, uiTransformPoint, type UiLayoutGeometry, type UiPoint } from './ui-layout';

export type UiMotionHandle = 'move' | 'scale' | 'rotate';
export const motionHandleProperties: Record<UiMotionHandle, readonly UiAnimationProperty[]> = {
  move: ['x', 'y'], scale: ['scaleX', 'scaleY'], rotate: ['layoutRotation'],
};
export type UiMotionDrag = {
  handle: UiMotionHandle; geometry: UiLayoutGeometry; pivot: UiPoint; start: UiPoint;
  pose: Readonly<UiMotionPose>; properties: readonly UiAnimationProperty[];
};

export function motionViewportPoint(pointer: UiPoint, rect: { left: number; top: number; width: number; height: number }, viewport: { width: number; height: number }): UiPoint | undefined {
  if (!(rect.width > 0 && rect.height > 0)) return;
  return { x: (pointer.x - rect.left) * viewport.width / rect.width, y: (pointer.y - rect.top) * viewport.height / rect.height };
}

export function motionDragPose(drag: UiMotionDrag, point: UiPoint): UiMotionPose {
  const { geometry, pose, start, properties } = drag, result: UiMotionPose = {};
  function set(property: UiAnimationProperty, change: number) {
    if (!properties.includes(property) || pose[property] === undefined || !Number.isFinite(change) || Math.abs(change) < 1e-7) return;
    result[property] = Number((pose[property]! + change).toFixed(6));
  }
  if (drag.handle === 'move') {
    const delta = uiLayoutLocalDelta(geometry, { x: point.x - start.x, y: point.y - start.y });
    if (delta && geometry.basis.width > 0 && geometry.basis.height > 0) {
      set('x', delta.x / geometry.basis.width); set('y', delta.y / geometry.basis.height);
    }
    return result;
  }
  const parentInverse = uiInverse(geometry.parentMatrix);
  if (!parentInverse) return result;
  const pivot = uiTransformPoint(geometry.localMatrix, { x: geometry.width * drag.pivot.x, y: geometry.height * drag.pivot.y });
  const direction = (world: UiPoint) => {
    const local = uiTransformPoint(parentInverse, world);
    return { x: local.x - pivot.x, y: local.y - pivot.y };
  };
  const from = direction(start), to = direction(point);
  if (drag.handle === 'rotate') {
    if (Math.hypot(from.x, from.y) > 1e-6 && Math.hypot(to.x, to.y) > 1e-6) set('layoutRotation', Math.atan2(from.x * to.y - from.y * to.x, from.x * to.x + from.y * to.y) * 180 / Math.PI);
  } else {
    const angle = (pose.layoutRotation ?? 0) * Math.PI / 180, cosine = Math.cos(angle), sine = Math.sin(angle);
    const horizontal = from.x * cosine + from.y * sine, vertical = -from.x * sine + from.y * cosine;
    if (Math.abs(horizontal) > 1e-6) set('scaleX', ((to.x * cosine + to.y * sine) / horizontal - 1) * (pose.scaleX ?? 1));
    if (Math.abs(vertical) > 1e-6) set('scaleY', ((-to.x * sine + to.y * cosine) / vertical - 1) * (pose.scaleY ?? 1));
  }
  return result;
}
