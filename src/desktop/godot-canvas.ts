import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { GodotCanvasFrame } from '../core/godot-canvas';
import { builtinUiPageId } from '../core/ui-page-catalog';
import { uiComponentLimit, uiRelativeRectSchema, type Project } from '../core/model';
import { sceneWorldLimits } from '../core/scene-world';
import { uiAnimationProperties } from '../core/ui-animation';
import { uiProperties, type UiProperty } from '../core/ui-properties';
import { CanvasPageMedia } from './godot-canvas-media';
import { startCanvasProcess } from './godot-canvas-process';
import { CanvasStoryMedia } from './godot-canvas-story';
import { parseProject } from './project-store';

const id = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);
const routeDecision = z.string().regex(/^[a-z][a-z0-9_]{0,63}:[0-9]+$/);
const routeChoice = z.string().regex(/^(?:hotspot:)?[a-z][a-z0-9_]{0,63}$/);
const actorKey = z.string().regex(/^(?:(?:instance:)?[a-z][a-z0-9_]{0,63}|actor-number:[a-z][a-z0-9_]{0,63}:[1-9][0-9]{0,15})$/);
const shared = {
  sessionId: z.uuid(), revision: z.number().int().positive(), project: z.unknown().optional(),
};
const previewColor = z.object({
  id, property: z.enum(Object.keys(uiProperties) as UiProperty[]).refine(key => uiProperties[key].color === true),
  value: z.string().regex(/^#[0-9a-f]{6}([0-9a-f]{2})?$/i),
});
const previewMotion = z.object({
  time: z.number().finite().nonnegative(),
  poses: z.array(z.object({
    componentId: id, values: z.partialRecord(z.enum(uiAnimationProperties), z.number().finite()),
  })).max(uiComponentLimit),
});
const pageRequest = z.object({
  ...shared, kind: z.literal('page').optional(),
  pageId: z.union([id, z.string().refine(value => value.startsWith('ui:') && builtinUiPageId(value) === value)]),
  changes: z.array(z.object({ id, rect: uiRelativeRectSchema })).max(uiComponentLimit),
  states: z.record(id, z.enum(['idle', 'hover', 'pressed', 'selected', 'disabled'])),
  preview: z.object({ saveMode: z.enum(['save', 'load']).optional(), filled: z.boolean().optional(),
    colors: z.array(previewColor).max(uiComponentLimit).optional(), tooltipId: id.optional(),
    editingFlowId: id.optional(), motion: previewMotion.optional(),
    managed: z.object({ selectedId: id.optional(), hostId: id.optional(), itemId: id.optional(),
      sample: z.enum(['unlocked', 'locked', 'empty']).optional() }).optional(),
    message: z.string().max(8192).optional(), stage: z.object({ nodeId: id, lineId: id }).optional() }).optional(),
});
const position = { x: z.number().finite(), y: z.number().finite() };
const clip = { rootId: id, instanceId: id, ...position };
const storyDraft = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('actor'), id: actorKey, ...position, scale: z.number().positive().optional() }),
  z.object({ kind: z.literal('scene'), id, ...position, children: z.array(id).max(sceneWorldLimits.objects),
    rotation: z.number().finite(), scale: z.number().positive() }),
  z.object({ kind: z.literal('visual'), ...clip, rotation: z.number().finite(), scaleX: z.number().finite(), scaleY: z.number().finite() }),
  z.object({ kind: z.literal('emission'), ...clip, width: z.number().positive(), height: z.number().positive() }),
  z.object({ kind: z.literal('text'), ...position, width: z.number().positive() }),
]);
const storyRequest = z.object({
  ...shared, kind: z.literal('story'), targetId: id, lineId: id.optional(),
  time: z.number().finite().nonnegative(), actionCount: z.number().int().nonnegative().optional(),
  routeChoices: z.record(routeDecision, routeChoice),
  referenceId: id.or(z.literal('')).optional(), draft: storyDraft.optional(),
  completed: z.boolean().optional(),
  transitionAt: z.number().finite().nonnegative().optional(),
  visibility: z.object({
    background: z.boolean().optional(), actors: z.boolean().optional(), visualObjects: z.boolean().optional(),
    hud: z.boolean().optional(), interface: z.boolean().optional(), interactionHints: z.boolean().optional(),
    hiddenActors: z.array(actorKey).optional(), hiddenVisualObjects: z.array(id).optional(),
  }).optional(),
});
const canvasRequest = z.union([pageRequest, storyRequest]);

