import type { ResolvedSceneEntity } from './scene-world';

const contactEpsilon = 1e-6;
const vectorRelativePrecision = 1.2e-7;

function sceneAxis(degrees: number) {
  const radians = degrees % 360 * Math.PI / 180;
  const cosine = Math.cos(radians);
  const sine = Math.sin(radians);
  if (degrees % 90 === 0) return { cosine: Math.round(cosine), sine: Math.round(sine) };
  return { cosine, sine };
}

export function sceneChildTransform(parent: ResolvedSceneEntity, child: ResolvedSceneEntity) {
  const { cosine, sine } = sceneAxis(parent.worldRotation);
  return {
    worldX: parent.worldX + (child.x * cosine - child.y * sine) * parent.worldScale,
    worldY: parent.worldY + (child.x * sine + child.y * cosine) * parent.worldScale,
    worldRotation: parent.worldRotation + (child.rotation ?? 0),
    worldScale: parent.worldScale * (child.scale ?? 1),
  };
}

function localOffset(axis: ReturnType<typeof sceneAxis>, horizontal: number, vertical: number) {
  return {
    x: horizontal * axis.cosine + vertical * axis.sine,
    y: vertical * axis.cosine - horizontal * axis.sine,
  };
}

export function sceneLocalPoint(parent: ResolvedSceneEntity | undefined, worldX: number, worldY: number): { x: number; y: number } {
  if (!parent) return { x: worldX, y: worldY };
  const offset = localOffset(sceneAxis(parent.worldRotation ?? 0), worldX - parent.worldX, worldY - parent.worldY);
  const scale = parent.worldScale ?? 1;
  return { x: offset.x === 0 ? 0 : offset.x / scale, y: offset.y === 0 ? 0 : offset.y / scale };
}

export function sceneCollider(object: ResolvedSceneEntity) {
  const scale = object.worldScale ?? 1;
  const halfWidth = object.width * scale / 2;
  const halfHeight = object.height * scale / 2;
  return {
    object, halfWidth, halfHeight, ...sceneAxis(object.worldRotation ?? 0),
    centerX: object.speed > 0 ? Math.fround(object.worldX) : object.worldX,
    centerY: object.speed > 0 ? Math.fround(object.worldY) : object.worldY,
    radius: object.shape === 'circle' ? Math.min(halfWidth, halfHeight) : 0,
  };
}

type SceneCollider = ReturnType<typeof sceneCollider>;

function projectedSize(box: SceneCollider, cosine: number, sine: number) {
  return {
    horizontal: box.halfWidth * Math.abs(cosine) + box.halfHeight * Math.abs(sine),
    vertical: box.halfHeight * Math.abs(cosine) + box.halfWidth * Math.abs(sine),
  };
}

function strictlyLess(distance: number, limit: number) {
  return distance < limit - Math.max(1, Math.abs(limit)) * Number.EPSILON * 32;
}

export function sceneColliderFits(canvas: { width: number; height: number }, collider: SceneCollider) {
  const { object, radius } = collider;
  const extent = radius ? { horizontal: radius, vertical: radius } : projectedSize(collider, collider.cosine, collider.sine);
  return !strictlyLess(object.worldX, extent.horizontal) && !strictlyLess(canvas.width, object.worldX + extent.horizontal)
    && !strictlyLess(object.worldY, extent.vertical) && !strictlyLess(canvas.height, object.worldY + extent.vertical);
}

function centerInBoxAxes(box: SceneCollider, other: SceneCollider) {
  return localOffset(box, other.centerX - box.centerX, other.centerY - box.centerY);
}

function circleOverlapsBox(circle: SceneCollider, box: SceneCollider, margin: number) {
  const center = centerInBoxAxes(box, circle);
  const horizontal = Math.abs(center.x) - box.halfWidth;
  const vertical = Math.abs(center.y) - box.halfHeight;
  const distance = horizontal > 0 && vertical > 0 ? Math.hypot(horizontal, vertical) : Math.max(horizontal, vertical);
  return distance < circle.radius - margin;
}

function overlapOnBoxAxes(box: SceneCollider, other: SceneCollider, margin: number) {
  const center = centerInBoxAxes(box, other);
  const projected = projectedSize(other,
    box.cosine * other.cosine + box.sine * other.sine,
    box.cosine * other.sine - box.sine * other.cosine);
  return Math.abs(center.x) < box.halfWidth + projected.horizontal - margin
    && Math.abs(center.y) < box.halfHeight + projected.vertical - margin;
}

export function sceneCollidersOverlap(mover: SceneCollider, target: SceneCollider): boolean {
  const magnitude = Math.max(Math.abs(mover.centerX), Math.abs(mover.centerY));
  const margin = Math.max(contactEpsilon, magnitude * vectorRelativePrecision);
  if (mover.radius && target.radius) {
    const distance = Math.hypot(mover.centerX - target.centerX, mover.centerY - target.centerY);
    return distance < mover.radius + target.radius - margin;
  }
  if (mover.radius) return circleOverlapsBox(mover, target, margin);
  if (target.radius) return circleOverlapsBox(target, mover, margin);
  return overlapOnBoxAxes(mover, target, margin) && overlapOnBoxAxes(target, mover, margin);
}
