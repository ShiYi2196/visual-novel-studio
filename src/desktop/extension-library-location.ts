import { randomUUID } from 'node:crypto';
import { constants, promises as fs, type Stats } from 'node:fs';
import { hostname } from 'node:os';
import path from 'node:path';
import type { ExtensionLibraryLocationInfo, ExtensionLibraryMovePreview, ExtensionLibraryMoveResult } from '../core/extension-library-location';
import { ExtensionLibrary, type ExtensionCacheSnapshot } from './extension-library';
import { PROJECT_FILENAME } from './project-store';

const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT';
const message = (error: unknown) => error instanceof Error ? error.message : String(error);
const samePath = (left: string, right: string) => path.relative(left, right) === '';
const stamp = (info: Stats) => `${info.dev}/${info.ino}/${info.size}/${info.mtimeMs}/${info.ctimeMs}`;
const identity = (info: Stats) => `${info.dev}/${info.ino}`;
const overlaps = (left: string, right: string) => {
  const contains = (parent: string, child: string) => {
    const relative = path.relative(parent, child);
    return relative === '' || relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
  };
  return contains(left, right) || contains(right, left);
};
interface SettingsSnapshot { bytes?: Buffer; stamp?: string; identity?: string }
interface OwnedPath { file: string; directory: boolean; identity: string }
interface PendingMove { preview: ExtensionLibraryMovePreview; snapshot: ExtensionCacheSnapshot; settings: SettingsSnapshot; protectedRoots: string[]; parentIdentity: string }

async function checkedPath(target: string, kind: 'directory' | 'file', allowMissing = false): Promise<Stats | undefined> {
  if (!path.isAbsolute(target) || target.includes('\0')) throw new Error('共享包路径必须是本机绝对路径。');
  const resolved = path.resolve(target), volume = path.parse(resolved).root;
  let current = volume;
  const parts = resolved.slice(volume.length).split(path.sep).filter(Boolean);
  const rootInfo = await fs.lstat(volume);
  if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) throw new Error('共享包路径不能经过链接。');
  let info: Stats = rootInfo;
  for (const [index, part] of parts.entries()) {
    current = path.join(current, part);
    const found = await fs.lstat(current).catch(error => { if (allowMissing && missing(error)) return undefined; throw error; });
    if (!found) return undefined;
    if (found.isSymbolicLink() || index < parts.length - 1 && !found.isDirectory()) throw new Error(`共享包路径不能经过链接或普通文件：${current}`);
    info = found;
  }
  if (kind === 'directory' ? !info.isDirectory() : !info.isFile()) throw new Error(`共享包路径不是普通${kind === 'directory' ? '目录' : '文件'}：${resolved}`);
  if (!samePath(await fs.realpath(resolved), resolved)) throw new Error('共享包路径不能经过链接。');
  return info;
}

async function readSettings(file: string): Promise<SettingsSnapshot> {
  const before = await checkedPath(file, 'file', true);
  if (!before) return {};
  if (before.size === 0 || before.size > 64 * 1024) throw new Error('包库位置配置为空或过大，原配置保持不变。');
  const handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    if (stamp(await handle.stat()) !== stamp(before)) throw new Error('包库位置配置已改变，请重新打开编辑器。');
    const bytes = Buffer.alloc(before.size);
    let offset = 0;
    while (offset < bytes.length) {
      const chunk = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (!chunk.bytesRead) throw new Error('包库位置配置在读取时已改变。');
      offset += chunk.bytesRead;
    }
    const after = await checkedPath(file, 'file');
    if (stamp(await handle.stat()) !== stamp(before) || !after || stamp(after) !== stamp(before)) throw new Error('包库位置配置在读取时已改变。');
    return { bytes, stamp: stamp(before), identity: identity(before) };
  } finally { await handle.close(); }
}

