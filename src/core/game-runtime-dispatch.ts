import type { BlueprintGraph, Project, UiComponent } from './model';
import { gameRuntimeEventNames, runtimeComponentGraphProblem } from './game-runtime';
import type { UiScriptBehavior } from './behavior-script-schema';
import { projectGraphs } from './project-resources';
import { uiBehaviorPageDispatch } from './ui-behavior-dispatch';
import { previewComponentTransactionNumericBindings } from './component-transaction-blueprint';

export const gameRuntimeOperations = ['event', 'return', 'setOutput', 'getInput', 'comment', 'literal', 'math', 'compare', 'not', 'and', 'or', 'xor', 'select', 'formatText', 'makeUiTransform', 'sequence', 'branch', 'forLoop', 'forEach', 'breakLoop', 'getVariable', 'setVariable', 'getComponentState', 'setComponentState', 'getComponentVariable', 'setComponentVariable', 'sendComponentMessage', 'getComponentEventValue', 'callFunction', ...previewComponentTransactionNumericBindings.storedTypes];
const supported = new Set(gameRuntimeOperations);

export function gameRuntimeGraphExecutionProblem(graph: BlueprintGraph, graphs: ReadonlyMap<string, BlueprintGraph>, seen = new Set<string>(), scope: '常驻' | '在场' = '常驻'): string | undefined {
  if (seen.has(graph.id)) return;
  seen.add(graph.id);
  for (const node of graph.nodes) {
    if (!supported.has(node.type) || node.properties.scope === 'page' || node.properties.pageId || node.properties.componentId) return `${scope}组件不能在「${graph.name}」执行依赖页面或演出的节点「${node.name}」。`;
    if (node.type === 'callFunction') {
      const target = typeof node.properties.graphId === 'string' && graphs.get(node.properties.graphId);
      if (!target || target.native || target.componentDefinition || target.uiPageId || target.timeline || target.timelineComponent || target.kind !== 'function') return `${scope}组件只能调用已声明且不依赖页面的普通函数。`;
      const problem = gameRuntimeGraphExecutionProblem(target, graphs, seen, scope);
      if (problem) return problem;
    }
  }
  for (const id of graph.componentDefinition?.version === 2 ? graph.componentDefinition.capabilities?.functions ?? [] : []) {
    const target = graphs.get(id);
    if (!target || target.native || target.componentDefinition || target.uiPageId || target.timeline || target.timelineComponent || target.kind !== 'function') return `${scope}组件的声明指向了不可用的函数。`;
    const problem = gameRuntimeGraphExecutionProblem(target, graphs, seen, scope);
    if (problem) return problem;
  }
}

export function gameRuntimeBehaviorDispatch(project: Project): ReturnType<typeof uiBehaviorPageDispatch> {
  return runtimeBehaviorDispatch(project, '常驻', (project.gameRuntime?.objects ?? []).filter(object => object.enabled !== false).map(object => ({
    id: object.id, name: object.name, behaviors: object.components.flatMap(mount => mount.enabled !== false && mount.behavior ? [mount.behavior] : []),
  })));
}

type RuntimeHost = { id: string; name: string; behaviors: UiScriptBehavior[] };

export function runtimeBehaviorDispatch(project: Project, scope: '常驻' | '在场', objects: RuntimeHost[]): ReturnType<typeof uiBehaviorPageDispatch> {
  const entries: ReturnType<typeof uiBehaviorPageDispatch>['entries'] = new Map();
  const problems: ReturnType<typeof uiBehaviorPageDispatch>['problems'] = [];
  if (!objects.length) return { entries, problems };
  const graphs = new Map(projectGraphs(project).map(graph => [graph.id, graph]));
  const hosts: UiComponent[] = [];
  for (const object of objects) {
    const host: UiComponent = { id: object.id, page: 'custom', kind: 'panel', objectRoot: true, text: object.name, x: 0, y: 0, width: 0, height: 0, scriptBehaviors: [] };
    for (const behavior of object.behaviors) {
      if (behavior.enabled === false) continue;
      const graph = graphs.get(behavior.graphId);
      const pageSource = behavior.sourceId || Object.keys(behavior.eventSources ?? {}).length || Object.values(behavior.inputs).some(input => ['pageInput', 'object', 'component', 'source', 'self'].includes(input.source));
      const problem = !graph ? '组件定义已不存在。' : pageSource ? `${scope}组件不能引用页面来源。`
        : !graph.componentDefinition?.events?.length && !gameRuntimeEventNames[behavior.event] ? `${scope}组件不能使用页面事件，请选择进入、离开、定时或消息。`
        : runtimeComponentGraphProblem(graph, scope) ?? gameRuntimeGraphExecutionProblem(graph, graphs, new Set(), scope);
      if (problem) problems.push({ componentId: object.id, graphId: behavior.graphId, message: problem });
      else host.scriptBehaviors!.push(behavior);
    }
    if (host.scriptBehaviors?.length) hosts.push(host);
  }
  const dispatch = uiBehaviorPageDispatch(project, hosts);
  return { entries: dispatch.entries, problems: [...problems, ...dispatch.problems] };
}
