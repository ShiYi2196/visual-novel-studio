import { createHash, randomUUID } from 'node:crypto';
import { constants, promises as fs, type BigIntStats } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { assetFiles, type Asset, type Project } from '../core/model';
import { extensionMediaDigest } from '../core/extension-package';
import { gameAssetPolicy } from '../core/game-asset-policy';
import { planResourceShare } from '../core/resource-share';
import { describeResourceShare, parseResourceShareData } from '../core/resource-share-data';
import { prepareResourceShareImport } from '../core/resource-share-merge';
import type { ResourceShareData, ResourceShareImportOptions, ResourceShareImportResult, ResourceShareReadResult, ResourceShareSummary } from '../core/resource-share-types';
import { mediaContentProblem } from './extension-library';
import { networkShare, withProjectAssetFile } from './network-asset-access';
import { readAssetBytes } from './network-file-reader';
import { containedPath } from './project-store';

export const resourceShareExtension = 'vnsresource';
const magic = Buffer.from('VNSRESOURCE\x01', 'ascii');
const digestSize = 32, footerSize = digestSize + 4 + magic.length, maxManifest = 32 * 1024 * 1024;
const maxFile = 256 * 1024 * 1024, maxTotal = 2 * 1024 * 1024 * 1024;
const fileEntry = z.strictObject({ slot: z.string().max(512), hash: z.string().regex(/^[a-f0-9]{64}$/), size: z.number().int().positive().max(maxFile), offset: z.number().int().nonnegative().max(maxTotal) });
const manifestSchema = z.strictObject({ data: z.unknown(), files: z.array(fileEntry).max(32768) });
type FileEntry = z.infer<typeof fileEntry>;
type Archive = { project: ResourceShareData; files: Map<string, FileEntry>; digest: string; source: FileHandle };
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT';

function sameFile(first: BigIntStats, second: BigIntStats) {
  return first.dev === second.dev && first.ino === second.ino && first.size === second.size && first.mtimeNs === second.mtimeNs && first.ctimeNs === second.ctimeNs;
}

async function checkPath(file: string, allowMissing = false) {
  if (!path.isAbsolute(file)) throw new Error('资源包及素材位置必须使用绝对路径。');
  const absolute = path.resolve(file), root = path.parse(absolute).root;
  let current = root;
  for (const part of absolute.slice(root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    const stat = await fs.lstat(current).catch(error => { if (allowMissing && missing(error)) return undefined; throw error; });
    if (!stat) return;
    if (stat.isSymbolicLink()) throw new Error('资源分享路径不能经过符号链接或目录联接。');
  }
}

async function readExact(file: FileHandle, position: number, length: number) {
  const bytes = Buffer.allocUnsafe(length);
  for (let offset = 0; offset < length;) {
    const chunk = await file.read(bytes, offset, Math.min(length - offset, 1024 * 1024), position + offset);
    if (!chunk.bytesRead) throw new Error('文件被截断或在读取期间发生变化。');
    offset += chunk.bytesRead;
  }
  return bytes;
}

async function readStable<T>(file: string, work: (handle: FileHandle, stat: BigIntStats) => Promise<T>) {
  await checkPath(file);
  const source = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const stat = await source.stat({ bigint: true });
    if (!stat.isFile()) throw new Error('请选择普通文件。');
    const result = await work(source, stat);
    await checkPath(file);
    if (!sameFile(stat, await source.stat({ bigint: true })) || !sameFile(stat, await fs.lstat(file, { bigint: true }))) throw new Error('读取期间来源文件已改变，请重新选择。');
    return result;
  } finally { await source.close(); }
}

function verifyMedia(asset: Asset, slot: string, bytes: Buffer) {
  const suffix = path.extname(slot).slice(1).toLowerCase(), policy = gameAssetPolicy(slot, []);
  if (policy.problem || policy.code !== (asset.kind === 'script') || !bytes.length) throw new Error(`「${asset.name}」的文件类型或大小无效。`);
  if (asset.kind === 'script') return;
  if (suffix === 'gif' && ['GIF87a', 'GIF89a'].includes(bytes.toString('ascii', 0, 6)) && bytes.length > 13) return;
  if (suffix === 'bmp' && bytes.toString('ascii', 0, 2) === 'BM' && bytes.length >= 26) return;
  if (suffix === 'ttc' && bytes.toString('ascii', 0, 4) === 'ttcf' && bytes.length >= 12) return;
  if (suffix === 'm4a' && bytes.toString('ascii', 4, 8) === 'ftyp' && bytes.length > 16) return;
  const problem = mediaContentProblem(slot, bytes);
  if (problem) throw new Error(`素材「${asset.name}」：${problem}`);
}

