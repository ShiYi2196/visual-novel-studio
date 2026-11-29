import { createHash, randomUUID } from 'node:crypto';
import { constants, promises as fs, type Stats } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { Project } from '../core/model';
import { canonicalRuntimeManifest, runtimeExtensionManifestFile, runtimeExtensionManifestSchema, runtimeExtensionPlatform, runtimeExtensionPrefix, runtimeExtensionStorageDirectory, type RuntimeExtensionInfo, type RuntimeExtensionManifest } from '../core/runtime-extension-schema';
import { atomicWrite, containedPath, WriteQueue } from './project-store';

const sha256 = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT';
const fileStamp = (info: Stats) => `${info.dev}/${info.ino}/${info.size}/${info.mtimeMs}/${info.ctimeMs}`;
const fileLimit = 128 * 1024 * 1024;
const packageLimit = 512 * 1024 * 1024;
const trustSchema = z.strictObject({ formatVersion: z.literal(1), fingerprints: z.array(z.string().regex(/^[a-f0-9]{64}$/)).max(4096) });
export interface RuntimeExtensionSnapshot { manifest: RuntimeExtensionManifest; fingerprint: string; directory: string; files: { path: string; bytes: Buffer }[] }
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
  const target = containedPath(root, relative), before = await checkedPath(target, 'file');
  if (!before || !allowEmpty && !before.size || before.size > limit) throw new Error(`高级代码文件为空或过大：${relative}`);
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
export async function readRuntimeExtensionFolder(directory: string, refreshHashes = false): Promise<RuntimeExtensionSnapshot> {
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
    if (!refreshHashes && sha256(bytes) !== file.sha256) throw new Error(`高级代码文件已改变：${file.path}。请作者重新制作版本，再核对信任。`);
    files.push({ path: file.path, bytes }); total += bytes.length;
  }
  for (const file of files) if (!(await readFile(directory, file.path, fileLimit, true)).equals(file.bytes)) throw new Error(`高级代码包在读取期间已变化：${file.path}`);
  if (!(await readFile(directory, runtimeExtensionManifestFile, 2 * 1024 * 1024)).equals(manifestBytes)) throw new Error('高级代码清单在读取期间已变化。');
  if (refreshHashes) manifest = { ...manifest, files: files.map(file => ({ path: file.path, sha256: sha256(file.bytes) })) };
  return { manifest, fingerprint: runtimeExtensionFingerprint(manifest), directory, files };
}
async function writeFolder(snapshot: RuntimeExtensionSnapshot, directory: string) {
  await checkedPath(directory, 'directory');
  for (const file of [...snapshot.files, { path: runtimeExtensionManifestFile, bytes: Buffer.from(JSON.stringify(snapshot.manifest, null, 2) + '\n') }]) {
    const target = containedPath(directory, file.path);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await checkedPath(path.dirname(target), 'directory');
    await fs.writeFile(target, file.bytes, { flag: 'wx' });
  }
}
async function publishSnapshot(snapshot: RuntimeExtensionSnapshot, directory: string) {
  await checkedPath(path.dirname(directory), 'directory');
  const stage = path.join(path.dirname(directory), '.runtime-package-' + randomUUID());
  let published = false;
  let owned: Stats | undefined;
  try {
    await fs.mkdir(stage);
    owned = await checkedPath(stage, 'directory');
    await writeFolder(snapshot, stage);
    if (await checkedPath(directory, 'directory', true)) throw new Error('目标已存在，不会覆盖已有高级代码包。');
    await fs.rename(stage, directory); published = true;
  } finally {
    if (!published && owned && path.dirname(path.resolve(stage)) === path.dirname(path.resolve(directory)) && path.basename(stage).startsWith('.runtime-package-')) {
      const remaining = await fs.lstat(stage).catch(error => { if (missing(error)) return undefined; throw error; });
      if (remaining?.isDirectory() && !remaining.isSymbolicLink() && remaining.dev === owned.dev && remaining.ino === owned.ino) await fs.rm(stage, { recursive: true, force: true });
    }
  }
}
export class RuntimeExtensionLibrary {
  private readonly writes = new WriteQueue();
  constructor(private readonly rootLocation: () => string, private readonly trustFile: string) {}
  get root() { return path.join(this.rootLocation(), 'runtime'); }
  releaseBaselineDirectory(projectId: string, directory: string) {
    const owner = path.resolve(directory);
    return path.join(path.dirname(this.trustFile), 'release-baselines', sha256(JSON.stringify([projectId, process.platform === 'win32' ? owner.toLowerCase() : owner])));
  }
  private async trusts(): Promise<string[]> {
    try {
      const bytes = await readFile(path.dirname(this.trustFile), path.basename(this.trustFile), 512 * 1024);
      return trustSchema.parse(JSON.parse(bytes.toString('utf8'))).fingerprints;
    } catch (error) { if (missing(error)) return []; throw new Error('高级代码信任记录损坏，请保留原文件后修复配置。'); }
  }
  async trusted(manifest: RuntimeExtensionManifest) { return (await this.trusts()).includes(runtimeExtensionFingerprint(manifest)); }
  async verifyProjectCode(fingerprint: string) {
    if (!(await this.trusts()).includes(fingerprint)) throw new Error('作品原生代码内容尚未在本机信任，不能真实试玩或导出。');
  }
  authorizeProjectCode(request: ProjectCodeRequest, signal?: AbortSignal) {
    return this.writes.run(async () => {
      signal?.throwIfAborted();
      const fingerprints = new Set(await this.trusts());
      if (fingerprints.has(request.fingerprint)) return;
      if (!projectCodeConfirmation || !await projectCodeConfirmation(request, signal)) throw new Error('未信任此作品的原生代码指纹，未复制或运行该代码。');
      signal?.throwIfAborted();
      fingerprints.add(request.fingerprint);
      await this.writeTrusts(fingerprints);
    });
  }

