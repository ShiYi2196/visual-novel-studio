import { blueprintNodeDefaults, blueprintPin, blueprintResolvedPinType, callablePins, connectBlueprintPins, defaultBlueprintValue, synchronizeBlueprintNodeValuePins } from './blueprint';
import { blueprintChoicePins } from './blueprint-choice';
import { applyBlueprintInterfaceChange, supportsBlueprintParameterPromotion } from './blueprint-interface';
import { blueprintMemberNameProblem } from './blueprint-names';
import { blueprintMeasuredNodeSize, type BlueprintNodeSize } from './blueprint-node-layout';
import { blueprintOutputCoverage, blueprintOutputRoute, type BlueprintOutputEndpoint, type BlueprintOutputPlan } from './blueprint-output-route';
import { blueprintStateScope, blueprintStateVariable } from './blueprint-state';
import { blueprintWireInsertTarget, insertBlueprintNodeOnWire } from './blueprint-wire-insert';
import { valueNodeDefinition } from './blueprints/value-registry';
import { blueprintGraphSchema, makeId, maxBlueprintOutputs, type BlueprintGraph, type BlueprintNode, type BlueprintPin, type Project } from './model';
import { sameProjectValue } from './project-history';
import { projectGraphs } from './project-resources';

type Measurements = ReadonlyMap<string, Partial<BlueprintNodeSize> | undefined>;
export interface BlueprintOutputSource {
  projectId: string;
  graphId: string;
  nodeId: string;
  pinId: string;
  label: string;
  dataType: 'number' | 'boolean' | 'string';
  plan?: BlueprintOutputPlan;
  problem?: string;
  signature: string;
}

function knownOutput(project: Project, graph: BlueprintGraph, node: BlueprintNode, pin: BlueprintPin) {
  const type = blueprintResolvedPinType(graph, node, pin, project);
  if (pin.direction !== 'output' || pin.dataType !== type && pin.dataType !== 'any') return false;
  if (node.type === 'literal') return pin.id === 'value' && node.properties.assetKind === undefined && typeof node.properties.value === type
    && (type !== 'number' || Number.isFinite(node.properties.value));
  if (node.type === 'getInput') return pin.id === 'value' && graph.exposedInputs.some(input => input.id === node.properties.inputId && input.dataType === type);
  if (node.type === 'getVariable') return pin.id === 'value' && blueprintStateScope(project, node) !== 'page'
    && (!node.properties.scope || node.properties.scope === blueprintStateScope(project, node)) && blueprintStateVariable(project, graph, node)?.type === type;
  if (node.type === 'callFunction' || node.type === 'callMacro') {
    const called = projectGraphs(project).find(item => item.id === node.properties.graphId);
    return !!called && called.id !== graph.id && supportsBlueprintParameterPromotion(called) && called.kind === (node.type === 'callMacro' ? 'macro' : 'function')
      && pin.id.startsWith('out_') && sameProjectValue(node.pins, callablePins(called));
  }
  const pins = node.type === 'selectByKey' ? blueprintChoicePins(node) : valueNodeDefinition(node.type)?.pins;
  return !!pins?.some(expected => expected.direction === 'output' && expected.id === pin.id && expected.dataType === type);
}

