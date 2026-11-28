export interface IconPixels { width: number; height: number; data: Uint8Array | Uint8ClampedArray }
export interface IconRenderOptions { scale?: number; x?: number; y?: number; background?: string; offsetExtent?: number; viewSize?: number }
interface IconLevel { width: number; height: number; data: Float32Array }
export interface PreparedIconSource { pixels: IconPixels; levels: IconLevel[] }
export function prepareIconSource(source: IconPixels | PreparedIconSource): PreparedIconSource {
  return 'pixels' in source ? source : { pixels: source, levels: [] };
}

/** Store sums of (R×A, G×A, B×A, A) so small features survive repeated reductions without rounding to zero. */
function reducedLevel(source: PreparedIconSource, footprint: number) {
  let block = 1, level: IconLevel | undefined;
  for (let index = 0; block * 4 <= footprint && (!level || level.width > 1 || level.height > 1); index++) {
    block *= 4;
    if (!source.levels[index]) {
      const previous = level ?? source.pixels, width = Math.ceil(previous.width / 4), height = Math.ceil(previous.height / 4);
      const sums = new Float32Array(width * height * 4), input = previous.data;
      for (let row = 0; row < previous.height; row++) for (let column = 0; column < previous.width; column++) {
        const from = (row * previous.width + column) * 4, to = (Math.floor(row / 4) * width + Math.floor(column / 4)) * 4;
        const opacity = input[from + 3], weight = level ? 1 : opacity;
        sums[to] += input[from] * weight; sums[to + 1] += input[from + 1] * weight; sums[to + 2] += input[from + 2] * weight; sums[to + 3] += opacity;
      }
      source.levels[index] = { width, height, data: sums };
    }
    level = source.levels[index];
  }
  return { block, level };
}

function iconAxis(sourceLength: number, targetLength: number, size: number, viewSize: number, halfFactor: number, offset: number) {
  const length = Math.max(1, Math.round(sourceLength * halfFactor * 2));
  const viewStart = (size - viewSize) / 2, step = viewSize / targetLength, start = Math.floor((size - length) / 2) + offset;
  const visibleStart = Math.max(start, viewStart), visibleEnd = Math.min(Number.isFinite(length) ? start + length : Infinity, viewStart + viewSize);
  return { length, sourceLength, targetLength, start, step, viewStart, visibleStart, visibleEnd, footprint: sourceLength / length * step };
}
type IconAxis = ReturnType<typeof iconAxis>;

function areaSpans(axis: IconAxis, block: number) {
  const { length, sourceLength, targetLength, start, step, viewStart, visibleStart, visibleEnd } = axis;
  const spans = new Array<{ first: number; weights: number[] } | undefined>(targetLength);
  const single = visibleEnd - visibleStart < step ? Math.min(targetLength - 1, Math.floor(((visibleStart + visibleEnd) / 2 - viewStart) / step)) : -1;
  for (let index = 0; index < targetLength; index++) {
    if (single >= 0 && index !== single) continue;
    const left = single >= 0 ? visibleStart : Math.max(visibleStart, viewStart + index * step);
    const right = single >= 0 ? visibleEnd : Math.min(visibleEnd, viewStart + (index + 1) * step);
    if (right <= left) continue;
    const from = Math.max(0, (left - start) / length * sourceLength), to = Math.min(sourceLength, (right - start) / length * sourceLength);
    const footprint = single >= 0 ? to - from : axis.footprint, first = Math.floor(from / block), weights: number[] = [];
    for (let cell = first; cell < Math.ceil(to / block); cell++) {
      const begin = cell * block, end = Math.min(sourceLength, begin + block);
      // Each sum is spread over its actual texels (edge blocks can be partial), then averaged over the output footprint.
      weights.push((Math.min(to, end) - Math.max(from, begin)) / ((end - begin) * footprint));
    }
    if (weights.length) spans[index] = { first, weights };
  }
  return spans;
}

function renderIconArea(source: PreparedIconSource, target: IconPixels, horizontal: IconAxis, vertical: IconAxis, background?: number[]) {
  const detail = (axis: IconAxis) => axis.footprint >= axis.sourceLength ? Infinity : axis.footprint;
  const { block, level } = reducedLevel(source, Math.min(detail(horizontal), detail(vertical), Math.max(horizontal.footprint, vertical.footprint)));
  const { width, data } = level ?? source.pixels, columns = areaSpans(horizontal, block), rows = areaSpans(vertical, block);
  for (let row = 0; row < rows.length; row++) {
    const ys = rows[row];
    if (!ys) continue;
    for (let column = 0; column < columns.length; column++) {
      const xs = columns[column];
      if (!xs) continue;
      let red = 0, green = 0, blue = 0, alpha = 0;
      for (let dy = 0; dy < ys.weights.length; dy++) {
        let at = ((ys.first + dy) * width + xs.first) * 4;
        for (const xWeight of xs.weights) {
          const weight = xWeight * ys.weights[dy], opacity = data[at + 3] * weight, colorWeight = level ? weight : opacity;
          red += data[at] * colorWeight; green += data[at + 1] * colorWeight; blue += data[at + 2] * colorWeight; alpha += opacity; at += 4;
        }
      }
      if (!alpha) continue;
      const pixel = (row * target.width + column) * 4;
      if (background) {
        const remaining = 1 - alpha / 255;
        target.data[pixel] = Math.round(red / 255 + background[0] * remaining);
        target.data[pixel + 1] = Math.round(green / 255 + background[1] * remaining);
        target.data[pixel + 2] = Math.round(blue / 255 + background[2] * remaining);
        target.data[pixel + 3] = 255;
      } else {
        target.data[pixel] = Math.round(red / alpha); target.data[pixel + 1] = Math.round(green / alpha);
        target.data[pixel + 2] = Math.round(blue / alpha); target.data[pixel + 3] = Math.round(alpha);
      }
    }
  }
}

