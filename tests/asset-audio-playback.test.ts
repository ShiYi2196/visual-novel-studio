import assert from 'node:assert/strict';
import test from 'node:test';
import { createAssetAudioPlayback } from '../src/renderer/asset-audio-playback';
import { isAssetAudioPreviewOwner } from '../src/renderer/asset-audio-preview-owner';

class MediaStub extends EventTarget {
  src = '';
  currentTime = 0;
  duration = 2;
  readyState = 0;
  error: object | null = null;
  loads = 0;
  plays = 0;
  paused = true;
  rejectPlay = false;
  outcomes: ('ready' | 'error' | 'pending')[] = [];
  removeAttribute(name: string) { if (name === 'src') this.src = ''; }
  pause() { this.paused = true; }
  async play() { this.plays++; if (this.rejectPlay) throw new Error('play rejected'); this.paused = false; }
  load() {
    this.readyState = 0; this.error = null;
    if (!this.src) return;
    this.loads++;
    const outcome = this.outcomes.shift() ?? 'ready';
    if (outcome === 'pending') return;
    queueMicrotask(() => {
      if (outcome === 'error') { this.error = {}; this.dispatchEvent(new Event('error')); }
      else { this.readyState = 1; this.dispatchEvent(new Event('loadedmetadata')); }
    });
  }
}

const copy = { key: 'same-settings', result: { bytes: new ArrayBuffer(48), duration: 2 } };
const asPlayer = (media: MediaStub) => media as unknown as HTMLAudioElement;

test('media load failure releases its URL and identical settings can retry and resume', async context => {
  const created: string[] = [], revoked: string[] = [];
  context.mock.method(URL, 'createObjectURL', () => { const url = `blob:audio-${created.length}`; created.push(url); return url; });
  context.mock.method(URL, 'revokeObjectURL', (url: string) => revoked.push(url));
  const media = new MediaStub(); media.outcomes = ['error', 'ready'];
  const session = createAssetAudioPlayback(asPlayer(media));
  try {
    await assert.rejects(session.play(copy, 3, 3), /请重试/);
    assert.equal(media.src, ''); assert.deepEqual(revoked, [created[0]]); assert.equal(session.position(), undefined);
    await session.play(copy, 3, 3.5);
    assert.equal(media.loads, 2); assert.equal(media.currentTime, .5); assert.equal(session.position(), 3.5);
    session.pause(); assert.equal(isAssetAudioPreviewOwner(asPlayer(media)), false);
    await session.play(copy, 3, 4);
    assert.equal(media.loads, 2); assert.equal(session.position(), 4);
    session.seek(99); assert.equal(session.position(), 5);
  } finally { session.dispose(); }
  assert.deepEqual(revoked, created);
});

test('metadata timeout and rejected play both release resources and allow another attempt', async () => {
  const media = new MediaStub(); media.outcomes = ['pending', 'ready', 'ready'];
  const session = createAssetAudioPlayback(asPlayer(media), 5);
  try {
    await assert.rejects(session.play(copy, 0, 0), /请重试/);
    media.rejectPlay = true;
    await assert.rejects(session.play(copy, 0, 0), /play rejected/);
    assert.equal(media.src, ''); assert.equal(isAssetAudioPreviewOwner(asPlayer(media)), false);
    media.rejectPlay = false;
    await session.play(copy, 0, 2);
    assert.equal(media.loads, 3); assert.equal(media.currentTime, 0); assert.equal(media.paused, false);
  } finally { session.dispose(); }
});

test('reset cancels an outstanding load without destroying the next playback', async () => {
  const media = new MediaStub(); media.outcomes = ['pending', 'ready'];
  const session = createAssetAudioPlayback(asPlayer(media));
  const cancelled = assert.rejects(session.play(copy, 0, 0), { name: 'AbortError' });
  await session.play({ ...copy, key: 'new-settings' }, 1, 1);
  await cancelled;
  assert.equal(media.paused, false); assert.equal(session.position(), 1);
  session.dispose();
  assert.equal(media.src, ''); assert.equal(isAssetAudioPreviewOwner(asPlayer(media)), false);
  await assert.rejects(session.play(copy, 0, 0), { name: 'AbortError' });
});

test('disposing a loading session rejects it and late metadata cannot restore it', async () => {
  const media = new MediaStub(); media.outcomes = ['pending'];
  const session = createAssetAudioPlayback(asPlayer(media));
  const cancelled = assert.rejects(session.play(copy, 0, 0), { name: 'AbortError' });
  session.dispose();
  media.dispatchEvent(new Event('loadedmetadata'));
  await cancelled;
  assert.equal(session.position(), undefined); assert.equal(media.plays, 0); assert.equal(media.src, '');
});
