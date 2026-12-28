import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { checkedBlueprintDebugRequest, mergeBlueprintDebugPacket, parseBlueprintDebugPacket, type BlueprintDebugRequest, type BlueprintDebugSnapshot } from '../core/blueprint-debug';
import type { PreviewCommand, PreviewOptions, PreviewReadingAction, PreviewReadingRequest, PreviewReadingState, PreviewViewport, RunResult, RuntimeEvent } from '../core/bridge';
import { variableValueType, type Diagnostic, type Project } from '../core/model';
import { createPreviewComponentReader, type PreviewComponentReader } from '../core/preview-component-watch';
import { previewReadingState, readingActionEnabled } from '../core/preview-reading';
import { compileGodotStory } from '../runtime/godot-story';
import { createGodotSession, godotExecutable, type GodotSession } from './godot-session';
import { createGodotPlayer, type GodotPlayer } from './godot-player';
import { GodotPreviewProcess, godotEventPrefix as prefix } from './godot-preview-process';
import { GodotVideoCache } from './godot-video-cache';
import { GodotSpineCache } from './godot-spine-cache';
import { godotViewportPath, godotWindowArguments, showGodotWindow } from './godot-viewport';
import { previewId, previewVariables, type PreviewAdapter } from './preview-service';
import { hiddenPreviewViewport, physicalPreviewViewport, type PreviewHostWindow } from './preview-viewport';
import { atomicWrite } from './project-store';

const positive = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const header = { version: z.literal(1), sessionId: z.string().uuid(), sequence: positive };
const events = z.discriminatedUnion('kind', [
  z.strictObject({ ...header, kind: z.literal('ready'), windowId: z.string().regex(/^[1-9]\d{0,18}$/).optional() }),
  z.strictObject({ ...header, kind: z.literal('reading'), reading: previewReadingState }),
  z.strictObject({ ...header, kind: z.literal('shortcut'), action: z.enum(['focusEditor', 'restart']) }),
  z.strictObject({ ...header, kind: z.literal('state'), paused: z.boolean() }),
  z.strictObject({ ...header, kind: z.literal('position'), nodeId: previewId, lineId: previewId.optional(), variables: previewVariables,
    componentWatch: z.unknown().optional(),
    sceneWorld: z.union([z.strictObject({ sceneId: previewId }), z.strictObject({
      sceneId: previewId, playerId: previewId, x: z.number().finite(), y: z.number().finite(),
      movers: z.array(z.strictObject({ id: previewId, x: z.number().finite(), y: z.number().finite() })).min(2).max(16).optional(),
    }).refine(({ movers, playerId, x, y }) => !movers || (movers[0].id === playerId && movers[0].x === x && movers[0].y === y
      && new Set(movers.map(item => item.id)).size === movers.length))]).optional(),
    hotspots: z.array(z.strictObject({ id: previewId, status: z.enum(['available', 'condition', 'character', 'object']) })).max(64).optional() }),
  z.strictObject({ ...header, kind: z.literal('edit') }),
  z.strictObject({ ...header, kind: z.literal('assetWarning'), message: z.string().min(1).max(6000) }),
  z.strictObject({ ...header, kind: z.literal('error'), message: z.string().min(1).max(6000) }),
  z.strictObject({ ...header, kind: z.literal('ack'), revision: positive, error: z.string().max(6000).optional() }),
  z.strictObject({ ...header, kind: z.literal('debug'), packet: z.unknown() }),
]);
const cancelled: RunResult = { ok: false, cancelled: true, diagnostics: [], log: '' };
type GodotCommand = PreviewCommand | PreviewReadingAction | BlueprintDebugRequest;
interface Restart {
  session: GodotSession;
  player?: GodotPlayer;
  child?: GodotPreviewProcess;
}

async function disposeRestart(previous?: Restart) {
  if (!previous) return;
  await previous.child?.stop();
  await (previous.player ?? previous.session).dispose();
}

