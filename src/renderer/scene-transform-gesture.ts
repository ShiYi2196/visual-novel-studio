import { sceneWorldLimits, type ResolvedSceneEntity } from '../core/scene-world';
import { sceneChildTransform } from '../core/scene-world-geometry';

export type SceneGrip = 'rotation' | 'scale';
export type SceneAdjustment = { rotation: number } | { scale: number };
type Point = { x: number; y: number };
type Size = { width: number; height: number };

export function sceneGripPositions(object: ResolvedSceneEntity, canvas: Size, viewport: Size) {
  const { width, height } = viewport;
  const centerX = object.worldX * width / canvas.width;
  const centerY = object.worldY * height / canvas.height;
  const halfWidth = object.width * object.worldScale * width / canvas.width / 2;
  const halfHeight = object.height * object.worldScale * height / canvas.height / 2;
  const radians = object.worldRotation * Math.PI / 180;
  const cosine = Math.cos(radians), sine = Math.sin(radians);
  const at = (horizontal: number, vertical: number): Point => ({
    x: centerX + horizontal * cosine - vertical * sine,
    y: centerY + horizontal * sine + vertical * cosine,
  });
  const inside = (point: Point) => point.x >= 14 && point.x <= width - 14 && point.y >= 14 && point.y <= height - 14;
  const rotationAnchors = [at(0, -halfHeight - 20), at(0, halfHeight + 20), at(halfWidth + 20, 0), at(-halfWidth - 20, 0)];
  const scaleAnchors = [1, -1].flatMap(vertical => [1, -1].map(horizontal => at(horizontal * (halfWidth + 10), vertical * (halfHeight + 10))));
  for (const rotation of rotationAnchors) {
    if (!inside(rotation)) continue;
    const scale = scaleAnchors.find(point => inside(point) && Math.max(Math.abs(point.x - rotation.x), Math.abs(point.y - rotation.y)) >= 26);
    if (scale) return { rotation, scale };
  }
  if (width < 60 || height < 32 || centerX < 0 || centerX > width || centerY < 0 || centerY > height) return;
  const middle = Math.max(30, Math.min(width - 30, centerX));
  const row = centerY < height / 2 ? Math.min(height - 14, centerY + 36) : Math.max(14, centerY - 36);
  return { rotation: { x: middle - 15, y: row }, scale: { x: middle + 15, y: row } };
}

export function stepTransform(object: ResolvedSceneEntity, grip: SceneGrip, value: number): SceneAdjustment {
  if (grip === 'scale') {
    return { scale: Math.min(sceneWorldLimits.maxScale, Math.max(sceneWorldLimits.minScale, value)) };
  }
  const rotation = Math.abs(value) > sceneWorldLimits.rotation ? value % 360 : value;
  return { rotation: (rotation - (object.rotation ?? 0)) % 360 === 0 ? object.rotation ?? 0 : rotation };
}

export function dragTransform(object: ResolvedSceneEntity, grip: SceneGrip, origin: Point, cursor: Point, snap: boolean) {
  const initial = Math.hypot(origin.x, origin.y);
  if (initial < 1 || Math.hypot(cursor.x - origin.x, cursor.y - origin.y) < 2) return;
  if (grip === 'scale') {
    const ratio = Math.hypot(cursor.x, cursor.y) / initial;
    const precision = snap ? 10 : 100;
    return stepTransform(object, grip, Math.round((object.scale ?? 1) * ratio * precision) / precision);
  }
  if (Math.hypot(cursor.x, cursor.y) < 2) return;
  const cross = origin.x * cursor.y - origin.y * cursor.x;
  const dot = origin.x * cursor.x + origin.y * cursor.y;
  const step = snap ? 15 : 1;
  const degrees = (object.rotation ?? 0) + Math.atan2(cross, dot) * 180 / Math.PI;
  return stepTransform(object, grip, Math.round(degrees / step) * step);
}

export function sceneTransformPreview(rows: readonly { object: ResolvedSceneEntity }[], selectedId: string, adjustment: SceneAdjustment) {
  const preview = new Map<string, ResolvedSceneEntity>();
  for (const { object } of rows) {
    if (object.id === selectedId) {
      const pose = 'rotation' in adjustment
        ? { worldRotation: object.worldRotation + adjustment.rotation - (object.rotation ?? 0) }
        : { worldScale: object.worldScale * adjustment.scale / (object.scale ?? 1) };
      preview.set(object.id, { ...object, ...adjustment, ...pose });
    } else if (object.parentId) {
      const parent = preview.get(object.parentId);
      if (parent) preview.set(object.id, { ...object, ...sceneChildTransform(parent, object) });
    }
  }
  return preview;
}
