import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants, promises as fs } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import path from 'node:path';
import { z as schema } from 'zod';
import { checkResourceLinksAsync } from './asset-local-path';
import { networkShare } from './network-asset-access';

export type GodotVideoInfo = {
  width: number;
  height: number;
  duration: number;
  fps: number;
  frames: number[];
  audio?: { offset: number; size: number };
};

const maxDuration = 600;
const maxFps = 30;
const maxFrames = 18_000;
const maxFrameBytes = 12 * 1024 * 1024;
const maxAudioBytes = 32 * 1024 * 1024;
const maxFileBytes = 1024 * 1024 * 1024;
const jpegEnd = Buffer.from([0xff, 0xd9]);

function localPath(file: string) {
  return path.isAbsolute(file) && !file.includes('\0') && !networkShare(file);
}

async function findTool(name: 'ffmpeg' | 'ffprobe', signal?: AbortSignal) {
  signal?.throwIfAborted();
  const variable = 'VNS_' + name.toUpperCase();
  const configured = process.env[variable]?.trim();
  const program = process.platform === 'win32' ? name + '.exe' : name;
  const candidates = configured ? [configured] : (process.env.PATH ?? '').split(path.delimiter)
    .map(folder => folder.trim().replace(/^"(.*)"$/, '$1'))
    .filter(folder => path.isAbsolute(folder)).map(folder => path.join(folder, program));
  for (const candidate of candidates) {
    signal?.throwIfAborted();
    try {
      if (!localPath(candidate)) continue;
      await checkResourceLinksAsync(candidate, signal);
      const file = await fs.realpath(candidate);
      if (!localPath(file) || (process.platform === 'win32' && path.extname(file).toLowerCase() !== '.exe')) continue;
      if (!(await fs.stat(file)).isFile()) continue;
      await fs.access(file, constants.X_OK);
      signal?.throwIfAborted();
      return file;
    } catch {
      signal?.throwIfAborted();
    }
  }
  throw new Error('未找到可用的本机 ' + name + '。请用 ' + variable + ' 指定程序的本机绝对路径，或将其所在目录加入 PATH。');
}

type ToolJob = {
  source?: string;
  signal?: AbortSignal;
  timeout: number;
  failure: string;
  write?: (chunk: Buffer) => Promise<void>;
};

async function runTool(program: string, args: string[], job: ToolJob) {
  job.signal?.throwIfAborted();
  const input = job.source ? await fs.open(job.source, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)) : undefined;
  try {
    return await runProcess(program, args, job, input);
  } finally {
    await input?.close();
  }
}

async function runProcess(program: string, args: string[], job: ToolJob, input?: FileHandle) {
  job.signal?.throwIfAborted();
  const deadline = AbortSignal.timeout(job.timeout);
  const signal = job.signal ? AbortSignal.any([job.signal, deadline]) : deadline;
  const cwd = path.dirname(program);
  const child = spawn(program, ['-hide_banner', '-v', 'error', ...args], {
    cwd, env: { SystemRoot: process.env.SystemRoot, PATH: cwd }, windowsHide: true, shell: false,
    stdio: [input?.fd ?? 'ignore', 'pipe', 'ignore'], signal, killSignal: 'SIGKILL',
  });
  let failed = false;
  child.on('error', () => { failed = true; });
  const closed = new Promise<number | null>(resolve => child.once('close', resolve));
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for await (const chunk of child.stdout!) {
      signal.throwIfAborted();
      if (job.write) await job.write(chunk);
      else {
        size += chunk.length;
        if (size > 512 * 1024) throw new Error('视频工具返回的信息过大。');
        chunks.push(chunk);
      }
    }
    const code = await closed;
    signal.throwIfAborted();
    if (failed || code !== 0) throw new Error(job.failure);
    return Buffer.concat(chunks);
  } catch (error) {
    if (child.exitCode === null && child.signalCode === null && !child.killed) child.kill('SIGKILL');
    await closed;
    job.signal?.throwIfAborted();
    if (deadline.aborted) throw new Error(path.basename(program) + ' 处理视频超时。');
    throw error;
  }
}

export async function checkGodotVideoTools(signal?: AbortSignal): Promise<void> {
  const ffmpeg = await findTool('ffmpeg', signal);
  const ffprobe = await findTool('ffprobe', signal);
  for (const [name, program] of [['ffmpeg', ffmpeg], ['ffprobe', ffprobe]]) {
    const version = await runTool(program, ['-version'], { signal, timeout: 10_000, failure: '无法启动 ' + name + '。' });
    if (!version.toString().startsWith(name + ' version ')) throw new Error('请检查 VNS_' + name.toUpperCase() + ' 是否指向 ' + name + '。');
    const protocols = await runTool(program, ['-protocols'], { signal, timeout: 10_000, failure: '无法查询 ' + name + ' 的输入协议。' });
    if (!/^\s*fd\s*$/m.test(protocols.toString().split('Output:')[0])) {
      throw new Error('请安装支持本机文件描述符输入（fd）的新版 ' + name + '。');
    }
  }
  const encoders = await runTool(ffmpeg, ['-encoders'], { signal, timeout: 10_000, failure: '无法查询 FFmpeg 编码器，请检查 VNS_FFMPEG。' });
  const listing = encoders.toString();
  if (!/^\s*V\S+\s+mjpeg\s/m.test(listing) || !/^\s*A\S+\s+libvorbis\s/m.test(listing)) {
    throw new Error('请安装包含 MJPEG 和 libvorbis 编码器的 FFmpeg。');
  }
}

