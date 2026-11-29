import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync, type Stats } from 'node:fs';
import path from 'node:path';
import { extensionMediaDigest, isExtensionMediaPath } from '../core/extension-package';
import { checkResourceLinks } from './asset-local-path';

export interface SharedExtensionMediaLocation { directory: string; relative: string }
type Resolver = (relative: string) => readonly SharedExtensionMediaLocation[];
let resolver: Resolver | undefined;
const additionalResolvers = new Set<Resolver>();
const checked = new Map<string, string>();
const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT';
const samePath = (left: string, right: string) => path.relative(left, right) === '';
const stamp = (info: Stats) => `${info.dev}/${info.ino}/${info.size}/${info.mtimeMs}/${info.ctimeMs}`;

export function setSharedExtensionMediaResolver(next: Resolver) {
  resolver = next;
  checked.clear();
  return () => { if (resolver === next) { resolver = undefined; checked.clear(); } };
}

export function addSharedExtensionMediaResolver(next: Resolver) {
  additionalResolvers.add(next);
  checked.clear();
  return () => { additionalResolvers.delete(next); checked.clear(); };
}

function checkedLocation(location: SharedExtensionMediaLocation) {
  const root = path.resolve(location.directory), file = path.resolve(root, location.relative);
  if (path.isAbsolute(location.relative) || path.win32.isAbsolute(location.relative) || location.relative.includes('\0') || location.relative.replaceAll('\\', '/').split('/').some(part => part === '..' || part.includes(':')) || !file.toLowerCase().startsWith((root + path.sep).toLowerCase())) throw new Error('共享扩展素材路径无效。');
  const volume = path.parse(file).root;
  let current = volume;
  const parts = file.slice(volume.length).split(path.sep);
  let info: Stats | undefined;
  for (const [index, part] of parts.entries()) {
    current = path.join(current, part);
    info = lstatSync(current);
    if (info.isSymbolicLink() || index < parts.length - 1 && !info.isDirectory()) throw new Error('共享扩展素材路径不能经过链接。');
  }
  if (!info?.isFile() || !samePath(realpathSync(file), file)) throw new Error('共享扩展素材不是普通文件。');
  return { file, info };
}

function verifyLocation(relative: string, location: SharedExtensionMediaLocation) {
  const { file, info } = checkedLocation(location), expected = extensionMediaDigest(relative);
  if (!expected || info.size <= 0 || info.size > 256 * 1024 * 1024) throw new Error('共享扩展素材为空、过大或路径无效。');
  const signature = stamp(info), cacheKey = `${file}\0${expected}`;
  if (checked.get(cacheKey) === signature) return file;
  const descriptor = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const before = fstatSync(descriptor);
    if (!before.isFile() || stamp(before) !== signature) throw new Error('读取共享扩展素材时文件已改变。');
    const hash = createHash('sha256'), buffer = Buffer.allocUnsafe(Math.min(1024 * 1024, before.size));
    let offset = 0;
    while (offset < before.size) {
      const count = readSync(descriptor, buffer, 0, Math.min(buffer.length, before.size - offset), offset);
      if (!count) throw new Error('读取共享扩展素材时文件已改变。');
      hash.update(buffer.subarray(0, count)); offset += count;
    }
    if (stamp(fstatSync(descriptor)) !== signature || stamp(checkedLocation(location).info) !== signature) throw new Error('读取共享扩展素材时文件已改变。');
    if (hash.digest('hex') !== expected) throw new Error(`共享扩展素材已被修改或损坏：${relative}。请从原扩展恢复，避免影响其他作品。`);
    if (checked.size >= 4096) checked.delete(checked.keys().next().value!);
    checked.set(cacheKey, signature);
    return file;
  } finally { closeSync(descriptor); }
}

function resolveFrom(relative: string, candidates: Iterable<Resolver>): string | undefined {
  if (!isExtensionMediaPath(relative)) return;
  for (const candidate of candidates) for (const location of candidate(relative)) {
    try { return verifyLocation(relative, location); }
    catch (error) { if (!missing(error)) throw error; }
  }
}

export function resolveSharedExtensionMedia(relative: string): string | undefined {
  return resolveFrom(relative, resolver ? [resolver, ...additionalResolvers] : additionalResolvers);
}

export function resolveIndependentSharedExtensionMedia(relative: string): string | undefined {
  return resolveFrom(relative, additionalResolvers);
}

export function isResolvedSharedMedia(root: string, relative: string, resolved?: string): boolean {
  if (!isExtensionMediaPath(relative)) return false;
  const local = path.resolve(root, relative);
  checkResourceLinks(local);
  try { lstatSync(local); return false; }
  catch (error) { if (!missing(error)) throw error; }
  const shared = resolveSharedExtensionMedia(relative);
  return !!shared && (!resolved || samePath(shared, resolved));
}
