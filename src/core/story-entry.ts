import type { BlueprintNode, Project, StoryNode } from './model';
import { storyEntryTransitionSchema, type StoryEntryTarget, type StoryEntryTransition } from './new-game-schema';

export function storyEntryTransition(properties: Record<string, unknown>): StoryEntryTransition | undefined {
  if (properties.entryTransition === undefined) return;
  try { return storyEntryTransitionSchema.parse(JSON.parse(String(properties.entryTransition))); } catch { return; }
}

export function storyEntryTarget(properties: Record<string, unknown>): StoryEntryTarget | undefined {
  const kind = properties.targetKind;
  const id = kind === 'chapter' ? properties.chapterId : kind === 'scene' ? properties.sceneId : properties.nodeId;
  return (kind === 'chapter' || kind === 'scene' || kind === 'passage') && typeof id === 'string' && !!id ? { kind, id } : undefined;
}

export function resolveStoryEntry(project: Pick<Project, 'nodes' | 'scenes' | 'chapters'>, target: StoryEntryTarget): { node?: StoryNode; problem?: string } {
  if (target.kind === 'passage') {
    const node = project.nodes.find(node => node.id === target.id && node.kind === 'passage');
    return node ? { node } : { problem: '所选剧情段落不存在或已改为其他节点。' };
  }
  const sceneIds = target.kind === 'scene' ? project.scenes.filter(scene => scene.id === target.id).map(scene => scene.id)
    : project.chapters.some(chapter => chapter.id === target.id) ? project.scenes.filter(scene => scene.chapterId === target.id).map(scene => scene.id) : [];
  if (!sceneIds.length) return { problem: target.kind === 'chapter' ? '所选章节不存在或尚无小章节。' : '所选小章节不存在。' };
  const members = project.nodes.filter(node => sceneIds.includes(node.sceneId));
  if (!members.length) return { problem: '所选目录尚无剧情入口。' };
  const firstScene = sceneIds[0];
  const candidates = members.filter(node => node.sceneId === firstScene);
  const starts = candidates.filter(node => node.kind === 'start');
  if (starts.length > 1) return { problem: '所选目录的首个小章节有多个开始节点，无法确定入口。' };
  const node = starts[0] ?? candidates.find(node => node.kind === 'passage' && node.textHeading !== false && !node.storyOwnerId);
  return node ? { node } : { problem: '所选目录没有开始节点或具名剧情段落，请先补齐入口。' };
}

export function setStoryEntryTarget(node: BlueprintNode, target?: StoryEntryTarget) {
  delete node.properties.chapterId;
  delete node.properties.sceneId;
  delete node.properties.nodeId;
  if (!target) { delete node.properties.targetKind; return; }
  node.properties.targetKind = target.kind;
  node.properties[target.kind === 'chapter' ? 'chapterId' : target.kind === 'scene' ? 'sceneId' : 'nodeId'] = target.id;
}
