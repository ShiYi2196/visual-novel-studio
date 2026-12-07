import { promises as fs, type BigIntStats } from 'node:fs';
import path from 'node:path';

export async function checkPlainResourcePath(file: string, kind: 'file' | 'directory', mode: 'existing' | 'optional' | 'create' = 'existing'): Promise<BigIntStats | undefined> {
  if (!path.isAbsolute(file) || /^[\\/]{2}/u.test(file) || file.includes('\0')) throw new Error('编辑器暂存及复制位置必须使用本机绝对路径。');
  const full = path.resolve(file), root = path.parse(full).root;
  const parts = full.slice(root.length).split(path.sep).filter(Boolean);
  if (!parts.length) {
    if (kind === 'file') throw new Error('资源路径不是普通文件。');
    return fs.lstat(root, { bigint: true });
  }
  let current = root, info: BigIntStats | undefined;
  for (const [index, part] of parts.entries()) {
    current = path.join(current, part);
    const directory = index < parts.length - 1 || kind === 'directory';
    const stat = () => fs.lstat(current, { bigint: true }).catch(error => {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      return undefined;
    });
    info = await stat();
    if (!info && mode === 'create' && directory) {
      await fs.mkdir(current).catch(error => { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; });
      info = await stat();
    }
    if (!info && mode === 'optional') return;
    if (!info) throw new Error(`资源位置缺失：${current}`);
    if (info.isSymbolicLink() || (directory ? !info.isDirectory() : !info.isFile())) throw new Error(`资源路径必须使用普通目录和文件，不能经过链接：${current}`);
  }
  if (path.relative(full, await fs.realpath(full)) !== '') throw new Error(`资源路径经过链接：${full}`);
  return info;
}
