import { blueprintInputValue, blueprintPin, blueprintPinsCompatible, connectBlueprintPins } from './blueprint';
import { applyBlueprintInterfaceChange, supportsBlueprintParameterPromotion } from './blueprint-interface';
import { createBlueprintInputReader, placeInputReader, type InputReaderMeasurements } from './blueprint-input-reader';
import { blueprintMemberNameProblem } from './blueprint-names';
import { blueprintStateVariable } from './blueprint-state';
import { numericNodeDefinition } from './blueprints/numeric-registry';
import { stageNodeDefinition, validStageScalar } from './blueprints/stage-registry';
import { valueNodeDefinition, valuePinContractType } from './blueprints/value-registry';
import { blueprintGraphSchema, makeId, maxBlueprintInputs, type BlueprintGraph, type BlueprintLink, type BlueprintNode, type BlueprintPin, type Project } from './model';
import { sameProjectValue } from './project-history';
import { isTimelineResource, projectGraphs } from './project-resources';
import { argumentIndex } from './text-arguments';

export interface BlueprintInputSource {
  projectId: string;
  graphId: string;
  graphKind: BlueprintGraph['kind'];
  nodeId: string;
  nodeType: BlueprintNode['type'];
  pinId: string;
  pinType: BlueprintPin['dataType'];
  label: string;
  dataType: 'number' | 'boolean' | 'string';
  value: number | boolean | string;
  binding?: string;
  outgoing?: BlueprintLink[];
}

