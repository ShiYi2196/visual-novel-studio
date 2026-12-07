import { createHash } from 'node:crypto';
import { constants, promises as fs } from 'node:fs';
import path from 'node:path';
import type { Asset, Project } from '../core/model';
import { buildExtension, draftExtension, extensionSourceFiles, type ExtensionBuildOptions, type ExtensionMetadata, type ExtensionSelection } from '../core/extension-authoring';
import { extensionCoverPath } from '../core/extension-cover';
import { extensionManifestSchema } from '../core/extension-state';
import { extensionMediaDigest } from '../core/extension-package';
import { extensionManifestFile, mediaContentProblem, validExtensionCover } from './extension-library';
import { PROJECT_FILENAME, serializeProjectForSave } from './project-store';
import { networkShare, withProjectAssetFile, type AssetOwner } from './network-asset-access';
import { readAssetBytes } from './network-file-reader';

const maxFileBytes = 256 * 1024 * 1024;
const maxPackageBytes = 2 * 1024 * 1024 * 1024;
const sha256 = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
export interface ExtensionExportOptions extends ExtensionBuildOptions { sourceFileDigests?: ReadonlyMap<string, string>; beforePublish?: () => Promise<void> }

async function rejectLinkedPath(file: string, signal?: AbortSignal) {
  const resolved = path.resolve(file), { root } = path.parse(resolved);
  let current = root;
  for (const part of resolved.slice(root.length).split(path.sep).filter(Boolean)) {
    signal?.throwIfAborted();
    current = path.join(current, part);
    const info = await fs.lstat(current);
    if (info.isSymbolicLink()) throw new Error('素材路径经过了符号链接；请先将素材复制到作品素材文件夹。');
  }
}

export function readExtensionAssetFile(projectRoot: string, asset: Asset, relative: string, owner: AssetOwner = { id: '', name: '扩展素材' }) {
  return withProjectAssetFile(owner, projectRoot, asset, relative, (file, signal) => readExtensionAssetBytes(file, asset, relative, signal));
}

async function readExtensionAssetBytes(file: string, asset: Asset, relative: string, signal?: AbortSignal) {
  if (networkShare(file)) {
    const bytes = await readAssetBytes(file, maxFileBytes, signal), expected = extensionMediaDigest(relative);
    const problem = mediaContentProblem(relative, bytes);
    if (!bytes.length || problem || expected && sha256(bytes) !== expected) throw new Error(`素材“${asset.name}”无法通过扩展媒体校验：${problem ?? '内容为空或摘要不符'}`);
    return bytes;
  }
  await rejectLinkedPath(file, signal);
  signal?.throwIfAborted();
  const handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    signal?.throwIfAborted();
    const before = await handle.stat();
    if (!before.isFile() || before.size <= 0 || before.size > maxFileBytes) throw new Error(`素材“${asset.name}”为空、过大或不是普通文件。`);
    const bytes = Buffer.allocUnsafe(before.size);
    let offset = 0;
    while (offset < bytes.length) {
      signal?.throwIfAborted();
      const { bytesRead } = await handle.read(bytes, offset, Math.min(bytes.length - offset, 1024 * 1024), offset);
      if (!bytesRead) throw new Error(`读取素材“${asset.name}”时文件已改变。`);
      offset += bytesRead;
    }
    signal?.throwIfAborted();
    const after = await handle.stat();
    if (after.size !== before.size || after.mtimeMs !== before.mtimeMs || after.ctimeMs !== before.ctimeMs) throw new Error(`读取素材“${asset.name}”时文件已改变。`);
    signal?.throwIfAborted();
    const named = await fs.lstat(file);
    if (!named.isFile() || named.isSymbolicLink() || named.dev !== before.dev || named.ino !== before.ino) throw new Error(`读取素材“${asset.name}”时文件路径已改变。`);
    const problem = mediaContentProblem(relative, bytes);
    if (problem) throw new Error(`素材“${asset.name}”：${problem}`);
    const expected = extensionMediaDigest(relative);
    if (expected && sha256(bytes) !== expected) throw new Error(`扩展素材“${asset.name}”已被修改或损坏，请从原扩展恢复后再分享。`);
    return bytes;
  } finally { await handle.close(); }
}

