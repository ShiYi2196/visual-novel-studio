import { blueprintTypeNames, createBlueprintGraph } from './blueprint';
import { blueprintAssetInputFilters } from './blueprint-assets';
import { blueprintCapabilityNames, blueprintCapabilitySummary } from './blueprint-capabilities';
import { validBlueprintInput } from './blueprint-input';
import { availableBlueprintName } from './blueprint-names';
import type { BlueprintGraph, BlueprintPin, BlueprintValue, Project, Variable } from './model';
import { sameProjectValue } from './project-history';
import { cloneData, projectReadSnapshot } from './project-mutation';
import { addProjectGraphs, projectGraphs } from './project-resources';
import { prepareStoryEventStarter, type StoryEventStarter } from './story-event-starter';

export function objectEventBlueprintCandidate(graph: BlueprintGraph) {
  return ['function', 'effect', 'macro'].includes(graph.kind)
    && !graph.native && !graph.script && !graph.componentDefinition && !graph.actionModule && !graph.uiPageId && !graph.uiInstanceId
    && graph.performanceKind !== 'dialogue' && graph.playback?.onComplete !== 'title'
    && !graph.requiredCapabilities?.some(capability => capability !== 'stage')
    && !graph.exposedInputs.some(pin => ['exec', 'uiObject', 'list'].includes(pin.dataType))
    && graph.nodes.some(node => node.type === 'event');
}

export function storyEventBlueprintCandidate(graph: BlueprintGraph) {
  return objectEventBlueprintCandidate(graph) && !graph.exposedInputs.some(pin => pin.required && (pin.defaultValue === undefined || pin.defaultValue === ''));
}

export function storyBlueprintLiteralProblem(project: Project, graph: BlueprintGraph, inputs?: Record<string, BlueprintValue>) {
  if (Object.keys(inputs ?? {}).some(id => !graph.exposedInputs.some(pin => pin.id === id))) return '蓝图已移除部分参数，请恢复默认后重新填写。';
  for (const pin of graph.exposedInputs) {
    const value = inputs && Object.hasOwn(inputs, pin.id) ? inputs[pin.id] : pin.defaultValue;
    if (pin.required && (value === undefined || value === '')) return `请填写蓝图「${graph.name}」的必填参数「${pin.name}」。`;
    if (!validBlueprintInput(project, pin, value)) return `蓝图「${graph.name}」的「${pin.name}」需要有效的${blueprintTypeNames[pin.dataType]}。`;
    if (pin.dataType === 'asset' && value) {
      const asset = project.assets.find(item => item.id === value);
      if (blueprintAssetInputFilters(project, graph, pin).some(filter => filter.kind !== 'all' && filter.kind !== asset?.kind)) return `「${pin.name}」的素材类型与蓝图中使用它的节点不符。`;
    }
  }
}

export function storyEventBlueprintProblem(project: Project, graph: BlueprintGraph, inputs?: Record<string, BlueprintValue>) {
  if (!objectEventBlueprintCandidate(graph)) return '请选择可独立执行、支持在剧情中填写参数的蓝图。';
  const issue = storyBlueprintLiteralProblem(project, graph, inputs);
  if (issue) return issue;
  const { required, incomplete } = blueprintCapabilitySummary(project, graph, inputs);
  const missing = required.filter(capability => capability !== 'stage');
  if (missing.length) return `这张蓝图依赖${missing.map(capability => blueprintCapabilityNames[capability]).join('、')}，无法在剧情事件中独立执行。`;
  if (incomplete) return '无法确认这张蓝图能独立执行，请检查它调用的其他蓝图。';
}

export type StoryEventCall = { graphId?: string; inputs?: Record<string, BlueprintValue>; expectedPins?: BlueprintPin[]; starter?: StoryEventStarter };

type PreparedStoryEvent = { graph: BlueprintGraph; inputs?: Record<string, BlueprintValue>; variable?: Variable };

export function resolveStoryEventBlueprint(project: Project, name: string, request: StoryEventCall): PreparedStoryEvent {
  const snapshot = projectReadSnapshot(project);
  const graphs = projectGraphs(snapshot);
  const { graphId, expectedPins, starter } = request;
  if (starter && (graphId !== undefined || expectedPins || Object.keys(request.inputs ?? {}).length)) throw new Error('从示例创建时请勿同时指定已有蓝图或调用参数。');
  const inputs = request.inputs && Object.keys(request.inputs).length ? cloneData(request.inputs) : undefined;
  if (graphId === undefined) {
    if (inputs && Object.keys(inputs).length) throw new Error('请先选择有公开参数的蓝图。');
    if (graphs.length >= 256) throw new Error('蓝图和时间轴预设已达 256 个，请选用已有蓝图。');
    if (starter) return prepareStoryEventStarter(snapshot, starter);
    return { graph: createBlueprintGraph('function', availableBlueprintName(snapshot, name)), inputs };
  }
  const matches = graphs.filter(graph => graph.id === graphId);
  if (matches.length !== 1) throw new Error('找不到唯一的可独立执行的蓝图，请重新选择。');
  if (expectedPins && !sameProjectValue(matches[0].exposedInputs, expectedPins)) throw new Error('蓝图参数已改变，请重新检查本次设置。');
  const problem = storyEventBlueprintProblem(snapshot, matches[0], inputs);
  if (problem) throw new Error(problem);
  return { graph: matches[0], inputs };
}

export function addStoryEventBlueprint(project: Project, prepared: PreparedStoryEvent) {
  if (prepared.variable) project.variables.push(prepared.variable);
  addProjectGraphs(project, prepared.graph);
}
