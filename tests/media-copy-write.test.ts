import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { writeAudioCopy } from '../src/desktop/asset-audio-copy';
import { writeImageCopy } from '../src/desktop/asset-image-copy';

test('both media writers reject relative names before creating any file', async () => {
  await assert.rejects(writeImageCopy('relative.png', Buffer.from('image')), /png/);
  await assert.rejects(writeAudioCopy('relative.wav', Buffer.from('audio')), /wav/);
});

test('PNG and WAV writers share non-overwriting concurrent publication and failed-write cleanup', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'vns-media-copy-review-'));
  const files: string[] = [];
  try {
    for (const [extension, write] of [['png', writeImageCopy], ['wav', writeAudioCopy]] as const) {
      const name = `copy.${extension}`, file = path.join(directory, name);
      files.push(file);
      const results = await Promise.allSettled([write(file, Buffer.from('first')), write(file, Buffer.from('second'))]);
      assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
      assert.match(String(results.find(result => result.status === 'rejected')?.reason), /同名文件/);
      const original = await fs.readFile(file);
      await assert.rejects(write(file, Buffer.from('replacement')), /同名文件/);
      assert.deepEqual(await fs.readFile(file), original);
      await assert.rejects(write(path.join(directory, 'missing', name), original), { code: 'ENOENT' });
    }
    assert.deepEqual((await fs.readdir(directory)).sort(), ['copy.png', 'copy.wav']);
  } finally {
    for (const file of files) await fs.unlink(file).catch(reason => { if (reason.code !== 'ENOENT') throw reason; });
    await fs.rmdir(directory);
  }
});
