import { execFile, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { PreviewViewport } from '../core/bridge';

export function godotViewportPath() {
  return fileURLToPath(new URL('./godot-viewport.exe', import.meta.url)).replace(/([\\/])app\.asar([\\/])/, '$1app.asar.unpacked$2');
}

export function godotWindowArguments(parent: string, view: PreviewViewport) {
  if (!/^[1-9]\d{0,18}$/.test(parent)) throw new Error('无法取得编辑器窗口，请改用独立窗口试玩。');
  const size = view.width >= 20 && view.height >= 20 ? `${view.width}x${view.height}` : '960x540';
  return ['--wid', parent, '--position', '-16384,-16384', '--resolution', size];
}

export async function showGodotWindow(editor: string, player: string, pid: number, root: string, action: 'startup' | 'focus', signal: AbortSignal,
  requestFocus: () => Promise<void>): Promise<boolean> {
  async function activate(command: 'startup' | 'focus' | 'restore') {
    const args = [editor, String(process.pid), player, String(pid), command];
    try {
      await promisify(execFile)(godotViewportPath(), args, {
        cwd: root, windowsHide: true, timeout: 3500, signal,
        env: { ...process.env, TEMP: root, TMP: root, APPDATA: root, LOCALAPPDATA: root },
      });
      return true;
    } catch (error) {
      signal.throwIfAborted();
      const code = (error as { code?: number | string }).code;
      if (code === 7 && command !== 'startup') throw new Error('游戏已在前台，但画面被其他窗口挡住了。请移开遮挡的窗口，再点「显示游戏窗口」。');
      if (code === 6 || code === 7) return false;
      if (code === 4) throw new Error('找不到本次试玩的独立窗口，请停止后重新试玩。');
      throw new Error('无法显示 Godot 游戏窗口。可在「作品设置 → 试玩设置」选择「编辑器内试玩」。');
    }
  }
  const focused = await activate(action);
  if (focused || action === 'startup') return focused;
  await requestFocus();
  signal.throwIfAborted();
  if (!await activate('restore')) throw new Error('Windows 未能将游戏窗口带到前台。请按 Alt+Tab 选择试玩窗口。');
  return true;
}

export function bindGodotViewport(parent: string, player: string, pid: number, root: string, fail: (message: string) => void) {
  const helper = spawn(godotViewportPath(), [parent, String(process.pid), player, String(pid)], {
    cwd: root, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
    env: { ...process.env, TEMP: root, TMP: root, APPDATA: root, LOCALAPPDATA: root },
  });
  let pending: PreviewViewport | undefined, timer: ReturnType<typeof setTimeout> | undefined;
  let idle: (() => void) | undefined, settled = Promise.resolve(), closing = false;
  const finish = () => {
    clearTimeout(timer);
    idle?.();
    idle = undefined;
  };
  const failed = (detail: string) => {
    if (closing) return;
    closing = true;
    finish();
    fail(`Godot 无法在编辑器内显示（${detail}）。请选择「独立游戏窗口」后重试。`);
  };
  const closed = new Promise<void>(resolve => helper.once('close', code => {
    resolve();
    failed(`窗口助手退出 ${code ?? 1}`);
  }));
  helper.once('error', () => failed('无法启动窗口助手'));
  helper.stdin.on('error', () => failed('窗口助手已断开'));
  const send = (view: PreviewViewport) => {
    timer = setTimeout(() => failed('窗口未响应'), 4000);
    helper.stdin.write(`${view.x} ${view.y} ${view.width} ${view.height} ${view.visible ? 1 : 0}\n`);
  };
  createInterface({ input: helper.stdout }).on('line', message => {
    if (closing) return;
    if (!idle || message !== 'ok') return failed('窗口响应无效');
    clearTimeout(timer);
    if (!pending) return finish();
    const next = pending;
    pending = undefined;
    send(next);
  });
  return {
    get alive() { return !closing; },
    update(view: PreviewViewport) {
      if (closing) return settled;
      if (idle) pending = view;
      else {
        settled = new Promise<void>(resolve => { idle = resolve; });
        send(view);
      }
      return settled;
    },
    async dispose() {
      closing = true;
      finish();
      helper.stdin.end('0 0 0 0 0\n');
      const kill = setTimeout(() => helper.kill(), 800);
      await closed;
      clearTimeout(kill);
    },
  };
}
