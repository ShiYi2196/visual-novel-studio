import { promises as fs } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const builder = createRequire(require.resolve('electron-builder/package.json'));
const { FileMatcher } = builder('app-builder-lib/out/fileMatcher.js');

export async function checkBundledExtensions(resources, filter) {
  const included = new FileMatcher(resources, resources, value => value, filter).createFilter();
  const root = path.join(resources, 'extensions');
  const folders = new Set(['studio.base-1.1.0']);
  for (const entry of await fs.readdir(root, { withFileTypes: true })) {
    const manifest = path.join(root, entry.name, 'extension.vns.json');
    if (entry.isDirectory() && included(manifest, { isDirectory: () => false })) folders.add(entry.name);
  }
  for (const folder of folders) {
    for (const name of ['extension.vns.json', 'project.vns.json']) {
      const file = path.join(root, folder, name);
      if (!included(file, { isDirectory: () => false }) || !(await fs.lstat(file)).isFile()) {
        throw new Error(`随附扩展「${folder}」缺少发行文件 ${name}。`);
      }
    }
  }
  return [...folders];
}
