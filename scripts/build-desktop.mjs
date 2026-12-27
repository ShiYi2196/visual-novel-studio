import { build } from 'esbuild';
import { builtinModules } from 'node:module';
import { execFileSync } from 'node:child_process';
import { statSync } from 'node:fs';
import path from 'node:path';

const common = { outdir: 'dist-desktop', outExtension: { '.js': '.cjs' }, bundle: true, platform: 'node', format: 'cjs', external: ['electron'], target: 'node22', sourcemap: true, metafile: true };
const results = await Promise.all([
  build({ ...common, entryPoints: ['src/desktop/main.ts', 'src/desktop/image-metadata-worker.ts', 'src/desktop/editor-plugin-worker.ts'],
    define: { 'import.meta.url': '__vnsModuleUrl' },
    banner: { js: 'const __vnsModuleUrl = require("node:url").pathToFileURL(__filename).href;' },
  }),
  // Sandboxed preload scripts cannot require arbitrary Node modules.
  build({ ...common, entryPoints: ['src/desktop/preload.ts'] }),
]);
// The release contains bundled code, not duplicate copies of its development dependencies.
// Fail the build if a future external dependency would need node_modules at runtime.
const allowed = new Set(['electron', ...builtinModules, ...builtinModules.map(name => `node:${name}`)]);
const missing = [...new Set(results.flatMap(result => Object.values(result.metafile.outputs)).flatMap(output => output.imports)
  .filter(item => item.external && !allowed.has(item.path)).map(item => item.path))];
if (missing.length) throw new Error(`Unbundled desktop dependencies: ${missing.join(', ')}. Bundle them or explicitly include them in the release.`);

if (process.platform === 'win32') {
  const source = path.resolve('native/godot-viewport/GodotViewport.cs'), output = path.resolve('dist-desktop/godot-viewport.exe');
  const compiler = path.join(process.env.SystemRoot || 'C:/Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
  if ((statSync(output, { throwIfNoEntry: false })?.mtimeMs ?? 0) < statSync(source).mtimeMs) {
    if (!statSync(compiler, { throwIfNoEntry: false }) && path.basename(process.argv[1]) === 'dev.mjs') {
      console.warn('未找到系统 .NET Framework 4 编译器。Godot 试玩可在「作品设置 → 试玩设置」选择独立游戏窗口。');
    } else {
      execFileSync(compiler, ['/nologo', '/noconfig', '/utf8output', '/target:exe', '/platform:x64', '/optimize+', `/out:${output}`, source], { windowsHide: true, stdio: 'inherit' });
    }
  }
}
