import type { HotspotRect } from './interaction-stage-edit';
import type { Asset, Project, VisualObject } from './model';
import { portraitGeometry } from './portrait';
import type { InteractionObjectTarget } from './story-object-schema';
import { uiClipPolygon, uiMultiply, uiPolygonBounds, uiRectPolygon, uiTransformPoint, uiTranslate, type UiMatrix, type UiPixelRect } from './ui-layout';

type Canvas = { width: number; height: number };
type Transform = { x: number; y: number; rotation: number };
type ObjectPose = Transform & { scale: number; scaleX?: number; scaleY?: number; opacity?: number; visible?: boolean };

export function sceneInteractionTargetProblem(project: Project, sceneId: string, target: Extract<InteractionObjectTarget, { kind: 'scene' }>) {
  if (target.sceneId === sceneId && project.scenes.find(scene => scene.id === sceneId)?.objects?.some(item => item.id === target.entityId)) return;
  if (target.sceneId !== sceneId || project.scenes.some(scene => scene.id !== sceneId && scene.objects?.some(item => item.id === target.entityId))) {
    return '绑定的场景对象属于其他场景，请重新选择本场景的对象。';
  }
  return '绑定的场景对象已不存在，请重新选择本场景的对象。';
}

export function interactionActorBounds(canvas: Canvas, asset?: Asset) {
  const { width, height, bounds } = portraitGeometry(asset, canvas.width * .35, canvas.height);
  return { ...bounds, x: bounds.x - width / 2, y: bounds.y - height };
}

export function interactionVisualBounds(object: VisualObject | undefined, width: number, height: number) {
  const clip = object?.content === 'text' ? object.textClip : undefined;
  return clip ? { x: (clip.x - .5) * width, y: (clip.y - .5) * height, width: clip.width * width, height: clip.height * height }
    : { x: -width / 2, y: -height / 2, width, height };
}

export function stagePoseMatrix(pose: ObjectPose, width: number, height: number): UiMatrix {
  const angle = pose.rotation * Math.PI / 180;
  const cosine = Math.cos(angle), sine = Math.sin(angle);
  const horizontal = pose.scale * (pose.scaleX ?? 1), vertical = pose.scale * (pose.scaleY ?? 1);
  return [cosine * horizontal, sine * horizontal, -sine * vertical, cosine * vertical, pose.x * width, pose.y * height];
}

export function interactionProjection({ width, height }: Canvas, camera: Transform & { zoom: number }) {
  const view = uiMultiply(stagePoseMatrix({ x: camera.x + .5, y: camera.y + .5, rotation: camera.rotation, scale: camera.zoom }, width, height),
    uiTranslate(-width / 2, -height / 2));
  const screen = uiRectPolygon({ x: 0, y: 0, width, height });
  return (pose: ObjectPose, bounds: UiPixelRect) => {
    if (pose.visible === false || (pose.opacity ?? 1) <= 0 || width <= 0 || height <= 0 || camera.zoom <= 0
      || bounds.width <= 0 || bounds.height <= 0 || Math.abs(pose.scale * (pose.scaleX ?? 1)) < 1e-9 || Math.abs(pose.scale * (pose.scaleY ?? 1)) < 1e-9) return;
    const matrix = uiMultiply(view, stagePoseMatrix(pose, width, height));
    const polygon = uiClipPolygon(uiRectPolygon(bounds).map(point => uiTransformPoint(matrix, point)), screen);
    if (polygon.length < 3) return;
    const rect = uiPolygonBounds(polygon);
    if (rect.width > 1e-9 && rect.height > 1e-9) return { matrix, polygon, rect };
  };
}

export function interactionObjectRect(canvas: Canvas, pose: ObjectPose, bounds: UiPixelRect, camera: Transform & { zoom: number }): HotspotRect | undefined {
  const rect = interactionProjection(canvas, camera)(pose, bounds)?.rect;
  if (rect) return { x: rect.x / canvas.width, y: rect.y / canvas.height, width: rect.width / canvas.width, height: rect.height / canvas.height };
}
