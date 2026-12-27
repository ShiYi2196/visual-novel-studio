import { blueprintPinsCompatible, blueprintResolvedPinType, blueprintTypeNames, callablePins, connectBlueprintPins } from './blueprint';
import { blueprintCapabilityCheck, type BlueprintEnvironment } from './blueprint-capabilities';
import { blueprintDataConnectionCycles } from './blueprint-data-ports';
import { blueprintExecutionConnectionCycles, blueprintExecutionOutputs } from './blueprint-execution-ports';
import { prepareBlueprintInsertion } from './blueprint-insertion';
import { blueprintMeasuredNodeSize, type BlueprintNodeSize } from './blueprint-node-layout';
import { visitBlueprintOperationClosure } from './blueprint-operation-closure';
import { dataWireDefinitions } from './blueprints/value-registry';
import type { BlueprintPinType } from './blueprints/pin-contracts';
import { componentBlueprintNodeProblems, isComponentBlueprintNode } from './component-v2-blueprint';
import { componentDefinitionV2 } from './component-v2-contract';
import type { BlueprintGraph, BlueprintLink, BlueprintNode, Project } from './model';
import { sameProjectValue } from './project-history';
import { isTimelineResource, projectGraphs } from './project-resources';

export interface BlueprintWireInsertTarget { graphId: string; link: BlueprintLink; fromType?: BlueprintPinType; toType?: BlueprintPinType }
type Measurements = ReadonlyMap<string, Partial<BlueprintNodeSize> | undefined>;

function uniquePin(node: BlueprintNode | undefined, id: string) {
  const matches = node?.pins.filter(pin => pin.id === id);
  return matches?.length === 1 ? matches[0] : undefined;
}

export function blueprintWireInsertTarget(graph: BlueprintGraph, link: BlueprintLink): BlueprintWireInsertTarget {
  const source = graph.nodes.find(node => node.id === link.fromNodeId), from = uniquePin(source, link.fromPinId);
  const fromType = source && from && blueprintResolvedPinType(graph, source, from);
  const toType = uniquePin(graph.nodes.find(node => node.id === link.toNodeId), link.toPinId)?.dataType;
  return { graphId: graph.id, link: { ...link }, fromType, toType };
}

export function blueprintWireInsertProblem(graph: BlueprintGraph, target: BlueprintWireInsertTarget): string | undefined {
  const { link } = target;
  if (graph.id !== target.graphId || !sameProjectValue(graph.links.find(item => item.id === link.id), link)) return '原连线已变化，请重新选择。';
  if (graph.script || graph.native || isTimelineResource(graph) || graph.visualComposition || graph.compositionContainer) return '此资源不支持在连线上插入节点。';
  if (graph.nodes.length >= 512 || graph.links.length >= 2048) return '插入后会超过每张蓝图 512 个节点或 2048 条连线的上限。';
  const nodes = new Map(graph.nodes.map(node => [node.id, node]));
  if (nodes.size !== graph.nodes.length || new Set(graph.links.map(item => item.id)).size !== graph.links.length) return '蓝图中存在重复标识，请先修复。';
  const from = uniquePin(nodes.get(link.fromNodeId), link.fromPinId), to = uniquePin(nodes.get(link.toNodeId), link.toPinId);
  if (link.fromNodeId === link.toNodeId || !from || !to || !blueprintPinsCompatible(from, to)) return '请选择两个节点之间有效的连线。';
  const fromType = blueprintResolvedPinType(graph, nodes.get(link.fromNodeId)!, from);
  if (target.fromType && target.fromType !== fromType || target.toType && target.toType !== to.dataType) return '原连线的类型已变化，请重新选择。';
  if (from.dataType !== 'exec') {
    if (graph.links.some(item => item.id !== link.id && item.toNodeId === link.toNodeId && item.toPinId === link.toPinId)) return '这个数据输入接了多条线，请先修复连线。';
    if (blueprintDataConnectionCycles(graph, link.fromNodeId, link.toNodeId)) return '这条数据线形成了循环，请先修复。';
    if (fromType === 'any') return '来源类型尚未确定，请先在来源节点选择具体类型。';
    if (!dataWireDefinitions(fromType, to.dataType).length) return `暂无能直接插入${blueprintTypeNames[fromType]}连线的计算节点。`;
    return;
  }
  if (graph.links.some(item => item.id !== link.id && item.fromNodeId === link.fromNodeId && item.fromPinId === link.fromPinId)) return '这个执行出口接了多条线，请先修复连线。';
  if (blueprintExecutionConnectionCycles(graph, link.fromNodeId, link.fromPinId, link.toNodeId, link.toPinId)) return '这条执行线形成了循环，请先修复。';
}

