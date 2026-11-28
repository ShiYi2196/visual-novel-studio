import { promises as fs } from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import type { Project } from '../core/model';
import { exportSettings } from '../core/export-settings';
import { containedPath } from '../desktop/project-store';
import { androidIconLayout, prepareIconSource, renderIconPixels, type IconPixels, type IconRenderOptions, type PreparedIconSource } from '../core/icon-layout';

export type { IconRenderOptions } from '../core/icon-layout';

/** Fit, position and composite an icon while preserving its proportions. */
export function fitIcon(source: IconPixels | PreparedIconSource, size: number, inset = 0, options: IconRenderOptions = {}): PNG {
  const result = new PNG({ width: size, height: size });
  renderIconPixels(source, result, size, inset, options);
  return result;
}

/** ICO supports PNG entries on every Windows version supported by Ren'Py. */
export function windowsIcon(source: IconPixels | PreparedIconSource, options: IconRenderOptions = {}): Buffer {
  const prepared = prepareIconSource(source), sizes = [16, 32, 48, 256];
  const images = sizes.map(size => PNG.sync.write(fitIcon(prepared, size, 0, options)));
  const header = Buffer.alloc(6 + sizes.length * 16);
  header.writeUInt16LE(1, 2); header.writeUInt16LE(sizes.length, 4);
  let offset = header.length;
  sizes.forEach((size, index) => {
    const at = 6 + index * 16;
    header[at] = header[at + 1] = size === 256 ? 0 : size;
    header.writeUInt16LE(1, at + 4); header.writeUInt16LE(32, at + 6);
    header.writeUInt32LE(images[index].length, at + 8); header.writeUInt32LE(offset, at + 12);
    offset += images[index].length;
  });
  return Buffer.concat([header, ...images]);
}

export async function writeExportIcons(project: Project, buildDir: string): Promise<void> {
  const settings = exportSettings(project);
  if (!settings.iconAssetId) {
    for (const file of ['game/gui/studio-window-icon.png', 'icon.ico', 'android-icon_foreground.png', 'android-icon_background.png']) await fs.rm(containedPath(buildDir, file), { force: true });
    return;
  }
  const asset = project.assets.find(asset => asset.id === settings.iconAssetId && asset.kind === 'image');
  if (!asset || !/\.png$/i.test(asset.path)) throw new Error('游戏图标需要 PNG 图片，请在作品设置中重新选择。');
  const source = prepareIconSource(PNG.sync.read(await fs.readFile(containedPath(path.join(buildDir, 'game'), asset.path))));
  await fs.mkdir(path.join(buildDir, 'game/gui'), { recursive: true });
  const win = settings.windows;
  const options = { scale: win.iconScale, x: win.iconX, y: win.iconY, background: win.iconBackgroundMode === 'solid' ? win.iconBackground : undefined };
  await fs.writeFile(path.join(buildDir, 'game/gui/studio-window-icon.png'), PNG.sync.write(fitIcon(source, 256, 0, options)));
  await fs.writeFile(path.join(buildDir, 'icon.ico'), windowsIcon(source, options));
  const android = androidIconLayout(settings.android.iconScale);
  await fs.writeFile(path.join(buildDir, 'android-icon_foreground.png'), PNG.sync.write(fitIcon(source, android.canvas, android.inset, { x: settings.android.iconX, y: settings.android.iconY, offsetExtent: android.mask })));
  const background = new PNG({ width: android.canvas, height: android.canvas });
  const color = [1, 3, 5].map(index => parseInt(settings.android.iconBackground.slice(index, index + 2), 16));
  for (let at = 0; at < background.data.length; at += 4) {
    color.forEach((value, index) => { background.data[at + index] = value; }); background.data[at + 3] = settings.android.iconBackgroundMode === 'solid' ? 255 : 0;
  }
  await fs.writeFile(path.join(buildDir, 'android-icon_background.png'), PNG.sync.write(background));
}
