import { createHash } from 'node:crypto';
import { promises as fs, type BigIntStats } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import path from 'node:path';
import type { ProjectDiskRevision, ProjectRecoveryStamp } from '../core/bridge';

export const MAX_PROJECT_BYTES = 32 * 1024 * 1024;
export const MAX_PROJECT_RECOVERY_BYTES = MAX_PROJECT_BYTES * 2 + 4096;

export class ProjectSizeError extends Error {
  constructor(limit: number) {
    super(`项目文件超过 ${Math.floor(limit / 1024 / 1024)} MiB，请拆分过大的内容。`);
    this.name = 'ProjectSizeError';
  }
}

export function assertProjectSize(bytes: number, limit = MAX_PROJECT_BYTES) {
  if (bytes > limit) throw new ProjectSizeError(limit);
}

function projectFileStat(stat: BigIntStats) {
  return {
    identity: `${stat.dev}/${stat.ino}/${stat.birthtimeNs}`,
    modified: stat.mtimeNs.toString(),
    changed: stat.ctimeNs.toString(),
    mtimeMs: Number(stat.mtimeNs) / 1e6,
    bytes: Number(stat.size),
  };
}

function revisionFromDigest(stat: BigIntStats, sha256: string): ProjectDiskRevision {
  return { ...projectFileStat(stat), sha256 };
}

export function projectFileToken(stat: BigIntStats) {
  const { identity, modified, changed, bytes } = projectFileStat(stat);
  return `${identity}/${modified}/${changed}/${bytes}`;
}

export function projectDiskRevision(stat: BigIntStats, contents: string | Buffer): ProjectDiskRevision {
  return revisionFromDigest(stat, createHash('sha256').update(contents).digest('hex'));
}

export function sameProjectDiskRevision(left: ProjectDiskRevision | null | undefined, right: ProjectDiskRevision | null | undefined) {
  if (left == null || right == null) return left === right;
  return left.identity === right.identity && left.modified === right.modified && left.bytes === right.bytes && left.sha256 === right.sha256;
}

export class ProjectSaveConflictError extends Error {
  constructor(readonly file: string, readonly actual: ProjectDiskRevision | null) {
    super('磁盘工程与本次核对的版本不同，未保存。请比较磁盘版本、另存为或重新确认覆盖。');
    this.name = 'ProjectSaveConflictError';
  }
}

const missing = (error: unknown) => ['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '');

export async function readProjectFileToken(file: string): Promise<string | null> {
  const stat = await fs.lstat(file, { bigint: true }).catch(error => { if (missing(error)) return null; throw error; });
  if (!stat) return null;
  if (!stat.isFile()) throw new Error('项目路径不是普通文件。');
  return projectFileToken(stat);
}

export async function stillAtProjectRevision(file: string, expected: ProjectDiskRevision): Promise<boolean> {
  const token = await readProjectFileToken(file);
  if (!token) return false;
  if (expected.changed !== undefined) return token === `${expected.identity}/${expected.modified}/${expected.changed}/${expected.bytes}`;
  return sameProjectDiskRevision(expected, await readProjectDiskRevision(file));
}

export async function publishedProjectFileStat(file: string, staged: BigIntStats) {
  const current = await fs.lstat(file, { bigint: true }).catch(() => undefined);
  if (!current?.isFile() || current.dev !== staged.dev || current.ino !== staged.ino || current.size !== staged.size || current.mtimeNs !== staged.mtimeNs) return undefined;
  if (current.ino === 0n && current.birthtimeNs !== staged.birthtimeNs) return undefined;
  return current;
}

export async function recoveryTargetState(file: string, stamp?: ProjectRecoveryStamp): Promise<'missing' | 'owned' | 'foreign'> {
  const target = path.resolve(file + '.autosave');
  const actual = await readProjectFileToken(target);
  if (actual === null) return 'missing';
  return stamp?.file === target && stamp.token === actual ? 'owned' : 'foreign';
}

export async function removeOwnedProjectRecovery(file: string, stamp?: ProjectRecoveryStamp, guard?: () => Promise<void>): Promise<boolean> {
  const target = path.resolve(file + '.autosave');
  const token = await readProjectFileToken(target);
  if (!token) return true;
  if (!stamp || stamp.file !== target || stamp.token !== token) return false;
  await guard?.();
  const latest = await readProjectFileToken(target);
  if (!latest) return true;
  if (latest !== token) return false;
  await fs.rm(target, { force: true });
  return true;
}

const sameReadStat = (left: BigIntStats, right: BigIntStats) => left.dev === right.dev && left.ino === right.ino
  && left.birthtimeNs === right.birthtimeNs && left.ctimeNs === right.ctimeNs && left.mtimeNs === right.mtimeNs && left.size === right.size;

async function readStableProjectFile<Value>(file: string, consume: (handle: FileHandle, stat: BigIntStats) => Promise<{ value: Value; offset: number }>): Promise<{ value: Value; stat: BigIntStats } | null> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const handle = await fs.open(file, 'r').catch(error => { if (missing(error)) return null; throw error; });
    if (!handle) return null;
    try {
      const stat = await handle.stat({ bigint: true });
      if (!stat.isFile()) throw new Error('项目路径不是普通文件。');
      const { value, offset } = await consume(handle, stat);
      const after = await handle.stat({ bigint: true });
      const named = await fs.stat(file, { bigint: true }).catch(error => { if (missing(error)) return null; throw error; });
      if (BigInt(offset) === stat.size && named && sameReadStat(stat, after) && sameReadStat(after, named)) return { value, stat };
    } finally { await handle.close(); }
  }
  throw new Error('读取期间磁盘工程持续改变，请关闭其他编辑窗口后再试。');
}

