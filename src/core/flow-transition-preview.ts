import { previewActorLook } from './character-appearance';
import { resolveShowTarget } from './character-presets';
import { actorKey } from './actor-instance';
import { interactionObjectRect } from './interaction-objects';
import { interactionPreviewObjects } from './interaction-object-preview';
import { linePlaybackPlan, linePreviewSnapshot, sampleLinePlaybackFrame } from './line-preview';
import { effectiveCharacter, effectiveScene, targets, type Asset, type PassageNode, type Project, type StageAction, type StoryLine, type StoryNode } from './model';
import { stageViewportMapping, type StageViewportMapping } from './stage-viewport';
import { isStaticVisualLeaf, visualTransitionSeconds } from './visual-transitions';

interface TransitionFrame {
  nodeId: string;
  lineId: string;
  sample: ReturnType<typeof sampleLinePlaybackFrame>;
}

export type FlowTransitionPreview =
  | { kind: 'reference'; before: TransitionFrame; after: TransitionFrame; assets: Asset[] }
  | { kind: 'sample'; reason: string };

const indirect = '仅支持直接相连的两个对白段落。';
const uncertain = '前文有分支、回路或断点，无法确定沿用的画面。';
const complex = '涉及独立演出、蓝图或复杂舞台动作，请试玩查看。';
const tooLarge = '前文或舞台内容较多，已跳过参考帧计算。';
const invisible = '至少一端没有可见的背景、角色或图片道具。';
const missing = '参考帧所需的图片缺失或不是静态图片。';

function simpleAction(project: Project, action: StageAction, speakerId?: string): boolean {
  if ('afterBlueprintId' in action && action.afterBlueprintId) return false;
  if ('transition' in action && action.wait === false && action.transition !== 'none' && action.duration !== 0) return false;
  switch (action.kind) {
    case 'background': case 'pause': case 'music': case 'musicVolume':
    case 'stopMusic': case 'sound': case 'audioClip': case 'unlock':
      return true;
    case 'hideVisual':
      return !visualTransitionSeconds(action.exitTransition);
    case 'camera':
      return action.wait || !action.duration && !action.curves;
    case 'show': case 'hide': {
      const character = effectiveCharacter(project, action.characterId || speakerId || '');
      if (!character || character.blueprintId || action.actorMotion || character.defaultActorMotions?.exit) return false;
      if (action.kind === 'hide') return true;
      if (action.wait === false && (action.actorTransitions || character.actorTransitions || action.lifetime === 'line')) return false;
      return !(action.actorExitMotion || character.defaultActorMotions?.enter || action.moveOffsets || action.afterOffsets)
        && !!resolveShowTarget(project, action, speakerId);
    }
    case 'visual':
      return action.content === 'image' && !!action.persistent && isStaticVisualLeaf(action) && !visualTransitionSeconds(action.visualTransitions?.replace)
        && !action.maskAssetId && !action.compositionId && !action.children?.length && !action.parameters?.length && !action.parameterValues
        && !action.variableModes && !action.variableFields?.length && !action.chapterPresentation;
    default:
      return false;
  }
}

function linearPrefix(project: Project, source: PassageNode, target: PassageNode): StoryNode[] | string {
  const nodes = new Map(project.nodes.map(node => [node.id, node]));
  if (nodes.size !== project.nodes.length) return uncertain;
  const visited = new Set<string>();
  const path: StoryNode[] = [];
  let current = nodes.get(project.entryId);
  while (current && current !== target) {
    if (visited.has(current.id) || current.kind !== 'passage' && !(current.kind === 'start' && !path.length)) return uncertain;
    if (path.length >= 128) return tooLarge;
    visited.add(current.id);
    path.push(current);
    if (current === source) break;
    current = current.next ? nodes.get(current.next) : undefined;
  }
  if (current !== source) return uncertain;
  visited.add(target.id);
  for (const node of project.nodes) {
    if (node !== target && visited.has(node.id)) continue;
    if (node.kind === 'passage' ? node.next && visited.has(node.next) : targets(node).some(exit => exit.target && visited.has(exit.target))) return uncertain;
  }
  path.push({ ...target, lines: target.lines.slice(0, 1) });
  return path;
}

function stageProblem(project: Project, path: StoryNode[]): string | undefined {
  let lineCount = 0, actionCount = 0;
  let previousScene: string | undefined;
  for (const node of path) {
    if (node.kind !== 'passage') continue;
    if (!node.lines.length) return indirect;
    lineCount += node.lines.length;
    if (lineCount > 256) return tooLarge;
    const scene = effectiveScene(project, node.sceneId);
    if (!scene || scene.blueprintId) return complex;
    for (const line of node.lines) {
      if (line.silent) return complex;
      const entry = previousScene !== scene.id ? scene.entryActions ?? [] : [];
      previousScene = scene.id;
      const length = entry.length + line.actions.length;
      actionCount += length;
      if (length > 32 || actionCount > 192) return tooLarge;
      if (![...entry, ...line.actions].every(action => simpleAction(project, action, line.speakerId))) return complex;
    }
  }
}

