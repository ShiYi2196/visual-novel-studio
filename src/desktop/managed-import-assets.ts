import { createHash, randomUUID } from 'node:crypto';
import { constants, promises as fs, type BigIntStats } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import path from 'node:path';
import { relocateProjectAssets, type AssetRelocation } from '../core/asset-relocation';
import { gameAssetPolicy } from '../core/game-asset-policy';
import { assetFiles, type Asset, type Project } from '../core/model';
import { checkPlainResourcePath } from './plain-resource-path';
import { projectFileToken } from './project-disk-revision';

export const managedImportDirectoryName = 'shared-imports';
const maxManagedFileBytes = 256n * 1024n * 1024n;
const sourceFor = (asset: Asset, relative: string) => asset.externalFiles?.[relative] ?? (relative === asset.path ? asset.externalPath : undefined);
const samePath = (left: string, right: string) => path.relative(left, right) === '';
const fileIdentity = ({ dev, ino, birthtimeNs }: BigIntStats) => `${dev}/${ino}/${birthtimeNs}`;
const beneath = (root: string, file: string) => {
  const relative = path.relative(root, file);
  return !!relative && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
};

function importSlot(asset: Asset, relative: string, index: number) {
  const parts = relative.replaceAll('\\', '/').split('/');
  if (parts.at(-2) !== asset.id || !/^share_[a-f0-9]{32}$/u.test(parts.at(-3) ?? '') || !new RegExp(`^${index}\\.[a-z0-9]+$`, 'u').test(parts.at(-1) ?? '')) return;
  return parts.slice(0, -1).join('/');
}

async function digestFile(file: string, target?: FileHandle) {
  const before = (await checkPlainResourcePath(file, 'file'))!;
  if (before.size <= 0n || before.size > maxManagedFileBytes) throw new Error('暂存素材为空或超过 256 MiB。');
  const token = projectFileToken(before);
  const source = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    if (projectFileToken(await source.stat({ bigint: true })) !== token) throw new Error('素材读取期间来源已改变。');
    const digest = createHash('sha256');
    for await (const chunk of source.createReadStream({ autoClose: false })) {
      digest.update(chunk);
      if (target) await target.writeFile(chunk);
    }
    const latest = (await checkPlainResourcePath(file, 'file'))!;
    if (projectFileToken(latest) !== token || projectFileToken(await source.stat({ bigint: true })) !== token) throw new Error('素材读取期间来源已改变。');
    return { digest: digest.digest('hex'), token, identity: fileIdentity(before) };
  } finally { await source.close(); }
}

type ManagedCopy = { destination: string; source: string; digest: string; token: string; conflict: string };

