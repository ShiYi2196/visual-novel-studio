import assert from 'node:assert/strict';
import test from 'node:test';
import type { UiComponent } from '../src/core/model';
import { resolveUiHierarchy } from '../src/core/ui-hierarchy';
import { uiComponentRegionGuides } from '../src/core/ui-component-region-guide';
import { uiRectPolygon, uiTransformPoint } from '../src/core/ui-layout';

function fixture() {
  const owner: UiComponent = { id: 'owner', name: '测试对象', kind: 'panel', objectRoot: true, page: 'main', text: '', x: .1, y: .2, width: .5, height: .5 };
  const image: UiComponent = { id: 'image', name: '图像', kind: 'image', objectId: owner.id, page: 'main', text: '', x: 0, y: 0, width: 1, height: 1 };
  const click: UiComponent = { ...image, id: 'click', name: '按钮', kind: 'button', region: { mode: 'custom', x: .25, y: .25, width: .5, height: .5 } };
  const components = [owner, image, click];
  const rows = () => resolveUiHierarchy(components, { viewport: { width: 1000, height: 600 }, design: true });
  return { owner, image, click, components, rows };
}

test('选择对象即显示自定义点击范围，编辑图像区域突出对应组件且不改数据', () => {
  const { image, components, rows } = fixture();
  const before = structuredClone(components);
  const selected = uiComponentRegionGuides(rows(), ['owner']);
  assert.equal(selected.length, 1); assert.equal(selected[0].component.id, 'click');
  assert.equal(selected[0].input, true); assert.equal(selected[0].width, 250);
  assert.deepEqual(selected[0].outline, [{ x: 225, y: 195 }, { x: 475, y: 195 }, { x: 475, y: 345 }, { x: 225, y: 345 }]);
  const focus = uiComponentRegionGuides(rows(), ['owner'], image.id);
  assert.equal(focus.length, 2); assert.equal(focus.find(guide => guide.active)?.component.id, image.id);
  assert.equal(focus.find(guide => guide.active)?.width, 500);
  assert.equal(uiComponentRegionGuides(rows(), ['click'])[0].active, true);
  assert.deepEqual(components, before);
});

test('旋转、缩放和父级裁剪沿用实际布局几何，虚线保留完整定义范围', () => {
  const { owner, image, rows } = fixture();
  owner.layout = { version: 1, rotation: 23, scaleX: -1, scaleY: .8, clip: true };
  image.region = { mode: 'custom', x: -.2, y: 0, width: .6, height: 1 };
  const resolved = rows(), geometry = resolved.find(row => row.component.id === image.id)!.geometry!;
  const guide = uiComponentRegionGuides(resolved, ['image']).find(item => item.component.id === image.id)!;
  assert.deepEqual(guide.outline, uiRectPolygon({ x: 0, y: 0, width: geometry.width, height: geometry.height }).map(point => uiTransformPoint(geometry.renderMatrix, point)));
  assert.deepEqual(guide.visibleOutline, geometry.visiblePolygon);
  assert.notDeepEqual(guide.outline, guide.visibleOutline);
});

test('切换对象、多选、缺失和编辑器隐藏成员不残留错误范围', () => {
  const { click, components, rows } = fixture();
  components.push({ ...components[0], id: 'other' });
  assert.deepEqual(uiComponentRegionGuides(rows(), ['other'], 'click'), []);
  assert.deepEqual(uiComponentRegionGuides(rows(), ['owner', 'other'], 'click'), []);
  assert.deepEqual(uiComponentRegionGuides(rows(), ['missing'], 'click'), []);
  click.region!.mode = 'owner';
  assert.deepEqual(uiComponentRegionGuides(rows(), ['owner']), []);
  click.region!.mode = 'custom'; click.editor = { hidden: true };
  assert.deepEqual(uiComponentRegionGuides(rows(), ['owner'], 'click'), []);
});
