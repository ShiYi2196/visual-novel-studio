import { dataTablePreview } from './data-table-preview';
import { lowerBlueprintGraph } from './blueprints/lowering';
import { createBlueprintIrVm } from './blueprints/ir-vm';
import type { IrValue } from './blueprints/ir';
import { validBlueprintStateValue } from './blueprint-state';
import type { BlueprintTrialIssue, BlueprintTrialLocation, BlueprintTrialRequest } from './blueprint-trial-contract';
import type { BlueprintTraceEntry } from './blueprint-trace';
import type { BlueprintValue, VariableValue } from './model';

interface TrialValue {
  value: VariableValue;
  truncated?: boolean;
}

export interface BlueprintTrialReading extends TrialValue { linkId: string }

export interface BlueprintTrialCall {
  graphId: string;
  inputs: Record<string, TrialValue>;
  outputs?: Record<string, TrialValue>;
  writtenOutputs: string[];
}

function trialCallValues(values: Readonly<Record<string, IrValue>>): Record<string, TrialValue> {
  return Object.fromEntries(Object.entries(values).map(([key, raw]) => {
    const value = typeof raw === 'object' ? JSON.stringify(raw) : raw;
    return [key, typeof value === 'string' && value.length > 4000 ? { value: value.slice(0, 4000), truncated: true } : { value }];
  }));
}

export interface BlueprintTrialStep extends BlueprintTrialLocation {
  name: string;
  pinId?: string;
  pinName?: string;
  waitSeconds?: number;
  assignment?: { name: string; value: VariableValue };
  readings?: BlueprintTrialReading[];
  call?: BlueprintTrialCall;
  stopped?: boolean;
}

export interface BlueprintTrialResult {
  outputs: Record<string, BlueprintValue>;
  writtenOutputs: string[];
  steps: BlueprintTrialStep[];
  writes: { scope: 'project' | 'player'; variableId: string; initial: VariableValue; value: VariableValue }[];
  tableWrites?: { tableId: string; rowId: string; columnId: string; value: VariableValue }[];
  waitSeconds: number;
}

export interface BlueprintTrialFailure extends BlueprintTrialIssue {
  steps?: BlueprintTrialStep[];
  readings?: { name: string; value: VariableValue; truncated?: boolean }[];
}

export type BlueprintTrialResponse = { result: BlueprintTrialResult } | BlueprintTrialFailure;

class TrialError extends Error {
  constructor(readonly failure: BlueprintTrialFailure) { super(failure.problem); }
}

export function tryBlueprintTrial(request: BlueprintTrialRequest): BlueprintTrialResponse {
  try {
    return { result: runBlueprintTrial(request) };
  } catch (error) {
    return error instanceof TrialError ? error.failure : { problem: error instanceof Error ? error.message : String(error) };
  }
}

