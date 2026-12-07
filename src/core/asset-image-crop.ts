export interface ImageSize { width: number; height: number }
export interface CropPoint { x: number; y: number }
export type PixelCrop = ImageSize & CropPoint;
export type CropRatio = 'free' | 'original' | 'square';
export type CropHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

function clamp(value: number, minimum: number, maximum: number) {
  return Math.min(maximum, Math.max(minimum, Math.round(value)));
}

export function fullImageCrop(size: ImageSize): PixelCrop {
  return { x: 0, y: 0, width: size.width, height: size.height };
}

function fitWidthHeight(width: number, height: number, size: ImageSize, ratio: CropRatio) {
  if (ratio !== 'free') {
    const aspect = ratio === 'square' ? 1 : size.width / size.height;
    width = Math.min(width, height * aspect);
    height = width / aspect;
  }
  return { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) };
}

export function applyCropRatio(rect: PixelCrop, size: ImageSize, ratio: CropRatio): PixelCrop {
  const fitted = fitWidthHeight(rect.width, rect.height, size, ratio);
  return { ...fitted, x: rect.x + Math.floor((rect.width - fitted.width) / 2), y: rect.y + Math.floor((rect.height - fitted.height) / 2) };
}

export function cropBetween(start: CropPoint, end: CropPoint, size: ImageSize, ratio: CropRatio): PixelCrop | undefined {
  const left = clamp(start.x, 0, size.width), top = clamp(start.y, 0, size.height);
  const right = clamp(end.x, 0, size.width), bottom = clamp(end.y, 0, size.height);
  if (left === right || top === bottom) return undefined;
  const fitted = fitWidthHeight(Math.abs(left - right), Math.abs(top - bottom), size, ratio);
  return { ...fitted, x: right >= left ? left : left - fitted.width, y: bottom >= top ? top : top - fitted.height };
}

export function moveImageCrop(rect: PixelCrop, delta: CropPoint, size: ImageSize): PixelCrop {
  if (!Number.isFinite(delta.x) || !Number.isFinite(delta.y)) return rect;
  return { ...rect, x: clamp(rect.x + delta.x, 0, size.width - rect.width), y: clamp(rect.y + delta.y, 0, size.height - rect.height) };
}

export function resizeImageCrop(rect: PixelCrop, handle: CropHandle, delta: CropPoint, size: ImageSize, ratio: CropRatio): PixelCrop {
  if (!Number.isFinite(delta.x) || !Number.isFinite(delta.y)) return rect;
  const horizontal = handle.includes('w') ? -1 : handle.includes('e') ? 1 : 0;
  const vertical = handle.includes('n') ? -1 : handle.includes('s') ? 1 : 0;
  const anchorX = horizontal < 0 ? rect.x + rect.width : horizontal > 0 ? rect.x : rect.x + rect.width / 2;
  const anchorY = vertical < 0 ? rect.y + rect.height : vertical > 0 ? rect.y : rect.y + rect.height / 2;
  const maximumWidth = horizontal < 0 ? anchorX : horizontal > 0 ? size.width - anchorX : 2 * Math.min(anchorX, size.width - anchorX);
  const maximumHeight = vertical < 0 ? anchorY : vertical > 0 ? size.height - anchorY : 2 * Math.min(anchorY, size.height - anchorY);
  let width = rect.width + horizontal * delta.x, height = rect.height + vertical * delta.y;
  if (ratio === 'free') {
    width = horizontal ? clamp(width, 1, maximumWidth) : rect.width;
    height = vertical ? clamp(height, 1, maximumHeight) : rect.height;
  } else {
    const aspect = ratio === 'square' ? 1 : size.width / size.height;
    const useWidth = horizontal && (!vertical || Math.abs(delta.x) >= Math.abs(delta.y * aspect));
    const desiredWidth = useWidth ? width : height * aspect;
    width = Math.min(maximumWidth, Math.max(1, Math.round(Math.min(maximumWidth, maximumHeight * aspect, Math.max(1, aspect, desiredWidth)))));
    height = Math.min(maximumHeight, Math.max(1, Math.round(width / aspect)));
  }
  return {
    x: Math.round(horizontal < 0 ? anchorX - width : horizontal > 0 ? anchorX : anchorX - width / 2),
    y: Math.round(vertical < 0 ? anchorY - height : vertical > 0 ? anchorY : anchorY - height / 2),
    width, height,
  };
}

export function editCropField(rect: PixelCrop, field: keyof PixelCrop, value: number, size: ImageSize, ratio: CropRatio): PixelCrop {
  if (!Number.isFinite(value)) return rect;
  if (field === 'x') return { ...rect, x: clamp(value, 0, size.width - rect.width) };
  if (field === 'y') return { ...rect, y: clamp(value, 0, size.height - rect.height) };
  const maximum = field === 'width' ? size.width - rect.x : size.height - rect.y;
  const edited = clamp(value, 1, maximum);
  if (ratio === 'free') return { ...rect, [field]: edited };
  return { ...rect, ...fitWidthHeight(field === 'width' ? edited : size.width - rect.x, field === 'height' ? edited : size.height - rect.y, size, ratio) };
}

export function cropOutputSize(crop: PixelCrop, turns: number): ImageSize {
  return turns % 2 ? { width: crop.height, height: crop.width } : { width: crop.width, height: crop.height };
}

export function checkImageCopySize({ width, height }: ImageSize) {
  if (width > 16_384 || height > 16_384 || width * height > 64 * 1024 * 1024) throw new Error('PNG 副本过大，请缩小裁剪范围（最长边 16384 像素，最多 67108864 像素）。');
}
