import assert from 'node:assert/strict';
import test from 'node:test';
import { sampleActorMotion } from '../src/core/actor-motion';
import type { LineInlineMotion } from '../src/core/line-actor-keys';
import { editLineMotionFrame } from '../src/core/line-inline-motion-frame';

const pose = { x: .5, y: .75, scale: .8, rotation: 0, opacity: .75 };
const fixture = (): LineInlineMotion => ({ source: 'inline', duration: 2.5, amount: -2, curves: { x: [
  { at: .1, value: .125, easing: 'easeout' }, { at: .6, value: 1.25, mode: 'fixed', easing: 'step' },
] } });

test('moves, bounds and duplicates one local key without rounding or overwriting its neighbors', () => {
  const motion = fixture(), original = structuredClone(motion);
  const moved = editLineMotionFrame(motion, 'x', 0, { kind: 'move', seconds: 8 })!;
  assert.equal(moved[1].at, 1); assert.equal(moved[0], motion.curves.x![1]);
  assert.equal(editLineMotionFrame(motion, 'x', 0, { kind: 'move', seconds: 1.5 }), undefined);
  const copied = editLineMotionFrame(motion, 'x', 1, { kind: 'duplicate', seconds: 1.75 })!;
  assert.deepEqual(copied[2], { ...motion.curves.x![1], at: .7 });
  assert.equal(editLineMotionFrame(motion, 'x', 1, { kind: 'duplicate', seconds: 1.5 }), undefined);
  const first = editLineMotionFrame(motion, 'x', 1, { kind: 'move', seconds: -2 })!;
  assert.equal(first[0].at, 0); assert.deepEqual(motion, original);
});

test('converting absolute and relative keys preserves playback with a negative amplitude', () => {
  const motion = fixture(), configured = { ...motion, id: '', amount: -2 };
  for (const [index, mode] of [[0, 'fixed'], [1, 'add']] as const) {
    const next = { ...configured, curves: { x: editLineMotionFrame(motion, 'x', index, { kind: 'mode', mode }, pose)! } };
    for (const progress of [0, .1, .3, .6, 1]) assert.deepEqual(sampleActorMotion(pose, next, progress), sampleActorMotion(pose, configured, progress));
  }
  assert.equal(editLineMotionFrame(motion, 'x', 0, { kind: 'mode', mode: 'fixed' }), undefined);
  assert.equal(editLineMotionFrame({ ...motion, amount: 0 }, 'x', 1, { kind: 'mode', mode: 'add' }, pose), undefined);
});

test('zero duration edits keep distinct normalized frames; deleting the last frame clears only that lane', () => {
  const motion = { ...fixture(), duration: 0 };
  assert.equal(editLineMotionFrame(motion, 'x', 0, { kind: 'duplicate', seconds: 0 }), undefined);
  const eased = editLineMotionFrame(motion, 'x', 1, { kind: 'easing', easing: 'outquad' })!;
  assert.deepEqual(eased.map(frame => frame.at), [.1, .6]);
  const left = editLineMotionFrame(motion, 'x', 0, { kind: 'delete' })!;
  assert.deepEqual(left, [motion.curves.x![1]]);
  assert.deepEqual(editLineMotionFrame({ ...motion, curves: { x: left } }, 'x', 0, { kind: 'delete' }), []);
});

test('composition amplitude participates in mode conversion without changing stored clip amplitude', () => {
  const motion = fixture(), original = structuredClone(motion), multiplier = 3;
  for (const [index, mode] of [[0, 'fixed'], [1, 'add']] as const) {
    const frames = editLineMotionFrame(motion, 'x', index, { kind: 'mode', mode }, pose, multiplier)!;
    const effective = { ...motion, id: '', amount: motion.amount! * multiplier };
    for (const progress of [0, .1, .3, .6, 1]) assert.deepEqual(sampleActorMotion(pose, { ...effective, curves: { x: frames } }, progress), sampleActorMotion(pose, effective, progress));
  }
  assert.equal(editLineMotionFrame(motion, 'x', 1, { kind: 'mode', mode: 'add' }, pose, 0), undefined);
  assert.deepEqual(motion, original);
});
