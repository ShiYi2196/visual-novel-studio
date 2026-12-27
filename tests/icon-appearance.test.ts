import test from 'node:test';
import assert from 'node:assert/strict';
import { exportSettingsSchema } from '../src/core/export-settings';
import { prepareIconSource, renderIconPixels, type IconPixels, type IconRenderOptions, type PreparedIconSource } from '../src/core/icon-layout';

const pixels = (width: number, height = width) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) });
function rgba(image: IconPixels, column: number, row: number) {
  const offset = (row * image.width + column) * 4;
  return [...image.data.subarray(offset, offset + 4)];
}
function source() {
  const image = pixels(8);
  for (let offset = 0; offset < image.data.length; offset += 4) image.data.set([255, 0, 0, 128], offset);
  return image;
}
function render(image: IconPixels | PreparedIconSource, size: number, inset = 0, options: IconRenderOptions = {}) {
  const output = pixels(size);
  renderIconPixels(image, output, size, inset, options);
  return output;
}

test('缩放、双向偏移与裁切保留透明度，纯色背景正确混合半透明像素', () => {
  const image = source(), small = render(image, 16, 0, { scale: .5, x: .25, y: -.25 });
  assert.deepEqual(rgba(small, 8, 0), [255, 0, 0, 128]); assert.equal(rgba(small, 7, 0)[3], 0); assert.equal(rgba(small, 8, 8)[3], 0);
  const zoom = render(image, 16, 0, { scale: 2, x: -.75, y: .75, background: '#0000ff' });
  assert.deepEqual(rgba(zoom, 0, 4), [128, 0, 127, 255]); assert.deepEqual(rgba(zoom, 12, 4), [0, 0, 255, 255]);
  assert.deepEqual(rgba(zoom, 0, 3), [0, 0, 255, 255]);
});

test('带边距的画布保留奇数高度，偏移量以视口为基准', () => {
  const image = pixels(3, 2);
  image.data.fill(255);
  const output = render(image, 432, 170, { x: -1 / 32, y: 1 / 32, offsetExtent: 288 });
  assert.equal(rgba(output, 161, 194)[3], 255);
  assert.equal(rgba(output, 252, 254)[3], 255);
  for (const [column, row] of [[160, 194], [161, 193], [253, 254], [252, 255]]) assert.equal(rgba(output, column, row)[3], 0);
});

test('固定尺寸预览与完整画布的中心视口采样一致', () => {
  const image = pixels(3, 2);
  image.data.set([255, 0, 0, 128, 20, 220, 30, 0, 255, 200, 0, 255, 20, 60, 180, 255, 240, 0, 255, 105, 0, 0, 255, 180]);
  const appearance = { x: -.125, y: .25, offsetExtent: 288 };
  const output = render(image, 432, 76, appearance), preview = pixels(96);
  renderIconPixels(image, preview, 432, 76, { ...appearance, viewSize: 288 });
  const expected = pixels(96);
  for (let row = 0; row < 96; row++) for (let column = 0; column < 96; column++) {
    const pixel = ((73 + row * 3) * output.width + 73 + column * 3) * 4;
    expected.data.set(output.data.subarray(pixel, pixel + 4), (row * 96 + column) * 4);
  }
  assert.deepEqual(preview.data, expected.data);
});

test('极端放大仍采样中心，分别保留透明度和背景色', () => {
  const image = pixels(2);
  image.data.set([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 0, 255, 255, 255, 0]);
  for (const scale of [1e250, Number.MAX_VALUE / 100]) {
    const solid = render(image, 16, 0, { scale, x: 1, y: -1, background: '#0000ff' });
    const transparent = render(image, 432, 0, { scale, x: -1, y: 1, offsetExtent: 288 });
    for (const [column, row] of [[0, 0], [0, 1], [1, 0], [1, 1]]) {
      assert.deepEqual(rgba(solid, column * 15, row * 15), [64, 64, 128, 255]);
      assert.deepEqual(rgba(transparent, column * 431, row * 431), [128, 128, 0, 128]);
    }
  }
});

