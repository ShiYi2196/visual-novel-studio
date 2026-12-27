import type { RuntimeEvent } from './bridge';
import type { Project } from './model';
import { sameProjectValue } from './project-history';

export type InteractionLocation = { nodeId: string; hotspotId: string; field: 'condition' | 'object' | 'area' };

function uniqueRegion(project: Project, nodeId: string, hotspotId: string) {
  const nodes = project.nodes.filter(node => node.id === nodeId);
  if (nodes.length !== 1 || nodes[0].kind !== 'interaction') return;
  const matches = nodes[0].hotspots.filter(item => item.id === hotspotId);
  if (matches.length === 1) return matches[0];
}

export function currentInteractionLocation(snapshot: Project, current: Project, position: RuntimeEvent | undefined, hotspotId: string): InteractionLocation | undefined {
  if (!position?.nodeId || position.kind !== 'position' || snapshot.id !== current.id) return;
  const nodeId = position.nodeId;
  const matches = position.hotspots?.filter(item => item.id === hotspotId);
  if (matches?.length !== 1) return;
  const before = uniqueRegion(snapshot, nodeId, hotspotId);
  if (!before || !sameProjectValue(before, uniqueRegion(current, nodeId, hotspotId))) return;
  const { status } = matches[0];
  return { nodeId, hotspotId, field: status === 'available' ? 'area' : status === 'object' ? 'object' : 'condition' };
}
