import { createReadStream, promises as fs, type BigIntStats } from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { assetFiles, blueprintNodeSchema, projectSchema, type Asset, type AssetCategory, type Project } from '../core/model';
import { assetCategoryNames, ensureAssetAssignments, ensureResourceFolders, inferAssetCategory } from '../core/asset-library';
import type { ProjectDiskRevision, ProjectRecoveryOptions, ProjectRecoverySnapshot, ProjectRecoveryStamp, ProjectSession } from '../core/bridge';
import { projectDraftSchema, projectRecoveryOptionsSchema } from '../core/project-draft-schema';
import { checkProjectFormatError, projectFormatVersion, requireProjectFormat, UnsupportedProjectFormatError, withStoredTextFormat } from '../core/project-format';
import { copyProjectRuntimeExtensions } from './runtime-extension-library';
import { applyUiDraft } from '../core/ui-draft';
import { sameProjectValue } from '../core/project-history';
import { pngMetadataAsync, withPortraitMetadata } from './image-metadata';
import { repairTemplateFlow, repairTemplateFlowDraft, repairTemplateVoiceCollection, restoreTemplateVoiceArtwork } from '../core/template-repairs';
import { repairTemplateHistory } from '../core/template-history';
import { migrateStandaloneNames, normalizeChapterPerformances } from '../core/standalone-performance';
import { normalizeChapterCompositions } from '../core/chapter-composition';
import { migrateLegacyEndings } from '../core/ending-migration';
import { normalizeGeneratedChapterBlueprints, normalizeChapterBlueprintEntrypoints } from '../core/chapter-performances';
import { migrateLegacyChapters } from '../core/chapter-migration';
import { migrateImplicitPerformances } from '../core/performance-syntax-migration';
import { migratePlaybackSyntax } from '../core/playback-syntax-migration';
import { planResourceLayout } from './resource-layout';
import { relativeResourcePath, resolveResourcePath, storedResourceName } from './resource-paths';
import { relocateProjectAssets } from '../core/asset-relocation';
import { upgradeChapterPresetSlots } from '../core/chapter-preset-slots';
import { upgradeChapterPresetTypography } from '../core/chapter-preset-typography';
import { consolidateChapterPresets } from '../core/chapter-preset-catalog';
import { normalizeProjectResources } from '../core/project-resources';
import { migrateLegacyUiPagePins } from '../core/ui-page-pin-migration';
import { upgradeExtensionState } from '../core/extension-state';
import { extensionMediaDigest, isExtensionMediaPath } from '../core/extension-package';
import { repairLegacyTemplateAssets, type LegacyTemplateCompatibilitySources } from './legacy-template-compatibility';
import { isResolvedSharedMedia } from './shared-extension-media';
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

