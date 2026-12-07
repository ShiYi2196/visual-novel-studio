import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareUiMotionSampler, type UiMotionKey } from '../src/core/ui-animation-timeline';
import { createUiMotionDragSession, previewUiMotionKeys, uiMotionCanvasValue, uiMotionPresetCanvasValue, type UiMotionDragPreview } from '../src/core/ui-motion-drag-preview';

const keys: readonly (UiMotionKey & { id: string })[] = Object.freeze([
  Object.freeze({ id: 'start', time: 0, value: .1, easing: 'linear' }),
  Object.freeze({ id: 'moving', time: .7, value: .43, easing: 'step' }),
  Object.freeze({ id: 'end', time: 1, value: .55, easing: 'linear' }),
]);
const preview: UiMotionDragPreview = { trackId: 'position', keyId: 'moving', originalTime: .7, previewTime: 1.2 };

test('拖动瞬切帧越过另一帧时，画布按重排后的曲线采样；不改工程键值、标识或其他帧', () => {
  const projected = previewUiMotionKeys('position', keys, preview), sample = prepareUiMotionSampler(projected, 0);
  assert.deepEqual(projected.map(key => key.id), ['start', 'end', 'moving']);
  assert.equal(projected[0], keys[0]); assert.equal(projected[1], keys[2]);
  assert.deepEqual(projected[2], { ...keys[1], time: 1.2 });
  assert.equal(sample(1.199), .55); assert.equal(sample(1.2), .43);
  assert.equal(prepareUiMotionSampler(keys, 0)(1.2), .55); assert.equal(keys[1].time, .7);
  assert.equal(previewUiMotionKeys('other', keys, preview), keys);
});

test('预设的相对属性名与原始时间标识能投影无 ID 关键帧；不能只凭时间借用失效标识', () => {
  const authored = keys.map(({ id, ...frame }) => frame), drag = { ...preview, trackId: 'x', keyId: '0.7', previewTime: .5 };
  const result = previewUiMotionKeys('x', authored, drag);
  assert.deepEqual(result[1], { time: .5, value: .43, easing: 'step' }); assert.equal(Object.hasOwn(result[1], 'id'), false);
  assert.equal(previewUiMotionKeys('x', keys, drag), keys);
  assert.equal(previewUiMotionKeys('x', authored, { ...drag, keyId: 'moving' }), authored);
  assert.equal(previewUiMotionKeys('position', keys, { ...preview, originalTime: .5 }), keys);
  for (const previewTime of [1, .7, -1, NaN, Infinity]) assert.equal(previewUiMotionKeys('position', keys, { ...preview, previewTime }), keys);
  assert.equal(previewUiMotionKeys('position', keys, undefined), keys);
});

test('同轨撞帧、归位或越界清掉临时曲线；仍可拖离冲突位置，结束后不接受迟到的移动', () => {
  const session = createUiMotionDragSession(), changes: (number | undefined)[] = [];
  const unsubscribe = session.subscribe(() => changes.push(session.getSnapshot()?.previewTime));
  const drag = session.begin('position', keys[1], keys, 2);
  drag.move(.9); const snapshot = session.getSnapshot(); drag.move(.9); assert.equal(session.getSnapshot(), snapshot);
  assert.deepEqual(snapshot, { ...preview, previewTime: .9 });
  drag.move(1); assert.equal(session.getSnapshot(), undefined);
  drag.move(1.2); drag.move(.7); drag.move(.5); drag.move(2.1);
  drag.move(2); drag.finish(); drag.move(.55); drag.finish();
  assert.deepEqual(changes, [.9, undefined, 1.2, undefined, .5, undefined, 2, undefined]);
  unsubscribe();
});

test('工作台与活动手势各自隔离；旧轨道或卸载时序不能清除新选区的预览', () => {
  const page = createUiMotionDragSession(), preset = createUiMotionDragSession();
  const old = page.begin('position', keys[1], keys, 2); old.move(1.2);
  const replacement = page.begin('other', keys[2], keys, 2); assert.equal(page.getSnapshot(), undefined);
  replacement.move(.8);
  const otherWorkspace = preset.begin('x', { ...keys[1], id: String(keys[1].time) }, keys, 2); otherWorkspace.move(1.3);
  old.move(.6); old.finish(); assert.equal(page.getSnapshot()?.trackId, 'other'); assert.equal(page.getSnapshot()?.previewTime, .8);
  replacement.finish(); assert.equal(page.getSnapshot(), undefined); assert.equal(preset.getSnapshot()?.previewTime, 1.3);
  otherWorkspace.finish(); assert.equal(preset.getSnapshot(), undefined);
});

