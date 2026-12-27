import { cloneData } from "./project-mutation";
import { connectNode, makeId, newNode, targets, type Project, type StoryNode } from './model';
import { explorationProjectFormat, requireProjectFormat } from './project-format';
import { previewSceneObjects } from './scene-world';
import { addNodeToStoryGroup, pruneStoryGroups } from './story-groups';
import { remapStoryTransitionPorts } from './flow-transitions';
import { uiStoryPlaybackDeletionProblem } from './ui-story-playback-target';

export type ModulePlacement = 'above' | 'below';
export type ModuleKind = 'dialogue' | 'standalone';

export function createStoryModule(kind: ModuleKind, sceneId: string): StoryNode {
  const node = newNode('passage', sceneId);
  if (node.kind !== 'passage') throw new Error('无法创建剧情模块');
  node.name = kind === 'standalone' ? '新的独立演出' : '新的剧情';
  node.lines = [{ id: makeId('line'), text: '', actions: [], ...(kind === 'standalone' ? { silent: true } : {}) }];
  return node;
}

export function copyStoryModule(source: StoryNode): StoryNode {
  const node = cloneData(source);
  node.id = makeId('node');
  const ports = new Map<string, string>();
  function renewPorts(items: { id: string }[], prefix: string) {
    for (const item of items) {
      const id = makeId(prefix);
      ports.set(item.id, id);
      item.id = id;
    }
  }
  if (node.kind === 'passage') node.lines.forEach(line => { line.id = makeId('line'); });
  if (node.kind === 'choice') renewPorts(node.choices, 'option');
  if (node.kind === 'interaction') renewPorts(node.hotspots, 'hotspot');
  if (node.kind === 'exploration') {
    renewPorts(node.exits, 'exit');
    for (const exit of node.exits) if (exit.target === source.id) exit.target = node.id;
  }
  remapStoryTransitionPorts(node, ports);
  return node;
}

/** Insert in both the editor list and the ordinary execution path. */
export function insertStoryModule(project: Project, node: StoryNode, sceneId: string, anchorId?: string, placement: ModulePlacement = 'below') {
  const anchor = project.nodes.find(item => item.id === anchorId) ?? project.nodes.filter(item => item.sceneId === sceneId).at(-1);
  const targetSceneId = anchor?.sceneId ?? sceneId;
  if (node.kind === 'exploration' && node.exits.length) {
    const scene = project.scenes.find(item => item.id === targetSceneId);
    const objects = scene ? previewSceneObjects(project, scene) : [];
    const triggers = new Set(objects.filter(item => item.collision === 'trigger').map(item => item.id));
    const missing = node.exits.find(exit => !triggers.has(exit.objectId));
    if (missing) throw new Error(`探索出口「${missing.name}」需要原小章节的触发区。请确认粘贴位置和触发区设置，或在当前小章节新建自由探索。`);
  }
  node.sceneId = targetSceneId;
  const at = anchor ? project.nodes.indexOf(anchor) + (placement === 'below' ? 1 : 0) : project.nodes.length;
  node.x = anchor?.x ?? 80; node.y = (anchor?.y ?? 0) + (placement === 'above' ? -100 : 100);
  const successor = placement === 'above' ? anchor?.id : anchor && 'next' in anchor ? anchor.next : undefined;
  const canSplice = node.kind !== 'exploration' || !successor || node.exits.some(exit => exit.target === successor);
  if (canSplice && placement === 'above' && anchor) {
    project.nodes = project.nodes.map(item => targets(item).reduce((result, port) => port.target === anchor.id ? connectNode(result, port.port, node.id) : result, item));
    if (project.entryId === anchor.id) project.entryId = node.id;
  } else if (canSplice && anchor && ('next' in anchor || ['passage', 'start', 'set', 'call', 'chapterTitle'].includes(anchor.kind))) {
    project.nodes = project.nodes.map(item => item.id === anchor.id ? connectNode(item, 'next', node.id) : item);
  }
  if (node.kind === 'exploration') requireProjectFormat(project, explorationProjectFormat);
  else node = connectNode(node, 'next', successor);
  project.nodes.splice(at, 0, node);
  addNodeToStoryGroup(project, node.id, project.storyGroups?.find(group => anchor && group.nodeIds.includes(anchor.id))?.id);
  return node.id;
}

export function planStoryNodeRemoval(project: Project, removed: ReadonlySet<string>) {
  const successors = new Map<string, StoryNode>();
  const problem = uiStoryPlaybackDeletionProblem(project, removed);
  if (problem || !removed.size || !project.nodes.some(node => node.kind === 'exploration' && removed.has(node.id))) {
    return { problem, successors };
  }

  const byId = new Map(project.nodes.map(node => [node.id, node]));
  const incoming = new Set([project.entryId]);
  for (const node of project.nodes) {
    if (removed.has(node.id)) continue;
    for (const { target } of targets(node)) if (target && removed.has(target)) incoming.add(target);
  }
  for (const id of incoming) {
    const exploration = byId.get(id);
    if (!removed.has(id) || exploration?.kind !== 'exploration') continue;
    const pending = [id];
    const visited = new Set<string>();
    while (pending.length) {
      const currentId = pending.pop()!;
      if (visited.has(currentId)) continue;
      visited.add(currentId);
      const current = byId.get(currentId);
      if (!current) continue;
      if (!removed.has(currentId)) {
        if (successors.has(id)) {
          return { problem: `自由探索「${exploration.name}」有多个后续去向，请先改接通往它的连线或更换故事入口。`, successors };
        }
        successors.set(id, current);
        continue;
      }
      for (const { port, target } of targets(current)) {
        if (target && !(current.kind === 'call' && port === 'target')) pending.push(target);
      }
    }
  }
  return { problem, successors };
}

/** Removing an ordinary module reconnects its incoming paths to its successor. */
export function removeStoryModule(project: Project, id: string): boolean {
  const node = project.nodes.find(item => item.id === id);
  if (!node || node.kind === 'start') return false;
  const { problem, successors } = planStoryNodeRemoval(project, new Set([id]));
  if (problem) throw new Error(problem);
  const continuation = successors.get(id);
  const successor = 'next' in node && node.next !== id ? node.next : continuation?.id;
  if (project.entryId === id && !successor) return false;
  project.nodes = project.nodes.filter(item => item.id !== id).map(item => targets(item).reduce((result, port) => port.target === id ? connectNode(result, port.port, successor, continuation?.storyOwnerId) : result, item));
  if (project.entryId === id && successor) project.entryId = successor;
  pruneStoryGroups(project);
  return true;
}
