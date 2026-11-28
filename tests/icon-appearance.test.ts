import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { PNG } from 'pngjs';
import { createProject } from '../src/core/model';
import { exportSettings } from '../src/core/export-settings';
import { androidIconLayout, prepareIconSource, renderIconPixels, type IconPixels } from '../src/core/icon-layout';
import { fitIcon, writeExportIcons } from '../src/runtime/export-icons';

const rgba = (png: IconPixels, x: number, y: number) => [...png.data.subarray((y * png.width + x) * 4, (y * png.width + x) * 4 + 4)];
const source = () => { const image = new PNG({ width: 8, height: 8 }); for (let p = 0; p < image.data.length; p += 4) image.data.set([255, 0, 0, 128], p); return image; };
const pixels = (size: number) => ({ width: size, height: size, data: new Uint8ClampedArray(size * size * 4) });

test('icon scaling and signed offsets clip correctly and composite translucent pixels over solid backgrounds', () => {
  const image = source(), small = fitIcon(image, 16, 0, { scale: .5, x: .25, y: -.25 });
  assert.deepEqual(rgba(small, 8, 0), [255, 0, 0, 128]); assert.equal(rgba(small, 7, 0)[3], 0); assert.equal(rgba(small, 8, 8)[3], 0);
  const zoom = fitIcon(image, 16, 0, { scale: 2, x: -.75, y: .75, background: '#0000ff' });
  assert.deepEqual(rgba(zoom, 0, 4), [128, 0, 127, 255]); assert.deepEqual(rgba(zoom, 12, 4), [0, 0, 255, 255]);
  assert.deepEqual(rgba(zoom, 0, 3), [0, 0, 255, 255]);
});

test('adaptive icon export keeps even safe bounds, odd fitted heights and mask-relative positions', () => {
  const image = new PNG({ width: 3, height: 2 });
  image.data.fill(255);
  const layout = androidIconLayout(.5);
  assert.equal(layout.inset, 170);
  const output = fitIcon(image, layout.canvas, layout.inset, { x: -1 / 32, y: 1 / 32, offsetExtent: layout.mask });
  assert.equal(rgba(output, 161, 194)[3], 255);
  assert.equal(rgba(output, 252, 254)[3], 255);
  for (const [x, y] of [[160, 194], [161, 193], [253, 254], [252, 255]]) assert.equal(rgba(output, x, y)[3], 0);
});

test('a fixed preview samples the center Android mask at the same positions as the exported foreground', () => {
  const image = new PNG({ width: 3, height: 2 });
  image.data.set([255, 0, 0, 128, 20, 220, 30, 0, 255, 200, 0, 255, 20, 60, 180, 255, 240, 0, 255, 105, 0, 0, 255, 180]);
  const layout = androidIconLayout(1.5), appearance = { x: -.125, y: .25, offsetExtent: layout.mask };
  const output = fitIcon(image, layout.canvas, layout.inset, appearance), preview = pixels(96);
  renderIconPixels(image, preview, layout.canvas, layout.inset, { ...appearance, viewSize: layout.mask });
  const expected = pixels(96);
  for (let row = 0; row < 96; row++) for (let column = 0; column < 96; column++) {
    const pixel = ((73 + row * 3) * output.width + 73 + column * 3) * 4;
    expected.data.set(output.data.subarray(pixel, pixel + 4), (row * 96 + column) * 4);
  }
  assert.deepEqual(preview.data, expected.data);
});

test('extreme magnification samples the source center and respects transparency on both platforms', () => {
  const image = new PNG({ width: 2, height: 2 });
  image.data.set([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 0, 255, 255, 255, 0]);
  for (const scale of [1e250, Number.MAX_VALUE / 100]) {
    const layout = androidIconLayout(scale);
    assert.ok(Number.isFinite(layout.inset));
    const windows = fitIcon(image, 16, 0, { scale, x: 1, y: -1, background: '#0000ff' });
    const android = fitIcon(image, layout.canvas, layout.inset, { x: -1, y: 1, offsetExtent: layout.mask });
    for (const [x, y] of [[0, 0], [0, 1], [1, 0], [1, 1]]) {
      assert.deepEqual(rgba(windows, x * 15, y * 15), [64, 64, 128, 255]);
      assert.deepEqual(rgba(android, x * 431, y * 431), [128, 128, 0, 128]);
    }
  }
});

