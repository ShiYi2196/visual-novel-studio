import { createHash, randomUUID } from 'node:crypto';
import { constants, promises as fs, type BigIntStats, type Stats } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import path from 'node:path';
import { assetFiles } from '../core/model';
import { extensionCoverFile, extensionCoverMaxBytes, extensionCoverMaxDimension, extensionCoverPath } from '../core/extension-cover';
import { extensionMediaDigest, extensionMediaPath, isExtensionMediaPath, packageContents, packageFiles, type ExtensionSource } from '../core/extension-package';
import { extensionVersionSchema, packageIdSchema } from '../core/extension-state';
import { parseExtensionManifest, type ExtensionManifest, type InstalledExtension } from '../core/extensions';
import { sameProjectValue } from '../core/project-history';
import { runtimeExtensionManifestFile, runtimeExtensionManifestSchema, type RuntimeExtensionManifest } from '../core/runtime-extension-schema';
import { editorPluginManifestFile, editorPluginManifestSchema, editorPluginStorageDirectory, type EditorPluginManifest } from '../core/editor-plugin-schema';
import { containedPath, parseProject, PROJECT_FILENAME, WriteQueue } from './project-store';
import { isPageAssetIndex } from './ui-page-asset-store';
import { resolveResourcePath } from './resource-paths';
import { readRuntimeExtensionFolder, runtimeExtensionCacheKey } from './runtime-extension-library';
import { editorPluginCacheKey, readEditorPluginFolder } from './editor-plugin-library';
import { isResolvedSharedMedia, setSharedExtensionMediaResolver, type SharedExtensionMediaLocation } from './shared-extension-media';
import type { CheckedAsset } from './asset-response';

export const extensionManifestFile = 'extension.vns.json';
export const retiredBundledExtensionIds = new Set(['studio.aihong-interface-layout', 'studio.neutral', 'studio.wayfarer', 'studio.wayfarer-kit', 'studio.attribute-check', 'studio.martial-growth']);
export const isRetiredBundledExtensionFolder = (name: string) => [...retiredBundledExtensionIds].some(id => name === id || name.startsWith(id + '-') && extensionVersionSchema.safeParse(name.slice(id.length + 1)).success);
const manifestLimit = 2 * 1024 * 1024;
const projectLimit = 32 * 1024 * 1024;
const fileLimit = 256 * 1024 * 1024;
const packageLimit = 2 * 1024 * 1024 * 1024;
const catalogLimit = 512;
const runtimeCacheDirectory = 'runtime';
const digest = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT';
const samePath = (left: string, right: string) => path.relative(left, right) === '';
/** `cached` packages keep their files under the names a work stores them by; a package folder keeps the names its project uses. */
type Entry = { manifest: ExtensionManifest; directory: string; cached: boolean };
type PreviewWatch = { stamps: Map<string, string | undefined>; cacheable: boolean };
type PreviewIndex = PreviewWatch & { entries: Map<string, Entry> };
type PreviewMediaCheck = { stamp: string; header: Buffer };
export interface ExtensionLibraryProblem { directory: string; message: string; id?: string; version?: string }
export interface ExtensionCacheFile { relative: string; bytes: number; sha256: string; stamp: string }
export interface ExtensionCacheSnapshot { versions: number; files: ExtensionCacheFile[]; bytes: number; fingerprint: string; contentFingerprint: string }
const fileStamp = (info: Stats) => `${info.dev}/${info.ino}/${info.size}/${info.mtimeMs}/${info.ctimeMs}`;
const previewStamp = (info: BigIntStats) => `${info.dev}/${info.ino}/${info.mode}/${info.size}/${info.mtimeNs}/${info.ctimeNs}`;
const changedPreviewMedia = () => new Error('扩展预览素材已改变或损坏，请恢复对应包版本。');

async function previewPathStamp(file: string) {
  const info = await fs.lstat(file, { bigint: true }).catch(error => { if (missing(error)) return undefined; throw error; });
  return info && previewStamp(info);
}

async function previewIndexMatches(stamps: PreviewIndex['stamps']) {
  const paths = [...stamps];
  for (let offset = 0; offset < paths.length; offset += 32) {
    const matches = await Promise.all(paths.slice(offset, offset + 32).map(async ([file, stamp]) => (await previewPathStamp(file).catch(() => null)) === stamp));
    if (matches.includes(false)) return false;
  }
  return true;
}

async function readPreviewBytes(handle: FileHandle, bytes: Buffer, offset = 0) {
  let read = 0;
  while (read < bytes.length) {
    const { bytesRead } = await handle.read(bytes, read, bytes.length - read, offset + read);
    if (!bytesRead) throw changedPreviewMedia();
    read += bytesRead;
  }
}

async function checkedChild(root: string, relative: string, createParents = false) {
  const target = containedPath(root, relative);
  const base = await fs.realpath(root);
  const rootInfo = await fs.lstat(root);
  if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) throw new Error('扩展目录不能是链接。');
  const parts = path.relative(root, target).split(path.sep);
  let current = root;
  for (const [index, part] of parts.entries()) {
    current = path.join(current, part);
    const isLast = index === parts.length - 1;
    if (!isLast && createParents) await fs.mkdir(current).catch(error => { if (error.code !== 'EEXIST') throw error; });
    const info = await fs.lstat(current).catch(error => { if (isLast && missing(error)) return undefined; throw error; });
    if (info && (info.isSymbolicLink() || (!isLast && !info.isDirectory()) || !samePath(await fs.realpath(current), path.join(base, ...parts.slice(0, index + 1))))) {
      throw new Error(`扩展路径不能经过链接或离开所在目录：${relative}`);
    }
  }
  return target;
}

async function readBounded(root: string, relative: string, limit: number, allowEmpty = false) {
  const file = await checkedChild(root, relative);
  const handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const info = await handle.stat();
    if (!info.isFile() || !allowEmpty && info.size === 0 || info.size > limit) throw new Error(`文件为空、过大或不是普通文件：${relative}`);
    const bytes = Buffer.allocUnsafe(info.size);
    let read = 0;
    while (read < bytes.length) {
      const chunk = await handle.read(bytes, read, bytes.length - read, read);
      if (!chunk.bytesRead) throw new Error(`读取时文件已改变：${relative}`);
      read += chunk.bytesRead;
    }
    const after = await handle.stat();
    const named = await fs.lstat(await checkedChild(root, relative));
    if (after.size !== info.size || after.mtimeMs !== info.mtimeMs || after.ctimeMs !== info.ctimeMs || named.ino !== info.ino || named.dev !== info.dev) throw new Error(`读取时文件已改变：${relative}`);
    return bytes;
  } finally { await handle.close(); }
}

