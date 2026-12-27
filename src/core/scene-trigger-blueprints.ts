import type { Project, SceneTraits } from './model';
import { parameterNameProblem } from './parameter-sets';
import { projectGraphs } from './project-resources';
import { previewSceneObjects, updateSceneObject, updateScenePrefab } from './scene-world';
import { objectEventBlueprintCandidate, resolveStoryEventBlueprint, storyEventBlueprintProblem } from './story-event-blueprint';

export const sceneTriggerEvents = { enterBlueprintId: '进入', leaveBlueprintId: '离开' } as const;
export type SceneTriggerEvent = keyof typeof sceneTriggerEvents;
type TriggerTarget = { sceneId: string; objectId?: string; prefabId?: string };
const synchronousNodes = new Set(['event', 'sequence', 'switchValue', 'branch', 'forLoop', 'return',
  'setVariable', 'setOutput', 'callFunction', 'callMacro', 'playSound']);

export function sceneEventChecker(project: Project) {
  const graphs = new Map(projectGraphs(project).map(graph => [graph.id, graph]));
  const switches = new Set<string>();
  for (const prefab of project.scenePrefabs ?? []) if (prefab.traits.triggerVariableId) switches.add(prefab.traits.triggerVariableId);
  for (const scene of project.scenes) for (const object of scene.objects ?? []) {
    if (object.overrides.triggerVariableId) switches.add(object.overrides.triggerVariableId);
  }
  const checked = new Map<string, string | undefined>();
  const inspect = (id: string, path: Set<string>): string | undefined => {
    if (checked.has(id)) return checked.get(id);
    const graph = graphs.get(id);
    if (!graph) return '绑定的蓝图已不存在，请重新选择或解除绑定。';
    if (path.has(id) || path.size >= 32) return '蓝图调用存在循环或超过 32 层。';
    if (!objectEventBlueprintCandidate(graph) || graph.timeline || graph.timelineComponent) return '请选择可以直接执行的普通蓝图。';
    path.add(id);
    for (const node of graph.nodes) {
      if (node.type === 'callFunction' || node.type === 'callMacro') {
        const child = inspect(String(node.properties.graphId), path);
        if (child) return child;
      }
      if (node.type === 'setVariable' && node.properties.scope !== 'call' && switches.has(String(node.properties.variableId))) {
        return '触发区的开关由移动自动更新，请将结果写入其他故事参数。';
      }
      if (node.pins.some(pin => pin.dataType === 'exec') && !synchronousNodes.has(node.type)) {
        return '「' + graph.name + '」包含等待、演出或其他非即时操作。请使用判断、参数读写、音效或同步调用。';
      }
    }
    path.delete(id);
    checked.set(id, undefined);
  };
  const problems = new Map<string, string | undefined>();
  return (id: string) => {
    if (!problems.has(id)) problems.set(id, inspect(id, new Set()) || storyEventBlueprintProblem(project, graphs.get(id)!));
    return problems.get(id);
  };
}

export function sceneEventProblems(project: Project) {
  const issues: string[] = [];
  let check: ReturnType<typeof sceneEventChecker> | undefined;
  const inspect = (traits: Partial<SceneTraits>, location: string) => {
    for (const field of Object.keys(sceneTriggerEvents) as SceneTriggerEvent[]) {
      const id = traits[field];
      if (!id) continue;
      const problem = (check ??= sceneEventChecker(project))(id);
      if (problem) issues.push(location + '的' + sceneTriggerEvents[field] + '事件：' + problem);
    }
  };
  for (const prefab of project.scenePrefabs ?? []) inspect(prefab.traits, '场景预制体「' + prefab.name + '」');
  for (const scene of project.scenes) for (const object of scene.objects ?? []) {
    inspect(object.overrides, '场景「' + scene.name + '」的对象「' + object.name + '」');
  }
  return issues;
}

export function bindSceneTrigger(project: Project, target: TriggerTarget, event: SceneTriggerEvent, previous: string | undefined,
  binding: { graphId: string } | { counter: true } | { inherit: true }): Project {
  const { sceneId, objectId, prefabId } = target;
  const scene = project.scenes.find(item => item.id === sceneId);
  const object = scene && objectId ? previewSceneObjects(project, scene).find(item => item.id === objectId) : undefined;
  const traits = prefabId ? project.scenePrefabs?.find(item => item.id === prefabId)?.traits : object;
  if (!traits || traits.collision !== 'trigger' || traits[event] !== previous || !!prefabId === !!objectId) {
    throw new Error('触发区已改变，请重新选择场景对象。');
  }
  let updated = project;
  let next: string | undefined;
  if ('counter' in binding) {
    const base = sceneTriggerEvents[event] + '次数';
    let name = base;
    for (let suffix = 2; parameterNameProblem(project, name); suffix++) name = base + suffix;
    const { graph, variable } = resolveStoryEventBlueprint(project, base, { starter: { kind: 'counter', name, value: 1 } });
    if (!variable) throw new Error('无法创建计数参数。');
    updated = { ...project, blueprints: [...project.blueprints, graph], variables: [...project.variables, variable] };
    next = graph.id;
  } else if ('graphId' in binding) next = binding.graphId || (object?.prefabId ? '' : undefined);
  if (next) {
    const issue = sceneEventChecker(updated)(next);
    if (issue) throw new Error(issue);
  }
  const patch = { [event]: next };
  return prefabId ? updateScenePrefab(updated, prefabId, { traits: patch }) : updateSceneObject(updated, sceneId, objectId!, { overrides: patch });
}

