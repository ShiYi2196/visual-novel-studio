import { createHash, randomUUID } from 'node:crypto';
import { constants, promises as fs, type Stats } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { canonicalEditorPluginManifest, editorPluginManifestFile, editorPluginManifestSchema, editorPluginStorageDirectory, type EditorPluginInfo, type EditorPluginManifest } from '../core/editor-plugin-schema';
import { atomicWrite, containedPath, WriteQueue } from './project-store';

const digest = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT';
const fileStamp = (info: Stats) => `${info.dev}/${info.ino}/${info.size}/${info.mtimeMs}/${info.ctimeMs}`;
const manifestLimit = 2 * 1024 * 1024;
const fileLimit = 8 * 1024 * 1024;
const packageLimit = 32 * 1024 * 1024;
const recordSchema = z.strictObject({ manifest: editorPluginManifestSchema, fingerprint: z.string().regex(/^[a-f0-9]{64}$/), enabled: z.boolean() });
const settingsSchema = z.strictObject({ formatVersion: z.literal(1), records: z.array(recordSchema).max(512) });
type Settings = z.infer<typeof settingsSchema>;

export interface EditorPluginSnapshot {
  manifest: EditorPluginManifest;
  fingerprint: string;
  directory: string;
  files: { path: string; bytes: Buffer }[];
}

export const editorPluginFingerprint = (manifest: EditorPluginManifest) => digest(canonicalEditorPluginManifest(manifest));
export const editorPluginCacheKey = (manifest: Pick<EditorPluginManifest, 'id' | 'version'>) => digest(`${manifest.id}@${manifest.version}`);

async function checkedPath(target: string, kind: 'file' | 'directory', allowMissing = false): Promise<Stats | undefined> {
  const absolute = path.resolve(target), root = path.parse(absolute).root;
  let current = root, info = await fs.lstat(root);
  const parts = absolute.slice(root.length).split(path.sep).filter(Boolean);
  for (const [index, part] of parts.entries()) {
    current = path.join(current, part);
    const next = await fs.lstat(current).catch(error => { if (allowMissing && missing(error)) return undefined; throw error; });
    if (!next) return undefined;
    if (next.isSymbolicLink() || index < parts.length - 1 && !next.isDirectory()) throw new Error('编辑器插件路径不能经过链接。');
    info = next;
  }
  if (info.isSymbolicLink() || (kind === 'file' ? !info.isFile() : !info.isDirectory()) || path.relative(await fs.realpath(absolute), absolute) !== '') throw new Error('编辑器插件路径不是普通文件或目录。');
  return info;
}

async function readBounded(directory: string, relative: string, limit: number, allowEmpty = false): Promise<Buffer> {
  const target = containedPath(directory, relative), before = await checkedPath(target, 'file');
  if (!before || !allowEmpty && !before.size || before.size > limit) throw new Error(`编辑器插件文件为空或过大：${relative}`);
  const handle = await fs.open(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    if (fileStamp(await handle.stat()) !== fileStamp(before)) throw new Error(`编辑器插件文件读取前已变化：${relative}`);
    const bytes = Buffer.alloc(before.size);
    let offset = 0;
    while (offset < bytes.length) {
      const chunk = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (!chunk.bytesRead) throw new Error(`编辑器插件文件读取时已变化：${relative}`);
      offset += chunk.bytesRead;
    }
    const after = await checkedPath(target, 'file');
    if (!after || fileStamp(after) !== fileStamp(before) || fileStamp(await handle.stat()) !== fileStamp(before)) throw new Error(`编辑器插件文件读取时已变化：${relative}`);
    return bytes;
  } finally { await handle.close(); }
}

function parseManifest(bytes: Buffer): EditorPluginManifest {
  try { return editorPluginManifestSchema.parse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))); }
  catch (error) { throw new Error(`编辑器插件清单无效：${error instanceof Error ? error.message : String(error)}`); }
}

