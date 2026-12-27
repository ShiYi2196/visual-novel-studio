import { createHash, randomUUID } from 'node:crypto';
import { constants, promises as fs, type Stats } from 'node:fs';
import path from 'node:path';
import type { Project } from '../core/model';
import { canonicalRuntimeManifest, runtimeExtensionManifestFile, runtimeExtensionManifestSchema, runtimeExtensionStorageDirectory, type RuntimeExtensionManifest } from '../core/runtime-extension-schema';
import { containedPath } from './project-store';

const sha256 = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT';
const fileStamp = (info: Stats) => `${info.dev}/${info.ino}/${info.size}/${info.mtimeMs}/${info.ctimeMs}`;
const fileLimit = 128 * 1024 * 1024;
const packageLimit = 512 * 1024 * 1024;
export interface RuntimeExtensionSnapshot { manifest: RuntimeExtensionManifest; manifestBytes: Buffer; fingerprint: string; directory: string; files: { path: string; bytes: Buffer }[] }
export const runtimeExtensionFingerprint = (manifest: RuntimeExtensionManifest) => sha256(canonicalRuntimeManifest(manifest));
export const runtimeExtensionCacheKey = (manifest: Pick<RuntimeExtensionManifest, 'id' | 'version'>) => sha256(`${manifest.id}@${manifest.version}`);

async function checkedPath(target: string, kind: 'file' | 'directory', allowMissing = false): Promise<Stats | undefined> {
  const absolute = path.resolve(target), root = path.parse(absolute).root;
  let current = root;
  const parts = absolute.slice(root.length).split(path.sep).filter(Boolean);
  let info = await fs.lstat(root);
  for (const [index, part] of parts.entries()) {
    current = path.join(current, part);
    const next = await fs.lstat(current).catch(error => { if (allowMissing && missing(error)) return undefined; throw error; });
    if (!next) return undefined;
    if (next.isSymbolicLink() || index < parts.length - 1 && !next.isDirectory()) throw new Error('高级代码扩展路径不能经过链接。');
    info = next;
  }
  if (info.isSymbolicLink() || (kind === 'file' ? !info.isFile() : !info.isDirectory()) || path.relative(await fs.realpath(absolute), absolute) !== '') throw new Error('高级代码扩展路径不是普通文件或目录。');
  return info;
}
async function readFile(root: string, relative: string, limit: number, allowEmpty = false): Promise<Buffer> {
  const target = containedPath(root, relative), before = await checkedPath(target, 'file', true);
  if (!before) throw new Error('旧版扩展文件缺失：' + relative);
  if ((!allowEmpty && !before.size) || before.size > limit) throw new Error(`高级代码文件为空或过大：${relative}`);
  const handle = await fs.open(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    if (fileStamp(await handle.stat()) !== fileStamp(before)) throw new Error(`高级代码文件读取前已变化：${relative}`);
    const bytes = Buffer.alloc(before.size);
    let offset = 0;
    while (offset < bytes.length) {
      const chunk = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (!chunk.bytesRead) throw new Error(`高级代码文件读取时已变化：${relative}`);
      offset += chunk.bytesRead;
    }
    const named = await checkedPath(target, 'file');
    if (!named || fileStamp(named) !== fileStamp(before) || fileStamp(await handle.stat()) !== fileStamp(before)) throw new Error(`高级代码文件读取时已变化：${relative}`);
    return bytes;
  } finally { await handle.close(); }
}
function fileProblem(relative: string, bytes: Buffer): string | undefined {
  if (/\.(rpy|py|json|txt|csv|atlas)$/.test(relative)) {
    try { if (new TextDecoder('utf-8', { fatal: true }).decode(bytes).includes('\0')) return `文本文件包含空字符：${relative}`; }
    catch { return `高级代码文本必须使用 UTF-8：${relative}`; }
  }
  if (/\.(dll|pyd)$/.test(relative)) {
    if (bytes.length < 64 || bytes.toString('ascii', 0, 2) !== 'MZ') return `Windows 库格式无效：${relative}`;
    const offset = bytes.readUInt32LE(60);
    if (offset > bytes.length - 24 || bytes.toString('ascii', offset, offset + 4) !== 'PE\0\0' || bytes.readUInt16LE(offset + 4) !== 0x8664) return `Windows 库必须为 x64：${relative}`;
  }
}
export async function readRuntimeExtensionFolder(directory: string): Promise<RuntimeExtensionSnapshot> {
  await checkedPath(directory, 'directory');
  const manifestBytes = await readFile(directory, runtimeExtensionManifestFile, 2 * 1024 * 1024);
  let manifest: RuntimeExtensionManifest;
  try { manifest = runtimeExtensionManifestSchema.parse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(manifestBytes))); }
  catch (error) { throw new Error('高级代码清单无效：' + (error instanceof Error ? error.message : String(error))); }
  let total = 0;
  const files: RuntimeExtensionSnapshot['files'] = [];
  for (const file of manifest.files) {
    const bytes = await readFile(directory, file.path, Math.min(fileLimit, packageLimit - total), true);
    const problem = fileProblem(file.path, bytes);
    if (problem) throw new Error(problem);
    if (sha256(bytes) !== file.sha256) throw new Error('高级代码文件已改变：' + file.path + '。请从备份恢复原文件。');
    files.push({ path: file.path, bytes }); total += bytes.length;
  }
  for (const file of files) if (!(await readFile(directory, file.path, fileLimit, true)).equals(file.bytes)) throw new Error(`高级代码包在读取期间已变化：${file.path}`);
  if (!(await readFile(directory, runtimeExtensionManifestFile, 2 * 1024 * 1024)).equals(manifestBytes)) throw new Error('高级代码清单在读取期间已变化。');
  return { manifest, manifestBytes, fingerprint: runtimeExtensionFingerprint(manifest), directory, files };
}
async function writeFolder(snapshot: RuntimeExtensionSnapshot, directory: string) {
  await checkedPath(directory, 'directory');
  const files = [...snapshot.files, { path: runtimeExtensionManifestFile, bytes: snapshot.manifestBytes }];
  for (const file of files) {
    const target = containedPath(directory, file.path);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await checkedPath(path.dirname(target), 'directory');
    await fs.writeFile(target, file.bytes, { flag: 'wx' });
  }
  for (const file of files) {
    const bytes = await readFile(directory, file.path, file.bytes.length, true);
    if (!bytes.equals(file.bytes)) throw new Error('另存时旧版扩展文件已改变：' + file.path);
  }
}
async function copySnapshot(snapshot: RuntimeExtensionSnapshot, directory: string) {
  await checkedPath(path.dirname(directory), 'directory');
  const stage = path.join(path.dirname(directory), '.runtime-package-' + randomUUID());
  let copied = false;
  let owned: Stats | undefined;
  try {
    await fs.mkdir(stage);
    owned = await checkedPath(stage, 'directory');
    await writeFolder(snapshot, stage);
    if (await checkedPath(directory, 'directory', true)) throw new Error('目标已存在，不会覆盖已有高级代码包。');
    await fs.rename(stage, directory); copied = true;
  } finally {
    if (!copied && owned && path.dirname(path.resolve(stage)) === path.dirname(path.resolve(directory)) && path.basename(stage).startsWith('.runtime-package-')) {
      const remaining = await fs.lstat(stage).catch(error => { if (missing(error)) return undefined; throw error; });
      if (remaining?.isDirectory() && !remaining.isSymbolicLink() && remaining.dev === owned.dev && remaining.ino === owned.ino) await fs.rm(stage, { recursive: true, force: true });
    }
  }
}
export class RuntimeExtensionLibrary {
  constructor(private readonly rootLocation: () => string) {}
  get root() { return path.join(this.rootLocation(), 'runtime'); }