interface GodotRun {
  warnings?: Diagnostic[];
  readComponents: PreviewComponentReader;
  id: string; project: Project; options: PreviewOptions; abort: AbortController; session?: GodotSession;
  child?: GodotPreviewProcess; player?: GodotPlayer; preparation?: Promise<void>; writes: Promise<void>;
  ready: boolean; paused: boolean; sequence: number; revision: number; log: string; debugRevision: number;
  location?: Pick<RuntimeEvent, 'nodeId' | 'lineId'>; debug?: BlueprintDebugSnapshot;
  parent?: string; windowId?: string; viewport?: ReturnType<GodotPreviewProcess['attachViewport']>; reading?: PreviewReadingState;
  showWindow?: (action: 'startup' | 'focus') => Promise<boolean>;
  finish: (result: RunResult) => void; timeout?: ReturnType<typeof setTimeout>;
  commands: Map<number, { debug: boolean; timer: ReturnType<typeof setTimeout>; finish: (error?: string) => void }>;
}
interface GodotHost {
  resources: string; userData: string; development: boolean; projectDirectory(project: Project): string | undefined;
  emit(event: RuntimeEvent): void; focusEditor(): void; previewHost(): PreviewHostWindow;
}

export class GodotPreviewController implements PreviewAdapter {
  private readonly videos = new GodotVideoCache();
  private readonly spine = new GodotSpineCache();
  private previous?: Restart;
  private current?: GodotRun;
  private stopping: Promise<void> = Promise.resolve();
  private ticket = 0;
  private viewport = hiddenPreviewViewport;
  private dialogBlocked = false;

  constructor(private readonly host: GodotHost) {}

  clearRestartData() {
    this.videos.clear();
    this.spine.clear();
    const previous = this.previous;
    this.previous = undefined;
    if (!previous) return;
    this.stopping = this.stopping.then(() => disposeRestart(previous)).catch(error => this.host.emit({
      kind: 'log', engine: 'godot', message: 'Godot 旧试玩目录清理失败，' + error.message,
    }));
    return this.stopping;
  }

  private emit(run: GodotRun, event: RuntimeEvent) {
    if (this.current === run) this.host.emit({ ...event, sessionId: run.id, engine: 'godot', mode: run.options.mode ?? 'window' });
  }

  private physicalViewport() {
    return physicalPreviewViewport(this.viewport, this.host.previewHost(), this.dialogBlocked);
  }

  updateViewport(viewport: PreviewViewport) {
    this.viewport = viewport;
    this.refreshViewport();
  }

  refreshViewport() { void this.current?.viewport?.update(this.physicalViewport()); }

  async setDialogBlocked(blocked: boolean) {
    this.dialogBlocked = blocked;
    await this.current?.viewport?.update(this.physicalViewport());
  }

  private fail(run: GodotRun, message: string, diagnostics?: Diagnostic[]) {
    if (this.current !== run) return;
    this.clearRestartData();
    const issues = diagnostics ?? [{ severity: 'error' as const, code: 'preview.godot.runtime', ...run.location, message }];
    this.emit(run, { kind: 'preview', phase: 'failed', message });
    this.emit(run, { kind: 'diagnostics', message: '', diagnostics: issues });
    run.finish({ ok: false, log: run.log, diagnostics: issues });
    void this.stop(false);
  }

  private phase(run: GodotRun, windowObscured?: boolean) {
    this.emit(run, { kind: 'preview', windowId: run.windowId, windowObscured, visible: !run.parent || this.physicalViewport().visible, firstFramePending: false, phase: run.paused ? 'paused' : 'running',
      message: run.paused ? run.debug?.phase === 'paused' ? '蓝图已暂停，可单步或继续' : 'Godot 试玩已暂停' : 'Godot 试玩中' });
  }

  private async ready(run: GodotRun, windowId?: string) {
    if (run.ready || run.viewport || run.showWindow) return;
    run.windowId = windowId;
    let windowObscured: boolean | undefined;
    if (run.parent) {
      if (!windowId || !run.child?.pid || !run.session) return this.fail(run, 'Godot 未提供内嵌窗口，请切换到独立游戏窗口。');
      run.viewport = run.child.attachViewport(windowId);
      await run.viewport.update(this.physicalViewport());
    } else if (process.platform === 'win32' && existsSync(godotViewportPath())) {
      const pid = run.child?.pid, root = run.session?.root;
      if (!windowId || !pid || !root) return this.fail(run, '未取得 Godot 游戏窗口，请选择「编辑器内试玩」重试。');
      run.showWindow = action => showGodotWindow(this.host.previewHost().parent, windowId, pid, root, action, run.abort.signal,
        async () => { await this.send(run, 'focus'); });
      windowObscured = !await run.showWindow('startup');
    }
    if (this.current !== run) return;
    run.ready = true;
    clearTimeout(run.timeout);
    if (run.warnings?.length) this.emit(run, { kind: 'diagnostics', message: '', diagnostics: run.warnings });
    run.finish({ ok: true, diagnostics: run.warnings ?? [], log: run.log });
    this.phase(run, windowObscured);
  }

