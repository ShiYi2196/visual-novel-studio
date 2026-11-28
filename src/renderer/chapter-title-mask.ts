import { chapterTitleNoise } from '../core/chapter';

let mask: string | undefined;

export function chapterTitleMask() {
  if (mask) return mask;
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 128;
  const context = canvas.getContext('2d'); if (!context) return undefined;
  const pixels = context.createImageData(128, 128); pixels.data.fill(255);
  for (let row = 0; row < 128; row++) for (let column = 0; column < 128; column++) {
    pixels.data[(row * 128 + column) * 4 + 3] = Math.round(chapterTitleNoise((column + .5) / 128, (row + .5) / 128) * 255);
  }
  context.putImageData(pixels, 0, 0); mask = canvas.toDataURL(); return mask;
}
