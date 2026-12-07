import { Maximize2, Move, RotateCw } from 'lucide-react';
import type { UiAnimationProperty } from '../core/ui-animation';
import { uiTransformPoint, type UiLayoutGeometry, type UiPoint } from '../core/ui-layout';
import { motionHandleProperties, type UiMotionHandle } from '../core/ui-motion-gizmo';

const handles = { move: { name: '移动', Icon: Move }, scale: { name: '缩放', Icon: Maximize2 }, rotate: { name: '旋转', Icon: RotateCw } };

export function UiMotionGizmo({ id, geometry, pivot, scale, enabled, viewport, transparent }: { id: string; geometry: UiLayoutGeometry; pivot: UiPoint; scale: number; enabled: readonly UiAnimationProperty[]; viewport: { width: number; height: number }; transparent?: boolean }) {
  if (geometry.clippedOut || !geometry.visiblePolygon.length) return null;
  const polygon = geometry.visiblePolygon.map(point => ({ x: point.x * scale, y: point.y * scale }));
  const center = polygon.reduce((sum, point) => ({ x: sum.x + point.x / polygon.length, y: sum.y + point.y / polygon.length }), { x: 0, y: 0 });
  const pin = (horizontal: number, vertical: number) => {
    const point = uiTransformPoint(geometry.renderMatrix, { x: geometry.width * horizontal, y: geometry.height * vertical });
    return { x: point.x * scale, y: point.y * scale };
  };
  const farX = pivot.x > .5 ? 0 : 1, farY = pivot.y > .5 ? 0 : 1;
  const outside = (point: UiPoint, distance: number) => {
    const length = Math.hypot(point.x - center.x, point.y - center.y) || 1;
    return { x: point.x + distance * (point.x - center.x) / length, y: point.y + distance * (point.y - center.y) / length };
  };
  const positions = { move: outside(pin(1 - farX, 1 - farY), 11), scale: pin(farX, farY), rotate: outside(pin(.5, 1 - farY), 16) };
  return <div className="ui-motion-gizmo" data-motion-gizmo={id} aria-hidden="true">
    <svg width="100%" height="100%"><polygon points={polygon.map(point => `${point.x},${point.y}`).join(' ')}/></svg>
    {transparent && <span className="ui-motion-transparent-frame" style={{ left: center.x, top: center.y }}>透明帧</span>}
    {(Object.keys(handles) as UiMotionHandle[]).filter(handle => motionHandleProperties[handle].some(property => enabled.includes(property))).map(handle => {
      const { name, Icon } = handles[handle], point = positions[handle];
      if (point.x < -20 || point.x > viewport.width * scale + 20 || point.y < -20 || point.y > viewport.height * scale + 20) return null;
      return <span key={handle} data-motion-handle={handle} title={name} style={{ left: Math.max(11, Math.min(point.x, viewport.width * scale - 11)), top: Math.max(11, Math.min(point.y, viewport.height * scale - 11)) }}><Icon size={12}/></span>;
    })}
  </div>;
}
