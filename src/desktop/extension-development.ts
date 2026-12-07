import { randomUUID } from 'node:crypto';
import { promises as fs, type Stats } from 'node:fs';
import path from 'node:path';
import { createExtensionDevelopmentProject, developmentSettingsFromSource, extensionDevelopmentNotes, type ExtensionDevelopmentResult } from '../core/extension-development';
import { extensionDevelopmentSettingsFile } from '../core/extension-mount';
import { parseExtensionManifest, type ExtensionManifest } from '../core/extensions';
import { sameProjectValue } from '../core/project-history';
import { ExtensionLibrary } from './extension-library';
import { containedPath, PROJECT_FILENAME } from './project-store';
import { preparePageAssetProject } from './ui-page-asset-store';

const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT';
const identity = (info: Stats) => `${info.dev}/${info.ino}`;
const stamp = (info: Stats) => `${identity(info)}/${info.size}/${info.mtimeMs}/${info.ctimeMs}`;
const contains = (root: string, target: string) => {
  const relative = path.relative(root, target);
  return relative === '' || relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
};

async function checkedDirectory(directory: string) {
  if (!path.isAbsolute(directory) || directory.includes('\0')) throw new Error('开发副本位置必须是本机绝对路径。');
  const resolved = path.resolve(directory), volume = path.parse(resolved).root;
  let current = volume;
  for (const part of ['', ...resolved.slice(volume.length).split(path.sep).filter(Boolean)]) {
    current = path.join(current, part);
    const info = await fs.lstat(current);
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('开发副本位置必须是普通文件夹，路径不能经过链接。');
  }
  if (path.relative(await fs.realpath(resolved), resolved)) throw new Error('开发副本位置不能经过链接。');
  return fs.lstat(resolved);
}

export async function createExtensionDevelopmentCopy(library: ExtensionLibrary, expected: ExtensionManifest, parentDirectory: string, protectedRoots: string[] = []): Promise<ExtensionDevelopmentResult> {
  const manifest = parseExtensionManifest(expected), parent = path.resolve(parentDirectory);
  if (!path.isAbsolute(parentDirectory)) throw new Error('开发副本位置必须是本机绝对路径。');
  const parentIdentity = identity(await checkedDirectory(parent));
  const directory = path.join(parent, `${manifest.id}-${manifest.version}-dev`);
  for (const root of [library.root, library.bundledRoot, ...protectedRoots]) {
    if (contains(path.resolve(root), directory) || contains(directory, path.resolve(root))) throw new Error('请在共享包库、随附包目录和当前工程之外选择开发副本位置。');
  }
  let ancestor = parent;
  while (true) {
    if (await fs.lstat(path.join(ancestor, PROJECT_FILENAME)).then(() => true, error => { if (missing(error)) return false; throw error; })) throw new Error('开发副本应放在独立文件夹，不能放进已有工程。');
    const next = path.dirname(ancestor);
    if (next === ancestor) break;
    ancestor = next;
  }
  if (await fs.lstat(directory).then(() => true, error => { if (missing(error)) return false; throw error; })) throw new Error(`目标已存在：${directory}。请另选位置；已有文件不会覆盖。`);
  const source = await library.source(manifest.id, manifest.version);
  if (!sameProjectValue(source.manifest, manifest)) throw new Error('扩展来源或版本已变化，请重新打开详情。');
  const { project, files } = createExtensionDevelopmentProject(source, `dev_${randomUUID().replaceAll('-', '')}`);
  const projectText = JSON.stringify(project, null, 2) + '\n';
  if (Buffer.byteLength(projectText, 'utf8') > 32 * 1024 * 1024) throw new Error('补齐来源后的开发工程超过 32 MB，请让作者拆分内容后重新制作扩展。');
  const storage = preparePageAssetProject(project, projectText);
  const owned: { file: string; directory: boolean; signature: string }[] = [];
  const assertParent = async () => {
    if (identity(await checkedDirectory(parent)) !== parentIdentity) throw new Error('创建期间保存位置已改变，请重新选择文件夹。');
  };
  const ownDirectory = async (target: string) => {
    await assertParent();
    await checkedDirectory(path.dirname(target));
    await fs.mkdir(target);
    owned.push({ file: target, directory: true, signature: identity(await checkedDirectory(target)) });
  };
  const assertOwnedDirectories = async () => {
    await assertParent();
    for (const item of owned.filter(item => item.directory)) if (identity(await checkedDirectory(item.file)) !== item.signature) throw new Error('开发副本目录在创建期间发生变化，已停止写入。');
  };
  const write = async (relative: string, bytes: Buffer | string) => {
    const target = containedPath(directory, relative);
    await assertOwnedDirectories();
    const handle = await fs.open(target, 'wx');
    const item = { file: target, directory: false, signature: stamp(await handle.stat()) };
    owned.push(item);
    try { await handle.writeFile(bytes); await handle.sync(); }
    finally { item.signature = stamp(await handle.stat()); await handle.close(); }
  };
  try {
    await ownDirectory(directory);
    const directories = new Set<string>();
    for (const relative of [...files.values(), ...storage.pages.map(page => page.entry.file)]) {
      const segments = relative.split('/').slice(0, -1);
      let target = directory;
      for (const segment of segments) {
        target = path.join(target, segment);
        if (!directories.has(target)) { await ownDirectory(target); directories.add(target); }
      }
    }
    const written = new Set<string>();
    for await (const media of library.developmentMedia(manifest)) {
      const relative = files.get(media.source)!;
      if (!written.has(relative)) { await write(relative, media.bytes); written.add(relative); }
    }
    const latest = await library.source(manifest.id, manifest.version);
    if (!sameProjectValue(latest.manifest, manifest) || !sameProjectValue(latest.project, source.project)) throw new Error('复制期间扩展内容已改变，请重新创建开发副本。');
    await write('开发说明.md', extensionDevelopmentNotes(source));
    const settings = developmentSettingsFromSource(source);
    if (settings) await write(extensionDevelopmentSettingsFile, JSON.stringify(settings, null, 2) + '\n');
    const projectFile = path.join(directory, PROJECT_FILENAME);
    for (const { entry, bytes } of storage.pages) await write(entry.file, bytes);
    await write(PROJECT_FILENAME, storage.contents);
    await assertOwnedDirectories();
    for (const item of owned.filter(item => !item.directory)) {
      const info = await fs.lstat(item.file);
      if (!info.isFile() || info.isSymbolicLink() || stamp(info) !== item.signature) throw new Error('开发副本文件在创建期间发生变化，已停止完成操作。');
    }
    return { directory, projectFile, projectId: project.id, name: project.name };
  } catch (cause) {
    const retained: string[] = [];
    for (const item of [...owned].reverse()) {
      try {
        if (!contains(directory, item.file)) continue;
        await assertParent();
        for (const ancestor of owned.filter(owned => owned.directory && owned.file !== item.file && contains(owned.file, item.file))) {
          if (identity(await checkedDirectory(ancestor.file)) !== ancestor.signature) throw new Error('目标目录已变化');
        }
        await checkedDirectory(path.dirname(item.file));
        const info = await fs.lstat(item.file);
        if (info.isSymbolicLink() || (item.directory ? identity(info) : stamp(info)) !== item.signature) { retained.push(item.file); continue; }
        if (item.directory) await fs.rmdir(item.file); else await fs.unlink(item.file);
      } catch (error) { if (!missing(error)) retained.push(item.file); }
    }
    if (retained.length) throw new Error(`${cause instanceof Error ? cause.message : String(cause)}\n有文件被其他操作改变，已保留以免误删：${directory}。请检查后另选位置。`);
    throw cause;
  }
}
