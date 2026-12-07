import { createHash, randomUUID } from 'node:crypto';
import { constants, promises as fs, type Stats } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { buildExtension, draftExtension, extensionSourceFiles, type ExtensionMetadata, type ExtensionSelection } from '../core/extension-authoring';
import { extensionDevelopmentSettingsFile, extensionDevelopmentSettingsSchema, type ExtensionDevelopmentSettings, type ExtensionDevelopmentSettingsResult, type ExtensionMountPreview, type ExtensionMountRequest, type ExtensionMountStatus } from '../core/extension-mount';
import { extensionManifestSchema, type ExtensionManifest } from '../core/extension-state';
import { extensionMediaPath, packageContents, type ExtensionSource } from '../core/extension-package';
import type { Project } from '../core/model';
import { sameProjectValue } from '../core/project-history';
import { atomicWrite, containedPath, parseProject, PROJECT_FILENAME, publishProjectFile, serializeProjectForSave } from './project-store';
import { ProjectSaveConflictError } from './project-disk-revision';
import { readPublishedProjectSource } from './published-project-source';
import { readExtensionAssetFile } from './extension-export';
import { ExtensionLibrary, extensionManifestFile, mediaContentProblem, readExtensionFolder } from './extension-library';
import { addSharedExtensionMediaResolver, type SharedExtensionMediaLocation } from './shared-extension-media';

const digest = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT';
const stamp = (info: Stats) => `${info.dev}/${info.ino}/${info.size}/${info.mtimeMs}/${info.ctimeMs}`;
const mountsSchema = z.strictObject({ formatVersion: z.literal(1), mounts: z.record(z.string().regex(/^[a-f0-9]{64}$/), z.string().min(1).max(32768)) });
const decode = (bytes: Buffer) => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown;
const keyFor = (receiver: string, packageId: string) => digest(`${path.resolve(receiver).toLocaleLowerCase()}\0${packageId}`);

async function checkPath(file: string, allowMissing = false) {
  if (!path.isAbsolute(file) || file.includes('\0')) throw new Error('开发包路径必须是本机绝对路径。');
  const absolute = path.resolve(file), volume = path.parse(absolute).root;
  let current = volume;
  const parts = absolute.slice(volume.length).split(path.sep).filter(Boolean);
  for (const [index, part] of parts.entries()) {
    current = path.join(current, part);
    const info = await fs.lstat(current).catch(error => { if (allowMissing && index === parts.length - 1 && missing(error)) return undefined; throw error; });
    if (!info) return;
    if (info.isSymbolicLink() || index < parts.length - 1 && !info.isDirectory()) throw new Error('开发包路径不能经过链接。');
  }
  if (path.relative(await fs.realpath(absolute), absolute)) throw new Error('开发包路径不能经过链接。');
}

async function readChecked(file: string, limit: number) {
  await checkPath(file);
  const handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const before = await handle.stat();
    if (!before.isFile() || before.size <= 0 || before.size > limit) throw new Error(`开发包文件为空、过大或不是普通文件：${path.basename(file)}`);
    const bytes = Buffer.allocUnsafe(before.size);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (!bytesRead) throw new Error('读取期间开发包文件发生变化，请重新检查。');
      offset += bytesRead;
    }
    await checkPath(file);
    if (stamp(await handle.stat()) !== stamp(before) || stamp(await fs.lstat(file)) !== stamp(before)) throw new Error('读取期间开发包文件发生变化，请重新检查。');
    return bytes;
  } finally { await handle.close(); }
}

export async function readExtensionDevelopmentSettings(projectFile: string): Promise<ExtensionDevelopmentSettings | null> {
  const file = path.join(path.dirname(projectFile), extensionDevelopmentSettingsFile);
  try { return extensionDevelopmentSettingsSchema.parse(decode(await readChecked(file, 256 * 1024))); }
  catch (error) { if (missing(error)) return null; throw new Error(`开发配置不可用：${error instanceof Error ? error.message : String(error)}`); }
}

