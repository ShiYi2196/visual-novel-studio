import type { TimelineLifetime } from './performance-timeline';

export interface TimelineLifetimeLane {
  key: string;
  row: TimelineLifetime;
  children: TimelineLifetimeLane[];
}

export function timelineLifetimeLanes(rows: readonly TimelineLifetime[], callNodeIds: ReadonlySet<string>) {
  const roots: TimelineLifetimeLane[] = [], parents: TimelineLifetimeLane[] = [];
  for (const row of rows) {
    if (callNodeIds.has(row.nodeId)) continue;
    const depth = row.depth ?? 0;
    const lane: TimelineLifetimeLane = { key: JSON.stringify([row.nodeId, row.instanceId]), row, children: [] };
    (depth ? parents[depth - 1].children : roots).push(lane);
    parents.length = depth;
    parents.push(lane);
  }
  return roots;
}

export function visibleLifetimeLanes(roots: readonly TimelineLifetimeLane[], expanded: ReadonlySet<string>) {
  const visible: TimelineLifetimeLane[] = [];
  const visit = (lane: TimelineLifetimeLane) => {
    visible.push(lane);
    if (expanded.has(lane.key)) lane.children.forEach(visit);
  };
  roots.forEach(visit);
  return visible;
}

export function toggleLifetimeLane(expanded: ReadonlySet<string>, lane: TimelineLifetimeLane): ReadonlySet<string> {
  if (!lane.children.length) return expanded;
  const next = new Set(expanded);
  if (!next.has(lane.key)) return next.add(lane.key);
  const close = (entry: TimelineLifetimeLane) => { next.delete(entry.key); entry.children.forEach(close); };
  close(lane);
  return next;
}
