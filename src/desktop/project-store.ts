import { createReadStream, promises as fs, type BigIntStats } from 'node:fs';
import { parseTimedGif } from '../core/timed-gif';
import { assertProjectUiObjects } from '../core/ui-authored-objects';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { assetFiles, blueprintNodeSchema, projectSchema, type Asset, type AssetCategory, type Project } from '../core/model';
import { assetCategoryNames, ensureAssetAssignments, ensureResourceFolders, inferAssetCategory } from '../core/asset-library';
import type { ProjectDiskRevision, ProjectRecoveryOptions, ProjectRecoverySnapshot, ProjectRecoveryStamp, ProjectSession } from '../core/bridge';
import { parseRecoveryProjectData, projectDraftSchema, projectRecoveryOptionsSchema } from '../core/project-draft-schema';
import { checkProjectFormatError, projectFormatVersion, requireProjectFormat, UnsupportedProjectFormatError, withStoredTextFormat } from '../core/project-format';
import { unknownProjectFeatures } from '../core/format/feature-catalog';
import { runtimeExtensionStorageDirectory } from '../core/runtime-extension-schema';
import { copyProjectRuntimeExtensions, runtimeExtensionCacheKey, runtimeExtensionFingerprint } from './runtime-extension-library';
import { sameProjectValue } from '../core/project-history';
import { pngMetadataAsync, withPortraitMetadata } from './image-metadata';
import { planResourceLayout } from './resource-layout';
import { relativeResourcePath, resolveResourcePath, storedResourceName } from './resource-paths';
import { relocateProjectAssets, type AssetRelocation } from '../core/asset-relocation';
import { extensionMediaDigest, isExtensionMediaPath } from '../core/extension-package';
import { isResolvedSharedMedia } from './shared-extension-media';
import { indexedProjectDocuments, isPageAssetIndex, readPageAssetProject } from './ui-page-asset-store';
import { prepareResourceAssetProject } from './resource-asset-store';
import { stageProjectAssetFiles } from './project-asset-files';
import { prepareResourceDirectory, verifyPublishedResourceDirectory } from './resource-directory-publish';
import { resourceFolderPaths } from '../core/resource-directory';
import { checkResourceLinksAsync } from './asset-local-path';
import { planManagedImportAssets } from './managed-import-assets';
import { assertProjectDiskRevision, assertProjectSize, MAX_PROJECT_RECOVERY_BYTES, projectDiskRevision, projectFileToken, ProjectSaveConflictError, ProjectSizeError, publishedProjectFileStat, readProjectDiskRevision, readProjectFileBytes, readProjectFileToken, removeOwnedProjectRecovery, stillAtProjectRevision } from './project-disk-revision';

export const PROJECT_FILENAME = 'project.vns.json';

export function containedPath(root: string, relative: string): string {
  if (!relative || path.isAbsolute(relative) || path.win32.isAbsolute(relative) || relative.includes('\0')) throw new Error('资源必须使用项目内的相对路径。');
  const segments = relative.replaceAll('\\', '/').split('/');
  if (segments.some(part => part === '..' || part.includes(':'))) throw new Error('资源路径不能离开项目目录。');
  const resolved = path.resolve(root, ...segments);
  const boundary = path.resolve(root) + path.sep;
  if (!resolved.toLowerCase().startsWith(boundary.toLowerCase())) throw new Error('资源路径无效。');
  return resolved;
}

/** External paths are explicitly recorded on imported assets, never supplied by a URL. */
export function assetSourcePath(root: string, asset: Asset, relative = asset.path): string {
  if (!assetFiles(asset).includes(relative)) throw new Error('文件不属于此素材。');
  containedPath(root, relative);
  const external = asset.externalFiles?.[relative] ?? (relative === asset.path ? asset.externalPath : undefined);
  if (!external) return resolveResourcePath(root, relative, asset.id);
  if (!path.isAbsolute(external) || external.includes('\0')) throw new Error('引用素材需要有效的绝对路径。');
  return path.resolve(external);
}

type AtomicFileGuard = () => Promise<'create-only' | void>;

async function replaceAtomicFile(temporary: string, file: string, guard?: AtomicFileGuard, createOnly = false) {
  const retryDelays = [10, 25, 50, 100, 200, 400];
  for (let attempt = 0; ; attempt++) {
    const mode = await guard?.();
    if (createOnly || mode === 'create-only') return publishNewAtomicFile(temporary, file);
    try { await fs.rename(temporary, file); break; }
    catch (error) {
      if (!['EPERM', 'EACCES', 'EBUSY'].includes((error as NodeJS.ErrnoException).code ?? '') || attempt >= retryDelays.length) throw error;
      await delay(retryDelays[attempt]);
    }
  }
}

