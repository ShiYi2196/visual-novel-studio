import { actionTiming } from '../core/performance-timing';
import { holdsLineCursor } from '../core/line-performance';
import type { compileGodotStory } from './godot-story';

export type GodotLineTimingStep = { index: number; duration: number; wait: boolean };

type Book = ReturnType<typeof compileGodotStory>['book'];
type StoryNode = NonNullable<Book['nodes'][string]>;
type StoryLine = NonNullable<StoryNode['lines']>[number];
type Timeline = Extract<StoryLine['actions'][number], { kind: 'linePerformance' }>;
type PreparedAssets = ReadonlyMap<string, { video?: { duration: number } }>;
type CueAction = { kind: string; content?: string; loop?: boolean; persistent?: boolean };

export function isTimedLineVideo(action: CueAction): action is CueAction & { kind: 'visual'; content: 'video' } {
  return action.kind === 'visual' && action.content === 'video' && !action.loop && !action.persistent;
}

function resolveTimeline(timeline: Timeline, assets: PreparedAssets): Timeline {
  const { timingPlan, ...resolved } = timeline;
  if (!timingPlan) return timeline;
  const cues: Timeline['cues'] = [];
  let hold = 0;
  for (const group of timingPlan.groups) {
    let at = group.at;
    if (timingPlan.waitForEnd) hold = Math.max(hold, at);
    for (const step of group.steps) {
      const { action } = timeline.cues[step.index];
      let seconds = step.duration;
      if (isTimedLineVideo(action)) {
        const sourceDuration = assets.get(action.assetId ?? '')?.video?.duration;
        if (sourceDuration === undefined) throw new Error(`视频「${action.name}」缺少准备好的媒体时长。`);
        seconds = actionTiming({ ...action, sourceDuration }).duration;
      }
      cues.push({ at, action });
      if (holdsLineCursor(timingPlan.waitForEnd, action.kind, step.wait)) hold = Math.max(hold, at + seconds);
      if (step.wait) at += seconds;
    }
  }
  cues.sort((left, right) => left.at - right.at);
  return { ...resolved, cues, hold };
}

export function resolveGodotLineTiming(book: Book, assets: PreparedAssets): Book {
  let nodes: Book['nodes'] | undefined;
  for (const [nodeId, node] of Object.entries(book.nodes)) {
    if (!node?.lines) continue;
    let lines: typeof node.lines | undefined;
    for (const [index, line] of node.lines.entries()) {
      if (!line.actions.some(action => action.kind === 'linePerformance' && action.timingPlan)) continue;
      const actions = line.actions.map(action => action.kind === 'linePerformance' ? resolveTimeline(action, assets) : action);
      lines ??= [...node.lines];
      lines[index] = { ...line, actions };
    }
    if (lines) {
      nodes ??= { ...book.nodes };
      nodes[nodeId] = { ...node, lines };
    }
  }
  return nodes ? { ...book, nodes } : book;
}
