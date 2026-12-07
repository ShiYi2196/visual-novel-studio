import { PNG } from 'pngjs';

export function tideSceneBackground(): Buffer {
  const image = new PNG({ width: 1280, height: 720 });
  const pixel = (horizontal: number, vertical: number, color: readonly number[]) => {
    if (horizontal < 0 || vertical < 0 || horizontal >= image.width || vertical >= image.height) return;
    const offset = (vertical * image.width + horizontal) * 4;
    image.data[offset] = color[0]; image.data[offset + 1] = color[1]; image.data[offset + 2] = color[2]; image.data[offset + 3] = 255;
  };
  const rect = (left: number, top: number, width: number, height: number, color: readonly number[]) => {
    for (let vertical = top; vertical < top + height; vertical++) for (let horizontal = left; horizontal < left + width; horizontal++) pixel(horizontal, vertical, color);
  };
  const circle = (centerX: number, centerY: number, radius: number, color: readonly number[]) => {
    for (let vertical = centerY - radius; vertical <= centerY + radius; vertical++) for (let horizontal = centerX - radius; horizontal <= centerX + radius; horizontal++) {
      if ((horizontal - centerX) ** 2 + (vertical - centerY) ** 2 <= radius ** 2) pixel(horizontal, vertical, color);
    }
  };
  for (let vertical = 0; vertical < image.height; vertical++) for (let horizontal = 0; horizontal < image.width; horizontal++) {
    const light = Math.max(0, 1 - Math.hypot((horizontal - 1050) / 900, (vertical - 320) / 600));
    pixel(horizontal, vertical, vertical < 545 ? [25 + light * 17, 43 + light * 19, 46 + light * 24] : [28 + light * 7, 32 + light * 9, 31 + light * 8]);
  }
  for (let offset = 0; offset < 6; offset++) rect(0, 548 + offset * 30, 1280, 2, [50, 52, 46]);
  rect(905, 202, 291, 279, [11, 26, 29]); rect(918, 214, 266, 254, [82, 104, 104]); rect(930, 225, 242, 232, [23, 47, 61]);
  circle(1096, 284, 35, [210, 219, 197]); circle(1112, 275, 31, [23, 47, 61]);
  rect(930, 383, 242, 74, [37, 76, 82]);
  for (let offset = 0; offset < 5; offset++) rect(940 + offset * 12, 392 + offset * 12, 200 - offset * 17, 2, [78, 121, 122]);
  rect(1047, 225, 10, 232, [82, 104, 104]); rect(930, 337, 242, 10, [82, 104, 104]); rect(899, 472, 305, 17, [104, 117, 103]);
  rect(65, 282, 226, 288, [12, 23, 24]); rect(76, 271, 204, 286, [68, 69, 54]);
  for (let offset = 0; offset < 3; offset++) { rect(88, 289 + offset * 84, 180, 68, [43, 53, 46]); rect(166, 318 + offset * 84, 26, 7, [165, 158, 115]); }
  rect(310, 485, 24, 120, [45, 40, 32]); rect(812, 485, 24, 120, [45, 40, 32]);
  rect(293, 416, 566, 91, [93, 78, 54]); rect(293, 507, 566, 17, [50, 45, 34]); rect(301, 424, 550, 3, [126, 110, 77]);
  for (let offset = 0; offset < 4; offset++) rect(306, 440 + offset * 15, 540, 1, [114, 94, 65]);
  rect(365, 417, 194, 66, [26, 46, 44]); rect(371, 412, 182, 65, [204, 194, 151]); rect(460, 412, 4, 65, [144, 137, 105]);
  for (let offset = 0; offset < 4; offset++) { rect(385, 424 + offset * 10, 62, 2, [113, 121, 99]); rect(476, 424 + offset * 10, 60, 2, [113, 121, 99]); }
  circle(686, 459, 15, [196, 167, 99]); circle(686, 459, 8, [93, 78, 54]); rect(698, 456, 46, 6, [196, 167, 99]); rect(731, 461, 5, 10, [196, 167, 99]); rect(741, 461, 5, 10, [196, 167, 99]);
  rect(605, 350, 16, 72, [56, 70, 58]); rect(583, 339, 60, 17, [139, 132, 88]); rect(595, 418, 36, 8, [88, 91, 63]);
  return PNG.sync.write(image);
}
