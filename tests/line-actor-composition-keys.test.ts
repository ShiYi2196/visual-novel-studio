import assert from 'node:assert/strict';
import test from 'node:test';
import { sampleActorMotion } from '../src/core/actor-motion';
import { putLineActorKeys } from '../src/core/line-actor-keys';
import type { LinePerformance } from '../src/core/model';

const base = { x: .5, y: .9, scale: 1, rotation: 0, opacity: 1 };
const fixture = (): LinePerformance => ({ kind: 'linePerformance', id: 'sheet', name: '动画', waitForEnd: false, tracks: [{ id: 'owner', kind: 'actor', characterId: 'hero', name: '主角' }], cues: [{ id: 'cue', trackId: 'owner', at: 0, action: { kind: 'playActorMotion', characterId: 'hero', wait: false, motion: { source: 'inline', duration: 2, amount: -2, curves: {} } } }] });

test('recording a visible pose in a composition inverses both amplitude levels exactly once', () => {
  const sheet = fixture();
  const cue = putLineActorKeys(sheet, { characterId: 'hero' }, '主角', 1, base, { x: .8, rotation: 24 }, 'add', 'cue', 3)!;
  assert.equal(cue.action.kind, 'playActorMotion');
  if (cue.action.kind !== 'playActorMotion' || cue.action.motion.source !== 'inline') throw new Error('expected an inline clip');
  assert.equal(cue.action.motion.amount, -2);
  const result = sampleActorMotion(base, { ...cue.action.motion, id: '', amount: -6 }, .5);
  assert.ok(Math.abs(result.x - .8) < 1e-9);
  assert.equal(result.rotation, 24);
});

test('zero composition amplitude refuses relative edits and still permits an absolute key', () => {
  assert.throws(() => putLineActorKeys(fixture(), { characterId: 'hero' }, '主角', 1, base, { x: .8 }, 'add', 'cue', 0), /幅度为 0/);
  const cue = putLineActorKeys(fixture(), { characterId: 'hero' }, '主角', 1, base, { x: .8 }, 'fixed', 'cue', 0)!;
  if (cue.action.kind !== 'playActorMotion' || cue.action.motion.source !== 'inline') throw new Error('expected an inline clip');
  assert.equal(sampleActorMotion(base, { ...cue.action.motion, id: '', amount: 0 }, .5).x, .8);
});
