import { createHash, randomUUID } from 'node:crypto';
import { constants, promises as fs, type BigIntStats } from 'node:fs';
import path from 'node:path';
import { projectFileToken, publishedProjectFileStat, readProjectFileBytes } from './project-disk-revision';

export interface ProjectAssetFile { file: string; sha256: string; bytes: number }
export interface StagedProjectAssetFile { entry: ProjectAssetFile; bytes: Buffer; label: string }
export interface IndexedProjectAssetFile { entry: ProjectAssetFile; label: string }

export const assetDocumentDigest = (value: Buffer | string) => createHash('sha256').update(value).digest('hex');
export const assetDocumentJson = (value: unknown) => JSON.stringify(value, null, 2) + '\n';
export const assetDocumentRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
export const missingAssetFile = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT';

function assetPathParts(relative: string) {
  const parts = relative.split('/');
  if (parts.some(part => !part || part === '.' || part === '..' || /[<>:"\\|?*\x00-\x1f]/u.test(part) || /[. ]$/u.test(part) || part.length > 255)) throw new Error('资源文档路径无效。');
  return parts;
}

async function assetParent(root: string, relative: string, create: boolean) {
  const parts = assetPathParts(relative);
  let current = await fs.realpath(root);
  for (const part of parts.slice(0, -1)) {
    current = path.join(current, part);
    if (create) await fs.mkdir(current).catch(error => { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; });
    const stat = await fs.lstat(current);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('资源文档路径必须使用工程内的普通目录。');
  }
  return path.join(current, parts.at(-1)!);
}

export async function readIndexedProjectAsset(root: string, { entry, label }: IndexedProjectAssetFile) {
  try {
    const file = await assetParent(root, entry.file, false);
    const stat = await fs.lstat(file, { bigint: true });
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size !== BigInt(entry.bytes)) throw new Error('文件类型或长度与索引不一致。');
    const data = await readProjectFileBytes(file, entry.bytes);
    const token = projectFileToken(stat);
    if (!data || data.bytes.length !== entry.bytes || projectFileToken(data.stat) !== token || assetDocumentDigest(data.bytes) !== entry.sha256) throw new Error('文件内容与已保存的版本不符。');
    if (await assetParent(root, entry.file, false) !== file || projectFileToken(await fs.lstat(file, { bigint: true })) !== token) throw new Error('读取期间资源文件已改变。');
    return { file, bytes: data.bytes, token };
  } catch (error) {
    throw new Error(`无法核对${label}：${entry.file}。请恢复匹配的文件，或将当前内容另存到新的工程目录。`, { cause: error });
  }
}

export async function stageProjectAssetFiles(root: string, current: readonly StagedProjectAssetFile[], previous: readonly IndexedProjectAssetFile[] = [], canRollback?: () => Promise<boolean>) {
  const checked = new Map<string, IndexedProjectAssetFile & { token: string }>();
  const owned: { item: IndexedProjectAssetFile; file: string; token: string }[] = [];
  const rollback = async () => {
    for (const { item, file, token } of owned) {
      try {
        if (canRollback && !await canRollback()) return;
        const current = await readIndexedProjectAsset(root, item);
        if (current.file === file && current.token === token) await fs.unlink(file);
      } catch { continue; }
    }
  };
  const verify = async (item: IndexedProjectAssetFile) => {
    const known = checked.get(item.entry.file);
    if (known) {
      if (known.entry.sha256 !== item.entry.sha256 || known.entry.bytes !== item.entry.bytes) throw new Error('资源索引将同一路径指向不同版本。');
      return;
    }
    const { token } = await readIndexedProjectAsset(root, item);
    checked.set(item.entry.file, { ...item, token });
  };
  try {
    for (const item of previous) await verify(item);
    for (const item of current) {
      if (!checked.has(item.entry.file)) {
        const file = await assetParent(root, item.entry.file, true);
        const prior = await fs.lstat(file).catch(error => { if (!missingAssetFile(error)) throw error; });
        if (!prior) {
          const temporary = path.join(path.dirname(file), `.writing-${randomUUID()}.tmp`);
          const handle = await fs.open(temporary, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, 0o600);
          let staged: BigIntStats | undefined, linked = false;
          try {
            try { await handle.writeFile(item.bytes); await handle.sync(); staged = await handle.stat({ bigint: true }); }
            finally { await handle.close(); }
            if (await assetParent(root, item.entry.file, false) !== file) throw new Error('保存期间资源目录已改变。');
            try { await fs.link(temporary, file); linked = true; }
            catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
          } finally {
            try { await fs.unlink(temporary); }
            finally {
              const placed = linked && staged && await publishedProjectFileStat(file, staged);
              if (placed) owned.push({ item, file, token: projectFileToken(placed) });
            }
          }
        }
      }
      await verify(item);
    }
  } catch (error) {
    await rollback();
    throw error;
  }
  const verifyAll = async () => {
    for (const { entry, label, token } of checked.values()) {
      const file = await assetParent(root, entry.file, false);
      const stat = await fs.lstat(file, { bigint: true }).catch(() => undefined);
      if (!stat?.isFile() || stat.isSymbolicLink() || projectFileToken(stat) !== token) throw new Error(`${label}在保存期间被外部修改，尚未发布工程。请核对后另存到新目录。`);
    }
  };
  return { verify: verifyAll, rollback };
}
