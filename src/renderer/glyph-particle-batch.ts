import type { GlyphParticle } from '../core/visual-glyph-particles';

type ScreenMatrix = Pick<DOMMatrixReadOnly, 'a' | 'b' | 'c' | 'd' | 'e' | 'f'> & { is2D?: boolean };
type Bounds = Pick<DOMRectReadOnly, 'left' | 'right' | 'top' | 'bottom'>;
type BufferSize = { width: number; height: number };
type MeasureGlyphBatch = (clipFor: (viewport: Element) => DOMRectReadOnly) => () => void;
const pendingBatches = new Set<MeasureGlyphBatch>();

export function queueGlyphBatch(measure: MeasureGlyphBatch) {
  if (!pendingBatches.size) queueMicrotask(() => {
    const pending = [...pendingBatches]; pendingBatches.clear();
    const clips = new Map<Element, DOMRectReadOnly>();
    const clipFor = (viewport: Element) => {
      let clip = clips.get(viewport);
      if (!clip) { clip = viewport.getBoundingClientRect(); clips.set(viewport, clip); }
      return clip;
    };
    const paints = pending.map(read => read(clipFor));
    paints.forEach(paint => paint());
  });
  pendingBatches.add(measure);
  return () => { pendingBatches.delete(measure); };
}

const tile = 64;
const fitsBuffer = (width: number, height: number) => width <= 4096 && height <= 4096 && width * height <= 4 * 1024 * 1024;

export function glyphBatchFrame(particles: GlyphParticle[], width: number, height: number, matrix: ScreenMatrix, dpr: number, clip: Bounds, previous?: BufferSize) {
  const scaleX = matrix.a * dpr, scaleY = matrix.d * dpr, translateX = matrix.e * dpr, translateY = matrix.f * dpr;
  if (matrix.is2D === false || matrix.b !== 0 || matrix.c !== 0 || !(scaleX > 0 && scaleY > 0) ||
      ![scaleX, scaleY, translateX, translateY, width, height, clip.left, clip.top, clip.right, clip.bottom].every(Number.isFinite)) return;
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const particle of particles) {
    const centerX = (particle.x - .5) * width, centerY = (particle.y - .5) * height, radius = particle.size / 2;
    left = Math.min(left, centerX - radius); top = Math.min(top, centerY - radius);
    right = Math.max(right, centerX + radius); bottom = Math.max(bottom, centerY + radius);
  }
  if (![left, top, right, bottom].every(Number.isFinite)) return;
  // Clip only to the actual viewing window, never to the author's emitter rectangle.
  left = Math.max(left * scaleX + translateX - 2, clip.left * dpr - 2);
  top = Math.max(top * scaleY + translateY - 2, clip.top * dpr - 2);
  right = Math.min(right * scaleX + translateX + 2, clip.right * dpr + 2);
  bottom = Math.min(bottom * scaleY + translateY + 2, clip.bottom * dpr + 2);
  const empty = right <= left || bottom <= top;
  left = empty ? 0 : Math.floor(left / tile) * tile; top = empty ? 0 : Math.floor(top / tile) * tile;
  let pixelWidth = empty ? 1 : Math.ceil(right / tile) * tile - left, pixelHeight = empty ? 1 : Math.ceil(bottom / tile) * tile - top;
  if (!fitsBuffer(pixelWidth, pixelHeight)) return;
  if (!empty && previous) {
    const reuseWidth = Math.max(previous.width, pixelWidth), reuseHeight = Math.max(previous.height, pixelHeight);
    if (fitsBuffer(reuseWidth, reuseHeight)) { pixelWidth = reuseWidth; pixelHeight = reuseHeight; }
  }
  const offsetX = translateX - left, offsetY = translateY - top;
  return { pixelWidth, pixelHeight, scaleX, scaleY, offsetX, offsetY, empty,
    x: -offsetX / scaleX, y: -offsetY / scaleY, width: pixelWidth / scaleX, height: pixelHeight / scaleY };
}

export function paintGlyphBatch(context: CanvasRenderingContext2D, frame: NonNullable<ReturnType<typeof glyphBatchFrame>>, particles: GlyphParticle[], width: number, height: number) {
  const { pixelWidth, pixelHeight, scaleX, scaleY, offsetX, offsetY } = frame;
  context.resetTransform(); context.clearRect(0, 0, pixelWidth, pixelHeight);
  if (frame.empty) return;
  context.setTransform(scaleX, 0, 0, scaleY, offsetX, offsetY);
  for (const particle of particles) {
    const centerX = (particle.x - .5) * width, centerY = (particle.y - .5) * height, radius = particle.size / 2;
    if ((centerX + radius) * scaleX + offsetX < 0 || (centerY + radius) * scaleY + offsetY < 0 ||
        (centerX - radius) * scaleX + offsetX > pixelWidth || (centerY - radius) * scaleY + offsetY > pixelHeight) continue;
    const gradient = context.createRadialGradient(centerX, centerY, 0, centerX, centerY, radius);
    gradient.addColorStop(0, particle.color); gradient.addColorStop(1, particle.color + '00');
    context.globalAlpha = particle.opacity; context.fillStyle = gradient;
    context.beginPath(); context.arc(centerX, centerY, radius, 0, Math.PI * 2); context.fill();
  }
}