async function writeNew(directory: string, relative: string, bytes: Buffer | string) {
  const file = path.join(directory, ...relative.split('/'));
  const root = path.resolve(directory), pathFromRoot = path.relative(root, file);
  if (pathFromRoot.startsWith(`..${path.sep}`) || pathFromRoot === '..' || path.isAbsolute(pathFromRoot)) throw new Error('扩展内容不能离开新建的扩展目录。');
  await fs.mkdir(path.dirname(file), { recursive: true });
  await rejectLinkedPath(path.dirname(file));
  const handle = await fs.open(file, 'wx');
  try { await handle.writeFile(bytes); await handle.sync(); }
  finally { await handle.close(); }
}

/**
 * Writes a package folder beside nothing else: the folder is assembled under a
 * temporary name and only takes its final name once every file is in place.
 */
export async function exportExtension(project: Project, projectRoot: string, parentDirectory: string, selection: ExtensionSelection, metadata: ExtensionMetadata, cover?: Buffer, options?: ExtensionExportOptions) {
  const parentInfo = await fs.lstat(parentDirectory);
  if (!parentInfo.isDirectory() || parentInfo.isSymbolicLink()) throw new Error('扩展保存位置必须是普通文件夹。');
  const realParent = await fs.realpath(parentDirectory);
  const draft = draftExtension(project, selection, metadata);
  if (!draft.contents || !draft.manifest) throw new Error(draft.problems.join('\n'));
  const destination = path.join(realParent, `${draft.manifest.id}-${draft.manifest.version}`);
  if (await fs.lstat(destination).then(() => true, error => { if (error.code === 'ENOENT') return false; throw error; })) throw new Error(`保存位置里已有“${path.basename(destination)}”。请换一个位置，或提高版本号。`);

  const hashes: Record<string, string> = {}, contents = new Map<string, Buffer>();
  let total = 0;
  for (const { asset, file } of extensionSourceFiles(draft.contents)) {
    const bytes = await readExtensionAssetFile(projectRoot, asset, file, project), digest = sha256(bytes);
    const source = file.replaceAll('\\', '/');
    if (options?.sourceFileDigests && options.sourceFileDigests.get(source) !== digest) throw new Error(`来源扩展素材“${asset.name}”未通过清单校验，不会制作新版。`);
    hashes[source] = digest;
    if (contents.has(digest)) continue;
    total += bytes.length;
    if (total > maxPackageBytes) throw new Error('扩展用到的素材总大小超过 2 GiB，无法制作。');
    contents.set(digest, bytes);
  }
  const built = buildExtension(project, selection, metadata, hashes, options);
  if (!built.manifest || !built.project || !built.files) throw new Error(built.problems.join('\n'));
  const projectText = serializeProjectForSave(built.project);
  const shippedSize = built.files.reduce((size, file) => size + contents.get(hashes[file.source.replaceAll('\\', '/')])!.length, 0);
  if (shippedSize > maxPackageBytes) throw new Error('扩展用到的素材总大小超过 2 GiB，无法制作。');
  const coverFile = cover && { path: extensionCoverPath, sha256: sha256(cover) };
  if (cover && coverFile && (!validExtensionCover(cover, coverFile.sha256) || shippedSize + cover.length > maxPackageBytes)) throw new Error('扩展封面须为不超过 2 MiB、边长不超过 2048 像素的 PNG，且不能使扩展超过容量限制。');
  const manifest = extensionManifestSchema.parse({ ...built.manifest, project: sha256(projectText), files: coverFile ? [...built.manifest.files, coverFile] : built.manifest.files });

  const stage = await fs.mkdtemp(path.join(realParent, '.vns-extension-export-'));
  let published = false;
  try {
    for (const file of built.files) await writeNew(stage, file.path, contents.get(hashes[file.source.replaceAll('\\', '/')])!);
    if (cover) await writeNew(stage, extensionCoverPath, cover);
    await writeNew(stage, PROJECT_FILENAME, projectText);
    await writeNew(stage, extensionManifestFile, JSON.stringify(manifest, null, 2) + '\n');
    await options?.beforePublish?.();
    await fs.rename(stage, destination);
    published = true;
    return destination;
  } finally {
    if (!published && path.dirname(stage) === realParent && path.basename(stage).startsWith('.vns-extension-export-')) await fs.rm(stage, { recursive: true, force: true });
  }
}
