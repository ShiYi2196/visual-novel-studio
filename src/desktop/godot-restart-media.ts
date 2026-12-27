import { createWriteStream, promises as fs } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import type { Asset, Project } from '../core/model';
import { isExtensionMediaPath } from '../core/extension-package';
import { externalAssetFile } from './network-asset-access';
import { projectFileToken } from './project-disk-revision';
import { localProjectAssetBatch, serveProjectAsset } from './project-asset-response';
import { contentType } from './asset-response';
import { checkMediaHeader } from './godot-media';

interface Copy {
  token: string;
  hash: string;
  size: number;
}

async function transferLocalMedia(source: FileHandle, size: number, asset: Asset, file: string, output: string,
  candidate: Copy | undefined, signal: AbortSignal) {
  const bytes = Buffer.allocUnsafe(Math.min(size, 1024 * 1024));
  async function digest(target?: FileHandle) {
    const hash = createHash('sha256');
    for (let offset = 0; offset < size;) {
      const length = Math.min(bytes.length, size - offset);
      let count = 0;
      while (count < length) {
        signal.throwIfAborted();
        const read = await source.read(bytes, count, length - count, offset + count);
        if (!read.bytesRead) throw new Error('读取时素材已变更，请重新试玩。');
        count += read.bytesRead;
      }
      if (!offset) checkMediaHeader(asset.path, asset.kind, contentType(bytes.subarray(0, 64), file), size);
      const chunk = bytes.subarray(0, length);
      hash.update(chunk);
      if (target) await target.writeFile(chunk, { signal });
      offset += length;
    }
    return hash.digest('hex');
  }
  let checked: string | undefined;
  if (candidate) {
    if (candidate.size === size) {
      checked = await digest();
      const info = await fs.lstat(output, { bigint: true }).catch(() => undefined);
      if (checked === candidate.hash && info?.isFile() && info.nlink === 1n && projectFileToken(info) === candidate.token) {
        return { copy: candidate, reused: true };
      }
    }
    await fs.rm(output, { force: true });
  }
  signal.throwIfAborted();
  const target = await fs.open(output, 'wx');
  try {
    if (checked && size === bytes.length) await target.writeFile(bytes, { signal });
    else checked = await digest(target);
  } finally { await target.close(); }
  const info = await fs.lstat(output, { bigint: true });
  if (!info.isFile() || info.nlink !== 1n || info.size !== BigInt(size)) throw new Error('试玩素材副本发生变化，请重新试玩。');
  return { copy: { token: projectFileToken(info), size, hash: checked }, reused: false };
}

export class GodotRestartMedia {
  private readonly copies = new Map<string, Copy>();
  private pending = new Map<string, Copy>();
  private resolveFile?: ReturnType<typeof localProjectAssetBatch>;
  reused = 0;
  reusedBytes = 0;
  shaderCache = false;

  constructor(readonly root: string, private readonly projectId: string, private readonly directory: string) {}

  private get folder() { return path.join(this.root, 'media'); }

  belongsTo(projectId: string, directory: string) {
    return this.projectId === projectId && this.directory === path.resolve(directory);
  }

  file(asset: Asset, extension: string) {
    const key = createHash('sha256').update(JSON.stringify([asset.id, asset.kind, asset.path])).digest('hex');
    return path.join(this.folder, key + '.' + extension);
  }

  async begin(previous?: GodotRestartMedia) {
    if (previous && previous.belongsTo(this.projectId, this.directory) && previous.root !== this.root
      && await fs.realpath(previous.root).catch(() => undefined) === previous.root) {
      this.shaderCache = await takeRendererCache(previous.root, this.root);
      if (previous.copies.size && await fs.realpath(previous.folder).catch(() => undefined) === previous.folder) {
        const files = await fs.readdir(previous.folder, { withFileTypes: true }).catch(() => undefined);
        if (files?.every(file => file.isFile() && previous.copies.has(file.name))
          && await fs.rename(previous.folder, this.folder).then(() => true, () => false)) {
          this.pending = new Map(previous.copies);
          return;
        }
      }
    }
    await fs.mkdir(this.folder);
  }

