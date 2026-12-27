import type { GameFlowStep } from './game-flow-schema';
import type { BlueprintGraph, BlueprintValue, Project, StageAction } from './model';
import { isStoryResult, storyResultParameters } from './blueprint-results';
import { blueprintInputBindingsProjectFormat, requireProjectFormat } from './project-format';
import { projectGraphs } from './project-resources';

type BlueprintCall = Extract<StageAction | GameFlowStep, { kind: 'blueprint' }>;

export const boundInputsMessage = '本句正在用故事参数传入蓝图。请先改用固定值或默认值，再封装演出或保存为效果。';

export function hasBoundBlueprintInputs(action: StageAction) {
  return action.kind === 'blueprint' && !!action.inputBindings && Object.keys(action.inputBindings).length > 0;
}

export function blueprintInputBindingProblem(project: Project, graph: BlueprintGraph, inputs?: Record<string, BlueprintValue>, inputBindings?: Record<string, string>) {
  if (!inputBindings || !Object.keys(inputBindings).length) return;
  if (graph.native || graph.uiPageId) return '请在普通蓝图调用中绑定故事参数。';
  const sources = new Map(storyResultParameters(project).map(variable => [variable.id, variable]));
  for (const [pinId, variableId] of Object.entries(inputBindings)) {
    const pin = graph.exposedInputs.find(item => item.id === pinId);
    if (!pin) return '蓝图「' + graph.name + '」已没有输入「' + pinId + '」，请解除绑定。';
    if (!isStoryResult(pin)) return '输入「' + pin.name + '」不支持故事参数，仅支持数值、开关和文字。';
    if (inputs && Object.hasOwn(inputs, pinId)) return '输入「' + pin.name + '」不能同时使用固定值和故事参数。';
    const variable = sources.get(variableId);
    if (!variable) return '输入「' + pin.name + '」的故事参数已不可用，请重新选择或解除绑定。';
    if (variable.type !== pin.dataType) return '输入「' + pin.name + '」与故事参数「' + variable.name + '」类型不同，请重新选择。';
  }
}

export function setBlueprintInputSource(project: Project, call: BlueprintCall, pinId: string, variableId?: string) {
  const bindings = { ...call.inputBindings };
  if (variableId === undefined) {
    delete bindings[pinId];
    if (Object.keys(bindings).length) call.inputBindings = bindings;
    else delete call.inputBindings;
    return;
  }
  const graphId = 'blueprintId' in call ? call.blueprintId : call.graphId;
  const graph = projectGraphs(project).find(item => item.id === graphId);
  if (!graph) throw new Error('蓝图已不存在，请重新选择蓝图。');
  const problem = blueprintInputBindingProblem(project, graph, undefined, { [pinId]: variableId });
  if (problem) throw new Error(problem);
  if (call.inputs && Object.hasOwn(call.inputs, pinId)) {
    delete call.inputs[pinId];
    if (!Object.keys(call.inputs).length) delete call.inputs;
  }
  call.inputBindings = { ...bindings, [pinId]: variableId };
  requireProjectFormat(project, blueprintInputBindingsProjectFormat);
}