type Workspace = { directory: string; assertCurrent(): void; assertAvailable(): Promise<void> };
type Capture = (project: Project) => Workspace;
type ParsedRequest = z.output<typeof canvasRequest>;

class CanvasEngine {
  readonly abort = new AbortController();
  readonly ready: ReturnType<typeof startCanvasProcess>;
  readonly configured: string | undefined;
  private process?: Awaited<ReturnType<typeof startCanvasProcess>>;

  constructor(resources: string, development: boolean) {
    this.configured = development ? process.env.VNS_GODOT_EXE : undefined;
    this.ready = startCanvasProcess(resources, development, this.abort.signal).then(process => {
      this.process = process;
      return process;
    });
  }

  get starting() { return this.process === undefined; }
  get disconnected() { return this.process?.disconnected; }

  async close() {
    this.abort.abort();
    const process = await this.ready.catch(() => undefined);
    await process?.close();
  }
}

class CanvasSession {
  private readonly abort = new AbortController();
  private engine?: CanvasEngine;
  private pending?: Promise<GodotCanvasFrame>;
  private revision = 0;
  private project?: Project;
  private workspace?: Workspace;
  private previousKind?: 'page' | 'story';
  private page = new CanvasPageMedia();
  private readonly story: CanvasStoryMedia;

  constructor(resources: string, private readonly capture: Capture, private readonly acquire: () => CanvasEngine) {
    this.story = new CanvasStoryMedia(resources);
  }

  detachEngine() {
    // 允许在引擎启动中、或剧情帧已完整收回后切换视图。页面媒体和在途绘制随原会话关闭。
    const engine = this.engine;
    if (!engine || this.previousKind === 'page' || (this.pending && !engine.starting)) return;
    this.engine = undefined;
    return engine;
  }

  async render(request: ParsedRequest) {
    if (request.revision <= this.revision) throw new Error('画布请求已过期。');
    if (this.pending) throw new Error('画布正在绘制上一帧。');
    this.revision = request.revision;
    this.pending = this.draw(request);
    try { return await this.pending; }
    finally { this.pending = undefined; }
  }

  private async draw({ project: draft, ...request }: ParsedRequest) {
    const { signal } = this.abort;
    if (draft !== undefined) {
      const project = parseProject(draft).project;
      const workspace = this.capture(project);
      await workspace.assertAvailable();
      this.project = project;
      this.workspace = workspace;
    }
    const { workspace, project } = this;
    if (!workspace || !project) throw new Error('首次绘制需要当前工程。');
    workspace.assertCurrent();
    signal.throwIfAborted();
    const { width, height } = project;
    if (width > 16384 || height > 16384 || width * height > 16_777_216) throw new Error('画布分辨率过高，请使用设计画布。');
    const engine = this.engine ??= this.acquire();
    const process = await engine.ready.catch(error => {
      this.engine = undefined;
      throw error;
    });
    signal.throwIfAborted();
    workspace.assertCurrent();
    try {
      let frame: GodotCanvasFrame;
      if (request.kind === 'story') {
        // 即使取帧失败，Godot 也可能已经卸载页面并切入了剧情。
        this.previousKind = 'story';
        frame = await this.story.draw(process, workspace, project, request, signal);
      } else {
        frame = await this.page.draw(process, workspace, project, request, signal, this.story, this.previousKind === 'story');
        this.previousKind = 'page';
      }
      signal.throwIfAborted();
      workspace.assertCurrent();
      return frame;
    } catch (error) {
      if (process.disconnected) {
        this.engine = undefined;
        this.page = new CanvasPageMedia();
        this.previousKind = undefined;
        await engine.close().catch(cleanupError => console.warn('Godot 画布清理失败', cleanupError));
      }
      throw error;
    }
  }