function dataPorts(node: BlueprintNode, fromType: BlueprintPinType, toType: BlueprintPinType) {
  const definition = dataWireDefinitions(fromType, toType).find(item => item.storedType === node.type);
  if (!definition?.wireInput || definition.pins.length !== node.pins.length) return;
  for (const expected of definition.pins) {
    const pin = uniquePin(node, expected.id);
    if (!pin || pin.direction !== expected.direction || pin.dataType !== expected.dataType || pin.required !== expected.required) return;
  }
  const input = uniquePin(node, definition.wireInput), output = node.pins.find(pin => pin.direction === 'output');
  if (input && output) return { input, output };
}

function stepPorts(node: BlueprintNode) {
  const execution = node.pins.filter(pin => pin.dataType === 'exec');
  const input = execution.find(pin => pin.direction === 'input'), output = execution.find(pin => pin.direction === 'output');
  if (execution.length !== 2 || !input || !output || !uniquePin(node, input.id) || !uniquePin(node, output.id)) return;
  if (!blueprintExecutionOutputs(node, input.id).includes(output.id)) return;
  return { input, output };
}

function stepProblem(project: Project, graph: BlueprintGraph, node: BlueprintNode): string | undefined {
  if (isComponentBlueprintNode(node.type)) return componentBlueprintNodeProblems(project, graph, node)[0];
  if (node.type !== 'callFunction' && node.type !== 'callMacro') return;
  const matches = projectGraphs(project).filter(item => item.id === node.properties.graphId), called = matches[0];
  if (matches.length !== 1 || called.id === graph.id || isTimelineResource(called) || componentDefinitionV2(called)
    || (called.kind === 'macro') !== (node.type === 'callMacro') || !sameProjectValue(node.pins, callablePins(called))) return '请选择其他可调用的蓝图。';
  const definition = componentDefinitionV2(graph);
  if (definition && (called.kind !== 'function' || called.native || called.componentDefinition || !definition.capabilities?.functions?.includes(called.id))) return '组件只能调用已声明能力的独立函数。';
  const issues = visitBlueprintOperationClosure(project, graph, node, () => {}, { followTasks: true });
  if (issues.length) return '调用链存在循环、缺失入口或无法确认的依赖，请选择其他蓝图。';
}

function graphEnvironment(project: Project, graph: BlueprintGraph): BlueprintEnvironment | undefined {
  if (graph.kind === 'minigame' || project.minigames.some(game => game.blueprintId === graph.id || graph.uiPageId && game.uiPageId === graph.uiPageId)) return 'minigame';
  if (graph.kind === 'ui' || graph.uiPageId || componentDefinitionV2(graph)) return 'ui';
}

export function prepareBlueprintWireStep(project: Project, graph: BlueprintGraph, source: BlueprintNode, environment?: BlueprintEnvironment) {
  const insertion = prepareBlueprintInsertion(project, { ...graph, links: [...graph.links] }, source);
  const { node } = insertion, ports = stepPorts(node);
  const problem = !ports ? '只能插入恰有一个执行入口和一个执行出口的节点。' : stepProblem(project, insertion.graph, node);
  const context = environment ?? graphEnvironment(project, graph);
  const capability = !problem && context ? blueprintCapabilityCheck(project, node, context, insertion.graph) : undefined;
  return { node, graph: insertion.graph, ports, problem: problem ?? capability?.problem, incomplete: capability?.incomplete };
}

function prepareDataStep(project: Project, graph: BlueprintGraph, source: BlueprintNode, fromType: BlueprintPinType, toType: BlueprintPinType) {
  if (!dataPorts(source, fromType, toType)) throw new Error('请选择能接入原值并输出相同类型的计算节点。');
  const insertion = prepareBlueprintInsertion(project, graph, source);
  return { ...insertion, ports: dataPorts(insertion.node, fromType, toType), incomplete: false };
}

