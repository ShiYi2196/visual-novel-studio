import type { BlueprintGraph, BlueprintNode, Project } from './model';
import { projectGraphs } from './project-resources';
import { ownsUiEventGraph, uiPageLifecycleHandlers, uiPageShowGraphIds } from './ui-logic';
import type { UiPageLifecyclePhase } from './ui-page-interface';

export type UiPageEventPhase = UiPageLifecyclePhase | 'show';
export interface UiEventPort { nodeId: string; pinId: string }
export interface UiEventListRow {
  node: BlueprintNode;
  incoming: UiEventPort;
  reference?: string;
  branches: { label: string; list: UiEventList }[];
}
export interface UiEventList { rows: UiEventListRow[]; tail?: UiEventPort }

export function uiPageEventEntries(project: Project, pageId: string, phase: UiPageEventPhase) {
  const graphs = projectGraphs(project);
  const handlers = phase === 'show'
    ? uiPageShowGraphIds(project, pageId).map(graphId => ({ graphId, nodeId: graphs.find(graph => graph.id === graphId)?.nodes.find(node => node.type === 'event')?.id }))
    : uiPageLifecycleHandlers(project, pageId, phase);
  return handlers.flatMap(handler => {
    const graph = graphs.find(graph => graph.id === handler.graphId);
    if (!graph) return [];
    const node = graph.nodes.find(node => node.id === handler.nodeId);
    return [{ graph, node, editable: ownsUiEventGraph(project, graph, pageId) && !graph.script && !graph.native && !graph.componentDefinition }];
  });
}

export function uiEventExecPins(node: BlueprintNode, direction: 'input' | 'output') {
  return node.pins.filter(pin => pin.dataType === 'exec' && pin.direction === direction);
}

export function uiEventExecutionLinks(graph: BlueprintGraph) {
  const outputs = new Set(graph.nodes.flatMap(node => uiEventExecPins(node, 'output').map(pin => node.id + ':' + pin.id)));
  return graph.links.filter(link => outputs.has(link.fromNodeId + ':' + link.fromPinId));
}

export function uiPageEventList(graph: BlueprintGraph, entryId: string): UiEventList {
  const nodes = new Map(graph.nodes.map(node => [node.id, node]));
  const links = uiEventExecutionLinks(graph), seen = new Set([entryId]);
  const walk = (start: UiEventPort, depth: number): UiEventList => {
    const rows: UiEventListRow[] = [];
    let incoming = start;
    while (true) {
      const outgoing = links.filter(link => link.fromNodeId === incoming.nodeId && link.fromPinId === incoming.pinId);
      if (!outgoing.length) return { rows, tail: incoming };
      const link = outgoing[0], node = nodes.get(link.toNodeId);
      if (!node) return { rows };
      const reference = outgoing.length > 1 ? '此出口有多条连线'
        : seen.has(node.id) ? '回到已有节点'
        : links.filter(item => item.toNodeId === node.id).length > 1 ? '多条路线汇合'
        : uiEventExecPins(node, 'input').length !== 1 ? '多入口子流程'
        : depth >= 8 || seen.size >= 256 ? '展开层级较深' : undefined;
      const row: UiEventListRow = { node, incoming, reference, branches: [] };
      rows.push(row);
      if (reference) return { rows };
      seen.add(node.id);
      const outputs = uiEventExecPins(node, 'output');
      if (outputs.length === 1) { incoming = { nodeId: node.id, pinId: outputs[0].id }; continue; }
      row.branches = outputs.map(pin => ({ label: pin.name, list: walk({ nodeId: node.id, pinId: pin.id }, depth + 1) }));
      return { rows };
    }
  };
  const entry = nodes.get(entryId), output = entry && uiEventExecPins(entry, 'output')[0];
  return output ? walk({ nodeId: entryId, pinId: output.id }, 0) : { rows: [] };
}