export function runBlueprintTrial(request: BlueprintTrialRequest): BlueprintTrialResult {
  const { graphId, blueprints, variables, inputs } = request;
  const programs = blueprints.map(graph => {
    const program = lowerBlueprintGraph(request, graph, { profile: 'preview-flow' });
    const diagnostic = program.diagnostics[0];
    if (diagnostic) {
      const node = graph.nodes.find(item => item.id === diagnostic.nodeId);
      const pin = node?.pins.find(item => item.id === diagnostic.pinId);
      throw new TrialError({
        problem: `「${graph.name}」${pin ? `的「${pin.name}」` : ''}${diagnostic.message}`,
        location: node && { graphId: graph.id, nodeId: node.id },
      });
    }
    return program;
  });
  const graphs = new Map(blueprints.map(graph => [graph.id, graph]));
  const nodes = new Map(blueprints.map(graph => [graph.id, new Map(graph.nodes.map(node => [node.id, node]))]));
  const links = new Map(blueprints.map(graph => [graph.id, new Map(graph.links.map(link => [JSON.stringify([link.toNodeId, link.toPinId]), link]))]));
  const declarations = new Map(variables.map(variable => [variable.id, variable]));
  const staged = new Map(variables.map(variable => [variable.id, variable.initial]));
  const steps: BlueprintTrialStep[] = [], writtenOutputs = new Set<string>();
  const calls = new Map<number, BlueprintTrialCall>();
  let stop: BlueprintTraceEntry | undefined;
  let checkpoint: BlueprintTrialStep | undefined;
  let invocation: number | undefined;
  const tables = dataTablePreview(request.dataTables ?? [], staged);
  const vm = createBlueprintIrVm(programs, {
    maxSteps: 10000,
    writeTable: tables.write,
    readState: (scope, key, request) => {
      if (scope === 'table') return tables.read(key, request);
      const variable = declarations.get(key);
      if (variable && scope === (variable.persistent ? 'player' : 'project')) return staged.get(key);
    },
    writeState: (scope, key, value) => {
      const variable = declarations.get(key);
      if (!variable || scope !== (variable.persistent ? 'player' : 'project') || !validBlueprintStateValue(variable.type, value)) return false;
      staged.set(key, value);
    },
    effect: () => false,
    onCallFrame: event => {
      if (event.phase === 'enter') {
        calls.set(event.invocationId, { graphId: event.graphId, inputs: trialCallValues(event.values), writtenOutputs: [] });
      } else {
        const call = calls.get(event.invocationId);
        if (call) call.outputs = trialCallValues(event.values);
      }
    },
    onDebugPacket: packet => {
      for (const entry of packet.entries) {
        if (entry.kind === 'stop') { stop = entry; continue; }
        if (entry.kind === 'output') continue;
        if (entry.kind === 'enter') {
          const child = entry.stack.at(-1);
          if (checkpoint && child && child.parentId === invocation && child.callNodeId === checkpoint.nodeId) {
            checkpoint.call = calls.get(child.id);
          }
          checkpoint = undefined;
          continue;
        }
        if (entry.kind === 'input') {
          if (!checkpoint || checkpoint.graphId !== entry.graphId || invocation !== entry.invocationId
            || entry.sourceGraphId !== entry.graphId || entry.value === undefined || !entry.nodeId || !entry.pinId) continue;
          const link = links.get(checkpoint.graphId)?.get(JSON.stringify([entry.nodeId, entry.pinId]));
          if (!link || link.fromNodeId !== entry.sourceNodeId || link.fromPinId !== entry.sourcePinId) continue;
          (checkpoint.readings ??= []).push({ linkId: link.id, value: entry.value, ...(entry.valueTruncated && { truncated: true }) });
          continue;
        }
        if (entry.kind !== 'branch' && entry.kind !== 'write') checkpoint = undefined;
        if (!entry.graphId || !entry.nodeId) continue;
        const node = nodes.get(entry.graphId)?.get(entry.nodeId);
        if (!node) continue;
        const step = checkpoint?.graphId === entry.graphId && checkpoint.nodeId === node.id && invocation === entry.invocationId
          ? checkpoint : { graphId: entry.graphId, nodeId: node.id, name: node.name };
        if (entry.kind === 'branch') {
          const pin = node.pins.find(pin => pin.id === entry.pinId && pin.direction === 'output' && pin.dataType === 'exec');
          if (!pin) continue;
          steps.push({ ...step, pinId: pin.id, pinName: pin.name });
          checkpoint = undefined;
        } else if (entry.kind === 'write' && entry.variableId && entry.value !== undefined) {
          const target = entry.scope === 'call'
            ? graphs.get(entry.graphId)?.localVariables?.find(variable => variable.id === entry.variableId)
            : declarations.get(entry.variableId);
          steps.push({ ...step, assignment: { name: target?.name ?? entry.variableId, value: entry.value } });
          checkpoint = undefined;
        } else if (entry.kind === 'event' || entry.kind === 'node') {
          checkpoint = step;
          invocation = entry.invocationId;
          if (['branch', 'switchValue', 'forLoop', 'setVariable'].includes(node.type)) continue;
          if (node.type === 'setOutput') {
            const outputId = String(node.properties.outputId);
            if (entry.graphId === graphId) writtenOutputs.add(outputId);
            else if (entry.invocationId !== undefined) {
              const call = calls.get(entry.invocationId);
              if (call && !call.writtenOutputs.includes(outputId)) call.writtenOutputs.push(outputId);
            }
          }
          steps.push(step);
        }
      }
    },
  });
  let result = vm.start(graphId, inputs, { sessionId: `trial:${graphId}` });
  while (result.status === 'waiting') {
    const waiting = result.continuation.waitingOn;
    if (waiting?.kind !== 'time' || waiting.untilElapsed === undefined) throw new Error('试算只能跳过普通时间等待。');
    const step = steps.at(-1);
    if (step) step.waitSeconds = waiting.untilElapsed;
    result = vm.resume(result.continuation);
  }
  if (result.status !== 'completed') {
    const problem = result.error?.message ?? '试算未能完成。';
    if ((result.continuation.steps ?? 0) > (result.continuation.maxSteps ?? Infinity)) {
      throw new TrialError({ problem: `${problem}请检查循环次数或缩小试算范围。`, steps });
    }
    if (checkpoint && checkpoint.graphId === stop?.graphId && checkpoint.nodeId === stop.nodeId && invocation === stop.invocationId) {
      checkpoint.stopped = true;
      if (steps.at(-1) !== checkpoint) steps.push(checkpoint);
    }
    const owner = stop?.graphId;
    const nodeId = stop?.sourceGraphId === owner ? stop?.sourceNodeId ?? stop?.nodeId : stop?.nodeId;
    const node = owner && nodeId ? nodes.get(owner)?.get(nodeId) : undefined;
    if (!owner || !node) throw new TrialError({ problem, steps });
    const observed = new Map(checkpoint?.stopped ? checkpoint.readings?.map(reading => [reading.linkId, reading]) : []);
    const readings = node.pins.flatMap(pin => {
      const link = links.get(owner)?.get(JSON.stringify([node.id, pin.id]));
      const reading = link && observed.get(link.id);
      return reading ? [{ name: pin.name, value: reading.value, truncated: reading.truncated }] : [];
    });
    throw new TrialError({ problem, steps, location: { graphId: owner, nodeId: node.id }, readings });
  }
  const waitSeconds = result.continuation.elapsed ?? 0;
  if (!Number.isFinite(waitSeconds)) throw new Error('累计等待时长超出范围。');
  const writes: BlueprintTrialResult['writes'] = [];
  for (const variable of variables) {
    const value = staged.get(variable.id);
    if (value !== undefined && value !== variable.initial) writes.push({ scope: variable.persistent ? 'player' : 'project', variableId: variable.id, initial: variable.initial, value });
  }
  const tableWrites = [...tables.changes].map(([key, value]) => {
    const [tableId, rowId, columnId] = key.split('/');
    return { tableId, rowId, columnId, value };
  });
  return { outputs: result.outputs as Record<string, BlueprintValue>, writtenOutputs: [...writtenOutputs], steps, writes, waitSeconds,
    ...(tableWrites.length && { tableWrites }) };
}
