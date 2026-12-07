import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTimedGif, timedGifFrame, timedGifFrames, type TimedGif } from '../src/core/timed-gif';
import { signalGif, signalColors } from '../scripts/lib/timed-gif-fixture';
import { assetKindForFile } from '../src/desktop/project-store';
import { parseAssetImportOptions } from '../src/desktop/asset-import';
import { gameAssetPolicy } from '../src/core/game-asset-policy';

test('GIF uses authored nonuniform delays, exact boundaries, finite repeats and reverse seeks', () => {
  const gif = parseTimedGif(signalGif);
  assert.deepEqual([gif.width, gif.height, gif.ends, gif.plays], [16, 16, [300, 1000, 1500], 2]);
  assert.deepEqual([0, .299999, .3, .999999, 1, 1.5, 1.8, 3, 177, .55, -.02].map(time => timedGifFrame(gif, time)), [0, 0, 1, 1, 2, 0, 1, 2, 2, 1, 0]);
  const frames = Array.from(timedGifFrames(gif), pixels => pixels.slice());
  for (const [index, pixels] of frames.entries()) {
    assert.deepEqual([...pixels.subarray(0, 4)], [255, 255, 255, 255]);
    assert.deepEqual([...pixels.subarray(544, 548)], [...signalColors[index], 255]);
  }
  const infinite = Buffer.from(signalGif); const extension = infinite.indexOf('NETSCAPE2.0'); infinite.writeUInt16LE(0, extension + 13);
  assert.equal(timedGifFrame(parseTimedGif(infinite), 45), 0);
  const once = Buffer.concat([signalGif.subarray(0, extension - 3), signalGif.subarray(extension + 16)]);
  assert.equal(timedGifFrame(parseTimedGif(once), 1.5), 2);
  const fast = Buffer.from(signalGif); fast.writeUInt16LE(1, fast.indexOf(Buffer.from([0x21, 0xf9])) + 4);
  assert.equal(parseTimedGif(fast).ends[0], 10);
});

test('GIF partial frames compose on the logical canvas, with restore previous/background and transparency', () => {
  const palette = new Uint8Array([0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255]);
  const patch = (left: number, color: number, disposal: number): TimedGif['patches'][number] => ({ left, top: 0, width: 1, height: 1, disposal, transparent: 0, palette, interlaced: false, minimum: 2, data: new Uint8Array([0x44 + color * 8, 1]) });
  const gif: TimedGif = { width: 2, height: 1, ends: [10, 20, 30, 40, 50], plays: 1, patches: [patch(0, 1, 1), patch(1, 2, 3), patch(0, 0, 1), patch(0, 3, 2), patch(1, 2, 1)] };
  const none = [0, 0, 0, 0], red = [255, 0, 0, 255], green = [0, 255, 0, 255], blue = [0, 0, 255, 255];
  assert.deepEqual(Array.from(timedGifFrames(gif), pixels => [...pixels]), [[red, none], [red, green], [red, none], [blue, none], [none, green]].map(pair => pair.flat()));
});

test('GIF import and generated paths stay within the normal media policy, malformed and oversized GIFs fail explicitly', () => {
  assert.equal(assetKindForFile('signal.GIF'), 'image'); assert.deepEqual(parseAssetImportOptions({ extensions: ['GIF'] }).extensions, ['gif']);
  assert.throws(() => parseAssetImportOptions({ extensions: ['image.gif'] }));
  assert.ok(gameAssetPolicy('vns-timed-images/index.json', ['untrusted.json']).problem);
  assert.throws(() => parseTimedGif(signalGif.subarray(0, 75)), /GIF/);
  const huge = Buffer.from(signalGif); huge.writeUInt32LE(0xffffffff, 6);
  assert.throws(() => parseTimedGif(huge), /尺寸/);
  const broken = parseTimedGif(signalGif); broken.patches[0].data = new Uint8Array([255, 255]);
  assert.throws(() => [...timedGifFrames(broken)], /GIF/);
});