async function readManifest(directory: string, file = extensionManifestFile) {
  const bytes = await readBounded(directory, file, manifestLimit);
  let parsed: unknown;
  try { parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw new Error('不能读取扩展清单：请选择 UTF-8 编码的 JSON 清单。'); }
  return parseExtensionManifest(parsed);
}

function parseRuntimeCacheManifest(bytes: Buffer) {
  try { return runtimeExtensionManifestSchema.parse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))); }
  catch (error) { throw new Error(`高级代码缓存清单无效：${error instanceof Error ? error.message : String(error)}`); }
}

function parseEditorCacheManifest(bytes: Buffer) {
  try { return editorPluginManifestSchema.parse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))); }
  catch (error) { throw new Error(`编辑器插件缓存清单无效：${error instanceof Error ? error.message : String(error)}`); }
}

const ascii = (bytes: Buffer, start: number, end: number) => bytes.toString('latin1', start, end);
type TextMedia = 'json' | 'atlas';

function validMediaJson(content: string) {
  try { const value: unknown = JSON.parse(content); return !!value && typeof value === 'object'; } catch { return false; }
}

function mediaFormatProblem(file: string, size: number, bytes: Buffer, end: Buffer, textValid: (type: TextMedia) => boolean): string | undefined {
  const type = path.extname(file).toLowerCase().slice(1), riff = (kind: string) => size >= 12 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === kind;
  const brand = size >= 12 && ascii(bytes, 4, 8) === 'ftyp' ? ascii(bytes, 8, 12) : '';
  const valid: Record<string, () => boolean> = {
    png: () => size >= 45 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) && ascii(bytes, 12, 16) === 'IHDR',
    jpg: () => size > 4 && bytes.readUInt16BE() === 0xffd8 && end.readUInt16BE() === 0xffd9,
    webp: () => size >= 20 && riff('WEBP') && bytes.readUInt32LE(4) === size - 8 && ['VP8 ', 'VP8L', 'VP8X'].includes(ascii(bytes, 12, 16)),
    avif: () => ['avif', 'avis'].includes(brand),
    ogg: () => ascii(bytes, 0, 4) === 'OggS', wav: () => riff('WAVE'), flac: () => ascii(bytes, 0, 4) === 'fLaC',
    mp3: () => ascii(bytes, 0, 3) === 'ID3' || size > 2 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0,
    webm: () => size > 4 && bytes.readUInt32BE() === 0x1a45dfa3, mp4: () => !!brand && !['avif', 'avis'].includes(brand),
    ttf: () => size > 12 && ([0x00010000, 0x74727565].includes(bytes.readUInt32BE()) || ascii(bytes, 0, 4) === 'ttcf'), otf: () => ascii(bytes, 0, 4) === 'OTTO',
    json: () => textValid('json'), atlas: () => textValid('atlas'),
  };
  const check = valid[{ jpeg: 'jpg', opus: 'ogg', ogv: 'ogg' }[type] ?? type];
  if (!check) return `扩展不能携带这种文件：${file}`;
  if (!check()) return `文件内容与格式不符：${file}`;
}

export function mediaContentProblem(file: string, bytes: Buffer): string | undefined {
  return mediaFormatProblem(file, bytes.length, bytes.subarray(0, 64), bytes.subarray(-2), type => {
    try {
      const content = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      return type === 'json' ? validMediaJson(content) : !content.includes('\0');
    } catch { return false; }
  });
}

async function hashPreviewMedia(handle: FileHandle, size: number, file: ExtensionManifest['files'][number]) {
  const hash = createHash('sha256'), buffer = Buffer.allocUnsafe(Math.min(size, 1024 * 1024));
  const header = Buffer.allocUnsafe(Math.min(size, 64)), footer = Buffer.allocUnsafe(Math.min(size, 2));
  const extension = path.extname(file.path).toLowerCase();
  const json = extension === '.json' ? [] as string[] : undefined;
  const decoder = json || extension === '.atlas' ? new TextDecoder('utf-8', { fatal: true }) : undefined;
  const acceptText = (content: string) => {
    if (json) json.push(content);
    else if (content.includes('\0')) throw changedPreviewMedia();
  };
  for (let offset = 0; offset < size;) {
    const chunk = buffer.subarray(0, Math.min(buffer.length, size - offset));
    await readPreviewBytes(handle, chunk, offset);
    if (offset === 0) chunk.copy(header, 0, 0, header.length);
    const endOffset = Math.max(offset, size - footer.length);
    if (endOffset < offset + chunk.length) chunk.copy(footer, endOffset - (size - footer.length), endOffset - offset);
    hash.update(chunk);
    if (decoder) {
      try { acceptText(decoder.decode(chunk, { stream: true })); } catch { throw changedPreviewMedia(); }
    }
    offset += chunk.length;
  }
  if (decoder) {
    try { acceptText(decoder.decode()); } catch { throw changedPreviewMedia(); }
  }
  if (hash.digest('hex') !== file.sha256 || mediaFormatProblem(file.path, size, header, footer, type => type === 'atlas' || validMediaJson(json!.join('')))) throw changedPreviewMedia();
  return header;
}

export function validExtensionCover(bytes: Buffer, sha256: string) {
  if (bytes.length < 24 || bytes.length > extensionCoverMaxBytes || mediaContentProblem(extensionCoverPath, bytes) || bytes.readUInt32BE(8) !== 13) return false;
  const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
  return width > 0 && height > 0 && width <= extensionCoverMaxDimension && height <= extensionCoverMaxDimension && digest(bytes) === sha256;
}

