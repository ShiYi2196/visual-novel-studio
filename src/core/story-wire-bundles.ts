import type { StoryGraphWire } from './story-graph';

export function bundleStoryWires(wires: readonly StoryGraphWire[]): (StoryGraphWire & { routes?: StoryGraphWire[] })[] {
  const eligible = (wire: StoryGraphWire) => !wire.readonly && !!wire.storySource && !!wire.storyPort;
  const endpointKey = (wire: StoryGraphWire) => JSON.stringify([wire.source, wire.target]);
  const groups = new Map<string, StoryGraphWire[]>();
  for (const wire of wires) {
    if (!eligible(wire)) continue;
    const key = endpointKey(wire), routes = groups.get(key);
    if (routes) routes.push(wire);
    else groups.set(key, [wire]);
  }
  const included = new Set<string>();
  return wires.flatMap(wire => {
    if (!eligible(wire)) return [wire];
    const key = endpointKey(wire), routes = groups.get(key)!;
    if (routes.length < 2) return [wire];
    if (included.has(key)) return [];
    included.add(key);
    const caption = `${routes.length} 条路线`;
    const examples = routes.slice(0, 3).map(route => route.label).join('；');
    return [{ id: `story:bundle:${encodeURIComponent(wire.source)}:${encodeURIComponent(wire.target)}`,
      source: wire.source, target: wire.target, sourceHandle: wire.sourceHandle, targetHandle: wire.targetHandle,
      caption, label: `${caption}：${examples}${routes.length > 3 ? '；…' : ''}`, readonly: true, routes }];
  });
}
