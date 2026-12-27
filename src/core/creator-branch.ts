import { storyTransition, storyTransitionPorts } from './flow-transitions';
import { newNode, type Project, type StoryNode } from './model';
import { addNodeToStoryGroup } from './story-groups';

export function insideControlBlock(project: Project, source: StoryNode, branches?: ReadonlySet<string>) {
  const endings = new Set<string>();
  for (const node of project.nodes) {
    if (node.sceneId !== source.sceneId) continue;
    if (node.id === source.id && !branches) return endings.size > 0;
    if (endings.size && (node.id === source.id || branches?.has(node.id))) return true;
    endings.delete(node.id);
    if (node.kind === 'condition' && node.textBlock) endings.add(node.textBlock.endId);
  }
  return false;
}

export function creatorBranchPoint(project: Project, passageId: string, label: '选择' | '点击互动') {
  const index = project.nodes.findIndex(node => node.id === passageId);
  const passage = project.nodes[index];
  if (passage?.kind !== 'passage' || !passage.lines.some(line => !line.silent)) return '请选择含有台词或旁白的普通段落。';
  if (passage.storyOwnerId && passage.storyOwnerId !== passage.id || insideControlBlock(project, passage)) return `这段剧情属于剧本控制块或调用范围，请在独立段落中添加${label}。`;
  if (!storyTransitionPorts(passage, project).some(exit => exit.port === 'next')) return `这段剧情会直接返回标题，不能在末尾添加${label}。`;
  if (storyTransition(passage, 'next') || passage.lines.at(-1)?.playback?.transition) return `段落出口已有过渡，请先在剧情图中处理过渡，再添加${label}。`;
  const next = project.nodes.find(node => node.id === passage.next);
  if (!next || next.kind === 'start' || next.id === passage.id) return '请先把段落连接到有效的后续剧情或结尾。';
  const group = project.storyGroups?.find(item => item.nodeIds.includes(passageId));
  if (!project.scenes.some(scene => scene.id === passage.sceneId) || group && group.sceneId !== passage.sceneId) return '段落所属小章节或剧情组无效，请先修复。';
  return { passage, index, next, groupId: group?.id, label };
}

type BranchPoint = Exclude<ReturnType<typeof creatorBranchPoint>, string>;

export function creatorBranchLayout(project: Project, { passage, next, label }: BranchPoint) {
  const used = new Set([...project.nodes, ...project.variables].map(item => item.name.trim().split(' · ', 1)[0]));
  let number = 1;
  while (used.has(`${label} ${number}`)) number++;
  const title = `${label} ${number}`;
  const bottom = project.nodes.reduce((height, node) => node.sceneId === passage.sceneId ? Math.max(height, node.y) : height, passage.y);
  const additions: StoryNode[] = [];
  function create<Kind extends 'choice' | 'interaction' | 'set' | 'passage' | 'condition'>(kind: Kind, column: number, row: number, suffix?: string, variableId?: string) {
    const node = newNode(kind, passage.sceneId, variableId);
    node.name = suffix ? `${title} · ${suffix}` : title;
    node.x = passage.x + column * 400;
    node.y = bottom + 330 + row * 320;
    node.textHeading = false;
    if (passage.storyOwnerId) node.storyOwnerId = passage.storyOwnerId;
    additions.push(node);
    return node as Extract<StoryNode, { kind: Kind }>;
  }
  function reply(column: number, row: number, suffix: string, text: string) {
    const node = create('passage', column, row, suffix);
    node.lines[0].text = text;
    node.next = next.id;
    return node.id;
  }
  return { title, create, reply, additions };
}

export function attachCreatorBranch(project: Project, { passage, index, groupId }: BranchPoint, additions: StoryNode[]): string {
  passage.next = additions[0].id;
  project.nodes.splice(index + 1, 0, ...additions);
  for (const node of additions) addNodeToStoryGroup(project, node.id, groupId);
  return passage.next;
}