  async finish() {
    this.resolveFile = undefined;
    for (const name of this.pending.keys()) await fs.rm(path.join(this.folder, name), { force: true });
    this.pending.clear();
  }

  async prepare(asset: Asset, output: string, signal: AbortSignal) {
    if (path.dirname(output) !== this.folder) throw new Error('试玩素材不在隔离目录中。');
    const key = path.basename(output);
    this.resolveFile ??= localProjectAssetBatch(this.directory);
    const file = await this.resolveFile(asset, signal);
    const source = await fs.open(file, 'r');
    try {
      const stat = await source.stat({ bigint: true });
      const size = Number(stat.size);
      if (!stat.isFile() || !Number.isSafeInteger(size) || !size) throw new Error('文件不可用或媒体格式不符。');
      const { copy, reused } = await transferLocalMedia(source, size, asset, file, output, this.pending.get(key), signal);
      signal.throwIfAborted();
      if (projectFileToken(await source.stat({ bigint: true })) !== projectFileToken(stat)) throw new Error('读取时素材已变更，请重新试玩。');
      this.pending.delete(key);
      this.copies.set(key, copy);
      if (reused) {
        this.reused++;
        this.reusedBytes += size;
      }
      return copy.hash;
    } finally { await source.close(); }
  }
}

async function takeRendererCache(previous: string, root: string) {
  const folder = path.join('Godot', 'app_userdata');
  const source = path.join(previous, folder);
  if (await fs.realpath(source).catch(() => undefined) !== source) return false;
  const entries = await fs.readdir(source, { withFileTypes: true }).catch(() => []);
  if (entries.length !== 1 || !entries[0].isDirectory()) return false;
  const target = path.join(root, folder, entries[0].name);
  const origin = path.join(source, entries[0].name);
  if (await fs.realpath(origin).catch(() => undefined) !== origin) return false;
  let moved = false;
  for (const name of ['shader_cache', 'vulkan']) {
    const from = path.join(origin, name);
    if (await fs.realpath(from).catch(() => undefined) !== from) continue;
    try {
      const files = await fs.readdir(from, { withFileTypes: true, recursive: true });
      if (!files.length || files.some(entry => !entry.isDirectory() && !entry.isFile())) continue;
      await fs.mkdir(target, { recursive: true });
      await fs.rename(from, path.join(target, name));
      moved = true;
    } catch { continue; }
  }
  return moved;
}

async function mediaResponse(project: Project, directory: string, asset: Asset, signal: AbortSignal) {
  const response = await serveProjectAsset(project, directory, asset, asset.path, new Request('studio-asset://godot/media', { signal }), 512 * 1024);
  try {
    if (!response.ok) throw new Error('文件不可用，请重新关联或替换素材。');
    checkMediaHeader(asset.path, asset.kind, response.headers.get('content-type'), Number(response.headers.get('content-length')));
    if (!response.body) throw new Error('无法读取素材内容。');
    return response;
  } catch (error) {
    await response.body?.cancel();
    throw error;
  }
}

function mediaStream(response: Response) {
  return Readable.fromWeb(response.body as import('node:stream/web').ReadableStream<Uint8Array>);
}

async function copyResponse(response: Response, output: string, signal: AbortSignal, hash: boolean) {
  const source = mediaStream(response);
  const digest = hash ? createHash('sha256') : undefined;
  if (digest) source.on('data', chunk => digest.update(chunk));
  await pipeline(source, createWriteStream(output, { flags: 'wx' }), { signal });
  return digest?.digest('hex') ?? '';
}

export function localRestartAsset(asset: Asset) {
  return ['image', 'audio', 'font'].includes(asset.kind) && !externalAssetFile(asset) && !isExtensionMediaPath(asset.path);
}

export async function copyGodotMedia(project: Project, directory: string, asset: Asset, output: string, signal: AbortSignal, hash: boolean) {
  return copyResponse(await mediaResponse(project, directory, asset, signal), output, signal, hash);
}
