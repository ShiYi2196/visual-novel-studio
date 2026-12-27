import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultSceneTraits, type ResolvedSceneEntity } from '../src/core/scene-world';
import { dragTransform, sceneGripPositions, sceneTransformPreview, stepTransform } from '../src/renderer/scene-transform-gesture';

const object: ResolvedSceneEntity = {
  id: 'mast', name: '桅杆', ...defaultSceneTraits(), x: 10, y: 10, worldX: 240, worldY: 120,
  rotation: -20, scale: 1.5, worldRotation: 90, worldScale: 3,
};

test('画布手柄以父级下的实际角度为基准，跨越负轴不会反向绕行，Shift 分别吸附', () => {
  const point = (degrees: number) => ({ x: Math.cos(degrees * Math.PI / 180) * 100, y: Math.sin(degrees * Math.PI / 180) * 100 });
  assert.equal(dragTransform(object, 'rotation', point(0), point(.5), false), undefined);
  assert.equal(dragTransform(object, 'rotation', point(20), { x: 0, y: 0 }, true), undefined);
  assert.deepEqual(dragTransform(object, 'rotation', point(170), point(-160), false), { rotation: 10 });
  assert.deepEqual(dragTransform(object, 'rotation', point(170), point(-160), true), { rotation: 15 });
  assert.deepEqual(dragTransform(object, 'scale', point(0), { x: -36, y: 0 }, true), { scale: .5 });
  assert.deepEqual(stepTransform(object, 'rotation', 361), { rotation: 1 });
  assert.deepEqual(stepTransform(object, 'scale', -1), { scale: .01 });
  assert.deepEqual(stepTransform(object, 'scale', 112), { scale: 100 });
});

test('旋转与缩放手柄靠近画布四周时避让，极小和超大对象也能独立操作', () => {
  const canvas = { width: 1280, height: 720 };
  const viewport = { width: 600, height: 337.5 };
  for (const worldX of [0, 160, 1000, 1280]) for (const worldY of [0, 50, 360, 720]) {
    for (const worldRotation of [-30, 0, 90, 179]) for (const worldScale of [.01, 1.5, 100]) {
      const grips = sceneGripPositions({ ...object, width: 44, height: 24, worldX, worldY, worldRotation, worldScale }, canvas, viewport);
      assert.ok(grips);
      for (const point of Object.values(grips)) {
        assert.ok(point.x >= 14 && point.x <= viewport.width - 14);
        assert.ok(point.y >= 14 && point.y <= viewport.height - 14);
      }
      assert.ok(Math.max(Math.abs(grips.rotation.x - grips.scale.x), Math.abs(grips.rotation.y - grips.scale.y)) >= 26);
    }
  }
});

test('手柄预览更新整棵子树，不改写预制体、局部坐标或相邻物体', () => {
  const lamp = { ...object, id: 'lamp', parentId: object.id, x: 10, y: 0, rotation: 0, scale: .5 };
  const flame = { ...lamp, id: 'flame', parentId: lamp.id, x: 2 };
  const rows = [object, lamp, flame, { ...object, id: 'shore' }].map(item => ({ object: item }));
  const previous = structuredClone(rows);
  const rotated = sceneTransformPreview(rows, object.id, { rotation: -110 });
  assert.deepEqual([...rotated.keys()], ['mast', 'lamp', 'flame']);
  assert.equal(rotated.get('flame')?.worldX, 273);
  assert.equal(rotated.get('flame')?.worldY, 120);
  const scaled = sceneTransformPreview(rows, object.id, { scale: 2 });
  assert.equal(scaled.get('flame')?.worldY, 164);
  assert.equal(scaled.get('flame')?.worldScale, 1);
  assert.deepEqual(rows, previous);
});
