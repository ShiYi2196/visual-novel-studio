import { fork, type ChildProcess, type ForkOptions, type SpawnOptions } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { editorPluginCommandValues, editorPluginResultSchema, type EditorPluginResult, type EditorPluginValues } from '../core/editor-plugin-schema';
import type { Project } from '../core/model';
import type { EditorPluginSnapshot } from './editor-plugin-library';

export interface EditorPluginRunRequest { commandId: string; values: EditorPluginValues; project: Project }
export interface EditorPluginRunOptions { signal?: AbortSignal; timeoutMs?: number }
export interface EditorPluginRunnerOptions { workerPath?: string; execPath?: string; execArgv?: string[]; outputLimit?: number; resultLimit?: number }
export class EditorPluginCancelledError extends Error { constructor() { super('编辑器插件运行已取消。'); this.name = 'EditorPluginCancelledError'; } }
export const isEditorPluginCancelled = (error: unknown): error is EditorPluginCancelledError => error instanceof EditorPluginCancelledError;

export class EditorPluginRunner {
  private active?: { child: ChildProcess; cancel: () => void; stopped: Promise<void> };
  private disposed = false;
  constructor(private readonly options: EditorPluginRunnerOptions = {}) {}
  get running() { return !!this.active; }

  async cancel(): Promise<void> { const active = this.active; active?.cancel(); await active?.stopped; }
  async dispose(): Promise<void> { this.disposed = true; await this.cancel(); }

  async run(snapshot: EditorPluginSnapshot, request: EditorPluginRunRequest, options: EditorPluginRunOptions = {}): Promise<EditorPluginResult> {
    if (this.disposed) throw new Error('编辑器插件执行服务已关闭。');
    if (this.active) throw new Error('已有编辑器插件正在运行，请等待或取消。');
    if (options.signal?.aborted) throw new EditorPluginCancelledError();
    const values = editorPluginCommandValues(snapshot.manifest, request.commandId, request.values);
    const bundledWorkerPath = this.options.workerPath ?? path.join(typeof __dirname === 'string' ? __dirname : path.dirname(fileURLToPath(import.meta.url)), 'editor-plugin-worker.cjs');
    const workerPath = bundledWorkerPath.replace(/([\\/])app\.asar([\\/])/, '$1app.asar.unpacked$2');
    const timeoutMs = Math.min(120_000, Math.max(100, options.timeoutMs ?? 30_000));
    const outputLimit = this.options.outputLimit ?? 256 * 1024, resultLimit = this.options.resultLimit ?? 8 * 1024 * 1024;
    const forkOptions: ForkOptions & Pick<SpawnOptions, 'windowsHide'> = { execPath: this.options.execPath ?? process.execPath, execArgv: this.options.execArgv ?? [], env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', NODE_OPTIONS: '' }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], serialization: 'json' };
    const child = fork(workerPath, [], forkOptions);
    let stopped!: () => void;
    const stopping = new Promise<void>(resolve => { stopped = resolve; });
    return new Promise<EditorPluginResult>((resolve, reject) => {
      let settled = false, outputBytes = 0, result: EditorPluginResult | undefined, failure: Error | undefined;
      const abort = () => stop(new EditorPluginCancelledError());
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        options.signal?.removeEventListener('abort', abort);
        if (this.active?.child === child) this.active = undefined;
        stopped();
        if (failure) reject(failure); else if (result) resolve(result); else reject(new Error('编辑器插件进程提前退出，没有返回结果。'));
      };
      const stop = (error?: Error) => {
        if (settled) return;
        if (error && !failure) failure = error;
        if (child.exitCode !== null || child.signalCode !== null) finish();
        else child.kill('SIGKILL');
      };
      const timer = setTimeout(() => stop(new Error(`编辑器插件超过 ${Math.round(timeoutMs / 1000)} 秒仍未完成，已停止。请分批处理或检查插件代码。`)), timeoutMs);
      this.active = { child, cancel: abort, stopped: stopping };
      options.signal?.addEventListener('abort', abort, { once: true });
      const output = (bytes: Buffer | string) => {
        outputBytes += Buffer.byteLength(bytes);
        if (outputBytes > outputLimit) stop(new Error('编辑器插件输出过多，已停止。请作者减少日志输出。'));
      };
      child.stdout?.on('data', output);
      child.stderr?.on('data', output);
      child.once('error', error => { failure ??= new Error(`无法启动编辑器插件：${error.message}`); stop(failure); if (!child.pid) finish(); });
      child.once('exit', () => { child.stdout?.destroy(); child.stderr?.destroy(); finish(); });
      child.once('close', () => finish());
      child.on('message', raw => {
        if (settled || result || failure) return;
        try {
          if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('插件返回了无效的进程消息。');
          const message = raw as Record<string, unknown>;
          if (message.kind === 'error') throw new Error(typeof message.message === 'string' ? message.message.slice(0, 6000) : '插件运行失败。');
          if (message.kind !== 'result' || typeof message.json !== 'string' || Buffer.byteLength(message.json) > resultLimit) throw new Error('插件返回内容无效或超过大小限制。');
          const parsed = editorPluginResultSchema.parse(JSON.parse(message.json));
          if (parsed.changes.length && !snapshot.manifest.permissions.includes('project.propose')) throw new Error('插件没有声明修改提案权限，不能修改作品。');
          result = parsed;
          stop();
        } catch (error) { stop(error instanceof Error ? error : new Error(String(error))); }
      });
      child.send({ kind: 'run', manifest: snapshot.manifest, files: snapshot.files.map(file => ({ path: file.path, source: file.bytes.toString('utf8') })), commandId: request.commandId, values, project: request.project, resultLimit }, error => { if (error) stop(new Error(`无法发送插件输入：${error.message}`)); });
      if (options.signal?.aborted) abort();
    });
  }
}
