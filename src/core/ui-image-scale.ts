import type { UiComponent } from './model';
import { uiComponentHasRegion, uiComponentRegion } from './ui-component-region';
import { uiImageCrop, uiImagePatches } from './ui-image';
import type { UiLayoutGeometry } from './ui-layout';

export interface UiImageSize { width: number; height: number }

export function uiImageScale(component: UiComponent, size: UiImageSize, geometry: UiLayoutGeometry) {
  if (![size.width, size.height].every(value => Number.isFinite(value) && value > 0)) return;
  if (![geometry.width, geometry.height].every(value => Number.isFinite(value) && value >= 0)) return;
  const source = uiImageCrop(size.width, size.height, component.imageEffects);
  if (source.width <= 0 || source.height <= 0) return;
  const surfaceWidth = Math.max(1, Math.round(geometry.width)), surfaceHeight = Math.max(1, Math.round(geometry.height));
  const patches = uiImagePatches(source, surfaceWidth, surfaceHeight, component.style?.imageFit, component.skin?.borders);
  const axisX = Math.hypot(geometry.matrix[0], geometry.matrix[1]), axisY = Math.hypot(geometry.matrix[2], geometry.matrix[3]);
  if (!Number.isFinite(axisX + axisY)) return;
  const overall = { x: geometry.width / source.width * axisX, y: geometry.height / source.height * axisY };
  if (!geometry.width || !geometry.height) return { source, ...overall, uniform: true, axisX, axisY };
  if (!patches.length) return;
  const scales = patches.map(patch => ({ x: patch.target.width / patch.source.width * geometry.width / surfaceWidth * axisX, y: patch.target.height / patch.source.height * geometry.height / surfaceHeight * axisY }));
  const first = scales[0];
  const uniform = scales.every(scale => Math.abs(scale.x - first.x) < 1e-8 && Math.abs(scale.y - first.y) < 1e-8);
  return { source, ...(component.style?.imageFit === 'nineSlice' ? overall : first), uniform, axisX, axisY };
}

export function uiImageScaleProblem(component: UiComponent, size: UiImageSize, geometry: UiLayoutGeometry, displayed = component): string | undefined {
  if (component.kind !== 'image' || component.imageMode === 'color') return '请选择图片组件。';
  if (component.editor?.locked) return '请先解锁此组件。';
  const source = uiImageCrop(size.width, size.height, displayed.imageEffects);
  if (![source.width, source.height].every(value => Number.isFinite(value) && value > 0)) return '取图范围为空。';
  const axisX = Math.hypot(geometry.matrix[0], geometry.matrix[1]), axisY = Math.hypot(geometry.matrix[2], geometry.matrix[3]);
  if (![axisX, axisY, geometry.basis.width, geometry.basis.height].every(value => Number.isFinite(value) && value > 1e-10)) return '对象区域或缩放为零，请先调整对象。';
  const dot = geometry.matrix[0] * geometry.matrix[2] + geometry.matrix[1] * geometry.matrix[3];
  if (Math.abs(dot / axisX / axisY) > 1e-8) return '父对象产生了斜切，请先调整旋转或缩放。';
  const fields = uiComponentHasRegion(component)
    ? component.region?.mode === 'custom' ? ['regionWidth', 'regionHeight'] : ['regionX', 'regionY', 'regionWidth', 'regionHeight']
    : ['width', 'height'];
  if (fields.some(field => component.propertyControls?.[field]) || !component.objectId && component.transformInput) return '区域大小已关联，请先解除关联。';
  if (component.propertyControls?.imageFit) return '图片适应方式已关联，请先解除关联。';
}

export function setUiImageScale(component: UiComponent, size: UiImageSize, geometry: UiLayoutGeometry, scale: { x?: number; y?: number }, displayed = component): void {
  const problem = uiImageScaleProblem(component, size, geometry, displayed);
  if (problem) throw new Error(problem);
  const current = uiImageScale(displayed, size, geometry);
  if (!current) throw new Error('无法解析当前图片缩放。');
  const next = { x: scale.x ?? current.x, y: scale.y ?? current.y };
  if (![next.x, next.y].every(value => Number.isFinite(value) && value >= 0)) throw new Error('缩放必须是大于或等于 0 的数值。');
  const width = current.source.width * next.x / current.axisX / geometry.basis.width;
  const height = current.source.height * next.y / current.axisY / geometry.basis.height;
  if (![width, height].every(Number.isFinite)) throw new Error('缩放超出可用范围。');
  if (uiComponentHasRegion(component)) component.region = { ...uiComponentRegion(component), mode: 'custom', width, height };
  else { component.width = width; component.height = height; }
  component.style = { ...component.style, imageFit: 'stretch' };
}