  private receive(run: GodotRun, line: string) {
    if (this.current !== run || !line) return;
    if (!line.startsWith(prefix)) {
      run.log = (run.log + line + '\n').slice(-100000);
      this.emit(run, { kind: 'log', message: line.slice(0, 6000) });
      if (/^SCRIPT ERROR:/.test(line)) this.fail(run, line.slice(0, 6000));
      return;
    }
    if (line.length > 2_000_000) return;
    let raw: unknown;
    try { raw = JSON.parse(line.slice(prefix.length)); } catch { return; }
    const parsed = events.safeParse(raw);
    if (!parsed.success) return;
    const event = parsed.data;
    if (event.sessionId !== run.id || event.sequence <= run.sequence) return;
    run.sequence = event.sequence;
    switch (event.kind) {
      case 'ready':
        void this.ready(run, event.windowId).catch(error => this.fail(run, `Godot 画面初始化失败，${error.message}`));
        break;
      case 'reading':
        run.reading = event.reading;
        this.emit(run, { kind: 'preview', message: '', reading: event.reading });
        break;
      case 'shortcut':
        if (!run.parent || !run.ready || !this.physicalViewport().visible) return;
        if (event.action === 'focusEditor') this.host.focusEditor();
        else this.emit(run, { kind: 'preview', message: '', restartRequested: true });
        break;
      case 'state':
        run.paused = event.paused;
        if (run.ready) this.phase(run);
        break;
      case 'position': {
        const node = run.project.nodes.find(item => item.id === event.nodeId);
        if (!node || event.lineId && (node.kind !== 'passage' || !node.lines.some(line => line.id === event.lineId))) return;
        if (event.hotspots && (node.kind !== 'interaction' || node.hotspots.length !== event.hotspots.length
          || event.hotspots.some((item, index) => item.id !== node.hotspots[index].id))) return;
        for (const [id, value] of Object.entries(event.variables)) {
          const variable = run.project.variables.find(item => item.id === id);
          if (!variable || typeof value !== variableValueType(variable)) return;
        }
        run.location = { nodeId: event.nodeId, lineId: event.lineId };
        this.emit(run, { kind: 'position', message: '', ...run.location, variables: event.variables, ...run.readComponents(event.componentWatch),
          ...(event.sceneWorld ? { sceneWorld: event.sceneWorld } : {}), ...(event.hotspots ? { hotspots: event.hotspots } : {}) });
        break;
      }
      case 'edit':
        if (!run.ready || !run.paused) return;
        this.host.focusEditor();
        this.emit(run, { kind: 'preview', message: '已暂停并返回编辑', returnToEditor: true });
        break;
      case 'assetWarning':
        this.emit(run, { kind: 'diagnostics', message: '', diagnostics: [
          { severity: 'warning', code: 'preview.godot.asset', ...run.location, message: event.message },
        ] });
        break;
      case 'error': this.fail(run, event.message); break;
      case 'ack': {
        const command = run.commands.get(event.revision);
        if (!command) return;
        clearTimeout(command.timer);
        run.commands.delete(event.revision);
        if (command.debug && !event.error) run.debugRevision = Math.max(run.debugRevision, event.revision);
        command.finish(event.error);
        break;
      }
      case 'debug': {
        if (run.options.blueprintDebug === false) return;
        const packet = parseBlueprintDebugPacket(event.packet, run.id);
        if (!packet || packet.acknowledgement > run.debugRevision) return;
        const next = mergeBlueprintDebugPacket(run.debug, packet);
        if (next === run.debug) return;
        run.debug = next;
        this.emit(run, { kind: 'blueprintDebug', message: '', blueprintDebug: packet });
      }
    }
  }

