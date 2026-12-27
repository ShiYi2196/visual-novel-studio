import { actorInstanceLabel } from './actor-instance-identity';
import { resolveShowTarget } from './character-presets';
import type { Project, StageAction, StoryLine } from './model';
import { isObjectEventAction, type ObjectEventAction } from './object-event-actions';
import { objectActionEventProjectFormat, objectEventInputsProjectFormat, requireProjectFormat } from './project-format';
import { sameProjectValue } from './project-history';
import { addStoryEventBlueprint, resolveStoryEventBlueprint, type StoryEventCall } from './story-event-blueprint';

type ObjectEventSelection = { nodeId: string; lineId: string; index: number; expected: StageAction; expectedSpeakerId?: string };

export function objectEventLabel(project: Project, line: StoryLine, action: ObjectEventAction, index: number) {
  if (action.kind === 'visual') return `显示「${action.name.trim() || '视觉对象'}」`;
  if (action.kind === 'hideVisual') {
    const previous = line.actions.slice(0, index).reverse().find(item => item.kind === 'visual' && item.instanceId === action.instanceId);
    return `隐藏「${previous?.kind === 'visual' && previous.name.trim() || action.instanceId}」`;
  }
  const characterId = action.characterId || line.speakerId;
  const name = project.characters.find(item => item.id === characterId)?.name ?? (characterId ? '角色已缺失' : '当前说话人');
  const verb = { show: '显示', hide: '隐藏', animate: '移动', playActorMotion: '播放动作' }[action.kind];
  return `${verb}「${name}」${action.instanceId ? ' · ' + actorInstanceLabel(action.instanceId) : ''}`;
}

function eventSource(project: Project, request: ObjectEventSelection) {
  const owner = project.nodes.find(node => node.id === request.nodeId);
  const line = owner?.kind === 'passage' && owner.lines.find(item => item.id === request.lineId);
  const action = line && line.actions[request.index];
  if (!line || !action || !isObjectEventAction(action) || !sameProjectValue(action, request.expected)
    || ('expectedSpeakerId' in request && action.kind === 'show' && !action.characterId && line.speakerId !== request.expectedSpeakerId)) {
    throw new Error('对象指令已改变，请重新选择。');
  }
  return { line, action };
}

export function bindObjectEvent(project: Project, request: ObjectEventSelection & StoryEventCall) {
  const { line, action } = eventSource(project, request);
  if (action.kind === 'show' && !resolveShowTarget(project, action, line.speakerId)) throw new Error('请先为角色选择可用的立绘和表情。');
  const label = objectEventLabel(project, line, action, request.index).replace(/[^\p{L}\p{N} _-]/gu, '');
  const name = Array.from(label).slice(0, 40).join('') + '后';
  const values = 'inputs' in request ? request.inputs : request.graphId && request.graphId === action.afterBlueprintId ? action.afterBlueprintInputs : undefined;
  if (request.starter && action.afterBlueprintId) throw new Error('这条指令已有蓝图，请先解除绑定。');
  const prepared = resolveStoryEventBlueprint(project, name, { ...request, inputs: values });
  const { graph, inputs } = prepared;
  if (request.graphId === undefined) addStoryEventBlueprint(project, prepared);
  action.afterBlueprintId = graph.id;
  if (inputs) action.afterBlueprintInputs = inputs;
  else delete action.afterBlueprintInputs;
  requireProjectFormat(project, inputs ? objectEventInputsProjectFormat : objectActionEventProjectFormat);
  return graph.id;
}

export function unbindObjectEvent(project: Project, request: ObjectEventSelection) {
  const { action } = eventSource(project, request);
  delete action.afterBlueprintId;
  delete action.afterBlueprintInputs;
}
