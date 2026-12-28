import assert from 'node:assert/strict';
import test from 'node:test';
import type { UiAnimationTrack, UiComponent } from '../src/core/model';
import { prepareUiPageMotion } from '../src/core/ui-animation-page-sampler';
import { resolveUiLayout, uiTransformPoint, uiTransformVector } from '../src/core/ui-layout';
import { motionDragPose, motionViewportPoint, type UiMotionDrag } from '../src/core/ui-motion-gizmo';

const viewport = { width: 1280, height: 720 };
const root: UiComponent = { id: 'window', kind: 'panel', page: 'main', objectRoot: true, text: '', x: .45, y: .4, width: .65, height: .55, layout: { version: 1, rotation: 30, scaleX: -1.5, scaleY: .75, pivotX: .5, pivotY: .5, paddingLeft: 32 }, style: { opacity: .5 } };
const child: UiComponent = { ...root, id: 'portrait', parentId: root.id, x: .12, y: .23, width: .35, height: .46, layout: { version: 1, anchorX: .4, pivotX: .5, pivotY: .5, rotation: -20, scaleX: .75, scaleY: 1.6 }, style: { opacity: .8 } };
const text: UiComponent = { id: 'caption', objectId: child.id, kind: 'text', page: 'main', text: '现在的台词', x: 0, y: 0, width: 1, height: 1 };
const still: UiComponent = { ...root, id: 'static' };
const components = [root, child, text, still];
const near = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < .000001, `${actual} != ${expected}`);

test('拖动嵌套对象使用旋转镜像父级的内容区坐标，单轴移动不写另一轨', () => {
  const geometry = resolveUiLayout(components, viewport).get(child.id)!;
  const delta = uiTransformVector(geometry.parentMatrix, { x: geometry.basis.width * .1, y: 0 });
  const start = { x: 515, y: 300 };
  const drag: UiMotionDrag = { handle: 'move', start, geometry, pivot: { x: .5, y: .5 }, pose: { x: .12, y: .23 }, properties: ['x', 'y'] };
  assert.deepEqual(motionDragPose(drag, { x: start.x + delta.x, y: start.y + delta.y }), { x: .22 });
  assert.deepEqual(motionDragPose({ ...drag, properties: ['y'] }, { x: start.x + delta.x, y: start.y + delta.y }), {});
  assert.deepEqual(motionViewportPoint({ x: 356, y: 244 }, { left: 100, top: 100, width: 512, height: 288 }, viewport), { x: 640, y: 360 });
  assert.equal(motionViewportPoint(start, { left: 0, top: 0, width: 0, height: 0 }, viewport), undefined);
});

test('缩放沿自身轴且支持翻转；旋转围绕设计轴心、消除父级非等比缩放', () => {
  const geometry = resolveUiLayout(components, viewport).get(child.id)!;
  const pin = (x: number, y: number) => uiTransformPoint(geometry.matrix, { x: geometry.width * x, y: geometry.height * y });
  const drag: UiMotionDrag = { handle: 'scale', start: pin(1, 1), geometry, pose: { scaleX: .75, scaleY: 1.6, layoutRotation: -20 }, properties: ['scaleX', 'scaleY', 'layoutRotation'], pivot: { x: .5, y: .5 } };
  assert.deepEqual(motionDragPose(drag, pin(0, 1.5)), { scaleX: -.75, scaleY: 3.2 });
  const pivot = uiTransformPoint(geometry.localMatrix, { x: geometry.width / 2, y: geometry.height / 2 });
  const start = uiTransformPoint(geometry.parentMatrix, { x: pivot.x + 100, y: pivot.y });
  const end = uiTransformPoint(geometry.parentMatrix, { x: pivot.x, y: pivot.y + 100 });
  near(motionDragPose({ ...drag, handle: 'rotate', start }, end).layoutRotation!, 70);
});

test('临时姿态以本地动画值为基准，整棵子树实时重排，不改原始布局、关键帧或静止行', () => {
  const track: UiAnimationTrack = { id: 'opacity', componentId: child.id, property: 'opacity', keys: [{ id: 'one', time: 1, easing: 'linear', value: .2 }] };
  const before = structuredClone({ components, track });
  const plan = prepareUiPageMotion(components, [track], { viewport, design: true }, child.id), base = plan.sample(.5);
  near(plan.localPose(child.id, .5).opacity!, .5);
  const pose = { componentId: child.id, values: { x: .43, opacity: .6 } };
  const live = plan.sample(.5, pose);
  const expected = resolveUiLayout(components.map(component => component.id === child.id ? { ...component, x: .43 } : component), viewport);
  const caption = live.find(item => item.component.id === text.id)!;
  assert.deepEqual(caption.geometry?.matrix, expected.get(text.id)!.matrix);
  near(caption.component.style!.opacity!, .3);
  assert.equal(plan.sample(.5, { ...pose, values: { ...pose.values } }), live);
  assert.equal(live.find(item => item.component.id === still.id), base.find(item => item.component.id === still.id));
  assert.deepEqual(plan.sample(.5), base);
  const empty = prepareUiPageMotion(components, [], { viewport }, child.id);
  assert.notDeepEqual(empty.sample(0, pose), empty.sample(0));
  assert.deepEqual({ components, track }, before);
});

test('Godot 动画姿态只含轨道与手势的局部值，回拖复现同帧且不改正在发送的前一帧', () => {
  const track = (componentId: string, property: UiAnimationTrack['property'], value: number): UiAnimationTrack => ({
    id: componentId + property, componentId, property, keys: [{ id: 'end', time: 1, easing: 'linear', value }],
  });
  const plan = prepareUiPageMotion(components, [
    track(root.id, 'opacity', 0), track(child.id, 'opacity', .4), track(root.id, 'scaleX', -2),
    track(child.id, 'layoutRotation', 45), track('removed', 'width', .5),
  ], { viewport, design: true }, child.id);
  const middle = plan.sampleFrame(.5), snapshot = structuredClone(middle);
  assert.deepEqual(middle.motion.map(item => item.componentId), [root.id, child.id]);
  assert.deepEqual(middle.motion[0].values, { opacity: .25, scaleX: -1.75 });
  near(middle.motion[1].values.opacity!, .6);
  near(middle.rows.find(item => item.component.id === text.id)!.component.style!.opacity!, .15);
  const override = { componentId: child.id, values: { x: 0, opacity: .8, y: NaN } };
  const held = plan.sampleFrame(1, override);
  assert.deepEqual(held.motion, [
    { componentId: root.id, values: { opacity: 0, scaleX: -2 } },
    { componentId: child.id, values: { layoutRotation: 45, opacity: .8, x: 0 } },
  ]);
  assert.equal(plan.sampleFrame(1.5, override), held);
  assert.equal(plan.sample(1, override), held.rows);
  assert.deepEqual(plan.sampleFrame(.5), snapshot);
  assert.deepEqual(middle, snapshot);
  const empty = prepareUiPageMotion(components, [], { viewport }, child.id);
  assert.deepEqual(empty.sampleFrame(0, override).motion, [{ componentId: child.id, values: { x: 0, opacity: .8 } }]);
  assert.deepEqual(empty.sampleFrame(0).motion, []);
});