export function promotedInputNameProblem(graph: BlueprintGraph, name: string) {
  const problem = blueprintMemberNameProblem(name, graph.exposedInputs);
  if (problem) return problem;
  if (/[，,；;=＝:：【】"'\[\]{}#]|\/[/\*]/.test(name)) return '请去掉名称中的分隔符、引号、括号或注释符号，以便在剧本里填写参数。';
  if (argumentIndex(graph.exposedInputs, name.trim()) >= 0) return '此名称和已有输入在剧本中无法区分，请换一个名称。';
}

function ordinaryInput(project: Project, graph: BlueprintGraph, node: BlueprintNode, pin: BlueprintPin) {
  const calculation = valueNodeDefinition(node.type);
  if (calculation) {
    const expected = calculation.pins.find(item => item.id === pin.id && item.direction === 'input');
    return !!expected && (valuePinContractType(node.type, expected) ?? pin.dataType) === pin.dataType;
  }
  const stage = stageNodeDefinition(node.type)?.inputs.find(item => item.id === pin.id);
  if (stage) return stage.dataType !== 'asset' && stage.dataType === pin.dataType && validStageScalar(stage, blueprintInputValue(node, pin.id));
  switch (node.type) {
    case 'branch': return pin.id === 'condition' && pin.dataType === 'boolean';
    case 'delay': return pin.id === 'seconds' && pin.dataType === 'number';
    case 'random': return ['min', 'max'].includes(pin.id) && pin.dataType === 'number';
    case 'forLoop': return ['first_index', 'last_index'].includes(pin.id) && pin.dataType === 'number';
    case 'setVariable': return pin.id === 'value' && blueprintStateVariable(project, graph, node)?.type === pin.dataType;
    case 'setOutput': return pin.id === 'value' && graph.exposedOutputs.some(output => output.id === node.properties.outputId && output.dataType === pin.dataType);
    case 'callMacro': case 'callFunction': {
      const called = projectGraphs(project).find(item => item.id === node.properties.graphId);
      return called && called.id !== graph.id && !called.componentDefinition && !called.native && !called.script && !isTimelineResource(called)
        && called.exposedInputs.some(input => `arg_${input.id}` === pin.id && input.dataType === pin.dataType && sameProjectValue(input.defaultValue, pin.defaultValue));
    }
    default: return false;
  }
}

function literalConnectionsValid(graph: BlueprintGraph, node: BlueprintNode, dataType: BlueprintInputSource['dataType']) {
  if (node.pins.length !== 1 || node.properties.assetKind !== undefined || graph.links.some(link => link.toNodeId === node.id)) return false;
  const nodes = new Map(graph.nodes.map(item => [item.id, item]));
  return graph.links.every(link => {
    if (link.fromNodeId !== node.id) return true;
    const destination = nodes.get(link.toNodeId)?.pins.find(pin => pin.id === link.toPinId);
    return link.fromPinId === 'value' && !!destination && blueprintPinsCompatible({ direction: 'output', dataType }, destination);
  });
}

export function blueprintInputSources(project: Project, graph: BlueprintGraph, node: BlueprintNode): BlueprintInputSource[] {
  if (!supportsBlueprintParameterPromotion(graph)) return [];
  const literal = node.type === 'literal';
  const connected = new Set(graph.links.filter(link => link.toNodeId === node.id).map(link => link.toPinId));
  const result: BlueprintInputSource[] = [];
  for (const pin of node.pins) {
    if (literal ? pin.direction !== 'output' || pin.id !== 'value' : pin.direction !== 'input' || connected.has(pin.id)) continue;
    if (pin.dataType !== 'number' && pin.dataType !== 'boolean' && pin.dataType !== 'string' && pin.dataType !== 'any') continue;
    if (!literal && !ordinaryInput(project, graph, node, pin)) continue;
    const value = literal ? node.properties.value : blueprintInputValue(node, pin.id);
    if (typeof value !== 'boolean' && typeof value !== 'number' && typeof value !== 'string') continue;
    const dataType = typeof value === 'number' ? 'number' : typeof value === 'boolean' ? 'boolean' : 'string';
    if (pin.dataType !== 'any' && pin.dataType !== dataType || typeof value === 'number' && !Number.isFinite(value)) continue;
    const numeric = numericNodeDefinition(node.type)?.pins.find(item => item.id === pin.id);
    if (numeric && node.properties[pin.id] === undefined && numeric.defaultValue !== value) continue;
    if (literal && !literalConnectionsValid(graph, node, dataType)) continue;
    const binding = node.type === 'setVariable' ? JSON.stringify([node.properties.scope, node.properties.pageId, node.properties.variableId]) : node.properties.graphId ?? node.properties.outputId;
    result.push({ projectId: project.id, graphId: graph.id, graphKind: graph.kind, nodeId: node.id, nodeType: node.type,
      pinId: pin.id, pinType: pin.dataType, label: literal ? node.name : pin.name, dataType, value, ...(typeof binding === 'string' ? { binding } : {}),
      ...(literal ? { outgoing: graph.links.filter(link => link.fromNodeId === node.id).map(link => ({ ...link })) } : {}) });
  }
  return result;
}

export function inputPromotionLimit(graph: BlueprintGraph, source: BlueprintInputSource) {
  if (graph.exposedInputs.length >= maxBlueprintInputs) return `每张蓝图最多有 ${maxBlueprintInputs} 个输入参数。`;
  if (source.nodeType !== 'literal' && (graph.nodes.length >= 512 || graph.links.length >= 2048)) return '创建输入会超过每张蓝图 512 个节点或 2048 条连线的上限。';
}

export function promoteBlueprintInput(project: Project, source: BlueprintInputSource, name: string, measured?: InputReaderMeasurements) {
  const graphs = projectGraphs(project).filter(item => item.id === source.graphId);
  const graph = graphs[0], node = graph?.nodes.find(item => item.id === source.nodeId);
  if (graphs.length !== 1 || !node || !blueprintInputSources(project, graph, node).some(item => sameProjectValue(item, source))) {
    throw new Error('原来的值、类型或接线已变化，请重新选择要公开的值。');
  }
  const problem = inputPromotionLimit(graph, source) ?? promotedInputNameProblem(graph, name);
  if (problem) throw new Error(problem);
  if (new Set(graph.nodes.map(item => item.id)).size !== graph.nodes.length || new Set(graph.links.map(item => item.id)).size !== graph.links.length
    || new Set(node.pins.map(pin => pin.id)).size !== node.pins.length) throw new Error('蓝图中存在重复标识，请先修复。');
  const pin = blueprintPin(makeId('bpin'), name.trim(), 'input', source.dataType, source.value);
  const reader = createBlueprintInputReader(pin);
  const candidate = { ...graph, nodes: [...graph.nodes], links: [...graph.links], exposedInputs: [...graph.exposedInputs, pin] };
  const index = graph.nodes.findIndex(item => item.id === source.nodeId);
  if (node.type === 'literal') {
    Object.assign(reader, { id: node.id, x: node.x, y: node.y, collapsed: node.collapsed });
    candidate.nodes[index] = reader;
  } else {
    placeInputReader(graph, reader, node.id, measured);
    candidate.nodes.push(reader);
    const error = connectBlueprintPins(candidate, reader.id, 'value', node.id, source.pinId);
    if (error) throw new Error(error);
  }
  if (!blueprintGraphSchema.safeParse(candidate).success) throw new Error('无法保存此输入，请检查蓝图内容和参数长度。');
  const { callCount } = applyBlueprintInterfaceChange(project, graph.id, { kind: 'add', direction: 'input', pin });
  if (node.type === 'literal') graph.nodes[index] = reader;
  else {
    graph.nodes.push(reader);
    graph.links.push(candidate.links.at(-1)!);
  }
  return { pin, reader, callCount };
}
