import { actorInstanceLabel } from './actor-instance-identity';
import { runtimeComponentGraphProblem } from './game-runtime';
import { gameRuntimeGraphExecutionProblem, runtimeBehaviorDispatch } from './game-runtime-dispatch';
import type { BlueprintGraph, Project } from './model';
import { projectGraphs } from './project-resources';
import { projectStageObjects } from './stage-object-projection';
import { stageObjectId } from './stage-object-schema';
import { storyObjectKey, type StoryObjectTarget } from './story-object-schema';
import { uiBehaviorDefinitionProblem } from './ui-behavior-definition';

export type StoryObjectOption = { target: StoryObjectTarget; label: string; missing?: boolean };

export function runtimeStoryTarget(target: StoryObjectTarget) {
  return target.kind === 'scene' ? { ...target } : { ...target, stageId: stageObjectId(target) };
}

function missingLabel(target: StoryObjectTarget) {
  if (target.kind === 'scene' && target.entityId) return '场景对象已移除 · ' + target.entityId;
  if (target.kind === 'scene') return `场景已移除 · ${target.sceneId}`;
  if (target.kind === 'visual') return `道具已移除 · ${target.instanceId}`;
  return `角色已移除 · ${target.characterId} · ${actorInstanceLabel(target.instanceId)}`;
}

export function storyObjectOptions(project: Project): StoryObjectOption[] {
  const options = new Map<string, StoryObjectOption>();
  const add = (target: StoryObjectTarget, label: string) => options.set(storyObjectKey(target), { target, label });
  const chapters = new Map(project.chapters.map(chapter => [chapter.id, chapter.name]));
  for (const scene of project.scenes) {
    const path = [chapters.get(scene.chapterId), scene.name].filter(Boolean).join(' / ');
    add({ kind: 'scene', sceneId: scene.id }, '场景 · ' + path);
    for (const entity of scene.objects ?? []) {
      add({ kind: 'scene', sceneId: scene.id, entityId: entity.id }, `场景对象 · ${entity.name} · ${path}`);
    }
  }
  for (const character of project.characters) add({ kind: 'actor', characterId: character.id }, `角色 · ${character.name} · 第 1 个`);
  for (const { target, label } of projectStageObjects(project)) {
    add(target, target.kind === 'actor' ? `角色 · ${label} · ${actorInstanceLabel(target.instanceId)}` : `道具 · ${label || target.instanceId}`);
  }
  for (const { target } of project.storyObjects ?? []) {
    const key = storyObjectKey(target);
    if (options.has(key)) continue;
    const character = target.kind === 'actor' && project.characters.find(item => item.id === target.characterId);
    if (character && target.kind === 'actor') add(target, `角色 · ${character.name} · ${actorInstanceLabel(target.instanceId)}`);
    else options.set(key, { target, label: missingLabel(target), missing: true });
  }
  const labels = new Map<string, number>();
  for (const { label } of options.values()) labels.set(label, (labels.get(label) ?? 0) + 1);
  return [...options.values()].map(option => {
    const { target, label } = option;
    const identity = target.kind === 'visual' ? target.instanceId : target.kind === 'scene' ? target.entityId ?? target.sceneId : target.characterId;
    return labels.get(label)! > 1 ? { ...option, label: `${label} · ${identity}` } : option;
  });
}

export function storyObjectLabel(project: Project, target: StoryObjectTarget) {
  const key = storyObjectKey(target);
  return storyObjectOptions(project).find(option => storyObjectKey(option.target) === key)?.label ?? missingLabel(target);
}

export function storyObjectGraphProblem(graph: BlueprintGraph, graphs: ReadonlyMap<string, BlueprintGraph>) {
  return runtimeComponentGraphProblem(graph, '在场') ?? uiBehaviorDefinitionProblem(graph)
    ?? gameRuntimeGraphExecutionProblem(graph, graphs, new Set(), '在场');
}

export function storyObjectDefinitions(project: Project) {
  const graphs = new Map(projectGraphs(project).map(graph => [graph.id, graph]));
  return project.blueprints.filter(graph => !storyObjectGraphProblem(graph, graphs));
}

export function storyObjectBehaviorDispatch(project: Project) {
  if (!project.storyObjects?.length) return runtimeBehaviorDispatch(project, '在场', []);
  const options = new Map(storyObjectOptions(project).map(option => [storyObjectKey(option.target), option]));
  const issues: { componentId: string; graphId: string; message: string }[] = [];
  const hosts = project.storyObjects.flatMap(object => {
    const option = options.get(storyObjectKey(object.target));
    if (!option || option.missing) {
      issues.push({ componentId: object.id, graphId: '', message: '目标已不存在，请重新选择或移除挂载。' });
      return [];
    }
    return [{ id: object.id, name: option.label, behaviors: object.components }];
  });
  const dispatch = runtimeBehaviorDispatch(project, '在场', hosts);
  dispatch.problems.push(...issues);
  return dispatch;
}

export function storyObjectProblems(project: Project) {
  return storyObjectBehaviorDispatch(project).problems.map(({ componentId, graphId, message }) => ({ objectId: componentId, graphId, message }));
}
