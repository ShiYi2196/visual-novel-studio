import assert from 'node:assert/strict';
import test from 'node:test';
import { recordLineVisualPose, lineVisualCueAt } from '../src/core/line-visual-keys';
import { createMediaVisual } from '../src/core/media-command';
import { visualPose } from '../src/core/visual-object';
import type { LinePerformanceCue } from '../src/core/model';

test('image pose recording keeps its start, unrelated tracks, and arrival easing', () => {
  const original = createMediaVisual('image', 'portrait', { duration: 3, x: .3 });
  const changed = recordLineVisualPose(original, 2, { x: .7, opacity: .5 });
  assert.equal(original.curves, undefined);
  assert.equal(visualPose(changed, 0).x, .3);
  assert.equal(visualPose(changed, 2).x, .7);
  changed.curves!.x![1].easing = 'step';
  const next = recordLineVisualPose(changed, 2, { x: .8 });
  assert.equal(visualPose(next, 1).x, .3);
  assert.equal(visualPose(next, 2).x, .8);
  assert.deepEqual(next.curves!.opacity, changed.curves!.opacity);
  assert.throws(() => recordLineVisualPose(next, 4, { x: 1 }), /超出/);
});

test('image selection uses the active clip and rejects before-start and expired clips', () => {
  const cues: LinePerformanceCue[] = [{ id: 'first', trackId: 'image', at: 2, action: createMediaVisual('image', 'portrait', { duration: 1 }) }, { id: 'second', trackId: 'image', at: 4, action: createMediaVisual('image', 'portrait', { duration: 2 }) }];
  assert.equal(lineVisualCueAt(cues, 0), undefined);
  assert.equal(lineVisualCueAt(cues, 2.5)?.id, 'first');
  assert.equal(lineVisualCueAt(cues, 3.5), undefined);
  assert.equal(lineVisualCueAt(cues, 5, 'first')?.id, 'second');
});
