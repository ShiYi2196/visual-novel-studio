import { promises as fs } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { builtinUiPages } from '../core/ui-page-catalog';
import { joinResourceAssetDocuments, projectResourceDocument, resourceAssetDocumentOwner, resourceAssetOrderSchema, splitResourceAssetDocuments, type ResourceAssetDescriptor, type ResourceAssetDocument, type ResourceAssetType } from '../core/resource-asset-document';
import { projectFormatVersion, UnsupportedProjectFormatError } from '../core/project-format';
import type { Project } from '../core/model';
import { uiPageContentKey } from '../core/ui-pages';
import { uiPageAssetOrderSchema } from '../core/ui-page-asset-document';
import { ensureAssetAssignments } from '../core/asset-library';
import { assertProjectSize, MAX_PROJECT_BYTES, ProjectSizeError, readProjectFileBytes, readProjectFileToken, projectFileToken } from './project-disk-revision';
import { assetDocumentDigest, assetDocumentJson, assetDocumentRecord, readIndexedProjectAsset, stageProjectAssetFiles } from './project-asset-files';
import { checkPlainResourcePath } from './plain-resource-path';
import { resourceDocumentLocations } from '../core/resource-directory';

export const resourceAssetStorageVersion = 6;
export const resourceAssetDiskFormat = 27;
const rootName = '工程资源';
const categories = {
  dataTable: '数据表',
  uiPage: '界面蓝图', parameterSet: '参数集', character: '角色', blueprint: '蓝图', component: '组件', timeline: '时间轴预设',
  prefab: '控件预制体', animationPreset: '界面动画预设', editorPage: '编辑页', gameRuntime: '游戏运行时常驻对象', folder: '资源文件夹', asset: '素材', packageGraph: '扩展页面逻辑',
} satisfies Record<ResourceAssetType, string>;
const resourceTypes = ['parameterSet', 'dataTable', 'character', 'blueprint', 'component', 'timeline', 'prefab', 'animationPreset', 'editorPage', 'gameRuntime', 'folder'] as const;
const fileEntry = z.strictObject({ file: z.string().max(512), sha256: z.string().regex(/^[a-f0-9]{64}$/), bytes: z.number().int().positive().max(MAX_PROJECT_BYTES) });
const identity = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);
const pageId = z.string().max(80).refine(id => id.startsWith('ui:') ? Object.hasOwn(builtinUiPages, id.slice(3)) : identity.safeParse(id).success);
const namedEntry = fileEntry.extend({ name: z.string().max(160), folderId: identity.optional(), location: z.string().max(2048).optional() });
const pageEntry = namedEntry.extend({ id: pageId });
const resourceEntry = namedEntry.extend({ key: z.string().max(192), type: z.enum(resourceTypes) });
const pagesSchema = z.strictObject({ contentVersion: projectFormatVersion, pages: z.array(pageEntry).min(1).max(128), order: uiPageAssetOrderSchema });
const resourcesSchema = z.strictObject({ entries: z.array(resourceEntry), order: resourceAssetOrderSchema });
type ResourceEntry = z.infer<typeof resourceEntry>;
type PageEntry = z.infer<typeof pageEntry>;
type ResourceFolder = { id: string; name: string; parentId?: string };
type Indexed = { entry: ResourceEntry | PageEntry; label: string };
type Staged = Indexed & { bytes: Buffer };

