import { createHash } from 'node:crypto';
import { constants, createReadStream, createWriteStream, promises as fs } from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { assetFiles, type Asset, type Project } from '../core/model';
import type { RunResult } from '../core/bridge';
import { extensionMediaDigest } from '../core/extension-package';
import { gameAssetPolicy } from '../core/game-asset-policy';
import { verifyProjectExtensionMedia } from '../desktop/extension-library';
import { checkLocalAssetLinks, externalAssetFile, networkShare, withProjectAssetFile } from '../desktop/network-asset-access';
import { assetSourceInfo, copyNetworkFile, readAssetBytes } from '../desktop/network-file-reader';
import { containedPath } from '../desktop/project-store';
import { isResolvedSharedMedia } from '../desktop/shared-extension-media';
import { authorizeProjectCode, projectCodeRequest, verifyProjectCodeTrust, type ProjectCodeRequest } from '../desktop/runtime-extension-library';

const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const perCodeFile = 128 * 1024 * 1024, perProjectCode = 512 * 1024 * 1024;
type Copy = { asset: Asset; relative: string; destination: string; real: string; digest?: string; bytes?: Buffer };
export type GameAssetPlan = { project: Project; directory: string; files: Copy[]; code?: ProjectCodeRequest };
export class GameAssetError extends Error {
  constructor(readonly asset: Asset, problem: unknown) { super(`素材“${asset.name}”：${problem instanceof Error ? problem.message : String(problem)}`); }
}

async function readCode(real: string, remaining: number, signal?: AbortSignal) {
  const handle = await fs.open(real, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    signal?.throwIfAborted();
    const before = await handle.stat();
    if (!before.isFile() || before.size > Math.min(perCodeFile, remaining)) throw new Error('原生代码文件过大或不是普通文件。');
    const bytes = Buffer.alloc(before.size);
    for (let offset = 0; offset < bytes.length;) {
      signal?.throwIfAborted();
      const { bytesRead } = await handle.read(bytes, offset, Math.min(bytes.length - offset, 1024 * 1024), offset);
      if (!bytesRead) throw new Error('原生代码文件在读取时已改变。');
      offset += bytesRead;
    }
    signal?.throwIfAborted();
    const after = await handle.stat();
    if (before.size !== after.size || before.ctimeMs !== after.ctimeMs || before.mtimeMs !== after.mtimeMs) throw new Error('原生代码文件在读取时已改变。');
    return bytes;
  } finally { await handle.close(); }
}

export async function planGameAssets(project: Project, directory: string, options: { aliases?: readonly { source: string; destination: string }[]; windows: boolean; signal?: AbortSignal }): Promise<GameAssetPlan> {
  await checkLocalAssetLinks(path.resolve(directory), undefined, options.signal);
  const root = await fs.realpath(directory), aliases = new Map(options.aliases?.map(file => [file.source, file.destination])), seen = new Map<string, Copy>();
  let codeBytes = 0;
  for (const asset of project.assets) for (const relative of assetFiles(asset)) {
    const destination = (aliases.get(relative) ?? relative).replaceAll('\\', '/'), external = externalAssetFile(asset, relative), declared = [relative, ...(external ? [external] : [])];
    const problem = gameAssetPolicy(destination, declared, project.resourceSettings?.directory).problem;
    if (problem) throw new GameAssetError(asset, problem);
    await withProjectAssetFile(project, directory, asset, relative, async (file, signal) => {
      const { real } = await assetSourceInfo(file, signal);
      signal?.throwIfAborted();
      const subpath = path.relative(root, real);
      if (!external && (!subpath || subpath === '..' || subpath.startsWith('..' + path.sep) || path.isAbsolute(subpath)) && !isResolvedSharedMedia(directory, relative, real)) throw new Error('资源链接离开项目目录。');
      const policy = gameAssetPolicy(destination, [...declared, file, real], project.resourceSettings?.directory);
      if (policy.problem) throw new Error(`素材“${asset.name}”：${policy.problem}`);
      const key = destination.toLowerCase(), previous = seen.get(key);
      if (previous) {
        if (previous.destination !== destination || path.relative(previous.real, real) !== '' || previous.relative !== relative || !!previous.bytes !== policy.code) throw new Error(`多个素材使用相同构建目标但来源不同：${destination}`);
        return;
      }
      await verifyProjectExtensionMedia(directory, [relative]);
      signal?.throwIfAborted();
      const entry: Copy = { asset, relative, destination, real };
      if (policy.code) {
        if (!options.windows) throw new Error('作品中的原生代码素材仅支持 Windows，不能导出 Android。');
        entry.bytes = networkShare(file) ? await readAssetBytes(file, Math.min(perCodeFile, perProjectCode - codeBytes), signal) : await readCode(real, perProjectCode - codeBytes, signal);
        entry.digest = sha256(entry.bytes); codeBytes += entry.bytes.length;
      } else {
        entry.digest = extensionMediaDigest(relative);
      }
      signal?.throwIfAborted();
      seen.set(key, entry);
    }, { signal: options.signal }).catch(error => { throw new GameAssetError(asset, error); });
  }
  const files = [...seen.values()], protectedFiles = files.flatMap(file => file.bytes ? [{ destination: file.destination, source: file.real, sha256: file.digest!, size: file.bytes.length }] : []);
  const code = protectedFiles.length ? projectCodeRequest(project, directory, protectedFiles) : undefined;
  if (code) await authorizeProjectCode(code, options.signal);
  return { project, directory, files, code };
}

