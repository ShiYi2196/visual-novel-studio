import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildOfficialBasePackage } from './lib/official-base-package-content';
import { officialBasePackageFolder } from '../src/core/official-base-contract';

async function main() {
  if (process.argv.slice(2).length) throw new Error('此生成器不接受路径参数，只能写入官方基础包目录。');
  const repository = fileURLToPath(new URL('..', import.meta.url));
  const destination = path.join(repository, 'resources', 'extensions', officialBasePackageFolder);
  const source = buildOfficialBasePackage();
  const files = [
    { name: 'project.vns.json', content: JSON.stringify(source.project, null, 2) + '\n' },
    { name: 'extension.vns.json', content: JSON.stringify(source.manifest, null, 2) + '\n' },
  ];
  const existing = await fs.lstat(destination).catch(error => { if (error.code === 'ENOENT') return; throw error; });
  if (existing && (!existing.isDirectory() || existing.isSymbolicLink())) throw new Error('官方基础包目录必须是普通目录。');
  for (const file of files) {
    const target = path.join(destination, file.name);
    const stat = await fs.lstat(target).catch(error => { if (error.code === 'ENOENT') return; throw error; });
    if (!stat) continue;
    if (!stat.isFile() || stat.isSymbolicLink() || await fs.readFile(target, 'utf8') !== file.content) {
      throw new Error(`已有官方基础包文件与本次内容不同，未覆盖：${target}`);
    }
  }
  await fs.mkdir(destination, { recursive: true });
  for (const file of files) {
    const target = path.join(destination, file.name);
    try { await fs.writeFile(target, file.content, { encoding: 'utf8', flag: 'wx' }); }
    catch (error) {
      if (!(error instanceof Error) || !('code' in error) || error.code !== 'EEXIST') throw error;
      const stat = await fs.lstat(target);
      if (!stat.isFile() || stat.isSymbolicLink() || await fs.readFile(target, 'utf8') !== file.content) throw new Error(`生成期间文件发生变化，未覆盖：${target}`);
    }
  }
  console.log(JSON.stringify({ directory: destination, id: source.manifest.id, version: source.manifest.version,
    components: source.manifest.provides.filter(item => item.kind === 'component').map(item => ({ id: item.id, name: item.name })),
    prefabs: source.manifest.provides.filter(item => item.kind === 'prefab').map(item => ({ id: item.id, name: item.name })),
    assets: source.project.assets.length, sha256: source.manifest.project }, null, 2));
}

void main().catch(error => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
