import { PNG } from 'pngjs';

const palettes = {
  lin: { sky: 0xffd589, hair: 0x284158, shadow: 0x19253e, shine: 0x496981, scarf: 0x49bdaa, coat: 0x216e72 },
  yu: { sky: 0xa1dfd6, hair: 0xb85a4b, shadow: 0x642f42, shine: 0xf2a266, scarf: 0xffbf66, coat: 0xa14549 },
  xia: { sky: 0xffb8a3, hair: 0x725487, shadow: 0x3b3059, shine: 0xbc92bd, scarf: 0xd891b3, coat: 0x714a78 },
};

function pixel(image: PNG, x: number, y: number, rgb: number) {
  const offset = (y * image.width + x) * 4;
  image.data.writeUInt32BE(rgb * 256 + 255, offset);
}

// 按 32 格绘制头像，封面和列表使用同一套像素插画。
function portrait(image: PNG, id: keyof typeof palettes, cx: number, cy: number, scale: number) {
  const { sky, hair, shadow, shine, scarf, coat } = palettes[id];
  const face = 0xffdfbd, blush = 0xffa494, light = 0xfff1bd;
  function paint(x: number, y: number) {
    const dx = Math.abs(x - 15.5);
    const radius = Math.hypot(dx, y - 15.5);
    if (radius > 16) return;
    if (radius > 15) return light;
    let color = sky;
    if (dx > 10 && (y === 18 || y === 19 || y > 23)) color = light;
    if (id === 'xia' && Math.hypot(dx - 9, y - 9) < 4) color = shadow;
    if (id === 'lin' && dx < 10 && y >= 14 && y < 27) color = shadow;
    if (id === 'yu' && y < 8 && Math.abs(x - 14 + y) < 3) color = hair;
    if (Math.hypot(dx, y - 14) < 11) color = shadow;
    if (Math.hypot(dx, y - 13) < 10) color = hair;
    if (y === 8 && dx < 7 && (dx > 3 || x === 14)) color = shine;
    if (y === 9 && dx >= 6 && dx < 8) color = shine;
    if (y >= 16 && y <= 19 && dx < 10) color = blush;
    const fringe = id === 'lin' ? 11 + (x + 2) % 5 : id === 'yu' ? 11 + Math.floor(dx / 2) : 14 - Math.floor(dx / 3);
    if (y >= fringe && dx < 8 && Math.hypot(dx, y - 16) < 8.5) {
      color = face;
      if (dx >= 3 && dx < 5 && y >= 16 && y <= 18) color = y === 16 && dx < 4 ? 0xffffff : shadow;
      if (dx >= 5 && dx < 7 && y === 19) color = blush;
      if (dx < 1 && y === 21) color = shadow;
    }
    if (y >= 24 && dx < y - 20) color = coat;
    if (y >= 23 && y <= 26 && dx < 6 && (dx > 3 || y > 23)) color = scarf;
    if (y >= 27 && dx < 1) color = light;
    if (id === 'lin' && (Math.abs(x - 23) + Math.abs(y - 12) <= 2 || x === 23 && y === 9)) color = light;
    if (id === 'xia' && (Math.abs(x - 8) + Math.abs(y - 11) <= 2 || x === 11 && y === 9)) color = light;
    return color;
  }
  for (let y = 0; y < 32; y++) {
    for (let x = 0; x < 32; x++) {
      const color = paint(x, y);
      if (color === undefined) continue;
      const left = cx + (x - 16) * scale, top = cy + (y - 16) * scale;
      for (let v = top; v < top + scale; v++) {
        for (let u = left; u < left + scale; u++) pixel(image, u, v, color);
      }
    }
  }
}

function avatar(id: keyof typeof palettes) {
  const image = new PNG({ width: 160, height: 160 });
  portrait(image, id, 80, 80, 5);
  return PNG.sync.write(image);
}

export const growthArt = {
  'assets/lin.png': () => avatar('lin'),
  'assets/yu.png': () => avatar('yu'),
  'assets/xia.png': () => avatar('xia'),
};

export function growthCover() {
  const image = new PNG({ width: 1280, height: 720 });
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      const u = Math.floor(x / 8), v = Math.floor(y / 8);
      const horizon = Math.floor(55 + 6 * Math.sin(u / 9) + 3 * Math.sin(u / 4));
      const glow = Math.max(0, 1 - Math.hypot(u - 80, v - 50) / 88);
      const sky = 0x112839 + 0x10000 * Math.floor(33 * glow) + 256 * Math.floor(116 * glow) + Math.floor(85 * glow);
      let color = v > horizon + 16 ? 0x112839 : v > horizon ? 0x1e5055 : sky;
      if (v < horizon && (u * 127 + v * 33 + v * u) % 197 === 0) color = 0x94e2cd;
      pixel(image, x, y, color);
    }
  }
  for (const [cx, cy, size] of [[180, 160, 8], [421, 115, 14], [893, 146, 8], [1106, 116, 11], [955, 610, 8], [296, 634, 9]]) {
    for (let y = -3 * size; y < 3 * size; y++) {
      for (let x = -3 * size; x < 3 * size; x++) {
        if (Math.abs(x) < size / 2 || Math.abs(y) < size / 2 || Math.abs(x) + Math.abs(y) <= 2 * size) {
          pixel(image, cx + x, cy + y, 0xffecad);
        }
      }
    }
  }
  portrait(image, 'yu', 270, 395, 11);
  portrait(image, 'xia', 1010, 395, 11);
  portrait(image, 'lin', 640, 337, 15);
  return PNG.sync.write(image);
}
