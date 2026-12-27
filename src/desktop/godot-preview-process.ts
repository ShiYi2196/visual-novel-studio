import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import path from 'node:path';
import { atomicWrite } from './project-store';
import { bindGodotViewport } from './godot-viewport';

export const godotEventPrefix = 'VNS_GODOT:';

type Receiver = {
  line: (message: string) => void;
  closed: (code: number | null) => void;
  failed: (message: string) => void;
};

export class GodotPreviewProcess {
  private readonly child;
  private readonly closed: Promise<void>;
  private receiver?: Receiver;
  private parked?: string;
  private viewport?: ReturnType<typeof bindGodotViewport>;
  private windowId?: string;

  constructor(readonly executable: string, args: string[], readonly root: string, readonly parent?: string) {
    const child = this.child = spawn(executable, args, {
      cwd: root, windowsHide: !!parent, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, APPDATA: root, LOCALAPPDATA: root, TEMP: root, TMP: root },
    });
    this.closed = new Promise(resolve => child.once('close', code => {
      resolve();
      this.receiver?.closed(code);
    }));
    child.once('error', error => this.receiver?.failed('Godot 启动失败，' + error.message));
    let pending = '';
    child.stdout.setEncoding('utf8').on('data', (data: string) => {
      const lines = (pending + data).split(/\r?\n/);
      pending = lines.pop() ?? '';
      for (const line of lines) this.receiver?.line(line);
      if (pending.length > 2_000_000) this.receiver?.failed('Godot 传回的事件过长。');
    });
    createInterface({ input: child.stderr }).on('line', line => {
      this.receiver?.line(line.startsWith(godotEventPrefix) ? 'stderr ' + line : line);
    });
  }

  get pid() { return this.child.pid; }
  get alive() { return !this.child.killed && this.child.exitCode === null && this.child.signalCode === null; }

  listen(receiver: Receiver) {
    this.receiver = receiver;
  }

  attachViewport(windowId: string) {
    if (!this.parent || !this.pid) throw new Error('当前试玩没有可用的内嵌窗口。');
    if (this.windowId && this.windowId !== windowId) throw new Error('内嵌试玩窗口发生变化，请重新启动试玩。');
    if (!this.viewport?.alive) {
      this.windowId = windowId;
      this.viewport = bindGodotViewport(this.parent, windowId, this.pid, this.root, message => this.receiver?.failed(message));
    }
    return this.viewport;
  }

  async park(id: string, revision: number, writes: Promise<void>) {
    if (!this.parent || !this.alive) return false;
    const released = await new Promise<boolean>(resolve => {
      const timer = setTimeout(() => finish(false), 1800);
      const finish = (success: boolean) => {
        clearTimeout(timer);
        this.receiver = undefined;
        resolve(success);
      };
      this.listen({
        closed: () => finish(false), failed: () => finish(false),
        line: message => {
          if (message.startsWith('SCRIPT ERROR:')) return finish(false);
          if (!message.startsWith(godotEventPrefix)) return;
          try {
            const event = JSON.parse(message.slice(godotEventPrefix.length));
            if (event.version !== 1 || event.sessionId !== id) return;
            if (event.kind === 'error') finish(false);
            if (event.kind === 'ack' && event.revision === revision) finish(!event.error);
          } catch { return; }
        },
      });
      void writes.catch(() => finish(false));
    });
    if (!released || !this.alive) return false;
    this.parked = id;
    return true;
  }

  private async wake(action: string) {
    if (!this.parked || !this.alive) throw new Error('旧试玩窗口已经关闭。');
    const packet = { version: 1, sessionId: this.parked, revision: 1, action };
    await atomicWrite(path.join(this.root, 'command-1.json'), JSON.stringify(packet), false);
    this.parked = undefined;
  }

  async reload(id: string) {
    await this.wake('reload:' + id);
  }

  async stop(request?: () => Promise<void>) {
    this.receiver = undefined;
    const layout = this.viewport?.dispose();
    this.viewport = undefined;
    if (this.alive) {
      const timer = setTimeout(() => this.child.kill(), 2400);
      if (this.parked) await this.wake('stop').catch(() => this.child.kill());
      else if (request) await request().catch(() => this.child.kill());
      else this.child.kill();
      await this.closed;
      clearTimeout(timer);
    } else await this.closed;
    await layout;
  }
}