export async function copyGameAssets(plan: GameAssetPlan, gameRoot: string, signal?: AbortSignal) {
  for (const entry of plan.files) {
    signal?.throwIfAborted();
    const target = containedPath(gameRoot, entry.destination);
    await fs.mkdir(path.dirname(target), { recursive: true });
    if (entry.bytes) await fs.writeFile(target, entry.bytes, { flag: 'wx', signal });
    else await withProjectAssetFile(plan.project, plan.directory, entry.asset, entry.relative, async (file, active) => {
      const { real } = await assetSourceInfo(file, active);
      if (path.relative(entry.real, real) !== '') throw new Error(`复制时素材来源路径已改变：${entry.relative}`);
      active?.throwIfAborted();
      if (active && networkShare(file)) await copyNetworkFile(file, target, active);
      else if (active) await pipeline(createReadStream(real), createWriteStream(target), { signal: active });
      else await fs.copyFile(real, target);
    }, { signal, settleOnAbort: true });
    if (entry.digest && sha256(await fs.readFile(target, { signal })) !== entry.digest) throw new Error(`复制素材时文件已改变：${entry.relative}。请核对来源后重试。`);
  }
}

const compiledProofs = new WeakMap<RunResult, { gameRoot: string; code: ProjectCodeRequest; products: { path: string; digest: string }[] }>();
export async function retainGameAssetTrust(result: RunResult, gameRoot: string, code?: ProjectCodeRequest) {
  if (!code) return;
  const products: { path: string; digest: string }[] = [];
  for (const file of code.files.filter(file => /\.rpy$/i.test(file.destination))) {
    const product = containedPath(gameRoot, file.destination + 'c');
    products.push({ path: product, digest: sha256(await fs.readFile(product)) });
  }
  compiledProofs.set(result, { gameRoot: path.resolve(gameRoot), code, products });
}
export async function verifyGameAssetTrust(gameRoot: string, proof?: ProjectCodeRequest) {
  if (!proof) return;
  await verifyProjectCodeTrust(proof.fingerprint);
  for (const file of proof.files) {
    const actual = containedPath(gameRoot, file.destination);
    if (sha256(await fs.readFile(actual)) !== file.sha256) throw new Error(`构建后的原生代码已改变：${file.destination}。请重新构建并核对指纹。`);
  }
}
export async function verifyCompiledGameAssets(gameRoot: string, result: RunResult) {
  const proof = compiledProofs.get(result);
  if (!proof) return;
  if (proof.gameRoot !== path.resolve(gameRoot)) throw new Error('构建证明与游戏目录不一致。');
  await verifyGameAssetTrust(gameRoot, proof.code);
  for (const product of proof.products) if (sha256(await fs.readFile(product.path)) !== product.digest) throw new Error('原生代码的编译产物已改变。请重新构建。');
}
