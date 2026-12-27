import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { uiComponentLimit, uiRelativeRectSchema, type Project } from '../core/model';
import type { GodotCanvasFrame } from '../core/godot-canvas';
import { canvasPageUpdate, compileCanvasPage, type CanvasPage } from '../runtime/godot-canvas-page';
import { godotMediaFormats } from '../runtime/godot-visuals';
import { startCanvasProcess } from './godot-canvas-process';
import { copyGodotMedia } from './godot-restart-media';
import { parseProject } from './project-store';

const id = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);
const canvasRequest = z.object({
  sessionId: z.uuid(), pageId: id, revision: z.number().int().positive(), project: z.unknown().optional(),
  changes: z.array(z.object({ id, rect: uiRelativeRectSchema })).max(uiComponentLimit),
  states: z.record(id, z.enum(['idle', 'hover', 'pressed', 'selected', 'disabled'])),
});

type Workspace = { directory: string; assertCurrent(): void; assertAvailable(): Promise<void> };
type Capture = (project: Project) => Workspace;
type Media = { key: string; path: string; kind: string };

class CanvasSession {
  readonly id = randomUUID();
  private abort = new AbortController();
  private process?: ReturnType<typeof startCanvasProcess>;
  private pending?: Promise<GodotCanvasFrame>;
  private revision = 0;
  private project?: Project;
  private workspace?: Workspace;
  private previous?: CanvasPage;
  private media = new Map<string, Media>();

  constructor(private resources: string, private development: boolean, private capture: Capture) {}

  async render(input: unknown) {
    const request = canvasRequest.parse(input);
    if (request.sessionId !== this.id || request.revision <= this.revision) throw new Error('画布请求已过期。');
    if (this.pending) throw new Error('画布正在绘制上一帧。');
    this.revision = request.revision;
    this.pending = this.draw(request);
    try { return await this.pending; }
    finally { this.pending = undefined; }
  }

  private async draw(request: z.output<typeof canvasRequest>) {
    const { sessionId, pageId, revision, states } = request;
    const { signal } = this.abort;
    if (request.project !== undefined) {
      this.project = parseProject(request.project).project;
      this.workspace = this.capture(this.project);
      await this.workspace.assertAvailable();
    }
    const { workspace, project } = this;
    if (!workspace || !project) throw new Error('首次绘制需要当前工程。');
    workspace.assertCurrent();
    signal.throwIfAborted();
    const { width, height } = project;
    if (width > 16384 || height > 16384 || width * height > 16_777_216) throw new Error('画布分辨率过高，请使用设计画布。');
    const next = compileCanvasPage(project, request);
    this.process ??= startCanvasProcess(this.resources, this.development, signal);
    const process = await this.process;
    const assets = new Map<string, Media>();
    const catalog = new Map(project.assets.map(item => [item.id, item]));
    for (const [assetId, kind] of next.media) {
      const asset = catalog.get(assetId);
      const extension = asset && path.extname(asset.path).slice(1).toLowerCase();
      if (asset?.kind !== kind || !extension || !godotMediaFormats[kind].includes(extension)) throw new Error('画布素材缺失或格式不支持。');
      const key = JSON.stringify([workspace.directory, asset]);
      const cached = this.media.get(assetId);
      if (cached?.key === key) assets.set(assetId, cached);
      else {
        const file = path.join(process.root, randomUUID() + '.' + extension);
        await copyGodotMedia(project, workspace.directory, asset, file, signal, false);
        assets.set(assetId, { key, kind, path: file.split(path.sep).join('/') });
      }
    }
    const changed = assets.size !== this.media.size || [...assets].some(([id, asset]) => this.media.get(id) !== asset);
    const update = canvasPageUpdate(next, changed ? undefined : this.previous);
    const entries = update.scene && Object.fromEntries([...assets].map(([id, { kind, path }]) => [id, { kind, path }]));
    workspace.assertCurrent();
    const result = await process.draw({ sessionId, pageId, revision }, { ...update, assets: entries, states }, width, height);
    signal.throwIfAborted();
    workspace.assertCurrent();
    for (const [id, item] of this.media) if (assets.get(id) !== item) await fs.unlink(item.path).catch(() => undefined);
    this.media = assets;
    this.previous = next;
    return result;
  }

  async close() {
    this.abort.abort();
    await this.pending?.catch(() => undefined);
    const process = await this.process?.catch(() => undefined);
    await process?.close();
  }
}

export class GodotCanvas {
  private current?: CanvasSession;
  private closing = new Set<Promise<void>>();

  constructor(private resources: string, private development: boolean, private capture: Capture) {}

  start() {
    void this.stop();
    this.current = new CanvasSession(this.resources, this.development, this.capture);
    return this.current.id;
  }

  async render(request: unknown) {
    if (!this.current) throw new Error('Godot 画布已关闭。');
    return this.current.render(request);
  }

  async stop(id?: string) {
    if (id !== undefined && id !== this.current?.id) return;
    if (this.current) {
      const task = this.current.close().catch(error => console.warn('Godot 画布清理失败', error));
      this.current = undefined;
      this.closing.add(task);
      void task.finally(() => this.closing.delete(task));
    }
    await Promise.all(this.closing);
  }
}
