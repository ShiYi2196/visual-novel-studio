import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { audioEditSampleRate, changeAudioEdits, checkAudioSamples, initialAudioEdits, renderAudioCopy, type AudioEdits } from '../src/core/asset-audio-edit';
import { audioCopyBytes, audioCopyName, writeAudioCopy } from '../src/desktop/asset-audio-copy';
import { desktopInvokeRoles } from '../src/desktop/desktop-ipc-policy';
import { isAssetAudioPreviewOwner, ownAssetAudioPreview, releaseAssetAudioPreview, stopAssetAudioPreview } from '../src/renderer/asset-audio-preview-owner';

const rate = audioEditSampleRate;
const samples = (result: ReturnType<typeof renderAudioCopy>) => Array.from(new Int16Array(result.bytes, 44));
const render = (values: number[][], patch: Partial<AudioEdits> = {}) => renderAudioCopy(values.map(channel => new Float32Array(channel)), rate, { ...initialAudioEdits(values[0].length / rate), ...patch });

test('audio crop uses source samples, interleaves stereo and does not mutate originals', () => {
  const left = new Float32Array([0, .25, .5, -.5, -.25]), right = new Float32Array([.5, -.25, -.5, .25, 0]);
  const before = [left.slice(), right.slice()];
  const result = renderAudioCopy([left, right], rate, { ...initialAudioEdits(5 / rate), start: 1 / rate, end: 4 / rate });
  assert.deepEqual(samples(result), [8192, -8192, 16384, -16384, -16384, 8192]);
  assert.equal(result.frames, 3); assert.equal(result.channels, 2); assert.equal(result.duration, 3 / rate);
  assert.deepEqual([left, right], before);
  const bytes = audioCopyBytes(new Uint8Array(result.bytes));
  assert.equal(bytes.toString('ascii', 0, 4), 'RIFF'); assert.equal(bytes.readUInt32LE(24), 48000); assert.equal(bytes.readUInt16LE(34), 16);
});

test('audio gain is in decibels and reports clipping without integer wraparound', () => {
  const result = render([[.25, -.25]], { gainDb: 20 * Math.log10(2) });
  assert.deepEqual(samples(result), [16384, -16384]); assert.equal(result.clipped, 0);
  const clipped = render([[.75, -.75]], { gainDb: 12 });
  assert.deepEqual(samples(clipped), [32767, -32768]); assert.equal(clipped.clipped, 2); assert.ok(clipped.peak > 1);
});

test('crop-relative fades reach silence at both ends and overlapping fades remain finite', () => {
  const result = render([[1, 1, 1, 1, 1, 1]], { start: 1 / rate, end: 5 / rate, fadeIn: 2 / rate, fadeOut: 2 / rate });
  assert.deepEqual(samples(result), [0, 16384, 16384, 0]);
  assert.deepEqual(samples(render([[1, 1, 1]], { fadeIn: 3 / rate, fadeOut: 3 / rate })), [0, 3641, 0]);
});

test('peak normalization measures the retained selection, then applies deliberate gain', () => {
  const result = render([[1, .25, -.5]], { start: 1 / rate, normalize: true });
  assert.ok(Math.abs(result.peak - 10 ** (-1 / 20)) < 1e-10);
  const louder = render([[.5]], { normalize: true, gainDb: 1 });
  assert.ok(Math.abs(louder.peak - 1) < 1e-10);
  assert.deepEqual(samples(render([[0, 0]], { normalize: true })), [0, 0]);
});

test('mono mixes channels without boosting and preserves real phase cancellation', () => {
  assert.deepEqual(samples(render([[.5, -.5], [0, 0]], { mono: true })), [8192, -8192]);
  const cancelled = render([[.5, -.5], [-.5, .5]], { mono: true, normalize: true });
  assert.equal(cancelled.channels, 1); assert.equal(cancelled.peak, 0); assert.deepEqual(samples(cancelled), [0, 0]);
});