test('亚像素图标仅占一个可见像素，移出视口后消失', () => {
  const image = source();
  for (const frame of [
    { size: 256, inset: 0, options: { scale: Number.MIN_VALUE } },
    { size: 432, inset: 216, options: { offsetExtent: 288, viewSize: 288 } },
  ]) {
    const preview = pixels(88);
    renderIconPixels(image, preview, frame.size, frame.inset, frame.options);
    assert.deepEqual(rgba(preview, 43, 43), [255, 0, 0, 128]);
    assert.equal(preview.data.filter((value, index) => index % 4 === 3 && value > 0).length, 1);
    renderIconPixels(image, preview, frame.size, frame.inset, { ...frame.options, x: 1 });
    assert.ok(preview.data.every(value => value === 0));
    const output = render(image, frame.size, frame.inset, { ...frame.options, viewSize: undefined });
    assert.deepEqual(rgba(output, frame.size / 2 - 1, frame.size / 2 - 1), [255, 0, 0, 128]);
    assert.equal(output.data.filter((value, index) => index % 4 === 3 && value > 0).length, 1);
  }
});

test('面积过滤按边缘分块的实际尺寸加权，仅混合覆盖区域内的颜色', () => {
  const image = pixels(17, 19);
  for (let row = 0; row < 19; row++) for (let column = 0; column < 17; column++) {
    image.data.set(column === 16 ? [0, 255, 0, 255] : [255, 0, 255, 0], (row * 17 + column) * 4);
  }
  const prepared = prepareIconSource(image);
  assert.deepEqual(rgba(render(prepared, 1), 0, 0), [0, 255, 0, 15]);
  assert.deepEqual(rgba(render(prepared, 1, 0, { background: '#0000ff' }), 0, 0), [0, 15, 240, 255]);
});

test('缩至 5% 后多种尺寸和中心视口都保留带留白的 8×8 图案', () => {
  const image = pixels(96), color = [24, 160, 90];
  for (let row = 0; row < 96; row++) for (let column = 0; column < 96; column++) {
    image.data.set(row >= 44 && row < 52 && column >= 44 && column < 52 ? [...color, 255] : [255, 0, 255, 0], (row * 96 + column) * 4);
  }
  function check(output: IconPixels, fittedSize: number) {
    let opacity = 0;
    for (let at = 0; at < output.data.length; at += 4) if (output.data[at + 3]) {
      opacity += output.data[at + 3];
      assert.deepEqual([...output.data.subarray(at, at + 3)], color);
    }
    const area = opacity / 255, expected = (fittedSize * 8 / 96) ** 2;
    assert.ok(area > 0 && Math.abs(area - expected) < .015, `实际透明度面积 ${area}，预期 ${expected}`);
  }

  const prepared = prepareIconSource(image), preview = pixels(288);
  for (const size of [16, 32, 48, 256]) check(render(prepared, size, 0, { scale: .05 }), Math.max(1, Math.round(size * .05)));
  renderIconPixels(prepared, preview, 432, 212, { offsetExtent: 288, viewSize: 288 });
  check(preview, 8);
  check(render(prepared, 432, 212), 8);
});

test('旧图标参数独立保留，重新选择 Windows 不改写图标数据', () => {
  const stored = exportSettingsSchema.parse({
    platform: 'android', iconAssetId: 'icon',
    windows: { iconScale: .5, iconX: .25, iconY: -.25, iconBackgroundMode: 'solid', iconBackground: '#0000ff' },
    android: { iconScale: 2, iconX: -.5, iconY: .25, iconBackgroundMode: 'transparent', iconBackground: '#123456' },
  });
  assert.equal(stored.platform, 'android');
  const selected = exportSettingsSchema.parse({ ...JSON.parse(JSON.stringify(stored)), platform: 'windows' });
  assert.deepEqual(selected, { ...stored, platform: 'windows' });
  assert.equal(selected.iconAssetId, 'icon');
  const image = source();
  for (const settings of [selected.windows, selected.android]) {
    const solid = settings.iconBackgroundMode === 'solid';
    for (const size of [16, 32, 48, 256]) {
      const output = render(image, size, 0, { scale: settings.iconScale, x: settings.iconX, y: settings.iconY, background: solid ? settings.iconBackground : undefined });
      assert.deepEqual(rgba(output, 0, 0), solid ? [0, 0, 255, 255] : [255, 0, 0, 128]);
      assert.deepEqual(rgba(output, size - 1, 0), solid ? [128, 0, 127, 255] : [255, 0, 0, 128]);
    }
  }
});

test('带留白的四像素图标放大后覆盖各尺寸画布', () => {
  const image = pixels(4), color = [44, 90, 180, 255];
  for (const row of [1, 2]) for (const column of [1, 2]) image.data.set(color, (row * 4 + column) * 4);
  for (const size of [16, 32, 48, 256, 432]) {
    const output = render(image, size, 0, { scale: size === 432 ? 1e250 : 4 });
    assert.deepEqual(rgba(output, 0, 0), color);
    assert.deepEqual(rgba(output, size - 1, size - 1), color);
  }
});
