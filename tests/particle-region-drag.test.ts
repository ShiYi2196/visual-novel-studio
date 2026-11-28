import assert from 'node:assert/strict';
import test from 'node:test';
import type { ParticleRegionAxis } from '../src/core/particle-authoring';
import { particleRegionBounds, particleRegionDragPatch, particleRegionEditableAxes } from '../src/core/particle-region-drag';

const region = { x: .25, y: .25, width: .5, height: .5 };
const minimum = { width: .015625, height: .03125 };
const unlocked = new Set<ParticleRegionAxis>();

test('emission bounds use centered object coordinates and accept areas beyond the object', () => {
  assert.deepEqual(particleRegionBounds({ x: -.125, y: .25, width: .5, height: 2 }, 320, 180), { x: -200, y: -45, width: 160, height: 360 });
  assert.equal(particleRegionBounds(region, 0, 180), undefined);
  assert.equal(particleRegionBounds(region, 320, Infinity), undefined);
  assert.equal(particleRegionBounds({ ...region, width: 0 }, 320, 180), undefined);
  assert.equal(particleRegionBounds({ ...region, x: Number.MAX_VALUE }, 320, 180), undefined);
});

test('moving only writes changed unlocked positions and is not bounded by the object', () => {
  const delta = { x: -1, y: 2 };
  assert.deepEqual(particleRegionDragPatch(region, 'move', delta, unlocked, minimum), { x: -.75, y: 2.25 });
  assert.deepEqual(particleRegionDragPatch(region, 'move', delta, new Set(['x', 'width']), minimum), { y: 2.25 });
  assert.deepEqual(particleRegionDragPatch(region, 'move', delta, new Set(['x', 'y']), minimum), {});
  assert.deepEqual(particleRegionDragPatch(region, 'move', { x: Number.EPSILON, y: 0 }, unlocked, minimum), {});
});

test('all four handles anchor the opposite corner while expanding or shrinking', () => {
  const delta = { x: .125, y: .125 };
  assert.deepEqual(particleRegionDragPatch(region, 'nw', delta, unlocked, minimum), { x: .375, y: .375, width: .375, height: .375 });
  assert.deepEqual(particleRegionDragPatch(region, 'ne', delta, unlocked, minimum), { y: .375, width: .625, height: .375 });
  assert.deepEqual(particleRegionDragPatch(region, 'sw', delta, unlocked, minimum), { x: .375, width: .375, height: .625 });
  assert.deepEqual(particleRegionDragPatch(region, 'se', delta, unlocked, minimum), { width: .625, height: .625 });
});

test('linked positions lock their near edge, and linked sizes lock the whole axis', () => {
  const delta = { x: .125, y: .125 };
  const linkedPosition = new Set<ParticleRegionAxis>(['x', 'y']);
  assert.deepEqual(particleRegionEditableAxes('nw', linkedPosition), { horizontal: false, vertical: false });
  assert.deepEqual(particleRegionDragPatch(region, 'nw', delta, linkedPosition, minimum), {});
  assert.deepEqual(particleRegionDragPatch(region, 'ne', delta, linkedPosition, minimum), { width: .625 });
  assert.deepEqual(particleRegionDragPatch(region, 'sw', delta, linkedPosition, minimum), { height: .625 });
  assert.deepEqual(particleRegionDragPatch(region, 'se', delta, linkedPosition, minimum), { width: .625, height: .625 });
  assert.deepEqual(particleRegionDragPatch(region, 'nw', delta, new Set(['height']), minimum), { x: .375, width: .375 });
  assert.deepEqual(particleRegionDragPatch(region, 'se', delta, new Set(['width']), minimum), { height: .625 });
});

test('dragging across an opposite edge clamps without flipping and does not enlarge an initially small axis', () => {
  assert.deepEqual(particleRegionDragPatch(region, 'nw', { x: 2, y: 3 }, unlocked, minimum), { x: .734375, y: .71875, width: .015625, height: .03125 });
  assert.deepEqual(particleRegionDragPatch({ ...region, width: .0078125 }, 'se', { x: -.125, y: -.125 }, unlocked, minimum), { height: .375 });
  assert.deepEqual(particleRegionDragPatch({ ...region, width: .0078125 }, 'se', { x: .125, y: 0 }, unlocked, minimum), { width: .1328125 });
});

test('nonfinite coordinates and unrepresentable intervals never enter a patch', () => {
  assert.deepEqual(particleRegionDragPatch(region, 'nw', { x: NaN, y: -.125 }, unlocked, minimum), { y: .125, height: .625 });
  assert.deepEqual(particleRegionDragPatch(region, 'move', { x: Number.MAX_VALUE, y: 0 }, unlocked, minimum), {});
  assert.deepEqual(particleRegionDragPatch({ ...region, x: -Number.MAX_VALUE, width: Number.MAX_VALUE }, 'se', { x: Number.MAX_VALUE, y: 0 }, unlocked, minimum), {});
});
