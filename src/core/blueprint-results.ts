import { findFlowStep } from './game-flow-graph';
import type { BlueprintGraph, BlueprintPin, Project, StageAction } from './model';
import { addStoryParameter, parameterSets, storyParametersId } from './parameter-sets';
import { requireProjectFormat, startupBlueprintOutputsProjectFormat, storyBlueprintOutputsProjectFormat } from './project-format';
import { sameProjectValue } from './project-history';
import { projectGraphs } from './project-resources';

export function isStoryResult(pin: BlueprintPin): pin is BlueprintPin & { dataType: 'number' | 'boolean' | 'string' } {
  return pin.dataType === 'number' || pin.dataType === 'boolean' || pin.dataType === 'string';
}

export function storyResultParameters(project: Project) {
  const groups = new Set(parameterSets(project).filter(set => set.kind === 'story').map(set => set.id));
  return project.variables.filter(variable => !variable.source && variable.type !== 'asset' && groups.has(variable.parameterSetId ?? storyParametersId));
}

export function blueprintOutputProblem(project: Project, graph: BlueprintGraph, outputs?: Record<string, string>) {
  if (!outputs || !Object.keys(outputs).length) return;
  const parameters = new Map(storyResultParameters(project).map(variable => [variable.id, variable]));
  const targets = new Set<string>();
  for (const [outputId, variableId] of Object.entries(outputs)) {
    const pin = graph.exposedOutputs.find(item => item.id === outputId);
    if (!pin) return '蓝图「' + graph.name + '」已没有输出「' + outputId + '」，请解除接收。';
    if (!isStoryResult(pin)) return '无法接收输出「' + pin.name + '」，仅支持数值、开关和文字。';
    const variable = parameters.get(variableId);
    if (!variable) return '请为输出「' + pin.name + '」重新选择可写的故事参数，或取消接收。';
    if (pin.dataType !== variable.type) return '输出「' + pin.name + '」与故事参数「' + variable.name + '」类型不同，请重新选择。';
    if (targets.has(variableId)) return '同一步骤的多个输出不能同时写入故事参数「' + variable.name + '」。';
    targets.add(variableId);
  }
}

function newResultParameter(project: Project, pin: BlueprintPin) {
  if (!isStoryResult(pin)) throw new Error('仅支持接收数值、开关和文字。');
  const candidate = { ...project, variables: [...project.variables] };
  const id = addStoryParameter(candidate, pin.name, pin.dataType);
  return candidate.variables.find(item => item.id === id)!;
}

type ResultSelection = { graphId: string; outputId: string; expectedType?: BlueprintPin['dataType']; previousId?: string };
export type StoryCallSelection = { nodeId: string; lineId: string; index: number; expected: Extract<StageAction, { kind: 'blueprint' }> };

export function setStartupBlueprintOutput(project: Project, target: ResultSelection & { nodeId: string }, receiver: string | undefined) {
  const step = findFlowStep(project, target.nodeId)?.step;
  if (step?.kind !== 'blueprint' || step.graphId !== target.graphId) throw new Error('流程节点已变化，请重新选择接收参数。');
  const id = setResult(project, step, target, receiver);
  if (id) requireProjectFormat(project, startupBlueprintOutputsProjectFormat);
  return id;
}

export function setStoryBlueprintOutput(project: Project, target: ResultSelection & StoryCallSelection, receiver: string | undefined) {
  const node = project.nodes.find(item => item.id === target.nodeId);
  const action = node?.kind === 'passage' ? node.lines.find(item => item.id === target.lineId)?.actions[target.index] : undefined;
  if (action?.kind !== 'blueprint' || action.blueprintId !== target.graphId || !sameProjectValue(action, target.expected)) {
    throw new Error('这条蓝图指令已变化，请重新选择接收参数。');
  }
  const id = setResult(project, action, target, receiver);
  if (id) requireProjectFormat(project, storyBlueprintOutputsProjectFormat);
  return id;
}

function setResult(project: Project, call: { outputs?: Record<string, string> }, target: ResultSelection, receiver?: string) {
  const graph = projectGraphs(project).find(item => item.id === target.graphId);
  const pin = graph?.exposedOutputs.find(item => item.id === target.outputId);
  const outputs = { ...call.outputs };
  const previous = Object.hasOwn(outputs, target.outputId) ? outputs[target.outputId] : undefined;
  if (previous !== target.previousId || pin?.dataType !== target.expectedType) {
    throw new Error('蓝图输出已变化，请重新选择接收参数。');
  }
  delete outputs[target.outputId];
  if (receiver === undefined) {
    if (Object.keys(outputs).length) call.outputs = outputs;
    else delete call.outputs;
    return;
  }
  if (!graph || graph.uiPageId || graph.native || !pin) throw new Error('蓝图输出已不可用，请重新选择蓝图。');
  const created = receiver === '__create__' ? newResultParameter(project, pin) : undefined;
  const variableId = created?.id ?? receiver;
  const candidate = created ? { ...project, variables: [...project.variables, created] } : project;
  const problem = blueprintOutputProblem(candidate, graph, { [pin.id]: variableId });
  if (problem) throw new Error(problem);
  if (Object.values(outputs).includes(variableId)) throw new Error('同一步骤的多个输出不能写入同一个故事参数。');
  if (created) project.variables.push(created);
  call.outputs = { ...outputs, [pin.id]: variableId };
  return variableId;
}