export async function readEditorPluginFolder(directory: string, refreshHashes = false): Promise<EditorPluginSnapshot> {
  directory = path.resolve(directory);
  await checkedPath(directory, 'directory');
  const manifestBytes = await readBounded(directory, editorPluginManifestFile, manifestLimit);
  let manifest = parseManifest(manifestBytes), total = 0;
  const files: EditorPluginSnapshot['files'] = [];
  for (const file of manifest.files) {
    const bytes = await readBounded(directory, file.path, Math.min(fileLimit, packageLimit - total), file.path !== manifest.entry);
    let text: string;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
    catch { throw new Error(`编辑器插件文本文件必须使用 UTF-8：${file.path}`); }
    if (text.includes('\0')) throw new Error(`编辑器插件文本不能包含空字符：${file.path}`);
    if (!refreshHashes && digest(bytes) !== file.sha256) throw new Error(`编辑器插件文件已改变：${file.path}。请作者制作新版本后重新确认启用。`);
    files.push({ path: file.path, bytes });
    total += bytes.length;
  }
  for (const file of files) if (!(await readBounded(directory, file.path, fileLimit, file.path !== manifest.entry)).equals(file.bytes)) throw new Error(`编辑器插件在读取期间已变化：${file.path}`);
  if (!(await readBounded(directory, editorPluginManifestFile, manifestLimit)).equals(manifestBytes)) throw new Error('编辑器插件清单在读取期间已变化。');
  if (refreshHashes) manifest = editorPluginManifestSchema.parse({ ...manifest, files: files.map(file => ({ path: file.path, sha256: digest(file.bytes) })) });
  return { manifest, fingerprint: editorPluginFingerprint(manifest), directory, files };
}

async function publishSnapshot(snapshot: EditorPluginSnapshot, destination: string): Promise<void> {
  const parent = path.dirname(path.resolve(destination));
  await checkedPath(parent, 'directory');
  const stage = path.join(parent, '.editor-plugin-' + randomUUID());
  let published = false, owned: Stats | undefined;
  try {
    await fs.mkdir(stage);
    owned = await checkedPath(stage, 'directory');
    for (const file of [...snapshot.files, { path: editorPluginManifestFile, bytes: Buffer.from(JSON.stringify(snapshot.manifest, null, 2) + '\n') }]) {
      const target = containedPath(stage, file.path);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await checkedPath(path.dirname(target), 'directory');
      await fs.writeFile(target, file.bytes, { flag: 'wx' });
    }
    if (await checkedPath(destination, 'directory', true)) throw new Error('目标已存在，不会覆盖已有编辑器插件。');
    await fs.rename(stage, destination);
    published = true;
  } finally {
    if (!published && owned && path.dirname(path.resolve(stage)) === parent && path.basename(stage).startsWith('.editor-plugin-')) {
      const remaining = await fs.lstat(stage).catch(error => { if (missing(error)) return undefined; throw error; });
      if (remaining?.isDirectory() && !remaining.isSymbolicLink() && remaining.dev === owned.dev && remaining.ino === owned.ino && path.relative(await fs.realpath(stage), stage) === '') await fs.rm(stage, { recursive: true, force: false });
    }
  }
}

export class EditorPluginLibrary {
  private readonly writes = new WriteQueue();
  constructor(private readonly rootLocation: () => string, private readonly settingsFile: string) {}
  get root() { return path.join(this.rootLocation(), editorPluginStorageDirectory); }

