import { effectiveScene, type Project, type StageAction, type VariableValue } from './model';
import { matches } from './preview-route';
import { previewSceneTriggerSteps } from './scene-world-preview';
import type { PreviewActionIterator, PreviewUiRequest, PreviewUiResult } from './preview-actions';
import { createStoryCallFlow, type StoryCallFrame } from './story-call-scope';
import { entersStoryScene, hasStorySceneLifecycle, sceneEntryActions } from './story-scene';
import type { StoryEntryTransition } from './new-game-schema';

export type UiStoryPlayRequest = { kind: 'playStory'; nodeId: string; dialoguePageId?: string; mode: 'call' | 'jump'; unified?: boolean; transition?: StoryEntryTransition };
export type UiStoryBeat = { kind: 'storyBeat'; nodeId: string; pageId: string; lineId?: string; speaker?: string; text?: string };

export function* previewStoryPath(project: Project, first: string, page: string, choices: string, host: {
  variables: Record<string, VariableValue>; write: (id: string, value: VariableValue) => boolean;
  actions: (actions: StageAction[]) => PreviewActionIterator;
}, unified = false): Generator<PreviewUiRequest, 'returned' | 'ended', PreviewUiResult> {
  const nodes = new Map(project.nodes.map(node => [node.id, node]));
  if (!nodes.has(first) || !unified && nodes.get(first)?.kind !== 'passage') throw new Error('进入剧情需要选择有效的剧情入口。');
  let current: string | undefined = first, sceneId: string | undefined;
  let stack: StoryCallFrame[] = [];
  const flow = createStoryCallFlow(project);
  const sceneLifecycle = hasStorySceneLifecycle(project);
  for (let count = 0; current && count < 4096; count++) {
    const node = nodes.get(current);
    if (!node) throw new Error('剧情路线引用的段落已不存在。');
    if (node.sceneId !== sceneId && entersStoryScene(node, sceneLifecycle)) {
      if (sceneLifecycle) for (const step of previewSceneTriggerSteps(project, sceneId, node.sceneId)) {
        for (const [id, value] of Object.entries(step.changes)) {
          if (!host.write(id, value)) throw new Error('无法更新场景触发区绑定的故事参数。');
        }
        if (step.actions.length) yield* host.actions(step.actions);
      }
      sceneId = node.sceneId;
      yield* host.actions(sceneEntryActions(effectiveScene(project, sceneId)));
    }
    switch (node.kind) {
      case 'passage':
        for (const line of node.lines) {
          yield* host.actions(line.actions);
          if (!line.silent) yield { kind: 'storyBeat', nodeId: node.id, lineId: line.id, pageId: page, text: line.text, speaker: project.characters.find(character => character.id === line.speakerId)?.name };
          else if (line.playback?.onComplete === 'title') return 'ended';
        }
        current = node.next; break;
      case 'choice': {
        const target = yield { kind: 'storyBeat', nodeId: node.id, pageId: choices, text: node.prompt };
        const choice = node.choices.find(item => `${node.id}:${item.id}` === target && (!item.condition || matches(item.condition, host.variables)));
        if (!choice) throw new Error('剧情选项已失效。');
        current = choice.target; break;
      }
      case 'set':
        if ((!node.when || matches(node.when, host.variables)) && !host.write(node.variableId, node.operation === 'add' ? Number(host.variables[node.variableId]) + Number(node.value) : node.value)) throw new Error('剧情参数写入未通过校验。');
        current = node.next; break;
      case 'condition': current = matches(node.condition, host.variables) ? node.yes : node.no; break;
      case 'jump':
        if (node.sceneTransition) sceneId = undefined;
        current = node.target; break;
      case 'call':
        if (stack.length >= 32) throw new Error('剧情调用超过 32 层。');
        ({ target: current, stack } = flow.enter(node, stack)); continue;
      case 'return':
        if (!stack.length) return 'returned';
        ({ target: current, stack } = flow.leave(stack)); continue;
      case 'start': current = node.next; break;
      case 'end': return unified ? 'returned' : 'ended';
      case 'chapterTitle': if (node.playback?.onComplete === 'title') return 'ended'; current = node.next; break;
      default: throw new Error('这一段包含互动或小游戏，请在实际试玩中继续。');
    }
    ({ target: current, stack } = flow.move(current, stack));
  }
  if (current) throw new Error('剧情预演超过 4096 个节点，已停止。');
  return unified ? 'returned' : 'ended';
}