export function blueprintOutputSources(project: Project, graph: BlueprintGraph, node: BlueprintNode): BlueprintOutputSource[] {
  if (!supportsBlueprintParameterPromotion(graph)) return [];
  const pins = node.pins.filter(pin => pin.direction === 'output' && pin.dataType !== 'exec' && knownOutput(project, graph, node, pin));
  if (!pins.length) return [];
  const nodes = new Map(graph.nodes.map(item => [item.id, item]));
  const route = blueprintOutputRoute(graph, nodes);
  const active = new Set<string>(), dependencies = new Map<string, BlueprintNode>();
  let missingCall: string | undefined;
  const readable = (item: BlueprintNode, pin: BlueprintPin): boolean => {
    if (active.has(item.id) || !knownOutput(project, graph, item, pin)) return false;
    if (dependencies.has(item.id)) return true;
    dependencies.set(item.id, item);
    if (item.type === 'callMacro' || item.type === 'callFunction') {
      if (route.guaranteed?.has(item.id)) return true;
      missingCall = projectGraphs(project).find(target => target.id === item.properties.graphId)?.name ?? item.name;
      return false;
    }
    active.add(item.id);
    for (const input of item.pins) {
      if (input.direction !== 'input') continue;
      const link = route.incoming?.get(`${item.id}:${input.id}`);
      if (!link) continue;
      const upstream = nodes.get(link.fromNodeId)!;
      if (!readable(upstream, upstream.pins.find(other => other.id === link.fromPinId)!)) return false;
    }
    active.delete(item.id);
    return true;
  };
  const problem = route.problem ?? (readable(node, pins[0]) ? undefined : missingCall
    ? `无法确认每条路线都会执行「${missingCall}」。${route.plan?.hasEarlyReturn ? '请检查提前返回的路线。' : ''}请把调用接在分支或循环之前，或用有初始值的变量保存结果。`
    : '无法确认结果来源。请检查数据连线，随机值可先存入变量。');
  const signature = JSON.stringify([graph.kind, graph.links, [...dependencies.values()].map(item => [item.id, item.type, item.properties, item.pins]),
    graph.nodes.filter(item => route.visited?.has(item.id)).map(item => [item.id, item.type, item.properties, item.pins])]);
  const sources: BlueprintOutputSource[] = [];
  for (const pin of pins) {
    const dataType = blueprintResolvedPinType(graph, node, pin, project);
    if (dataType !== 'number' && dataType !== 'boolean' && dataType !== 'string') continue;
    const label = node.type === 'getInput' ? graph.exposedInputs.find(item => item.id === node.properties.inputId)?.name
      : node.type === 'getVariable' ? blueprintStateVariable(project, graph, node)?.name : pin.name;
    sources.push({ projectId: project.id, graphId: graph.id, nodeId: node.id, pinId: pin.id, label: label ?? pin.name, dataType, plan: route.plan, problem, signature });
  }
  return sources;
}

function additionalLinks(plan: BlueprintOutputPlan) {
  return plan.groups.reduce((count, group) => count + (group[0].beforeReturn ? 2 : group.length + 1), 0);
}

function exceedsCapacity(graph: BlueprintGraph, plan: BlueprintOutputPlan) {
  return graph.nodes.length + plan.groups.length > 512 || graph.links.length + additionalLinks(plan) > 2048;
}

export function outputPromotionLimit(graph: BlueprintGraph, source: BlueprintOutputSource) {
  if (source.problem) return source.problem;
  if (!source.plan?.groups.length) return '无法确定输出位置。';
  if (graph.exposedOutputs.length >= maxBlueprintOutputs) return `每张蓝图最多有 ${maxBlueprintOutputs} 个输出结果。`;
  if (exceedsCapacity(graph, source.plan)) return '创建输出会超过每张蓝图 512 个节点或 2048 条连线的上限。';
}

function placeWriter(graph: BlueprintGraph, writer: BlueprintNode, source: BlueprintOutputSource, group: BlueprintOutputEndpoint[], measured?: Measurements) {
  const bounds = graph.nodes.map(item => ({ id: item.id, x: item.x, y: item.y, ...blueprintMeasuredNodeSize(item, {}, measured?.get(item.id)) }));
  const origins = new Set(group.map(item => item.nodeId)), from = bounds.filter(item => origins.has(item.id));
  const value = bounds.find(item => item.id === source.nodeId)!;
  writer.x = Math.max(...from.map(item => item.x + item.width), value.x + value.width) + 72;
  writer.y = (Math.min(...from.map(item => item.y)) + Math.max(...from.map(item => item.y))) / 2;
  const size = blueprintMeasuredNodeSize(writer);
  for (const rect of bounds.sort((first, second) => first.y - second.y)) {
    if (writer.x < rect.x + rect.width + 24 && writer.x + size.width + 24 > rect.x && writer.y < rect.y + rect.height + 32 && writer.y + size.height + 32 > rect.y) writer.y = rect.y + rect.height + 32;
  }
  if (![writer.x, writer.y].every(value => Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER)) throw new Error('节点位置超出画布范围，未创建输出。');
}

