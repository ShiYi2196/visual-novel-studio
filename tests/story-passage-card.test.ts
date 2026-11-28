import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultStoryPassageCardSize, maxStoryPassageCardSize, minStoryPassageCardSize, readStoryPassageCardSizes, resizeStoryPassageCard } from '../src/core/story-passage-card';

test('story passage resize takes screen deltas at any flow zoom, preserves untouched axes and bounds the card', () => {
  for (const zoom of [.1, .4, 1, 1.6]) {
    assert.deepEqual(resizeStoryPassageCard(defaultStoryPassageCardSize, 65 * zoom, -24 * zoom, zoom), { width: 405, height: 228 });
  }
  assert.deepEqual(resizeStoryPassageCard(defaultStoryPassageCardSize, 0, -1000), { ...minStoryPassageCardSize, width: defaultStoryPassageCardSize.width });
  assert.deepEqual(resizeStoryPassageCard(defaultStoryPassageCardSize, 3000, 3000), maxStoryPassageCardSize);
});

test('saved local passage sizes hydrate independently and ignore out-of-range or corrupt entries', () => {
  assert.deepEqual([...readStoryPassageCardSizes(JSON.parse(JSON.stringify({
    passage: { width: 428, height: 598 }, brokenWidth: { width: '428', height: 598 }, oversized: { width: 428, height: 1001 },
    fractional: { width: 428.5, height: 598 }, blank: null,
  })))], [['passage', { width: 428, height: 598 }]]);
  for (const wrong of [null, undefined, '尺寸', [], 42]) assert.equal(readStoryPassageCardSizes(wrong).size, 0);
});
