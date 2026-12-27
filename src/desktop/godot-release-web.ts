import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { Project } from '../core/model';
import type { ReleaseIcon } from './godot-release-icon';
import { checkedPackSize, maxWebPackBytes, webPackTooLarge } from './godot-release-pack';

export const webPackName = 'index.pck';

export function webSaveDirectory(id: string) {
  return 'vns-' + createHash('sha256').update(id).digest('hex').slice(0, 32);
}

export function webShell(project: Project, fileSizes: Record<string, number>, customIcon: boolean) {
  const title = project.name.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const config = {
    executable: 'index', args: ['--main-pack', webPackName], fileSizes,
    canvasResizePolicy: 2, focusCanvas: true, persistentPaths: ['/userfs/' + webSaveDirectory(project.id)],
  };
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${title}</title>
<link rel="icon" href="${customIcon ? 'index.icon.png' : 'data:,'}">
<style>
*{box-sizing:border-box}
body{margin:0;background:#080b12;color:#eff6ff;font:16px/1.65 system-ui,sans-serif;overflow:hidden}
canvas{display:block;outline:none;touch-action:none}
main{position:fixed;inset:0;display:grid;place-content:center;justify-items:center;padding:1.5rem;background:#101723;text-align:center;overflow-wrap:anywhere}
[hidden]{display:none}h1{font-size:clamp(1.4rem,5vw,2.5rem);margin:0 0 1rem}
p{max-width:32rem;color:#c1ccdc}progress{width:min(70vw,20rem);accent-color:#79dfcd}
button{padding:.65rem 2rem;background:#9ae8d7;color:#102c32;border:none;border-radius:.4rem;font:inherit;font-weight:600;cursor:pointer}
button:focus-visible{outline:3px solid white;outline-offset:4px}
#warning{position:fixed;left:0;right:0;bottom:0;max-width:none;margin:0;padding:.4rem 1rem;background:#62301e;color:white;text-align:center;pointer-events:none}
</style>
</head>
<body>
<canvas id="canvas" tabindex="0" aria-label="游戏画面"></canvas>
<main><h1>${title}</h1><p id="message" role="status">正在加载游戏…</p><progress></progress><button hidden>进入游戏</button>
<noscript>请启用 JavaScript 后刷新页面。</noscript></main>
<p id="warning" role="alert" hidden>浏览器未能保存数据，关闭网页后进度可能丢失。请检查网站存储权限与可用空间。</p>
<script src="index.js"></script>
<script>
'use strict';
(() => {
const overlay = document.querySelector('main');
const message = document.querySelector('#message');
const progress = document.querySelector('progress');
const button = document.querySelector('button');
const canvas = document.querySelector('canvas');
let stopped = false;
function finish(text) {
  stopped = true;
  overlay.hidden = false;
  progress.hidden = button.hidden = true;
  message.textContent = text;
}
function failure(error) {
  console.error(error);
  finish('游戏加载失败。请刷新重试，或检查网站是否完整部署了 JS、WASM 和 PCK 文件。');
}
function storageNotice(args) {
  if (/IndexedDB not available|Failed to save IDB file system/.test(args.join(' '))) document.querySelector('#warning').hidden = false;
}
async function boot() {
  if (location.protocol === 'file:' || !window.isSecureContext) return finish('请通过 HTTPS 或本机 localhost 服务器访问游戏，不能直接打开网页文件。');
  if (typeof Engine === 'undefined') return finish('未加载到游戏引擎，请检查网站中的 index.js。');
  if (!window.WebAssembly || Engine.getMissingFeatures({ threads: false }).length) return finish('此浏览器不支持所需功能。请使用支持 WebAssembly 和 WebGL 2 的现代浏览器，并开启硬件加速。');
  const engine = new Engine({
    ...${JSON.stringify(config)}, canvas,
    onProgress(current, total) {
      if (total > 0 && current <= total) { progress.max = total; progress.value = current; }
      else progress.removeAttribute('value');
    },
    onPrint(...args) { storageNotice(args); console.log(...args); },
    onPrintError(...args) {
      storageNotice(args);
      if (/^WARNING:|^ +at:/.test(args.join(' '))) console.warn(...args);
      else console.error(...args);
    },
    onExit(code) { finish(code ? '游戏运行出错，请检查发布文件后重试。' : '游戏已结束。刷新页面可以再次进入。'); },
  });
  window.addEventListener('unhandledrejection', event => { if (!overlay.hidden && !stopped) failure(event.reason); });
  window.addEventListener('error', event => { if (!stopped) failure(event.message); });
  await Promise.all([engine.init('index'), engine.preloadFile('index.pck', 'index.pck')]);
  if (stopped) return;
  progress.hidden = true;
  message.textContent = '存档保存在此浏览器中。进入游戏后将启用声音。';
  button.hidden = false;
  button.focus();
  button.onclick = async () => {
    button.hidden = true;
    message.textContent = '正在启动…';
    try {
      await engine.start();
      if (!stopped) { overlay.hidden = true; canvas.focus(); }
    } catch (error) { failure(error); }
  };
}
boot().catch(failure);
})();
</script>
</body>
</html>
`;
}

export async function writeWebRelease(options: {
  project: Project; files: Map<string, Buffer>; outputDir: string; count: number; icon?: ReleaseIcon;
}) {
  const { project, files, outputDir, count, icon } = options;
  const size = await checkedPackSize(path.join(outputDir, webPackName), count);
  if (size > maxWebPackBytes) throw new Error(webPackTooLarge);
  const fileSizes: Record<string, number> = { [webPackName]: size };
  const write = (name: string, data: string | Buffer) => fs.writeFile(path.join(outputDir, name), data, { flag: 'wx' });
  for (const [source, data] of files) {
    const name = 'index' + source.slice('godot'.length);
    await write(name, data);
    fileSizes[name] = data.length;
  }
  if (icon) await write('index.icon.png', icon.windowImage);
  await write('index.html', webShell(project, fileSizes, !!icon));
}
