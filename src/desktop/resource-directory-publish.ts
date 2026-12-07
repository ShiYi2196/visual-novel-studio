import { promises as fs } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { atomicWrite } from './project-store';
import { assetDocumentDigest, readIndexedProjectAsset, stageProjectAssetFiles, type StagedProjectAssetFile } from './project-asset-files';
import { checkPlainResourcePath } from './plain-resource-path';
import { readProjectFileBytes, projectFileToken } from './project-disk-revision';
import { indexedProjectDocuments } from './ui-page-asset-store';
import { checkResourceLinksAsync } from './asset-local-path';

const ledgerPath = '.studio/resource-directory.json';
const itemSchema = z.strictObject({ file: z.string(), sha256: z.string().regex(/^[a-f0-9]{64}$/), bytes: z.number().int().positive() });
const ledgerSchema = z.strictObject({ version: z.literal(1), projectId: z.string(), manifest: z.string().regex(/^[a-f0-9]{64}$/), files: z.array(itemSchema), directories: z.array(z.string()) });
type Ledger = z.infer<typeof ledgerSchema>;
type LocatedFile = StagedProjectAssetFile & { entry: StagedProjectAssetFile['entry'] & { location?: string; type?: string } };

const targetPath = (root: string, relative: string) => {
  if (relative.split('/').some(part => !part || part === '.' || part === '..' || /[<>:"\\|?*\x00-\x1f]/u.test(part))) throw new Error('资源目录记录包含无效路径。');
  return path.join(root, ...relative.split('/'));
};

async function readLedger(root: string): Promise<Ledger | undefined> {
  const file = targetPath(root, ledgerPath);
  if (!await checkPlainResourcePath(file, 'file', 'optional')) return;
  const source = await readProjectFileBytes(file);
  return source ? ledgerSchema.parse(JSON.parse(source.bytes.toString('utf8'))) : undefined;
}

async function fileState(root: string, relative: string) {
  const file = targetPath(root, relative);
  const stat = await checkPlainResourcePath(file, 'file', 'optional');
  if (!stat) return;
  const source = await readProjectFileBytes(file);
  if (!source || projectFileToken(stat) !== projectFileToken(source.stat)) throw new Error('资源文件在读取期间发生变化。');
  return { sha256: assetDocumentDigest(source.bytes), bytes: source.bytes.length, token: projectFileToken(source.stat) };
}

async function visibleDirectory(root: string, relative: string, create = false) {
  const realRoot = await fs.realpath(root);
  let current = root;
  for (const part of relative.split('/')) {
    current = path.join(current, part);
    await checkResourceLinksAsync(current);
    if (create) await fs.mkdir(current).catch(error => { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; });
    const real = await fs.realpath(current).catch(error => { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; });
    if (!real) return;
    const tail = path.relative(realRoot, real);
    if (tail === '..' || tail.startsWith('..' + path.sep) || path.isAbsolute(tail) || !(await fs.stat(real)).isDirectory()) throw new Error('资源目录不能经过工程外的链接。');
  }
}

export async function prepareResourceDirectory(root: string, projectId: string, manifest: string, files: readonly LocatedFile[], projectFile?: string) {
  const previous = await readLedger(root);
  if (previous && previous.projectId !== projectId) throw new Error('此目录已属于另一部作品，请另选空目录保存。');
  if (previous && projectFile) {
    let matched = false;
    for (const file of [path.join(root, '.studio', 'resource-manifests', previous.manifest + '.json'), projectFile, projectFile + '.previous']) {
      if (!await checkPlainResourcePath(file, 'file', 'optional')) continue;
      const source = await readProjectFileBytes(file);
      if (!source || assetDocumentDigest(source.bytes) !== previous.manifest) continue;
      const indexed = indexedProjectDocuments(JSON.parse(source.bytes.toString('utf8')), source.bytes.length);
      const owned = indexed.map(item => item.entry as typeof item.entry & { location?: string; type?: string });
      const documents = owned.filter(entry => entry.location && entry.type !== 'folder').map(entry => ({ file: entry.location!, sha256: entry.sha256, bytes: entry.bytes }));
      const folders = owned.filter(entry => entry.location && entry.type === 'folder').map(entry => entry.location!);
      matched = JSON.stringify(documents) === JSON.stringify(previous.files) && JSON.stringify(folders) === JSON.stringify(previous.directories);
      if (matched) break;
    }
    if (!matched) throw new Error('资源目录所有权记录与工程备份不一致，请保留现有文件并另存。');
  }
  const documents = files.filter(item => item.entry.location && item.entry.type !== 'folder');
  const directories = files.filter(item => item.entry.type === 'folder' && item.entry.location).map(item => item.entry.location!);
  const prior = new Map(previous?.files.map(item => [item.file.toLowerCase(), item]) ?? []);
  const state: Ledger = { version: 1, projectId, manifest: assetDocumentDigest(manifest), files: documents.map(({ entry }) => ({ file: entry.location!, sha256: entry.sha256, bytes: entry.bytes })), directories };
  const tokens = new Map<string, string | undefined>();
  for (const item of documents) {
    const relative = item.entry.location!, before = await fileState(root, relative), owned = prior.get(relative.toLowerCase());
    if (before && !(before.sha256 === item.entry.sha256 && before.bytes === item.entry.bytes) && !(owned && before.sha256 === owned.sha256 && before.bytes === owned.bytes)) throw new Error(`资源文件已被外部修改或存在同名文件：${relative}。请保留该文件并另存，或先解决冲突。`);
    tokens.set(relative, before?.token);
  }
  for (const item of previous?.files ?? []) {
    if (tokens.has(item.file)) continue;
    const before = await fileState(root, item.file);
    if (before && (before.sha256 !== item.sha256 || before.bytes !== item.bytes)) throw new Error(`原资源文件已被外部修改：${item.file}。本次保存不会移走或覆盖它。`);
    tokens.set(item.file, before?.token);
  }
  for (const directory of directories) { targetPath(root, directory); await visibleDirectory(root, directory); }
  const verify = async () => {
    for (const [relative, token] of tokens) {
      const stat = await checkPlainResourcePath(targetPath(root, relative), 'file', 'optional');
      if ((stat ? projectFileToken(stat) : undefined) !== token) throw new Error(`资源文件在保存期间被外部修改：${relative}。请核对后重试。`);
    }
  };
  return { verify, async publish(guard?: () => Promise<void>) {
    await guard?.();
    await verify();
    for (const directory of directories) await visibleDirectory(root, directory, true);
    for (const item of documents) {
      const relative = item.entry.location!, target = targetPath(root, relative);
      const current = await fileState(root, relative);
      if (current?.sha256 === item.entry.sha256 && current.bytes === item.entry.bytes) continue;
      await checkPlainResourcePath(path.dirname(target), 'directory', 'create');
      await atomicWrite(target, item.bytes.toString('utf8'), false, async () => {
        await guard?.();
        if ((await fileState(root, relative))?.token !== tokens.get(relative)) throw new Error(`资源文件在同步时被外部修改：${relative}`);
        if (!tokens.get(relative)) return 'create-only';
      });
    }
    for (const item of state.files) await readIndexedProjectAsset(root, { entry: item, label: '项目资源' });
    await checkPlainResourcePath(path.join(root, '.studio'), 'directory', 'create');
    await (await stageProjectAssetFiles(root, [{ label: '资源目录历史索引', entry: { file: `.studio/resource-manifests/${state.manifest}.json`, sha256: state.manifest, bytes: Buffer.byteLength(manifest) }, bytes: Buffer.from(manifest) }])).verify();
    await atomicWrite(targetPath(root, ledgerPath), JSON.stringify(state, null, 2) + '\n', false, guard);
    const retained: string[] = [];
    const live = new Set(state.files.map(item => item.file.toLowerCase()));
    for (const item of previous?.files ?? []) {
      if (live.has(item.file.toLowerCase())) continue;
      try {
        await guard?.();
        const before = await fileState(root, item.file);
        if (!before) continue;
        if (before.token !== tokens.get(item.file) || before.sha256 !== item.sha256) { retained.push(item.file); continue; }
        await fs.unlink(targetPath(root, item.file));
      } catch { retained.push(item.file); }
    }
    const liveDirectories = new Set(state.directories.map(directory => directory.toLowerCase()));
    for (const directory of [...previous?.directories ?? []].sort((left, right) => right.length - left.length)) {
      if (liveDirectories.has(directory.toLowerCase())) continue;
      try {
        if (await checkPlainResourcePath(targetPath(root, directory), 'directory', 'optional')) await fs.rmdir(targetPath(root, directory));
      } catch { continue; }
    }
    return retained;
  } };
}

export async function verifyPublishedResourceDirectory(root: string, projectId: string, manifest: string) {
  const ledger = await readLedger(root);
  if (!ledger || ledger.projectId !== projectId || ledger.manifest !== assetDocumentDigest(manifest)) return false;
  for (const item of ledger.files) await readIndexedProjectAsset(root, { entry: item, label: '可见资源文件' });
  return true;
}
