import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { Asset } from '../core/model';
import { isExtensionMediaPath } from '../core/extension-package';
import { assetResponse, networkAssetResponse } from './asset-response';
import { checkLocalAssetLinks, externalAssetFile, networkShare, withProjectAssetFile, type AssetOwner } from './network-asset-access';
import { containedPath } from './project-store';
import { localResourceBatch } from './resource-paths';
import { openNetworkFile } from './network-file-reader';
import { isResolvedSharedMedia, resolveSharedExtensionMedia } from './shared-extension-media';

function insideProject(base: string, real: string) {
  const relative = path.relative(base, real);
  return !!relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

export function localProjectAssetBatch(directory: string) {
  const root = path.resolve(directory);
  const resolve = localResourceBatch(root);
  let base: Promise<string> | undefined;
  return async (asset: Asset, signal: AbortSignal) => {
    if (externalAssetFile(asset) || isExtensionMediaPath(asset.path)) throw new Error('此素材需要单独读取。');
    const declared = containedPath(root, asset.path);
    await checkLocalAssetLinks(declared, root, signal);
    const resolved = await resolve(asset, signal);
    if (path.relative(declared, resolved)) await checkLocalAssetLinks(resolved, root, signal);
    signal.throwIfAborted();
    const [owner, real] = await Promise.all([base ??= fs.realpath(root), fs.realpath(resolved)]);
    signal.throwIfAborted();
    if (!insideProject(owner, real)) throw new Error('素材路径离开作品目录。');
    return real;
  };
}

export function serveProjectAsset(project: AssetOwner, directory: string, asset: Asset, relative: string, request: Request, highWaterMark?: number): Promise<Response> {
  const external = externalAssetFile(asset, relative);
  return withProjectAssetFile(project, directory, asset, relative, async (file, signal) => {
    if (external && networkShare(external) && signal) return networkAssetResponse(await openNetworkFile(file, signal), request, signal,
      (read, active) => withProjectAssetFile(project, directory, asset, relative, (_file, chunk) => read(chunk ?? active), { signal: active }));
    const real = await fs.realpath(file);
    signal?.throwIfAborted();
    if (!external) {
      const base = await fs.realpath(directory);
      if (!insideProject(base, real) && !isResolvedSharedMedia(base, relative, real)) return new Response(null, { status: 404 });
    }
    signal?.throwIfAborted();
    return assetResponse(real, request, signal, external ? undefined : highWaterMark);
  }, { signal: request.signal });
}

export async function serveUnlistedProjectFile(directory: string, relative: string, request: Request): Promise<Response> {
  const file = containedPath(directory, relative);
  await checkLocalAssetLinks(file, path.resolve(directory), request.signal);
  if (isExtensionMediaPath(relative)) {
    const local = await fs.lstat(file).catch(error => { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; });
    if (!local) {
      request.signal.throwIfAborted();
      const shared = resolveSharedExtensionMedia(relative);
      return shared ? assetResponse(shared, request) : new Response(null, { status: 404 });
    }
  }
  const real = await fs.realpath(file);
  if (!insideProject(await fs.realpath(directory), real)) return new Response(null, { status: 404 });
  return assetResponse(real, request);
}