  private async prepare(run: GodotRun, previous?: Restart) {
    const { project, options, abort: { signal } } = run;
    const directory = this.host.projectDirectory(project);
    if (!directory) throw new Error('作品已切换，请重新启动试玩。');
    const story = compileGodotStory(project, options, run.id);
    run.warnings = story.warnings;
    if (story.diagnostics.length) return this.fail(run, story.diagnostics[0].message, story.diagnostics);
    const executable = await godotExecutable(this.host.resources, this.host.development);
    signal.throwIfAborted();
    if (options.mode === 'embedded') {
      if (process.platform !== 'win32' || !existsSync(godotViewportPath())) throw new Error('当前环境缺少 Windows 内嵌窗口支持，请选择「独立游戏窗口」重试。');
      run.parent = this.host.previewHost().parent;
      if (previous?.player && previous.child?.alive && previous.child.parent === run.parent
        && previous.child.executable === executable && previous.session.media?.belongsTo(project.id, directory)
        && await previous.player.matchesPlayer(this.host.resources)) {
        run.player = previous.player;
        run.child = previous.child;
        previous.player = undefined;
        previous.child = undefined;
      } else {
        run.player = await createGodotPlayer();
        await run.player.preparePlayer(this.host.resources);
      }
    }
    signal.throwIfAborted();
    const session = run.session = await createGodotSession(this.host.userData, undefined, run.player && { host: run.player, id: run.id });
    signal.throwIfAborted();
    const starting = !!run.parent && !run.child;
    if (starting) {
      this.emit(run, { kind: 'preview', phase: 'starting', message: '正在启动 Godot 并准备试玩素材…' });
      this.launch(run, session, executable, true);
    }
    const diagnostics = await session.prepare(this.host.resources, project, directory, story, signal, message => {
      this.emit(run, { kind: 'preview', phase: 'starting', message });
    }, { videos: this.videos, spine: this.spine, previous: previous?.session.media });
    signal.throwIfAborted();
    if (diagnostics.length) return this.fail(run, diagnostics[0].message, diagnostics);
    if (starting) {
      if (!run.ready) this.waitForFrame(run);
      return;
    }
    if (run.child) {
      this.emit(run, { kind: 'preview', phase: 'starting', message: '正在载入最新试玩内容…' });
      const child = run.child;
      if (child.alive) {
        this.listen(run, child);
        this.waitForFrame(run);
        try {
          await child.reload(run.id);
          return;
        } catch {
          signal.throwIfAborted();
        }
      }
      await child.stop();
      signal.throwIfAborted();
    }
    this.emit(run, { kind: 'preview', phase: 'starting', message: '正在启动 Godot，等待首帧…' });
    this.launch(run, session, executable, false);
    this.waitForFrame(run);
  }

  private launch(run: GodotRun, session: GodotSession, executable: string, waitForBook: boolean) {
    const args = ['--path', session.player];
    if (run.parent) args.push(...godotWindowArguments(run.parent, this.physicalViewport()));
    args.push('--', session.book);
    if (waitForBook) args.push('--wait-for-book');
    run.child = new GodotPreviewProcess(executable, args, run.player?.root ?? session.root, run.parent);
    this.listen(run, run.child);
  }

  private listen(run: GodotRun, child: GodotPreviewProcess) {
    child.listen({
      line: line => this.receive(run, line),
      failed: message => this.fail(run, message),
      closed: code => {
        if (run !== this.current) return;
        if (code || !run.ready) this.fail(run, 'Godot ' + (run.ready ? '异常退出' : '未显示画面就已退出') + '（' + (code ?? 1) + '）。请查看运行记录。');
        else void this.stop();
      },
    });
  }

  private waitForFrame(run: GodotRun) {
    clearTimeout(run.timeout);
    run.timeout = setTimeout(() => this.fail(run, '等待 Godot 首帧超过 30 秒，请查看运行记录。'), 30000);
  }

  async start(project: Project, options: PreviewOptions): Promise<RunResult> {
    const stopped = this.stop(false, true), ticket = this.ticket;
    await stopped;
    if (ticket !== this.ticket) return cancelled;
    return new Promise<RunResult>(finish => {
      const run: GodotRun = { id: randomUUID(), project, options, abort: new AbortController(), ready: false, paused: false,
        readComponents: createPreviewComponentReader(project),
        sequence: 0, revision: 0, debugRevision: 0, log: '', commands: new Map(), writes: Promise.resolve(), finish };
      this.current = run;
      const previous = this.previous;
      this.previous = undefined;
      this.emit(run, { kind: 'preview', phase: 'compiling', message: '正在准备 Godot 剧情和所需素材…', firstFramePending: true });
      run.preparation = this.prepare(run, previous).finally(() => disposeRestart(previous))
        .catch(error => this.fail(run, error instanceof Error ? error.message : String(error)));
    });
  }