export async function atomicWrite(file: string, contents: string, createDirectory = true, guard?: () => Promise<void>): Promise<void> {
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

/** Never overwrite the first recovery copy; a later distinct migration keeps
 * its own content-addressed copy, including autosave/previous-file envelopes. */
async function preserveMigrationSource(file: string) {
  const source = await fs.readFile(file), first = `${file}.before-migration`;
  const preserve = async (destination: string) => {
    try { await fs.writeFile(destination, source, { flag: 'wx' }); return true; }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; return (await fs.readFile(destination)).equals(source); }
  };
  if (await preserve(first)) return;
  const digest = createHash('sha256').update(source).digest('hex').slice(0, 16);
  if (!await preserve(`${first}-${digest}`)) throw new Error('迁移恢复副本标识冲突，请先手动备份原工程。');
}
function checkProjectFormat(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object') throw new Error('项目文件不是有效的对象。');
  const source = input as Record<string, unknown>;
  if (source.schemaVersion !== 0 && !projectFormatVersion.safeParse(source.schemaVersion).success) throw new UnsupportedProjectFormatError('项目由不兼容的版本创建，请使用支持该格式的编辑器；原文件保持不变，不会自动使用旧备份。');
  if (source.extensions !== undefined && ((source.schemaVersion as number) < 4 || !source.extensions || typeof source.extensions !== 'object' || !('formatVersion' in source.extensions) || ![1, 2].includes(source.extensions.formatVersion as number))) throw new UnsupportedProjectFormatError('不支持此项目扩展记录的版本。请使用支持该格式的编辑器，原文件和备份保持不变。');
  checkBlueprintFormat(source);
  return source;
}
export function parseProject(input: unknown): { project: Project; migrated: boolean } {
  const stored = checkProjectFormat(input), source = upgradeExtensionState(stored);
  const original = source.schemaVersion === 0;
  // Rewritten extension records also count as a migration, so the file as it was is kept beside the upgraded one.
  const migrated = original || source !== stored;
  const candidate = original ? { ...source, schemaVersion: 1, name: source.name ?? source.title, version: source.version ?? '1.0.0' } : source;
  const result = projectSchema.safeParse(candidate);
  if (!result.success) {
    checkProjectFormatError(result.error);
    const first = result.error.issues[0];
    throw new Error(`项目数据无效：${first.path.join('.')} ${first.message}`);
  }
  repairTemplateFlow(result.data);
  repairTemplateVoiceCollection(result.data);
  restoreTemplateVoiceArtwork(result.data);
  repairTemplateHistory(result.data);
  const endingsConverted = migrateLegacyEndings(result.data, candidate);
  const chaptersConverted = normalizeChapterPerformances(result.data).length > 0;
  const standaloneNamesConverted = migrateStandaloneNames(result.data);
  const performanceSyntaxConverted = migrateImplicitPerformances(result.data);
  const chapterCompositionsConverted = normalizeChapterCompositions(result.data);
  const chapterBlueprintsConverted = normalizeGeneratedChapterBlueprints(result.data);
  const chapterCallsConverted = migrateLegacyChapters(result.data);
  const chapterEntrypointsConverted = normalizeChapterBlueprintEntrypoints(result.data);
  const chapterSlotsConverted = upgradeChapterPresetSlots(result.data);
  const chapterTypographyConverted = upgradeChapterPresetTypography(result.data);
  const chapterCatalogConverted = consolidateChapterPresets(result.data);
  const playbackSyntaxConverted = migratePlaybackSyntax(result.data);
  const resourcesSeparated = normalizeProjectResources(result.data);
  const pagePinsConverted = migrateLegacyUiPagePins(result.data);
  return { project: result.data, migrated: migrated || endingsConverted || chaptersConverted || standaloneNamesConverted || performanceSyntaxConverted || chapterCompositionsConverted || chapterBlueprintsConverted || chapterCallsConverted || chapterEntrypointsConverted || chapterSlotsConverted || chapterTypographyConverted || chapterCatalogConverted || playbackSyntaxConverted || resourcesSeparated || pagePinsConverted };
}

async function readJson(file: string): Promise<unknown> {
  const source = await readProjectFileBytes(file);
  if (!source) throw new Error('项目文件不存在。');
  return JSON.parse(source.bytes.toString('utf8'));
}

export interface StoredProjectRecovery {
  savedAt: number;
  project: unknown;
  uiDraft?: unknown;
  projectDirty?: unknown;
  stamp: ProjectRecoveryStamp;
}

export async function readStoredProjectRecovery(file: string): Promise<StoredProjectRecovery | null> {
  const source = await readProjectFileBytes(`${file}.autosave`, MAX_PROJECT_RECOVERY_BYTES);
  if (!source) return null;
  const candidate = JSON.parse(source.bytes.toString('utf8')) as StoredProjectRecovery | null;
  return candidate && typeof candidate.savedAt === 'number' && Number.isFinite(candidate.savedAt)
    ? { ...candidate, stamp: { file: path.resolve(file + '.autosave'), token: projectFileToken(source.stat) } }
    : null;
}

export function storedRecoveryProjectId(recovery: StoredProjectRecovery | null): string | undefined {
  if (!recovery?.project || typeof recovery.project !== 'object' || !('id' in recovery.project)) return;
  return typeof recovery.project.id === 'string' ? recovery.project.id : undefined;
}

