import { lstatSync, promises as fs, readlinkSync } from 'node:fs';
import path from 'node:path';

export class ImplicitNetworkLinkError extends Error {}

function linkTarget(current: string, link: string, rest: string[]) {
  const normalized = link.replaceAll('/', '\\').replace(/^\\\\\?\\(?=[a-z]:\\)/i, '');
  if (/^(?:\\\\|\\\?\?\\|\\Device\\)/i.test(normalized)) throw new ImplicitNetworkLinkError('素材链接指向未声明的网络共享或设备，请直接引用文件并确认来源。');
  return path.resolve(path.dirname(current), link, ...rest);
}

export function checkResourceLinks(file: string, depth = 0): void {
  if (depth >= 24) throw new ImplicitNetworkLinkError('素材路径经过过多链接。');
  const absolute = path.resolve(file), root = path.parse(absolute).root, parts = absolute.slice(root.length).split(path.sep).filter(Boolean);
  let current = root;
  for (const [index, part] of parts.entries()) {
    current = path.join(current, part);
    const info = lstatSync(current, { throwIfNoEntry: false });
    if (!info) return;
    if (!info.isSymbolicLink()) continue;
    return checkResourceLinks(linkTarget(current, readlinkSync(current), parts.slice(index + 1)), depth + 1);
  }
}

export async function checkResourceLinksAsync(file: string, signal?: AbortSignal, depth = 0): Promise<void> {
  if (depth >= 24) throw new ImplicitNetworkLinkError('素材路径经过过多链接。');
  const absolute = path.resolve(file), root = path.parse(absolute).root, parts = absolute.slice(root.length).split(path.sep).filter(Boolean);
  let current = root;
  for (const [index, part] of parts.entries()) {
    signal?.throwIfAborted(); current = path.join(current, part);
    const info = await fs.lstat(current).catch(error => { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; });
    if (!info) return;
    if (!info.isSymbolicLink()) continue;
    signal?.throwIfAborted();
    return checkResourceLinksAsync(linkTarget(current, await fs.readlink(current), parts.slice(index + 1)), signal, depth + 1);
  }
}
