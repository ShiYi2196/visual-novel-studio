import { storyTransitionPorts } from './flow-transitions';
import type { PassageNode, Project, StoryNode } from './model';
import { projectShape } from './project-references';
import { visitReferences } from './reference-shapes';

type JumpNode = Extract<StoryNode, { kind: 'jump' }>;

export interface ScriptModuleExitIndex {
  inlineJumpByPassageId: ReadonlyMap<string, JumpNode>;
  passageIdByInlineJumpId: ReadonlyMap<string, string>;
}

export type ScriptModuleExit =
  | { sourceId: string; port: 'next'; passageId?: never }
  | { sourceId: string; port: 'target'; passageId?: string };

export function scriptModuleExitIndex(project: Project): ScriptModuleExitIndex {
  const inlineJumpByPassageId = new Map<string, JumpNode>();
  const passageIdByInlineJumpId = new Map<string, string>();
  const index = { inlineJumpByPassageId, passageIdByInlineJumpId };
  const previousByScene = new Map<string, number>();
  const seenIds = new Set<string>();
  const duplicateIds = new Set<string>();
  const candidates = new Map<string, { jump: JumpNode; passage: PassageNode; passageIndex: number }>();

  project.nodes.forEach((node, nodeIndex) => {
    if (seenIds.has(node.id)) duplicateIds.add(node.id);
    seenIds.add(node.id);
    const passageIndex = previousByScene.get(node.sceneId);
    previousByScene.set(node.sceneId, nodeIndex);
    if (node.kind !== 'jump' || passageIndex === undefined) return;
    const passage = project.nodes[passageIndex];
    if (passage.kind === 'passage' && passage.next === node.id && passage.lines.some(line => !line.silent)) {
      candidates.set(node.id, { jump: node, passage, passageIndex });
    }
  });
  if (!candidates.size) return index;

  visitReferences(project, projectShape, ({ kind, role, id, path }) => {
    if (kind !== 'node' || role !== 'use') return;
    const candidate = candidates.get(id);
    if (candidate && !(path.length === 3 && path[0] === 'nodes' && path[1] === candidate.passageIndex && path[2] === 'next')) {
      candidates.delete(id);
    }
  }, { defines: (kind, id) => kind === 'node' && seenIds.has(id) });

  const grouped = new Set(project.storyGroups?.flatMap(group => group.nodeIds));
  for (const { jump, passage } of candidates.values()) {
    if (duplicateIds.has(jump.id) || duplicateIds.has(passage.id) || grouped.has(passage.id)
      || !storyTransitionPorts(passage, project).some(output => output.port === 'next')) continue;
    inlineJumpByPassageId.set(passage.id, jump);
    passageIdByInlineJumpId.set(jump.id, passage.id);
  }
  return index;
}

export function setScriptModuleExitTarget(project: Project, exit: ScriptModuleExit, targetId?: string): boolean {
  const sourceIndex = project.nodes.findIndex(node => node.id === exit.sourceId);
  const source = project.nodes[sourceIndex];
  if (!source) throw new Error('来源剧情节点已不存在。');
  if ((exit.port === 'next' && source.kind !== 'passage') || (exit.port === 'target' && source.kind !== 'jump')) {
    throw new Error('请选择来源节点的有效剧情出口。');
  }
  const output = storyTransitionPorts(source, project).find(item => item.port === exit.port);
  if (!output) throw new Error('请选择来源节点的有效剧情出口。');
  const index = scriptModuleExitIndex(project);
  if ((exit.port === 'next' && index.inlineJumpByPassageId.has(source.id))
    || (exit.port === 'target' && index.passageIdByInlineJumpId.get(source.id) !== exit.passageId)) {
    throw new Error('段落出口已改变，请重新选择后再编辑。');
  }

  const target = targetId === undefined ? undefined : project.nodes.find(node => node.id === targetId);
  if (targetId !== undefined && (!target || target.kind === 'start')) {
    throw new Error('请选择仍存在的具体剧情节点，流程起点不能作为跳转目标。');
  }
  if (output.target === targetId) return false;
  if (source.kind === 'passage') project.nodes[sourceIndex] = { ...source, next: targetId };
  if (source.kind === 'jump') project.nodes[sourceIndex] = {
    ...source,
    target: targetId,
    ...(source.sceneTransition && { sceneTransition: { ...source.sceneTransition, fromSceneId: source.sceneId, toSceneId: target?.sceneId } }),
  };
  return true;
}
