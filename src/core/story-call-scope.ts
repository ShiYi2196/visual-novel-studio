import type { Project, StoryNode } from './model';

export type StoryCallScope = NonNullable<Extract<StoryNode, { kind: 'call' }>['callScope']>;
export interface StoryCallFrame { callId: string; next?: string; scope?: StoryCallScope }

export function storyCallMembers(project: Pick<Project, 'nodes' | 'scenes' | 'chapters'>, scope: StoryCallScope): Set<string> {
  if (scope.kind === 'scene') return new Set(project.nodes.filter(node => node.sceneId === scope.id).map(node => node.id));
  if (scope.kind === 'chapter') {
    const scenes = new Set(project.scenes.filter(scene => scene.chapterId === scope.id).map(scene => scene.id));
    return new Set(project.nodes.filter(node => scenes.has(node.sceneId)).map(node => node.id));
  }
  const owner = project.nodes.find(node => node.id === scope.id);
  if (!owner) return new Set();
  const members = new Set(project.nodes.filter(node => node.id === scope.id || node.storyOwnerId === scope.id).map(node => node.id));
  if (project.nodes.some(node => node.storyOwnerId === scope.id)) return members;
  const start = project.nodes.indexOf(owner);
  for (const node of project.nodes.slice(start + 1)) {
    if (node.sceneId !== owner.sceneId || node.textHeading !== false || node.storyOwnerId) break;
    members.add(node.id);
  }
  return members;
}

export function storyCallScopeProblem(project: Pick<Project, 'nodes' | 'scenes' | 'chapters'>, node: Extract<StoryNode, { kind: 'call' }>): string | undefined {
  const scope = node.callScope;
  if (!scope) return;
  const exists = scope.kind === 'passage' ? project.nodes.some(item => item.id === scope.id)
    : scope.kind === 'scene' ? project.scenes.some(item => item.id === scope.id) : project.chapters.some(item => item.id === scope.id);
  if (!exists) return '剧本调用的范围已不存在，请重新选择段落、小章节或章节。';
  if (!node.target || !storyCallMembers(project, scope).has(node.target)) return '剧本调用入口不属于指定范围，请重新选择调用目标。';
}

export function createStoryCallFlow(project: Pick<Project, 'nodes' | 'scenes' | 'chapters'>) {
  const scopes = new Map<string, Set<string>>();
  const members = (scope: StoryCallScope) => {
    const key = `${scope.kind}:${scope.id}`;
    let result = scopes.get(key);
    if (!result) { result = storyCallMembers(project, scope); scopes.set(key, result); }
    return result;
  };
  const move = (target: string | undefined, source: readonly StoryCallFrame[]) => {
    const stack = [...source];
    while (stack.length) {
      const frame = stack.at(-1)!;
      if (!frame.scope || target && members(frame.scope).has(target)) break;
      stack.pop();
      target = frame.next;
    }
    return { target, stack };
  };
  return {
    members,
    move,
    enter: (node: Extract<StoryNode, { kind: 'call' }>, stack: readonly StoryCallFrame[]) => ({ target: node.target, stack: [...stack, { callId: node.id, next: node.next, scope: node.callScope }] }),
    leave: (stack: readonly StoryCallFrame[]) => move(stack.at(-1)?.next, stack.slice(0, -1)),
  };
}
