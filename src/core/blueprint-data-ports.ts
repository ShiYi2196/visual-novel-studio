import type { BlueprintGraph } from './model';

function dataDestinations(graph: BlueprintGraph) {
  const nodes = new Map(graph.nodes.map(node => [node.id, node]));
  const destinations = new Map<string, string[]>();
  for (const link of graph.links) {
    if (nodes.get(link.fromNodeId)?.pins.find(pin => pin.id === link.fromPinId)?.dataType === 'exec') continue;
    const outgoing = destinations.get(link.fromNodeId);
    if (outgoing) outgoing.push(link.toNodeId);
    else destinations.set(link.fromNodeId, [link.toNodeId]);
  }
  return destinations;
}

export function blueprintDataConnectionCycles(graph: BlueprintGraph, fromNodeId: string, toNodeId: string) {
  const destinations = dataDestinations(graph), seen = new Set<string>();
  const reaches = (id: string): boolean => {
    if (id === fromNodeId) return true;
    if (seen.has(id)) return false;
    seen.add(id);
    return destinations.get(id)?.some(reaches) ?? false;
  };
  return reaches(toNodeId);
}

export function blueprintDataCycleNode(graph: BlueprintGraph) {
  const destinations = dataDestinations(graph), visited = new Set<string>(), active = new Set<string>();
  const visit = (id: string): boolean => {
    if (active.has(id)) return true;
    if (visited.has(id)) return false;
    active.add(id);
    if (destinations.get(id)?.some(visit)) return true;
    active.delete(id);
    visited.add(id);
    return false;
  };
  return graph.nodes.find(node => visit(node.id));
}
