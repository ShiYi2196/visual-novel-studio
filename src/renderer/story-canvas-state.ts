import { targets, type Project, type StoryNode } from '../core/model';
import { sameProjectValue } from '../core/project-history';
import type { StoryContainerView } from '../core/story-graph';

export function sameStoryNodeProject(before: Project, next: Project, node: StoryNode) {
  if (before === next) return true;
  if (before.id !== next.id || before.entryId !== next.entryId || before.characters !== next.characters || before.variables !== next.variables
    || before.blueprints !== next.blueprints || before.timelinePresets !== next.timelinePresets || before.effects !== next.effects) return false;
  if (before.nodes === next.nodes) return true;
  return targets(node).every(port => {
    if (!port.target) return true;
    const oldTarget = before.nodes.find(item => item.id === port.target), newTarget = next.nodes.find(item => item.id === port.target);
    return oldTarget?.name === newTarget?.name && oldTarget?.sceneId === newTarget?.sceneId;
  });
}

export function sameStoryContainer(before: StoryContainerView, next: StoryContainerView) {
  if (before === next) return true;
  if (before.nodeIds.size !== next.nodeIds.size || [...before.nodeIds].some(id => !next.nodeIds.has(id))) return false;
  const { nodeIds: _beforeIds, ...oldView } = before, { nodeIds: _nextIds, ...newView } = next;
  return sameProjectValue(oldView, newView);
}

export function reuseStoryCanvasItems<Item extends { id: string }>(previous: readonly Item[], next: Item[]): Item[] {
  const byId = new Map(previous.map(item => [item.id, item]));
  return next.map(item => {
    const old = byId.get(item.id);
    return old && sameProjectValue(old, item) ? old : item;
  });
}
