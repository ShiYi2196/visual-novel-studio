import test from 'node:test';
import assert from 'node:assert/strict';
import { filmstripFrameLimit, filmstripSourceTime, visibleFilmstripFrames } from '../src/renderer/timeline-filmstrip';

test('filmstrip tiles follow the clip clock and preserve the original in-point in the first cell', () => {
  const frames = visibleFilmstripFrames(240, 30, 4, 900, -100, 500);
  assert.ok(frames.length > 2);
  assert.deepEqual(frames.map(frame => frame.index), frames.map((_, index) => index));
  assert.equal(frames[0].left, 0); assert.equal(frames[0].elapsed, 0);
  for (const [index, frame] of frames.entries()) {
    if (index) { assert.ok(frame.elapsed > frames[index - 1].elapsed); assert.ok(Math.abs(frame.elapsed - (frame.left + frame.width / 2) * 4) < 1e-10); }
    assert.ok(frame.width > 0 && frame.elapsed < 4);
  }
  assert.ok(frames.at(-1)!.elapsed > 3);
  assert.ok(Math.abs(frames.at(-1)!.left + frames.at(-1)!.width - 1) < 1e-10);
  assert.deepEqual(visibleFilmstripFrames(240, 30, 4, 900, 80, 140), frames.filter(frame => frame.left * 240 < 140 && (frame.left + frame.width) * 240 > 80));
});

test('large and zoomed filmstrips sample only the intersecting cells and do not restart the clock when scrolled', () => {
  const width = 10_000_000, viewport = 4096, from = 7_200_031;
  const middle = visibleFilmstripFrames(width, 30, 10000, viewport, from, from + viewport);
  assert.ok(middle.length > 1 && middle.length <= filmstripFrameLimit);
  assert.ok(middle[0].left * width <= from && (middle[0].left + middle[0].width) * width > from);
  assert.ok(middle[0].elapsed > 7200);
  assert.ok((middle.at(-1)!.left + middle.at(-1)!.width) * width >= from + viewport);
  const moved = visibleFilmstripFrames(width, 30, 10000, viewport, from + 260, from + viewport + 260);
  assert.deepEqual(moved.filter(frame => frame.index <= middle.at(-1)!.index), middle.filter(frame => frame.index >= moved[0].index));
  assert.deepEqual(visibleFilmstripFrames(50, 40, 2, 800, 100, 900), []);
  assert.deepEqual(visibleFilmstripFrames(50, 40, 2, 800, -900, -10), []);
  assert.deepEqual(visibleFilmstripFrames(50, 40, 2, 800, 0, 800), [{ index: 0, left: 0, width: 1, elapsed: 0 }]);
  assert.deepEqual(visibleFilmstripFrames(200, 40, .1, 800, 0, 800), [{ index: 0, left: 0, width: 1, elapsed: 0 }]);
});

test('filmstrip source seconds respect trims and restart a loop at the media in-point, not source zero', () => {
  assert.equal(filmstripSourceTime(3.5, 8, true, 0, 6), 3.5);
  assert.equal(filmstripSourceTime(3.5, 8, true, 2.25, 6), 5.75);
  assert.equal(filmstripSourceTime(3.5, 8, true, 2.5, 6), 3.5);
  assert.equal(filmstripSourceTime(3.5, 8, true, 5.25, 6), 3.75);
  assert.equal(filmstripSourceTime(3.5, 8, false, 2.5, 6), undefined);
  assert.equal(filmstripSourceTime(6, 8, true, 0, 6), undefined);
  assert.equal(filmstripSourceTime(1, .5, true, .5, 6), undefined);
});
