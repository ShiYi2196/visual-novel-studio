import { sceneFlowTransition, type FlowTransition } from '../core/flow-transitions';
import type { BlueprintGraph, BlueprintNode, BlueprintValue, Project } from '../core/model';
import type { StoryEntryTarget, StoryEntryTransition } from '../core/new-game-schema';
import { resolveStoryEntry, storyEntryTarget, storyEntryTransition } from '../core/story-entry';
import type { UiClickStep } from '../core/ui-interaction-stack-schema';
import { uiPageInterface, uiPageNodePageId } from '../core/ui-page-interface';
import { presentedUiPageId } from '../core/ui-pages';
import { uiStoryPlaybackProblems } from '../core/ui-story-playback-target';

type StoryStep = Extract<UiClickStep, { kind: 'playStory' }>;
type Playback = { target: string; mode: 'call' | 'jump'; unified: boolean; dialoguePageId?: string; transition?: FlowTransition };
type Request = { nodeId?: unknown; entry?: StoryEntryTarget; mode?: unknown; dialoguePageId?: unknown; transition?: StoryEntryTransition; unified: boolean };

export function godotPageStory(project: Project, ownerId: string, pageId: string, inputs: Record<string, BlueprintValue>) {
  const playbacks: Playback[] = [];

  function register(request: Request) {
    const { nodeId, entry, mode, dialoguePageId, transition, unified } = request;
    const problem = uiStoryPlaybackProblems(project, request)[0];
    if (problem) throw new Error(problem.message);
    const target = entry ? resolveStoryEntry(project, entry).node?.id : nodeId;
    if (typeof target !== 'string' || (mode !== 'call' && mode !== 'jump')) throw new Error('请选择有效的剧情入口和播放方式');
    const dialogue = typeof dialoguePageId === 'string' ? presentedUiPageId(project, dialoguePageId) : undefined;
    const playback: Playback = { target, mode, unified };
    if (dialogue && dialogue !== presentedUiPageId(project, 'ui:say')) playback.dialoguePageId = dialogue;
    if (transition) playback.transition = sceneFlowTransition(transition);
    return playbacks.push(playback) - 1;
  }

  function click(step: StoryStep) {
    const source = step.target?.base;
    if (source && (source.kind !== 'resource' || source.resource !== 'story' || step.target?.modifiers?.some(item => item.enabled !== false))) {
      throw new Error('进入剧情需要指定章节、小章节、段落或本页传入的剧情位置');
    }
    return register({ ...step, nodeId: source?.id ?? step.nodeId, unified: !!step.entry });
  }

  function blueprint(graph: BlueprintGraph, node: BlueprintNode) {
    if (graph.kind !== 'ui' || graph.uiPageId !== pageId) throw new Error('只能从当前游戏页的事件图进入剧情');
    const { properties } = node;
    const transition = storyEntryTransition(properties);
    if (properties.entryTransition !== undefined && !transition) throw new Error('进入剧情的过渡设置无效');
    const unified = properties.targetKind !== undefined;
    let entry = storyEntryTarget(properties);
    let nodeId = properties.nodeId;
    const link = graph.links.find(item => item.toNodeId === node.id && item.toPinId === 'nodeId');
    if (link) {
      const reader = graph.nodes.find(item => item.id === link.fromNodeId);
      const port = uiPageInterface(project, pageId)?.inputs.find(item => item.id === reader?.properties.parameterId);
      if (!reader || reader.type !== 'getPageInput' || link.fromPinId !== 'value' || port?.dataType !== 'story'
        || uiPageNodePageId(graph, reader) !== pageId || unified && properties.targetKind !== 'passage') {
        throw new Error('剧情位置请连接本页的剧情输入，或直接选择入口');
      }
      nodeId = inputs[port.id];
      entry = undefined;
    } else if (unified && !entry) throw new Error('请选择要进入的章节、小章节或段落');
    return register({ nodeId, entry, mode: properties.mode, dialoguePageId: properties.dialoguePageId, transition, unified });
  }

  return { ownerId, playbacks, click, blueprint };
}

export type GodotPageStory = ReturnType<typeof godotPageStory>;
