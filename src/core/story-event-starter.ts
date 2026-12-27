import { blueprintNodeDefaults, blueprintPin, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintNodeValuePins } from './blueprint';
import { availableBlueprintName } from './blueprint-names';
import { makeId, type BlueprintNode, type Project, type Variable } from './model';
import { addParameter, parameterNameProblem, parameterSets, storyParametersId } from './parameter-sets';

export type StoryEventStarter = { name: string; variableId?: string } & (
  { kind: 'flag'; value: boolean } | { kind: 'counter'; value: number }
);

export function storyEventParameters(project: Project, kind: StoryEventStarter['kind']) {
  const type = kind === 'flag' ? 'boolean' : 'number';
  const groups = new Set(parameterSets(project).filter(group => group.kind === 'story').map(group => group.id));
  return project.variables.filter(variable => variable.type === type && !variable.source && !variable.persistent
    && groups.has(variable.parameterSetId ?? storyParametersId));
}

export function storyEventStarterProblem(project: Project, starter: StoryEventStarter) {
  if (starter.kind === 'flag' ? typeof starter.value !== 'boolean' : starter.kind !== 'counter' || !Number.isFinite(starter.value)) {
    return '请填写有效的开关或增减数值。';
  }
  if (starter.variableId === undefined) return parameterNameProblem(project, starter.name);
  const matches = project.variables.filter(item => item.id === starter.variableId);
  if (matches.length !== 1 || matches[0].name !== starter.name || !storyEventParameters(project, starter.kind).includes(matches[0])) {
    return '故事参数已改变，请重新选择。';
  }
}

export function prepareStoryEventStarter(project: Project, starter: StoryEventStarter) {
  const problem = storyEventStarterProblem(project, starter);
  if (problem) throw new Error(problem);
  const flag = starter.kind === 'flag';
  const type = flag ? 'boolean' : 'number';
  const scope = { ...project, variables: [...project.variables] };
  const variableId = starter.variableId ?? addParameter(scope, storyParametersId, type, { persistent: false, resetWithSettings: false });
  const variable: Variable | undefined = starter.variableId === undefined ? scope.variables.at(-1) : undefined;
  if (variable) variable.name = starter.name.trim();
  const subject = Array.from(starter.name.replace(/[^\p{L}\p{N} _-]/gu, '').trim()).slice(0, 48).join('') || (flag ? '开关' : '数值');
  const graph = createBlueprintGraph('function', availableBlueprintName(project, (flag ? '记录' : '累计') + subject));
  const pin = blueprintPin(makeId('input'), flag ? '设为' : '本次增量', 'input', type, starter.value);
  graph.exposedInputs.push(pin);
  const node = (kind: 'getInput' | 'getVariable' | 'math' | 'setVariable', left: number, top: number, properties: BlueprintNode['properties']) => {
    const item = blueprintNodeDefaults(kind);
    Object.assign(item, { x: left, y: top, properties: { ...item.properties, ...properties } });
    graph.nodes.push(item);
    synchronizeBlueprintNodeValuePins(scope, graph, item);
    return item;
  };
  const link = (from: BlueprintNode, output: string, target: BlueprintNode, input: string) => {
    const error = connectBlueprintPins(graph, from.id, output, target.id, input);
    if (error) throw new Error(error);
  };
  const state = { scope: 'project', variableId };
  const write = node('setVariable', flag ? 510 : 940, 80, { ...state, value: flag ? false : 0 });
  link(graph.nodes[0], 'exec', write, 'exec_in');
  const input = node('getInput', 80, flag ? 310 : 580, { inputId: pin.id });
  if (flag) link(input, 'value', write, 'value');
  else {
    const current = node('getVariable', 80, 300, state);
    const sum = node('math', 510, 340, { operation: 'add' });
    link(current, 'value', sum, 'a');
    link(input, 'value', sum, 'b');
    link(sum, 'result', write, 'value');
  }
  return { graph, variable, inputs: undefined };
}