  private async writeTrusts(fingerprints: Set<string>) {
    await fs.mkdir(path.dirname(this.trustFile), { recursive: true });
    await checkedPath(path.dirname(this.trustFile), 'directory');
    await atomicWrite(this.trustFile, JSON.stringify(trustSchema.parse({ formatVersion: 1, fingerprints: [...fingerprints].sort() }), null, 2) + '\n');
  }
  async info(snapshot: RuntimeExtensionSnapshot): Promise<RuntimeExtensionInfo> { return { manifest: snapshot.manifest, fingerprint: snapshot.fingerprint, directory: snapshot.directory, trusted: await this.trusted(snapshot.manifest) }; }
  async list(project?: Pick<Project, 'runtimeExtensions'>, projectDirectory?: string): Promise<RuntimeExtensionInfo[]> {
    const result: RuntimeExtensionInfo[] = [];
    const cached = await checkedPath(this.root, 'directory', true) ? await fs.readdir(this.root, { withFileTypes: true }) : [];
    if (cached.filter(entry => /^[a-f0-9]{64}$/.test(entry.name)).length > 512) throw new Error('高级代码缓存版本过多，请先整理。');
    for (const entry of cached) {
      if (!/^[a-f0-9]{64}$/.test(entry.name)) continue;
      try {
        if (!entry.isDirectory() || entry.isSymbolicLink()) throw new Error('高级代码包缓存不能是链接。');
        const snapshot = await readRuntimeExtensionFolder(path.join(this.root, entry.name));
        if (entry.name !== runtimeExtensionCacheKey(snapshot.manifest)) throw new Error('高级代码包缓存身份不匹配。');
        result.push(await this.info(snapshot));
      } catch (error) {
        const installed = project?.runtimeExtensions?.find(manifest => runtimeExtensionCacheKey(manifest) === entry.name);
        if (!installed && entry.isDirectory() && !entry.isSymbolicLink()) {
          try {
            const directory = path.join(this.root, entry.name), bytes = await readFile(directory, runtimeExtensionManifestFile, 2 * 1024 * 1024);
            const manifest = runtimeExtensionManifestSchema.parse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)));
            if (runtimeExtensionCacheKey(manifest) === entry.name) result.push({ manifest, fingerprint: runtimeExtensionFingerprint(manifest), directory, trusted: await this.trusted(manifest), problem: error instanceof Error ? error.message : String(error) });
          } catch {}
        }
      }
    }
    for (const manifest of project?.runtimeExtensions ?? []) {
      const fingerprint = runtimeExtensionFingerprint(manifest);
      const matching = result.findIndex(item => item.fingerprint === fingerprint);
      try {
        const info = await this.info(await this.snapshot(manifest, projectDirectory));
        if (matching < 0) result.push(info); else result[matching] = info;
      } catch (error) {
        const info = { manifest: structuredClone(manifest), fingerprint, trusted: await this.trusted(manifest), directory: path.join(this.root, runtimeExtensionCacheKey(manifest)), problem: error instanceof Error ? error.message : String(error) };
        if (matching < 0) result.push(info); else result[matching] = info;
      }
    }
    return result.sort((left, right) => left.manifest.name.localeCompare(right.manifest.name, 'zh-CN') || right.manifest.version.localeCompare(left.manifest.version, 'en', { numeric: true }));
  }
  async snapshot(manifest: RuntimeExtensionManifest, projectDirectory?: string): Promise<RuntimeExtensionSnapshot> {
    const fingerprint = runtimeExtensionFingerprint(manifest);
    const local = projectDirectory && path.join(projectDirectory, runtimeExtensionStorageDirectory, fingerprint);
    const directory = local && await checkedPath(local, 'directory', true) ? local : path.join(this.root, runtimeExtensionCacheKey(manifest));
    const snapshot = await readRuntimeExtensionFolder(directory);
    if (snapshot.fingerprint !== fingerprint) throw new Error(`“${manifest.name}”的已安装版本与文件不同，请重新导入原版本。`);
    return snapshot;
  }
  add(manifestPath: string): Promise<RuntimeExtensionInfo> {
    return this.writes.run(async () => {
      if (path.basename(manifestPath) !== runtimeExtensionManifestFile) throw new Error(`请选择 ${runtimeExtensionManifestFile}。`);
      const snapshot = await readRuntimeExtensionFolder(path.dirname(manifestPath));
      await fs.mkdir(this.root, { recursive: true });
      await checkedPath(this.root, 'directory');
      const destination = path.join(this.root, runtimeExtensionCacheKey(snapshot.manifest));
      if (await checkedPath(destination, 'directory', true)) {
        const previous = await readRuntimeExtensionFolder(destination);
        if (previous.fingerprint !== snapshot.fingerprint) throw new Error('同一高级代码版本已有不同内容，请作者提高版本号。');
        return this.info(previous);
      }
      await publishSnapshot(snapshot, destination);
      return this.info({ ...snapshot, directory: destination });
    });
  }
  setTrust(manifest: RuntimeExtensionManifest, trusted: boolean, projectDirectory?: string): Promise<RuntimeExtensionInfo> {
    return this.writes.run(async () => {
      const snapshot = trusted ? await this.snapshot(manifest, projectDirectory) : undefined;
      const fingerprint = runtimeExtensionFingerprint(manifest), fingerprints = new Set(await this.trusts());
      if (trusted) fingerprints.add(fingerprint); else fingerprints.delete(fingerprint);
      await this.writeTrusts(fingerprints);
      return { manifest: structuredClone(manifest), fingerprint, directory: snapshot?.directory ?? path.join(this.root, runtimeExtensionCacheKey(manifest)), trusted };
    });
  }
  async prepare(project: Pick<Project, 'runtimeExtensions'>, projectDirectory?: string): Promise<RuntimeExtensionSnapshot[]> {
    const result: RuntimeExtensionSnapshot[] = [];
    const ids = new Set<string>(), labels = new Set<string>(), prefixes = new Set<string>();
    for (const manifest of project.runtimeExtensions ?? []) {
      if (ids.has(manifest.id)) throw new Error('作品重复安装了同一高级代码扩展。');
      ids.add(manifest.id);
      const prefix = runtimeExtensionPrefix(manifest.id);
      if (prefixes.has(prefix)) throw new Error('高级代码包标识转换后使用相同的 Label 前缀，请作者更换独立的包标识。');
      prefixes.add(prefix);
      if (!await this.trusted(manifest)) throw new Error(`高级代码“${manifest.name}” ${manifest.version} 尚未在本机信任。请在扩展详情核对版本并确认后真实试玩。`);
      for (const entry of manifest.entries) { if (labels.has(entry.label)) throw new Error(`高级代码入口冲突：${entry.label}`); labels.add(entry.label); }
      result.push(await this.snapshot(manifest, projectDirectory));
    }
    return result;
  }
}

