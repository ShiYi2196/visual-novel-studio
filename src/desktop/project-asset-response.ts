import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { Asset } from '../core/model';
import { isExtensionMediaPath } from '../core/extension-package';
import { assetResponse, networkAssetResponse } from './asset-response';
import { checkLocalAssetLinks, externalAssetFile, networkShare, withProjectAssetFile, type AssetOwner } from './network-asset-access';
import { containedPath } from './project-store';
import { openNetworkFile } from './network-file-reader';
import { isResolvedSharedMedia, resolveSharedExtensionMedia } from './shared-extension-media';

export function serveProjectAsset(project: AssetOwner, directory: string, asset: Asset, relative: string, request: Request): Promise<Response> {
  const external = externalAssetFile(asset, relative);
  return withProjectAssetFile(project, directory, asset, relative, async (file, signal) => {
    if (external && networkShare(external) && signal) return networkAssetResponse(await openNetworkFile(file, signal), request, signal,
      (read, active) => withProjectAssetFile(project, directory, asset, relative, (_file, chunk) => read(chunk ?? active), { signal: active }));
    const real = await fs.realpath(file);
    signal?.throwIfAborted();
    if (!external) {
      const base = await fs.realpath(directory), subpath = path.relative(base, real);
      if ((!subpath || subpath === '..' || subpath.startsWith('..' + path.sep) || path.isAbsolute(subpath)) && !isResolvedSharedMedia(base, relative, real)) return new Response(null, { status: 404 });
    }
    signal?.throwIfAborted();
    return assetResponse(real, request, signal);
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
  const subpath = path.relative(await fs.realpath(directory), real);
  if (!subpath || subpath === '..' || subpath.startsWith('..' + path.sep) || path.isAbsolute(subpath)) return new Response(null, { status: 404 });
  return assetResponse(real, request);
}