test('a subpixel icon occupies one visible output pixel and disappears when moved outside the view', () => {
  const image = source(), scale = Number.MIN_VALUE, layout = androidIconLayout(scale);
  for (const frame of [
    { size: 256, inset: 0, options: { scale } },
    { size: layout.canvas, inset: layout.inset, options: { offsetExtent: layout.mask, viewSize: layout.mask } },
  ]) {
    const preview = pixels(88);
    renderIconPixels(image, preview, frame.size, frame.inset, frame.options);
    assert.deepEqual(rgba(preview, 43, 43), [255, 0, 0, 128]);
    assert.equal(preview.data.filter((value, index) => index % 4 === 3 && value > 0).length, 1);
    renderIconPixels(image, preview, frame.size, frame.inset, { ...frame.options, x: 1 });
    assert.ok(preview.data.every(value => value === 0));
    const output = fitIcon(image, frame.size, frame.inset, { ...frame.options, viewSize: undefined });
    assert.deepEqual(rgba(output, frame.size / 2 - 1, frame.size / 2 - 1), [255, 0, 0, 128]);
    assert.equal(output.data.filter((value, index) => index % 4 === 3 && value > 0).length, 1);
  }
});

test('area filtering respects unequal edge blocks and composites only covered colors', () => {
  const image = new PNG({ width: 17, height: 19 });
  for (let row = 0; row < 19; row++) for (let column = 0; column < 17; column++) {
    image.data.set(column === 16 ? [0, 255, 0, 255] : [255, 0, 255, 0], (row * 17 + column) * 4);
  }
  const prepared = prepareIconSource(image);
  assert.deepEqual(rgba(fitIcon(prepared, 1), 0, 0), [0, 255, 0, 15]);
  assert.deepEqual(rgba(fitIcon(prepared, 1, 0, { background: '#0000ff' }), 0, 0), [0, 15, 240, 255]);
});

test('5% retains the coverage of a padded 8×8 symbol in both previews, exported PNGs and ICO entries', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vns-icon-coverage-')); t.after(() => fs.rm(root, { recursive: true, force: true }));
  const project = createProject(); project.schemaVersion = 3; project.exportSettings = exportSettings(project);
  project.exportSettings.iconAssetId = 'icon'; project.assets = [{ id: 'icon', name: 'icon', kind: 'image', path: 'icon.png' }];
  project.exportSettings.windows.iconScale = project.exportSettings.android.iconScale = .05;
  const image = new PNG({ width: 96, height: 96 }), color = [24, 160, 90];
  for (let row = 0; row < 96; row++) for (let column = 0; column < 96; column++) {
    image.data.set(row >= 44 && row < 52 && column >= 44 && column < 52 ? [...color, 255] : [255, 0, 255, 0], (row * 96 + column) * 4);
  }
  await fs.mkdir(path.join(root, 'game')); await fs.writeFile(path.join(root, 'game/icon.png'), PNG.sync.write(image));
  await writeExportIcons(project, root);
  function check(output: IconPixels, fittedSize: number) {
    let opacity = 0;
    for (let at = 0; at < output.data.length; at += 4) if (output.data[at + 3]) {
      opacity += output.data[at + 3];
      assert.deepEqual([...output.data.subarray(at, at + 3)], color);
    }
    const area = opacity / 255, expected = (fittedSize * 8 / 96) ** 2;
    assert.ok(area > 0 && Math.abs(area - expected) < .015, `alpha area ${area}, expected ${expected}`);
  }
  const prepared = prepareIconSource(image), windows = pixels(256), android = pixels(288), layout = androidIconLayout(.05);
  renderIconPixels(prepared, windows, 256, 0, { scale: .05 });
  renderIconPixels(prepared, android, layout.canvas, layout.inset, { offsetExtent: layout.mask, viewSize: layout.mask });
  check(windows, 13); check(android, 8);
  check(PNG.sync.read(await fs.readFile(path.join(root, 'game/gui/studio-window-icon.png'))), 13);
  check(PNG.sync.read(await fs.readFile(path.join(root, 'android-icon_foreground.png'))), 8);
  const ico = await fs.readFile(path.join(root, 'icon.ico'));
  for (let entry = 0; entry < ico.readUInt16LE(4); entry++) {
    const at = 6 + entry * 16, offset = ico.readUInt32LE(at + 12), output = PNG.sync.read(ico.subarray(offset, offset + ico.readUInt32LE(at + 8)));
    check(output, Math.max(1, Math.round(output.width * .05)));
  }
});

