import type { BlueprintGraph, BlueprintLink, BlueprintNode } from './model';
import type { BlueprintBreakpoint, BlueprintDebugSnapshot } from './blueprint-debug';
import type { BlueprintTraceEntry } from './blueprint-trace';
import { sameProjectValue } from './project-history';

export type BlueprintNodeDebugPhase = 'none' | 'paused' | 'callStack' | 'executed';
export interface BlueprintNodeDebugView {
  hasBreakpoint: boolean;
  phase: BlueprintNodeDebugPhase;
  invocationId?: number;
}
export interface BlueprintGraphDebugOverlay {
  graphId: string;
  stale: boolean;
  staleReason?: string;
  phase?: BlueprintDebugSnapshot['phase'];
  nodes: ReadonlyMap<string, BlueprintNodeDebugView>;
  executedLinkIds: ReadonlySet<string>;
}

/** Only authoring geometry is ignored. Never compare just IDs or the debug packet revision. */
export function blueprintGraphSemanticsEqual(currentGraph: BlueprintGraph, compiledGraph?: BlueprintGraph): boolean {
  if (!compiledGraph) return false;
  const semantics = (graph: BlueprintGraph) => ({
    ...graph,
    nodes: graph.nodes.map(node => {
      const { x: _x, y: _y, collapsed: _collapsed, ...semantic } = node;
      return semantic;
    }),
  });
  return sameProjectValue(semantics(currentGraph), semantics(compiledGraph));
}

type Invocation = { invocationId: number; taskHandle?: string };
const belongsTo = (entry: BlueprintTraceEntry, invocation: Invocation) => entry.invocationId === invocation.invocationId && entry.taskHandle === invocation.taskHandle;
const cancelled = (entry: BlueprintTraceEntry) => entry.kind === 'stop' || entry.kind === 'return'
  || ['resume', 'wait', 'page'].includes(entry.kind) && /取消|cancel(?:led|ed|lation)?/i.test(entry.reason ?? '');

function executionLinks(graph: BlueprintGraph, nodes: ReadonlyMap<string, BlueprintNode>): BlueprintLink[] {
  return graph.links.filter(link => {
    const source = nodes.get(link.fromNodeId)?.pins.find(pin => pin.id === link.fromPinId);
    const target = nodes.get(link.toNodeId)?.pins.find(pin => pin.id === link.toPinId);
    return source?.dataType === 'exec' && source.direction === 'output' && target?.dataType === 'exec' && target.direction === 'input';
  });
}

function arrivedAt(entry: BlueprintTraceEntry, link: BlueprintLink, target: BlueprintNode): boolean {
  if (entry.nodeId !== link.toNodeId || entry.kind !== 'node') return false;
  const inputs = target.pins.filter(pin => pin.direction === 'input' && pin.dataType === 'exec');
  // Native checkpoints carry the entered exec pin in reason. An ambiguous multi-entry
  // node without this evidence must not turn a different incoming edge into a hit.
  return inputs.some(pin => pin.id === entry.reason) ? entry.reason === link.toPinId : inputs.length === 1 && inputs[0].id === link.toPinId;
}