async function publishNewAtomicFile(temporary: string, file: string) {
  try { await fs.link(temporary, file); }
  catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? '';
    if (['ENOTSUP', 'EOPNOTSUPP', 'ENOSYS'].includes(code)) throw new Error('此目录的文件系统不支持安全新建工程，请另选保存位置。', { cause: error });
    throw error;
  }
  await fs.unlink(temporary).catch(() => undefined);
}

export async function atomicWrite(file: string, contents: string, createDirectory = true, guard?: AtomicFileGuard): Promise<void> {
  await writeAtomicFile(file, contents, createDirectory, guard);
}

async function writeAtomicFile(file: string, contents: string, createDirectory: boolean, guard?: AtomicFileGuard, stamp?: boolean, createOnly = false): Promise<BigIntStats | undefined> {
  if (createDirectory) await fs.mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  let handle, created = false;
  try {
    handle = await fs.open(temporary, 'wx');
    created = true;
    await handle.writeFile(contents, 'utf8');
    await handle.sync();
    await handle.close();
    handle = undefined;
    const staged = stamp ? await fs.stat(temporary, { bigint: true }) : undefined;
    await replaceAtomicFile(temporary, file, guard, createOnly);
    return staged;
  } catch (error) {
    await handle?.close().catch(() => undefined);
    if (created) await fs.rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
}

export { UnsupportedProjectFormatError };
const supportedBlueprintNodeTypes = new Set<string>(blueprintNodeSchema.shape.type.options);
function checkBlueprintFormat(source: Record<string, unknown>) {
  for (const collection of ['blueprints', 'timelinePresets']) {
    const graphs = source[collection]; if (!Array.isArray(graphs)) continue;
    for (const [graphIndex, graph] of graphs.entries()) {
      if (!graph || typeof graph !== 'object' || !Array.isArray(graph.nodes)) continue;
      for (const [nodeIndex, node] of graph.nodes.entries()) {
        if (node && typeof node === 'object' && typeof node.type === 'string' && !supportedBlueprintNodeTypes.has(node.type)) {
          throw new UnsupportedProjectFormatError(`项目包含暂不支持的蓝图节点类型“${node.type}”（${collection}.${graphIndex}.nodes.${nodeIndex}）。原文件保持不变，不会自动用旧备份替换，请使用支持该节点的编辑器。`);
        }
      }
    }
  }
}

function checkProjectFormat(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object') throw new Error('项目文件不是有效的对象。');
  const source = input as Record<string, unknown>;
  if (isPageAssetIndex(input)) throw new UnsupportedProjectFormatError('这是分文件保存的工程。请从原目录打开 project.vns.json，便携导出需包含完整工程数据。');
  if (!projectFormatVersion.safeParse(source.schemaVersion).success) throw new UnsupportedProjectFormatError('工程格式不受支持，请手动更新工程或使用原编辑器导出当前格式；原文件和备份保持不变。');
  if (source.requiredFeatures !== undefined) {
    if (!Array.isArray(source.requiredFeatures)) throw new UnsupportedProjectFormatError('工程能力声明格式不受支持，原文件和备份保持不变，不会自动用旧备份替换。');
    if (source.requiredFeatures.some(item => typeof item !== 'string')) throw new UnsupportedProjectFormatError('工程能力声明包含无效项，原文件和备份保持不变，不会自动用旧备份替换。');
    const unknownFeatures = unknownProjectFeatures(source.requiredFeatures);
    if (unknownFeatures.length) throw new UnsupportedProjectFormatError(`工程声明了暂不支持的能力“${unknownFeatures[0]}”，原文件和备份保持不变，不会自动用旧备份替换。`);
  }
  if (source.extensions !== undefined && (!source.extensions || typeof source.extensions !== 'object' || !('formatVersion' in source.extensions) || source.extensions.formatVersion !== 2)) throw new UnsupportedProjectFormatError('扩展记录必须使用当前格式 2，请手动更新扩展；原文件和备份保持不变。');
  checkBlueprintFormat(source);
  return source;
}
export function parseProject(input: unknown, mode: 'save' | 'recovery' = 'save'): { project: Project } {
  const source = checkProjectFormat(input);
  const result = mode === 'recovery' ? parseRecoveryProjectData(source) : projectSchema.safeParse(source);
  if (!result.success) {
    checkProjectFormatError(result.error);
    const first = result.error.issues[0];
    throw new Error(`项目数据无效：${first.path.join('.')} ${first.message}`);
  }
  assertProjectUiObjects(result.data);
  return { project: result.data };
}

async function readJson(file: string, includePages = false): Promise<unknown> {
  const source = await readProjectFileBytes(file);
  if (!source) throw new Error('项目文件不存在。');
  const raw: unknown = JSON.parse(source.bytes.toString('utf8'));
  return includePages ? readPageAssetProject(file, raw, source.bytes.length) : raw;
}

export interface StoredProjectRecovery {
  savedAt: number;
  modified: string;
  project: unknown;
  projectDirty?: unknown;
  stamp: ProjectRecoveryStamp;
}

export async function readStoredProjectRecovery(file: string): Promise<StoredProjectRecovery | null> {
  const source = await readProjectFileBytes(`${file}.autosave`, MAX_PROJECT_RECOVERY_BYTES);
  if (!source) return null;
  const candidate = JSON.parse(source.bytes.toString('utf8')) as StoredProjectRecovery | null;
  if (!candidate || typeof candidate !== 'object' || typeof candidate.savedAt !== 'number' || !Number.isFinite(candidate.savedAt) || candidate.savedAt < 0 || candidate.projectDirty !== undefined && typeof candidate.projectDirty !== 'boolean') throw new Error('工程恢复副本的时间或状态无效。');
  if ('uiDraft' in candidate) throw new UnsupportedProjectFormatError('独立界面草稿格式已停用，请手动处理原恢复文件。');
  return { ...candidate, modified: source.stat.mtimeNs.toString(), stamp: { file: path.resolve(file + '.autosave'), token: projectFileToken(source.stat) } };
}

export function storedRecoveryProjectId(recovery: StoredProjectRecovery | null): string | undefined {
  if (!recovery?.project || typeof recovery.project !== 'object' || !('id' in recovery.project)) return;
  return typeof recovery.project.id === 'string' ? recovery.project.id : undefined;
}

export function storedRecoveryStampForProject(recovery: StoredProjectRecovery | null, projectId: string): ProjectRecoveryStamp | undefined {
  if (!recovery || storedRecoveryProjectId(recovery) !== projectId) return undefined;
  try { parseProject(recovery.project, 'recovery'); return recovery.stamp; }
  catch { return undefined; }
}

export async function loadProject(file: string, expectedProjectId?: string, storedRecovery?: StoredProjectRecovery | null): Promise<ProjectSession> {
  let project: Project | undefined;
  let resourceDirectoryNotice: string | undefined;
  let originalError: unknown;
  let indexProjectId: string | undefined;
  let diskRevision: ProjectDiskRevision | null | undefined;
  try {
    const source = await readProjectFileBytes(file);
    diskRevision = source ? projectDiskRevision(source.stat, source.bytes) : null;
    if (!source) throw new Error('项目文件不存在。');
    const data: unknown = JSON.parse(source.bytes.toString('utf8'));
    if (isPageAssetIndex(data) && typeof data.id === 'string') indexProjectId = data.id;
    ({ project } = parseProject(await readPageAssetProject(file, data, source.bytes.length)));
    if (isPageAssetIndex(data) && data.pageBlueprintStorageVersion === 6) {
      try {
        if (!await verifyPublishedResourceDirectory(path.dirname(file), project.id, source.bytes.toString('utf8'))) resourceDirectoryNotice = '工程内容已完整读取；资源目录上次未同步完成，再次保存可重试。';
      } catch { resourceDirectoryNotice = '磁盘资源文件已被外部修改或缺失，当前使用最后保存的内部版本。原文件保持不变，保存前请解决冲突或另存。'; }
    }
  } catch (error) {
    if (error instanceof UnsupportedProjectFormatError) throw error;
    if (error instanceof ProjectSizeError) diskRevision = await readProjectDiskRevision(file).catch(() => undefined);
    originalError = error;
  }
  let recovered = false;
  let undoDisk: Project | undefined, recoveryNotice: string | undefined;
  let undoDirty = false;
  let recoveredProjectDirty: boolean | undefined;
  let recoveryStamp: ProjectRecoveryStamp | undefined;
  try {
    const auto = storedRecovery === undefined ? await readStoredProjectRecovery(file) : storedRecovery;
    const savedMtime = diskRevision?.mtimeMs ?? (diskRevision === undefined ? (await fs.stat(file).catch(() => ({ mtimeMs: 0 }))).mtimeMs : 0);
    const id = project?.id ?? indexProjectId ?? expectedProjectId;
    const sameProject = !id || storedRecoveryProjectId(auto) === id;
    // Old or unrelated recovery data must not block the valid primary file.
    const currentSidecar = !diskRevision || !auto || savedMtime > Date.now() || BigInt(auto.modified) >= BigInt(diskRevision.modified);
    if (auto && sameProject && currentSidecar && auto.savedAt > savedMtime) {
      const candidate = parseProject(auto.project, 'recovery');
      const different = project ? !sameProjectValue(project, candidate.project) : diskRevision !== null;
      undoDirty = auto.projectDirty !== false || different;
      if (project && different) undoDisk = project;
      recoveredProjectDirty = undoDirty;
      project = candidate.project; recovered = true;
      recoveryStamp = auto.stamp;
    } else if (id) recoveryStamp = storedRecoveryStampForProject(auto, id);
  } catch (error) {
    checkProjectFormatError(error);
    recoveryNotice = '自动恢复文件无法完整读取，已保留原件；当前打开的是可用的工程副本。';
  }
  if (!project) {
    try {
      const previous = `${file}.previous`;
      const candidate = parseProject(await readJson(previous, true));
      if (indexProjectId && candidate.project.id !== indexProjectId) throw new Error('旧备份属于另一部作品。');
      project = candidate.project; recovered = true;
      if (indexProjectId) recoveryNotice = '当前工程资源未能完整读取，已打开上一份完整工程备份。请核对工程文件，或将恢复内容另存。';
    }
    catch (error) { if (error instanceof UnsupportedProjectFormatError) throw error; throw originalError ?? new Error('无法读取项目及其备份。'); }
  }
  if (expectedProjectId && project.id !== expectedProjectId) throw new Error('选择的文件属于另一个工程，请选择原工程移动后的文件。');
  const root = path.dirname(file);
  const hasRetiredScripts = project.runtimeExtensions?.length || project.assets.some(asset => asset.kind === 'script' || /\.rpy$/i.test(asset.path))
    || project.minigames.some(game => game.script) || project.blueprints.some(graph => graph.native) || project.timelinePresets?.some(graph => graph.native);
  const scriptNotice = hasRetiredScripts ? '已保留旧版 Ren’Py 扩展和脚本数据。Godot 无法执行旧脚本，请在作品检查中查看需要替换的调用。' : undefined;
  const compatibilityNotice = [recoveryNotice, resourceDirectoryNotice, scriptNotice].filter(Boolean).join('\n');
  project = relocateProjectAssets(project, project.assets.filter(asset => !asset.externalPath && !Object.keys(asset.externalFiles ?? {}).length).map(asset => ({ assetId: asset.id, files: Object.fromEntries(assetFiles(asset).map(relative => [relative, storedResourceName(root, relative, asset.id)])) })));
  ensureAssetAssignments(project);
  project = await withPortraitMetadata(project, root);
  return { project, path: file, recovered,
    diskRevision,
    ...(recoveryStamp ? { recoveryStamp } : {}),
    ...(compatibilityNotice ? { compatibilityNotice } : {}),
    ...(undoDisk ? { recoveryUndo: { project: undoDisk, dirty: false } } : {}),
    ...(recoveredProjectDirty !== undefined ? { recoveredProjectDirty } : {}),
  };
}

async function fileDigest(file: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

async function planProjectFiles(project: Project, sourceDir: string, destinationDir: string) {
  const signing = ['android.keystore', 'bundle.keystore', 'signing-manifest.json']
    .map(name => `.studio/${project.id}/android-signing/${name}`);
  const plan: { source: string; destination: string; conflict: string; expected?: string }[] = [];
  const sources = new Map<string, string>();
  const baselineFiles = project.extensions?.installed.flatMap(extension => extension.resources.flatMap(resource => resource.kind === 'asset' ? assetFiles(resource.baseline) : [])) ?? [];
  // Validate the entire copy before touching destination content. A template or
  // save-as can share a directory with another work's assets and signing keys.
  for (const relative of new Set([...signing, ...baselineFiles, ...project.assets.flatMap(asset => assetFiles(asset).filter(relative => !asset.externalFiles?.[relative] && !(relative === asset.path && asset.externalPath)))])) {
    const source = resolveResourcePath(sourceDir, relative), destination = containedPath(destinationDir, relative);
    const optional = signing.includes(relative);
    const stat = await fs.stat(source).catch(error => {
      if (optional && error.code === 'ENOENT') return undefined;
      throw new Error(`无法复制工程文件“${relative}”：${error.message}`);
    });
    if (!stat) continue;
    if (!stat.isFile()) throw new Error(`工程文件“${relative}”不是普通文件。`);
    sources.set(relative, source);
    const expected = extensionMediaDigest(relative);
    if (expected && await fileDigest(source) !== expected) throw new Error(`扩展素材已改变或损坏：${relative}。请从原扩展恢复后再另存。`);
    const conflict = optional ? '目标文件夹已存在不同的 Android 签名，请另选工程保存目录。'
      : `目标文件夹中存在内容不同的同名素材“${relative}”，请另选工程保存目录。`;
    const existing = await fs.stat(destination).catch(error => { if (error.code === 'ENOENT') return undefined; throw error; });
    if (existing) {
      if (!existing.isFile() || existing.size !== stat.size || await fileDigest(source) !== await fileDigest(destination)) throw new Error(conflict);
    } else plan.push({ source, destination, conflict, expected });
  }
  return { sources, copy: async () => {
    for (const { source, destination, conflict, expected } of plan) {
      await fs.mkdir(path.dirname(destination), { recursive: true });
      try { await fs.copyFile(source, destination, fs.constants.COPYFILE_EXCL); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        if (await fileDigest(source) !== await fileDigest(destination)) throw new Error(conflict);
      }
      if (expected && await fileDigest(destination) !== expected) throw new Error('复制扩展素材时文件已改变，请从原扩展恢复后再另存。');
    }
  } };
}

export function serializeProjectForSave(project: Project): string {
  const contents = JSON.stringify(project, null, 2) + '\n';
  assertProjectSize(Buffer.byteLength(contents));
  return contents;
}

function parseProjectForWrite(input: unknown, mode: 'save' | 'recovery' = 'save'): Project {
  const source = checkProjectFormat(input), text = source.scriptText;
  const schemaVersion = text && typeof text === 'object' && 'content' in text && typeof text.content === 'string'
    ? withStoredTextFormat({ schemaVersion: source.schemaVersion as Project['schemaVersion'], scriptText: { content: text.content } }).schemaVersion
    : source.schemaVersion;
  return parseProject(schemaVersion === source.schemaVersion ? source : { ...source, schemaVersion }, mode).project;
}

export async function publishProjectFile(file: string, contents: string, guard?: () => Promise<void>, createOnly = false): Promise<ProjectDiskRevision> {
  const staged = (await writeAtomicFile(file, contents, false, guard, true, createOnly).catch(async error => {
    if (!createOnly || (error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    const token = await readProjectFileToken(file);
    throw new ProjectSaveConflictError(file, token ? await readProjectDiskRevision(file) : null);
  }))!;
  const verified = await publishedProjectFileStat(file, staged);
  const revision = projectDiskRevision(verified ?? staged, contents);
  return verified ? revision : { ...revision, changed: undefined };
}

export interface ProjectSaveOptions { portable?: boolean; managedSourceDirectory?: string }

async function copyRetiredExtensions(project: Project, original: string, destination: string) {
  const missing: string[] = [];
  for (const manifest of project.runtimeExtensions ?? []) {
    try { await copyProjectRuntimeExtensions({ runtimeExtensions: [manifest] }, original, destination); }
    catch (error) {
      const failure = error as NodeJS.ErrnoException;
      if (failure.code !== 'ENOENT' || failure.syscall !== 'lstat' || !failure.path) throw error;
      const directory = path.join(original, runtimeExtensionStorageDirectory);
      const absentSource = failure.path === directory || failure.path === path.join(directory, runtimeExtensionFingerprint(manifest));
      const absentCache = path.basename(failure.path) === 'runtime' || path.basename(failure.path) === runtimeExtensionCacheKey(manifest);
      if (!absentSource && !absentCache) throw error;
      missing.push(manifest.name);
    }
  }
  return missing;
}

export async function saveProject(file: string, project: Project, sourceDir?: string, beforeCommit?: () => Promise<void>, expectedRevision?: ProjectDiskRevision | null, expectedRecovery?: ProjectRecoveryStamp, options: ProjectSaveOptions = {}): Promise<ProjectSession & { deferRecoveryCleanup?: true }> {
  let valid = parseProjectForWrite(project);
  const dir = path.dirname(path.resolve(file));
  const original = sourceDir && path.resolve(sourceDir) !== dir ? path.resolve(sourceDir) : undefined;
  const guard = expectedRevision === undefined ? undefined : () => assertProjectDiskRevision(file, expectedRevision);
  await guard?.();
  if (original) {
    valid = relocateProjectAssets(valid, valid.assets.filter(asset => !asset.externalPath && !Object.keys(asset.externalFiles ?? {}).length).map(asset => ({ assetId: asset.id, files: Object.fromEntries(assetFiles(asset).map(relative => [relative, isExtensionMediaPath(relative) ? relative : relativeResourcePath(original, resolveResourcePath(original, relative, asset.id))])) })));
  }
  ensureAssetAssignments(valid);
  const copies = original ? await planProjectFiles(valid, original, dir) : undefined;
  const managed = await planManagedImportAssets(valid, dir, options.managedSourceDirectory);
  if (managed) valid = managed.project;
  const layout = valid.resourceSettings?.syncFolders === false ? undefined : await planResourceLayout(dir, valid, original, copies?.sources, managed?.sources);
  if (layout) valid = layout.project;
  if (valid.schemaVersion < 10) {
    const baselineFiles = valid.extensions?.installed.flatMap(extension => extension.resources.flatMap(resource => resource.kind === 'asset' ? assetFiles(resource.baseline) : [])) ?? [];
    const files = new Set([...baselineFiles, ...valid.assets.flatMap(asset => assetFiles(asset).filter(relative => !asset.externalFiles?.[relative] && !(relative === asset.path && asset.externalPath)))]);
    for (const relative of files) {
      try { if (!copies?.sources.has(relative) && isResolvedSharedMedia(dir, relative)) { requireProjectFormat(valid, 10); break; } }
      catch { continue; }
    }
  }
  const portableContents = serializeProjectForSave(valid);
  const { contents, files } = options.portable ? { contents: portableContents, files: [] } : prepareResourceAssetProject(valid);
  await guard?.();
  const backup = `${file}.previous.${randomUUID()}.bak`;
  let stagedBackup = false, diskRevision: ProjectDiskRevision;
  let prepared: Awaited<ReturnType<NonNullable<typeof layout>['prepare']>> | undefined;
  let documents: Awaited<ReturnType<typeof stageProjectAssetFiles>> | undefined;
  let visible: Awaited<ReturnType<typeof prepareResourceDirectory>> | undefined;
  let missingExtensions: string[] = [];
  try {
    await fs.mkdir(dir, { recursive: true });
    if (!options.portable) visible = await prepareResourceDirectory(dir, valid.id, contents, files, file);
    if (original) {
      await copies?.copy();
      missingExtensions = await copyRetiredExtensions(valid, original, dir);
    }
    await createResourceDirectories(dir, valid);
    await managed?.copy();
    prepared = await layout?.prepare();
    await beforeCommit?.();
    if (expectedRevision !== null) {
      try { await fs.copyFile(file, backup, fs.constants.COPYFILE_EXCL); stagedBackup = true; }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    }
    if (expectedRevision && (!stagedBackup || await fileDigest(backup) !== expectedRevision.sha256)) throw new ProjectSaveConflictError(file, await readProjectDiskRevision(file));
    const previous = stagedBackup ? await readProjectFileBytes(backup).then(source => source && { value: JSON.parse(source.bytes.toString('utf8')) as unknown, bytes: source.bytes.length })
      .catch(error => { if (error instanceof SyntaxError || error instanceof ProjectSizeError) return null; throw error; }) : null;
    const indexToken = files.length ? await readProjectFileToken(file) : null;
    const stagedDocuments = await stageProjectAssetFiles(dir, files, indexedProjectDocuments(previous?.value, previous?.bytes), async () => await readProjectFileToken(file) === indexToken);
    documents = stagedDocuments;
    await guard?.();
    await beforeCommit?.();
    diskRevision = await publishProjectFile(file, contents, async () => { await stagedDocuments.verify(); await managed?.verify(); await visible?.verify(); await guard?.(); }, expectedRevision === null);
  } catch (error) {
    if (stagedBackup) await fs.rm(backup, { force: true }).catch(() => undefined);
    await documents?.rollback();
    await managed?.rollback();
    throw error;
  }
  const notices: string[] = [];
  try {
    const retained = await visible?.publish(async () => {
      if (!await stillAtProjectRevision(file, diskRevision)) throw new Error('同步资源目录期间主工程已被外部修改。');
    });
    if (retained?.length) notices.push(`工程已保存，部分旧资源文件被外部修改，未清除：${retained.join('、')}`);
  } catch (error) { notices.push(`工程内容已安全保存，但可见资源目录尚未同步完成。再次保存可重试；内部备份保持完整。${error instanceof Error ? error.message : String(error)}`); }
  let deferRecoveryCleanup = false;
  if (stagedBackup) {
    try { await replaceAtomicFile(backup, `${file}.previous`); }
    catch { deferRecoveryCleanup = true; notices.push(`工程已保存，但无法轮换旧备份。保存前的原文件保留在：${backup}。自动恢复稿也未清理。`); }
  }
  if (!notices.length) {
    try {
      const removed = await removeOwnedProjectRecovery(file, expectedRecovery, async () => {
        if (!await stillAtProjectRevision(file, diskRevision)) throw new Error('已发布的工程被外部修改。');
      });
      if (!removed) {
        notices.push(`工程已保存；外部或未核对的自动恢复稿保持原样：${file}.autosave。`);
      }
    } catch { deferRecoveryCleanup = true; notices.push(`工程已保存，但未能清理自动恢复稿：${file}.autosave。`); }
  }
  const retained = await prepared?.finish().catch(() => {
    notices.push('工程已保存，但未能完成旧素材路径清理。请先核对资源位置。');
    return [];
  }) ?? [];
  const byAsset = new Map<string, AssetRelocation>();
  for (const relocation of [...managed?.relocations ?? [], ...prepared?.relocations ?? []]) {
    const before = byAsset.get(relocation.assetId);
    byAsset.set(relocation.assetId, { ...before, ...relocation, files: { ...before?.files, ...relocation.files } });
  }
  const relocations = [...byAsset.values()];
  if (missingExtensions.length) notices.push('原工程和本机未找到以下已停用的 Ren’Py 扩展文件，另存时已保留清单和蓝图引用：' + missingExtensions.join('、'));
  return { project: valid, path: file, recovered: false, diskRevision, ...(deferRecoveryCleanup ? { deferRecoveryCleanup: true } : {}), ...(notices.length ? { compatibilityNotice: notices.join('\n') } : {}), ...(relocations.length ? { assetRelocations: relocations } : {}), ...(prepared?.relocations.length || prepared?.skipped.length ? { resourceReport: { moved: prepared.relocations.length, skipped: prepared.skipped, retained } } : {}) };
}

const preparedProjectRecovery = Symbol('validated project recovery');
export type PreparedProjectRecovery = Readonly<ProjectRecoverySnapshot> & { readonly clear: boolean; readonly [preparedProjectRecovery]: true };

export function prepareProjectRecovery(input: unknown, rawOptions: unknown = {}, validation?: (stage: 'project' | 'options', milliseconds: number) => void): PreparedProjectRecovery {
  let started = performance.now();
  const project = parseProjectForWrite(input, 'recovery');
  validation?.('project', performance.now() - started);
  started = performance.now();
  const options = projectRecoveryOptionsSchema.parse(rawOptions ?? {});
  if (options.clear && options.projectDirty === true) throw new Error('恢复内容仍有未保存的修改，不能同时清除。');
  validation?.('options', performance.now() - started);
  return { project, projectDirty: options.projectDirty ?? true, clear: options.clear === true, [preparedProjectRecovery]: true };
}

export function serializeProjectRecovery({ project, projectDirty }: PreparedProjectRecovery, savedAt = Date.now()) {
  const contents = JSON.stringify({ savedAt, project, projectDirty });
  assertProjectSize(Buffer.byteLength(contents), MAX_PROJECT_RECOVERY_BYTES);
  return { contents, savedAt };
}

export class RecoveryLocationChangedError extends Error {
  constructor() { super('磁盘工程或恢复稿已在外部改变，原位置的恢复稿保持不变。'); }
}

export async function writeProjectRecovery(file: string, content: ReturnType<typeof serializeProjectRecovery>, createDirectory: boolean, guard?: AtomicFileGuard, trackStamp = false) {
  const target = path.resolve(file + '.autosave');
  const check: AtomicFileGuard = guard ?? (async () => {
    if (await readProjectFileToken(target) === null) return 'create-only';
  });
  const staged = await writeAtomicFile(target, content.contents, createDirectory, check, trackStamp).catch(error => {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new RecoveryLocationChangedError();
    throw error;
  });
  const stamp = staged && await publishedProjectFileStat(target, staged);
  const recoveryStamp = stamp && { file: target, token: projectFileToken(stamp) };
  const { savedAt } = content;
  return { savedAt, recoveryStamp };
}

export async function autosaveProject(file: string, project: Project, createDirectory = true, options: ProjectRecoveryOptions = {}): Promise<{ savedAt: number }> {
  return writeProjectRecovery(file, serializeProjectRecovery(prepareProjectRecovery(project, options)), createDirectory);
}

export async function ensureResourceDirectories(dir: string, project: Project) {
  ensureAssetAssignments(project);
  await createResourceDirectories(dir, project);
}

async function createResourceDirectories(dir: string, project: Project) {
  for (const relative of resourceFolderPaths(project.contentBrowser?.folders ?? []).values()) {
    const directory = containedPath(dir, `${project.resourceSettings?.directory ?? 'assets'}/${relative}`);
    await checkResourceLinksAsync(directory);
    const existing = await fs.stat(directory).catch(error => { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; });
    if (!existing) await fs.mkdir(directory, { recursive: true });
    else if (!existing.isDirectory()) throw new Error('资源目录已被同名文件占用：' + relative);
  }
}

export function assetKindForFile(source: string): Asset['kind'] {
  const extension = path.extname(source).toLowerCase();
  const image = ['.png', '.jpg', '.jpeg', '.webp', '.avif', '.gif'].includes(extension);
  const audio = ['.ogg', '.opus', '.wav', '.mp3', '.flac'].includes(extension);
  const font = ['.ttf', '.otf'].includes(extension);
  const video = ['.webm', '.mp4', '.ogv'].includes(extension);
  if (extension === '.rpy') throw new Error('Ren’Py 的 .rpy 脚本导入已停用，请使用蓝图或受限脚本。');
  if (!image && !audio && !font && !video) throw new Error(`不支持的素材格式：${extension}`);
  return image ? 'image' : font ? 'font' : video ? 'video' : 'audio';
}

export async function importAsset(dir: string, source: string, options: { mode?: 'copy' | 'reference'; directory?: string; subdirectory?: string; category?: AssetCategory; existingIds?: ReadonlySet<string> } = {}): Promise<Asset> {
  const extension = path.extname(source).toLowerCase(), kind = assetKindForFile(source);
  const category = options.category ?? inferAssetCategory({ kind, name: path.basename(source), sourcePath: source });
  const contents = await fs.readFile(source);
  const digest = createHash('sha256').update(contents).digest('hex').slice(0, 24);
  const id = `asset_${digest}`;
  const relative = [options.directory ?? 'assets', options.subdirectory ?? assetCategoryNames[category], `${id}${extension}`].filter(Boolean).join('/');
  if (options.existingIds?.has(id)) return { id, name: path.basename(source, extension), kind, category, path: relative };
  const destination = containedPath(dir, relative);
  // Reject unreadable images before copying so metadata failures cannot leave
  // an unregistered asset on disk. Decode without rewriting the original bytes.
  let dimensions: Pick<Asset, 'width' | 'height' | 'visibleBounds'> = {};
  if (extension === '.png' && contents.length >= 24 && contents.subarray(1, 4).toString() === 'PNG') dimensions = await pngMetadataAsync(contents);
  if (extension === '.gif') { const { width, height } = parseTimedGif(contents); dimensions = { width, height }; }
  if (options.mode !== 'reference') {
    await fs.mkdir(path.dirname(destination), { recursive: true });
    try { await fs.writeFile(destination, contents, { flag: 'wx' }); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; if (!(await fs.readFile(destination)).equals(contents)) throw new Error('目标路径已被不同的文件使用。'); }
  }
  return { id, name: path.basename(source, extension), kind, category, path: relative, ...(options.mode === 'reference' ? { externalPath: path.resolve(source) } : {}), ...dimensions };
}

export class WriteQueue {
  private pending: Promise<unknown> = Promise.resolve();
  run<T>(action: () => Promise<T>): Promise<T> {
    const current = this.pending.then(action, action);
    this.pending = current.catch(() => undefined);
    return current;
  }
}
