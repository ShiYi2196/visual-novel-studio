export const maxTimedGifBytes = 128 * 1024 * 1024;
const maxFramePixels = 16 * 1024 * 1024, maxSequencePixels = 256 * 1024 * 1024;
export interface GifClock { ends: number[]; plays: number }
type Patch = { left: number; top: number; width: number; height: number; palette: Uint8Array; transparent: number; disposal: number; interlaced: boolean; minimum: number; data: Uint8Array };
export interface TimedGif extends GifClock { width: number; height: number; background?: Uint8Array; patches: Patch[] }
const invalid = (): never => { throw Error('GIF 帧数据不完整或无效。'); };

export function parseTimedGif(bytes: Uint8Array): TimedGif {
  if (bytes.length > maxTimedGifBytes) throw Error('GIF 超过 128 MiB，无法逐帧预览。');
  let at = 0;
  const take = (length: number) => { if (at + length > bytes.length) invalid(); const start = at; at += length; return bytes.subarray(start, at); };
  const byte = () => take(1)[0], word = () => byte() + byte() * 256;
  const blocks = (collect = false) => {
    const start = at;
    let size = byte(), count = 0;
    while (size) { take(size); count += size; size = byte(); }
    if (!collect) return new Uint8Array(0);
    const result = new Uint8Array(count);
    for (let index = start, offset = 0; bytes[index];) { const size = bytes[index++]; result.set(bytes.subarray(index, index + size), offset); index += size; offset += size; }
    return result;
  };
  if (!/^GIF8[79]a$/.test(String.fromCharCode(...take(6)))) invalid();
  const width = word(), height = word(), flags = byte(), backgroundIndex = byte(); byte();
  if (!width || !height || width * height > maxFramePixels) throw Error('GIF 画布尺寸无效或超过 16 百万像素。');
  const palette = (flags: number) => flags & 128 ? take(3 * (2 << (flags & 7))) : undefined;
  const globalPalette = palette(flags), background = globalPalette?.subarray(backgroundIndex * 3, backgroundIndex * 3 + 3);
  const patches: Patch[] = [], ends: number[] = [];
  let delay = 0, transparent = -1, disposal = 0, plays = 1, total = 0;
  while (at < bytes.length) {
    const marker = byte();
    if (marker === 0x3b) break;
    if (marker === 0x21) {
      const label = byte();
      if (label === 0xf9) {
        if (byte() !== 4) invalid();
        const control = byte(); delay = word() * 10; const index = byte();
        disposal = control >> 2 & 7; transparent = control & 1 ? index : -1;
        if (byte() !== 0) invalid();
      } else if (label === 0xff) {
        const name = String.fromCharCode(...take(byte()));
        const repeat = name === 'NETSCAPE2.0' || name === 'ANIMEXTS1.0';
        if (repeat && bytes[at] === 3 && bytes[at + 1] === 1) { const cycles = bytes[at + 2] + bytes[at + 3] * 256; plays = cycles ? cycles + 1 : 0; }
        blocks();
      } else { blocks(); if (label === 1) { delay = disposal = 0; transparent = -1; } }
      continue;
    }
    if (marker !== 0x2c) invalid();
    const left = word(), top = word(), frameWidth = word(), frameHeight = word(), flags = byte();
    if (!frameWidth || !frameHeight || left + frameWidth > width || top + frameHeight > height) invalid();
    if (patches.length >= 4096 || width * height * (patches.length + 1) > maxSequencePixels) throw Error('GIF 总帧像素或帧数超过逐帧预览上限，请缩小或分段导入。');
    const colors = palette(flags) ?? globalPalette ?? invalid(), minimum = byte();
    if (minimum < 2 || minimum > 8) invalid();
    patches.push({ left, top, width: frameWidth, height: frameHeight, palette: colors, transparent, disposal, interlaced: !!(flags & 64), minimum, data: blocks(true) });
    ends.push(total += delay || 100); delay = disposal = 0; transparent = -1;
  }
  if (!patches.length) invalid();
  return { width, height, patches, ends, plays, background: background?.length === 3 ? background : undefined };
}