test('画布姿态仅覆盖同一对象、播放头和属性；零、负值可以预览，临时值不引用原输入', () => {
  const session = createUiMotionDragSession(), drag = session.beginPose('root', .75);
  const values = { x: 0, layoutRotation: -18, scaleY: Infinity, unrelated: 12 };
  let changes = 0;
  const unsubscribe = session.subscribePose(() => { changes++; });
  drag.move(values); const snapshot = session.getPoseSnapshot();
  assert.deepEqual(snapshot, { componentId: 'root', time: .75, values: { x: 0, layoutRotation: -18 } });
  values.x = 9;
  assert.equal(uiMotionCanvasValue(snapshot, 'root', .75, 'x'), 0);
  assert.equal(uiMotionCanvasValue(snapshot, 'root', .75, 'layoutRotation'), -18);
  assert.equal(uiMotionCanvasValue(snapshot, 'member', .75, 'x'), undefined);
  assert.equal(uiMotionCanvasValue(snapshot, 'root', .76, 'x'), undefined);
  assert.equal(uiMotionCanvasValue(snapshot, 'root', .75, 'y'), undefined);
  drag.move({ layoutRotation: -18, x: 0 }); assert.equal(session.getPoseSnapshot(), snapshot); assert.equal(changes, 1);
  drag.move({ x: 0 }); assert.deepEqual(session.getPoseSnapshot()?.values, { x: 0 });
  drag.move({ x: NaN }); assert.equal(session.getPoseSnapshot(), undefined);
  drag.move({}); assert.equal(changes, 3);
  unsubscribe(); drag.move({ scaleX: .8 }); drag.finish(); assert.equal(changes, 3);
});

test('画布姿态和菱形移动独立订阅；新手势、取消与卸载不会留下迟到的姿态', () => {
  const page = createUiMotionDragSession(), preset = createUiMotionDragSession();
  let keyChanges = 0, poseChanges = 0;
  page.subscribe(() => { keyChanges++; }); page.subscribePose(() => { poseChanges++; });
  const key = page.begin('position', keys[1], keys, 2); key.move(.8);
  const active = page.beginPose('object', .7); active.move({ x: .25 });
  const other = preset.beginPose('object', .7); other.move({ x: .5 });
  assert.equal(keyChanges, 1); assert.equal(poseChanges, 1);
  const replacement = page.beginPose('next', 1); assert.equal(page.getPoseSnapshot(), undefined);
  replacement.move({ scaleX: 1.2 }); active.move({ x: .3 }); active.finish(); key.finish();
  assert.deepEqual(page.getPoseSnapshot(), { componentId: 'next', time: 1, values: { scaleX: 1.2 } });
  assert.equal(page.getSnapshot(), undefined); assert.equal(keyChanges, 2); assert.equal(poseChanges, 3);
  replacement.finish(); replacement.move({ scaleX: 3 }); replacement.finish();
  assert.equal(page.getPoseSnapshot(), undefined); assert.equal(poseChanges, 4);
  assert.equal(preset.getPoseSnapshot()?.values.x, .5); other.finish();
  page.beginPose('object', -1).move({ x: 1 }); page.beginPose('object', NaN).move({ x: 1 });
  assert.equal(page.getPoseSnapshot(), undefined); assert.equal(poseChanges, 4);
});

test('预设当前值保留偏移和倍率单位；零基值、不可表示或不适用的预设值回落原采样', () => {
  assert.equal(uiMotionPresetCanvasValue('x', .75, .5), -.25);
  assert.equal(uiMotionPresetCanvasValue('layoutRotation', -30, 0), 30);
  assert.equal(uiMotionPresetCanvasValue('scaleX', 2, 3), 1.5);
  assert.equal(uiMotionPresetCanvasValue('opacity', .5, 0), 0);
  assert.equal(uiMotionPresetCanvasValue('scaleY', 0, 0), undefined);
  assert.equal(uiMotionPresetCanvasValue('scaleX', Number.MIN_VALUE, 1), undefined);
  assert.equal(uiMotionPresetCanvasValue('x', Number.NaN, 1), undefined);
  assert.equal(uiMotionPresetCanvasValue('x', 1, undefined), undefined);
  assert.equal(uiMotionPresetCanvasValue('value', .5, .75), undefined);
});