test('exported ICO/window icon and adaptive Android layers independently use platform scale, position and background', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vns-icon-appearance-')); t.after(() => fs.rm(root, { recursive: true, force: true }));
  const project = createProject(); project.exportSettings = exportSettings(project);
  project.exportSettings.iconAssetId = 'icon'; project.assets = [{ id: 'icon', name: 'icon', kind: 'image', path: 'icon.png' }];
  await fs.mkdir(path.join(root, 'game')); await fs.writeFile(path.join(root, 'game/icon.png'), PNG.sync.write(source()));
  Object.assign(project.exportSettings.windows, { iconScale: .5, iconX: .25, iconY: -.25, iconBackgroundMode: 'solid', iconBackground: '#0000ff' });
  Object.assign(project.exportSettings.android, { iconScale: 2, iconX: -.5, iconY: .25, iconBackgroundMode: 'transparent' });
  await writeExportIcons(project, root);
  const ico = await fs.readFile(path.join(root, 'icon.ico'));
  for (let i = 0; i < 4; i++) {
    const at = 6 + i * 16, offset = ico.readUInt32LE(at + 12), length = ico.readUInt32LE(at + 8), image = PNG.sync.read(ico.subarray(offset, offset + length));
    assert.deepEqual(rgba(image, 0, 0), [0, 0, 255, 255]); assert.deepEqual(rgba(image, image.width - 1, 0), [128, 0, 127, 255]);
  }
  const win = PNG.sync.read(await fs.readFile(path.join(root, 'game/gui/studio-window-icon.png')));
  assert.deepEqual(rgba(win, 255, 0), [128, 0, 127, 255]);
  const android = PNG.sync.read(await fs.readFile(path.join(root, 'android-icon_foreground.png')));
  assert.equal(rgba(android, 0, 110)[3], 128); assert.equal(rgba(android, 300, 110)[3], 0);
  const bg = PNG.sync.read(await fs.readFile(path.join(root, 'android-icon_background.png'))); assert.equal(rgba(bg, 10, 10)[3], 0);
  project.exportSettings.windows.iconBackgroundMode = 'transparent';
  project.exportSettings.android.iconBackgroundMode = 'solid'; project.exportSettings.android.iconBackground = '#123456';
  await writeExportIcons(project, root);
  assert.equal(rgba(PNG.sync.read(await fs.readFile(path.join(root, 'game/gui/studio-window-icon.png'))), 0, 0)[3], 0);
  assert.deepEqual(rgba(PNG.sync.read(await fs.readFile(path.join(root, 'android-icon_background.png'))), 0, 0), [18, 52, 86, 255]);
});

test('zooming a padded four-pixel icon beyond 200% fills the window, ICO and adaptive foreground', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vns-icon-zoom-')); t.after(() => fs.rm(root, { recursive: true, force: true }));
  const project = createProject(); project.exportSettings = exportSettings(project);
  project.exportSettings.iconAssetId = 'icon'; project.assets = [{ id: 'icon', name: 'icon', kind: 'image', path: 'icon.png' }];
  project.exportSettings.windows.iconScale = 4; project.exportSettings.android.iconScale = 1e250;
  const image = new PNG({ width: 4, height: 4 }), color = [44, 90, 180, 255];
  image.data.fill(0);
  for (const row of [1, 2]) for (const column of [1, 2]) image.data.set(color, (row * 4 + column) * 4);
  await fs.mkdir(path.join(root, 'game')); await fs.writeFile(path.join(root, 'game/icon.png'), PNG.sync.write(image));
  await writeExportIcons(project, root);
  const ico = await fs.readFile(path.join(root, 'icon.ico'));
  const outputs = [PNG.sync.read(await fs.readFile(path.join(root, 'game/gui/studio-window-icon.png'))), PNG.sync.read(await fs.readFile(path.join(root, 'android-icon_foreground.png')))];
  for (let entry = 0; entry < ico.readUInt16LE(4); entry++) {
    const at = 6 + entry * 16, offset = ico.readUInt32LE(at + 12);
    outputs.push(PNG.sync.read(ico.subarray(offset, offset + ico.readUInt32LE(at + 8))));
  }
  assert.deepEqual(outputs.map(output => output.width), [256, 432, 16, 32, 48, 256]);
  for (const output of outputs) {
    assert.deepEqual(rgba(output, 0, 0), color);
    assert.deepEqual(rgba(output, output.width - 1, output.height - 1), color);
  }
});