function parseSettings(bytes: Buffer) {
  let value: unknown;
  try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw new Error('不能读取包库位置配置，请保留原配置并修复 JSON 后重新打开编辑器。'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('包库位置配置无效，原配置保持不变。');
  const record = value as Record<string, unknown>;
  if (record.formatVersion !== 1) throw new Error('包库位置配置的格式不受当前编辑器支持，原配置保持不变。');
  if (Object.keys(record).some(key => !['formatVersion', 'directory'].includes(key)) || typeof record.directory !== 'string' || !record.directory || !path.isAbsolute(record.directory) || record.directory.includes('\0')) throw new Error('包库位置配置中的目录或字段无效，原配置保持不变。');
  return path.resolve(record.directory);
}

function settingsEqual(expected: SettingsSnapshot, actual: SettingsSnapshot) {
  return expected.bytes ? !!actual.bytes && expected.bytes.equals(actual.bytes) && (!expected.stamp || expected.stamp === actual.stamp) && (!expected.identity || expected.identity === actual.identity) : !actual.bytes;
}

async function ownDirectory(directory: string, owned: OwnedPath[]) {
  await checkedPath(path.dirname(directory), 'directory');
  await fs.mkdir(directory);
  const info = await checkedPath(directory, 'directory');
  if (!info) throw new Error('迁移目录未能创建。');
  owned.push({ file: directory, directory: true, identity: identity(info) });
}

async function ownFile(file: string, bytes: Buffer, owned: OwnedPath[]) {
  await checkedPath(path.dirname(file), 'directory');
  const handle = await fs.open(file, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0));
  try {
    owned.push({ file, directory: false, identity: identity(await handle.stat()) });
    await handle.writeFile(bytes);
    await handle.sync();
  } finally { await handle.close(); }
}

async function ensureSettingsDirectory(directory: string, owned: OwnedPath[]) {
  const absent: string[] = [];
  let current = directory;
  while (!await checkedPath(current, 'directory', true)) {
    absent.push(current);
    const parent = path.dirname(current);
    if (parent === current) throw new Error('包库位置配置的保存目录不可用。');
    current = parent;
  }
  for (const target of absent.reverse()) await ownDirectory(target, owned);
}

async function acquireLock(file: string, token: string, owned: OwnedPath[]) {
  const bytes = Buffer.from(JSON.stringify({ formatVersion: 1, host: hostname(), pid: process.pid, token }));
  try { await ownFile(file, bytes, owned); return; }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  const unavailable = `不能确认包库迁移锁已失效，请关闭其他编辑器后检查 ${file}。锁文件保持不变。`;
  let snapshot: SettingsSnapshot;
  let value: Record<string, unknown>;
  try {
    snapshot = await readSettings(file);
    value = JSON.parse(snapshot.bytes?.toString('utf8') ?? '') as Record<string, unknown>;
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !['formatVersion', 'host', 'pid', 'token'].includes(key)) || value.formatVersion !== 1 || value.host !== hostname() || !Number.isSafeInteger(value.pid) || Number(value.pid) <= 0 || Number(value.pid) > 0x7fffffff || typeof value.token !== 'string' || !/^[0-9a-f-]{36}$/i.test(value.token)) throw new Error(unavailable);
  } catch { throw new Error(unavailable); }
  let exited = false;
  try { process.kill(Number(value.pid), 0); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw new Error(unavailable);
    exited = true;
  }
  if (!exited) throw new Error('另一个编辑器正在更换包库位置，请等待完成后重新预览。');
  if (!settingsEqual(snapshot, await readSettings(file))) throw new Error('迁移锁已被另一个编辑器改变，请重新预览。');
  await fs.unlink(file);
  try { await ownFile(file, bytes, owned); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error('另一个编辑器已开始更换包库位置，请等待完成后重新预览。');
    throw error;
  }
}

async function cleanupOwned(owned: OwnedPath[]) {
  const problems: string[] = [];
  for (const item of [...owned].reverse()) {
    try {
      const info = await checkedPath(item.file, item.directory ? 'directory' : 'file', true);
      if (!info) continue;
      if (identity(info) !== item.identity) { problems.push(`保留已被其他程序替换的路径：${item.file}`); continue; }
      if (item.directory) await fs.rmdir(item.file);
      else await fs.unlink(item.file);
    } catch (error) { if (!missing(error)) problems.push(`未清理临时路径 ${item.file}：${message(error)}`); }
  }
  return problems;
}