export async function saveExtensionDevelopmentSettings(projectFile: string, project: Project, selection: ExtensionSelection, metadata: ExtensionMetadata, beforePublish?: () => Promise<void>): Promise<ExtensionDevelopmentSettingsResult> {
  const settings = extensionDevelopmentSettingsSchema.parse({ format: 'vns-extension-development', formatVersion: 1, selection, metadata });
  const draft = draftExtension(project, settings.selection, settings.metadata);
  if (draft.problems.length) throw new Error(draft.problems.join('\n'));
  const file = path.join(path.dirname(projectFile), extensionDevelopmentSettingsFile);
  await checkPath(file, true);
  await atomicWrite(file, JSON.stringify(settings, null, 2) + '\n', true, beforePublish);
  return { file, selection: settings.selection, metadata: settings.metadata };
}

export async function copyDraftDevelopmentSettings(draftFile: string, publishedFile: string) {
  const settings = await readExtensionDevelopmentSettings(draftFile);
  if (!settings) return;
  const file = path.join(path.dirname(publishedFile), extensionDevelopmentSettingsFile);
  const verify = () => checkPath(file, true);
  await verify();
  try { await publishProjectFile(file, JSON.stringify(settings, null, 2) + '\n', verify, true); }
  catch (error) {
    if (!(error instanceof ProjectSaveConflictError)) throw error;
    const existing = await readExtensionDevelopmentSettings(publishedFile);
    if (!sameProjectValue(existing, settings)) throw new Error('保存位置已有不同的开发配置。原配置与草稿中的制作配置均已保留。');
  }
}

type BuiltSource = { source: ExtensionSource; fingerprint: string };
async function readDevelopmentSource(projectFile: string, packageId: string, writeMedia?: (relative: string, bytes: Buffer) => Promise<void>): Promise<BuiltSource> {
  const saved = await readPublishedProjectSource(projectFile, file => readChecked(file, 32 * 1024 * 1024));
  const settingsFile = path.join(path.dirname(projectFile), extensionDevelopmentSettingsFile);
  const settingsBytes = await readChecked(settingsFile, 256 * 1024);
  const settings = extensionDevelopmentSettingsSchema.parse(decode(settingsBytes));
  if (settings.metadata.id !== packageId) throw new Error('开发配置的扩展编号与当前扩展不同，请先保存对应编号的制作配置。');
  const project = parseProject(saved.value).project;
  const draft = draftExtension(project, settings.selection, settings.metadata);
  if (!draft.contents || !draft.manifest) throw new Error(draft.problems.join('\n'));
  const hashes: Record<string, string> = {}, written = new Set<string>();
  let total = 0;
  for (const { asset, file } of extensionSourceFiles(draft.contents)) {
    const bytes = await readExtensionAssetFile(path.dirname(projectFile), asset, file, project);
    const hash = digest(bytes), relative = file.replaceAll('\\', '/');
    hashes[relative] = hash;
    const destination = `assets/${hash}${path.extname(file).toLowerCase()}`;
    if (written.has(destination)) continue;
    written.add(destination); total += bytes.length;
    if (total > 2 * 1024 * 1024 * 1024) throw new Error('开发包引用素材总计超过 2 GiB，请拆分内容。');
    await writeMedia?.(destination, bytes);
  }
  const built = buildExtension(project, settings.selection, settings.metadata, hashes);
  if (!built.manifest || !built.project) throw new Error(built.problems.join('\n'));
  if (!await saved.unchanged() || !(await readChecked(settingsFile, 256 * 1024)).equals(settingsBytes)) throw new Error('检查期间开发工程或制作配置已变化，请重新预览。');
  const projectText = serializeProjectForSave(built.project);
  const source = { project: built.project, manifest: extensionManifestSchema.parse({ ...built.manifest, project: digest(projectText) }) };
  const problems = packageContents(source).problems;
  if (problems.length) throw new Error(problems.join('\n'));
  return { source, fingerprint: digest(JSON.stringify({ project: digest(saved.bytes), settings: digest(settingsBytes), hashes })) };
}

type PendingMount = ExtensionMountPreview & { receiver: string; projectDigest: string; configDigest: string };
type PreparedMount = { source: ExtensionSource; development: { fingerprint?: string; release: ExtensionManifest }; assertCurrent: () => Promise<void>; finish: (unchanged?: boolean, draft?: boolean) => Promise<void> };

