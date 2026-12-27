import { existsSync, lstatSync, promises as fs, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { isExtensionMediaPath } from '../core/extension-package';
import { assetFiles, type Asset } from '../core/model';
import { containedPath } from './project-store';
import { resolveSharedExtensionMedia } from './shared-extension-media';
import { checkResourceLinks, checkResourceLinksAsync, ImplicitNetworkLinkError } from './asset-local-path';

export const resourcePathLedger = '.studio/resource-paths.json';
export interface ResourcePathLedger { version: 1; paths: Record<string, string>; assets?: Record<string, Record<string, string>> }
function parseResourcePaths(root: string, text: string): ResourcePathLedger {
  const data = JSON.parse(text) as ResourcePathLedger;
  if (data.version !== 1 || !data.paths || typeof data.paths !== 'object' || Array.isArray(data.paths)) throw new Error('素材路径恢复记录无效。');
  for (const [from, to] of Object.entries(data.paths)) { containedPath(root, from); if (typeof to !== 'string') throw new Error('素材路径恢复记录无效。'); containedPath(root, to); }
  if (data.assets) for (const aliases of Object.values(data.assets)) {
    if (!aliases || typeof aliases !== 'object' || Array.isArray(aliases)) throw new Error('素材路径恢复记录无效。');
    for (const [from, to] of Object.entries(aliases)) { containedPath(root, from); if (typeof to !== 'string') throw new Error('素材路径恢复记录无效。'); containedPath(root, to); }
  }
  return data;
}
export function readResourcePaths(root: string): ResourcePathLedger {
  const file = containedPath(root, resourcePathLedger);
  checkResourceLinks(file);
  if (!existsSync(file)) return { version: 1, paths: {} };
  return parseResourcePaths(root, readFileSync(file, 'utf8'));
}
const cache = new Map<string, { stamp: string; ledger: ResourcePathLedger }>();
function cachedLedger(root: string) {
  const file = containedPath(root, resourcePathLedger);
  checkResourceLinks(file);
  const info = existsSync(file) ? statSync(file) : undefined, stamp = info ? `${info.mtimeMs}/${info.ctimeMs}/${info.size}` : '';
  let entry = cache.get(root);
  if (!entry || entry.stamp !== stamp) { entry = { stamp, ledger: readResourcePaths(root) }; if (cache.size >= 16) cache.delete(cache.keys().next().value!); cache.set(root, entry); }
  return entry.ledger;
}

/** Old undo snapshots and project backups remain usable after physical moves. */
export function resolveResourcePath(root: string, relative: string, assetId?: string): string {
  let file = containedPath(root, relative);
  checkResourceLinks(file);
  if (isExtensionMediaPath(relative)) {
    try { lstatSync(file); return file; }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    return resolveSharedExtensionMedia(relative) ?? file;
  }
  if (!assetId && existsSync(file)) return file;
  const { paths, assets } = cachedLedger(root), aliases = assetId ? assets?.[assetId] ?? {} : {}, seen = new Set<string>();
  let key = relative.replaceAll('\\', '/').toLowerCase();
  while (!seen.has(key)) {
    seen.add(key);
    // A display name can later be reused by a different asset. Identity-specific
    // aliases must win over that new file when restoring an old snapshot.
    const next = aliases[key] ?? (!existsSync(file) ? paths[key] : undefined);
    if (!next) return file;
    file = containedPath(root, next); checkResourceLinks(file); key = next.replaceAll('\\', '/').toLowerCase();
  }
  return containedPath(root, relative);
}

export function storedResourceName(root: string, relative: string, assetId: string): string {
  if (isExtensionMediaPath(relative)) return relative;
  try { return relativeResourcePath(root, resolveResourcePath(root, relative, assetId)); }
  catch (error) { if (error instanceof ImplicitNetworkLinkError) return relative; throw error; }
}

async function resolveResourceAlias(root: string, original: string, key: string, paths: ResourcePathLedger['paths'], aliases: Record<string, string> | undefined, existence?: Map<string, boolean>, signal?: AbortSignal) {
  const seen = new Set<string>();
  let file = original;
  while (!seen.has(key)) {
    signal?.throwIfAborted();
    seen.add(key);
    let next = aliases && Object.hasOwn(aliases, key) ? aliases[key] : undefined;
    if (!next && Object.hasOwn(paths, key)) {
      let exists = existence?.get(file);
      if (exists === undefined) {
        await checkResourceLinksAsync(file, signal);
        exists = await fs.access(file).then(() => true, () => false);
        existence?.set(file, exists);
      }
      if (!exists) next = paths[key];
    }
    if (!next) return file;
    file = containedPath(root, next); key = next.replaceAll('\\', '/').toLowerCase();
  }
  return original;
}

export function localResourceBatch(root: string) {
  let ledger: ResourcePathLedger | undefined;
  return async (asset: Asset, signal: AbortSignal) => {
    signal.throwIfAborted();
    const original = containedPath(root, asset.path);
    ledger ??= readResourcePaths(root);
    const key = asset.path.replaceAll('\\', '/').toLowerCase();
    return resolveResourceAlias(root, original, key, ledger.paths, ledger.assets?.[asset.id], undefined, signal);
  };
}

export async function resolveAssetDiscoveryPaths(root: string, assets: readonly Asset[]): Promise<Set<string>> {
  if (!assets.length) return new Set();
  const ledgerFile = containedPath(root, resourcePathLedger);
  await checkResourceLinksAsync(ledgerFile);
  const ledger = await fs.readFile(ledgerFile, 'utf8').then(text => parseResourcePaths(root, text)).catch(() => undefined);
  const known = new Set<string>(), references = new Set<string>(), existence = new Map<string, boolean>();
  for (const asset of assets) for (const relative of assetFiles(asset)) {
    const external = asset.externalFiles?.[relative] ?? (relative === asset.path ? asset.externalPath : undefined);
    const reference = JSON.stringify([asset.id, relative, external || undefined]);
    if (references.has(reference)) continue;
    references.add(reference);
    const file = containedPath(root, relative);
    if (external) {
      known.add(path.isAbsolute(external) && !external.includes('\0') ? path.resolve(external) : file);
    } else if (!ledger || isExtensionMediaPath(relative)) {
      known.add(file);
    } else {
      const key = relative.replaceAll('\\', '/').toLowerCase();
      const aliases = asset.id ? ledger.assets?.[asset.id] : undefined;
      known.add((aliases && Object.hasOwn(aliases, key)) || Object.hasOwn(ledger.paths, key)
        ? await resolveResourceAlias(root, file, key, ledger.paths, aliases, existence) : file);
    }
  }
  return known;
}

export function relativeResourcePath(root: string, file: string) { return path.relative(root, file).split(path.sep).join('/'); }
