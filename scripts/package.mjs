import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { prepareBuilderTools } from './prepare-builder-tools.mjs';
import { godotBinaries, godotLicenseDirectory, prepareGodot } from './prepare-godot.mjs';
import { checkBundledExtensions } from './lib/bundled-extension-check.mjs';

const require = createRequire(import.meta.url);
async function run(script, args = [], env = process.env) {
  await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script, ...args], { stdio: 'inherit', windowsHide: true, env });
    child.on('error', reject);
    child.on('close', code => code === 0 ? resolve() : reject(new Error(`构建失败，${script} 退出码为 ${code}。`)));
  });
}
const resources = require('../package.json').build.extraResources.find(entry => entry.from === 'resources' && entry.to === 'resources');
const resourceRoot = path.resolve('resources');
if (!resources?.filter?.length) throw new Error('请在 package.json 中指定发行资源清单。');
await checkBundledExtensions(resourceRoot, resources.filter);
const builder = createRequire(require.resolve('electron-builder/package.json'));
const { FileMatcher } = builder('app-builder-lib/out/fileMatcher.js');
const included = new FileMatcher(resourceRoot, resourceRoot, value => value, resources.filter).createFilter();
await prepareGodot();
for (const relative of [
  'CONTENT-NOTICES.md', godotLicenseDirectory + '/LICENSE.txt',
  ...godotBinaries.map(name => 'godot-bin/' + name), 'godot/project.godot', 'godot/main.tscn',
  'godot/player.gd', 'godot/story.gd', 'godot/blueprint_vm.gd', 'godot/tools/canvas.gd', 'godot/tools/canvas_story.gd', 'godot/tools/pack.gd',
]) {
  const file = path.join(resourceRoot, relative);
  if (!included(file, { isDirectory: () => false })) throw new Error('发行资源清单未包含 ' + relative);
  const info = await fs.lstat(file);
  if (!info.isFile() || !info.size) throw new Error('发行资源缺失或为空，' + relative);
}
await run(require.resolve('typescript/bin/tsc'), ['--noEmit']);
await run(path.join(path.dirname(require.resolve('vite/package.json')), 'bin', 'vite.js'), ['build']);
await import('./build-desktop.mjs');
const cache = await prepareBuilderTools();
await run(path.join(path.dirname(require.resolve('electron-builder/package.json')), 'cli.js'), ['--win', 'nsis', '--x64', `--config.electronDist=${path.dirname(require('electron'))}`], { ...process.env, ELECTRON_BUILDER_CACHE: cache });
await run('scripts/package-portable.mjs');
