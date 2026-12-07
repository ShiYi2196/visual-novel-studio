import { parameterSuits } from './game-data';
import { variableAssetKind, variableValueType, type LineCueAction, type Project, type StageAction, type VariableValue } from './model';

export type LineStoryCue = Extract<LineCueAction, { kind: 'storyCue' }>;
type SetCommand = Extract<LineStoryCue['command'], { operation: 'set' }>;

export function createLineStoryCue(project: Project, operation: LineStoryCue['command']['operation']): LineStoryCue | undefined {
  if (operation === 'route') {
    const target = project.nodes.find(node => node.kind === 'choice' || node.kind === 'minigame' || node.kind === 'interaction' || node.kind === 'condition') ?? project.nodes.find(node => node.kind !== 'start');
    return target && { kind: 'storyCue', command: { operation, targetId: target.id } };
  }
  const variable = project.variables.find(candidate => parameterSuits(candidate, 'write'));
  return variable && { kind: 'storyCue', command: { operation, variableId: variable.id, mode: 'set', value: variable.initial } };
}

export function lineStoryCueProblem(project: Project, { command }: LineStoryCue): string | undefined {
  if (command.operation === 'route') return project.nodes.some(node => node.id === command.targetId) ? undefined : `转入剧情的目标节点不存在：${command.targetId}`;
  const variable = project.variables.find(candidate => candidate.id === command.variableId);
  if (!variable) return `指令触发点的作品参数不存在：${command.variableId}`;
  if (!parameterSuits(variable, 'write')) return `“${variable.name}”是只读参数，不能由指令触发点修改。`;
  if (command.mode !== 'set' && variable.type !== 'number') return `“${variable.name}”不是数值参数，不能增加或减少。`;
  if (typeof command.value !== variableValueType(variable) || typeof command.value === 'number' && !Number.isFinite(command.value)) return `“${variable.name}”的指令参数值类型不匹配。`;
  const kind = variableAssetKind(variable);
  if (kind && command.value !== '' && !project.assets.some(asset => asset.id === command.value && asset.kind === kind)) return `“${variable.name}”的素材不存在或类型不匹配。`;
}

export function previewLineParameter(command: SetCommand, current: VariableValue): VariableValue {
  if (command.mode === 'set') return command.value;
  if (typeof current !== 'number' || typeof command.value !== 'number') return current;
  return command.mode === 'add' ? current + command.value : current - command.value;
}

export function sampleLineStoryCues(project: Project, steps: readonly { at: number; action: StageAction }[], milliseconds: number, initial: Readonly<Record<string, VariableValue>>) {
  const variables = { ...initial };
  for (const { at, action } of steps) {
    if (at > milliseconds) break;
    if (action.kind !== 'storyCue' || lineStoryCueProblem(project, action)) continue;
    const { command } = action;
    if (command.operation === 'route') return { variables, targetId: command.targetId, routeAt: at };
    variables[command.variableId] = previewLineParameter(command, variables[command.variableId]);
  }
  return { variables, targetId: undefined, routeAt: undefined };
}
