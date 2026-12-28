import { PNG } from 'pngjs';

// 封面与表格中的类别插画共用三张卡面。
const skies = {
  dawn: [[88, 40, 85], [255, 158, 90], [255, 237, 167]],
  dusk: [[22, 43, 87], [91, 178, 188], [200, 255, 238]],
  night: [[40, 33, 88], [157, 111, 191], [255, 215, 192]],
};

function landscape(sky: keyof typeof skies) {
  const image = new PNG({ width: 320, height: 448 });
  const [zenith, horizon, light] = skies[sky];
  const phase = sky === 'dawn' ? 0 : sky === 'dusk' ? 2 : 4;
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      const offset = (y * image.width + x) * 4;
      const dx = x - 160, dy = y - 175;
      const r = Math.hypot(dx, dy);
      const border = Math.min(x, image.width - 1 - x, y, image.height - 1 - y);
      const orb = sky === 'night' ? Math.sqrt(Math.abs(dx)) + Math.sqrt(Math.abs(dy)) < 9.5
        : r < 68 && (sky === 'dawn' || Math.hypot(dx - 27, dy + 20) > 61);
      const ridge = Math.sin(x / 50 + phase) * 32 + Math.sin(x / 19) * 9;
      const depth = y > 376 - ridge ? .2 : y > 316 + ridge ? .43 : y > 263 - ridge ? .62 : 1;
      const gilded = border < 4 || border === 13 || Math.abs(r - 108) < 1 || orb
        || y < 250 && (x * 137 + y * 113 + x * y) % 863 === 0;
      const glow = Math.max(0, 1 - r / 156) * .36;
      for (let channel = 0; channel < 3; channel++) {
        const skyColor = zenith[channel] + (horizon[channel] - zenith[channel]) * Math.min(1, y / 290);
        image.data[offset + channel] = gilded ? light[channel] : ((1 - glow) * skyColor + glow * light[channel]) * depth;
      }
      image.data[offset + 3] = 255;
    }
  }
  return image;
}

export const catalogArt = {
  'assets/dawn.png': () => PNG.sync.write(landscape('dawn')),
  'assets/dusk.png': () => PNG.sync.write(landscape('dusk')),
  'assets/night.png': () => PNG.sync.write(landscape('night')),
};

export function catalogCover() {
  const cover = new PNG({ width: 1280, height: 720 });
  const cards = [
    { image: landscape('dawn'), angle: -.33, cx: 364, cy: 408 },
    { image: landscape('night'), angle: .33, cx: 916, cy: 408 },
    { image: landscape('dusk'), angle: 0, cx: 640, cy: 325 },
  ];
  for (let y = 0; y < cover.height; y++) {
    for (let x = 0; x < cover.width; x++) {
      const offset = (y * cover.width + x) * 4;
      const glow = Math.max(0, 1 - Math.hypot(x - 640, y - 250) / 750);
      cover.data[offset] = 16 + glow * 28;
      cover.data[offset + 1] = 21 + glow * 54;
      cover.data[offset + 2] = 37 + glow * 65;
      cover.data[offset + 3] = 255;
      for (const { image, angle, cx, cy } of cards) {
        const u = Math.floor((x - cx) * Math.cos(angle) + (y - cy) * Math.sin(angle) + image.width / 2);
        const v = Math.floor((y - cy) * Math.cos(angle) - (x - cx) * Math.sin(angle) + image.height / 2);
        if (u < 0 || v < 0 || u >= image.width || v >= image.height) continue;
        const start = (v * image.width + u) * 4;
        image.data.copy(cover.data, offset, start, start + 4);
      }
    }
  }
  return PNG.sync.write(cover);
}
