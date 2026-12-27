import { storyTransitionPorts } from './flow-transitions';
import type { Project, StoryNode } from './model';

type Interaction = Extract<StoryNode, { kind: 'interaction' }>;

function interactionParents(project: Project, interaction: Interaction) {
  const incoming = new Map<string, Set<StoryNode>>();
  for (const source of project.nodes) {
    for (const { target } of storyTransitionPorts(source, project)) {
      if (!target) continue;
      const sources = incoming.get(target) ?? new Set<StoryNode>();
      sources.add(source);
      incoming.set(target, sources);
    }
  }
  const clicks = new Set(interaction.hotspots.map(hotspot => hotspot.target));
  clicks.delete(interaction.cancel);
  clicks.delete(interaction.timeout);
  const fromClicksOnly = (source: StoryNode) => {
    if (source.id === interaction.id) return clicks.has(source.id);
    const seen = new Set<string>();
    const pending = [source];
    while (pending.length) {
      const current = pending.pop()!;
      if (seen.has(current.id)) continue;
      seen.add(current.id);
      const parents = incoming.get(current.id);
      if (current.kind !== 'passage' || current.id === project.entryId || !parents?.size) return false;
      for (const parent of parents) {
        if (parent.id !== interaction.id) pending.push(parent);
        else if (!clicks.has(current.id)) return false;
      }
    }
    return true;
  };
  const entrances = [...(incoming.get(interaction.id) ?? [])].filter(source => !fromClicksOnly(source));
  incoming.set(interaction.id, new Set(entrances));
  return incoming;
}

export function interactionEntry(project: Project, interaction: Interaction) {
  if (project.entryId === interaction.id) return;
  const parents = interactionParents(project, interaction).get(interaction.id)!;
  if (parents.size !== 1) return;
  const [entry] = parents;
  if (entry.kind === 'passage') return entry;
}

export function interactionReferencePassage(project: Project, interaction: Interaction) {
  if (project.entryId === interaction.id) return;
  const incoming = interactionParents(project, interaction);
  const order = new Map(project.nodes.map((node, index) => [node.id, index]));
  const visited = new Set([interaction.id]);
  let pending = [interaction.id];
  while (pending.length) {
    const next: string[] = [];
    let passage: Extract<StoryNode, { kind: 'passage' }> | undefined;
    for (const id of pending) for (const parent of incoming.get(id) ?? []) {
      if (visited.has(parent.id)) continue;
      visited.add(parent.id);
      next.push(parent.id);
      if (parent.kind === 'passage' && (!passage || order.get(parent.id)! < order.get(passage.id)!)) passage = parent;
    }
    if (passage) return passage;
    pending = next;
  }
}
