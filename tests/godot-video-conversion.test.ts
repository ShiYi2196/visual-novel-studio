import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { checkGodotVideoTools, prepareGodotVideo, type GodotVideoInfo } from '../src/desktop/godot-video';
import { GodotVideoCache } from '../src/desktop/godot-video-cache';

test('视频缓存按最近使用顺序淘汰，限制大小、隔离作品和取消请求，停止后可释放', async context => {
  const { directory, output, signal } = await session(context);
  const cache = new GodotVideoCache(40);
  const video = { width: 1, height: 1, duration: 1, fps: 1, frames: [0, 4] };
  const save = async (key: string, data: string) => {
    await fs.writeFile(output, data);
    await cache.remember(key, output, video, signal);
    await fs.unlink(output);
  };
  const read = async (key: string) => {
    const metadata = await cache.restore(key, output, signal);
    if (!metadata) return;
    assert.deepEqual(metadata.frames, [0, 4]);
    metadata.frames[0] = 123;
    const result = await fs.readFile(output, 'utf8');
    await fs.unlink(output);
    return result;
  };
  cache.select('first', directory);
  await save('blue', 'blue');
  await save('aqua', 'aqua');
  assert.equal(await read('blue'), 'blue');
  await save('pink', 'pink');
  assert.equal(await read('aqua'), undefined);
  await save('large', 'oversize'.repeat(32));
  assert.equal(await read('large'), undefined);
  await assert.rejects(cache.restore('blue', output, AbortSignal.abort()), { name: 'AbortError' });
  assert.equal(await read('blue'), 'blue');
  await fs.writeFile(output, '原始内容');
  await assert.rejects(cache.restore('pink', output, signal), { code: 'EEXIST' });
  assert.equal(await fs.readFile(output, 'utf8'), '原始内容');
  cache.select('second', directory);
  assert.equal(await read('blue'), undefined);
  await save('blue', 'blue');
  cache.select('second', path.join(directory, 'elsewhere'));
  assert.equal(await read('blue'), undefined);
  await save('pink', 'pink');
  cache.clear();
  assert.equal(await read('pink'), undefined);
});

async function session(context: TestContext) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'vns-godot-video-'));
  context.after(() => fs.rm(directory, { recursive: true, force: true, maxRetries: 3 }));
  return { directory, output: path.join(directory, 'media-0.vnv'), signal: context.signal };
}

function ffmpeg(directory: string, args: string[], input?: Buffer) {
  const program = process.env.VNS_FFMPEG?.trim() || 'ffmpeg';
  return execFileSync(program, ['-nostdin', '-hide_banner', '-v', 'error', '-n', '-filter_threads', '1', ...args],
    { cwd: directory, windowsHide: true, timeout: 30_000, input, stdio: ['pipe', 'pipe', 'pipe'] });
}

function readFrames(video: GodotVideoInfo, bytes: Buffer) {
  assert.ok(video.frames.length > 0 && video.frames.length % 2 === 0);
  const images: Buffer[] = [];
  let end = 0;
  for (let index = 0; index < video.frames.length; index += 2) {
    const offset = video.frames[index], size = video.frames[index + 1];
    assert.ok(Number.isSafeInteger(offset) && offset >= end);
    assert.ok(Number.isSafeInteger(size) && size > 4 && size <= 12 * 1024 * 1024);
    end = offset + size;
    assert.ok(end <= bytes.length);
    assert.equal(bytes.readUInt16BE(offset), 0xffd8);
    assert.equal(bytes.readUInt16BE(end - 2), 0xffd9);
    images.push(bytes.subarray(offset, end));
  }
  if (video.audio) {
    assert.ok(video.audio.offset >= end && video.audio.size > 0);
    assert.equal(video.audio.offset + video.audio.size, bytes.length);
  } else assert.equal(end, bytes.length);
  return images;
}

function peak(pcm: Buffer, from: number, until: number) {
  let maximum = 0;
  for (let sample = Math.round(from * 8000); sample < Math.round(until * 8000); sample++) {
    maximum = Math.max(maximum, Math.abs(pcm.readInt16LE(sample * 2)));
  }
  return maximum;
}

