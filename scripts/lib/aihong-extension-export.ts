import { promises as fs, type Stats } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { packageContents } from '../../src/core/extension-package';
import type { ExtensionManifest } from '../../src/core/extension-state';
import { assetFiles, projectSchema, type Project } from '../../src/core/model';
import { exportExtension } from '../../src/desktop/extension-export';
import { extensionManifestFile, mediaContentProblem, readExtensionFolder } from '../../src/desktop/extension-library';
import { MAX_PROJECT_BYTES } from '../../src/desktop/project-disk-revision';
import { assetSourcePath, atomicWrite, parseProject, PROJECT_FILENAME, saveProject } from '../../src/desktop/project-store';
import { readPublishedProjectSource } from '../../src/desktop/published-project-source';
import { createAihongCompatibilityProject, planAihongExtensions, type AihongExtensionMetadata, type AihongExtensionPlan } from './aihong-extension-packages';
import { migrateBundledUiObjects } from './bundled-ui-objects';
import { refreshBundledUiPackage } from './bundled-ui-editions';
import { readPlain } from './game-template-files';
import { renameAihongInterfaceExport } from './aihong-ui-preset-names';

export interface AihongExtensionExportOptions extends AihongExtensionMetadata {
  source: string;
  output: string;
  compatibility?: boolean;
  interfaceOnly?: boolean;
}

export interface AihongExtensionExportResult {
  directory: string;
  packages: { kind: AihongExtensionPlan['kind']; directory: string; manifest: ExtensionManifest }[];
  compatibilityDirectory?: string;
}

interface SourceProject { file: string; root: string; identity: Stats; project: Project; unchanged: () => Promise<boolean> }
interface OwnedDirectory { directory: string; parent: string; identity: Stats }
const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT';
const within = (parent: string, child: string) => { const relative = path.relative(parent, child); return relative === '' || relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative); };
const sameIdentity = (left: Stats, right: Stats) => left.dev === right.dev && left.ino === right.ino;