export class ExtensionDevelopmentMounts {
  private readonly pending = new Map<string, PendingMount>();
  private readonly media = new Map<string, SharedExtensionMediaLocation[]>();
  private releaseResolver?: () => void;
  constructor(readonly settingsFile: string, readonly snapshotRoot: string) {}

  private async configuration() {
    try {
      const bytes = await readChecked(this.settingsFile, 2 * 1024 * 1024), data = mountsSchema.parse(decode(bytes));
      for (const file of Object.values(data.mounts)) if (!path.isAbsolute(file) || file.includes('\0')) throw new Error('挂载文件必须是本机绝对路径。');
      return { data, fingerprint: digest(bytes) };
    } catch (error) {
      if (missing(error)) return { data: { formatVersion: 1 as const, mounts: {} as Record<string, string> }, fingerprint: '' };
      throw new Error(`本机开发包配置不可用，不会自动重置：${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private index(directory: string, manifest: ExtensionManifest) {
    for (const file of manifest.files) {
      const relative = extensionMediaPath(file.sha256, file.path), entries = this.media.get(relative) ?? [];
      if (!entries.some(entry => entry.directory === directory && entry.relative === file.path)) entries.push({ directory, relative: file.path });
      this.media.set(relative, entries);
    }
  }

  async snapshotDirectory(fingerprint: string) {
    if (!/^[a-f0-9]{64}$/.test(fingerprint)) throw new Error('开发快照编号无效。');
    const directory = path.join(this.snapshotRoot, fingerprint);
    await checkPath(directory);
    await readExtensionFolder(directory);
    return directory;
  }

  dispose() { this.releaseResolver?.(); this.releaseResolver = undefined; this.pending.clear(); this.media.clear(); }

  async initialize() {
    this.releaseResolver ??= addSharedExtensionMediaResolver(relative => this.media.get(relative) ?? []);
    await checkPath(this.snapshotRoot, true).catch(error => { if (!missing(error)) throw error; });
    const entries = await fs.readdir(this.snapshotRoot, { withFileTypes: true }).catch(error => { if (missing(error)) return []; throw error; });
    for (const entry of entries) {
      if (!entry.isDirectory() || !/^[a-f0-9]{64}$/.test(entry.name)) continue;
      const directory = path.join(this.snapshotRoot, entry.name);
      try { await checkPath(directory); const source = await readExtensionFolder(directory); this.index(directory, source.manifest); }
      catch { continue; }
    }
  }

  async status(receiver: string, project: Project, packageId: string, draftReceiver?: string): Promise<ExtensionMountStatus> {
    const installed = project.extensions?.installed.find(item => item.id === packageId);
    if (!installed) throw new Error('请先安装发行版本，再挂载开发工程。');
    const base = { packageId, name: installed.name, appliedFingerprint: installed.development?.fingerprint, release: installed.development?.release ?? installed.manifest };
    let projectFile: string | undefined;
    try {
      const mounts = (await this.configuration()).data.mounts;
      projectFile = mounts[keyFor(receiver, packageId)] ?? (draftReceiver ? mounts[keyFor(draftReceiver, packageId)] : undefined);
      if (!installed.development) return { ...base, state: 'unmounted', message: '使用固定发行版本。选择开发工程后先预览，再确认试装。' };
      if (!projectFile) return { ...base, state: 'missing', message: '本机未关联开发源。作品保留已确认快照，可重新选择开发工程或切回发行版本。' };
      const current = await readDevelopmentSource(projectFile, packageId);
      const changed = current.fingerprint !== installed.development.fingerprint;
      return { ...base, projectFile, currentFingerprint: current.fingerprint, state: changed ? 'changed' : 'current', message: changed ? '开发源已变化；当前作品仍使用上次确认的快照。预览后确认才会更新。' : '开发源与当前快照一致。修改源工程不会自动改写当前作品。' };
    } catch (error) {
      return { ...base, projectFile, state: missing(error) ? 'missing' : 'invalid', message: `${missing(error) ? '开发源或制作配置已失联；当前快照保留。' : '开发源暂不可用。'}${error instanceof Error ? error.message : String(error)}` };
    }
  }

  async preview(receiver: string, project: Project, packageId: string, library: ExtensionLibrary, mode: 'development' | 'release', chosenFile?: string, draftReceiver?: string): Promise<ExtensionMountPreview> {
    const installed = project.extensions?.installed.find(item => item.id === packageId);
    if (!installed) throw new Error('请先安装发行版本，再挂载开发工程。');
    const config = await this.configuration(), release = installed.development?.release ?? installed.manifest;
    const matchingFile = config.data.mounts[keyFor(receiver, packageId)] ?? (draftReceiver ? config.data.mounts[keyFor(draftReceiver, packageId)] : undefined);
    let projectFile: string | undefined, built: BuiltSource;
    if (mode === 'development') {
      projectFile = chosenFile ?? matchingFile;
      if (!projectFile) throw new Error('本机没有关联开发工程，请选择开发工程。');
      if (path.resolve(projectFile).toLowerCase() === path.resolve(receiver).toLowerCase()) throw new Error('开发源与接收作品必须是两个独立工程。');
      built = await readDevelopmentSource(projectFile, packageId);
    } else {
      if (!installed.development) throw new Error('当前已使用发行版本。');
      const source = await library.source(release.id, release.version);
      if (!sameProjectValue(source.manifest, release)) throw new Error('原发行版本已变化，请重新导入准确的原发行包；不会替换成其他版本。');
      built = { source, fingerprint: digest(JSON.stringify(source)) };
    }
    const priorFile = matchingFile;
    const preview: ExtensionMountPreview = { token: randomUUID(), mode, projectFile, release, ...built,
      ...(mode === 'development' && installed.development?.fingerprint === built.fingerprint && (!priorFile || path.resolve(priorFile).toLowerCase() !== path.resolve(projectFile!).toLowerCase()) ? { relink: true } : {}) };
    if (this.pending.size >= 32) this.pending.delete(this.pending.keys().next().value!);
    this.pending.set(preview.token, { ...structuredClone(preview), receiver: path.resolve(receiver), projectDigest: digest(JSON.stringify(project)), release: structuredClone(release), configDigest: config.fingerprint });
    return preview;
  }

  async prepare(receiver: string, project: Project, request: ExtensionMountRequest, library: ExtensionLibrary): Promise<PreparedMount> {
    const pending = this.pending.get(request.token);
    if (!pending || pending.source.manifest.id !== request.packageId || pending.receiver !== path.resolve(receiver) || pending.projectDigest !== digest(JSON.stringify(project))) throw new Error('开发包影响预览已过期，请重新预览。');
    const config = await this.configuration();
    if (config.fingerprint !== pending.configDigest) throw new Error('本机挂载配置已变化，请重新预览。');
    const assertCurrent = async () => {
      if ((await this.configuration()).fingerprint !== pending.configDigest) throw new Error('本机挂载配置已变化，请重新预览。');
      const current = pending.mode === 'release' ? { source: await library.source(pending.release.id, pending.release.version), fingerprint: pending.fingerprint } : await readDevelopmentSource(pending.projectFile!, request.packageId);
      if (current.fingerprint !== pending.fingerprint || !sameProjectValue(current.source, pending.source)) throw new Error('开发源、素材或制作配置在预览后已变化，请重新预览；作品保持不变。');
      if (pending.mode === 'release') {
        for await (const media of library.developmentMedia(pending.release)) void media;
      } else {
        const directory = path.join(this.snapshotRoot, pending.fingerprint);
        await checkPath(directory);
        if (!sameProjectValue(await readExtensionFolder(directory), pending.source)) throw new Error('固定开发快照在确认前已变化，作品保持不变。');
        for (const file of pending.source.manifest.files) {
          const bytes = await readChecked(containedPath(directory, file.path), 256 * 1024 * 1024);
          if (digest(bytes) !== file.sha256 || mediaContentProblem(file.path, bytes)) throw new Error(`固定开发快照的素材已变化，作品保持不变：${file.path}`);
        }
      }
    };
    if (pending.mode === 'release') {
      const source = await library.source(pending.release.id, pending.release.version);
      if (!sameProjectValue(source, pending.source)) throw new Error('发行版本在预览后发生变化，请重新预览。');
      return { source, development: { release: pending.release }, assertCurrent, finish: (unchanged, draft) => this.finish(pending, unchanged, draft) };
    }
    await checkPath(path.dirname(this.snapshotRoot));
    await fs.mkdir(this.snapshotRoot, { recursive: true });
    await checkPath(this.snapshotRoot);
    const stage = await fs.mkdtemp(path.join(this.snapshotRoot, '.preparing-'));
    const stageIdentity = await fs.lstat(stage);
    let published = false;
    const write = async (relative: string, bytes: Buffer | string) => {
      await checkPath(stage);
      const current = await fs.lstat(stage);
      if (current.dev !== stageIdentity.dev || current.ino !== stageIdentity.ino) throw new Error('开发快照位置已改变，已停止写入。');
      const target = containedPath(stage, relative);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await checkPath(target, true);
      const handle = await fs.open(target, 'wx');
      try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
    };
    try {
      const current = await readDevelopmentSource(pending.projectFile!, request.packageId, write);
      if (current.fingerprint !== pending.fingerprint || !sameProjectValue(current.source, pending.source)) throw new Error('开发源、素材或制作配置在预览后已变化，请重新预览；作品保持不变。');
      await write(PROJECT_FILENAME, serializeProjectForSave(current.source.project));
      await write(extensionManifestFile, JSON.stringify(current.source.manifest, null, 2) + '\n');
      const destination = path.join(this.snapshotRoot, current.fingerprint);
      try {
        await checkPath(destination, true);
        await fs.rename(stage, destination); published = true;
      } catch (error) {
        if (!['EEXIST', 'ENOTEMPTY', 'EPERM'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
        const existing = await readExtensionFolder(destination);
        if (!sameProjectValue(existing, current.source)) throw new Error('同一开发快照位置已有不同内容，不会覆盖。');
      }
      this.index(destination, current.source.manifest);
      this.releaseResolver ??= addSharedExtensionMediaResolver(relative => this.media.get(relative) ?? []);
      return { source: current.source, development: { fingerprint: current.fingerprint, release: pending.release }, assertCurrent, finish: (unchanged, draft) => this.finish(pending, unchanged, draft) };
    } finally {
      if (!published) {
        await checkPath(stage);
        const current = await fs.lstat(stage);
        if (path.dirname(stage) === path.resolve(this.snapshotRoot) && path.basename(stage).startsWith('.preparing-') && current.dev === stageIdentity.dev && current.ino === stageIdentity.ino) await fs.rm(stage, { recursive: true });
      }
    }
  }

  private async finish(pending: PendingMount, unchanged = false, draft = false) {
    try {
      const config = await this.configuration();
      if (config.fingerprint !== pending.configDigest) throw new Error('本机挂载配置被其他操作改变');
      const key = keyFor(pending.receiver, pending.source.manifest.id);
      if (pending.mode === 'development') config.data.mounts[key] = pending.projectFile!;
      else delete config.data.mounts[key];
      await checkPath(this.settingsFile, true);
      await atomicWrite(this.settingsFile, JSON.stringify(config.data, null, 2) + '\n');
      this.pending.delete(pending.token);
    } catch (error) {
      const outcome = pending.mode === 'release' ? draft ? '当前编辑内容已切回发行版本，本机开发源关联未能清除' : '作品已切回发行版本，本机开发源关联未能清除'
        : unchanged ? '作品快照保持不变，本机开发源关联未能保存' : draft ? '开发快照已应用到当前编辑内容，本机开发源关联未能保存' : '作品快照已保存，本机开发源关联未能保存';
      const next = pending.mode === 'release' ? '作品不会继续跟随开发源；请检查本机配置后重新选择开发工程。' : '已确认的作品快照仍可使用；请检查本机配置后重新选择开发工程。';
      throw new Error(`${outcome}：${(error instanceof Error ? error.message : String(error)).slice(0, 4000)}。${next}`);
    }
  }
}