let currentLibrary: RuntimeExtensionLibrary | undefined;
export type ProjectCodeEntry = { destination: string; source: string; sha256: string; size: number };
export type ProjectCodeRequest = { projectId: string; projectName: string; directory: string; target: 'game' | 'old-game'; files: readonly ProjectCodeEntry[]; fingerprint: string };
type ProjectCodeConfirmation = (request: ProjectCodeRequest, signal?: AbortSignal) => Promise<boolean>;
let projectCodeConfirmation: ProjectCodeConfirmation | undefined;
export function configureProjectCodeConfirmation(confirm: ProjectCodeConfirmation) {
  const previous = projectCodeConfirmation;
  projectCodeConfirmation = confirm;
  return () => { if (projectCodeConfirmation === confirm) projectCodeConfirmation = previous; };
}
export function projectCodeRequest(project: Pick<Project, 'id' | 'name'>, directory: string, files: readonly ProjectCodeEntry[], target: ProjectCodeRequest['target'] = 'game'): ProjectCodeRequest {
  const ordered = [...files].sort((left, right) => left.destination < right.destination ? -1 : left.destination > right.destination ? 1 : 0);
  const owner = path.resolve(directory);
  const fingerprint = sha256(JSON.stringify(['vns-project-code-v1', target, project.id, process.platform === 'win32' ? owner.toLowerCase() : owner, ordered.map(file => [file.destination, file.source, file.sha256, file.size])]));
  return { projectId: project.id, projectName: project.name, directory: owner, target, files: ordered, fingerprint };
}
export { checkedPath as checkedRuntimePath, readFile as readCheckedRuntimeFile };
export function trustedReleaseBaselineDirectory(projectId: string, directory: string) { return currentLibrary?.releaseBaselineDirectory(projectId, directory); }
export function authorizeProjectCode(request: ProjectCodeRequest, signal?: AbortSignal) {
  if (!currentLibrary) throw new Error('本机高级代码信任服务尚未就绪，不能运行作品中的原生代码素材。');
  return currentLibrary.authorizeProjectCode(request, signal);
}
export function verifyProjectCodeTrust(fingerprint: string) {
  if (!currentLibrary) throw new Error('本机高级代码信任服务尚未就绪，不能运行作品中的原生代码素材。');
  return currentLibrary.verifyProjectCode(fingerprint);
}
export function configureRuntimeExtensionLibrary(library: RuntimeExtensionLibrary): () => void {
  currentLibrary = library;
  return () => { if (currentLibrary === library) currentLibrary = undefined; };
}
export async function prepareRuntimeExtensions(project: Pick<Project, 'runtimeExtensions'>, projectDirectory?: string): Promise<RuntimeExtensionSnapshot[]> {
  if (!project.runtimeExtensions?.length) return [];
  if (!currentLibrary) throw new Error('本机高级代码信任服务尚未就绪，不能执行扩展。');
  return currentLibrary.prepare(project, projectDirectory);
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
    } else await publishSnapshot(snapshot, destination);
  }
}
export async function createRuntimeExtensionSource(parentDirectory: string): Promise<string> {
  await checkedPath(parentDirectory, 'directory');
  const id = 'author.example', prefix = runtimeExtensionPrefix(id), bytes = Buffer.from(`label ${prefix}calculate(value=3):\n    return {"result": value * 2, "message": "高级代码调用成功"}\n`, 'utf8');
  const manifest = runtimeExtensionManifestSchema.parse({ format: 'vns-runtime-extension', formatVersion: 1, id, name: '我的高级代码扩展', version: '1.0.0', author: '作者', license: '请填写许可', description: '可在蓝图中调用的数字与文字示例。修改清单和 main.rpy 后制作新版本。', platform: runtimeExtensionPlatform,
    entries: [{ id: 'calculate', name: '计算示例', label: prefix + 'calculate', inputs: [{ id: 'value', name: '输入数字', type: 'number', defaultValue: 3 }], outputs: [{ id: 'result', name: '计算结果', type: 'number', defaultValue: 0 }, { id: 'message', name: '提示', type: 'string', defaultValue: '' }] }], files: [{ path: 'main.rpy', sha256: sha256(bytes) }] });
  const destination = path.join(parentDirectory, 'author.example-1.0.0-source');
  await publishSnapshot({ manifest, fingerprint: runtimeExtensionFingerprint(manifest), directory: destination, files: [{ path: 'main.rpy', bytes }] }, destination);
  return destination;
}
export async function publishRuntimeExtensionSource(sourceDirectory: string, parentDirectory: string): Promise<string> {
  const snapshot = await readRuntimeExtensionFolder(sourceDirectory, true);
  const destination = path.join(parentDirectory, `${snapshot.manifest.id}-${snapshot.manifest.version}`);
  await publishSnapshot(snapshot, destination);
  return destination;
}
