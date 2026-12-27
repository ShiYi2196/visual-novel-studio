import assert from 'node:assert/strict';
import test from 'node:test';
import { godotWindowArguments } from '../src/desktop/godot-viewport';
import { checkedPreviewViewport, hiddenPreviewViewport, physicalPreviewViewport } from '../src/desktop/preview-viewport';

const host = { parent: '987654', width: 1000, height: 600, visible: true, scaleFactor: 1.5, zoomFactor: 1.25 };
const view = { x: 40, y: 80, width: 720, height: 405, visible: true };

test('按显示器 DPI 和页面缩放换算视口，先裁切客户区再对边界取整', () => {
  assert.deepEqual(physicalPreviewViewport(view, host, false), { x: 75, y: 150, width: 1350, height: 750, visible: true });
  assert.deepEqual(physicalPreviewViewport({ ...view, x: 100.3, y: 0.5, height: 44.7 }, host, false),
    { x: 188, y: 1, width: 1312, height: 84, visible: true });
  const zoomedOut = { ...host, zoomFactor: 0.8, scaleFactor: 1 };
  assert.deepEqual(physicalPreviewViewport({ ...view, width: 1100 }, zoomedOut, false),
    { x: 32, y: 64, width: 880, height: 324, visible: true });
});

test('最小化和弹窗时不丢原始位置，恢复时按当前屏幕重新换算', () => {
  assert.deepEqual(physicalPreviewViewport(view, { ...host, visible: false, width: 0, height: 0 }, false), hiddenPreviewViewport);
  assert.equal(physicalPreviewViewport(view, host, true).visible, false);
  assert.equal(physicalPreviewViewport(view, { ...host, visible: false }, false).visible, false);
  assert.equal(physicalPreviewViewport({ ...view, visible: false }, host, false).visible, false);
  assert.equal(physicalPreviewViewport({ ...view, width: 6 }, host, false).visible, false);
  assert.equal(physicalPreviewViewport({ ...view, x: 3000 }, host, false).visible, false);
  assert.deepEqual(physicalPreviewViewport(view, { ...host, zoomFactor: 1, scaleFactor: 1 }, false), view);
});

test('仅接受有限数字与明确的可见标记，窗口启动不使用工程指定的位置或原生句柄', () => {
  assert.equal(checkedPreviewViewport({ ...view, x: NaN }), undefined);
  assert.equal(checkedPreviewViewport({ ...view, width: Infinity }), undefined);
  assert.deepEqual(checkedPreviewViewport({ ...view, x: -400, height: -2, visible: 1 as unknown as boolean }),
    { ...view, x: 0, height: 0, visible: false });
  assert.deepEqual(godotWindowArguments(host.parent, view), ['--wid', host.parent, '--position', '-16384,-16384', '--resolution', '720x405']);
  assert.equal(godotWindowArguments(host.parent, hiddenPreviewViewport).at(-1), '960x540');
  for (const parent of ['0', '1,2', '-1', '', '1 --path', '12345678901234567890']) assert.throws(() => godotWindowArguments(parent, view), /编辑器窗口/);
});
