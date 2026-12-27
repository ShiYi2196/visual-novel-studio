import { z } from 'zod';
import type { PreviewCommand, PreviewOptions, PreviewReadingRequest, PreviewViewport, RunResult } from '../core/bridge';
import { checkedBlueprintDebugRequest } from '../core/blueprint-debug';
import { defaultPreviewEngine, previewFlowStarts, previewModes } from '../core/preview-engines';
import { previewInteractionProblem } from '../core/preview-origin';
import { previewReadingRequest } from '../core/preview-reading';
import type { Project } from '../core/model';
import { checkedPreviewViewport } from './preview-viewport';

export interface PreviewAdapter {
  start(project: Project, options: PreviewOptions): Promise<RunResult>;
  stop(notify: boolean, restarting?: boolean): Promise<void>;
  clearRestartData?(): void | Promise<void>;
  control(command: PreviewCommand): Promise<void> | void;
  readingControl?(request: PreviewReadingRequest): Promise<void>;
  debugControl(request: unknown): Promise<{ revision: number }>;
  updateViewport?(viewport: PreviewViewport): void;
  refreshViewport?(): void;
  setDialogBlocked?(blocked: boolean): Promise<void>;
}

export const previewId = z.string().min(1).max(240);
export const previewVariables = z.record(previewId, z.union([z.string().max(32768), z.number().finite(), z.boolean()])).refine(values => Object.keys(values).length <= 10000);
const schema = z.strictObject({
  engine: z.literal(defaultPreviewEngine).default(defaultPreviewEngine), mode: z.enum(previewModes).default(previewModes[0]),
  entryId: previewId.optional(), lineId: previewId.optional(), interactionId: previewId.optional(),
  variables: previewVariables.optional(), flowStart: z.enum(previewFlowStarts).optional(),
  blueprintDebug: z.boolean().optional(), blueprintBreakpoints: z.array(z.strictObject({ graphId: previewId, nodeId: previewId })).max(512).optional(),
});
const cancelled: RunResult = { ok: false, cancelled: true, diagnostics: [], log: '' };

export function checkedPreviewOptions(project: Project, raw: unknown) {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    if (parsed.error.issues.some(issue => issue.path[0] === 'engine')) throw new Error('试玩引擎选项无效，仅支持 Godot。');
    throw new Error('试玩选项无效。');
  }
  const options = parsed.data;
  const issue = previewInteractionProblem(project, options);
  if (issue) throw new Error(issue);
  if (options.lineId !== undefined) {
    const entry = project.nodes.find(node => node.id === options.entryId);
    if (entry?.kind !== 'passage' || !entry.lines.some(line => line.id === options.lineId)) throw new Error('指定台词已不存在，请重新选择剧情起点。');
  }
  if (options.entryId && !project.nodes.some(node => node.id === options.entryId)) throw new Error('指定的剧情起点已不存在，请重新选择。');
  if (options.entryId && options.flowStart) throw new Error('流程起点和指定剧情起点不能同时使用。');
  if (!options.entryId) options.flowStart ??= 'launch';
  if (options.blueprintBreakpoints?.length) options.blueprintBreakpoints = checkedBlueprintDebugRequest(project, {
    sessionId: 'preview', action: 'breakpoints', breakpoints: options.blueprintBreakpoints,
  }, 'preview').breakpoints;
  return options;
}

export class PreviewService {
  private revision = 0;
  private status: 'idle' | 'active' | 'cleanupFailed' = 'idle';
  private stopping: Promise<void> = Promise.resolve();

  constructor(private readonly adapter: PreviewAdapter) {}

  private get current() {
    return this.status === 'active' ? this.adapter : undefined;
  }

  stop(notify = true) {
    const cleared = this.adapter.clearRestartData?.();
    const stopped = this.stopCurrent(notify);
    if (cleared) this.stopping = Promise.all([stopped, cleared]).then(() => undefined);
    return this.stopping;
  }

  private stopCurrent(notify: boolean, restarting = false) {
    ++this.revision;
    if (this.status === 'idle') return this.stopping;
    this.status = 'idle';
    this.stopping = this.adapter.stop(notify, restarting).catch(error => {
      this.status = 'cleanupFailed';
      throw error;
    });
    return this.stopping;
  }

  async start(project: Project, raw: unknown, assertAvailable: () => Promise<void>): Promise<RunResult> {
    const options = checkedPreviewOptions(project, raw);
    const stopped = this.stopCurrent(false, true), revision = this.revision;
    let result: RunResult;
    try {
      await stopped;
      if (revision !== this.revision) return cancelled;
      await assertAvailable();
      if (revision !== this.revision) return cancelled;
      this.status = 'active';
      result = await this.adapter.start(project, options);
    } catch (error) {
      if (revision !== this.revision) return cancelled;
      if (this.current) await this.stop(false);
      else await this.adapter.clearRestartData?.();
      throw error;
    }
    if (revision !== this.revision) return cancelled;
    if (!result.ok) {
      const cleanup = this.stop(false), finishing = this.revision;
      await cleanup;
      if (finishing !== this.revision) return cancelled;
    }
    return result;
  }

  async control(command: PreviewCommand) {
    if (command === 'stop') return this.stop();
    if (!['pause', 'resume', 'focus'].includes(command)) throw new Error('无效的试玩命令。');
    await this.current?.control(command);
  }

  async debugControl(request: unknown) {
    if (!this.current) throw new Error('没有可控制的蓝图调试会话。');
    return this.current.debugControl(request);
  }

  async readingControl(raw: unknown) {
    const request = previewReadingRequest.safeParse(raw);
    if (!request.success) throw new Error('无效的阅读操作。');
    if (!this.current?.readingControl) throw new Error('当前试玩不支持阅读操作。');
    await this.current.readingControl(request.data);
  }

  updateViewport(viewport: PreviewViewport) {
    const checked = checkedPreviewViewport(viewport);
    if (checked) this.adapter.updateViewport?.(checked);
  }

  refreshViewport() { this.current?.refreshViewport?.(); }

  async setDialogBlocked(blocked: boolean) {
    await this.adapter.setDialogBlocked?.(blocked);
  }
}
