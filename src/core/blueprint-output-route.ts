import { blueprintInputValue, blueprintPinsCompatible } from './blueprint';
import { blueprintChoiceDefinition, blueprintChoicePins } from './blueprint-choice';
import { blueprintExecutionOutputs } from './blueprint-execution-ports';
import type { BlueprintGraph, BlueprintLink, BlueprintNode } from './model';

export interface BlueprintOutputEndpoint { nodeId: string; pinId: string; label: string; beforeReturn?: BlueprintLink }
export interface BlueprintOutputPlan { groups: BlueprintOutputEndpoint[][]; hasLoop: boolean; hasEarlyReturn: boolean }

interface PathFacts {
  calls: ReadonlySet<string>;
  missing: ReadonlySet<BlueprintOutputEndpoint>;
  written: ReadonlySet<BlueprintOutputEndpoint>;
}
interface Outcome { next?: PathFacts; returned?: PathFacts }

function union<Value>(first: ReadonlySet<Value>, second: ReadonlySet<Value>) {
  if (!first.size || !second.size || first === second) return first.size ? first : second;
  return new Set([...first, ...second]);
}

function alternatives(first?: PathFacts, second?: PathFacts): PathFacts | undefined {
  if (!first || !second) return first ?? second;
  const calls = new Set([...first.calls].filter(id => second.calls.has(id)));
  return { calls, missing: union(first.missing, second.missing), written: union(first.written, second.written) };
}

function appendPath(first?: PathFacts, second?: PathFacts): PathFacts | undefined {
  if (!first || !second) return;
  return {
    calls: union(first.calls, second.calls),
    missing: first.missing.size ? second.missing : new Set(),
    written: first.written.size ? union(second.written, second.missing) : second.written,
  };
}

function then(first: Outcome, second: Outcome): Outcome {
  return { next: appendPath(first.next, second.next), returned: alternatives(first.returned, appendPath(first.next, second.returned)) };
}

function loopRange(node: BlueprintNode, incoming: ReadonlyMap<string, BlueprintLink>) {
  const bound = (pin: string) => incoming.has(`${node.id}:${pin}`) ? undefined : blueprintInputValue(node, pin);
  const first = bound('first_index'), last = bound('last_index');
  if (typeof first !== 'number' || typeof last !== 'number' || !Number.isSafeInteger(first) || !Number.isSafeInteger(last) || last - first >= 100000) return 'dynamic';
  return first > last ? 'empty' : first === last ? 'once' : 'many';
}

class OutputRouteError extends Error {}

function controlOutputs(node: BlueprintNode) {
  const outputs = blueprintExecutionOutputs(node);
  const invalid = () => new OutputRouteError(`「${node.name}」的连接点不完整，请先修复。`);
  const hasInput = (id: string, type: string) => node.pins.some(pin => pin.id === id && pin.direction === 'input' && pin.dataType === type);
  const check = (...expected: string[]) => {
    if (expected.length !== outputs.length || expected.some(id => !outputs.includes(id))) throw invalid();
  };
  switch (node.type) {
    case 'event': check('exec'); break;
    case 'branch':
      if (!hasInput('condition', 'boolean')) throw invalid();
      check('true', 'false'); break;
    case 'switchValue': {
      const definition = blueprintChoiceDefinition(node);
      if (definition.problems.length) throw new OutputRouteError(`「${node.name}」${definition.problems[0]}`);
      const pins = blueprintChoicePins(node);
      if (!pins || pins.length !== node.pins.length || pins.some(expected => !node.pins.some(pin =>
        pin.id === expected.id && pin.direction === expected.direction && pin.dataType === expected.dataType))) throw invalid();
      break;
    }
    case 'sequence': if (!outputs.length || outputs.some((id, index) => id !== `then_${index}`)) throw invalid(); break;
    case 'forLoop':
      if (!hasInput('first_index', 'number') || !hasInput('last_index', 'number')
        || !node.pins.some(pin => pin.id === 'index' && pin.direction === 'output' && pin.dataType === 'number')) throw invalid();
      check('loop_body', 'completed'); break;
    default:
      if (outputs.length !== 1 || outputs[0] !== 'exec_out') throw new OutputRouteError(`无法判断「${node.name}」之后的执行路线，请手动连接「写入输出」。`);
  }
  return outputs;
}