function optionalPackageCover(source: ExtensionSource) {
  const file = extensionCoverFile(source.manifest);
  if (!file || source.project.assets.some(asset => assetFiles(asset).some(relative => relative.replaceAll('\\', '/').toLowerCase() === extensionCoverPath))) return;
  const stored = extensionMediaPath(file.sha256, file.path);
  return source.manifest.files.some(other => other !== file && extensionMediaPath(other.sha256, other.path) === stored) ? undefined : stored;
}

async function writeNew(file: string, bytes: Buffer | string) {
  const handle = await fs.open(file, 'wx');
  try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
}

async function publishFile(root: string, relative: string, bytes: Buffer) {
  const file = await checkedChild(root, relative, true);
  const verify = async () => {
    if (!(await readBounded(root, relative, fileLimit)).equals(bytes)) throw new Error(`扩展素材的保存位置已被不同的文件占用：${relative}。原文件保持不变。`);
  };
  try { await verify(); return; } catch (error) { if (!missing(error)) throw error; }
  const tempName = path.join(path.dirname(relative), `.pending-${randomUUID()}`);
  const temp = await checkedChild(root, tempName);
  await writeNew(temp, bytes);
  try {
    try { await fs.link(temp, file); }
    catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (['ENOTSUP', 'ENOSYS', 'EPERM', 'EXDEV'].includes(code ?? '')) {
        await fs.copyFile(temp, file, constants.COPYFILE_EXCL).catch(cause => { if (cause.code !== 'EEXIST') throw cause; });
      } else if (code !== 'EEXIST') throw error;
    }
    await verify();
  } finally { await fs.unlink(temp); }
}

async function readProject(entry: Entry) {
  return readBounded(entry.directory, PROJECT_FILENAME, projectLimit).catch(error => {
    if (missing(error)) throw Object.assign(new Error(`扩展“${entry.manifest.name}”的文件夹里缺少 ${PROJECT_FILENAME}，请保持扩展文件夹完整。`), { code: 'ENOENT' });
    throw error;
  });
}

/** Checks that the package's project is the content the manifest names, then reads it. */
function parseSource(entry: Entry, bytes: Buffer): ExtensionSource {
  if (digest(bytes) !== entry.manifest.project) throw new Error(`扩展“${entry.manifest.name}”的工程文件与清单不符，可能已被改动。请重新生成扩展。`);
  let parsed: unknown;
  try { parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw new Error(`不能读取扩展“${entry.manifest.name}”的工程文件。`); }
  if (isPageAssetIndex(parsed)) throw new Error(`扩展“${entry.manifest.name}”包含工作工程索引，而不是完整的便携工程。请在编辑器中打开完整工程，使用“制作扩展”重新导出。`);
  return { manifest: entry.manifest, project: parseProject(parsed).project };
}

/** Yields each file the package's content needs, one at a time, under the name a work stores it by. */
async function* packageMedia(entry: Entry, wanted?: ReadonlySet<string>, optionalCover?: string) {
  let size = 0;
  for (const file of entry.manifest.files) {
    const relative = extensionMediaPath(file.sha256, file.path);
    if (wanted && !wanted.has(relative)) continue;
    const filePath = entry.cached ? relative : file.path;
    const cover = relative === optionalCover;
    const bytes = await readBounded(entry.directory, filePath, Math.min(cover ? extensionCoverMaxBytes : fileLimit, packageLimit - size)).catch(error => {
      if (!cover) throw error;
    });
    if (!bytes || cover && !validExtensionCover(bytes, file.sha256)) continue;
    if (digest(bytes) !== file.sha256) throw new Error(`文件校验未通过，不会覆盖文件：${file.path}`);
    const problem = mediaContentProblem(file.path, bytes);
    if (problem) throw new Error(problem);
    size += bytes.length;
    yield { relative, source: file.path, bytes };
  }
}

/** Reads a package folder as it is, with the checks the library applies. */
export async function readExtensionFolder(directory: string): Promise<ExtensionSource> {
  const entry: Entry = { manifest: await readManifest(directory), directory, cached: false };
  return parseSource(entry, await readProject(entry));
}

export class ExtensionLibrary {
  private readonly additions = new WriteQueue();
  private sharedMedia = new Map<string, SharedExtensionMediaLocation[]>();
  private coverEntries = new Map<string, { root: string; relative: string; sha256: string }>();
  private catalogProblems: ExtensionLibraryProblem[] = [];
  private blockedVersions = new Map<string, string>();
  private previewIndex?: PreviewIndex;
  private previewIndexCheck?: Promise<PreviewIndex>;
  private readonly previewHashes = new Map<string, PreviewMediaCheck>();
  private readonly pendingPreviewHashes = new Map<string, { stamp: string; header: Promise<Buffer> }>();
  private releaseSharedMedia?: () => void;
  private readonly sharedResolver = (relative: string) => this.sharedMedia.get(relative) ?? [];
  constructor(readonly root: string, readonly bundledRoot: string) {}

  private indexSharedMedia(entries: Map<string, Entry>) {
    const media = new Map<string, SharedExtensionMediaLocation[]>();
    for (const entry of entries.values()) for (const file of entry.manifest.files) {
      const relative = extensionMediaPath(file.sha256, file.path);
      const locations = media.get(relative) ?? [];
      locations.push({ directory: entry.directory, relative: entry.cached ? relative : file.path });
      media.set(relative, locations);
    }
    this.sharedMedia = media;
  }

  async enableSharedMedia(): Promise<() => void> {
    return (await this.prepareSharedMediaActivation())();
  }

  async prepareSharedMediaActivation(): Promise<() => (() => void)> {
    this.indexSharedMedia(await this.entries());
    return () => {
      this.releaseSharedMedia ??= setSharedExtensionMediaResolver(this.sharedResolver);
      return () => { this.releaseSharedMedia?.(); this.releaseSharedMedia = undefined; this.sharedMedia.clear(); };
    };
  }