function parseStoredProjectRecovery(recovery: StoredProjectRecovery) {
  const candidate = parseProject(recovery.project);
  if (recovery.uiDraft !== undefined) checkProjectFormat(recovery.uiDraft);
  const draft = recovery.uiDraft === undefined ? undefined : projectDraftSchema.parse(upgradeExtensionState(recovery.uiDraft));
  if (draft && draft.id !== candidate.project.id) throw new Error('界面恢复草稿不属于此工程。');
  return { candidate, draft };
}

export function storedRecoveryStampForProject(recovery: StoredProjectRecovery | null, projectId: string): ProjectRecoveryStamp | undefined {
  if (!recovery || storedRecoveryProjectId(recovery) !== projectId) return undefined;
  try { parseStoredProjectRecovery(recovery); return recovery.stamp; }
  catch { return undefined; }
}

export async function loadProject(file: string, compatibilitySources: LegacyTemplateCompatibilitySources = [], expectedProjectId?: string, storedRecovery?: StoredProjectRecovery | null): Promise<ProjectSession> {
  let project: Project | undefined;
  let originalError: unknown;
  let migrated = false, migrationSource = file;
  let diskRevision: ProjectDiskRevision | null | undefined;
  try {
    const source = await readProjectFileBytes(file);
    diskRevision = source ? projectDiskRevision(source.stat, source.bytes) : null;
    if (!source) throw new Error('项目文件不存在。');
    ({ project, migrated } = parseProject(JSON.parse(source.bytes.toString('utf8'))));
  } catch (error) {
    if (error instanceof UnsupportedProjectFormatError) throw error;
    if (error instanceof ProjectSizeError) diskRevision = await readProjectDiskRevision(file).catch(() => undefined);
    originalError = error;
  }
  let recovered = false;
  let recoveredDraft: { base: Project; value: Project } | undefined;
  let recoveredProjectDirty: boolean | undefined;
  let recoveryStamp: ProjectRecoveryStamp | undefined;
  const autoFile = `${file}.autosave`;
  try {
    const auto = storedRecovery === undefined ? await readStoredProjectRecovery(file) : storedRecovery;
    const savedMtime = diskRevision?.mtimeMs ?? (diskRevision === undefined ? (await fs.stat(file).catch(() => ({ mtimeMs: 0 }))).mtimeMs : 0);
    const id = project?.id ?? expectedProjectId;
    const sameProject = !id || storedRecoveryProjectId(auto) === id;
    // Old or unrelated recovery data must not block the valid primary file.
    if (auto && sameProject && auto.savedAt > savedMtime) {
      // Validate the complete envelope before accepting either half. Incomplete
      // UI bindings are recoverable, but cannot weaken normal save validation.
      const { candidate, draft } = parseStoredProjectRecovery(auto);
      const repairedDraft = draft ? repairTemplateFlowDraft(projectDraftSchema.parse(upgradeExtensionState(auto.project)), draft) : undefined;
      recoveredProjectDirty = auto.projectDirty !== false || candidate.migrated || (project ? !sameProjectValue(project, candidate.project) : diskRevision !== null);
      recoveredDraft = repairedDraft ? { base: structuredClone(candidate.project), value: repairedDraft } : undefined;
      project = candidate.project; migrated = candidate.migrated; migrationSource = autoFile; recovered = true;
      recoveryStamp = auto.stamp;
    } else if (id) recoveryStamp = storedRecoveryStampForProject(auto, id);
  } catch (error) {
    checkProjectFormatError(error);
    // A partial recovery file never replaces valid project data.
  }
  if (!project) {
    try { const candidate = parseProject(await readJson(`${file}.previous`)); project = candidate.project; migrated = candidate.migrated; migrationSource = `${file}.previous`; recovered = true; }
    catch (error) { if (error instanceof UnsupportedProjectFormatError) throw error; throw originalError ?? new Error('无法读取项目及其备份。'); }
  }
  if (expectedProjectId && project.id !== expectedProjectId) throw new Error('选择的文件属于另一个工程，请选择原工程移动后的文件。');
  if (migrated) await preserveMigrationSource(migrationSource);
  const root = path.dirname(file);
  const compatibilityNotice = await repairLegacyTemplateAssets(project, root, compatibilitySources);
  project = relocateProjectAssets(project, project.assets.filter(asset => !asset.externalPath && !Object.keys(asset.externalFiles ?? {}).length).map(asset => ({ assetId: asset.id, files: Object.fromEntries(assetFiles(asset).map(relative => [relative, storedResourceName(root, relative, asset.id)])) })));
  ensureAssetAssignments(project);
  project = await withPortraitMetadata(project, root);
  return { project, path: file, recovered: recovered || migrated,
    diskRevision,
    ...(recoveryStamp ? { recoveryStamp } : {}),
    ...(compatibilityNotice ? { compatibilityNotice } : {}),
    ...(recoveredDraft ? { uiDraft: applyUiDraft(project, recoveredDraft) } : {}),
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

export async function saveProject(file: string, project: Project, sourceDir?: string, beforeCommit?: () => Promise<void>, expectedRevision?: ProjectDiskRevision | null, expectedRecovery?: ProjectRecoveryStamp): Promise<ProjectSession> {
  let valid = withStoredTextFormat(parseProject(project).project);
  const dir = path.dirname(path.resolve(file));
  const original = sourceDir && path.resolve(sourceDir) !== dir ? path.resolve(sourceDir) : undefined;
  const guard = expectedRevision === undefined ? undefined : () => assertProjectDiskRevision(file, expectedRevision);
  await guard?.();
  if (original) {
    valid = relocateProjectAssets(valid, valid.assets.filter(asset => !asset.externalPath && !Object.keys(asset.externalFiles ?? {}).length).map(asset => ({ assetId: asset.id, files: Object.fromEntries(assetFiles(asset).map(relative => [relative, isExtensionMediaPath(relative) ? relative : relativeResourcePath(original, resolveResourcePath(original, relative, asset.id))])) })));
  }
  ensureAssetAssignments(valid);
  const copies = original ? await planProjectFiles(valid, original, dir) : undefined;
  const layout = valid.resourceSettings?.syncFolders === false ? undefined : await planResourceLayout(dir, valid, original, copies?.sources);
  if (layout) valid = layout.project;
  if (valid.schemaVersion < 10) {
    const baselineFiles = valid.extensions?.installed.flatMap(extension => extension.resources.flatMap(resource => resource.kind === 'asset' ? assetFiles(resource.baseline) : [])) ?? [];
    const files = new Set([...baselineFiles, ...valid.assets.flatMap(asset => assetFiles(asset).filter(relative => !asset.externalFiles?.[relative] && !(relative === asset.path && asset.externalPath)))]);
    for (const relative of files) {
      try { if (!copies?.sources.has(relative) && isResolvedSharedMedia(dir, relative)) { requireProjectFormat(valid, 10); break; } }
      catch { continue; }
    }
  }
  const contents = serializeProjectForSave(valid);
  await guard?.();
  await fs.mkdir(dir, { recursive: true });
  if (original) {
    await copies?.copy();
    await copyProjectRuntimeExtensions(valid, original, dir);
  }
  await createResourceDirectories(dir, valid);
  const prepared = await layout?.prepare();
  await beforeCommit?.();
  const backup = `${file}.previous.${randomUUID()}.bak`;
  let stagedBackup = false, diskRevision: ProjectDiskRevision;
  try {
    if (expectedRevision !== null) {
      try { await fs.copyFile(file, backup, fs.constants.COPYFILE_EXCL); stagedBackup = true; }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    }
    await beforeCommit?.();
    if (expectedRevision && (!stagedBackup || await fileDigest(backup) !== expectedRevision.sha256)) throw new ProjectSaveConflictError(file, await readProjectDiskRevision(file));
    diskRevision = await publishProjectFile(file, contents, guard, expectedRevision === null);
  } catch (error) {
    if (stagedBackup) await fs.rm(backup, { force: true }).catch(() => undefined);
    throw error;
  }
  const notices: string[] = [];
  if (stagedBackup) {
    try { await replaceAtomicFile(backup, `${file}.previous`); }
    catch { notices.push(`工程已保存，但无法轮换旧备份。保存前的原文件保留在：${backup}。自动恢复稿也未清理。`); }
  }
  if (!notices.length) {
    try {
      const removed = await removeOwnedProjectRecovery(file, expectedRecovery, async () => {
        if (!await stillAtProjectRevision(file, diskRevision)) throw new Error('已发布的工程被外部修改。');
      });
      if (!removed) {
        notices.push(`工程已保存；外部或未核对的自动恢复稿保持原样：${file}.autosave。`);
      }
    } catch { notices.push(`工程已保存，但未能清理自动恢复稿：${file}.autosave。`); }
  }
  const retained = await prepared?.finish().catch(() => {
    notices.push('工程已保存，但未能完成旧素材路径清理。请先核对资源位置。');
    return [];
  }) ?? [];
  return { project: valid, path: file, recovered: false, diskRevision, ...(notices.length ? { compatibilityNotice: notices.join('\n') } : {}), ...(prepared?.relocations.length || prepared?.skipped.length ? { assetRelocations: prepared.relocations, resourceReport: { moved: prepared.relocations.length, skipped: prepared.skipped, retained } } : {}) };
}

const preparedProjectRecovery = Symbol('validated project recovery');
export type PreparedProjectRecovery = Readonly<ProjectRecoverySnapshot> & { readonly clear: boolean; readonly [preparedProjectRecovery]: true };

export function prepareProjectRecovery(input: unknown, rawOptions: unknown = {}, validation?: (stage: 'project' | 'uiDraft', milliseconds: number) => void): PreparedProjectRecovery {
  let started = performance.now();
  const project = withStoredTextFormat(parseProject(input).project);
  validation?.('project', performance.now() - started);
  started = performance.now();
  const options = projectRecoveryOptionsSchema.parse(rawOptions ?? {});
  const uiDraft = options.uiDraft && withStoredTextFormat(options.uiDraft);
  if (uiDraft && uiDraft.id !== project.id) throw new Error('界面恢复草稿不属于此工程。');
  validation?.('uiDraft', performance.now() - started);
  return { project, uiDraft, projectDirty: options.projectDirty ?? true, clear: options.clear === true, [preparedProjectRecovery]: true };
}

export function serializeProjectRecovery({ project, uiDraft, projectDirty }: PreparedProjectRecovery, savedAt = Date.now()) {
  const contents = JSON.stringify({ savedAt, project, uiDraft, projectDirty });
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
  for (const name of Object.values(assetCategoryNames)) await fs.mkdir(containedPath(dir, `${project.resourceSettings?.directory ?? 'assets'}/${name}`), { recursive: true });
}

export function assetKindForFile(source: string): Asset['kind'] {
  const extension = path.extname(source).toLowerCase();
  const image = ['.png', '.jpg', '.jpeg', '.webp', '.avif'].includes(extension);
  const audio = ['.ogg', '.opus', '.wav', '.mp3', '.flac'].includes(extension);
  const font = ['.ttf', '.otf'].includes(extension);
  const video = ['.webm', '.mp4', '.ogv'].includes(extension);
  const script = extension === '.rpy';
  if (!image && !audio && !font && !video && !script) throw new Error(`不支持的素材格式：${extension}`);
  return image ? 'image' : font ? 'font' : video ? 'video' : script ? 'script' : 'audio';
}

export async function importAsset(dir: string, source: string, options: { mode?: 'copy' | 'reference'; directory?: string; subdirectory?: string; category?: AssetCategory } = {}): Promise<Asset> {
  const extension = path.extname(source).toLowerCase(), kind = assetKindForFile(source);
  const category = options.category ?? inferAssetCategory({ kind, name: path.basename(source), sourcePath: source });
  const contents = await fs.readFile(source);
  const digest = createHash('sha256').update(contents).digest('hex').slice(0, 24);
  const id = `asset_${digest}`;
  const relative = `${options.directory ?? 'assets'}/${options.subdirectory ?? assetCategoryNames[category]}/${id}${extension}`;
  const destination = containedPath(dir, relative);
  // Reject unreadable images before copying so metadata failures cannot leave
  // an unregistered asset on disk. Decode without rewriting the original bytes.
  const dimensions = extension === '.png' && contents.length >= 24 && contents.subarray(1, 4).toString() === 'PNG'
    ? await pngMetadataAsync(contents) : {};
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
