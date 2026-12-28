import { PNG } from 'pngjs';

// 原画以像素为单位，图标和封面用整数倍放大，避免缩放时出现半透明边线。
const palette: Record<string, number> = {
  '#': 0x172030, b: 0x593344, c: 0x994a32, r: 0xdc693c, o: 0xf7a444, y: 0xffd779,
  w: 0xfff2ca, s: 0x97babc, a: 0xd5e4cf, t: 0x21605c, g: 0x379276, m: 0x80d59b, l: 0xd5f380,
};
const icons = {
  tea: [
    '.........###', '....##..#llm#', '...#mm##lmg#', '...#glmlgg#', '....##mg##',
    '.###########', '#waawwwwwwaa###', '#w#llmmggg#a#ws#', '#aw########s##a#', '#awaaaaaaas#.#s#',
    '.#wmggggggs##a#', '.#amgggggtsss#', '..#assssss###', '...#######', '...#aaaaa#', '....#####',
  ],
  bread: [
    '', '', '.......#####', '.....##wwyyo#', '....#ywoyyyyo#', '...#wyyooyyyyo#',
    '..#wyoyyroryyo#', '.#wyyyoyyrrroo#', '.#yoryyoooyyoc#', '#yyoroyyyyyoc#', '#yyyoroyyoocc#',
    '#oyyyyyyoocc#', '.#ooooooccc#', '..#cccccc##', '...######',
  ],
  bandage: [
    '', '', '......######', '.....#wwwwwa#', '....#wwaaaaas#', '...#waawwwwas#',
    '..#wawwwrrwwas#', '.#wwawwwrrwwas#', '.#wawwrrrrrrwas#', '.#wawwrrrrrrwas#',
    '..#aawwwrrwwas#', '..#asawwrrwas#', '...#assaaaass#', '....##sssss##', '......#####',
  ],
  juice: [
    '......####', '.....#yoro#', '.....#occo#', '....#wwaaas#', '.....#waas#', '....#wwaaas#',
    '...#waaawwss#', '..#waoooooors#', '..#wowyyoorrs#', '..#wowyooorrs#', '..#sorooorrcs#',
    '..#sorrrrcccs#', '..#asccccccts#', '...#asssssss#', '....########',
  ],
  biscuit: [
    '', '.....######', '...##wyyyyo#', '..#wyyybyyyo#', '.#wyyybbyyooo#', '.#ywoyyyyoybo#',
    '#yybboyoyybboc#', '#yybbyyooyyyoc#', '#oyyyybbbyyooc#', '#oyoyybboyoocc#', '.#oobyyyyoboc#',
    '.#oobbyyooocc#', '..#ooooooocc#', '...##cccccc#', '.....######',
  ],
  salve: [
    '', '...........###', '..........#ll#', '.....###.#lmg#', '.....#mm#mg##', '......#ggg#',
    '...##########', '..#wwyyyyyyyo#', '..#ooorrrrooc#', '...##########', '..#wmmmaaaamg#', '..#wmgawwawgg#',
    '..#amgaaaawgg#', '..#smggggggtt#', '...#sttttttt#', '....########',
  ],
};
const backpack = [
  '.........########', '........#yyoooorr#', '.......#yo######rc#', '.......#oc#....#cb#',
  '.....################', '....#wwyyyyyyyyyyyooo#', '...#yyoooooooooooorrrc#', '...#ooooooywyooooorrrc#',
  '..#ryoooooywyoooooorrcc#', '..#cooooyywwwyyooorrccb#', '..#cooooooywyooooorrccb#', '..#crrooooywyoooorrrccb#',
  '..#ccrrrrooooorrrrcccbb#', '.###cccrrrrrrrrrccccbb###', '#gmg##cccc####ccccbb##gmg#', '#mggtb####ywwy####bbbtggt#',
  '#gggtbcoooybbyooorcbbtggt#', '#ttttbcroooyyooorrcbbtttt#', '#gmg#bcrooorrroorrcbb#gmg#', '#ggg#b#############bb#ggt#',
  '#ggt#b#mmmmmmmmggg#bb#gtt#', '#ggt#b#gggggggggtt#bb#gtt#', '.#tt#b#gtggggggttt#bb#tt#', '..###b#ttttttttttt#bb###',
  '....#bb###########bbb#', '.....#bbbbbbbbbbbbbb#', '......##############',
];

function sprite(image: PNG, pixels: string[], left: number, top: number, scale: number) {
  pixels.forEach((row, y) => {
    for (const [x, code] of [...row].entries()) {
      if (code === '.') continue;
      const color = palette[code] * 256 + 255;
      for (let line = 0; line < scale; line++) {
        const offset = ((top + y * scale + line) * image.width + left + x * scale) * 4;
        for (let i = 0; i < scale; i++) image.data.writeUInt32BE(color, offset + i * 4);
      }
    }
  });
}

export const inventoryArt = Object.fromEntries(Object.entries(icons).map(([id, pixels]) => ['assets/' + id + '.png', () => {
  const image = new PNG({ width: 128, height: 128 });
  sprite(image, pixels, 0, 0, 8);
  return PNG.sync.write(image);
}]));

export function inventoryCover() {
  const cover = new PNG({ width: 1280, height: 720 });
  for (let y = 0; y < cover.height; y++) {
    for (let x = 0; x < cover.width; x++) {
      const glow = Math.max(0, 1 - Math.hypot(x - 640, y - 310) / 760);
      const offset = (y * cover.width + x) * 4;
      cover.data[offset] = 14 + 39 * glow;
      cover.data[offset + 1] = 35 + 86 * glow;
      cover.data[offset + 2] = 49 + 71 * glow;
      cover.data[offset + 3] = 255;
    }
  }
  const spark = ['..y', '..w', 'ywwwy', '..w', '..y'];
  for (const [x, y, size] of [[90, 370, 5], [170, 115, 7], [370, 215, 4], [430, 64, 6], [885, 195, 8],
    [900, 570, 5], [1130, 95, 5], [1140, 397, 7], [325, 608, 6], [710, 55, 3]]) {
    sprite(cover, spark, x, y, size);
  }
  sprite(cover, backpack, 380, 90, 20);
  sprite(cover, icons.tea, 170, 182, 12);
  sprite(cover, icons.bread, 162, 395, 13);
  sprite(cover, icons.juice, 900, 141, 14);
  sprite(cover, icons.bandage, 917, 395, 13);
  return PNG.sync.write(cover);
}
