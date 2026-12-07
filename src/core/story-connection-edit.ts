import { connectNode, targets, type Project } from './model';
import { storyGroupIndex } from './story-groups';

export interface StoryConnectionTarget {
  id: string;
  label: string;
}

export interface StoryConnectionEndpoint {
  sourceId: string;
  port: string;
  targetId?: string;
}

export function storyConnectionTargets(project: Project): StoryConnectionTarget[] {
  const chapters = new Map(project.chapters.map(chapter => [chapter.id, chapter.name]));
  const scenes = new Map(project.scenes.map(scene => [scene.id, scene]));
  const groups = storyGroupIndex(project);
  const options = project.nodes.filter(node => node.kind !== 'start').map(node => {
    const scene = scenes.get(node.sceneId);
    return { id: node.id, label: [scene && chapters.get(scene.chapterId), scene?.name,
      ...groups.ancestors(groups.nodeGroup.get(node.id)).map(group => group.name), node.name || '未命名节点'].filter(Boolean).join(' / ') };
  });
  const counts = new Map<string, number>();
  for (const option of options) counts.set(option.label, (counts.get(option.label) ?? 0) + 1);
  return options.map(option => counts.get(option.label)! > 1 ? { ...option, label: `${option.label}【${option.id}】` } : option);
}

export function setStoryConnectionTarget(project: Project, sourceId: string, port: string, targetId?: string): boolean {
  const position = project.nodes.findIndex(node => node.id === sourceId);
  if (position < 0) throw new Error('来源剧情节点已不存在。');
  const source = project.nodes[position];
  const output = targets(source).find(item => item.port === port);
  if (!output) throw new Error('请选择来源节点的有效剧情出口。');
  if (targetId !== undefined && !project.nodes.some(node => node.id === targetId && node.kind !== 'start')) throw new Error('请选择仍存在的具体剧情节点，流程起点不能作为跳转目标。');
  if (output.target === targetId) return false;
  const connectable = source.kind === 'chapterTitle' && port === 'next' ? { ...source, next: source.next } : source;
  project.nodes[position] = connectNode(connectable, port, targetId, project.nodes.find(node => node.id === targetId)?.storyOwnerId);
  return true;
}

export function storyConnectionMoveProblem(project: Project, previous: StoryConnectionEndpoint, next: StoryConnectionEndpoint): string | undefined {
  const previousSource = project.nodes.find(node => node.id === previous.sourceId);
  if (!previousSource) return '原连线的来源节点已不存在，请重新选择连线。';
  const previousOutput = targets(previousSource).find(item => item.port === previous.port);
  if (!previousOutput) return '原连线的出口已不存在，请重新选择连线。';
  if (previousOutput.target !== previous.targetId) return '原连线已改变，请重新选择后再改接。';
  const nextSource = project.nodes.find(node => node.id === next.sourceId);
  if (!nextSource) return '新的来源剧情节点已不存在。';
  const nextOutput = targets(nextSource).find(item => item.port === next.port);
  if (!nextOutput) return '请选择新的来源节点的有效剧情出口。';
  if (next.targetId !== undefined && !project.nodes.some(node => node.id === next.targetId && node.kind !== 'start')) return '请选择仍存在的具体剧情节点，流程起点不能作为跳转目标。';
  if ((previous.sourceId !== next.sourceId || previous.port !== next.port) && nextOutput.target !== undefined) return '该来源出口已经连接其他路线，请选择空闲出口或改接它原有的连线。';
  return undefined;
}

export function moveStoryConnection(project: Project, previous: StoryConnectionEndpoint, next: StoryConnectionEndpoint): boolean {
  const problem = storyConnectionMoveProblem(project, previous, next);
  if (problem) throw new Error(problem);
  if (previous.sourceId === next.sourceId && previous.port === next.port) return setStoryConnectionTarget(project, next.sourceId, next.port, next.targetId);
  const disconnected = setStoryConnectionTarget(project, previous.sourceId, previous.port);
  const connected = setStoryConnectionTarget(project, next.sourceId, next.port, next.targetId);
  return disconnected || connected;
}