/** Adaptive foregrounds have a 108-unit canvas, a 72-unit mask and a 66-unit safe circle. */
export function androidIconLayout(scale = 1) {
  const canvas = 432, mask = 288, safeDiameter = 264;
  const halfContent = Math.floor(safeDiameter / Math.SQRT2 / 2 * scale);
  return { canvas, mask, safeDiameter, inset: canvas / 2 - halfContent };
}

/** Sample a centered view of the canonical icon canvas into a fixed RGBA buffer. */
export function renderIconPixels(image: IconPixels | PreparedIconSource, target: IconPixels, size: number, inset = 0, options: IconRenderOptions = {}): void {
  const prepared = prepareIconSource(image), source = prepared.pixels;
  const halfFactor = (size / 2 - inset) / Math.max(source.width, source.height) * (options.scale ?? 1);
  const extent = options.offsetExtent ?? size, viewSize = options.viewSize ?? size, viewStart = (size - viewSize) / 2;
  const horizontal = iconAxis(source.width, target.width, size, viewSize, halfFactor, Math.round((options.x ?? 0) * extent));
  const vertical = iconAxis(source.height, target.height, size, viewSize, halfFactor, Math.round((options.y ?? 0) * extent));
  const sampleAxis = ({ length, sourceLength, targetLength, start, step, visibleStart, visibleEnd }: IconAxis) => {
    const samples = new Float64Array(targetLength);
    if (!Number.isFinite(length)) return samples.fill((sourceLength - 1) / 2);
    const coordinate = (position: number) => Math.max(0, Math.min(sourceLength - 1, (position - start) / length * sourceLength - .5));
    samples.fill(-1);
    if (visibleEnd <= visibleStart) return samples;
    if (visibleEnd - visibleStart < step) {
      const middle = (visibleStart + visibleEnd) / 2;
      samples[Math.min(targetLength - 1, Math.floor((middle - viewStart) / step))] = coordinate(middle);
      return samples;
    }
    for (let index = 0; index < targetLength; index++) {
      const position = viewStart + (index + .5) * step;
      if (position >= visibleStart && position < visibleEnd) samples[index] = coordinate(position);
    }
    return samples;
  };
  const color = options.background, background = color ? [1, 3, 5].map(at => parseInt(color.slice(at, at + 2), 16)) : undefined;
  const output = target.data, input = source.data;
  if (background) {
    const [red, green, blue] = background;
    for (let pixel = 0; pixel < output.length; pixel += 4) {
      output[pixel] = red; output[pixel + 1] = green; output[pixel + 2] = blue; output[pixel + 3] = 255;
    }
  } else output.fill(0);
  if (horizontal.visibleEnd <= horizontal.visibleStart || vertical.visibleEnd <= vertical.visibleStart) return;
  if (horizontal.footprint > 1 || vertical.footprint > 1) return renderIconArea(prepared, target, horizontal, vertical, background);
  const columns = sampleAxis(horizontal), rows = sampleAxis(vertical);
  for (let row = 0; row < rows.length; row++) {
    const sy = rows[row];
    if (sy < 0) continue;
    const y0 = Math.floor(sy), y1 = Math.min(source.height - 1, y0 + 1), dy = sy - y0;
    for (let column = 0; column < columns.length; column++) {
      const sx = columns[column];
      if (sx < 0) continue;
      const x0 = Math.floor(sx), x1 = Math.min(source.width - 1, x0 + 1), dx = sx - x0;
      const topLeft = (y0 * source.width + x0) * 4, topRight = (y0 * source.width + x1) * 4;
      const bottomLeft = (y1 * source.width + x0) * 4, bottomRight = (y1 * source.width + x1) * 4;
      const a00 = input[topLeft + 3] / 255 * ((1 - dx) * (1 - dy)), a10 = input[topRight + 3] / 255 * (dx * (1 - dy));
      const a01 = input[bottomLeft + 3] / 255 * ((1 - dx) * dy), a11 = input[bottomRight + 3] / 255 * (dx * dy);
      const alpha = a00 + a10 + a01 + a11, pixel = (row * target.width + column) * 4;
      if (alpha === 0) continue;
      for (let channel = 0; channel < 3; channel++) {
        const rgb = input[topLeft + channel] * a00 + input[topRight + channel] * a10 + input[bottomLeft + channel] * a01 + input[bottomRight + channel] * a11;
        output[pixel + channel] = background ? Math.round(rgb + background[channel] * (1 - alpha)) : Math.round(rgb / alpha);
      }
      output[pixel + 3] = background ? 255 : Math.round(alpha * 255);
    }
  }
}