async function copySnapshot(library: ExtensionLibrary, snapshot: ExtensionCacheSnapshot, target: string, owned: OwnedPath[]) {
  const made = new Set([target]);
  for (const file of snapshot.files) {
    const destination = path.resolve(target, file.relative);
    if (!destination.startsWith(target + path.sep)) throw new Error('扩展迁移文件越过目标目录。');
    const parts = path.relative(target, path.dirname(destination)).split(path.sep).filter(Boolean);
    let parent = target;
    for (const part of parts) {
      parent = path.join(parent, part);
      if (made.has(parent)) continue;
      await ownDirectory(parent, owned);
      made.add(parent);
    }
    await ownFile(destination, await library.readCacheSnapshotFile(file), owned);
  }
}

async function verifyOwned(root: string, owned: OwnedPath[]) {
  const expected = new Map(owned.filter(item => samePath(item.file, root) || item.file.startsWith(root + path.sep)).map(item => [item.file, item]));
  if (!expected.has(root)) throw new Error('迁移目录不属于本次操作。');
  for (const item of expected.values()) {
    const info = await checkedPath(item.file, item.directory ? 'directory' : 'file');
    if (!info || identity(info) !== item.identity) throw new Error('迁移中的目录或文件已被替换，原包库保持不变。');
    if (item.directory) for (const name of await fs.readdir(item.file)) {
      if (!expected.has(path.join(item.file, name))) throw new Error('迁移目录出现了其他程序创建的文件，不会接管或删除。');
    }
  }
}

export class ExtensionLibraryLocation {
  private activeLibrary: ExtensionLibrary;
  private initialized?: Promise<void>;
  private settings: SettingsSnapshot = {};
  private configurationProblem = '';
  private configured = false;
  private sourceExisted = false;
  private pending?: PendingMove;
  private previewSequence = 0;
  private moving = false;
  private writing = false;
  private releaseSharedMedia?: () => void;
  private cleanupProblems: string[] = [];
  private readonly settingsFile: string;
  private readonly defaultRoot: string;
  private readonly bundledRoot: string;

  constructor(settingsFile: string, defaultRoot: string, bundledRoot: string) {
    this.settingsFile = path.resolve(settingsFile);
    this.defaultRoot = path.resolve(defaultRoot);
    this.bundledRoot = path.resolve(bundledRoot);
    this.activeLibrary = new ExtensionLibrary(this.defaultRoot, this.bundledRoot);
  }

  get library() { return this.activeLibrary; }

  initialize(): Promise<void> {
    this.initialized ??= this.load();
    return this.initialized;
  }

  private async load() {
    try {
      this.settings = await readSettings(this.settingsFile);
      if (this.settings.bytes) {
        const directory = parseSettings(this.settings.bytes);
        this.configured = true;
        this.activeLibrary = new ExtensionLibrary(directory, this.bundledRoot);
      }
    } catch (error) {
      this.configurationProblem = message(error);
      throw error;
    }
    await this.checkSource();
    this.releaseSharedMedia = await this.activeLibrary.enableSharedMedia();
  }

  private async checkSource() {
    const info = await checkedPath(this.library.root, 'directory', true);
    if (!info && (this.configured || this.sourceExisted)) throw new Error(`配置的共享包目录不可用：${this.library.root}。请恢复该目录，编辑器不会切回默认目录。`);
    if (info) this.sourceExisted = true;
  }

  private async assertSettings(expected = this.settings) {
    const actual = await readSettings(this.settingsFile);
    if (!settingsEqual(expected, actual)) throw new Error('包库位置配置已被另一个窗口或外部程序改变，请重新打开编辑器后操作。');
    if (expected === this.settings && !expected.stamp && actual.stamp) this.settings = actual;
    return actual;
  }

  async assertAvailable(): Promise<void> {
    await this.initialize().catch(() => undefined);
    if (this.configurationProblem) throw new Error(this.configurationProblem);
    await this.assertSettings();
    await this.checkSource();
    if (!this.releaseSharedMedia) this.releaseSharedMedia = await this.library.enableSharedMedia();
  }

  async withLibraryWrite<Result>(work: () => Promise<Result>): Promise<Result> {
    if (this.moving || this.writing) throw new Error('共享包库正在修改，请等待完成后重试。');
    this.writing = true;
    const owned: OwnedPath[] = [], directories: OwnedPath[] = [];
    let succeeded = false;
    try {
      await this.assertAvailable();
      await ensureSettingsDirectory(path.dirname(this.settingsFile), directories);
      await acquireLock(`${this.settingsFile}.migration-lock`, randomUUID(), owned);
      await this.assertAvailable();
      const result = await work();
      await this.checkSource();
      succeeded = true;
      return result;
    } finally {
      const problems = await cleanupOwned(owned);
      if (!succeeded) problems.push(...await cleanupOwned(directories));
      this.cleanupProblems = problems;
      this.writing = false;
    }
  }

