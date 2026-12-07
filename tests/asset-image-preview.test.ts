import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { PNG } from 'pngjs';
import { applyCropRatio, cropBetween, cropOutputSize, editCropField, fullImageCrop, moveImageCrop, resizeImageCrop, type CropHandle } from '../src/core/asset-image-crop';
import { imageCopyBytes, imageCopyName, writeImageCopy } from '../src/desktop/asset-image-copy';

test('resource crop maps reversed and out-of-frame drags into integer source pixels', () => {
  const size = { width: 96, height: 64 };
  assert.deepEqual(cropBetween({ x: 300, y: 180 }, { x: 15.6, y: 11.1 }, size, 'free'), { x: 16, y: 11, width: 80, height: 53 });
  assert.deepEqual(cropBetween({ x: 90, y: 60 }, { x: 40, y: 40 }, size, 'original'), { x: 60, y: 40, width: 30, height: 20 });
  assert.equal(cropBetween({ x: 1, y: 3 }, { x: 1, y: 8 }, size, 'square'), undefined);
  const square = applyCropRatio(fullImageCrop(size), size, 'square');
  assert.deepEqual(square, { x: 16, y: 0, width: 64, height: 64 });
  const small = editCropField(square, 'width', 24, size, 'square');
  assert.deepEqual(small, { x: 16, y: 0, width: 24, height: 24 });
  assert.equal(editCropField(small, 'x', 800, size, 'square').x, 72);
  assert.equal(editCropField(small, 'height', NaN, size, 'square'), small);
  assert.deepEqual(cropOutputSize({ ...small, height: 10 }, 3), { width: 10, height: 24 });
});

test('image copy accepts bounded PNGs and never replaces an existing name, including under a concurrent save', async () => {
  const png = PNG.sync.write(new PNG({ width: 8, height: 3 }));
  assert.equal(imageCopyName('C:\\shared\\source.jpeg'), 'source-副本.png');
  assert.deepEqual(imageCopyBytes(new Uint8Array(png)), png);
  assert.throws(() => imageCopyBytes(png.subarray(0, png.length - 4)), /不完整/);
  const huge = Buffer.from(png); huge.writeUInt32BE(90000, 16);
  assert.throws(() => imageCopyBytes(huge), /范围/);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'vns-image-copy-'));
  const file = path.join(directory, 'picture.png');
  try {
    await assert.rejects(writeImageCopy(path.join(directory, 'picture.rpy'), png), /\.png/);
    const writes = await Promise.allSettled([writeImageCopy(file, png), writeImageCopy(file, png)]);
    assert.equal(writes.filter(result => result.status === 'fulfilled').length, 1);
    const conflict = writes.find(result => result.status === 'rejected');
    assert.match(String(conflict?.reason), /同名文件/);
    assert.deepEqual(await fs.readFile(file), png);
    assert.deepEqual(await fs.readdir(directory), ['picture.png']);
  } finally { await fs.rm(file, { force: true }); await fs.rmdir(directory); }
});

test('crop handles resize their own edges, retain the opposite edge, and cannot cross it', () => {
  const size = { width: 160, height: 100 }, rect = { x: 40, y: 25, width: 80, height: 50 };
  const expected = {
    nw: { x: 50, y: 30, width: 70, height: 45 }, n: { ...rect, y: 30, height: 45 },
    ne: { ...rect, y: 30, width: 90, height: 45 }, e: { ...rect, width: 90 },
    se: { ...rect, width: 90, height: 55 }, s: { ...rect, height: 55 },
    sw: { ...rect, x: 50, width: 70, height: 55 }, w: { ...rect, x: 50, width: 70 },
  };
  for (const handle of Object.keys(expected) as CropHandle[]) {
    assert.deepEqual(resizeImageCrop(rect, handle, { x: 10, y: 5 }, size, 'free'), expected[handle], handle);
  }
  assert.deepEqual(resizeImageCrop(rect, 'nw', { x: 300, y: 300 }, size, 'free'), { x: 119, y: 74, width: 1, height: 1 });
  assert.deepEqual(resizeImageCrop(rect, 'se', { x: 300, y: 300 }, size, 'free'), { ...rect, width: 120, height: 75 });
  assert.equal(resizeImageCrop(rect, 'se', { x: NaN, y: 0 }, size, 'free'), rect);
});

test('locked crop corners keep the opposite corner and edges scale about the opposing edge center', () => {
  const size = { width: 160, height: 100 }, rect = { x: 40, y: 25, width: 80, height: 50 };
  assert.deepEqual(resizeImageCrop(rect, 'se', { x: -16, y: 0 }, size, 'original'), { ...rect, width: 64, height: 40 });
  assert.deepEqual(resizeImageCrop(rect, 'nw', { x: 16, y: 0 }, size, 'original'), { x: 56, y: 35, width: 64, height: 40 });
  assert.deepEqual(resizeImageCrop(rect, 'e', { x: 16, y: 20 }, size, 'original'), { x: 40, y: 20, width: 96, height: 60 });
  assert.deepEqual(resizeImageCrop(rect, 'n', { x: 0, y: 10 }, size, 'original'), { x: 48, y: 35, width: 64, height: 40 });
  for (const ratio of ['free', 'original', 'square'] as const) {
    const initial = applyCropRatio(rect, size, ratio);
    for (const handle of ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as CropHandle[]) {
      for (const delta of [{ x: -500, y: -500 }, { x: 500, y: 500 }, { x: 47.2, y: -13.7 }]) {
        const crop = resizeImageCrop(initial, handle, delta, size, ratio);
        assert.ok(Object.values(crop).every(Number.isInteger));
        assert.ok(crop.x >= 0 && crop.y >= 0 && crop.width >= 1 && crop.height >= 1 && crop.x + crop.width <= size.width && crop.y + crop.height <= size.height, JSON.stringify({ ratio, handle, crop }));
        if (ratio !== 'free') assert.ok(Math.abs(crop.width - crop.height * (ratio === 'square' ? 1 : 1.6)) <= 1.6);
      }
    }
  }
});

test('moving a crop retains dimensions and clamps the whole selection within the source', () => {
  const size = { width: 160, height: 100 }, rect = { x: 40, y: 25, width: 80, height: 50 };
  assert.deepEqual(moveImageCrop(rect, { x: 12.4, y: 9.8 }, size), { ...rect, x: 52, y: 35 });
  assert.deepEqual(moveImageCrop(rect, { x: -300, y: 300 }, size), { ...rect, x: 0, y: 50 });
  assert.equal(moveImageCrop(rect, { x: 0, y: Infinity }, size), rect);
  assert.deepEqual(moveImageCrop(fullImageCrop(size), { x: 30, y: -30 }, size), fullImageCrop(size));
});
