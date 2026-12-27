import { blueprintNodeDefaults, blueprintPin, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintNodeValuePins } from './blueprint';
import { availableBlueprintName } from './blueprint-names';
import { componentDefinitionV2 } from './component-v2-contract';
import { gameRuntimeComponentGraphProblem } from './game-runtime';
import { gameRuntimeGraphExecutionProblem } from './game-runtime-dispatch';
import type { GameRuntimeComponent } from './game-runtime-schema';
import { makeId, type BlueprintGraph, type Project } from './model';
import { addParameter, parameterNameProblem, storyParametersId } from './parameter-sets';
import { addProjectGraphs, projectGraphs } from './project-resources';
import { setUiBehaviorDefinition } from './ui-behavior-definition';

export const gameRuntimeBlueprintTemplates = [
  { kind: 'blueprint', id: 'runtime:new-blueprint', name: '新建常驻蓝图', description: '创建带游戏启动入口的蓝图，并挂到当前对象。' },
  { kind: 'timer', id: 'runtime:new-timer', name: '新建常驻计时器', description: '每秒把累计时间写入新的「计时秒数」参数，可直接用于剧情判断。' },
] as const;

type TemplateKind = typeof gameRuntimeBlueprintTemplates[number]['kind'];

function runtimeOwner(project: Project, objectId: string) {
  const object = project.gameRuntime?.objects.find(item => item.id === objectId);
  if (!object) throw new Error('常驻对象已不存在。');
  if (object.components.length >= 32) throw new Error('当前对象的组件数量已达上限。');
  return object;
}

function prepareMount(project: Project, graphId: string, inputs: NonNullable<GameRuntimeComponent['behavior']>['inputs']) {
  const graphs = new Map(projectGraphs(project).map(graph => [graph.id, graph]));
  const graph = graphs.get(graphId);
  if (!graph) throw new Error('组件定义已不存在。');
  const problem = gameRuntimeComponentGraphProblem(graph) ?? gameRuntimeGraphExecutionProblem(graph, graphs);
  if (problem) throw new Error(problem);
  const id = makeId('gamecomponent');
  const event = graph.componentDefinition?.version === 2 ? graph.componentDefinition.events?.[0]?.event : undefined;
  return { id, behavior: { id, graphId, event: event ?? 'show', version: 2, definition: true, inputs } } satisfies GameRuntimeComponent;
}

export function attachGameRuntimeBlueprint(project: Project, objectId: string, graphId: string) {
  const object = runtimeOwner(project, objectId);
  const component = prepareMount(project, graphId, {});
  object.components.push(component);
  return component;
}

export function runtimeParameterField(graph: BlueprintGraph, fieldId: string) {
  const definition = componentDefinitionV2(graph);
  const field = definition?.fields?.[fieldId];
  const capability = definition?.capabilities?.variables?.find(item => item.fieldId === fieldId);
  const pin = graph.exposedInputs.find(input => input.id === fieldId);
  if (!pin || !capability || field?.type !== 'variable' || !field.variableType || field.variableType === 'asset') return;
  if (capability.access !== (field.access ?? 'read')) return;
  return { name: pin.name, kind: field.variableType, access: capability.access };
}

export function addRuntimeFieldParameter(project: Project, graph: BlueprintGraph, fieldId: string) {
  const field = runtimeParameterField(graph, fieldId);
  if (!field) throw new Error('此字段需要声明数值、文字或开关类型和对应的变量权限。');
  const base = field.name.replace(/[\r\n\u0000]/g, ' ').trim().slice(0, 110) || '组件参数';
  let name = base;
  for (let suffix = 2; parameterNameProblem(project, name); suffix++) name = `${base} ${suffix}`;
  const variableId = addParameter(project, storyParametersId, field.kind, { persistent: false, resetWithSettings: false });
  project.variables.find(item => item.id === variableId)!.name = name;
  return { source: 'variable' as const, variableId, access: field.access };
}

export function createGameRuntimeParameter(project: Project, objectId: string, componentId: string, graphId: string, fieldId: string) {
  const owner = project.gameRuntime?.objects.find(object => object.id === objectId);
  const behavior = owner?.components.find(component => component.id === componentId)?.behavior;
  const graph = project.blueprints.find(item => item.id === graphId);
  if (!graph || !behavior || behavior.graphId !== graphId) throw new Error('常驻组件已变化，请重新选择。');
  if (behavior.inputs[fieldId]) throw new Error('此字段已有绑定，请先清除关联。');
  const input = addRuntimeFieldParameter(project, graph, fieldId);
  behavior.inputs[fieldId] = input;
  return input.variableId;
}

function configureTimer(project: Project, graph: BlueprintGraph) {
  const entry = graph.nodes[0];
  graph.description = '按定时间隔把累计秒数写入挂载时选择的作品参数。';
  graph.exposedInputs = [{ ...blueprintPin('seconds', '计时秒数', 'input', 'string'), required: true }];
  graph.componentDefinition = {
    version: 2,
    events: [{ id: 'tick', event: 'timer', entryNodeId: entry.id, intervalSeconds: 1 }],
    fields: { seconds: { type: 'variable', variableType: 'number', access: 'readWrite' } },
    capabilities: { variables: [{ fieldId: 'seconds', access: 'readWrite' }] },
  };
  const write = blueprintNodeDefaults('setComponentVariable', 1);
  write.properties = { fieldId: 'seconds' };
  graph.nodes.push(write);
  for (const node of graph.nodes) synchronizeBlueprintNodeValuePins(project, graph, node);
  const problem = connectBlueprintPins(graph, entry.id, 'exec', write.id, 'exec_in')
    ?? connectBlueprintPins(graph, entry.id, 'elapsed', write.id, 'value');
  if (problem) throw new Error(problem);
  return addRuntimeFieldParameter(project, graph, 'seconds');
}

export function prepareRuntimeBlueprint(project: Project, kind: TemplateKind, scope: '常驻' | '在场') {
  if (project.blueprints.length >= 256) throw new Error('蓝图数量已达上限。');
  const candidate = { ...project, variables: [...project.variables] };
  const graph = createBlueprintGraph('function', availableBlueprintName(project, scope + (kind === 'timer' ? '计时器' : '蓝图')));
  addProjectGraphs(candidate, graph);
  const seconds = kind === 'timer' ? configureTimer(candidate, graph) : undefined;
  setUiBehaviorDefinition(candidate, graph.id, true);
  return { candidate, graph, seconds, install() {
    project.blueprints = candidate.blueprints;
    project.timelinePresets = candidate.timelinePresets;
    if (candidate.contentBrowser !== project.contentBrowser) project.contentBrowser = candidate.contentBrowser;
    project.schemaVersion = candidate.schemaVersion;
    if (seconds) project.variables = candidate.variables;
  } };
}

export function createGameRuntimeBlueprint(project: Project, objectId: string, kind: TemplateKind) {
  const object = runtimeOwner(project, objectId);
  const { candidate, graph, seconds, install } = prepareRuntimeBlueprint(project, kind, '常驻');
  const component = prepareMount(candidate, graph.id, seconds ? { seconds } : {});
  install();
  object.components.push(component);
  return { graph, component, variableId: seconds?.variableId };
}
