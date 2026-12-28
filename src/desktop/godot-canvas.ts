import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { GodotCanvasFrame } from '../core/godot-canvas';
import { builtinUiPageId } from '../core/ui-page-catalog';
import { uiComponentLimit, uiRelativeRectSchema, type Project } from '../core/model';
import { sceneWorldLimits } from '../core/scene-world';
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
const pageRequest = z.object({
  ...shared, kind: z.literal('page').optional(),
  pageId: z.union([id, z.string().refine(value => value.startsWith('ui:') && builtinUiPageId(value) === value)]),
  changes: z.array(z.object({ id, rect: uiRelativeRectSchema })).max(uiComponentLimit),
  states: z.record(id, z.enum(['idle', 'hover', 'pressed', 'selected', 'disabled'])),
  preview: z.object({ saveMode: z.enum(['save', 'load']).optional(), filled: z.boolean().optional(),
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

class CanvasSession {
  private readonly abort = new AbortController();
  private starting?: ReturnType<typeof startCanvasProcess>;
  private pending?: Promise<GodotCanvasFrame>;
  private revision = 0;
  private project?: Project;
  private workspace?: Workspace;
  private previousKind?: 'page' | 'story';
  private page = new CanvasPageMedia();
  private readonly story: CanvasStoryMedia;

  constructor(private readonly resources: string, private readonly development: boolean,
    private readonly capture: Capture) {
    this.story = new CanvasStoryMedia(resources);
  }

  prepare() {
    // 预热和首帧可以同时到达。只启动一个进程，失败后允许下一次绘制重试。
    this.starting ??= startCanvasProcess(this.resources, this.development, this.abort.signal).catch(error => {
      this.starting = undefined;
      throw error;
    });
    return this.starting;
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
    const process = await this.prepare();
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
        this.starting = undefined;
        this.page = new CanvasPageMedia();
        this.previousKind = undefined;
        await process.close().catch(cleanupError => console.warn('Godot 画布清理失败', cleanupError));
      }
      throw error;
    }
  }

  async close() {
    this.abort.abort();
    await this.pending?.catch(() => undefined);
    const process = await this.starting?.catch(() => undefined);
    try { await process?.close(); }
    finally { await this.story.dispose(); }
  }
}

export class GodotCanvas {
  private readonly sessions = new Map<string, CanvasSession>();
  private readonly closing = new Map<string, Promise<void>>();
  private reserved?: { id: string; timer: ReturnType<typeof setTimeout> };

  constructor(private readonly resources: string, private readonly development: boolean, private readonly capture: Capture) {}

  openProject() {
    // 只有从未被编辑视图领用的进程可以从项目中心交给新工程。
    if (this.reserved) {
      this.reserved.timer.refresh();
      return;
    }
    void this.stop();
    this.warmUp();
  }

  /** 打开工程期间并行加载引擎和脚本。只有真正绘制时才接收工程、读取素材。 */
  warmUp() {
    if (this.sessions.size) return;
    const id = this.start();
    const discard = () => { if (this.reserved?.id === id) void this.stop(id); };
    const timer = setTimeout(discard, 20_000);
    timer.unref();
    this.reserved = { id, timer };
    void this.sessions.get(id)!.prepare().catch(discard);
  }

  start() {
    if (this.reserved) {
      const { id, timer } = this.reserved;
      clearTimeout(timer);
      this.reserved = undefined;
      return id;
    }
    const id = randomUUID();
    this.sessions.set(id, new CanvasSession(this.resources, this.development, this.capture));
    return id;
  }

  async render(input: unknown) {
    const request = canvasRequest.parse(input);
    const session = this.sessions.get(request.sessionId);
    if (!session) throw new Error('Godot 画布会话已关闭。');
    return session.render(request);
  }

  async stop(id?: string) {
    if (this.reserved && (id === undefined || id === this.reserved.id)) {
      clearTimeout(this.reserved.timer);
      this.reserved = undefined;
    }
    for (const sessionId of id === undefined ? [...this.sessions.keys()] : [id]) {
      const session = this.sessions.get(sessionId);
      if (!session) continue;
      this.sessions.delete(sessionId);
      this.closing.set(sessionId, session.close()
        .catch(error => console.warn('Godot 画布清理失败', error))
        .finally(() => this.closing.delete(sessionId)));
    }
    if (id === undefined) await Promise.all(this.closing.values());
    else await this.closing.get(id);
  }
}