test('MP4 转换后按索引能读到红蓝两段画面，Vorbis 保留延迟起音和片尾静音', async context => {
  const { directory, output, signal } = await session(context);
  await checkGodotVideoTools(signal);
  const source = path.join(directory, '-色块 & 音轨.mp4');
  ffmpeg(directory, ['-f', 'lavfi', '-i', 'color=c=red:s=96x64:r=8:d=0.5',
    '-f', 'lavfi', '-i', 'color=c=blue:s=96x64:r=8:d=0.5',
    '-itsoffset', '0.25', '-f', 'lavfi', '-i', 'sine=frequency=880:sample_rate=48000:duration=0.5',
    '-filter_complex', '[0:v][1:v]concat=n=2:v=1:a=0,fps=8[picture]', '-map', '[picture]', '-map', '2:a',
    '-c:v', 'mpeg4', '-c:a', 'aac', source]);
  const original = await fs.readFile(source);
  const video = await prepareGodotVideo(source, output, signal);
  assert.deepEqual([video.width, video.height, video.fps, video.duration], [96, 64, 8, 1]);
  const bytes = await fs.readFile(output);
  const images = readFrames(video, bytes);
  assert.equal(images.length, 8);
  const pixels = ffmpeg(directory, ['-protocol_whitelist', 'pipe', '-f', 'mjpeg', '-i', 'pipe:0',
    '-vf', 'scale=1:1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1'], Buffer.concat(images));
  assert.equal(pixels.length, 8 * 3);
  for (let frame = 0; frame < images.length; frame++) {
    const red = pixels[frame * 3], blue = pixels[frame * 3 + 2];
    assert.ok(frame < 4 ? red > 200 && blue < 40 : blue > 200 && red < 40);
  }
  assert.ok(video.audio);
  const audio = bytes.subarray(video.audio.offset, video.audio.offset + video.audio.size);
  assert.equal(audio.toString('latin1', 0, 4), 'OggS');
  assert.equal(audio.toString('latin1', 29, 35), 'vorbis');
  const pcm = ffmpeg(directory, ['-protocol_whitelist', 'pipe', '-f', 'ogg', '-i', 'pipe:0',
    '-ac', '1', '-ar', '8000', '-f', 's16le', 'pipe:1'], audio);
  assert.ok(Math.abs(pcm.length / 16000 - video.duration) < 0.03);
  assert.ok(peak(pcm, 0.04, 0.15) < 100);
  assert.ok(peak(pcm, 0.35, 0.55) > 800);
  assert.ok(peak(pcm, 0.85, 0.95) < 100);
  assert.deepEqual(await fs.readFile(source), original);
  assert.deepEqual((await fs.readdir(directory)).sort(), [path.basename(source), path.basename(output)].sort());
});

test('竖屏无声 WebM 限制在 30 fps，并发转换只发布一份且保留同名文件', async context => {
  const { directory, output, signal } = await session(context);
  const source = path.join(directory, 'portrait.webm');
  ffmpeg(directory, ['-f', 'lavfi', '-i', 'color=c=green:s=64x128:r=60:d=0.5',
    '-an', '-c:v', 'libvpx', '-deadline', 'realtime', source]);
  const results = await Promise.allSettled([prepareGodotVideo(source, output, signal), prepareGodotVideo(source, output, signal)]);
  const success = results.find(result => result.status === 'fulfilled');
  const failure = results.find(result => result.status === 'rejected');
  assert.ok(success && failure);
  assert.match(String(failure.reason), /同名/);
  const video = success.value;
  assert.deepEqual([video.width, video.height, video.fps, video.audio], [64, 128, 30, undefined]);
  const bytes = await fs.readFile(output);
  assert.equal(readFrames(video, bytes).length, 15);
  await assert.rejects(prepareGodotVideo(source, output, signal), /同名/);
  assert.deepEqual(await fs.readFile(output), bytes);
  assert.deepEqual((await fs.readdir(directory)).sort(), ['media-0.vnv', 'portrait.webm']);
});

test('OGV 素材只生成单个带帧索引的派生文件', async context => {
  const { directory, output, signal } = await session(context);
  const source = path.join(directory, 'movie.ogv');
  ffmpeg(directory, ['-f', 'lavfi', '-i', 'color=c=yellow:s=160x96:r=10:d=0.4', '-an', '-c:v', 'libtheora', source]);
  const video = await prepareGodotVideo(source, output, signal);
  assert.deepEqual([video.width, video.height, video.audio], [160, 96, undefined]);
  readFrames(video, await fs.readFile(output));
  assert.deepEqual((await fs.readdir(directory)).sort(), ['media-0.vnv', 'movie.ogv']);
});

