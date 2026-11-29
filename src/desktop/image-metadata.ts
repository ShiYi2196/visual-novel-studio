import type { Project } from '../core/model';
import { withProjectAssetFile } from './network-asset-access';
import { assetSourceInfo, readAssetBytes } from './network-file-reader';
import { imageMetadataConcurrency, pngMetadataAsync } from './image-metadata-worker-pool';
import type { PngMetadata } from './png-metadata';
export { pngMetadata } from './png-metadata';
export { pngMetadataAsync } from './image-metadata-worker-pool';

const metadataCache = new Map<string, { stamp: string; result: Promise<PngMetadata> }>();
async function readMetadata(file: string, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const { stamp } = await assetSourceInfo(file, signal);
  signal?.throwIfAborted();
  const previous = metadataCache.get(file);
  if (previous?.stamp === stamp) return previous.result;
  const result = readAssetBytes(file, 256 * 1024 * 1024, signal).then(bytes => { signal?.throwIfAborted(); return pngMetadataAsync(bytes); });
  if (metadataCache.size >= 128) metadataCache.delete(metadataCache.keys().next().value!);
  metadataCache.set(file, { stamp, result });
  try { return await result; }
  catch (error) { if (metadataCache.get(file)?.result === result) metadataCache.delete(file); throw error; }
}

/** Enrich the in-memory copy of older projects; opening never rewrites their files. */
export async function withPortraitMetadata(project: Project, directory: string, signal?: AbortSignal): Promise<Project> {
  const portraits = new Set(project.characters.flatMap(c => c.expressions.map(e => e.assetId)));
  const assets = [...project.assets];
  const missing = assets.flatMap((asset, index) => portraits.has(asset.id) && !asset.visibleBounds && /\.png$/i.test(asset.path) ? [index] : []);
  let next = 0, changed = false;
  await Promise.all(Array.from({ length: Math.min(imageMetadataConcurrency, missing.length) }, async () => {
    while (next < missing.length) {
      const index = missing[next++], asset = assets[index];
      try { assets[index] = { ...asset, ...await withProjectAssetFile(project, directory, asset, asset.path, readMetadata, { signal }) }; changed = true; }
      catch { signal?.throwIfAborted(); }
    }
  }));
  return changed ? { ...project, assets } : project;
}
