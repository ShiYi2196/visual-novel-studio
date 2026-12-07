import type { BlueprintGraph, Project, UiComponent } from './model';
import { gameRuntimeComponentGraphProblem } from './game-runtime';
import { projectGraphs } from './project-resources';
import { uiBehaviorPageDispatch } from './ui-behavior-dispatch';
import { blueprintNumericInputs } from './blueprint-numeric';

export const gameRuntimeOperations = ['event', 'return', 'setOutput', 'getInput', 'comment', 'literal', 'math', 'compare', 'not', 'and', 'or', 'xor', 'select', 'formatText', 'makeUiTransform', 'sequence', 'branch', 'forLoop', 'forEach', 'breakLoop', 'getVariable', 'setVariable', 'getComponentState', 'setComponentState', 'getComponentVariable', 'setComponentVariable', 'sendComponentMessage', 'getComponentEventValue', 'callFunction', ...Object.keys(blueprintNumericInputs)];
const supported = new Set(gameRuntimeOperations);

export function gameRuntimeGraphExecutionProblem(graph: BlueprintGraph, graphs: ReadonlyMap<string, BlueprintGraph>, seen = new Set<string>()): string | undefined {
  if (seen.has(graph.id)) return;
  seen.add(graph.id);
  for (const node of graph.nodes) {
    if (!supported.has(node.type) || node.properties.scope === 'page' || node.properties.pageId || node.properties.componentId) return `常驻组件不能在「${graph.name}」执行依赖页面或演出的节点「${node.name}」。`;
    if (node.type === 'callFunction') {
      const target = typeof node.properties.graphId === 'string' && graphs.get(node.properties.graphId);
      if (!target || target.native || target.componentDefinition || target.uiPageId || target.timeline || target.timelineComponent || target.kind !== 'function') return '常驻组件只能调用已声明且不依赖页面的普通函数。';
      const problem = gameRuntimeGraphExecutionProblem(target, graphs, seen);
      if (problem) return problem;
    }
  }
  for (const id of graph.componentDefinition?.version === 2 ? graph.componentDefinition.capabilities?.functions ?? [] : []) {
    const target = graphs.get(id);
    if (!target || target.native || target.componentDefinition || target.uiPageId || target.timeline || target.timelineComponent || target.kind !== 'function') return '常驻组件的声明指向了不可用的函数。';
    const problem = gameRuntimeGraphExecutionProblem(target, graphs, seen);
    if (problem) return problem;
  }
}

export function gameRuntimeBehaviorDispatch(project: Project): ReturnType<typeof uiBehaviorPageDispatch> {
  const entries: ReturnType<typeof uiBehaviorPageDispatch>['entries'] = new Map();
  const problems: ReturnType<typeof uiBehaviorPageDispatch>['problems'] = [];
  const graphs = new Map(projectGraphs(project).map(graph => [graph.id, graph]));
  for (const object of project.gameRuntime?.objects ?? []) {
    if (object.enabled === false) continue;
    const host: UiComponent = { id: object.id, page: 'custom', kind: 'panel', objectRoot: true, text: object.name, x: 0, y: 0, width: 0, height: 0, scriptBehaviors: [] };
    for (const mount of object.components) {
      const behavior = mount.behavior, graph = behavior && graphs.get(behavior.graphId);
      if (mount.enabled === false || !behavior || behavior.enabled === false || !graph) continue;
      const problem = gameRuntimeComponentGraphProblem(graph) ?? gameRuntimeGraphExecutionProblem(graph, graphs);
      if (problem) problems.push({ componentId: object.id, graphId: graph.id, message: problem });
      else host.scriptBehaviors!.push(behavior);
    }
    if (host.scriptBehaviors?.length) {
      const dispatch = uiBehaviorPageDispatch(project, [host]);
      problems.push(...dispatch.problems);
      for (const [key, group] of dispatch.entries) entries.set(key, [...entries.get(key) ?? [], ...group]);
    }
  }
  return { entries, problems };
}