  async close() {
    this.abort.abort();
    this.engine?.abort.abort();
    await this.pending?.catch(() => undefined);
    try { await this.engine?.close(); }
    finally { await this.story.dispose(); }
  }
}

export class GodotCanvas {
  private readonly sessions = new Map<string, CanvasSession>();
  private readonly closing = new Map<string, Promise<void>>();
  private reserved?: { engine: CanvasEngine; fresh: boolean; timer: ReturnType<typeof setTimeout> };

  constructor(private readonly resources: string, private readonly development: boolean, private readonly capture: Capture) {}

  openProject() {
    // 只有从未被编辑视图领用的进程可以从项目中心交给新工程。
    if (this.reserved?.fresh && !this.sessions.size) {
      this.reserved.timer.refresh();
      return;
    }
    void this.stop();
    this.warmUp();
  }

  /** 打开工程期间并行加载引擎和脚本。只有真正绘制时才接收工程、读取素材。 */
  warmUp() {
    if (this.sessions.size || this.reserved) return;
    this.reserve(new CanvasEngine(this.resources, this.development), true);
  }

  private reserve(engine: CanvasEngine, fresh: boolean) {
    const discard = () => { if (this.reserved?.engine === engine) this.discardReserved(); };
    const timer = setTimeout(discard, fresh ? 20_000 : 4_000);
    timer.unref();
    this.reserved = { engine, fresh, timer };
    void engine.ready.catch(discard);
  }

  private discardReserved() {
    if (!this.reserved) return;
    const { engine, timer } = this.reserved;
    this.reserved = undefined;
    clearTimeout(timer);
    this.trackClose(randomUUID(), engine.close());
  }

  private acquire() {
    if (this.reserved) {
      const { engine, timer } = this.reserved;
      if (!engine.disconnected && (!this.development || engine.configured === process.env.VNS_GODOT_EXE)) {
        clearTimeout(timer);
        this.reserved = undefined;
        return engine;
      }
      this.discardReserved();
    }
    return new CanvasEngine(this.resources, this.development);
  }

  start() {
    const id = randomUUID();
    this.sessions.set(id, new CanvasSession(this.resources, this.capture, () => this.acquire()));
    return id;
  }

  async render(input: unknown) {
    const request = canvasRequest.parse(input);
    const session = this.sessions.get(request.sessionId);
    if (!session) throw new Error('Godot 画布会话已关闭。');
    return session.render(request);
  }

  /** 编辑器切换子视图时，短暂保留一个进程。工程、素材、请求队列均由新视图重新建立。 */
  release(id: string) {
    if (!this.reserved) {
      const engine = this.sessions.get(id)?.detachEngine();
      if (engine) this.reserve(engine, false);
    }
    return this.stop(id);
  }

  private trackClose(id: string, closing: Promise<void>) {
    this.closing.set(id, closing.catch(error => console.warn('Godot 画布清理失败', error))
      .finally(() => this.closing.delete(id)));
  }

  async stop(id?: string) {
    if (id === undefined) this.discardReserved();
    for (const sessionId of id === undefined ? [...this.sessions.keys()] : [id]) {
      const session = this.sessions.get(sessionId);
      if (!session) continue;
      this.sessions.delete(sessionId);
      this.trackClose(sessionId, session.close());
    }
    if (id === undefined) await Promise.all(this.closing.values());
    else await this.closing.get(id);
  }
}
