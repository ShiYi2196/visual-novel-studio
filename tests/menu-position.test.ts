import assert from 'node:assert/strict';
import { test } from 'node:test';
import { viewportMenuPosition } from '../src/renderer/menu-position';

test('右键菜单以实际高度避让底边，不使用固定行数估算', () => {
  assert.deepEqual(viewportMenuPosition({ x: 990, y: 740 }, { width: 260, height: 520 }, { width: 1024, height: 768 }), { left: 756, top: 240 });
  assert.deepEqual(viewportMenuPosition({ x: 990, y: 740 }, { width: 260, height: 80 }, { width: 1024, height: 768 }), { left: 756, top: 680 });
});

test('左上边缘与正常位置保留边距，窗口缩小后重新避让', () => {
  assert.deepEqual(viewportMenuPosition({ x: -5, y: 0 }, { width: 200, height: 200 }, { width: 800, height: 600 }), { left: 8, top: 8 });
  assert.deepEqual(viewportMenuPosition({ x: 100, y: 120 }, { width: 200, height: 200 }, { width: 800, height: 600 }), { left: 100, top: 120 });
  assert.deepEqual(viewportMenuPosition({ x: 700, y: 500 }, { width: 250, height: 384 }, { width: 600, height: 400 }), { left: 342, top: 8 });
});