  private async entries(previewWatch?: PreviewWatch) {
    const entries = new Map<string, Entry>();
    const problems: ExtensionLibraryProblem[] = [], blocked = new Map<string, string>();
    const track = async (file: string) => {
      if (!previewWatch) return;
      try { previewWatch.stamps.set(file, await previewPathStamp(file)); }
      catch { previewWatch.cacheable = false; }
    };
    const noteIoError = (error: unknown) => { if (previewWatch && (error as NodeJS.ErrnoException)?.code && !missing(error)) previewWatch.cacheable = false; };
    for (const [directory, cached] of [[this.bundledRoot, false], [this.root, true]] as const) {
      try {
        if (previewWatch) await track(directory);
        const info = await fs.lstat(directory).catch(error => { if (missing(error)) return undefined; throw error; });
        if (!info) continue;
        if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('扩展库不是普通目录。');
        const iterator = await fs.opendir(directory);
        let examined = 0;
        for await (const entry of iterator) {
          if (entry.name.startsWith('.') || cached && !/^[a-f0-9]{64}$/.test(entry.name) || !entry.isDirectory() && !entry.isSymbolicLink()) continue;
          if (!cached && isRetiredBundledExtensionFolder(entry.name)) continue;
          if (++examined > catalogLimit || entries.size >= catalogLimit) throw new Error(`本机扩展超过 ${catalogLimit} 个版本，请整理扩展目录后重试。`);
          const child = path.join(directory, entry.name);
          let manifest: ExtensionManifest | undefined;
          try {
            try { await checkedChild(directory, entry.name); }
            catch (error) { if (previewWatch) await track(child); throw error; }
            if (previewWatch) await track(path.join(child, extensionManifestFile));
            manifest = await readManifest(child);
            if (!cached && retiredBundledExtensionIds.has(manifest.id)) continue;
            const key = `${manifest.id}@${manifest.version}`;
            if (cached && entry.name !== digest(key)) throw new Error(`本机扩展缓存与身份不符：${manifest.name}。`);
            if (blocked.has(key)) throw new Error(blocked.get(key));
            const existing = entries.get(key);
            if (existing && !sameProjectValue(existing.manifest, manifest)) {
              const message = `扩展“${manifest.name}”的同一版本有不同内容，请更换版本号。`;
              entries.delete(key); blocked.set(key, message);
              problems.push({ directory: existing.directory, message, id: manifest.id, version: manifest.version });
              throw new Error(message);
            }
            entries.set(key, { manifest, directory: child, cached });
          } catch (error) {
            noteIoError(error);
            problems.push({ directory: child, message: error instanceof Error ? error.message : String(error), ...(manifest ? { id: manifest.id, version: manifest.version } : {}) });
          }
        }
      } catch (error) {
        noteIoError(error);
        problems.push({ directory, message: error instanceof Error ? error.message : String(error) });
      }
    }
    this.catalogProblems = problems; this.blockedVersions = blocked;
    this.coverEntries = new Map([...entries].flatMap(([key, entry]) => {
      const cover = extensionCoverFile(entry.manifest);
      if (!cover) return [];
      const root = entry.cached ? this.root : this.bundledRoot;
      const file = entry.cached ? extensionMediaPath(cover.sha256, cover.path) : cover.path;
      return [[key, { root, relative: path.join(path.basename(entry.directory), file), sha256: cover.sha256 }] as const];
    }));
    if (this.releaseSharedMedia) this.indexSharedMedia(entries);
    return entries;
  }

  private versionProblem(id: string, version: string) {
    const cached = path.join(this.root, digest(`${id}@${version}`));
    return this.blockedVersions.get(`${id}@${version}`) ?? this.catalogProblems.find(problem => problem.id === id && problem.version === version || samePath(problem.directory, cached))?.message;
  }

  private async entry(expected: ExtensionManifest, unavailable: string) {
    const manifest = parseExtensionManifest(expected);
    const entry = (await this.entries()).get(`${manifest.id}@${manifest.version}`);
    if (!entry || !sameProjectValue(manifest, entry.manifest)) throw new Error(this.versionProblem(manifest.id, manifest.version) ?? unavailable);
    return entry;
  }

  async list(): Promise<ExtensionManifest[]> {
    return [...(await this.entries()).values()].map(entry => entry.manifest).sort((left, right) => left.name.localeCompare(right.name, 'zh-CN') || right.version.localeCompare(left.version, 'en', { numeric: true }));
  }

  async cover(id: string, version: string, sha256: string): Promise<Buffer | undefined> {
    if (!packageIdSchema.safeParse(id).success || !extensionVersionSchema.safeParse(version).success || !/^[a-f0-9]{64}$/.test(sha256)) return;
    const entry = this.coverEntries.get(`${id}@${version}`);
    if (!entry || entry.sha256 !== sha256 || !path.isAbsolute(entry.root) || /^[\\/]{2}/.test(entry.root)) return;
    try {
      if (!samePath(await fs.realpath(entry.root), entry.root)) return;
      const bytes = await readBounded(entry.root, entry.relative, extensionCoverMaxBytes);
        if (!validExtensionCover(bytes, sha256) || !samePath(await fs.realpath(entry.root), entry.root)) return;
      return bytes;
    } catch { return; }
  }

  async getProblems(): Promise<ExtensionLibraryProblem[]> {
    await this.entries();
    const ordinary = this.catalogProblems;
    const runtime = await this.runtimeCacheEntries();
    const editor = await this.editorCacheEntries();
    return [...ordinary, ...runtime.problems, ...editor.problems].map(problem => ({ ...problem }));
  }

  async cachedVersionCount() {
    const ordinary = [...(await this.entries()).values()].filter(entry => entry.cached).length;
    return ordinary + (await this.runtimeCacheEntries()).entries.length + (await this.editorCacheEntries()).entries.length;
  }