  private write(run: GodotRun, action: GodotCommand | 'park') {
    const revision = ++run.revision;
    const json = JSON.stringify({ version: 1, sessionId: run.id, revision, action });
    run.writes = run.writes.then(() => atomicWrite(path.join(run.session!.root, `command-${revision}.json`), json, false));
    return revision;
  }

  private async send(run: GodotRun, action: GodotCommand) {
    if (!run.ready) throw new Error('请等待 Godot 窗口显示。');
    if (run.commands.size >= 128) throw new Error('等待 Godot 确认前面的操作。');
    const revision = this.write(run, action);
    const confirmed = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => { run.commands.delete(revision); reject(new Error('等待 Godot 确认超时。')); }, 10000);
      run.commands.set(revision, { debug: typeof action !== 'string', timer, finish: error => error ? reject(new Error(error)) : resolve() });
    });
    void run.writes.catch(error => this.fail(run, `无法控制 Godot，${error.message}`));
    await confirmed;
    return { revision };
  }

  async control(action: PreviewCommand) {
    if (action === 'stop') return this.stop();
    const run = this.current;
    if (!run) {
      if (action === 'focus') throw new Error('本次试玩已结束，请重新试玩。');
      return;
    }
    if (action === 'focus' && run.showWindow) {
      if (!run.ready || this.dialogBlocked) throw new Error('请等待试玩准备完成并关闭编辑器弹窗后再试。');
      await run.showWindow('focus');
      this.phase(run, false);
      return;
    }
    if (action === 'focus' && run.viewport) {
      await run.viewport.update(this.physicalViewport());
      if (this.current !== run || !this.physicalViewport().visible) return;
    }
    await this.send(run, action);
  }

  async readingControl({ sessionId, action }: PreviewReadingRequest) {
    const run = this.current;
    if (run?.id !== sessionId || !run.ready || !run.reading || this.dialogBlocked
      || run.options.mode === 'embedded' && (!run.viewport || !this.physicalViewport().visible)) {
      throw new Error('当前试玩画面不可操作。');
    }
    if (!readingActionEnabled(run.reading, action, { paused: run.paused, debugPaused: run.debug?.phase === 'paused' })) {
      throw new Error('当前剧情位置无法执行这项操作。');
    }
    await this.send(run, action);
  }

  async debugControl(raw: unknown) {
    const run = this.current;
    if (!run || run.options.blueprintDebug === false) throw new Error('没有可控制的 Godot 蓝图调试会话。');
    return this.send(run, checkedBlueprintDebugRequest(run.project, raw, run.id));
  }

  stop(notify = true, restarting = false): Promise<void> {
    if (notify) this.clearRestartData();
    ++this.ticket;
    const run = this.current;
    if (!run) return this.stopping;
    if (notify) this.emit(run, { kind: 'preview', phase: 'idle', message: 'Godot 试玩已结束', visible: false });
    this.current = undefined;
    const retain: Restart | undefined = restarting && run.ready && run.session?.media
      ? { session: run.session, player: run.player } : undefined;
    if (retain) this.previous = retain;
    run.abort.abort();
    run.finish(cancelled);
    clearTimeout(run.timeout);
    for (const command of run.commands.values()) { clearTimeout(command.timer); command.finish('Godot 会话已结束。'); }
    run.commands.clear();
    this.stopping = (async () => {
      const layout = run.viewport?.update(hiddenPreviewViewport);
      await run.preparation;
      const child = run.child;
      if (child && retain?.player && child.alive) {
        const revision = this.write(run, 'park');
        if (await child.park(run.id, revision, run.writes)) retain.child = child;
        else await child.stop();
      } else if (child) {
        await child.stop(run.ready ? () => { this.write(run, 'stop'); return run.writes; } : undefined);
      }
      await run.writes.catch(() => undefined);
      await layout;
      if (!retain) await (run.player ?? run.session)?.dispose();
    })().catch(error => this.host.emit({ kind: 'log', engine: 'godot', sessionId: run.id, message: `Godot 临时目录清理失败，${error.message}` }));
    return this.stopping;
  }
}