export async function readProjectFileBytes(file: string, limit = MAX_PROJECT_BYTES): Promise<{ bytes: Buffer; stat: BigIntStats } | null> {
  const read = await readStableProjectFile(file, async (handle, stat) => {
    const size = Number(stat.size);
    assertProjectSize(size, limit);
    const bytes = Buffer.allocUnsafe(size);
    let offset = 0;
    while (offset < size) {
      const { bytesRead } = await handle.read(bytes, offset, size - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    return { value: bytes, offset };
  });
  return read && { bytes: read.value, stat: read.stat };
}

export async function readProjectDiskRevision(file: string): Promise<ProjectDiskRevision | null> {
  const read = await readStableProjectFile(file, async (handle, stat) => {
    const size = Number(stat.size), buffer = Buffer.allocUnsafe(Math.min(size, 256 * 1024));
    const hash = createHash('sha256');
    let offset = 0;
    while (offset < size) {
      const { bytesRead } = await handle.read(buffer, 0, Math.min(buffer.length, size - offset), offset);
      if (!bytesRead) break;
      hash.update(buffer.subarray(0, bytesRead));
      offset += bytesRead;
    }
    return { value: hash.digest('hex'), offset };
  });
  return read ? revisionFromDigest(read.stat, read.value) : null;
}

export async function inspectProjectDisk(file: string): Promise<{ revision: ProjectDiskRevision | null; value?: Record<string, unknown>; name?: string; projectId?: string; error?: string }> {
  let contents;
  try { contents = await readProjectFileBytes(file); }
  catch (error) {
    if (!(error instanceof ProjectSizeError)) throw error;
    return { revision: await readProjectDiskRevision(file), error: error.message };
  }
  if (!contents) return { revision: null };
  const revision = projectDiskRevision(contents.stat, contents.bytes);
  try {
    const data = JSON.parse(contents.bytes.toString('utf8'));
    if (!data || typeof data !== 'object' || Array.isArray(data) || typeof data.id !== 'string') return { revision, error: '磁盘文件不是有效的工程数据。' };
    const label = data.name ?? data.title;
    return { revision, value: data, projectId: data.id.slice(0, 160), ...(typeof label === 'string' ? { name: label.trim().slice(0, 160) } : {}) };
  } catch { return { revision, error: '磁盘文件无法读取为工程 JSON。' }; }
}

export async function assertProjectDiskRevision(file: string, expected: ProjectDiskRevision | null | undefined) {
  if (expected === undefined) return;
  const actual = await readProjectDiskRevision(file);
  if (!sameProjectDiskRevision(actual, expected)) throw new ProjectSaveConflictError(file, actual);
}
