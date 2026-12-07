import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { constants, promises as fs } from 'node:fs';
import path from 'node:path';
import { assetFiles, type Project } from '../../src/core/model';
import { containedPath } from '../../src/desktop/project-store';

export const sha256 = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
export const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT';
export const samePath = (left: string, right: string) => path.relative(left, right) === '';
export const serialized = (value: unknown) => JSON.stringify(value, null, 2) + '\n';

export function templateOptions() {
  const args = process.argv.slice(2);
  assert.ok(args.length === 4 && args[0] === '--package' && args[2] === '--templates', '用法：--package <饿殍素材包目录绝对路径> --templates <本机 templates 目录绝对路径>');
  for (const value of [args[1], args[3]]) assert.ok(path.isAbsolute(value) && !/^[/\\]{2}/u.test(value), '只接受本机绝对路径。');
  const source = path.resolve(args[1]), templates = path.resolve(args[3]);
  const version = /^local\.hungry-lamb-interface-(1\.1\.[23])$/.exec(path.basename(source))?.[1];
  assert.ok(version, '请选择饿殍素材包 1.1.2 或 1.1.3。');
  assert.equal(path.basename(templates), 'templates');
  for (const [first, second] of [[source, templates], [templates, source]]) {
    const relative = path.relative(first, second);
    assert.ok(path.isAbsolute(relative) || relative === '..' || relative.startsWith('..' + path.sep), '来源和本机模板目录不能重叠。');
  }
  return { source, templates, version };
}

export async function plainDirectory(directory: string) {
  const info = await fs.lstat(directory);
  assert.ok(info.isDirectory() && !info.isSymbolicLink() && samePath(directory, await fs.realpath(directory)), `目录必须位于本机且不能经过链接：${directory}`);
  return info;
}

export async function readPlain(root: string, relative: string, limit = 256 * 1024 * 1024) {
  assert.ok(relative.split(/[/\\]/u).every(part => part && part !== '.' && part !== '..' && !/[<>:"|?*\x00-\x1f]|[ .]$/u.test(part) && !/^(?:CON|PRN|AUX|NUL|(?:COM|LPT)[1-9])(?:\.|$)/iu.test(part)), '素材路径必须是普通相对文件名。');
  const file = containedPath(root, relative);
  await plainDirectory(path.dirname(file));
  const namedBefore = await fs.lstat(file);
  assert.ok(namedBefore.isFile() && !namedBefore.isSymbolicLink() && samePath(file, await fs.realpath(file)), `拒绝读取链接或非普通文件：${file}`);
  const handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const info = await handle.stat();
    assert.ok(info.isFile() && info.dev === namedBefore.dev && info.ino === namedBefore.ino && info.size > 0 && info.size <= limit, `不是预期的普通文件或体积超限：${file}`);
    const check = async () => {
      const named = await fs.lstat(file);
      assert.ok(!named.isSymbolicLink() && named.dev === info.dev && named.ino === info.ino && named.size === info.size && named.ctimeMs === info.ctimeMs && samePath(file, await fs.realpath(file)), `文件被替换或经过链接：${file}`);
    };
    await check();
    const bytes = Buffer.allocUnsafe(info.size);
    for (let offset = 0; offset < bytes.length;) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset);
      assert.ok(bytesRead, `读取期间文件变短：${file}`); offset += bytesRead;
    }
    await check();
    return bytes;
  } finally { await handle.close(); }
}

export function projectFiles(project: Project) {
  assert.ok(!project.extensions?.installed.length && !project.extensions?.adoptions.length, '来源应当是独立模板，不允许借用共享缓存。');
  assert.ok(project.assets.every(asset => asset.kind !== 'script' && !asset.externalPath && !Object.keys(asset.externalFiles ?? {}).length), '不读取外部路径或代码素材。');
  const files = [...new Set(project.assets.flatMap(asset => assetFiles(asset)))];
  for (const relative of files) assert.match(relative, /^assets\/.+\.(?:png|jpe?g|avif|webp|json|atlas|ttf|otf|ogg|opus|wav|mp3|flac|ogv|webm|mp4)$/iu);
  return files;
}