export async function planManagedImportAssets(project: Project, destinationRoot: string, managedSourceDirectory?: string) {
  const relocations: AssetRelocation[] = [], copies = new Map<string, ManagedCopy>(), owned = new Map<string, string>();
  const sourceRoot = managedSourceDirectory ? path.resolve(managedSourceDirectory) : undefined;
  for (const asset of project.assets) {
    const external = [asset.externalPath, ...Object.values(asset.externalFiles ?? {})].filter((value): value is string => Boolean(value));
    if (!external.length) continue;
    const fromSharedImport = importSlot(asset, asset.path, 0) || sourceRoot && external.some(file => path.isAbsolute(file) && (beneath(sourceRoot, file) || samePath(sourceRoot, file)));
    if (!fromSharedImport) continue;
    if (!sourceRoot || !path.isAbsolute(managedSourceDirectory!) || path.basename(sourceRoot) !== managedImportDirectoryName) throw new Error('编辑器的资源导入暂存位置不可用，请重新导入资源包。');
    const logicalFiles = assetFiles(asset), group = importSlot(asset, asset.path, 0);
    if (!group || Object.keys(asset.externalFiles ?? {}).some(file => !logicalFiles.includes(file))) throw new Error(`暂存素材「${asset.name}」的文件组位置无效。`);
    const materialized: Record<string, string> = {};
    for (const [index, relative] of logicalFiles.entries()) {
      const source = sourceFor(asset, relative), parts = relative.split('/');
      const policy = gameAssetPolicy(relative, source ? [source] : [], project.resourceSettings?.directory);
      const expected = path.join(sourceRoot, ...parts), destination = path.join(destinationRoot, ...parts);
      if (relative.includes('\\') || importSlot(asset, relative, index) !== group || policy.problem || policy.code !== (asset.kind === 'script')
        || !source || !path.isAbsolute(source) || !beneath(sourceRoot, expected) || !beneath(destinationRoot, destination) || !samePath(expected, source)
        || relative === asset.path && asset.externalPath && !samePath(expected, asset.externalPath)) throw new Error(`暂存素材「${asset.name}」的文件路径与导入位置不符。`);
      if (samePath(sourceRoot, destinationRoot) || beneath(sourceRoot, destination)) throw new Error('请选择工程保存目录，避免将工程保存到资源导入暂存目录。');
      const conflict = `工程已存在不同的同名素材「${relative}」，请另选保存目录。`;
      const verified = await digestFile(expected);
      const prior = await checkPlainResourcePath(destination, 'file', 'optional');
      if (prior && (await digestFile(destination)).digest !== verified.digest) throw new Error(conflict);
      const key = process.platform === 'win32' ? destination.toLowerCase() : destination;
      const other = copies.get(key);
      if (other && other.digest !== verified.digest) throw new Error(conflict);
      copies.set(key, { destination, source: expected, conflict, ...verified });
      materialized[relative] = source;
    }
    relocations.push({ assetId: asset.id, files: {}, materialized });
  }
  if (!copies.size) return;
  const ready = new Map<string, string>();
  const createdIdentity = new Map<string, string>();
  return {
    project: relocateProjectAssets(project, relocations), relocations,
    sources: new Map([...copies.values()].map(copy => [path.relative(destinationRoot, copy.destination).replaceAll('\\', '/'), copy.source])),
    async copy() {
      for (const { source, destination, digest, token, conflict } of copies.values()) {
        const directory = path.dirname(destination);
        await checkPlainResourcePath(directory, 'directory', 'create');
        if (!await checkPlainResourcePath(destination, 'file', 'optional')) {
          const temporary = path.join(directory, `.vns-saving-import-${randomUUID()}.tmp`), handle = await fs.open(temporary, 'wx', 0o600);
          let temporaryIdentity: string | undefined, linked = false;
          try {
            try {
              temporaryIdentity = fileIdentity(await handle.stat({ bigint: true }));
              const copied = await digestFile(source, handle);
              if (copied.digest !== digest || copied.token !== token) throw new Error('暂存素材在保存期间发生变化，请恢复原文件后重试。');
              await handle.sync();
            } finally { await handle.close(); }
            if (fileIdentity((await checkPlainResourcePath(temporary, 'file'))!) !== temporaryIdentity) throw new Error('保存期间临时素材被替换。');
            await checkPlainResourcePath(destination, 'file', 'optional');
            try {
              await fs.link(temporary, destination);
              linked = true;
            } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
          } finally {
            const stat = await checkPlainResourcePath(temporary, 'file', 'optional');
            if (stat && fileIdentity(stat) === temporaryIdentity) await fs.unlink(temporary);
            if (linked && temporaryIdentity) createdIdentity.set(destination, temporaryIdentity);
          }
        }
        const placed = await digestFile(destination);
        if (placed.digest !== digest) throw new Error(conflict);
        if (createdIdentity.get(destination) === placed.identity) owned.set(destination, placed.token);
        ready.set(destination, placed.token);
      }
    },
    async verify() {
      for (const [file, token] of ready) {
        const stat = await checkPlainResourcePath(file, 'file', 'optional');
        if (!stat || projectFileToken(stat) !== token) throw new Error('导入素材在发布前发生变化，工程未保存。');
      }
    },
    async rollback() {
      for (const [file, token] of owned) {
        try {
          const stat = await checkPlainResourcePath(file, 'file', 'optional');
          if (stat && projectFileToken(stat) === token) await fs.unlink(file);
        } catch { continue; }
      }
    },
  };
}