function placeStep(graph: BlueprintGraph, link: BlueprintLink, node: BlueprintNode, measured?: Measurements) {
  const bounds = graph.nodes.map(item => ({ id: item.id, x: item.x, y: item.y, ...blueprintMeasuredNodeSize(item, {}, measured?.get(item.id)) }));
  const from = bounds.find(item => item.id === link.fromNodeId)!, to = bounds.find(item => item.id === link.toNodeId)!;
  const size = blueprintMeasuredNodeSize(node);
  const left = Math.round((from.x + from.width + to.x - size.width) / 2), middle = Math.round((from.y + to.y) / 2);
  const nearby = bounds.filter(rect => left < rect.x + rect.width + 16 && left + size.width + 16 > rect.x).sort((first, second) => first.y - second.y);
  let below = middle, above = middle;
  for (const rect of nearby) if (below < rect.y + rect.height + 32 && below + size.height + 32 > rect.y) below = rect.y + rect.height + 32;
  for (const rect of nearby.reverse()) if (above < rect.y + rect.height + 32 && above + size.height + 32 > rect.y) above = rect.y - size.height - 32;
  const dependencies = new Set<typeof from>();
  if (below !== above) {
    const byId = new Map(bounds.map(rect => [rect.id, rect]));
    for (const other of graph.links) {
      if (other.toNodeId !== to.id || other.id === link.id) continue;
      const source = byId.get(other.fromNodeId);
      if (source && source !== from) dependencies.add(source);
    }
  }
  const cost = (top: number) => {
    let distance = Math.abs(top - middle);
    for (const source of dependencies) {
      if (left > Math.max(source.x + source.width, to.x) || left + size.width < Math.min(source.x + source.width, to.x)) continue;
      const start = source.y + source.height / 2, end = to.y + to.height / 2;
      if (top < Math.max(start, end) && top + size.height > Math.min(start, end)) distance += size.height;
    }
    return distance;
  };
  node.x = left; node.y = cost(below) <= cost(above) ? below : above;
  if (![node.x, node.y].every(value => Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER)) throw new Error('节点位置超出画布范围，未插入。');
}

export function insertBlueprintNodeOnWire(project: Project, graph: BlueprintGraph, target: BlueprintWireInsertTarget, source: BlueprintNode, environment?: BlueprintEnvironment, measured?: Measurements) {
  const issue = blueprintWireInsertProblem(graph, target);
  if (issue) throw new Error(issue);
  if (graph.nodes.some(item => item.id === source.id) || graph.links.some(item => item.id === source.id || item.fromNodeId === source.id || item.toNodeId === source.id)) throw new Error('新节点标识冲突，请重试。');
  const { link } = target;
  const { fromType, toType } = blueprintWireInsertTarget(graph, link);
  const { node, ports, graph: candidate, problem, incomplete } = fromType && toType && fromType !== 'exec'
    ? prepareDataStep(project, graph, source, fromType, toType)
    : prepareBlueprintWireStep(project, graph, source, environment);
  if (problem || !ports) throw new Error(problem ?? '没有兼容的连接点。');
  const error = connectBlueprintPins(candidate, link.fromNodeId, link.fromPinId, node.id, ports.input.id)
    ?? connectBlueprintPins(candidate, node.id, ports.output.id, link.toNodeId, link.toPinId);
  if (error) throw new Error(error);
  const [incoming, outgoing] = candidate.links.slice(-2);
  if (candidate.links.length !== graph.links.length + 1 || graph.links.some(item => item.id === outgoing.id) || candidate.nodes.some(item => item.id === outgoing.id)) throw new Error('无法保留已有连线，请检查蓝图后重试。');
  placeStep(graph, link, node, measured);
  incoming.id = link.id;
  graph.nodes.push(node);
  graph.links.splice(graph.links.findIndex(item => item.id === link.id), 1, incoming, outgoing);
  return { node, incomplete };
}

export function assertBlueprintWireInsertIntact(before: BlueprintGraph, after: BlueprintGraph, link: BlueprintLink, nodeId: string) {
  const index = before.links.findIndex(item => item.id === link.id), node = after.nodes.at(-1);
  const { fromType, toType } = blueprintWireInsertTarget(before, link);
  const ports = node && fromType && toType && (fromType === 'exec' ? stepPorts(node) : dataPorts(node, fromType, toType));
  const incoming = after.links[index], outgoing = after.links[index + 1];
  if (!ports || node?.id !== nodeId || !incoming || !outgoing || !sameProjectValue(incoming, { ...link, toNodeId: nodeId, toPinId: ports.input.id })
    || before.links.some(item => item.id === outgoing.id)
    || !sameProjectValue(outgoing, { ...link, id: outgoing.id, fromNodeId: nodeId, fromPinId: ports.output.id })) throw new Error('接口同步后无法接回原连线，已取消插入。');
  const links = [...after.links];
  links.splice(index, 2, link);
  if (!sameProjectValue(before.nodes, after.nodes.slice(0, -1)) || !sameProjectValue(before.links, links)) throw new Error('插入会改变其他节点或连线，已取消。');
}