export function blueprintOutputRoute(graph: BlueprintGraph, nodes: ReadonlyMap<string, BlueprintNode>, outputId?: string) {
  const entries = graph.nodes.filter(node => node.type.startsWith('event'));
  const outgoing = new Map<string, BlueprintLink>(), incoming = new Map<string, BlueprintLink>();
  const invalid = '蓝图有重复标识或失效连线，请先修复。';
  if (entries.length !== 1 || entries[0].type !== 'event') return { problem: '自动接线需要一个「事件开始」节点。' };
  if (nodes.size !== graph.nodes.length || new Set(graph.links.map(link => link.id)).size !== graph.links.length
    || graph.nodes.some(node => new Set(node.pins.map(pin => pin.id)).size !== node.pins.length)) return { problem: invalid };
  for (const link of graph.links) {
    const from = nodes.get(link.fromNodeId)?.pins.find(pin => pin.id === link.fromPinId);
    const to = nodes.get(link.toNodeId)?.pins.find(pin => pin.id === link.toPinId);
    if (!from || !to || !blueprintPinsCompatible(from, to)) return { problem: invalid };
    const exec = from.dataType === 'exec', index = exec ? outgoing : incoming;
    const key = exec ? `${link.fromNodeId}:${link.fromPinId}` : `${link.toNodeId}:${link.toPinId}`;
    if (index.has(key)) return { problem: invalid };
    index.set(key, link);
  }

  const active = new Set<string>(), visited = new Set<string>();
  const summaries = new Map<string, { final: boolean; outcome: Outcome }>();
  const groups = new Map<string, BlueprintOutputEndpoint[]>();
  let hasLoop = false, hasEarlyReturn = false;
  const walk = (node: BlueprintNode, final: boolean): Outcome => {
    if (active.has(node.id)) throw new OutputRouteError(`「${node.name}」的执行线绕回了自身，请改用「计数循环」。`);
    const previous = summaries.get(node.id);
    if (previous) {
      if (previous.final !== final && previous.outcome.next) throw new OutputRouteError(`「${node.name}」既是中间步骤又是结束步骤。请分开这两条路线，避免重复写入。`);
      if (!final && previous.outcome.returned) hasEarlyReturn = true;
      return previous.outcome;
    }
    active.add(node.id); visited.add(node.id);
    const outputs = controlOutputs(node);
    const follow = (pinId: string, last: boolean): Outcome => {
      const link = outgoing.get(`${node.id}:${pinId}`);
      if (link) {
        if (link.toPinId !== 'exec_in') throw new OutputRouteError('执行线进入了特殊入口，请手动连接「写入输出」。');
        const next = nodes.get(link.toNodeId)!;
        if (next.type !== 'return') return walk(next, last);
        if (blueprintExecutionOutputs(next).length) throw new OutputRouteError(invalid);
        if (!last) hasEarlyReturn = true;
        visited.add(next.id);
      }
      const label = outputs.length === 1 ? node.name : `${node.name} · ${node.pins.find(pin => pin.id === pinId)!.name}`;
      const endpoint = { nodeId: node.id, pinId, label, ...(link && { beforeReturn: { ...link } }) };
      if (last || link) {
        const key = link?.toNodeId ?? '', group = groups.get(key) ?? [];
        group.push(endpoint);
        groups.set(key, group);
      }
      const terminal: PathFacts = { calls: new Set(), missing: new Set([endpoint]), written: new Set() };
      return link ? { returned: terminal } : { next: terminal };
    };
    let outcome: Outcome = {};
    if (node.type === 'branch' || node.type === 'switchValue') {
      for (const pinId of outputs) {
        const path = follow(pinId, final);
        outcome.next = alternatives(outcome.next, path.next);
        outcome.returned = alternatives(outcome.returned, path.returned);
      }
    } else if (node.type === 'forLoop') {
      hasLoop = true;
      const range = loopRange(node, incoming);
      if (range === 'empty') outcome = follow('completed', final);
      else {
        const body = follow('loop_body', false);
        const completed: Outcome = body.next || range === 'dynamic' ? follow('completed', final) : {};
        outcome = then(body, completed);
        if (range !== 'once' && body.next?.written.size && body.returned) {
          outcome.returned = alternatives(outcome.returned, appendPath(body.next, body.returned));
        }
        if (range === 'dynamic') {
          outcome.next = alternatives(outcome.next, completed.next);
          outcome.returned = alternatives(outcome.returned, completed.returned);
        }
      }
    } else if (node.type === 'sequence') {
      outcome = follow(outputs[0], final && outputs.length === 1);
      for (let index = 1; index < outputs.length && outcome.next; index++) {
        outcome = then(outcome, follow(outputs[index], final && index === outputs.length - 1));
      }
    } else {
      outcome = follow(outputs[0], final);
      const call = node.type === 'callFunction' || node.type === 'callMacro';
      const writes = outputId !== undefined && node.type === 'setOutput' && node.properties.outputId === outputId;
      if (call || writes) {
        const include = (path?: PathFacts): PathFacts | undefined => path && {
          calls: call ? new Set(path.calls).add(node.id) : path.calls,
          missing: writes ? new Set() : path.missing,
          written: writes ? union(path.written, path.missing) : path.written,
        };
        outcome = { next: include(outcome.next), returned: include(outcome.returned) };
      }
    }
    active.delete(node.id);
    summaries.set(node.id, { final, outcome });
    return outcome;
  };
  try {
    const outcome = walk(entries[0], true);
    const result = alternatives(outcome.returned, outcome.next);
    if (!result || !groups.size) return { problem: '没有找到可写入的结束位置。' };
    const plan: BlueprintOutputPlan = { groups: [...groups.values()], hasLoop, hasEarlyReturn };
    return { plan, guaranteed: result.calls, missing: result.missing, written: result.written, incoming, visited };
  } catch (error) {
    if (error instanceof OutputRouteError) return { problem: error.message };
    throw error;
  }
}

export function blueprintOutputWriters(graph: BlueprintGraph, outputId: string) {
  return graph.nodes.filter(node => node.type === 'setOutput' && node.properties.outputId === outputId);
}

export function blueprintOutputCoverage(graph: BlueprintGraph, outputId: string) {
  const writers = blueprintOutputWriters(graph, outputId);
  const route = blueprintOutputRoute(graph, new Map(graph.nodes.map(node => [node.id, node])), outputId);
  const gaps = [...(route.missing ?? [])];
  const mixed = gaps.some(endpoint => route.written?.has(endpoint));
  const missingGroups = route.plan?.groups.map(group => group.filter(endpoint => route.missing?.has(endpoint))).filter(group => group.length);
  const repairPlan = route.plan && missingGroups?.length && !mixed && writers.length && writers.every(writer => route.visited?.has(writer.id))
    ? { ...route.plan, groups: missingGroups } : undefined;
  return { writers, problem: route.problem, gaps, gap: gaps[0], repairPlan };
}