const indexedName = (name: string) => Array.from(name.trim()).slice(0, 40).join('');
const basename = (name: string) => {
  const value = Array.from(name.replace(/[<>:"/\\|?*\x00-\x1f]/gu, '_')).slice(0, 28).join('').replace(/[. ]+$/u, '') || '未命名';
  return /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/iu.test(value) ? '_' + value : value;
};
const documentSlot = (name: string, key: string) => `${basename(name)}--${assetDocumentDigest(key).slice(0, 16)}`;
const pageKey = (entry: PageEntry) => uiPageContentKey(entry.id);
const indexKey = (entry: PageEntry | ResourceEntry) => 'id' in entry ? pageKey(entry) : entry.key;
const entryType = (entry: PageEntry | ResourceEntry) => 'id' in entry ? 'uiPage' : entry.type;

function folderDirectories(folders: readonly ResourceFolder[]) {
  const items = new Map(folders.map(folder => [folder.id, folder]));
  const folderRoot = `${rootName}/${categories.folder}`;
  return new Map(folders.map(folder => {
    const seen = new Set<string>(), segments: string[] = [];
    let node: ResourceFolder | undefined = folder;
    while (node && !seen.has(node.id)) {
      seen.add(node.id);
      segments.unshift(documentSlot(indexedName(node.name), `folder:${node.id}`));
      node = node.parentId ? items.get(node.parentId) : undefined;
    }
    const nested = `${folderRoot}/${segments.join('/')}`;
    return [folder.id, !node && nested.length <= 148 ? nested : `${folderRoot}/远层目录/${segments.at(-1)!}`];
  }));
}

function folderDescendants(folders: readonly ResourceFolder[], root: string): Set<string> {
  const children = new Map<string, string[]>();
  for (const { id, parentId } of folders) if (parentId) {
    const branch = children.get(parentId) ?? [];
    branch.push(id);
    children.set(parentId, branch);
  }
  const descendants = new Set([root]);
  for (const id of descendants) for (const child of children.get(id) ?? []) descendants.add(child);
  return descendants;
}

function indexFolders(entries: readonly ResourceEntry[]): ResourceFolder[] {
  return entries.filter(entry => entry.type === 'folder').map(entry => ({ id: entry.key.slice('folder:'.length), name: entry.name, parentId: entry.folderId }));
}

function documentDirectory(type: ResourceAssetType, key: string, name: string, folders: ReadonlyMap<string, string>, folderId?: string) {
  const parent = folders.get(type === 'folder' ? key.slice('folder:'.length) : folderId ?? '') ?? `${rootName}/${categories[type]}`;
  return type === 'folder' ? parent : `${parent}/${documentSlot(name, key)}`;
}

function documentPath(type: ResourceAssetType, key: string, name: string, sha256: string, folders: ReadonlyMap<string, string>, folderId?: string, storageVersion = resourceAssetStorageVersion) {
  if (storageVersion >= 6) return `.studio/resource-documents/${assetDocumentDigest(key)}/${sha256}${type === 'uiPage' ? '.vnsui.json' : '.vnsres.json'}`;
  const directory = documentDirectory(type, key, name, folders, folderId);
  const suffix = type === 'uiPage' ? '.vnsui.json' : '.vnsres.json';
  if (storageVersion === 2) return `${directory}/${sha256}${suffix}`;
  if (storageVersion === 3) return `${directory}/${basename(name)}--${sha256.slice(0, 16)}${suffix}`;
  return `${directory}/版本-${sha256.slice(0, 16)}/${basename(name)}${suffix}`;
}

function resourceKeyMatchesType(entry: ResourceEntry) {
  const prefix = entry.type === 'component' ? 'blueprint' : entry.type;
  return entry.key.startsWith(`${prefix}:`) && identity.safeParse(entry.key.slice(prefix.length + 1)).success;
}

export function isResourceAssetIndex(input: unknown): input is Record<string, unknown> & ({ pageBlueprintStorageVersion: 2 | 3 | 4 | 5 | 6 } | { resourceAssets: unknown }) {
  return assetDocumentRecord(input) && ([2, 3, 4, 5, resourceAssetStorageVersion].includes(input.pageBlueprintStorageVersion as number) || Object.hasOwn(input, 'resourceAssets'));
}

function indexManifest(input: Record<string, unknown>, bytes = Buffer.byteLength(JSON.stringify(input))) {
  if (input.schemaVersion !== resourceAssetDiskFormat || ![2, 3, 4, 5, resourceAssetStorageVersion].includes(input.pageBlueprintStorageVersion as number)) throw new UnsupportedProjectFormatError('不支持此工程资源索引的存储版本，请使用兼容的编辑器。');
  if (assetDocumentRecord(input.pageBlueprints) && !projectFormatVersion.safeParse(input.pageBlueprints.contentVersion).success) throw new UnsupportedProjectFormatError('此工程资源使用了不支持的工程内容版本。');
  const pages = pagesSchema.safeParse(input.pageBlueprints), resources = resourcesSchema.safeParse(input.resourceAssets);
  if (!pages.success || !resources.success) throw new Error('工程资源索引结构不完整。');
  const folders = indexFolders(resources.data.entries);
  if (folders.length > 512) throw new Error('工程资源文件夹超出索引上限。');
  const directories = folderDirectories(folders);
  const entries = [...pages.data.pages, ...resources.data.entries];
  if (new Set(entries.map(indexKey)).size !== entries.length) throw new Error('工程资源在索引中重复。');
  const locations = input.pageBlueprintStorageVersion === 6 ? resourceDocumentLocations(assetDocumentRecord(input.resourceSettings) && typeof input.resourceSettings.directory === 'string' ? input.resourceSettings.directory : 'assets', folders,
    entries.map(entry => ({ key: indexKey(entry), name: entry.name, folderId: entry.folderId, folder: entryType(entry) === 'folder', suffix: 'id' in entry ? '.vnsui.json' : '.vnsres.json' }))) : undefined;
  const keys = new Set<string>(), paths = new Set<string>(), indexed: Indexed[] = [];
  let total = bytes;
  for (const entry of entries) {
    const key = indexKey(entry), type = entryType(entry);
    if ('key' in entry && !resourceKeyMatchesType(entry) || entry.folderId && !directories.has(entry.folderId)) throw new Error('工程资源的稳定标识或文件夹路径无效。');
    if (keys.has(key) || paths.has(entry.file.toLowerCase()) || entry.file !== documentPath(type, key, entry.name, entry.sha256, directories, entry.folderId, input.pageBlueprintStorageVersion as number)) throw new Error('工程资源路径与稳定标识不符，或资源在索引中重复。');
    if (locations ? entry.location !== locations.get(key) : entry.location !== undefined) throw new Error('工程资源可见路径与文件夹不一致。');
    keys.add(key); paths.add(entry.file.toLowerCase()); total += entry.bytes;
    indexed.push({ entry, label: `${categories[type]}「${entry.name || key}」（${key}）` });
  }
  assertProjectSize(total);
  return { pages: pages.data, resources: resources.data, folders, indexed };
}

const uiDocument = (document: Extract<ResourceAssetDocument, { type: 'uiPage' }>) => ({ kind: 'vns-ui-blueprint', version: 1, ...document.data });
const documentBytes = (document: ResourceAssetDocument) => Buffer.from(assetDocumentJson(document.type === 'uiPage' ? uiDocument(document) : document));
const decodeDocument = (bytes: Buffer): unknown => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));

function uiDocumentData(id: string, value: unknown) {
  if (!assetDocumentRecord(value) || value.pageId !== id) throw new Error(`界面蓝图「${id}」的正文身份与索引不符。`);
  const { kind, version, ...data } = value;
  if (kind !== 'vns-ui-blueprint' || version !== 1) throw new UnsupportedProjectFormatError(`不支持界面蓝图「${id}」的文档版本。`);
  return data;
}

function resourceDocumentFromBytes(entry: PageEntry | ResourceEntry, bytes: Buffer): unknown {
  const value = decodeDocument(bytes);
  if ('id' in entry) return { kind: 'vns-resource', version: 1, key: pageKey(entry), type: 'uiPage', data: uiDocumentData(entry.id, value) };
  if (!assetDocumentRecord(value) || value.key !== entry.key || value.type !== entry.type) throw new Error(`工程资源「${entry.key}」的正文身份与索引不符。`);
  if (value.kind !== 'vns-resource' || value.version !== 1) throw new UnsupportedProjectFormatError(`不支持工程资源「${entry.key}」的文档版本。`);
  return value;
}

export async function readResourceAssetProject(file: string, input: Record<string, unknown>, manifestBytes?: number): Promise<Project> {
  const { pages, resources, indexed } = indexManifest(input, manifestBytes);
  const { pageBlueprintStorageVersion: _storage, pageBlueprints: _pages, resourceAssets: _resources, ...main } = input;
  const root = path.dirname(path.resolve(file)), documents = [];
  for (const item of indexed) documents.push(resourceDocumentFromBytes(item.entry, (await readIndexedProjectAsset(root, item)).bytes));
  try { return joinResourceAssetDocuments({ project: { ...main, schemaVersion: pages.contentVersion }, documents, order: resources.order, pageOrder: pages.order }); }
  catch (error) { throw new UnsupportedProjectFormatError(`不能完整还原工程资源，请保留工程和备份。${error instanceof Error ? error.message : ''}`); }
}

export function indexedResourceAssetFiles(input: Record<string, unknown>, manifestBytes?: number): Indexed[] {
  return indexManifest(input, manifestBytes).indexed;
}

function makeStagedAsset(folders: ReadonlyMap<string, string>, { document, name, folderId }: ResourceAssetDescriptor, storageVersion = resourceAssetStorageVersion): Staged {
  const bytes = documentBytes(document), sha256 = assetDocumentDigest(bytes);
  assertProjectSize(bytes.length);
  const parent = folderId && folders.has(folderId) ? folderId : undefined;
  const display = storageVersion >= 6 ? Array.from(name.trim()).slice(0, 80).join('') : indexedName(name);
  const common = { name: display, file: documentPath(document.type, document.key, display, sha256, folders, parent, storageVersion), bytes: bytes.length, sha256, ...(parent ? { folderId: parent } : {}) };
  const entry = document.type === 'uiPage' ? { ...common, id: document.data.pageId } : { ...common, key: document.key, type: document.type };
  return { entry: entry as Staged['entry'], bytes, label: `${categories[document.type]}「${name || document.key}」` };
}

export function prepareResourceAssetProject(project: Project, storageVersion = resourceAssetStorageVersion) {
  const split = splitResourceAssetDocuments(project);
  const folders = folderDirectories(project.contentBrowser?.folders ?? []);
  const files = [...split.entries.values()].map(descriptor => makeStagedAsset(folders, descriptor, storageVersion));
  if (storageVersion >= 6) {
    const locations = resourceDocumentLocations(project.resourceSettings?.directory ?? 'assets', project.contentBrowser?.folders ?? [], files.map(({ entry }) => ({ key: indexKey(entry), name: entry.name, folderId: entry.folderId, folder: entryType(entry) === 'folder', suffix: 'id' in entry ? '.vnsui.json' : '.vnsres.json' })));
    for (const { entry } of files) entry.location = locations.get(indexKey(entry));
  }
  const index = {
    ...split.project, schemaVersion: resourceAssetDiskFormat, pageBlueprintStorageVersion: storageVersion,
    pageBlueprints: { contentVersion: project.schemaVersion, pages: files.flatMap(({ entry }) => 'id' in entry ? [entry] : []), order: split.pageOrder },
    resourceAssets: { entries: files.flatMap(({ entry }) => 'key' in entry ? [entry] : []), order: split.order },
  };
  const contents = assetDocumentJson(index);
  indexManifest(index, Buffer.byteLength(contents));
  return { contents, files };
}

export interface ResourceAssetLocation { file: string; directory: boolean; temporary: boolean; modified?: boolean; pendingFile?: string; derived?: boolean }
export interface ResourceAssetLocationOptions { projectFile?: string | null; snapshotRoot: string; guard?: () => void | Promise<void> }

async function savedLocation(projectFile: string, project: Project, key: string, desired: Staged, members: Staged[], guard?: ResourceAssetLocationOptions['guard']) {
  const root = path.dirname(path.resolve(projectFile));
  try {
    const source = await readProjectFileBytes(projectFile);
    if (!source) return;
    const saved: unknown = JSON.parse(source.bytes.toString('utf8'));
    if (!assetDocumentRecord(saved) || saved.id !== project.id) return;
    const unchanged = async () => await readProjectFileToken(projectFile) === projectFileToken(source.stat);
    const unpublished = async () => await unchanged() ? { published: false as const } : undefined;
    const current = async () => {
      await guard?.();
      if (!await unchanged()) throw new Error('定位期间已保存工程发生变化，请重新选择资源。');
    };
    let index = saved;
    let expansion: ReturnType<typeof prepareResourceAssetProject> | undefined;
    let verifySource: (() => Promise<boolean>) | undefined;
    if (saved.pageBlueprintStorageVersion !== resourceAssetStorageVersion) {
      const { readPublishedProjectSource } = await import('./published-project-source');
      const { parseProject } = await import('./project-store');
      const published = await readPublishedProjectSource(projectFile);
      await current();
      if (!published.bytes.equals(source.bytes)) throw new Error('读取期间已保存工程发生变化，请重新选择资源。');
      const stored = parseProject(published.value).project;
      ensureAssetAssignments(stored);
      expansion = prepareResourceAssetProject(stored);
      index = JSON.parse(expansion.contents) as Record<string, unknown>;
      verifySource = published.unchanged;
    }
    const { indexed, folders } = indexManifest(index);
    const byKey = new Map(indexed.map(item => [indexKey(item.entry), item]));
    const match = byKey.get(key);
    if (!match) return unpublished();
    let modified = match.entry.sha256 !== desired.entry.sha256 || match.entry.bytes !== desired.entry.bytes || match.entry.name !== desired.entry.name || match.entry.folderId !== desired.entry.folderId || match.entry.location !== desired.entry.location;
    const descendants = entryType(desired.entry) === 'folder' ? folderDescendants(folders, key.slice('folder:'.length)) : undefined;
    const previousMembers = descendants ? indexed.filter(({ entry }) => indexKey(entry) !== key && entry.folderId && descendants.has(entry.folderId)) : [];
    modified ||= previousMembers.length !== members.length || members.some(({ entry }) => {
      const previous = byKey.get(indexKey(entry))?.entry;
      return !previous || previous.sha256 !== entry.sha256 || previous.bytes !== entry.bytes || previous.name !== entry.name || previous.folderId !== entry.folderId || previous.location !== entry.location;
    });
    if (expansion) {
      const { prepareResourceDirectory, verifyPublishedResourceDirectory } = await import('./resource-directory-publish');
      await current();
      if (!await verifyPublishedResourceDirectory(root, project.id, expansion.contents)) {
        const directory = await prepareResourceDirectory(root, project.id, expansion.contents, expansion.files, projectFile);
        await directory.publish(current);
      }
      if (!await verifySource!()) throw new Error('原工程资源在展开期间发生变化，请重新核对。');
    }
    const result = path.join(root, ...match.entry.location!.split('/'));
    if (entryType(desired.entry) === 'folder') await checkPlainResourcePath(result, 'directory');
    else await readIndexedProjectAsset(root, { ...match, entry: { ...match.entry, file: match.entry.location! } });
    await current();
    return { published: true as const, file: result, storageVersion: resourceAssetStorageVersion, modified, derived: !!expansion };
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof ProjectSizeError || error instanceof UnsupportedProjectFormatError) return;
    throw error;
  }
}

