import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { observeReleaseFrame, type ReleaseScene } from './godot-release-fixture';
import { viewportFrame, viewportProbe } from './godot-release-probe';

type Key = 'Enter' | 'Space' | 'F2' | 'F3' | 'Escape' | 'V' | 'C' | 'J';
type FrameCheck = (frame: PNG) => { matches: boolean };
type WindowDriver = {
  press(key: Key): Promise<void>;
  capture(name: string, expected: ReleaseScene | FrameCheck, timeoutMs?: number, waitForRendering?: boolean): Promise<PNG>;
};
type WindowOptions = { executable: string; title: string; env: NodeJS.ProcessEnv; scratch: string; screenshots: string; events: unknown[]; renderOnly?: boolean };
const script = fileURLToPath(new URL('./godot-release-window.ps1', import.meta.url));

async function timed<Value>(request: Promise<Value>, milliseconds: number, operation: string) {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${operation}超时`)), milliseconds);
  });
  try { return await Promise.race([request, timeout]); }
  finally { clearTimeout(timer); }
}

function track(child: ChildProcess) {
  let problem: Error | undefined;
  child.on('error', error => { problem = error; });
  const closed = new Promise<number | null>(resolve => child.once('close', resolve));
  function running() {
    if (problem) throw problem;
    assert.ok(child.pid && child.exitCode === null && child.signalCode === null, `进程 ${child.pid} 已退出：${child.exitCode ?? child.signalCode}`);
  }
  async function dispose() {
    if (child.pid && child.exitCode === null && child.signalCode === null) child.kill();
    await timed(closed, 8000, '回收进程');
  }
  return { running, closed, dispose };
}

export async function runReleaseWindow<Result>(options: WindowOptions, play: (driver: WindowDriver) => Promise<Result>) {
  const { executable, title, env, scratch, screenshots, events } = options;
  const gameEnv = viewportProbe ? { ...env, VNS_TEST_VIEWPORT: scratch } : env;
  const game = spawn(executable, [], { cwd: path.dirname(executable), env: gameEnv, windowsHide: false, stdio: ['ignore', 'pipe', 'pipe'] });
  let gameLog = '';
  for (const stream of [game.stdout, game.stderr]) {
    stream.setEncoding('utf8').on('data', chunk => { gameLog = (gameLog + chunk).slice(-6000); });
  }
  const player = track(game);
  try {
    player.running();
    const pid = game.pid!;
    const source = viewportProbe ? 'viewport' : options.renderOnly ? 'window' : 'desktop';
    events.push({ action: 'launch', pid, executable, args: [], source });
    const frame = path.join(scratch, `window-${pid}.png`);
    const powershell = path.join(env.SystemRoot!, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const probe = spawn(powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script,
      '-GamePid', String(pid), '-Executable', executable, '-Title', title, '-Frame', frame,
      ...(options.renderOnly ? ['-RenderOnly'] : [])], { cwd: scratch, env, windowsHide: true });
    const helper = track(probe);
    const lines = createInterface({ input: probe.stdout })[Symbol.asyncIterator]();
    let errors = '', hwnd: string | undefined;
    probe.stderr.setEncoding('utf8').on('data', chunk => { errors = (errors + chunk).slice(-4000); });
    probe.stdin.on('error', error => { errors += error.message; });

    async function request(action: Key | 'capture' | 'sample' | 'close') {
      player.running();
      helper.running();
      probe.stdin.write(action + '\n');
      const response = await timed(lines.next(), 15000, `窗口探针 ${action}`);
      assert.ok(!response.done, `窗口探针提前退出：${errors}`);
      const report = JSON.parse(response.value);
      const command = action !== 'sample' && action !== 'capture';
      const missed = !report.error && !report.renderOnly && !(report.foreground && report.hits > 0);
      if (command || missed) events.push(report);
      assert.equal(report.action, action);
      if (!report.error) {
        assert.equal(report.pid, pid);
        assert.equal(report.title, title);
        assert.equal(report.executable, executable);
        assert.ok(report.visible && report.hwnd);
        assert.equal(report.renderOnly, !!options.renderOnly || action === 'sample');
        assert.ok(!missed,
          `${action} 后游戏不在前台或无法命中：游戏 PID ${pid}，前台 PID ${report.foregroundPid}，命中 ${report.hits} 点`);
        hwnd ??= report.hwnd;
        assert.equal(report.hwnd, hwnd);
      }
      return report;
    }

    async function send(action: Key | 'close') {
      const report = await request(action);
      assert.ok(!report.error, `${action} 未送达：${report.error}`);
    }

    async function capture(name: string, expected: ReleaseScene | FrameCheck, timeoutMs = hwnd ? 8000 : 30000, waitForRendering = false) {
      const deadline = Date.now() + timeoutMs;
      const image = name + '.png';
      let sampling = waitForRendering && source === 'desktop';
      let last: unknown, lastFrame: unknown;
      do {
        await delay(120);
        const report = await request(sampling ? 'sample' : 'capture');
        last = report;
        if (report.error) continue;
        const desktop = await fs.readFile(frame);
        await fs.unlink(frame);
        const bytes = viewportProbe ? await viewportFrame(scratch, pid, player.running) : desktop;
        const pixels = PNG.sync.read(bytes);
        const native = viewportProbe ? PNG.sync.read(desktop) : pixels;
        assert.deepEqual(report.client.slice(2), [native.width, native.height]);
        const observed = typeof expected === 'function' ? expected(pixels) : observeReleaseFrame(pixels, expected);
        if (sampling) {
          last = { ...report, source: 'window', observed };
          if (observed.matches) {
            events.push(last);
            sampling = false;
          }
          continue;
        }
        const nativeCheck = viewportProbe ? (typeof expected === 'function' ? expected(native) : observeReleaseFrame(native, expected)) : undefined;
        lastFrame = { ...report, image, source, expected: typeof expected === 'function' ? name : expected, observed, nativeCheck };
        last = lastFrame;
        await fs.writeFile(path.join(screenshots, image), bytes);
        if (observed.matches) {
          events.push(last);
          return pixels;
        }
      } while (Date.now() < deadline);
      const failure = last === lastFrame ? last : { last, lastFrame };
      events.push(failure);
      throw new Error(`未等到画面 ${name}：${JSON.stringify(failure)}`);
    }

    try {
      const result = await play({ press: send, capture });
      await send('close');
      const exit = await timed(player.closed, 12000, '正式游戏正常关闭');
      events.push({ action: 'exit', pid, exit });
      assert.equal(exit, 0, '正式游戏异常退出');
      assert.equal(await timed(helper.closed, 5000, '窗口探针关闭'), 0, errors);
      return { pid, result };
    } finally {
      probe.stdin.end();
      await helper.dispose();
      if (errors) events.push({ action: 'probeError', pid, errors });
    }
  } finally {
    await player.dispose();
    if (gameLog.trim()) events.push({ action: 'gameLog', text: gameLog });
  }
}