test('首次写入后取消会清理临时文件、保留原件和无关文件，并允许立即重试', async context => {
  const { directory, output, signal } = await session(context);
  const source = path.join(directory, 'retry.mp4');
  const unrelated = path.join(directory, '.vns-video-other.tmp');
  await fs.writeFile(unrelated, '保留', { flag: 'wx' });
  ffmpeg(directory, ['-f', 'lavfi', '-i', 'color=c=teal:s=160x90:r=12:d=1', '-an', '-c:v', 'mpeg4', source]);
  const original = await fs.readFile(source);
  const controller = new AbortController();
  const reason = new Error('停止准备');
  const open = fs.open;
  const intercepted = context.mock.method(fs, 'open', async (...args: Parameters<typeof fs.open>) => {
    const handle = await open(...args);
    if (args[1] === 'wx' && path.dirname(String(args[0])) === directory) {
      const writeFile = handle.writeFile.bind(handle);
      context.mock.method(handle, 'writeFile', async (...params: Parameters<typeof writeFile>) => {
        await writeFile(...params);
        controller.abort(reason);
      });
    }
    return handle;
  });
  await assert.rejects(prepareGodotVideo(source, output, controller.signal), error => error === reason);
  intercepted.mock.restore();
  assert.deepEqual((await fs.readdir(directory)).sort(), ['.vns-video-other.tmp', 'retry.mp4']);
  assert.equal(await fs.readFile(unrelated, 'utf8'), '保留');
  assert.deepEqual(await fs.readFile(source), original);
  const retried = await prepareGodotVideo(source, output, signal);
  assert.equal(readFrames(retried, await fs.readFile(output)).length, 12);
});

test('拒绝超宽、超时视频及伪装成视频的播放列表，失败时保留所有输入', async context => {
  const { directory, output, signal } = await session(context);
  const wide = path.join(directory, 'wide.mp4'), long = path.join(directory, 'long.mp4');
  const playlist = path.join(directory, 'list.webm');
  ffmpeg(directory, ['-f', 'lavfi', '-i', 'color=c=black:s=1922x32:r=1:d=1', '-c:v', 'mpeg4', wide]);
  ffmpeg(directory, ['-f', 'lavfi', '-i', 'color=c=black:s=32x32:r=1:d=601', '-c:v', 'mpeg4', long]);
  await fs.writeFile(playlist, "ffconcat version 1.0\nfile 'wide.mp4'\n", { flag: 'wx' });
  await assert.rejects(prepareGodotVideo(wide, output, signal), /1920×1080/);
  await assert.rejects(prepareGodotVideo(long, output, signal), /600 秒/);
  await assert.rejects(prepareGodotVideo(playlist, output, signal), /无法读取视频/);
  assert.deepEqual((await fs.readdir(directory)).sort(), ['list.webm', 'long.mp4', 'wide.mp4']);
});

test('预检拒绝远程和相对工具路径，提前取消保留调用方的取消原因', async context => {
  const { directory, output, signal } = await session(context);
  const previous = process.env.VNS_FFMPEG;
  try {
    for (const invalid of ['https://example.invalid/ffmpeg', '//example.invalid/share/ffmpeg.exe', './ffmpeg']) {
      process.env.VNS_FFMPEG = invalid;
      await assert.rejects(checkGodotVideoTools(), /VNS_FFMPEG/);
    }
  } finally {
    if (previous === undefined) delete process.env.VNS_FFMPEG;
    else process.env.VNS_FFMPEG = previous;
  }
  const source = path.join(directory, 'movie.mp4');
  const reason = new Error('取消会话');
  const cancelled = AbortSignal.abort(reason);
  await assert.rejects(checkGodotVideoTools(cancelled), error => error === reason);
  await assert.rejects(prepareGodotVideo(source, output, cancelled), error => error === reason);
  await assert.rejects(prepareGodotVideo(source, path.join(directory, 'other', 'media.vnv'), signal), /同目录/);
  await assert.rejects(prepareGodotVideo(path.join(directory, 'list.m3u8'), output, signal), /MP4、WebM 和 OGV/);
  assert.deepEqual(await fs.readdir(directory), []);
});
