import assert from 'node:assert/strict';
import test from 'node:test';
import { createTimelinePreviewClock } from '../src/core/timeline-preview-clock';
import { createVisualObject, visualPose } from '../src/core/visual-object';
import { isStaticVisualLeaf, visualPhasePose } from '../src/core/visual-transitions';

test('playback ticks do not request seeks; backward and repeated seeks stay exact', () => {
  const clock = createTimelinePreviewClock(), updates: number[] = [], seeks: number[] = [];
  const unsubscribe = clock.subscribe(() => updates.push(clock.getTime()));
  const detach = clock.onSeek(seconds => { assert.equal(clock.getTime(), seconds); seeks.push(seconds); });
  clock.publish(3.125); clock.publish(3.125); clock.publish(3.126);
  assert.deepEqual(seeks, []);
  clock.seek(3.125);
  clock.publish(3.75);
  clock.seek(3.75); clock.seek(3.75);
  unsubscribe(); detach(); clock.seek(4);
  assert.deepEqual(seeks, [3.125, 3.75, 3.75]);
  assert.deepEqual(updates, [3.125, 3.126, 3.125, 3.75]);
});

test('a different timeline starts clean and rejects invalid positions', () => {
  const first = createTimelinePreviewClock(), second = createTimelinePreviewClock();
  first.seek(5);
  for (const invalid of [NaN, Infinity, -1]) { second.publish(invalid); second.seek(invalid); }
  assert.equal(second.getTime(), 0); second.seek(0);
  assert.equal(first.getTime(), 5);
});

test('only visually constant leaves can reuse a playing frame', () => {
  for (const content of ['image', 'text', 'solid'] as const) {
    const leaf = createVisualObject(content);
    assert.ok(isStaticVisualLeaf(leaf));
    for (const seconds of [.001, 1.75, leaf.duration]) {
      assert.deepEqual(visualPose(leaf, seconds), visualPose(leaf, 0));
      assert.deepEqual(visualPhasePose(leaf, seconds), visualPhasePose(leaf, 0));
    }
    assert.equal(isStaticVisualLeaf({ ...leaf, keyframes: [...leaf.keyframes, { ...leaf.keyframes[0], duration: 1 }] }), false);
    assert.equal(isStaticVisualLeaf({ ...leaf, curves: { x: [{ at: .2, value: .3, easing: 'linear' }] } }), false);
    assert.equal(isStaticVisualLeaf({ ...leaf, textMotion: {} }), false);
    assert.equal(isStaticVisualLeaf({ ...leaf, ripple: { strength: .1, speed: 1 } }), false);
    assert.equal(isStaticVisualLeaf({ ...leaf, dissolve: { from: 1, to: -1, start: .1, end: .6 } }), false);
    for (const phase of ['enter', 'exit']) assert.equal(isStaticVisualLeaf({ ...leaf, visualTransitions: { [phase]: { mode: 'fade', duration: .4 } } }), false);
  }
  for (const content of ['group', 'video', 'particles'] as const) assert.equal(isStaticVisualLeaf(createVisualObject(content)), false);
});