async function exportBytes(project: Project, directory: string, asset: Asset, file: string, slot: string) {
  return withProjectAssetFile(project, directory, asset, file, async (source, signal) => {
    const policy = gameAssetPolicy(slot, [source, file]);
    if (policy.problem || policy.code !== (asset.kind === 'script')) throw new Error(`素材「${asset.name}」的实际来源不符合声明的文件类型。`);
    const bytes = networkShare(source) ? await readAssetBytes(source, maxFile, signal) : await readStable(source, (handle, stat) => {
      if (stat.size <= 0n || stat.size > BigInt(maxFile)) throw new Error(`素材「${asset.name}」为空或超过 256 MiB。`);
      return readExact(handle, 0, Number(stat.size));
    });
    signal?.throwIfAborted(); verifyMedia(asset, slot, bytes);
    const digest = hash(bytes), expected = extensionMediaDigest(file);
    if (expected && expected !== digest) throw new Error(`素材「${asset.name}」与来源扩展的摘要不一致。`);
    return { bytes, digest };
  });
}

function checkArchiveFile(file: string) {
  if (!path.isAbsolute(file) || path.extname(file).toLowerCase() !== '.' + resourceShareExtension) throw new Error('请选择 .vnsresource 资源包。');
}

export async function exportResourceShare(file: string, project: Project, projectRoot: string, keys: readonly string[], includeAssets = true, beforePublish?: () => void | Promise<void>): Promise<ResourceShareSummary & { digest: string; file: string }> {
  checkArchiveFile(file);
  const plan = planResourceShare(project, keys, includeAssets);
  if (!plan.data) throw new Error(plan.problems.join('\n'));
  const { data, ...summary } = plan, assets = new Map(project.assets.map(asset => [asset.id, asset]));
  await checkPath(file, true);
  const original = await fs.lstat(file, { bigint: true }).catch(error => { if (!missing(error)) throw error; });
  if (original && !original.isFile()) throw new Error('资源包发布位置不是普通文件。');
  const temporary = path.join(path.dirname(file), '.vns-share-' + randomUUID() + '.tmp');
  const output = await fs.open(temporary, 'wx'); let closed = false;
  try {
    const files: FileEntry[] = [], positions = new Map<string, { offset: number; size: number }>();
    let offset = magic.length, expanded = 0;
    await output.writeFile(magic);
    for (const portable of data.body.assets ?? []) {
      const asset = assets.get(portable.id)!, slots = assetFiles(portable);
      for (const [index, relative] of assetFiles(asset).entries()) {
        if (files.length >= 32768) throw new Error('资源包的文件数超过 32768。');
        const slot = slots[index], { bytes, digest } = await exportBytes(project, projectRoot, asset, relative, slot);
        expanded += bytes.length; if (expanded > maxTotal) throw new Error('附带素材大小超过 2 GiB。');
        let place = positions.get(digest);
        if (!place) { place = { offset, size: bytes.length }; positions.set(digest, place); await output.writeFile(bytes); offset += bytes.length; }
        files.push({ slot, hash: digest, ...place });
      }
    }
    const manifest = Buffer.from(JSON.stringify({ data, files }), 'utf8');
    if (manifest.length > maxManifest) throw new Error('资源清单超过 32 MiB。');
    const footer = Buffer.alloc(footerSize), digest = hash(manifest);
    Buffer.from(digest, 'hex').copy(footer); footer.writeUInt32LE(manifest.length, digestSize); magic.copy(footer, digestSize + 4);
    await output.writeFile(manifest); await output.writeFile(footer); await output.sync(); await output.close(); closed = true;
    await beforePublish?.(); await checkPath(file, true);
    if (original) {
      const current = await fs.lstat(file, { bigint: true });
      if (!sameFile(original, current)) throw new Error('目标资源包在导出期间发生变化，请另选位置。');
      await fs.rename(temporary, file);
    } else {
      await fs.link(temporary, file).catch(async error => {
        if (!['EPERM', 'ENOTSUP', 'EOPNOTSUPP'].includes(error.code)) throw error;
        await fs.copyFile(temporary, file, constants.COPYFILE_EXCL);
      });
    }
    return { ...summary, digest, file };
  } finally {
    if (!closed) await output.close();
    await fs.unlink(temporary).catch(error => { if (!missing(error)) throw error; });
  }
}