test('range edits clamp crossing handles, trim fades and reject nonfinite draft input', () => {
  const original = { ...initialAudioEdits(4), start: 1, end: 3, fadeIn: 1, fadeOut: 1 };
  assert.equal(changeAudioEdits(original, { gainDb: NaN }, 4), original);
  const shortened = changeAudioEdits(original, { start: 8, gainDb: 100 }, 4);
  assert.equal(shortened.end, 3); assert.equal(shortened.start, 2.999); assert.equal(shortened.gainDb, 24);
  assert.ok(shortened.fadeIn <= .0011 && shortened.fadeOut <= .0011);
  const tiny = changeAudioEdits(initialAudioEdits(1 / rate), { end: 0 }, 1 / rate);
  assert.equal(tiny.end, 1 / rate);
});

test('invalid source, nonfinite or incomplete parameters and sub-sample selections are rejected', () => {
  for (const channels of [[], [new Float32Array()], [new Float32Array([NaN])], [new Float32Array(2), new Float32Array(1)]]) assert.throws(() => checkAudioSamples(channels, rate));
  assert.throws(() => checkAudioSamples([new Float32Array(2)], 44100));
  for (const patch of [{ start: -1 }, { end: Infinity }, { fadeIn: -1 }, { gainDb: undefined }, { normalize: 'yes' }, { end: .1 / rate }]) assert.throws(() => render([[0, .5]], patch as Partial<AudioEdits>));
});

test('audio file boundary validates complete PCM headers and copies caller bytes', () => {
  const original = new Uint8Array(render([[.5, -.5]]).bytes), accepted = audioCopyBytes(original);
  original[45] = 0; assert.notDeepEqual(accepted, Buffer.from(original));
  for (const offset of [0, 4, 8, 12, 16, 20, 22, 24, 28, 32, 34, 36, 40]) {
    const invalid = Buffer.from(accepted); invalid[offset] ^= 255;
    assert.throws(() => audioCopyBytes(invalid), /WAV/);
  }
  assert.throws(() => audioCopyBytes(accepted.subarray(0, accepted.length - 1)), /WAV/);
  assert.throws(() => audioCopyBytes(Array.from(accepted)), /WAV/);
  assert.equal(audioCopyName('C:\\folder\\旁白.ogg'), '旁白-剪辑.wav');
  assert.deepEqual(desktopInvokeRoles['studio:audio-copy'], ['editor', 'content']);
});

test('concurrent audio saves create exactly one new file, never replace it, and remove staging files', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'vns-audio-copy-')), file = path.join(directory, '剪辑.wav');
  const bytes = audioCopyBytes(new Uint8Array(render([[.25, -.25]]).bytes));
  try {
    await assert.rejects(writeAudioCopy(path.join(directory, 'bad.rpy'), bytes), /\.wav/);
    const results = await Promise.allSettled([writeAudioCopy(file, bytes), writeAudioCopy(file, bytes)]);
    assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
    assert.match(String(results.find(result => result.status === 'rejected')?.reason), /同名文件/);
    assert.deepEqual(await fs.readFile(file), bytes); assert.deepEqual(await fs.readdir(directory), ['剪辑.wav']);
  } finally { await fs.rm(file, { force: true }); await fs.rmdir(directory); }
});

test('resource audio playback ownership stops prior audio and late cleanup does not stop a newer owner', () => {
  const make = () => ({ pauses: 0, currentTime: 2, readyState: 1, pause() { this.pauses++; } });
  const first = make(), second = make();
  ownAssetAudioPreview(first as unknown as HTMLAudioElement); ownAssetAudioPreview(second as unknown as HTMLAudioElement);
  assert.equal(first.pauses, 1); assert.equal(first.currentTime, 0);
  releaseAssetAudioPreview(first as unknown as HTMLAudioElement); assert.equal(isAssetAudioPreviewOwner(second as unknown as HTMLAudioElement), true);
  stopAssetAudioPreview(); assert.equal(second.pauses, 1); assert.equal(second.currentTime, 0);
});