  async info(): Promise<ExtensionLibraryLocationInfo> {
    await this.initialize().catch(() => undefined);
    const problems = [...this.cleanupProblems];
    let available = true, versions = 0;
    try { await this.assertAvailable(); }
    catch (error) { problems.push(message(error)); available = false; }
    if (available) {
      try {
        versions = await this.library.cachedVersionCount();
        problems.push(...(await this.library.getProblems()).map(problem => problem.message));
      } catch (error) { problems.push(message(error)); }
    }
    return { directory: this.library.root, defaultDirectory: this.defaultRoot, bundledDirectory: this.bundledRoot, versions, problems: [...new Set(problems)] };
  }

  private async checkTarget(target: string, protectedRoots: string[]) {
    if (!path.isAbsolute(target) || target.includes('\0')) throw new Error('请选择共享包目录的绝对路径。');
    const directory = path.resolve(target), parent = path.dirname(directory);
    for (const protectedRoot of [this.library.root, this.bundledRoot, ...protectedRoots]) {
      if (!path.isAbsolute(protectedRoot)) throw new Error('受保护的工程路径无效。');
      if (overlaps(directory, path.resolve(protectedRoot))) throw new Error('新包目录不能与原包库、随附扩展或当前工程相互包含。');
    }
    const parentInfo = await checkedPath(parent, 'directory');
    const existing = await fs.lstat(directory).catch(error => { if (missing(error)) return undefined; throw error; });
    if (existing) throw new Error('目标包目录已存在，即使是空目录也不会接管，请选择另一个位置。');
    let ancestor = parent;
    while (true) {
      const project = await fs.lstat(path.join(ancestor, PROJECT_FILENAME)).catch(error => { if (missing(error)) return undefined; throw error; });
      if (project) throw new Error('共享包目录不能放在作品工程内，请选择工程之外的文件夹。');
      const next = path.dirname(ancestor);
      if (next === ancestor) break;
      ancestor = next;
    }
    return identity(parentInfo!);
  }

  async preview(target: string, protectedRoots: string[] = []): Promise<ExtensionLibraryMovePreview> {
    this.pending = undefined;
    const sequence = ++this.previewSequence;
    const result: ExtensionLibraryMovePreview = { token: randomUUID(), from: this.library.root, to: path.resolve(target), versions: 0, files: 0, bytes: 0, problems: [], canApply: false };
    try {
      if (this.moving || this.writing) throw new Error('共享包库正在修改，请等待完成后重试。');
      await this.assertAvailable();
      result.from = this.library.root;
      const settings = await this.assertSettings();
      const parentIdentity = await this.checkTarget(target, protectedRoots);
      const snapshot = await this.library.cacheSnapshot();
      await this.assertSettings(settings);
      await this.checkSource();
      if (parentIdentity !== await this.checkTarget(target, protectedRoots)) throw new Error('目标所在目录已改变，请重新预览。');
      if (sequence !== this.previewSequence) throw new Error('迁移预览已被后一次选择替代。');
      Object.assign(result, { versions: snapshot.versions, files: snapshot.files.length, bytes: snapshot.bytes, canApply: true });
      this.pending = { preview: { ...result }, snapshot, settings, protectedRoots: [...protectedRoots], parentIdentity };
    } catch (error) { result.problems.push(message(error)); }
    return result;
  }

  private async validatePending(pending: PendingMove) {
    await this.assertAvailable();
    await this.assertSettings(pending.settings);
    if (!samePath(this.library.root, pending.preview.from)) throw new Error('共享包位置已改变，请重新预览。');
    if ((await this.library.cacheSnapshot()).fingerprint !== pending.snapshot.fingerprint) throw new Error('共享包内容已改变，请重新预览后迁移。');
  }