export async function locateResourceAsset(project: Project, key: string, { projectFile, snapshotRoot, guard }: ResourceAssetLocationOptions): Promise<ResourceAssetLocation> {
  await guard?.();
  const entries = splitResourceAssetDocuments(project).entries;
  const descriptor = entries.get(key) ?? resourceAssetDocumentOwner(entries, key) ?? (key.startsWith('package-graph:') ? projectResourceDocument(project, key) : undefined);
  if (!descriptor) throw new Error('此资源已不存在，或应从素材原文件定位。');
  const folders = project.contentBrowser?.folders ?? [], directories = folderDirectories(folders);
  const document = descriptor.document, directory = document.type === 'folder';
  const all = prepareResourceAssetProject(project).files;
  const desired = all.find(item => indexKey(item.entry) === document.key) ?? makeStagedAsset(directories, descriptor);
  desired.entry.location ??= resourceDocumentLocations(project.resourceSettings?.directory ?? 'assets', folders, [{ key: document.key, name: descriptor.name, folderId: descriptor.folderId, suffix: '.vnsres.json' }]).get(document.key);
  const target = (file: string, temporary: boolean, storageVersion = resourceAssetStorageVersion) => ({
    file: directory && storageVersion < 6 ? storageVersion >= 4 ? path.dirname(path.dirname(file)) : path.dirname(file) : file, directory, temporary,
  });
  const members: Staged[] = [];
  if (document.type === 'folder') {
    const descendants = folderDescendants(folders, document.data.id);
    for (const item of all) if (indexKey(item.entry) !== key && item.entry.folderId && descendants.has(item.entry.folderId)) members.push(item);
  }
  let pendingFile: string | undefined;
  if (projectFile) {
    const saved = await savedLocation(projectFile, project, document.key, desired, members, guard);
    if (saved) pendingFile = path.join(path.dirname(path.resolve(projectFile)), ...desired.entry.location!.split('/'));
    if (saved?.published) {
      const location = target(saved.file, false, saved.storageVersion);
      return { ...location, ...(saved.modified ? { modified: true } : {}), ...(pendingFile !== location.file ? { pendingFile } : {}), ...(saved.derived ? { derived: true } : {}) };
    }
  }
  const files = [desired, ...members];
  assertProjectSize(files.reduce((total, item) => total + item.bytes.length, 0));
  const base = path.resolve(snapshotRoot);
  await guard?.();
  await checkPlainResourcePath(base, 'directory', 'create');
  const root = await fs.realpath(base);
  const fingerprint = assetDocumentDigest([project.id, ...files.map(item => item.entry.file + item.entry.location)].join('\n')).slice(0, 24);
  const snapshot = path.join(root, `resource-${fingerprint}`);
  await checkPlainResourcePath(snapshot, 'directory', 'create');
  for (const item of files.filter(item => entryType(item.entry) === 'folder')) await checkPlainResourcePath(path.join(snapshot, ...item.entry.location!.split('/')), 'directory', 'create');
  const staged = await stageProjectAssetFiles(snapshot, files.filter(item => entryType(item.entry) !== 'folder').map(item => ({ ...item, entry: { ...item.entry, file: item.entry.location! } })));
  try { await staged.verify(); }
  catch (error) { await staged.rollback(); throw error; }
  return { ...target(path.join(snapshot, ...desired.entry.location!.split('/')), true), ...(pendingFile ? { pendingFile } : {}) };
}