  private async runtimeCacheEntries() {
    const directory = path.join(this.root, runtimeCacheDirectory);
    const entries: { base: string; manifest: RuntimeExtensionManifest }[] = [], problems: ExtensionLibraryProblem[] = [];
    let stamp: string | undefined;
    try {
      const root = await fs.lstat(this.root).catch(error => { if (missing(error)) return undefined; throw error; });
      if (!root) return { entries, problems, stamp };
      if (!root.isDirectory() || root.isSymbolicLink()) throw new Error('共享包目录必须是普通目录，不能是链接。');
      const info = await fs.lstat(await checkedChild(this.root, runtimeCacheDirectory)).catch(error => { if (missing(error)) return undefined; throw error; });
      if (!info) return { entries, problems, stamp };
      if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('高级代码缓存不是普通目录。');
      stamp = fileStamp(info);
      let examined = 0;
      for await (const entry of await fs.opendir(directory)) {
        if (!/^[a-f0-9]{64}$/.test(entry.name)) continue;
        if (++examined > catalogLimit) throw new Error(`本机高级代码缓存超过 ${catalogLimit} 个版本，请整理包目录后重试。`);
        const base = path.join(runtimeCacheDirectory, entry.name);
        try {
          if (!entry.isDirectory() || entry.isSymbolicLink()) throw new Error('高级代码包缓存必须是普通目录，不能是链接。');
          const manifest = parseRuntimeCacheManifest(await readBounded(this.root, path.join(base, runtimeExtensionManifestFile), manifestLimit));
          if (entry.name !== runtimeExtensionCacheKey(manifest)) throw new Error(`高级代码包缓存身份不匹配：${manifest.name} ${manifest.version}。`);
          entries.push({ base, manifest });
        } catch (error) {
          problems.push({ directory: path.join(this.root, base), message: `高级代码缓存不可用：${error instanceof Error ? error.message : String(error)}` });
        }
      }
      if (fileStamp(await fs.lstat(await checkedChild(this.root, runtimeCacheDirectory))) !== stamp) throw new Error('读取时高级代码缓存目录已改变，请重新预览。');
    } catch (error) {
      problems.push({ directory, message: `高级代码缓存不可用：${error instanceof Error ? error.message : String(error)}` });
    }
    return { entries, problems, stamp };
  }

  private async editorCacheEntries() {
    const directory = path.join(this.root, editorPluginStorageDirectory);
    const entries: { base: string; manifest: EditorPluginManifest }[] = [], problems: ExtensionLibraryProblem[] = [];
    let stamp: string | undefined;
    try {
      const root = await fs.lstat(this.root).catch(error => { if (missing(error)) return undefined; throw error; });
      if (!root) return { entries, problems, stamp };
      if (!root.isDirectory() || root.isSymbolicLink()) throw new Error('共享包目录必须是普通目录，不能是链接。');
      const info = await fs.lstat(await checkedChild(this.root, editorPluginStorageDirectory)).catch(error => { if (missing(error)) return undefined; throw error; });
      if (!info) return { entries, problems, stamp };
      if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('编辑器插件缓存不是普通目录。');
      stamp = fileStamp(info);
      let examined = 0;
      for await (const entry of await fs.opendir(directory)) {
        if (!/^[a-f0-9]{64}$/.test(entry.name)) continue;
        if (++examined > catalogLimit) throw new Error(`本机编辑器插件缓存超过 ${catalogLimit} 个版本，请整理包目录后重试。`);
        const base = path.join(editorPluginStorageDirectory, entry.name);
        try {
          if (!entry.isDirectory() || entry.isSymbolicLink()) throw new Error('编辑器插件缓存必须是普通目录，不能是链接。');
          const manifest = parseEditorCacheManifest(await readBounded(this.root, path.join(base, editorPluginManifestFile), manifestLimit));
          if (entry.name !== editorPluginCacheKey(manifest)) throw new Error(`编辑器插件缓存身份不匹配：${manifest.name} ${manifest.version}。`);
          entries.push({ base, manifest });
        } catch (error) {
          problems.push({ directory: path.join(this.root, base), message: `编辑器插件缓存不可用：${error instanceof Error ? error.message : String(error)}` });
        }
      }
      if (fileStamp(await fs.lstat(await checkedChild(this.root, editorPluginStorageDirectory))) !== stamp) throw new Error('读取时编辑器插件缓存目录已改变，请重新预览。');
    } catch (error) {
      problems.push({ directory, message: `编辑器插件缓存不可用：${error instanceof Error ? error.message : String(error)}` });
    }
    return { entries, problems, stamp };
  }

