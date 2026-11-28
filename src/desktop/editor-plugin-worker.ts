import { builtinModules, createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileFunction } from 'node:vm';

type PluginModule = { exports: unknown };
type RunMessage = { kind: 'run'; manifest: { entry: string }; files: { path: string; source: string }[]; commandId: string; values: unknown; project: unknown; resultLimit: number };
const nativeRequire = createRequire(typeof __filename === 'string' ? __filename : fileURLToPath(import.meta.url));
const builtins = new Set([...builtinModules, ...builtinModules.map(name => `node:${name}`)]);
let started = false;

function execute(message: RunMessage) {
  const files = new Map(message.files.map(file => [file.path, file.source]));
  const modules = new Map<string, PluginModule>();
  const load = (relative: string): unknown => {
    if (modules.has(relative)) return modules.get(relative)!.exports;
    const source = files.get(relative);
    if (source === undefined) throw new Error(`插件未列出或未核验依赖文件：${relative}`);
    const module: PluginModule = { exports: {} };
    modules.set(relative, module);
    if (relative.endsWith('.json')) module.exports = JSON.parse(source);
    else if (/\.(cjs|js)$/.test(relative)) {
      const requireVerified = (specifier: string) => {
        if (typeof specifier !== 'string') throw new Error('插件 require 必须使用文字路径。');
        if (builtins.has(specifier)) return nativeRequire(specifier);
        if (!specifier.startsWith('./') && !specifier.startsWith('../') || specifier.includes('\\')) throw new Error('插件只支持 Node 内置模块和清单中的包内依赖。');
        const target = path.posix.normalize(path.posix.join(path.posix.dirname(relative), specifier));
        if (target === '..' || target.startsWith('../') || path.posix.isAbsolute(target)) throw new Error('插件依赖不能离开已核验的包目录。');
        const resolved = [target, target + '.cjs', target + '.js', target + '.json', target + '/index.cjs', target + '/index.js'].find(candidate => files.has(candidate));
        if (!resolved) throw new Error(`插件未列出或未核验依赖文件：${target}`);
        return load(resolved);
      };
      const compiled = compileFunction(source.replace(/^\uFEFF/, '').replace(/^#![^\n]*(\n|$)/, ''), ['exports', 'require', 'module', '__filename', '__dirname'], { filename: `vns-editor-plugin/${relative}`, importModuleDynamically: async () => { throw new Error('编辑器插件不支持动态 import，请使用清单中的 CommonJS 依赖。'); } });
      compiled(module.exports, requireVerified, module, relative, path.posix.dirname(relative));
    } else throw new Error(`此插件文件不能作为模块加载：${relative}`);
    return module.exports;
  };
  const entry = load(message.manifest.entry) as { run?: unknown };
  if (!entry || typeof entry.run !== 'function') throw new Error('编辑器插件必须导出 module.exports.run 函数。');
  return entry.run({ commandId: message.commandId, values: message.values, project: message.project });
}

process.once('disconnect', () => process.exit(0));
process.on('message', raw => {
  if (started) return;
  started = true;
  const message = raw as RunMessage;
  const fail = (error: unknown) => {
    const text = error instanceof Error ? error.message : String(error);
    process.send?.({ kind: 'error', message: text.slice(0, 6000) }, () => process.exit(1));
  };
  try {
    if (!message || message.kind !== 'run') throw new Error('插件进程没有收到有效的执行请求。');
    Promise.resolve(execute(message)).then(result => {
      const json = JSON.stringify(result);
      if (typeof json !== 'string' || Buffer.byteLength(json) > message.resultLimit) throw new Error('插件返回内容无效或超过大小限制。');
      process.send?.({ kind: 'result', json }, () => process.exit(0));
    }).catch(fail);
  } catch (error) { fail(error); }
});
