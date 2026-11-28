import assert from 'node:assert/strict';
import test from 'node:test';
import { previewFrameSlot } from '../src/core/preview-clock';

test('60 Hz preview keeps its cadence across rounded browser timestamps', () => {
  const slots = Array.from({ length: 601 }, (_, frame) => previewFrameSlot(Math.round(frame * (1000 / 60) * 10) / 10));
  assert.deepEqual(slots, Array.from({ length: 601 }, (_, frame) => frame));
});

test('high refresh samples at most 60 visual slots per second and a stall skips obsolete frames', () => {
  for (const hz of [75, 120, 144, 240]) {
    const slots = Array.from({ length: hz * 4 }, (_, frame) => previewFrameSlot(frame * 1000 / hz));
    assert.equal(new Set(slots).size, 240); assert.equal(slots.at(-1), 239);
  }
  assert.equal(previewFrameSlot(-1), 0); assert.equal(previewFrameSlot(21), 1);
  assert.equal(previewFrameSlot(1008), 60); assert.equal(previewFrameSlot(1025), 61);
});
