import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extensionVersionSchema } from '../src/core/extension-state';
import { exportExtension } from '../src/desktop/extension-export';
import { extensionManifestFile, readExtensionFolder } from '../src/desktop/extension-library';
import { parseProject, PROJECT_FILENAME } from '../src/desktop/project-store';
import { hungryLambLocal, hungryLambSelection } from './lib/hungry-lamb-interface';
import { hungryLambLocalCover } from './lib/hungry-lamb-local-cover';
import { hungryLambAssetLayout } from './lib/hungry-lamb-package-layout';
import { migrateHungryLambPackage } from './lib/hungry-lamb-page-logic';

const root = fileURLToPath(new URL('../', import.meta.url));
const within = (parent: string, target: string) => {
  const relative = path.relative(parent, target);
  return !relative || relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
};

export async function exportHungryLambLocal(source: string, parent: string, version?: string) {
  const chosen = await fs.realpath(source);
  const file = (await fs.stat(chosen)).isDirectory() ? path.join(chosen, PROJECT_FILENAME) : chosen;
  const input = path.dirname(await fs.realpath(file)), output = await fs.realpath(parent), studio = await fs.realpath(root);
  const metadata = { ...hungryLambLocal, version: extensionVersionSchema.parse(version ?? hungryLambLocal.version) };
  const versionParts = metadata.version.split('.').map(Number);
  if (versionParts[0] < 1 || versionParts[0] === 1 && versionParts[1] < 1) throw new Error('新版饿殍素材包的版本不得低于 1.1.0，不会覆盖旧版包。');
  if (within(studio, output) || within(input, output) || within(path.join(output, `${metadata.id}-${metadata.version}`), input)) throw new Error('本机原外观包必须放在编辑器仓库和源工程之外的独立目录。');
  const hasManifest = path.basename(file) === PROJECT_FILENAME && await fs.lstat(path.join(input, extensionManifestFile)).then(() => true, error => {
    if (error.code === 'ENOENT') return false;
    throw error;
  });
  const archive = hasManifest ? await readExtensionFolder(input) : undefined;
  if (archive && archive.manifest.id !== metadata.id) throw new Error('来源扩展不是饿殍素材包或原饿殍界面包。');
  const sourceProject = archive?.project ?? parseProject(JSON.parse(await fs.readFile(file, 'utf8'))).project;
  const development = sourceProject.id.startsWith('dev_') && sourceProject.extensions?.credits?.some(item => item.id === metadata.id);
  if (!archive && sourceProject.id !== 'project_hungry_lamb_interface_sample' && !development) throw new Error('请选择本机授权的饿殍界面样品、发行包或它的独立开发副本。');
  const selection = hungryLambSelection(sourceProject);
  const project = migrateHungryLambPackage(sourceProject, metadata.version);
  const gallery = project.ui.components.find(component => component.id === 'hl_gallery_items');
  if (!gallery?.list) throw new Error('未找到本机样品的画像鉴赏列表。');
  gallery.list.assetIds = [];
  const sourceFileDigests = archive && new Map(archive.manifest.files.map(file => [file.path, file.sha256]));
  return exportExtension(project, input, output, selection, metadata, await hungryLambLocalCover(project, input), { ...hungryLambAssetLayout(project), sourceFileDigests });
}

const help = `生成供本机使用的饿殍素材包，不改写源工程或覆盖已存在的包：
  corepack pnpm extensions:hungry-lamb --source <旧饿殍发行包或授权样品工程> --output <已有的独立父文件夹> [--version 1.1.2]`;

async function main(args: string[]) {
  if (args.length === 1 && ['-h', '--help'].includes(args[0])) return help;
  const options = new Map<string, string>();
  for (let index = 0; index < args.length; index += 2) {
    const key = args[index], value = args[index + 1];
    if (!['--source', '--output', '--version'].includes(key) || options.has(key) || !value?.trim() || value.startsWith('--')) throw new Error(help);
    options.set(key, value);
  }
  if (!options.has('--source') || !options.has('--output')) throw new Error(help);
  return exportHungryLambLocal(options.get('--source')!, options.get('--output')!, options.get('--version'));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main(process.argv.slice(2)).then(result => console.log(result), error => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
}