async function ordinaryPath(target: string) {
  const absolute = path.resolve(target), root = path.parse(absolute).root;
  let current = root;
  for (const part of absolute.slice(root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    if ((await fs.lstat(current)).isSymbolicLink()) throw new Error(`路径不能经过链接，请选择普通文件夹：${current}`);
  }
}

async function assertAbsent(target: string) {
  const present = await fs.lstat(target).then(() => true, error => { if (missing(error)) return false; throw error; });
  if (present) throw new Error(`输出目录已存在，不会覆盖：${target}。请明确选择一个尚不存在的新目录。`);
}

async function readSource(source: string): Promise<SourceProject> {
  if (!source.trim()) throw new Error('必须用 --source 明确指定普通源工程。');
  const chosen = path.resolve(source);
  const info = await fs.lstat(chosen).catch(error => { if (missing(error)) throw new Error(`源工程不存在：${chosen}`); throw error; });
  await ordinaryPath(chosen);
  const selectedFile = info.isDirectory() ? path.join(chosen, PROJECT_FILENAME) : chosen;
  await ordinaryPath(selectedFile).catch(error => { if (missing(error)) throw new Error(`源工程不存在：${selectedFile}`); throw error; });
  const identity = await fs.lstat(selectedFile);
  if (!identity.isFile() || identity.isSymbolicLink() || identity.size <= 0 || identity.size > MAX_PROJECT_BYTES) throw new Error('源工程必须是非空、大小不超过 32 MiB 的普通工程 JSON 文件。');
  const file = await fs.realpath(selectedFile), root = path.dirname(file);
  if (!sameIdentity(identity, await fs.lstat(file))) throw new Error('定位源工程时文件发生变化，请重新选择。');
  const published = await readPublishedProjectSource(file, candidate => readPlain(root, path.relative(root, candidate), MAX_PROJECT_BYTES)).catch(error => {
    if (error instanceof SyntaxError || (error as NodeJS.ErrnoException).code === 'ERR_ENCODING_INVALID_ENCODED_DATA') throw new Error('源工程不是有效的 UTF-8 JSON 文件，请选择已保存的普通工程。', { cause: error });
    throw error;
  });
  const after = await fs.lstat(file);
  if (!sameIdentity(identity, after) || identity.size !== after.size || identity.mtimeMs !== after.mtimeMs || identity.ctimeMs !== after.ctimeMs) throw new Error('读取源工程时文件发生变化，请保存源工程后重新制作。');
  return { file, root, identity, project: parseProject(published.value).project, unchanged: published.unchanged };
}

async function checkSource(source: SourceProject) {
  try {
    await ordinaryPath(source.file);
    if (sameIdentity(source.identity, await fs.lstat(source.file)) && await source.unchanged()) return;
  } catch (error) {
    throw new Error(`制作期间源工程发生变化，尚未发布输出；${error instanceof Error ? error.message : '请重新核对源工程。'}`, { cause: error });
  }
  throw new Error('制作期间源工程发生变化，尚未发布输出；请保存源工程后重新制作。');
}

async function ownDirectory(directory: string, parent: string): Promise<OwnedDirectory> {
  const resolved = await fs.realpath(directory), identity = await fs.lstat(directory);
  if (!identity.isDirectory() || identity.isSymbolicLink() || path.relative(resolved, path.resolve(directory)) !== '' || path.relative(parent, path.dirname(resolved)) !== '') throw new Error('新建输出目录的边界发生变化，已停止。');
  return { directory: resolved, parent, identity };
}

async function removeOwned(owned: OwnedDirectory) {
  const current = await fs.lstat(owned.directory).catch(error => { if (missing(error)) return undefined; throw error; });
  if (!current) return;
  if (!current.isDirectory() || current.isSymbolicLink() || !sameIdentity(current, owned.identity) || path.relative(owned.parent, path.dirname(owned.directory)) !== '' || path.relative(owned.directory, await fs.realpath(owned.directory)) !== '') throw new Error(`临时目录身份或边界发生变化，没有删除：${owned.directory}`);
  await fs.rm(owned.directory, { recursive: true, force: true });
}

async function writeCompatibility(source: SourceProject, stage: string) {
  const project = createAihongCompatibilityProject(source.project), directory = path.join(stage, 'compatibility', 'aihong');
  for (const asset of project.assets) for (const relative of assetFiles(asset)) {
    const file = assetSourcePath(source.root, asset, relative);
    await ordinaryPath(file);
    const info = await fs.lstat(file);
    if (!info.isFile() || info.size <= 0 || info.size > 256 * 1024 * 1024) throw new Error(`兼容素材“${asset.name}”为空、过大或不是普通文件。`);
    const problem = mediaContentProblem(relative, await fs.readFile(file));
    if (problem) throw new Error(`兼容素材“${asset.name}”：${problem}`);
  }
  await saveProject(path.join(directory, PROJECT_FILENAME), project, source.root);
  return directory;
}

export async function createAihongExtensions(options: AihongExtensionExportOptions): Promise<AihongExtensionExportResult> {
  const source = await readSource(options.source);
  if (!options.output.trim()) throw new Error('必须用 --output 明确指定一个尚不存在的本机输出目录。');
  const selectedOutput = path.resolve(options.output), selectedParent = path.dirname(selectedOutput);
  await ordinaryPath(selectedParent).catch(error => { if (missing(error)) throw new Error(`输出目录的上级不存在，请先创建普通文件夹：${selectedParent}`); throw error; });
  const parentInfo = await fs.lstat(selectedParent);
  if (!parentInfo.isDirectory() || parentInfo.isSymbolicLink()) throw new Error('输出目录的上级必须是普通文件夹。');
  const parent = await fs.realpath(selectedParent), output = path.join(parent, path.basename(selectedOutput));
  if (within(source.root, output)) throw new Error('输出目录不能位于源工程内，请另选本机位置，源工程保持只读。');
  await assertAbsent(output);
  const plans = planAihongExtensions(source.project, options, options.interfaceOnly);
  if (options.compatibility) createAihongCompatibilityProject(source.project);
  const stage = await ownDirectory(await fs.mkdtemp(path.join(parent, '.vns-aihong-extensions-')), parent);
  const packages: AihongExtensionExportResult['packages'] = [];
  let published: OwnedDirectory | undefined, complete = false, failure: unknown;
  try {
    for (const plan of plans) {
      const directory = await exportExtension(source.project, source.root, stage.directory, plan.selection, plan.metadata);
      if (plan.kind === 'interface') {
        const contents = await readExtensionFolder(directory), migrated = migrateBundledUiObjects(contents.project);
        const renamed = renameAihongInterfaceExport({ project: migrated, manifest: contents.manifest });
        if (!isDeepStrictEqual(renamed.project, contents.project) || !isDeepStrictEqual(renamed.manifest, contents.manifest)) {
          Object.assign(contents.manifest, renamed.manifest);
          Object.assign(migrated, renamed.project);
          refreshBundledUiPackage(migrated, contents.manifest, contents.manifest.version);
          const text = JSON.stringify(projectSchema.parse(migrated), null, 2) + '\n';
          await atomicWrite(path.join(directory, PROJECT_FILENAME), text, false);
          await atomicWrite(path.join(directory, extensionManifestFile), JSON.stringify({ ...contents.manifest, project: createHash('sha256').update(text).digest('hex') }, null, 2) + '\n', false);
        }
      }
      const contents = await readExtensionFolder(directory), problems = packageContents(contents).problems;
      if (problems.length) throw new Error(`${plan.metadata.name}重新读取失败：${problems.join('\n')}`);
      packages.push({ kind: plan.kind, directory, manifest: contents.manifest });
    }
    if (options.compatibility) await writeCompatibility(source, stage.directory);
    await checkSource(source);
    await fs.mkdir(output);
    published = await ownDirectory(output, parent);
    for (const item of packages) {
      const destination = path.join(output, path.basename(item.directory));
      await assertAbsent(destination);
      await fs.rename(item.directory, destination);
      item.directory = destination;
    }
    if (options.compatibility) await fs.rename(path.join(stage.directory, 'compatibility'), path.join(output, 'compatibility'));
    await removeOwned(stage);
    complete = true;
    return { directory: output, packages, ...(options.compatibility ? { compatibilityDirectory: path.join(output, 'compatibility', 'aihong') } : {}) };
  } catch (error) { failure = error; throw error; }
  finally {
    if (!complete) {
      const cleanupErrors: string[] = [];
      for (const owned of [published, stage]) if (owned) {
        try { await removeOwned(owned); } catch (error) { cleanupErrors.push(error instanceof Error ? error.message : String(error)); }
      }
      if (cleanupErrors.length) throw new Error(`${failure instanceof Error ? failure.message : String(failure)}\n本次产物未能全部回收：\n${cleanupErrors.join('\n')}`);
    }
  }
}