  async snapshot(manifest: RuntimeExtensionManifest, projectDirectory?: string): Promise<RuntimeExtensionSnapshot> {
    const fingerprint = runtimeExtensionFingerprint(manifest);
    const local = projectDirectory && path.join(projectDirectory, runtimeExtensionStorageDirectory, fingerprint);
    let directory = path.join(this.root, runtimeExtensionCacheKey(manifest));
    if (local) {
      const localExists = await checkedPath(local, 'directory', true);
      if (localExists || !await checkedPath(directory, 'directory', true)) directory = local;
    }
    const snapshot = await readRuntimeExtensionFolder(directory);
    if (snapshot.fingerprint !== fingerprint) throw new Error('旧版扩展“' + manifest.name + '”与作品清单不一致，请核对原工程或备份。');
    return snapshot;
  }
}

let currentLibrary: RuntimeExtensionLibrary | undefined;
export function configureRuntimeExtensionLibrary(library: RuntimeExtensionLibrary): () => void {
  currentLibrary = library;
  return () => { if (currentLibrary === library) currentLibrary = undefined; };
}
export async function copyProjectRuntimeExtensions(project: Pick<Project, 'runtimeExtensions'>, sourceDirectory: string, targetDirectory: string): Promise<void> {
  for (const manifest of project.runtimeExtensions ?? []) {
    const fingerprint = runtimeExtensionFingerprint(manifest), local = path.join(sourceDirectory, runtimeExtensionStorageDirectory, fingerprint);
    const snapshot = currentLibrary ? await currentLibrary.snapshot(manifest, sourceDirectory) : await readRuntimeExtensionFolder(local);
    if (snapshot.fingerprint !== fingerprint) throw new Error('另存时高级代码包与作品清单不一致。');
    const parent = path.join(targetDirectory, runtimeExtensionStorageDirectory);
    await fs.mkdir(parent, { recursive: true }); await checkedPath(parent, 'directory');
    const destination = path.join(parent, fingerprint);
    if (await checkedPath(destination, 'directory', true)) {
      if ((await readRuntimeExtensionFolder(destination)).fingerprint !== fingerprint) throw new Error('另存目标已有不同的高级代码文件，不会覆盖。');
    } else await copySnapshot(snapshot, destination);
  }
}
