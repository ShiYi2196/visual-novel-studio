import { randomUUID } from 'node:crypto';
import type { GodotCanvasFrame, GodotCanvasStoryRequest } from '../core/godot-canvas';
import type { Project } from '../core/model';
import { createPreviewActionExpander } from '../core/preview-actions';
import { previewRoute } from '../core/preview-route';
import { compileGodotStory } from '../runtime/godot-story';
import type { startCanvasProcess } from './godot-canvas-process';
import { createGodotSession, type GodotSession } from './godot-session';
import { GodotSpineCache } from './godot-spine-cache';
import { GodotVideoCache } from './godot-video-cache';

type CanvasProcess = Pick<Awaited<ReturnType<typeof startCanvasProcess>>, 'host' | 'draw'>;
type Workspace = { directory: string; assertCurrent(): void };
type StoryRequest = Omit<GodotCanvasStoryRequest, 'project'>;
type Sample = Omit<StoryRequest, 'sessionId' | 'revision' | 'kind'>;

function storyRoute(project: Project, targetId: string, choices: Record<string, string>, referenceId?: string) {
  if (referenceId !== undefined) {
    if (!project.nodes.some(node => node.id === targetId && node.kind === 'interaction')) throw new Error('参考演出只能用于互动节点。');
    if (!referenceId) return { nodes: [targetId], decisions: {}, cueExits: {}, reference: true };
    if (!project.nodes.some(node => node.id === referenceId && node.kind === 'passage')) throw new Error('参考演出段落已不存在。');
  }
  // 先按参考段自己的路径寻路。回复分支里的参考段可能先经过互动，再回到同一互动。
  const path = previewRoute(project, referenceId ?? targetId, referenceId ? {} : choices, createPreviewActionExpander(project, true));
  const nodes = path?.nodes.map(node => node.id) ?? [referenceId ?? targetId];
  return {
    nodes: referenceId ? [...nodes, targetId] : nodes,
    ...(referenceId && { reference: true }),
    decisions: Object.fromEntries(path?.decisions.map(({ key, selected }) => [key, selected]) ?? []),
    cueExits: Object.fromEntries(path?.cueExits ?? []),
  };
}

function storyPrefix(project: Project, { targetId, lineId, actionCount }: Sample) {
  const node = project.nodes.find(item => item.id === targetId);
  if (!node) throw new Error('画布的剧情节点已不存在。');
  if (lineId === undefined) return;
  if (node.kind !== 'passage') throw new Error('指定台词与当前剧情节点不匹配。');
  const line = node.lines.find(item => item.id === lineId);
  if (!line) throw new Error('指定台词与当前剧情节点不匹配。');
  if (actionCount === undefined || actionCount >= line.actions.length) return;
  return { node, line, actionCount };
}

function canvasProject(project: Project, request: Sample, prefix?: ReturnType<typeof storyPrefix>): Project {
  if (request.referenceId) {
    // 只在本次编译副本中连接段尾，保留作者工程的后续剧情和引用。
    return { ...project, nodes: project.nodes.map(node => {
      if (node.kind !== 'passage' || node.id !== request.referenceId) return node;
      const lines = node.lines.map(line => line.silent ? { ...line, playback: { ...line.playback, onComplete: 'next' as const } } : line);
      return { ...node, lines, next: request.targetId };
    }) };
  }
  if (!prefix) return project;
  const { node, line, actionCount } = prefix;
  const passage = { ...node, lines: node.lines.map(item => item === line ? { ...item, actions: item.actions.slice(0, actionCount) } : item) };
  // 编译器照常编译场景入场动作及作者指令可能展开出的多项动作。
  return { ...project, nodes: project.nodes.map(item => item === node ? passage : item) };
}

type PreparedBook = {
  key: string;
  host: CanvasProcess['host'];
  project: Project;
  session: GodotSession;
};

export class CanvasStoryMedia {
  private previousRoute?: { project: Project; key: string; value: ReturnType<typeof storyRoute> };
  private book?: PreparedBook;
  private readonly videos = new GodotVideoCache();
  private readonly spine = new GodotSpineCache();

  constructor(private readonly resources: string) {}

  async draw(process: CanvasProcess, workspace: Workspace, project: Project, request: StoryRequest, signal: AbortSignal) {
    const { sessionId, revision, kind, targetId, lineId, time } = request;
    return this.withSample(process, workspace, project, request, signal, payload =>
      process.draw({ sessionId, revision, kind, targetId, lineId, time }, payload, project.width, project.height));
  }

  /** 剧情画布和页面内的演出显示共用选路、剧本寿命和媒体准备。 */
  async withSample(process: CanvasProcess, workspace: Workspace, project: Project, request: Sample,
    signal: AbortSignal, render: (payload: object) => Promise<GodotCanvasFrame>) {
    const { targetId, lineId, actionCount, completed, transitionAt, routeChoices, visibility } = request;
    const prefix = storyPrefix(project, request);
    const { referenceId, draft } = request;
    const routeKey = JSON.stringify([targetId, referenceId, Object.entries(routeChoices).sort(([a], [b]) => a.localeCompare(b))]);
    if (this.previousRoute?.project !== project || this.previousRoute.key !== routeKey) {
      this.previousRoute = { project, key: routeKey, value: storyRoute(project, targetId, routeChoices, referenceId) };
    }
    const route = this.previousRoute.value;
    const entryId = route.nodes[0];
    const key = JSON.stringify([workspace.directory, entryId, prefix && [targetId, lineId, prefix.actionCount],
      referenceId && [referenceId, targetId]]);
    const previous = this.book;
    const reusable = previous?.project === project && previous.host === process.host && previous.key === key;
    const session = reusable ? previous.session : await this.prepare(process, workspace, canvasProject(project, request, prefix), entryId, signal);
    try {
      signal.throwIfAborted();
      workspace.assertCurrent();
      const frame = await render({
        route, book: session.book.replaceAll('\\', '/'), actionCount, completed, transitionAt, visibility, draft,
      });
      signal.throwIfAborted();
      workspace.assertCurrent();
      if (!reusable) {
        this.book = { key, host: process.host, project, session };
        await previous?.session.dispose().catch(() => undefined);
      }
      return frame;
    } catch (error) {
      if (!reusable) await session.dispose().catch(() => undefined);
      throw error;
    }
  }

  async dispose() {
    this.videos.clear();
    this.spine.clear();
    const book = this.book;
    this.book = undefined;
    this.previousRoute = undefined;
    await book?.session.dispose();
  }

  private async prepare(process: CanvasProcess, workspace: Workspace, project: Project, entryId: string, signal: AbortSignal) {
    signal.throwIfAborted();
    const id = randomUUID();
    const story = compileGodotStory(project, { entryId, blueprintDebug: false }, id);
    if (story.diagnostics.length) throw new Error(story.diagnostics[0].message);
    const session = await createGodotSession(undefined, undefined, { host: process.host, id });
    try {
      // 上一份剧本仍在显示，保留其素材目录直到 Godot 回传新帧。
      const diagnostics = await session.prepare(this.resources, project, workspace.directory, story, signal,
        undefined, { videos: this.videos, spine: this.spine });
      if (diagnostics.length) throw new Error(diagnostics[0].message);
      return session;
    } catch (error) {
      await session.dispose().catch(() => undefined);
      throw error;
    }
  }
}