  async apply(token: string): Promise<ExtensionLibraryMoveResult> {
    if (this.moving || this.writing) throw new Error('共享包库正在修改，请等待完成后重试。');
    const pending = this.pending;
    if (!pending || token !== pending.preview.token) throw new Error('迁移预览已失效，请重新选择位置并预览。');
    this.pending = undefined;
    this.moving = true;
    const temporary: OwnedPath[] = [], destination: OwnedPath[] = [], configurationDirectories: OwnedPath[] = [];
    let committed = false;
    try {
      await this.validatePending(pending);
      if (await this.checkTarget(pending.preview.to, pending.protectedRoots) !== pending.parentIdentity) throw new Error('目标所在目录已改变，请重新预览。');
      await ensureSettingsDirectory(path.dirname(this.settingsFile), configurationDirectories);
      const lock = `${this.settingsFile}.migration-lock`;
      await acquireLock(lock, token, temporary);
      await this.validatePending(pending);
      const stage = await fs.mkdtemp(path.join(path.dirname(pending.preview.to), '.vns-packages-moving-'));
      temporary.push({ file: stage, directory: true, identity: identity((await checkedPath(stage, 'directory'))!) });
      await copySnapshot(this.library, pending.snapshot, stage, temporary);
      await verifyOwned(stage, temporary);
      const stagedLibrary = new ExtensionLibrary(stage, this.bundledRoot), staged = await stagedLibrary.cacheSnapshot();
      if (staged.contentFingerprint !== pending.snapshot.contentFingerprint || staged.versions !== pending.snapshot.versions) throw new Error('临时包库校验不一致，原包库保持不变。');
      await this.validatePending(pending);
      if (await this.checkTarget(pending.preview.to, pending.protectedRoots) !== pending.parentIdentity) throw new Error('目标所在目录已改变，请重新预览。');
      await ownDirectory(pending.preview.to, destination);
      await copySnapshot(stagedLibrary, staged, pending.preview.to, destination);
      const nextLibrary = new ExtensionLibrary(pending.preview.to, this.bundledRoot);
      const copied = await nextLibrary.cacheSnapshot();
      if (copied.contentFingerprint !== pending.snapshot.contentFingerprint || copied.versions !== pending.snapshot.versions) throw new Error('新包库校验不一致，原包库保持不变。');
      await verifyOwned(pending.preview.to, destination);
      const activate = await nextLibrary.prepareSharedMediaActivation();
      const settingsBytes = Buffer.from(JSON.stringify({ formatVersion: 1, directory: pending.preview.to }, null, 2) + '\n');
      const settingsTemp = path.join(path.dirname(this.settingsFile), `.${path.basename(this.settingsFile)}-${randomUUID()}.tmp`);
      await ownFile(settingsTemp, settingsBytes, temporary);
      const settingsIdentity = identity((await checkedPath(settingsTemp, 'file'))!);
      await this.validatePending(pending);
      if ((await nextLibrary.cacheSnapshot()).fingerprint !== copied.fingerprint) throw new Error('迁移中的新包库已改变，原包库保持不变。');
      await verifyOwned(pending.preview.to, destination);
      await this.validatePending(pending);
      if (identity((await checkedPath(path.dirname(pending.preview.to), 'directory'))!) !== pending.parentIdentity) throw new Error('目标所在目录已改变，请重新预览。');
      await this.assertSettings(pending.settings);
      const settingsWritten = await readSettings(settingsTemp);
      if (settingsWritten.identity !== settingsIdentity || !settingsWritten.bytes?.equals(settingsBytes)) throw new Error('迁移配置临时文件已被改变，原配置保持不变。');
      if (pending.settings.bytes) await fs.rename(settingsTemp, this.settingsFile);
      else await fs.link(settingsTemp, this.settingsFile);
      committed = true;
      const releasePrevious = this.releaseSharedMedia;
      this.releaseSharedMedia = activate();
      this.activeLibrary = nextLibrary;
      this.configured = true;
      this.sourceExisted = true;
      this.settings = { bytes: settingsBytes, identity: settingsIdentity };
      releasePrevious?.();
      return { directory: pending.preview.to, previousDirectory: pending.preview.from, versions: pending.snapshot.versions, files: pending.snapshot.files.length, bytes: pending.snapshot.bytes };
    } finally {
      const problems = await cleanupOwned(temporary);
      if (!committed) problems.push(...await cleanupOwned(destination), ...await cleanupOwned(configurationDirectories));
      this.cleanupProblems = problems;
      this.moving = false;
    }
  }

  dispose() { this.releaseSharedMedia?.(); this.releaseSharedMedia = undefined; }
}