function hasVisibleLayer(project: Project, { viewport, content }: StageViewportMapping, state: TransitionFrame['sample']['state']) {
  const visible = (rect: ReturnType<typeof interactionObjectRect>) => rect
    && Math.max(0, viewport.x, content.x + rect.x * content.width) < Math.min(project.width, viewport.x + viewport.width, content.x + (rect.x + rect.width) * content.width)
    && Math.max(0, viewport.y, content.y + rect.y * content.height) < Math.min(project.height, viewport.y + viewport.height, content.y + (rect.y + rect.height) * content.height);
  if (state.backgroundId && visible(interactionObjectRect(project, { x: 0, y: 0, scale: 1, rotation: 0 },
    { x: 0, y: 0, width: project.width, height: project.height }, state.camera))) return true;
  return interactionPreviewObjects(project, state).some(({ rect, target }) => {
    if (!visible(rect)) return false;
    if (target.kind === 'visual') return true;
    const actor = state.actors.get(actorKey(target));
    return actor && !/^#[\da-f]{6}00$/i.test(previewActorLook(actor, state.lineActorAppearance).tint ?? '');
  });
}

function referenceFrame(project: Project, mapping: StageViewportMapping, nodeId: string, line: StoryLine, end: boolean): TransitionFrame | string {
  const snapshot = linePreviewSnapshot(project, { nodeId, lineId: line.id });
  if (snapshot.line !== line || snapshot.routeNote || snapshot.routeDecisions.length) return uncertain;
  if (snapshot.context.incomplete) return complex;
  const plan = linePlaybackPlan(snapshot.before, snapshot.actions, project);
  const time = end ? Math.max(plan.until, plan.dialogueAt) : plan.dialogueAt;
  if (!Number.isFinite(time) || plan.dialogueDeferred || plan.storyExitAt !== undefined) return complex;
  const sample = sampleLinePlaybackFrame(snapshot.before, plan, time);
  const { state } = sample;
  if (sample.transition || state.cameraMotion || state.motions.size || state.actorBlends?.size || state.motionCues?.length
    || sample.visuals.some(frame => frame.blend || frame.object.content !== 'image')) return complex;
  if (state.actors.size + state.visuals.size > 24) return tooLarge;
  if (!hasVisibleLayer(project, mapping, state)) return invisible;
  return { nodeId, lineId: line.id, sample };
}

export function flowTransitionPreview(project: Project, sourceId: string, port: string): FlowTransitionPreview {
  const source = project.nodes.find(node => node.id === sourceId);
  if (source?.kind !== 'passage' || port !== 'next') return { kind: 'sample', reason: indirect };
  if (!source.next) return { kind: 'sample', reason: '尚未连接下一段。' };
  const target = project.nodes.find(node => node.id === source.next);
  if (!target) return { kind: 'sample', reason: '连接的目标已不存在。' };
  if (target.kind !== 'passage') return { kind: 'sample', reason: indirect };
  const last = source.lines.at(-1), first = target.lines[0];
  if (!last || !first) return { kind: 'sample', reason: '段落中没有可供参考的对白。' };
  try {
    const path = linearPrefix(project, source, target);
    if (typeof path === 'string') return { kind: 'sample', reason: path };
    const problem = stageProblem(project, path);
    if (problem) return { kind: 'sample', reason: problem };
    const scope = { ...project, nodes: path };
    const mapping = stageViewportMapping(project);
    const before = referenceFrame(scope, mapping, source.id, last, true);
    if (typeof before === 'string') return { kind: 'sample', reason: before };
    const after = referenceFrame(scope, mapping, target.id, first, false);
    if (typeof after === 'string') return { kind: 'sample', reason: after };
    const ids = new Set<string | undefined>();
    for (const { sample: { state } } of [before, after]) {
      if (state.backgroundId) ids.add(state.backgroundId);
      for (const actor of state.actors.values()) {
        const look = previewActorLook(actor, state.lineActorAppearance);
        ids.add(effectiveCharacter(project, actor.characterId)?.expressions.find(item => item.id === look.expressionId)?.assetId);
      }
      for (const visual of state.visuals.values()) ids.add(visual.object.assetId);
    }
    const assets = project.assets.filter(asset => ids.has(asset.id));
    if (ids.has(undefined) || assets.length !== ids.size || new Set(assets.map(asset => asset.id)).size !== ids.size
      || assets.some(asset => asset.kind !== 'image' || !/\.(?:png|jpe?g|webp|avif|bmp)$/i.test(asset.path))) {
      return { kind: 'sample', reason: missing };
    }
    return { kind: 'reference', before, after, assets };
  } catch {
    return { kind: 'sample', reason: '无法还原这次衔接的画面，请检查演出设置。' };
  }
}