async function readArchive<T>(file: string, work: (archive: Archive) => Promise<T>) {
  checkArchiveFile(file);
  return readStable(file, async (source, stat) => {
    const size = Number(stat.size);
    if (size <= magic.length + footerSize || size > maxTotal + magic.length + footerSize + maxManifest) throw new Error('资源包大小无效。');
    const [header, footer] = await Promise.all([readExact(source, 0, magic.length), readExact(source, size - footerSize, footerSize)]);
    if (!header.equals(magic) || !footer.subarray(digestSize + 4).equals(magic)) throw new Error('无法识别资源包版本或文件不完整。');
    const manifestSize = footer.readUInt32LE(digestSize), manifestOffset = size - footerSize - manifestSize;
    if (!manifestSize || manifestSize > maxManifest || manifestOffset < magic.length) throw new Error('资源清单大小无效。');
    const manifest = await readExact(source, manifestOffset, manifestSize), digest = hash(manifest);
    if (footer.subarray(0, digestSize).toString('hex') !== digest) throw new Error('资源清单摘要不匹配。');
    const envelope = manifestSchema.safeParse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(manifest)));
    if (!envelope.success) throw new Error('资源包文件清单无效。');
    const project = parseResourceShareData(envelope.data.data), files = new Map<string, FileEntry>(), spans = new Map<string, FileEntry>();
    const required = new Set(project.body.assets?.flatMap(assetFiles)); let total = 0;
    for (const entry of envelope.data.files) {
      const prior = spans.get(entry.hash); total += entry.size;
      if (total > maxTotal || !required.delete(entry.slot) || entry.offset < magic.length || entry.offset + entry.size > manifestOffset
        || prior && (entry.offset !== prior.offset || entry.size !== prior.size)) throw new Error('资源包存在多余、重复、越界或矛盾的素材条目。');
      files.set(entry.slot, entry); spans.set(entry.hash, entry);
    }
    if (required.size) throw new Error('资源包缺少清单所需素材。');
    let end = magic.length;
    for (const entry of [...spans.values()].sort((first, second) => first.offset - second.offset)) {
      if (entry.offset !== end) throw new Error('资源包数据包含重叠或未声明的文件。'); end += entry.size;
    }
    if (end !== manifestOffset) throw new Error('资源包包含未声明的数据。');
    return work({ project, files, digest, source });
  });
}

async function archiveBytes(archive: Archive, asset: Asset, slot: string) {
  const entry = archive.files.get(slot)!;
  const bytes = await readExact(archive.source, entry.offset, entry.size);
  if (hash(bytes) !== entry.hash) throw new Error(`资源包素材「${asset.name}」摘要不匹配。`);
  verifyMedia(asset, slot, bytes); return bytes;
}

export async function readResourceShare(file: string): Promise<ResourceShareReadResult> {
  return readArchive(file, async archive => {
    for (const asset of archive.project.body.assets ?? []) for (const slot of assetFiles(asset)) await archiveBytes(archive, asset, slot);
    return { data: archive.project, digest: archive.digest, ...describeResourceShare(archive.project) };
  });
}

export async function importResourceShare(file: string, project: Project, projectRoot: string, options: ResourceShareImportOptions = {}, beforePublish?: () => void | Promise<void>): Promise<ResourceShareImportResult> {
  let temporary: string | undefined, destination: string | undefined, parent: string | undefined;
  try {
    const result = await readArchive(file, async archive => {
      if (options.expectedDigest && options.expectedDigest !== archive.digest) throw new Error('资源包在预览后已改变，请重新查看导入内容。');
      const prepared = prepareResourceShareImport(project, archive.project, options);
      if (!prepared.media.length) return prepared.result;
      parent = containedPath(projectRoot, project.resourceSettings?.directory ?? 'assets');
      await checkPath(parent, true); await fs.mkdir(parent, { recursive: true }); await checkPath(parent);
      const first = containedPath(projectRoot, prepared.media[0].destination), batch = path.relative(parent, first).split(path.sep)[0];
      if (!/^share_[a-f0-9]{32}$/.test(batch)) throw new Error('资源导入批次位置无效。');
      destination = containedPath(parent, batch);
      const candidate = path.join(parent, '.vns-share-import-' + randomUUID());
      await fs.mkdir(candidate);
      temporary = candidate;
      for (const item of prepared.media) {
        const final = containedPath(projectRoot, item.destination), relative = path.relative(destination, final);
        const target = containedPath(temporary, relative), policy = gameAssetPolicy(item.destination, [item.source], project.resourceSettings?.directory);
        if (policy.problem || policy.code !== (item.asset.kind === 'script')) throw new Error(`目标素材路径无效：${item.destination}`);
        const bytes = await archiveBytes(archive, item.asset, item.source);
        await checkPath(target, true); await fs.mkdir(path.dirname(target), { recursive: true }); await checkPath(path.dirname(target));
        const handle = await fs.open(target, 'wx');
        try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
      }
      return prepared.result;
    });
    await beforePublish?.();
    if (temporary && destination && parent) {
      await checkPath(destination, true); await checkPath(temporary);
      const existing = await fs.lstat(destination).catch(error => { if (!missing(error)) throw error; });
      if (existing) throw new Error('目标素材目录被其他操作占用，请重新导入。');
      await fs.rename(temporary, destination); temporary = undefined;
    }
    return result;
  } finally {
    if (temporary && parent && path.dirname(temporary) === parent && path.basename(temporary).startsWith('.vns-share-import-')) {
      await checkPath(temporary); await fs.rm(temporary, { recursive: true });
    }
  }
}
