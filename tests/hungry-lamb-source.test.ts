import assert from 'node:assert/strict';
import test from 'node:test';
import { PNG } from 'pngjs';
import { cropHungryLambSprite } from '../scripts/lib/hungry-lamb-source';

const guid = '0123456789abcdef0123456789abcdef';
const sprite = (x: number, y: number, width: number, height: number, packing = 0) => [
  '  m_Rect:', '    serializedVersion: 2', `    x: ${x}`, `    y: ${y}`, `    width: ${width}`, `    height: ${height}`,
  '  m_RD:', `    texture: {fileID: 2800000, guid: ${guid}, type: 3}`, `    settingsRaw: ${packing}`, '  m_AtlasRD:', '    settingsRaw: 0',
].join('\r\n');

test('原作精灵以左下为原点裁出指定列，保留半透明像素', () => {
  const sheet = new PNG({ width: 3, height: 4 });
  for (let row = 0; row < sheet.height; row++) for (let column = 0; column < sheet.width; column++) {
    sheet.data.set([column * 40, row * 50, 24, 137], (row * sheet.width + column) * 4);
  }
  const cropped = PNG.sync.read(cropHungryLambSprite(sprite(1, 0, 1, 2), sheet, guid));
  assert.deepEqual([cropped.width, cropped.height], [1, 2]);
  assert.deepEqual([...cropped.data], [40, 100, 24, 137, 40, 150, 24, 137]);
});

test('错误图集、旋转打包、空图和越界不生成误导性精灵', () => {
  const sheet = new PNG({ width: 3, height: 4 });
  assert.throws(() => cropHungryLambSprite(sprite(1, 0, 1, 1), sheet, 'f'.repeat(32)), /图集/);
  assert.throws(() => cropHungryLambSprite(sprite(1, 0, 1, 1, 1), sheet, guid), /方向/);
  for (const rect of [sprite(0, 0, 0, 1), sprite(2, 0, 2, 1), sprite(0, 3, 1, 2)]) {
    assert.throws(() => cropHungryLambSprite(rect, sheet, guid), /边界/);
  }
});
