import test from 'node:test';
import assert from 'node:assert/strict';
import { initialPreviewStage, linePlaybackAudio, linePlaybackPlan, sampleLinePlayback, sampleLinePlaybackFrame } from '../src/core/line-preview';
import type { PerformancePlayback, StageAction } from '../src/core/model';
import { samplePerformanceTransition, samplePerformanceTransitionFrame } from '../src/core/performance-preview';
import { createVisualObject } from '../src/core/visual-object';

function withoutCarriedAudio(sample: ReturnType<typeof sampleLinePlayback>) {
  const state = { ...sample.state };
  delete state.audio;
  if (!sample.transition) return { ...sample, state };
  const before = { ...sample.transition.before };
  delete before.audio;
  return { ...sample, state, transition: { ...sample.transition, before } };
}

test('prepared visual steps preserve the lifetime, blend and order of equal-layer objects during arbitrary seeks', () => {
  let appearanceReads = 0;
  const title = { ...createVisualObject('solid'), instanceId: 'title', persistent: true, get width() { appearanceReads++; return 1; } };
  const overlay = { ...createVisualObject('solid'), instanceId: 'overlay', duration: 1 };
  const anchor = { ...createVisualObject('solid'), instanceId: 'anchor', persistent: true };
  const repeated = { ...title, name: 'Same title' };
  const replacement = { ...title, color: '#123456', visualTransitions: { replace: { mode: 'dissolve' as const, duration: .5 } } };
  const before = initialPreviewStage();
  before.visuals.set(title.instanceId, { object: title, elapsed: 2 });
  before.visuals.set(overlay.instanceId, { object: overlay, elapsed: 0 });
  before.visuals.set(anchor.instanceId, { object: anchor, elapsed: .5 });
  const plan = linePlaybackPlan(before, [
    { kind: 'pause', seconds: .25 }, repeated,
    { kind: 'pause', seconds: .25 }, { kind: 'hideVisual', instanceId: overlay.instanceId, exitTransition: { mode: 'dissolve', duration: 1 }, wait: false },
    { kind: 'pause', seconds: .25 }, replacement,
  ]);

  appearanceReads = 0;
  const late = sampleLinePlaybackFrame(before, plan, 1000);
  const early = sampleLinePlaybackFrame(before, plan, 250);
  const ended = sampleLinePlaybackFrame(before, plan, 1500);
  const atStart = sampleLinePlaybackFrame(before, plan, 0);
  const revisited = sampleLinePlaybackFrame(before, plan, 1000);
  assert.equal(appearanceReads, 0, 'sampling a prepared plan must not compare a persistent object again');
  assert.deepEqual(late.visuals.map(frame => frame.object.instanceId), ['title', 'anchor', 'overlay']);
  assert.deepEqual([...late.state.visuals.keys()], ['title', 'anchor', 'overlay']);
  assert.equal(late.state.visuals.get('title')?.blend?.elapsed, .25);
  assert.equal(late.state.visuals.get('title')?.blend?.previous.elapsed, 2.75);
  assert.equal(late.state.visuals.get('overlay')?.blend?.exiting, true);
  assert.equal(late.state.visuals.get('overlay')?.blend?.elapsed, .5);
  assert.equal(early.state.visuals.get('title')?.elapsed, 2.25);
  assert.equal(early.state.visuals.get('title')?.blend, undefined);
  assert.deepEqual(ended.visuals.map(frame => frame.object.instanceId), ['title', 'anchor']);
  assert.deepEqual(atStart.visuals.map(frame => frame.object.instanceId), ['title', 'overlay', 'anchor']);
  assert.deepEqual(revisited, late);
  const unprepared = { ...plan, steps: plan.steps.map(step => ({ ...step })) };
  for (const milliseconds of [1000, 250, 1500, 0, 750, 1250, 1000]) {
    assert.deepEqual(sampleLinePlaybackFrame(before, plan, milliseconds), withoutCarriedAudio(sampleLinePlayback(before, unprepared, milliseconds)));
  }
  assert.equal(before.visuals.get('title')?.elapsed, 2);
  assert.deepEqual([...before.visuals.keys()], ['title', 'overlay', 'anchor']);
});

