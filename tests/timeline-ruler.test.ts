import assert from 'node:assert/strict';
import test from 'node:test';
import { timelineRulerLabelScale, timelineRulerScale, timelineRulerTickLabel, timelineRulerTickRange } from '../src/core/timeline-ruler';

test('the existing 1/2/5 timeline scale stays independent of display label cadence', () => {
  const cases = [[.001, 100_000], [.6, 100], [12, 5], [30, 2], [60, 1], [120, .5], [240, .5], [300, .2], [500, .2]];
  for (const [zoom, step] of cases) {
    const scale = timelineRulerScale(zoom);
    assert.equal(scale.step, step, `zoom: ${zoom}`);
    assert.ok(scale.spacing >= 60, `zoom: ${zoom}`);
  }
});

test('clock labels follow five-second intervals at editing zoom with short half-second divisions', () => {
  const scale = timelineRulerScale(66), labels = timelineRulerLabelScale(scale);
  assert.equal(scale.step, 1); assert.equal(labels.step, 5);
  assert.equal(labels.spacing, 330); assert.equal(labels.minorSpacing, 33);
  assert.deepEqual([0, 1, 2, 3, 4].map(index => timelineRulerTickLabel(index, labels)), ['00:00', '00:05', '00:10', '00:15', '00:20']);
});

test('clock labels carry seconds and hours without duplicated ticks, suffixes or floating-point noise', () => {
  const labels = timelineRulerLabelScale(timelineRulerScale(500));
  assert.equal(labels.step, .2);
  assert.deepEqual([0, 3, 5, 299, 300, 301, 17_999, 18_000, 18_001, 432_001].map(index => timelineRulerTickLabel(index, labels)), ['00:00', '00:00.6', '00:01', '00:59.8', '01:00', '01:00.2', '59:59.8', '01:00:00', '01:00:00.2', '24:00:00.2']);
  const long = timelineRulerLabelScale(timelineRulerScale(.001));
  assert.equal(timelineRulerTickLabel(1, long), '48:00:00');
  assert.equal(timelineRulerTickLabel(2, long), '96:00:00');
});

test('zoom chooses clock-friendly units at long durations and keeps a readable fractional ruler when enlarged', () => {
  for (const [zoom, step] of [[.001, 172800], [.5, 600], [2, 120], [12, 15], [40, 5], [60, 5], [100, 2], [160, 1], [240, .5], [300, .5], [500, .2]]) {
    const labels = timelineRulerLabelScale(timelineRulerScale(zoom));
    assert.equal(labels.step, step, `zoom ${zoom}`); assert.equal(labels.spacing, step * zoom);
    assert.ok(labels.minorSpacing >= 20); assert.ok(Math.abs(labels.spacing / labels.minorSpacing - Math.round(labels.spacing / labels.minorSpacing)) < 1e-9);
    assert.equal(new Set(Array.from({ length: 500 }, (_, index) => timelineRulerTickLabel(index, labels))).size, 500);
  }
});

test('distant label windows stay bounded and end on the real timestamp of a fractional clip', () => {
  const labels = timelineRulerLabelScale(timelineRulerScale(500));
  const at = 3723.4, left = at * 500, index = 18_617;
  const bounds = timelineRulerTickRange(left, 750, 200, at, labels);
  assert.deepEqual(bounds, { first: index - 2, last: index });
  assert.equal(timelineRulerTickLabel(bounds.last, labels), '01:02:03.4');
  const long = timelineRulerTickRange(left, 750, 200, 100_000, labels);
  assert.ok(long.last - long.first + 1 <= Math.ceil(550 / labels.spacing) + 5);
});

test('both label widths window distant marks without visiting the earlier ticks', () => {
  const scale = timelineRulerScale(120);
  const scrollLeft = 2_500 * scale.spacing + 24;
  assert.deepEqual(timelineRulerTickRange(scrollLeft, 760, 130, 1_000_000, scale), { first: 2499, last: 2512 });
  assert.deepEqual(timelineRulerTickRange(scrollLeft, 760, 200, 1_000_000, scale), { first: 2499, last: 2511 });
});

test('timeline ruler windows adapt to viewport width and stay within the zero and duration bounds', () => {
  const scale = timelineRulerScale(60);
  assert.deepEqual(timelineRulerTickRange(-8, 430, 130, 60, scale), { first: 0, last: 7 });
  assert.deepEqual(timelineRulerTickRange(0, 250, 130, 60, scale), { first: 0, last: 4 });
  assert.deepEqual(timelineRulerTickRange(0, 130, 130, 60, scale), { first: 0, last: -1 });
  assert.deepEqual(timelineRulerTickRange(3_300, 430, 130, 60, scale), { first: 53, last: 60 });
  assert.deepEqual(timelineRulerTickRange(0, 430, 200, .6, timelineRulerScale(300)), { first: 0, last: 3 });
});