function inputOptions(source: string) {
  const options = ['-protocol_whitelist', 'fd', '-max_pixels', String(2048 * 1280), '-threads', '2'];
  switch (path.extname(source).toLowerCase()) {
    case '.mp4': return [...options, '-f', 'mov', '-enable_drefs', '0', '-use_absolute_path', '0', '-i', 'fd:'];
    case '.webm': return [...options, '-f', 'matroska', '-i', 'fd:'];
    case '.ogv': return [...options, '-f', 'ogg', '-i', 'fd:'];
    default: throw new Error('视频素材只支持 MP4、WebM 和 OGV。');
  }
}

const probeSchema = schema.object({
  format: schema.object({ duration: schema.coerce.number().optional() }),
  streams: schema.array(schema.object({
    codec_type: schema.string().optional(),
    width: schema.number().int().optional(),
    height: schema.number().int().optional(),
    duration: schema.coerce.number().optional(),
    avg_frame_rate: schema.string().optional(),
    r_frame_rate: schema.string().optional(),
    disposition: schema.object({ attached_pic: schema.number() }).optional(),
  })),
});

function checkDimensions(width: number, height: number) {
  if (Math.min(width, height) <= 0 || Math.max(width, height) > 1920 || Math.min(width, height) > 1080) {
    throw new Error('视频尺寸无效或超过 1920×1080（竖屏 1080×1920）。');
  }
}

function frameRate(value?: string) {
  if (!value || !/^\d+\/\d+$/.test(value)) return;
  const [numerator, denominator] = value.split('/').map(Number);
  if (Number.isSafeInteger(numerator) && Number.isSafeInteger(denominator) && numerator > 0 && denominator > 0) {
    return Math.min(maxFps, numerator / denominator);
  }
}

async function probeVideo(program: string, source: string, input: string[], signal: AbortSignal) {
  const entries = 'format=duration:stream=codec_type,width,height,duration,avg_frame_rate,r_frame_rate:stream_disposition=attached_pic';
  const data = await runTool(program, ['-show_entries', entries, '-of', 'json', ...input], {
    source, signal, timeout: 30_000, failure: 'ffprobe 无法读取视频，请检查文件格式与完整性，长边不能超过 1920，短边不能超过 1080。',
  });
  let parsed: unknown;
  try { parsed = JSON.parse(data.toString()); }
  catch { throw new Error('ffprobe 返回的视频信息无效。'); }
  const result = probeSchema.safeParse(parsed);
  if (!result.success) throw new Error('无法解析视频的画面和时长信息。');
  const { format, streams } = result.data;
  const video = streams.find(stream => stream.codec_type === 'video' && !stream.disposition?.attached_pic);
  if (!video) throw new Error('视频素材没有可播放的画面轨道。');
  checkDimensions(video.width ?? 0, video.height ?? 0);
  const audio = streams.find(stream => stream.codec_type === 'audio');
  const duration = Math.max(format.duration ?? 0, video.duration ?? 0, audio?.duration ?? 0);
  if (duration <= 0 || duration > maxDuration) throw new Error('视频时长无效或超过 600 秒。');
  const fps = frameRate(video.avg_frame_rate) ?? frameRate(video.r_frame_rate) ?? maxFps;
  return { duration, fps, hasAudio: !!audio };
}

function jpegHeader(data: Buffer) {
  if (data.length < 2) return;
  if (data.readUInt16BE(0) !== 0xffd8) throw new Error('视频帧缺少 JPEG 起始标记。');
  let width = 0, height = 0;
  let offset = 2;
  while (offset + 4 <= data.length) {
    const marker = data.readUInt16BE(offset);
    const length = data.readUInt16BE(offset + 2);
    if (data[offset] !== 0xff || length < 2) throw new Error('视频帧的 JPEG 段头无效。');
    const end = offset + 2 + length;
    if (end > data.length) return;
    if (marker === 0xffc0 && length >= 8) {
      height = data.readUInt16BE(offset + 5);
      width = data.readUInt16BE(offset + 7);
    }
    if (marker === 0xffda) {
      checkDimensions(width, height);
      return { width, height, scan: end };
    }
    offset = end;
  }
}

type Conversion = {
  source: string;
  program: string;
  signal: AbortSignal;
  target: FileHandle;
  input: string[];
};