  private async settings(): Promise<Settings> {
    try {
      const bytes = await readBounded(path.dirname(this.settingsFile), path.basename(this.settingsFile), 8 * 1024 * 1024);
      const settings = settingsSchema.parse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)));
      if (new Set(settings.records.map(record => editorPluginCacheKey(record.manifest))).size !== settings.records.length || settings.records.some(record => editorPluginFingerprint(record.manifest) !== record.fingerprint)) throw new Error('记录身份不一致');
      return settings;
    } catch (error) {
      if (missing(error)) return { formatVersion: 1, records: [] };
      throw new Error('编辑器插件启用记录损坏，请保留原文件后修复配置。');
    }
  }

  private info(snapshot: EditorPluginSnapshot, settings: Settings): EditorPluginInfo {
    const prior = settings.records.find(record => editorPluginCacheKey(record.manifest) === editorPluginCacheKey(snapshot.manifest));
    return { manifest: snapshot.manifest, fingerprint: snapshot.fingerprint, directory: snapshot.directory, enabled: !!prior && prior.fingerprint === snapshot.fingerprint && prior.enabled,
      ...(prior && prior.fingerprint !== snapshot.fingerprint ? { problem: '编辑器插件内容与此前启用的版本不同，请作者提高版本号后重新导入。' } : {}) };
  }

  async list(): Promise<EditorPluginInfo[]> {
    const settings = await this.settings(), result: EditorPluginInfo[] = [];
    const cached = await checkedPath(this.root, 'directory', true) ? await fs.readdir(this.root, { withFileTypes: true }) : [];
    if (cached.filter(entry => /^[a-f0-9]{64}$/.test(entry.name)).length > 512) throw new Error('编辑器插件缓存超过 512 个版本，请先整理。');
    const seen = new Set<string>();
    for (const entry of cached) {
      if (!/^[a-f0-9]{64}$/.test(entry.name)) continue;
      const directory = path.join(this.root, entry.name);
      seen.add(entry.name);
      try {
        if (!entry.isDirectory() || entry.isSymbolicLink()) throw new Error('编辑器插件缓存不能是链接。');
        const snapshot = await readEditorPluginFolder(directory);
        if (editorPluginCacheKey(snapshot.manifest) !== entry.name) throw new Error('编辑器插件缓存身份不匹配。');
        result.push(this.info(snapshot, settings));
      } catch (error) {
        let manifest = settings.records.find(record => editorPluginCacheKey(record.manifest) === entry.name)?.manifest;
        if (!manifest && entry.isDirectory() && !entry.isSymbolicLink()) {
          try {
            const parsed = parseManifest(await readBounded(directory, editorPluginManifestFile, manifestLimit));
            if (editorPluginCacheKey(parsed) === entry.name) manifest = parsed;
          } catch {}
        }
        if (manifest) result.push({ manifest, fingerprint: editorPluginFingerprint(manifest), directory, enabled: false, problem: error instanceof Error ? error.message : String(error) });
      }
    }
    for (const record of settings.records) if (record.enabled && !seen.has(editorPluginCacheKey(record.manifest))) result.push({ manifest: record.manifest, fingerprint: record.fingerprint, directory: path.join(this.root, editorPluginCacheKey(record.manifest)), enabled: false, problem: '已启用的插件文件不在共享包目录中，请重新导入原版本。' });
    return result.sort((left, right) => left.manifest.name.localeCompare(right.manifest.name, 'zh-CN') || right.manifest.version.localeCompare(left.manifest.version, 'en', { numeric: true }));
  }

  async snapshot(rawManifest: EditorPluginManifest, fingerprint: string): Promise<EditorPluginSnapshot> {
    const manifest = editorPluginManifestSchema.parse(rawManifest);
    if (editorPluginFingerprint(manifest) !== fingerprint) throw new Error('编辑器插件版本指纹不一致，请刷新列表。');
    const snapshot = await readEditorPluginFolder(path.join(this.root, editorPluginCacheKey(manifest)));
    if (snapshot.fingerprint !== fingerprint) throw new Error('编辑器插件内容已改变，请刷新列表并重新确认启用。');
    return snapshot;
  }

  async loadVerified(manifest: EditorPluginManifest, fingerprint: string, requireEnabled = true): Promise<EditorPluginSnapshot> {
    const snapshot = await this.snapshot(manifest, fingerprint);
    if (requireEnabled && !this.info(snapshot, await this.settings()).enabled) throw new Error('编辑器插件尚未启用，请先核对作者、版本和权限。');
    return snapshot;
  }

  private async importSnapshot(snapshot: EditorPluginSnapshot): Promise<EditorPluginInfo> {
    const settings = await this.settings(), key = editorPluginCacheKey(snapshot.manifest);
    if (settings.records.some(record => editorPluginCacheKey(record.manifest) === key && record.fingerprint !== snapshot.fingerprint)) throw new Error('同一编辑器插件版本已有不同内容，请作者提高版本号。');
    await checkedPath(this.root, 'directory', true);
    await fs.mkdir(this.root, { recursive: true });
    await checkedPath(this.root, 'directory');
    const destination = path.join(this.root, editorPluginCacheKey(snapshot.manifest));
    if (await checkedPath(destination, 'directory', true)) {
      const previous = await readEditorPluginFolder(destination);
      if (previous.fingerprint !== snapshot.fingerprint) throw new Error('同一编辑器插件版本已有不同内容，请作者提高版本号。');
      return this.info(previous, await this.settings());
    }
    await publishSnapshot(snapshot, destination);
    return this.info({ ...snapshot, directory: destination }, await this.settings());
  }

  importSource(directory: string): Promise<EditorPluginInfo> {
    return this.writes.run(async () => this.importSnapshot(await readEditorPluginFolder(directory)));
  }

  publishSource(sourceDirectory: string): Promise<EditorPluginInfo> {
    return this.writes.run(async () => this.importSnapshot(await readEditorPluginFolder(sourceDirectory, true)));
  }

  createSource(parentDirectory: string): Promise<string> { return createEditorPluginSource(parentDirectory); }

  setEnabled(rawManifest: EditorPluginManifest, fingerprint: string, enabled: boolean): Promise<EditorPluginInfo> {
    return this.writes.run(async () => {
      const manifest = editorPluginManifestSchema.parse(rawManifest);
      if (editorPluginFingerprint(manifest) !== fingerprint) throw new Error('编辑器插件版本指纹不一致，请刷新列表。');
      const snapshot = enabled ? await this.snapshot(manifest, fingerprint) : undefined;
      const settings = await this.settings(), key = editorPluginCacheKey(manifest);
      if (enabled && settings.records.some(record => editorPluginCacheKey(record.manifest) === key && record.fingerprint !== fingerprint)) throw new Error('同一编辑器插件版本已有不同内容，请作者提高版本号后重新导入。');
      const previous = settings.records.find(record => editorPluginCacheKey(record.manifest) === key);
      settings.records = settings.records.filter(record => editorPluginCacheKey(record.manifest) !== key);
      settings.records.push(previous && !enabled ? { ...previous, enabled: false } : { manifest, fingerprint, enabled });
      const text = JSON.stringify(settingsSchema.parse(settings), null, 2) + '\n';
      if (Buffer.byteLength(text) > 8 * 1024 * 1024) throw new Error('编辑器插件启用记录过大，请减少安装的插件版本。');
      await checkedPath(path.dirname(this.settingsFile), 'directory', true);
      await fs.mkdir(path.dirname(this.settingsFile), { recursive: true });
      await checkedPath(path.dirname(this.settingsFile), 'directory');
      await checkedPath(this.settingsFile, 'file', true);
      await atomicWrite(this.settingsFile, text);
      return { manifest, fingerprint, directory: snapshot?.directory ?? path.join(this.root, key), enabled };
    });
  }
}