test('drawing omits audio reconstruction without changing actor, camera, transition or audio carry semantics', () => {
  const before = initialPreviewStage();
  before.backgroundId = 'old';
  before.musicId = 'theme';
  before.audio = [{ id: 'theme', channel: 'music', at: -1000, fade: 2000, loop: true }];
  const clip: Extract<StageAction, { kind: 'audioClip' }> = { kind: 'audioClip', instanceId: 'intro', name: 'intro', assetId: 'first', bus: 'sound', duration: 2, offset: .25, volume: .7, fadeIn: .2, fadeOut: .3, wait: false };
  const plan = linePlaybackPlan(before, [
    { kind: 'camera', x: .4, y: 0, zoom: 1, rotation: 0, duration: 1, easing: 'linear', wait: false },
    { kind: 'show', characterId: 'actor', expressionId: 'normal', x: .5, y: 1, scale: 1, layer: 10, transition: 'none', lifetime: 'persistent' },
    clip, { kind: 'pause', seconds: .25 }, { ...clip, assetId: 'second', offset: .5 }, { kind: 'stopMusic', fade: .75 },
    { kind: 'background', assetId: 'next', transition: 'dissolve', duration: 1, wait: false },
    { kind: 'shake', direction: 'horizontal', amplitude: 10, duration: .5, wait: false },
    { kind: 'chapter', title: 'Chapter', subtitle: '', duration: .75, wait: false },
  ]);
  const events = linePlaybackAudio(before, plan);
  assert.deepEqual(events.map(event => [event.id, event.key, event.at]), [
    ['theme', undefined, -1000], ['first', 'clip:intro', 0], ['second', 'clip:intro:next', 250], [undefined, undefined, 250],
  ]);
  const full = sampleLinePlayback(before, plan, 500);
  assert.equal(full.state.musicId, undefined);
  assert.deepEqual(full.state.audio?.map(event => [event.id, event.at, event.offset, event.stopGain]), [
    ['theme', -1500, undefined, undefined], [undefined, -250, undefined, .625], ['first', -500, 250, undefined], ['second', -250, 500, undefined],
  ]);
  assert.equal(full.chapter?.elapsed, .25);
  assert.equal(full.transition?.progress, .25);
  assert.equal(full.transition?.before.backgroundId, 'old');
  assert.ok(full.transition?.before.audio?.length);
  assert.equal(full.state.actors.get('actor')?.x, .5);
  assert.equal(full.state.camera.x, .2);
  for (const milliseconds of [1250, 249, 500, 0, 125, 250, 1249.999, 500]) {
    assert.deepEqual(sampleLinePlaybackFrame(before, plan, milliseconds), withoutCarriedAudio(sampleLinePlayback(before, plan, milliseconds)));
  }
  const continued = linePlaybackPlan(full.state, []);
  assert.deepEqual(sampleLinePlaybackFrame(full.state, continued, 250), withoutCarriedAudio(sampleLinePlayback(full.state, continued, 250)));
  const frameOnlyBefore = { ...before, audio: new Proxy(before.audio, { get() { throw new Error('Drawing must not read audio events'); } }) };
  assert.deepEqual(sampleLinePlaybackFrame(frameOnlyBefore, plan, 500), withoutCarriedAudio(full));
  assert.deepEqual(linePlaybackAudio(before, plan), events);
});

test('performance drawing holds the same terminal pose and preserves exact backward seeks and transition phases', () => {
  const before = initialPreviewStage();
  before.audio = [{ id: 'carried', channel: 'sound', at: -100 }];
  const object = { ...createVisualObject('solid'), duration: 2 };
  const plan = linePlaybackPlan(before, [object]);
  const settings: PerformancePlayback = { transition: { mode: 'color', outDuration: .4, hold: .2, inDuration: .4, color: '#000000' } };
  for (const milliseconds of [2200, 312.5, 313.5, 2000, 2500, 2800, 3000, 312.5]) {
    const full = samplePerformanceTransition(before, plan, settings, milliseconds);
    assert.deepEqual(samplePerformanceTransitionFrame(before, plan, settings, milliseconds), { ...full, sample: withoutCarriedAudio(full.sample) });
  }
  const outgoing = samplePerformanceTransitionFrame(before, plan, settings, 2200);
  assert.equal(outgoing.showingNext, false);
  assert.equal(outgoing.coverOpacity, .5);
  assert.equal(outgoing.sample.visuals[0]?.elapsed, (2000 - .01) / 1000);
  assert.equal(samplePerformanceTransitionFrame(before, plan, settings, 2800).showingNext, true);
  assert.notEqual(samplePerformanceTransitionFrame(before, plan, settings, 312.5).sample.visuals[0]?.elapsed,
    samplePerformanceTransitionFrame(before, plan, settings, 313.5).sample.visuals[0]?.elapsed);
});