async function encodeFrames(job: Conversion, duration: number, fps: number): Promise<GodotVideoInfo> {
  const frames: number[] = [];
  const buffer = Buffer.allocUnsafe(maxFrameBytes);
  let pending = 0, frameOffset = 0;
  let width = 0, height = 0;
  const filter = 'fps=fps=' + fps + ':start_time=0:eof_action=pass';
  const args = [...job.input, '-map', '0:V:0', '-an', '-vf', filter, '-fps_mode', 'passthrough',
    '-frames:v', String(maxFrames + 1), '-c:v', 'mjpeg', '-threads:v', '2', '-q:v', '4', '-f', 'mjpeg', 'pipe:1'];
  await runTool(job.program, args, {
    source: job.source, signal: job.signal, timeout: 600_000,
    failure: 'FFmpeg 转换画面失败，请检查视频是否完整且支持 MJPEG 编码。',
    async write(chunk) {
      if (frameOffset + pending + chunk.length > maxFileBytes) throw new Error('转换后的视频超过 1 GiB。');
      let consumed = 0;
      while (consumed < chunk.length) {
        if (pending >= maxFrameBytes) throw new Error('单帧 JPEG 超过 12 MiB。');
        const copied = chunk.copy(buffer, pending, consumed);
        const available = pending + copied;
        let cursor = 0;
        while (cursor < available) {
          const image = buffer.subarray(cursor, available);
          const header = jpegHeader(image);
          if (!header) break;
          const end = image.indexOf(jpegEnd, Math.max(header.scan, pending - cursor - 1));
          if (end < 0) break;
          if (frames.length && (header.width !== width || header.height !== height)) throw new Error('视频中途改变了画面尺寸。');
          if (frames.length / 2 >= maxFrames || frames.length / 2 >= maxDuration * fps) {
            throw new Error('转换后的视频超过 18000 帧或 600 秒。');
          }
          width = header.width;
          height = header.height;
          const size = end + jpegEnd.length;
          frames.push(frameOffset, size);
          frameOffset += size;
          cursor += size;
        }
        if (cursor) buffer.copyWithin(0, cursor, available);
        pending = available - cursor;
        consumed += copied;
      }
      await job.target.writeFile(chunk);
    },
  });
  if (!frames.length || pending) throw new Error('没有解码出完整的 JPEG 视频帧。');
  return { width, height, duration, fps, frames };
}

async function encodeAudio(job: Conversion, duration: number) {
  const { size: offset } = await job.target.stat();
  let size = 0;
  const prefix = Buffer.alloc(35);
  const args = [...job.input, '-map', '0:a:0', '-vn', '-af', 'aresample=48000:async=1:first_pts=0,apad',
    '-t', duration.toFixed(6), '-ac', '2', '-c:a', 'libvorbis', '-q:a', '4', '-f', 'ogg', 'pipe:1'];
  await runTool(job.program, args, {
    source: job.source, signal: job.signal, timeout: 120_000,
    failure: 'FFmpeg 转换音轨失败，请检查音轨是否完整且支持 libvorbis 编码。',
    async write(chunk) {
      if (size + chunk.length > maxAudioBytes) throw new Error('转换后的 Vorbis 音轨超过 32 MiB。');
      if (offset + size + chunk.length > maxFileBytes) throw new Error('转换后的视频和音轨合计超过 1 GiB。');
      if (size < prefix.length) chunk.copy(prefix, size);
      await job.target.writeFile(chunk);
      size += chunk.length;
    },
  });
  if (prefix.toString('latin1', 0, 4) !== 'OggS' || prefix[28] !== 1 || prefix.toString('latin1', 29) !== 'vorbis') {
    throw new Error('未生成有效的 Ogg Vorbis 音轨。');
  }
  return { offset, size };
}

export async function prepareGodotVideo(source: string, output: string, signal: AbortSignal): Promise<GodotVideoInfo> {
  signal.throwIfAborted();
  if (!localPath(source) || !localPath(output) || path.extname(output).toLowerCase() !== '.vnv'
      || path.dirname(path.resolve(source)) !== path.dirname(path.resolve(output))) {
    throw new Error('请使用本机会话目录内的视频文件和同目录的 .vnv 绝对路径。');
  }
  const input = inputOptions(source);
  await checkResourceLinksAsync(source, signal);
  const original = await fs.lstat(source);
  if (!original.isFile() || !original.size) throw new Error('视频素材必须是非空的本机普通文件。');
  const program = await findTool('ffmpeg', signal);
  const probe = await findTool('ffprobe', signal);
  const { duration, fps, hasAudio } = await probeVideo(probe, source, input, signal);
  signal.throwIfAborted();
  const staging = path.join(path.dirname(output), '.vns-video-' + randomUUID() + '.tmp');
  const target = await fs.open(staging, 'wx');
  try {
    let video: GodotVideoInfo;
    try {
      const args = ['-nostdin', '-xerror', '-copyts', '-start_at_zero', '-filter_threads', '2', ...input, '-map_metadata', '-1', '-map_chapters', '-1'];
      const job = { source, program, signal, target, input: args };
      video = await encodeFrames(job, duration, fps);
      if (hasAudio) video.audio = await encodeAudio(job, duration);
    } finally {
      await target.close();
    }
    signal.throwIfAborted();
    try { await fs.link(staging, output); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error('已存在同名视频文件，无法覆盖。');
      throw error;
    }
    return video;
  } finally {
    await fs.unlink(staging);
  }
}
