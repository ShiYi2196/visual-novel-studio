import assert from 'node:assert/strict';
import test from 'node:test';
import { createAudioClip } from '../src/core/audio-clip';
import type { StageAction } from '../src/core/model';
import { timelinePreviewFilter } from '../src/core/timeline-preview-filter';

function fixture() {
  const show = (instanceId?: string): StageAction => ({ kind: 'show', characterId: 'hero', expressionId: 'idle', instanceId, x: .5, y: 1, scale: 1, layer: 0, transition: 'none' });
  const background: StageAction = { kind: 'background', assetId: 'sky', transition: 'none' };
  const sound: StageAction = { kind: 'sound', assetId: 'shared' };
  const audio = createAudioClip('sample', 'audio', 3);
  const actionsByNode = new Map<string, StageAction[]>([
    ['ending', [background, show('2')]], ['opening', [background, show(), show('2'), sound, audio]],
    ['switch', [background, show(), sound]], ['music', [{ kind: 'music', assetId: 'score', loop: true, fade: 0 }]],
  ]);
  const clips = [
    { nodeId: 'ending', at: 5, trackId: 'stage', duration: 0 }, { nodeId: 'opening', at: 1, trackId: 'stage', duration: 3 },
    { nodeId: 'switch', at: 1, trackId: 'muted', duration: 0 }, { nodeId: 'music', at: 2, trackId: 'stage', duration: 1 },
  ];
  return { model: { clips, actionsByNode }, audio };
}

test('preview filtering uses stable same-time ownership and can seek backwards across visibility changes', () => {
  const { model } = fixture();
  assert.equal(timelinePreviewFilter(model, [], []), undefined);
  const filter = timelinePreviewFilter(model, ['muted'], [])!;
  const sample = (at: number) => { const scene = filter.scene(filter.boundary(at)); return [scene.backgroundVisible, scene.actorVisible('hero'), scene.actorVisible('hero', '2')]; };
  assert.deepEqual(sample(.99), [true, true, true]);
  assert.deepEqual(sample(1), [false, false, true]);
  assert.equal(filter.boundary(1), filter.boundary(4.999));
  assert.deepEqual(sample(5), [true, false, true]);
  assert.deepEqual(sample(1.5), [false, false, true]);
  assert.deepEqual(sample(0), [true, true, true]);
});

test('solo visibility excludes unknown actors and hidden audio takes precedence over shared visible sources', () => {
  const { model, audio } = fixture();
  const filter = timelinePreviewFilter(model, ['muted'], ['stage', 'muted'])!;
  assert.equal(filter.trackVisible('muted'), false);
  assert.equal(filter.trackVisible('stage'), true);
  assert.equal(filter.scene(filter.boundary(0)).backgroundVisible, false);
  assert.equal(filter.scene(filter.boundary(1)).actorVisible('hero', '2'), true);
  assert.equal(filter.scene(filter.boundary(5)).actorVisible('unknown'), false);
  assert.equal(filter.audioEnabled('sound:shared', 'shared'), false);
  assert.equal(filter.audioEnabled('music:score', 'score'), true);
  assert.equal(filter.audioEnabled('clip:' + audio.instanceId + ':0', audio.assetId), true);
  assert.equal(filter.audioEnabled('clip:unknown', audio.assetId), false);
  const reversed = timelinePreviewFilter(model, ['stage'], [])!;
  assert.equal(reversed.audioEnabled('clip:' + audio.instanceId + ':0', audio.assetId), false);
  assert.equal(reversed.audioEnabled('clip:unknown', audio.assetId), true);
});