export async function createEditorPluginSource(parentDirectory: string): Promise<string> {
  parentDirectory = path.resolve(parentDirectory);
  await checkedPath(parentDirectory, 'directory');
  const code = `module.exports.run = async ({ commandId, values, project }) => {
  if (commandId === 'statistics') {
    const lines = project.nodes.reduce((count, node) => count + (node.lines?.length || 0), 0);
    return { summary: '作品内容统计', messages: [project.chapters.length + ' 个章节', project.nodes.length + ' 个段落与流程模块', lines + ' 句台词', project.assets.length + ' 项素材'], changes: [] };
  }
  if (commandId === 'import_text') {
    const groups = values.text.trim().split(/\\r?\\n\\s*\\r?\\n/).filter(Boolean);
    if (!groups.length) throw new Error('请填写要导入的文本。');
    const passages = groups.map((group, index) => ({ name: '段落 ' + (index + 1), lines: group.split(/\\r?\\n/).filter(line => line.trim()).map(text => ({ text })) }));
    return { summary: '将文本导入为新章节', messages: ['空行分隔段落；每个非空行作为一句旁白。'], changes: [{ kind: 'appendChapter', name: values.title, passages }] };
  }
  if (commandId === 'prefix_names') {
    const items = values.resource === 'asset' ? project.assets : project.characters;
    const changes = items.filter(item => !item.name.startsWith(values.prefix)).map(item => ({ kind: 'renameResource', resource: values.resource, id: item.id, name: values.prefix + item.name }));
    return { summary: '整理显示名称', messages: ['只改作品中的显示名称，文件名和引用编号保持不变。'], changes };
  }
  throw new Error('未识别的工具命令。');
};
`;
  const readme = `# 编辑器工具示例\n\n编辑 main.cjs 与 editor-plugin.vns.json，然后在“编辑器工具”中选择“制作本地版本”。代码运行于独立 Node 进程，只在作者主动点击运行时执行。\n\n入口：module.exports.run({ commandId, values, project })。project 是本次作品快照。返回 { summary, messages, changes }；宿主预览后才应用 changes，可一次撤销。首版支持 renameResource、setLineText、appendChapter，不能返回任意工程补丁。\n\n本进程不是安全沙箱：代码可使用 Node 内置模块并具有当前用户的系统权限。require('./helper.cjs')、require('./data.json') 只能读取清单列出的已核验文件；不支持 npm 包解析和动态 import。不要自动运行、修改外部工程、联网或启动后台进程。\n\n所有配套文件都要列入 files，制作本地版本时宿主计算 sha256，不修改开发源。导入已制作版本会严格核对 sha256。同一 id/version 的内容不可覆盖，更新时提高 version；新内容需要重新确认启用。插件保存在共享包库 editor 子目录，不随作品导出。\n`;
  const files = [{ path: 'main.cjs', bytes: Buffer.from(code) }, { path: 'README.md', bytes: Buffer.from(readme) }];
  const manifest = editorPluginManifestSchema.parse({ formatVersion: 1, apiVersion: 1, id: 'author.editor-tools', name: '文本与素材工具示例', version: '1.0.0', author: '作者', description: '文本导入、名称整理和作品统计。可复制此文件夹开发自己的编辑器工具。', entry: 'main.cjs', permissions: ['project.read', 'project.propose'],
    commands: [
      { id: 'statistics', name: '统计作品内容', description: '读取章节、段落、台词和素材数量，不修改作品。', fields: [] },
      { id: 'import_text', name: '导入分段文本', description: '空行分隔段落，每个非空行作为一句旁白；先预览，再新增完整章节。', fields: [{ id: 'title', label: '章节名称', type: 'text', required: true, defaultValue: '导入章节' }, { id: 'text', label: '剧本文本', type: 'multiline', required: true, defaultValue: '第一句旁白。\n第二句旁白。\n\n另一个段落。' }] },
      { id: 'prefix_names', name: '批量添加名称前缀', description: '整理素材或角色显示名称，保留文件和引用。已有相同前缀的项目不会重复添加。', fields: [{ id: 'resource', label: '整理对象', type: 'select', required: true, defaultValue: 'asset', options: [{ label: '素材', value: 'asset' }, { label: '角色', value: 'character' }] }, { id: 'prefix', label: '名称前缀', type: 'text', required: true, defaultValue: '整理_' }] },
    ], files: files.map(file => ({ path: file.path, sha256: digest(file.bytes) })) });
  const destination = path.join(parentDirectory, `${manifest.id}-${manifest.version}-source`);
  await publishSnapshot({ manifest, fingerprint: editorPluginFingerprint(manifest), directory: destination, files }, destination);
  return destination;
}