export function timedGifFrame({ ends, plays }: GifClock, seconds: number) {
  const elapsed = Math.max(0, Math.floor(seconds * 1000 + 1e-7)), cycle = ends[ends.length - 1];
  if (plays && elapsed >= cycle * plays) return ends.length - 1;
  const position = elapsed % cycle;
  let low = 0, high = ends.length - 1;
  while (low < high) { const middle = (low + high) >>> 1; if (ends[middle] <= position) low = middle + 1; else high = middle; }
  return low;
}

function indices({ data, minimum, width, height }: Patch) {
  const clear = 1 << minimum, end = clear + 1, pixels = new Uint8Array(width * height);
  const prefix = new Uint16Array(4096), suffix = new Uint8Array(4096), stack = new Uint8Array(4097);
  let bits = minimum + 1, next = end + 1, previous = -1, first = 0, bit = 0, offset = 0;
  while (offset < pixels.length) {
    if (bit + bits > data.length * 8) invalid();
    const index = bit >>> 3, code = ((data[index] | data[index + 1] << 8 | data[index + 2] << 16) >>> (bit & 7)) & ((1 << bits) - 1); bit += bits;
    if (code === clear) { bits = minimum + 1; next = end + 1; previous = -1; continue; }
    if (code === end || code > next || (previous === -1 && code >= clear)) invalid();
    let chain = code, length = 0;
    if (code === next) { stack[length++] = first; chain = previous; }
    while (chain >= clear) { stack[length++] = suffix[chain]; chain = prefix[chain]; }
    stack[length++] = first = chain;
    if (offset + length > pixels.length) invalid();
    while (length) pixels[offset++] = stack[--length];
    if (previous !== -1 && next < 4096) {
      prefix[next] = previous; suffix[next++] = first;
      if (next === 1 << bits && bits < 12) bits++;
    }
    previous = code;
  }
  return pixels;
}

export function* timedGifFrames(gif: TimedGif) {
  const canvas = new Uint8ClampedArray(gif.width * gif.height * 4);
  const fill = (left: number, top: number, width: number, height: number, clear: boolean) => {
    const color = clear ? undefined : gif.background;
    for (let row = top; row < top + height; row++) {
      const start = (row * gif.width + left) * 4, end = start + width * 4;
      if (!color) canvas.fill(0, start, end);
      else for (let offset = start; offset < end; offset += 4) { canvas[offset] = color[0]; canvas[offset + 1] = color[1]; canvas[offset + 2] = color[2]; canvas[offset + 3] = 255; }
    }
  };
  fill(0, 0, gif.width, gif.height, gif.patches[0].transparent >= 0);
  for (const patch of gif.patches) {
    const before = patch.disposal === 3 ? canvas.slice() : undefined, pixels = indices(patch);
    const passes = patch.interlaced ? [[0, 8], [4, 8], [2, 4], [1, 2]] : [[0, 1]];
    let index = 0;
    for (const [start, step] of passes) for (let row = start; row < patch.height; row += step) {
      let offset = ((patch.top + row) * gif.width + patch.left) * 4;
      for (let column = 0; column < patch.width; column++, offset += 4) {
        const color = pixels[index++]; if (color === patch.transparent) continue;
        if (color * 3 + 2 >= patch.palette.length) invalid();
        canvas[offset] = patch.palette[color * 3]; canvas[offset + 1] = patch.palette[color * 3 + 1]; canvas[offset + 2] = patch.palette[color * 3 + 2]; canvas[offset + 3] = 255;
      }
    }
    yield canvas;
    if (before) canvas.set(before);
    else if (patch.disposal === 2) fill(patch.left, patch.top, patch.width, patch.height, patch.transparent >= 0);
  }
}
