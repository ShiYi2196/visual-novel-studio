import assert from 'node:assert/strict';
import test from 'node:test';
import { rippleNeedsConservativeSize, rippleOutputSize } from '../src/renderer/chapter-ripple-size';

const logical = { width: 2400, height: 1350 }, limit = { width: 16384, height: 16384 };

test('ripple recognizes axis-aligned legacy SVG matrices without the DOMMatrix flag', () => {
  assert.equal(rippleNeedsConservativeSize({ b: 0, c: 0 }), false);
  assert.equal(rippleNeedsConservativeSize({ b: 0, c: 0, is2D: true }), false);
  for (const matrix of [null, { b: 0, c: 0, is2D: false }, { b: 1, c: 0 }, { b: 0, c: -1 }]) assert.equal(rippleNeedsConservativeSize(matrix), true);
});

test('ripple playback fills physical screen pixels without capping a zoomed view at the authoring size', () => {
  assert.deepEqual(rippleOutputSize(logical, { width: 700.3, height: 394, rotated: false }, 1.25, limit), { width: 876, height: 493 });
  assert.deepEqual(rippleOutputSize(logical, { width: 2000, height: 1125, rotated: false }, 2, limit), { width: 4000, height: 2250 });
  assert.deepEqual(rippleOutputSize(logical, { width: 700, height: 393.75, rotated: false }, 1.25, limit, true), { width: 896, height: 512 });
});

test('ripple uses the original buffer on pause or invalid observations, and oversamples a rotated view', () => {
  assert.equal(rippleOutputSize(logical, undefined, 1.25, limit, true), logical);
  for (const width of [0, Infinity, NaN, 32000]) assert.equal(rippleOutputSize(logical, { width, height: 400, rotated: false }, 1.25, limit), logical);
  assert.deepEqual(rippleOutputSize(logical, { width: 700, height: 400, rotated: true }, 1.25, limit), logical);
  const tilted = rippleOutputSize(logical, { width: 1800, height: 2400, rotated: true }, 1.5, limit);
  assert.equal(tilted.width, 4500); assert.equal(tilted.height, 4500);
});