/** Read-only, conservative evidence projection; it never evaluates a graph or stores a live runtime value. */
export function projectBlueprintDebugOverlay(
  graph: BlueprintGraph,
  points: readonly BlueprintBreakpoint[],
  snapshot?: BlueprintDebugSnapshot,
  compiledGraph?: BlueprintGraph,
): BlueprintGraphDebugOverlay {
  const byId = new Map(graph.nodes.map(node => [node.id, node]));
  const breakpoints = new Set(points.filter(point => point.graphId === graph.id && byId.has(point.nodeId)).map(point => point.nodeId));
  const nodes = new Map<string, BlueprintNodeDebugView>(graph.nodes.map(node => [node.id, { hasBreakpoint: breakpoints.has(node.id), phase: 'none' }]));
  const executedLinkIds = new Set<string>();
  const overlay: BlueprintGraphDebugOverlay = { graphId: graph.id, stale: false, nodes, executedLinkIds, ...(snapshot ? { phase: snapshot.phase } : {}) };
  if (!snapshot) return overlay;
  if (!blueprintGraphSemanticsEqual(graph, compiledGraph)) return {
    ...overlay, stale: true,
    staleReason: compiledGraph ? '本次试玩快照已过期，请重新试玩以恢复画布调试定位。' : '本次试玩快照中没有此蓝图，请重新试玩以恢复画布调试定位。',
  };

  const entries = [...snapshot.trace.entries].sort((a, b) => a.sequence - b.sequence);
  const paused = snapshot.phase === 'paused' ? snapshot.site : undefined;
  const latest = [...entries].reverse().find(entry => entry.graphId === graph.id && entry.invocationId !== undefined);
  const invocation: Invocation | undefined = paused ? { invocationId: paused.invocationId, taskHandle: paused.taskHandle }
    : latest?.invocationId !== undefined ? { invocationId: latest.invocationId, taskHandle: latest.taskHandle } : undefined;
  const mark = (id: string, phase: BlueprintNodeDebugPhase, invocationId?: number) => {
    const value = nodes.get(id);
    if (value) nodes.set(id, { ...value, phase, ...(invocationId !== undefined ? { invocationId } : {}) });
  };

  if (invocation) {
    const execution = executionLinks(graph, byId);
    const pending = new Map<string, BlueprintLink>();
    const visited = new Set<string>();
    let previousSequence: number | undefined;
    let pendingSource: string | undefined;
    const reset = () => { pending.clear(); pendingSource = undefined; };
    for (const entry of entries) {
      // Check the original stream, before filtering other invocations. Interleaved tasks
      // are legitimate; a missing/duplicate packet sequence is not evidence of a traversal.
      if (previousSequence !== undefined && entry.sequence !== previousSequence + 1) reset();
      previousSequence = entry.sequence;
      if (!belongsTo(entry, invocation)) {
        // A terminal record lacking invocation ownership cannot safely bridge two hits.
        if (entry.invocationId === undefined && entry.taskHandle === invocation.taskHandle && cancelled(entry)) reset();
        continue;
      }
      if (cancelled(entry)) { reset(); visited.clear(); continue; }
      if (entry.graphId !== graph.id) continue;
      const node = entry.nodeId && byId.get(entry.nodeId);
      if (entry.kind === 'input' && node && entry.sourceGraphId === graph.id && entry.sourceNodeId && entry.sourcePinId && entry.pinId) {
        for (const link of graph.links) {
          if (link.fromNodeId !== entry.sourceNodeId || link.fromPinId !== entry.sourcePinId || link.toNodeId !== entry.nodeId || link.toPinId !== entry.pinId) continue;
          const from = byId.get(link.fromNodeId)?.pins.find(pin => pin.id === link.fromPinId);
          const to = node.pins.find(pin => pin.id === link.toPinId);
          if (from && to && from.direction === 'output' && to.direction === 'input' && from.dataType !== 'exec' && to.dataType !== 'exec') executedLinkIds.add(link.id);
        }
      }
      if (!node) continue;
      if (entry.kind === 'node' || entry.kind === 'event') {
        if (snapshot.trace.dropped === 0) {
          for (const link of pending.values()) if (arrivedAt(entry, link, node)) executedLinkIds.add(link.id);
        }
        // Do not retain an old candidate across an unrelated checkpoint. This deliberately
        // under-highlights queued sequence branches rather than guessing which route ran.
        reset(); visited.add(node.id); mark(node.id, 'executed', invocation.invocationId);
        const outputs = node.pins.filter(pin => pin.direction === 'output' && pin.dataType === 'exec');
        if (snapshot.trace.dropped === 0 && outputs.length === 1) {
          const links = execution.filter(link => link.fromNodeId === node.id && link.fromPinId === outputs[0].id);
          if (links.length === 1) { pending.set(links[0].id, links[0]); pendingSource = node.id; }
        }
      } else if (entry.kind === 'branch' && snapshot.trace.dropped === 0 && visited.has(node.id)) {
        if (pendingSource !== node.id) reset();
        pendingSource = node.id;
        const links = execution.filter(link => link.fromNodeId === node.id && link.fromPinId === entry.pinId);
        if (links.length === 1) pending.set(links[0].id, links[0]);
      }
    }
  }

  if (paused) {
    // A child's callNodeId belongs to the preceding (caller) frame, not the child's graph.
    for (let index = 1; index < paused.stack.length; index++) {
      const caller = paused.stack[index - 1], child = paused.stack[index];
      if (caller.graphId === graph.id && child.callNodeId) mark(child.callNodeId, 'callStack', caller.id);
    }
    if (paused.graphId === graph.id) mark(paused.nodeId, 'paused', paused.invocationId);
  }
  return overlay;
}