function prepareWriters(project: Project, graph: BlueprintGraph, pin: BlueprintPin, source: BlueprintOutputSource, plan: BlueprintOutputPlan, measured?: Measurements) {
  const exposedOutputs = graph.exposedOutputs.some(item => item.id === pin.id) ? graph.exposedOutputs : [...graph.exposedOutputs, pin];
  const candidate = { ...graph, nodes: [...graph.nodes], links: [...graph.links], exposedOutputs };
  const writers = plan.groups.map(group => {
    let writer = blueprintNodeDefaults('setOutput');
    writer.name = pin.name.length <= 115 ? `输出 · ${pin.name}` : pin.name;
    writer.properties.outputId = pin.id;
    const original = group[0].beforeReturn;
    if (original) {
      writer = insertBlueprintNodeOnWire(project, candidate, blueprintWireInsertTarget(candidate, original), writer, undefined, measured).node;
      const otherLinks = new Set(group.slice(1).map(item => item.beforeReturn!.id));
      candidate.links = candidate.links.map(link => otherLinks.has(link.id) ? { ...link, toNodeId: writer.id } : link);
    } else {
      synchronizeBlueprintNodeValuePins(project, candidate, writer);
      placeWriter(candidate, writer, source, group, measured);
      candidate.nodes.push(writer);
      for (const endpoint of group) {
        const error = connectBlueprintPins(candidate, endpoint.nodeId, endpoint.pinId, writer.id, 'exec_in');
        if (error) throw new Error(error);
      }
    }
    const error = connectBlueprintPins(candidate, source.nodeId, source.pinId, writer.id, 'value');
    if (error) throw new Error(error);
    return writer;
  });
  if (candidate.links.length !== graph.links.length + additionalLinks(plan) || !blueprintGraphSchema.safeParse(candidate).success) throw new Error('无法保留原有接线，请检查蓝图后重试。');
  const coverage = blueprintOutputCoverage(candidate, pin.id);
  if (coverage.problem || coverage.gap) throw new Error(coverage.problem ?? '还有未写入的路线，已取消接线。');
  return { writers, links: candidate.links };
}

export function promoteBlueprintOutput(project: Project, source: BlueprintOutputSource, name: string, measured?: Measurements) {
  const graphs = projectGraphs(project).filter(item => item.id === source.graphId);
  const graph = graphs[0], node = graph?.nodes.find(item => item.id === source.nodeId);
  if (graphs.length !== 1 || !node || !blueprintOutputSources(project, graph, node).some(item => sameProjectValue(item, source))) {
    throw new Error('原来的结果、类型或执行路线已变化，请重新选择。');
  }
  const problem = outputPromotionLimit(graph, source) ?? blueprintMemberNameProblem(name, graph.exposedOutputs);
  const plan = source.plan;
  if (problem || !plan) throw new Error(problem ?? '无法确定输出位置。');
  const pin = blueprintPin(makeId('bpout'), name.trim(), 'output', source.dataType, defaultBlueprintValue(source.dataType));
  const { writers, links } = prepareWriters(project, graph, pin, source, plan, measured);
  const { callCount } = applyBlueprintInterfaceChange(project, graph.id, { kind: 'add', direction: 'output', pin });
  graph.nodes.push(...writers);
  graph.links = links;
  return { pin, writer: writers[0], writers, callCount };
}

export interface BlueprintOutputRepair {
  outputId: string;
  name: string;
  source: BlueprintOutputSource;
  plan: BlueprintOutputPlan;
}

export function blueprintOutputRepair(project: Project, graph: BlueprintGraph, outputId: string, coverage = blueprintOutputCoverage(graph, outputId)): BlueprintOutputRepair | undefined {
  const { repairPlan: plan, writers } = coverage;
  if (!plan || !supportsBlueprintParameterPromotion(graph) || exceedsCapacity(graph, plan)) return;
  const outputs = graph.exposedOutputs.filter(item => item.id === outputId);
  if (outputs.length !== 1) return;
  const feeds = new Map(graph.links.filter(link => link.toPinId === 'value').map(link => [link.toNodeId, link]));
  const feed = feeds.get(writers[0].id);
  if (!feed || writers.some(writer => {
    const link = feeds.get(writer.id);
    return !link || link.fromNodeId !== feed.fromNodeId || link.fromPinId !== feed.fromPinId;
  })) return;
  const node = graph.nodes.find(item => item.id === feed.fromNodeId);
  const source = node && blueprintOutputSources(project, graph, node).find(item => item.pinId === feed.fromPinId);
  if (!source || source.problem || source.dataType !== outputs[0].dataType) return;
  return { outputId, name: outputs[0].name, source, plan };
}

export function repairBlueprintOutput(project: Project, repair: BlueprintOutputRepair, measured?: Measurements) {
  const graphs = projectGraphs(project).filter(item => item.id === repair.source.graphId);
  const graph = graphs[0];
  const current = graphs.length === 1 && blueprintOutputRepair(project, graph, repair.outputId);
  if (!current || !sameProjectValue(current, repair)) throw new Error('写入位置或数据来源已变化，请重新检查。');
  const pin = graph.exposedOutputs.find(item => item.id === current.outputId)!;
  const { writers, links } = prepareWriters(project, graph, pin, current.source, current.plan, measured);
  graph.nodes.push(...writers);
  graph.links = links;
  return { pin: { ...pin }, writers };
}
