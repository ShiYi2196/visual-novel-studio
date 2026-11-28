import assert from 'node:assert/strict';
import test from 'node:test';
import { formatScrubTime, scrubTimeAtPixel } from '../src/core/timeline-scrub';
import { timelineEditPoints } from '../src/core/timeline-review-range';

test('预览时码按百分秒进位，只在需要时显示小时', () => {
  assert.equal(formatScrubTime(4.237), '00:04.24');
  assert.equal(formatScrubTime(59.999), '01:00.00');
  assert.equal(formatScrubTime(3599.999), '01:00:00.00');
  assert.equal(formatScrubTime(3661.23), '01:01:01.23');
  for (const value of [-.6, NaN, Infinity]) assert.equal(formatScrubTime(value), '00:00.00');
});

test('缩放后仍按八个屏幕像素吸附；重合、等距边界有稳定结果', () => {
  const points = timelineEditPoints([{ at: 1.375, duration: .5 }, { at: 1.875, duration: .25 }], 3);
  for (const zoom of [40, 160, 500]) {
    assert.equal(scrubTimeAtPixel(1.375 * zoom + 8, zoom, 5, points), 1.375);
    assert.notEqual(scrubTimeAtPixel(1.375 * zoom + 8.5, zoom, 5, points), 1.375);
  }
  assert.equal(scrubTimeAtPixel(2 * 40, 40, 5, points), 1.875);
});

test('自由定位不粘当前时间或虚构的剪辑点，保留作品之后的创作区', () => {
  assert.equal(scrubTimeAtPixel(104.4, 100, 9, []), 1.04);
  assert.equal(scrubTimeAtPixel(850, 100, 9, [0, 1, 3]), 8.5);
  assert.equal(scrubTimeAtPixel(1000, 100, 9.123, []), 9.123);
  assert.equal(scrubTimeAtPixel(-10, 100, 9, []), 0);
  assert.equal(scrubTimeAtPixel(100, 100, 0, []), 0);
});

test('非零组合以局部片段定位，滚动偏移只计一次', () => {
  const origin = 15, label = 200, scrollLeft = 340, zoom = 100;
  const points = timelineEditPoints([{ at: 3.6, duration: .8 }], 6);
  assert.equal(origin + scrubTimeAtPixel(224 + scrollLeft - label, zoom, 7, points), 18.6);
  assert.equal(origin + scrubTimeAtPixel(224 + scrollLeft - label, zoom, 7, []), 18.64);
});