  async cacheSnapshot(): Promise<ExtensionCacheSnapshot> {
    const rootBefore = await fs.lstat(this.root).catch(error => { if (missing(error)) return undefined; throw error; });
    const entries = [...(await this.entries()).values()].filter(entry => entry.cached).sort((left, right) => left.directory.localeCompare(right.directory));
    const problems = this.catalogProblems.filter(problem => samePath(problem.directory, this.root) || !path.relative(this.root, problem.directory).startsWith('..') && !path.isAbsolute(path.relative(this.root, problem.directory)));
    const runtime = await this.runtimeCacheEntries();
    const editor = await this.editorCacheEntries();
    problems.push(...runtime.problems, ...editor.problems);
    if (problems.length) throw new Error(`共享包目录中有不能迁移的扩展：\n${problems.map(problem => problem.message).join('\n')}`);
    const files: ExtensionCacheFile[] = [], directories = new Map<string, string>();
    if (runtime.stamp) directories.set(runtimeCacheDirectory, runtime.stamp);
    if (editor.stamp) directories.set(editorPluginStorageDirectory, editor.stamp);
    const record = async (relative: string, bytes: Buffer, before: string) => {
      const file = await checkedChild(this.root, relative);
      if (fileStamp(await fs.lstat(file)) !== before) throw new Error(`读取时扩展文件已改变：${relative}`);
      files.push({ relative, bytes: bytes.length, sha256: digest(bytes), stamp: before });
      let directory = path.dirname(file);
      while (!samePath(directory, this.root)) {
        const key = path.relative(this.root, directory), signature = fileStamp(await fs.lstat(directory));
        if (directories.has(key) && directories.get(key) !== signature) throw new Error('读取时共享包目录已改变，请重新预览。');
        directories.set(key, signature);
        directory = path.dirname(directory);
      }
    };
    const cacheFileStamp = async (relative: string) => fileStamp(await fs.lstat(await checkedChild(this.root, relative)));
    const capture = async (relative: string, limit: number) => {
      const before = await cacheFileStamp(relative);
      const bytes = await readBounded(this.root, relative, limit);
      await record(relative, bytes, before);
      return bytes;
    };
    for (const entry of entries) {
      const base = path.relative(this.root, entry.directory);
      const manifestBytes = await capture(path.join(base, extensionManifestFile), manifestLimit);
      const manifest = parseExtensionManifest(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(manifestBytes)));
      if (!sameProjectValue(manifest, entry.manifest)) throw new Error('扩展清单已改变，请重新预览。');
      const projectBytes = await capture(path.join(base, PROJECT_FILENAME), projectLimit);
      const source = parseSource(entry, projectBytes), contents = packageContents(source);
      if (contents.problems.length) throw new Error(`扩展“${manifest.name}”不能迁移：\n${contents.problems.join('\n')}`);
      const listed = new Set(manifest.files.map(file => file.path));
      const unlisted = packageFiles(contents).find(file => !listed.has(file));
      if (unlisted) throw new Error(`扩展清单缺少文件校验值：${unlisted}`);
      const copied = new Set<string>();
      const optionalCover = optionalPackageCover(source);
      let size = 0;
      for (const file of manifest.files) {
        const stored = extensionMediaPath(file.sha256, file.path), relative = path.join(base, stored);
        if (copied.has(relative)) continue;
        const limit = Math.min(stored === optionalCover ? extensionCoverMaxBytes : fileLimit, packageLimit - size);
        const before = await cacheFileStamp(relative).catch(error => { if (stored !== optionalCover) throw error; });
        if (!before) continue;
        const bytes = await readBounded(this.root, relative, limit).catch(error => { if (stored !== optionalCover) throw error; });
        if (!bytes || stored === optionalCover && !validExtensionCover(bytes, file.sha256)) continue;
        copied.add(relative);
        await record(relative, bytes, before);
        if (digest(bytes) !== file.sha256) throw new Error(`扩展素材校验未通过：${file.path}`);
        const problem = mediaContentProblem(file.path, bytes);
        if (problem) throw new Error(problem);
        size += bytes.length;
      }
    }
    for (const { base, manifest } of runtime.entries) {
      try {
        const manifestPath = path.join(base, runtimeExtensionManifestFile), manifestStamp = await cacheFileStamp(manifestPath);
        const manifestBytes = await capture(manifestPath, manifestLimit);
        if (!sameProjectValue(parseRuntimeCacheManifest(manifestBytes), manifest)) throw new Error('高级代码清单已改变，请重新预览。');
        const stamps = new Map<string, string>();
        for (const file of manifest.files) stamps.set(file.path, await cacheFileStamp(path.join(base, file.path)));
        const snapshot = await readRuntimeExtensionFolder(path.join(this.root, base));
        if (!sameProjectValue(snapshot.manifest, manifest) || manifestStamp !== await cacheFileStamp(manifestPath)) throw new Error('高级代码清单已改变，请重新预览。');
        for (const file of snapshot.files) await record(path.join(base, file.path), file.bytes, stamps.get(file.path)!);
      } catch (error) {
        throw new Error(`高级代码扩展“${manifest.name}” ${manifest.version} 不能迁移：${error instanceof Error ? error.message : String(error)}`);
      }
    }
    for (const { base, manifest } of editor.entries) {
      try {
        const manifestPath = path.join(base, editorPluginManifestFile), manifestStamp = await cacheFileStamp(manifestPath);
        const manifestBytes = await capture(manifestPath, manifestLimit);
        if (!sameProjectValue(parseEditorCacheManifest(manifestBytes), manifest)) throw new Error('编辑器插件清单已改变，请重新预览。');
        const stamps = new Map<string, string>();
        for (const file of manifest.files) stamps.set(file.path, await cacheFileStamp(path.join(base, file.path)));
        const snapshot = await readEditorPluginFolder(path.join(this.root, base));
        if (!sameProjectValue(snapshot.manifest, manifest) || manifestStamp !== await cacheFileStamp(manifestPath)) throw new Error('编辑器插件清单已改变，请重新预览。');
        for (const file of snapshot.files) await record(path.join(base, file.path), file.bytes, stamps.get(file.path)!);
      } catch (error) {
        throw new Error(`编辑器插件“${manifest.name}” ${manifest.version} 不能迁移：${error instanceof Error ? error.message : String(error)}`);
      }
    }
    const rootAfter = await fs.lstat(this.root).catch(error => { if (missing(error)) return undefined; throw error; });
    if ((rootBefore && fileStamp(rootBefore)) !== (rootAfter && fileStamp(rootAfter))) throw new Error('共享包目录已改变，请重新预览。');
    for (const [relative, signature] of directories) if (fileStamp(await fs.lstat(await checkedChild(this.root, relative))) !== signature) throw new Error('共享包目录已改变，请重新预览。');
    files.sort((left, right) => left.relative.localeCompare(right.relative));
    return {
      versions: entries.length + runtime.entries.length + editor.entries.length, files, bytes: files.reduce((total, file) => total + file.bytes, 0),
      fingerprint: digest(JSON.stringify({ root: rootAfter ? fileStamp(rootAfter) : null, directories: [...directories].sort(([left], [right]) => left.localeCompare(right)), files })),
      contentFingerprint: digest(JSON.stringify(files.map(({ relative, bytes, sha256 }) => ({ relative, bytes, sha256 })))),
    };
  }

  async readCacheSnapshotFile(file: ExtensionCacheFile) {
    const target = await checkedChild(this.root, file.relative);
    if (fileStamp(await fs.lstat(target)) !== file.stamp) throw new Error(`扩展文件已改变，请重新预览：${file.relative}`);
    const bytes = await readBounded(this.root, file.relative, Math.max(manifestLimit, projectLimit, fileLimit), file.bytes === 0);
    if (bytes.length !== file.bytes || digest(bytes) !== file.sha256 || fileStamp(await fs.lstat(target)) !== file.stamp) throw new Error(`扩展文件已改变，请重新预览：${file.relative}`);
    return bytes;
  }

  /** The package as it will be read when it is added to a work. */
  async source(id: string, version: string): Promise<ExtensionSource> {
    const entry = (await this.entries()).get(`${id}@${version}`);
    if (!entry) throw new Error(this.versionProblem(id, version) ?? '本机已没有这个扩展版本，请重新选择扩展。');
    return parseSource(entry, await readProject(entry));
  }

  private async refreshPreviewIndex() {
    const cached = this.previewIndex;
    if (cached && await previewIndexMatches(cached.stamps)) return cached;
    this.previewIndex = undefined;
    for (let attempt = 0; attempt < 2; attempt++) {
      const watch: PreviewWatch = { stamps: new Map(), cacheable: true };
      const entries = await this.entries(watch);
      if (!await previewIndexMatches(watch.stamps)) continue;
      const index = { entries, ...watch };
      if (watch.cacheable) this.previewIndex = index;
      return index;
    }
    throw new Error('扩展包库在读取预览时已改变，请重新打开详情。');
  }

  private async previewMediaHeader(key: string, stamp: string, read: () => Promise<Buffer>) {
    const cached = this.previewHashes.get(key);
    if (cached?.stamp === stamp) {
      this.previewHashes.delete(key);
      this.previewHashes.set(key, cached);
      return cached.header;
    }
    const pending = this.pendingPreviewHashes.get(key);
    if (pending?.stamp === stamp) return pending.header;
    const header = read();
    this.pendingPreviewHashes.set(key, { stamp, header });
    try { return await header; }
    finally { if (this.pendingPreviewHashes.get(key)?.header === header) this.pendingPreviewHashes.delete(key); }
  }

  async mediaFile(id: string, version: string, relative: string): Promise<CheckedAsset | undefined> {
    if (!packageIdSchema.safeParse(id).success || !extensionVersionSchema.safeParse(version).success) return;
    const index = await (this.previewIndexCheck ??= this.refreshPreviewIndex().finally(() => { this.previewIndexCheck = undefined; }));
    const entry = index.entries.get(`${id}@${version}`);
    if (!entry) return;
    const file = entry.manifest.files.find(item => item.path === relative || extensionMediaPath(item.sha256, item.path) === relative);
    if (!file) return;
    const root = entry.cached ? this.root : this.bundledRoot;
    const selected = path.join(path.basename(entry.directory), entry.cached ? extensionMediaPath(file.sha256, file.path) : file.path);
    const manifest = path.join(entry.directory, extensionManifestFile), manifestStamp = index.stamps.get(manifest);
    const target = await checkedChild(root, selected);
    const before = await fs.lstat(target, { bigint: true });
    if (!before.isFile() || before.size <= 0 || before.size > fileLimit) throw changedPreviewMedia();
    const size = Number(before.size), stamp = previewStamp(before);
    const handle = await fs.open(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    try {
      const verify = async () => { if (previewStamp(await handle.stat({ bigint: true })) !== stamp) throw changedPreviewMedia(); };
      const verifySelection = async () => {
        const named = await fs.lstat(await checkedChild(root, selected), { bigint: true });
        if (previewStamp(named) !== stamp || !manifestStamp || await previewPathStamp(manifest) !== manifestStamp) throw changedPreviewMedia();
        await verify();
      };
      await verify();
      const key = `${target}\0${file.sha256}\0${path.extname(file.path).toLowerCase()}`;
      const header = await this.previewMediaHeader(key, stamp, async () => {
        const header = await hashPreviewMedia(handle, size, file);
        await verifySelection();
        if (this.previewHashes.size >= 4096) this.previewHashes.delete(this.previewHashes.keys().next().value!);
        this.previewHashes.set(key, { stamp, header });
        return header;
      });
      await verifySelection();
      return { handle, file: file.path, header: Buffer.from(header), size, verify };
    } catch (error) {
      await handle.close();
      throw error;
    }
  }

  async readMedia(id: string, version: string, relative: string): Promise<Buffer | undefined> {
    const asset = await this.mediaFile(id, version, relative);
    if (!asset) return;
    try {
      const bytes = Buffer.allocUnsafe(asset.size);
      await readPreviewBytes(asset.handle, bytes);
      await asset.verify();
      return bytes;
    } finally { await asset.handle.close(); }
  }

  async getDirectory(id: string, version: string): Promise<string> {
    const entry = (await this.entries()).get(`${id}@${version}`);
    if (!entry) throw new Error(this.versionProblem(id, version) ?? '本机已没有这个扩展版本，请重新选择扩展。');
    return entry.directory;
  }

  async *developmentMedia(expected: ExtensionManifest) {
    const entry = await this.entry(expected, '扩展来源或版本已变化，请重新打开详情。');
    const source = parseSource(entry, await readProject(entry));
    yield* packageMedia(entry, undefined, optionalPackageCover(source));
  }

  add(manifestPath: string): Promise<ExtensionManifest> {
    return this.additions.run(async () => {
      if (!path.isAbsolute(manifestPath) || path.extname(manifestPath).toLowerCase() !== '.json') throw new Error('请选择本机的扩展 JSON 清单。');
      const directory = path.dirname(manifestPath), manifest = await readManifest(directory, path.basename(manifestPath));
      const key = `${manifest.id}@${manifest.version}`, entries = await this.entries(), existing = entries.get(key);
      const problem = this.versionProblem(manifest.id, manifest.version);
      if (!existing && problem) throw new Error(problem);
      if (existing && !sameProjectValue(existing.manifest, manifest)) throw new Error(`扩展“${manifest.name}”的同一版本已有不同内容，不会替换。请联系作者更换版本号。`);
      const incoming: Entry = { manifest, directory, cached: false };
      const projectBytes = await readProject(incoming);
      const source = parseSource(incoming, projectBytes), contents = packageContents(source);
      const optionalCover = optionalPackageCover(source);
      if (contents.problems.length) throw new Error(`这个扩展还不能使用：\n${contents.problems.join('\n')}`);
      const listed = new Set(manifest.files.map(file => file.path));
      const unlisted = packageFiles(contents).find(file => !listed.has(file));
      if (unlisted) throw new Error(`扩展清单缺少文件校验值：${unlisted}`);
      if (existing) {
        for await (const media of packageMedia(incoming, undefined, optionalCover)) void media;
        if (existing.cached) {
          await publishFile(existing.directory, PROJECT_FILENAME, projectBytes);
          for await (const { relative, bytes } of packageMedia(incoming, undefined, optionalCover)) {
            try { await publishFile(existing.directory, relative, bytes); }
            catch (error) { if (relative !== optionalCover) throw error; }
          }
          if (this.releaseSharedMedia) await this.enableSharedMedia();
          return existing.manifest;
        }
        try { parseSource(existing, await readProject(existing)); for await (const media of packageMedia(existing, undefined, optionalCover)) void media; return existing.manifest; }
        catch (error) { if (!missing(error)) throw error; }
      }
      if (!existing && entries.size >= catalogLimit) throw new Error(`本机扩展超过 ${catalogLimit} 个版本。`);
      await fs.mkdir(this.root, { recursive: true });
      const final = await checkedChild(this.root, digest(key));
      const stage = await fs.mkdtemp(path.join(this.root, '.adding-'));
      let published = false;
      try {
        const written = new Set<string>();
        for await (const { relative, bytes } of packageMedia(incoming, undefined, optionalCover)) {
          if (written.has(relative)) continue;
          written.add(relative);
          await writeNew(await checkedChild(stage, relative, true), bytes);
        }
        await writeNew(path.join(stage, PROJECT_FILENAME), projectBytes);
        await writeNew(path.join(stage, extensionManifestFile), JSON.stringify(manifest));
        await fs.rename(stage, final);
        published = true;
      } finally {
        if (!published && samePath(path.dirname(stage), this.root) && path.basename(stage).startsWith('.adding-')) await fs.rm(stage, { recursive: true, force: true });
      }
      if (this.releaseSharedMedia) this.indexSharedMedia(await this.entries());
      return manifest;
    });
  }

  /** Copies the files a work is about to refer to into it, leaving files it already has untouched. */
  async prepare(expected: ExtensionManifest, projectRoot: string, paths: Set<string>) {
    const entry = await this.entry(expected, '扩展来源或版本已变化，请刷新影响预览。');
    for await (const { relative, bytes } of packageMedia(entry, paths)) await publishFile(projectRoot, relative, bytes);
  }

  async prepareShared(expected: ExtensionManifest, paths: Set<string>) {
    const entry = await this.entry(expected, '扩展来源或版本已变化，请刷新影响预览。');
    for await (const media of packageMedia(entry, paths)) void media;
    await this.enableSharedMedia();
  }

  async repairMissing(expected: ExtensionManifest, projectRoot: string, paths: Set<string>) {
    const manifest = parseExtensionManifest(expected);
    const entry = await this.entry(manifest, `本机没有可用的扩展“${manifest.name}”v${manifest.version}，请先选择对应版本。`);
    let restored = 0, present = 0;
    for await (const { relative, bytes } of packageMedia(entry, paths)) {
      if (this.releaseSharedMedia) {
        if (!(await readResolvedExtensionMedia(projectRoot, relative)).equals(bytes)) throw new Error(`扩展素材已损坏或与来源不符，不会覆盖：${relative}`);
        present++;
        continue;
      }
      await checkedChild(projectRoot, relative, true);
      try {
        const existing = await readBounded(projectRoot, relative, fileLimit);
        if (!existing.equals(bytes)) throw new Error(`扩展素材已损坏或与来源不符，不会覆盖：${relative}`);
        present++;
      } catch (error) {
        if (!missing(error)) throw error;
        await publishFile(projectRoot, relative, bytes);
        restored++;
      }
    }
    return { restored, present };
  }

  /** Restores files the work lost, each from the package version it came from. Damaged files are reported, never replaced. */
  async repairInstalledMedia(installed: InstalledExtension, projectRoot: string) {
    const assets = installed.resources.filter((resource): resource is Extract<InstalledExtension['resources'][number], { kind: 'asset' }> => resource.kind === 'asset');
    const versions = [...new Set(assets.map(resource => resource.baselineVersion))].sort((left, right) => left.localeCompare(right, 'en', { numeric: true }));
    const missingByVersion = new Map<string, Set<string>>();
    let present = 0;
    for (const resource of assets) for (const relative of assetFiles(resource.baseline)) {
      const expected = extensionMediaDigest(relative);
      if (!expected) throw new Error(`项目记录的“${resource.name}”文件路径无效，不会改动文件。`);
      try {
        if (digest(await readResolvedExtensionMedia(projectRoot, relative)) !== expected) throw new Error(`扩展素材已损坏，不会覆盖：${relative}`);
        present++;
      } catch (error) {
        if (!missing(error)) throw error;
        missingByVersion.set(resource.baselineVersion, (missingByVersion.get(resource.baselineVersion) ?? new Set<string>()).add(relative));
      }
    }
    if (!missingByVersion.size) return { restored: 0, present, versions };

    const catalog = await this.list(), sources: { manifest: ExtensionManifest; paths: Set<string> }[] = [];
    for (const [version, paths] of missingByVersion) {
      const manifest = catalog.find(item => item.id === installed.id && item.version === version);
      if (!manifest) throw new Error(`本项目保留了扩展“${installed.name}”v${version} 的素材。请先选择本机的对应版本，再补齐文件。`);
      const available = new Set(manifest.files.map(file => extensionMediaPath(file.sha256, file.path)));
      const absent = [...paths].find(relative => !available.has(relative));
      if (absent) throw new Error(`项目记录的文件与扩展“${installed.name}”v${version} 不一致，不会改动工程：${absent}`);
      sources.push({ manifest, paths });
    }
    let restored = 0;
    for (const { manifest, paths } of sources) restored += (await this.repairMissing(manifest, projectRoot, paths)).restored;
    return { restored, present, versions };
  }
}

async function readResolvedExtensionMedia(root: string, relative: string) {
  const file = resolveResourcePath(root, relative);
  return samePath(file, containedPath(root, relative)) ? readBounded(root, relative, fileLimit) : readBounded(path.dirname(file), path.basename(file), fileLimit);
}

export async function verifyProjectExtensionMedia(root: string, paths: Iterable<string>) {
  for (const relative of new Set(paths)) {
    if (!isExtensionMediaPath(relative)) continue;
    try {
      if (isResolvedSharedMedia(root, relative)) continue;
      if (digest(await readResolvedExtensionMedia(root, relative)) !== extensionMediaDigest(relative)) throw new Error();
    } catch { throw new Error(`扩展素材缺失、已改变或不可读取：${relative}。请检查共享包目录或从原扩展补齐，原工程保持不变。`); }
  }
}
