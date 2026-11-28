import { spawn } from 'node:child_process';
import { appendFileSync, mkdirSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';
import { devExitMessage, isDevWindowReady } from './lib/dev-lifecycle.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const logFile = path.join(root, 'artifacts', 'dev-launcher.log');
let server;
let child;
let logReady = false;
let windowReady = false;
let lifecycle;
const output = (data, error = false) => {
  (error ? process.stderr : process.stdout).write(data);
  if (logReady) appendFileSync(logFile, data);
};
const stop = () => child?.kill();
function newestChange(file) {
  try {
    const info = statSync(file);
    return info.isDirectory() ? Math.max(info.mtimeMs, ...readdirSync(file).map(name => newestChange(path.join(file, name)))) : info.mtimeMs;
  } catch { return 0; }
}

try {
  process.chdir(root);
  mkdirSync(path.dirname(logFile), { recursive: true });
  writeFileSync(logFile, `启动时间：${new Date().toISOString()}\n`);
  logReady = true;
  output(`运行环境：${process.execPath} (${process.version})\n`);
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major < 22 || (major === 22 && minor < 12)) throw new Error('开发版需要 Node.js 22.12 或更新版本。');

  output('正在准备桌面开发版，不生成安装包…\n');
  await import('./build-desktop.mjs');
  const { build, createServer } = await import('vite');
  const { default: electron } = await import('electron');
  const env = { ...process.env };
  if (process.argv.includes('--hot')) {
    server = await createServer({ root, server: { host: '127.0.0.1', port: 5173, strictPort: false } });
    await server.listen();
    const address = server.httpServer.address();
    if (!address || typeof address === 'string') throw new Error('开发服务没有取得可用端口。');
    env.VNS_DEV_URL = `http://127.0.0.1:${address.port}`;
    output(`热更新调试界面：${env.VNS_DEV_URL}\n`);
  } else {
    // Authors test the same renderer as a regular build. React's per-element
    // development traces are costly in large inspectors; --hot keeps them for coding.
    const sources = ['src', 'public', 'index.html', 'package.json', 'pnpm-lock.yaml', 'tsconfig.json', 'vite.config.ts'];
    const newestSource = Math.max(...sources.map(file => newestChange(path.join(root, file))));
    if (newestChange(path.join(root, 'dist/index.html')) <= newestSource) {
      output('正在编译编辑器界面，不打包游戏…\n');
      await build({ root, build: { minify: false } });
    } else output('使用已更新的本地界面。\n');
    delete env.VNS_DEV_URL;
  }
  output('正在打开编辑器窗口…\n');
  delete env.ELECTRON_RUN_AS_NODE;
  env.VNS_DEV_LAUNCHER = '1';
  child = spawn(electron, [root], { cwd: root, env, stdio: ['inherit', 'pipe', 'pipe'], windowsHide: true });
  // Read complete lines: Windows pipe chunks can split or combine the ready marker.
  // Electron's main-process PID must match the executable we actually launched.
  lifecycle = createInterface({ input: child.stdout });
  lifecycle.on('line', line => { if (isDevWindowReady(line, child.pid)) windowReady = true; });
  child.stdout.on('data', data => output(data));
  child.stderr.on('data', data => output(data, true));
  child.once('spawn', () => output(`编辑器进程 PID：${child.pid}\n`));
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  const { code, signal } = await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code, signal) => resolve({ code, signal }));
  });
  const abnormal = code !== 0 || Boolean(signal);
  output(`进程结束时间：${new Date().toISOString()}，PID：${child.pid}，退出码：${code ?? '未知'}，信号：${signal ?? '无'}，主窗口已就绪：${windowReady ? '是' : '否'}。\n`);
  output(`${devExitMessage(windowReady, code, signal)}\n`, abnormal);
  if (abnormal) {
    output(`开发运行记录：${logFile}\n`, true);
    process.exitCode = code === 0 ? 1 : (code ?? 1);
  }
} catch (error) {
  output(`${windowReady ? '开发运行出错' : '启动失败'}：${error instanceof Error ? error.stack : String(error)}\n`, true);
  if (logReady) output(`开发运行记录：${logFile}\n`, true);
  process.exitCode = 1;
} finally {
  process.off('SIGINT', stop);
  process.off('SIGTERM', stop);
  lifecycle?.close();
  await server?.close();
}
