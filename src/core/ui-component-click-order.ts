import { sortUiComponents, type Project } from './model';
import { projectGraphs } from './project-resources';
import { createUiAuthorActivityReader } from './ui-author-state';
import { indexUiAuthorRoutes } from './ui-author-routes';
import { uiControllerActionLabel, resolveUiControllerPage } from './ui-controller-routes';
import { uiClickHandlers, uiPageComponents } from './ui-logic';
import { componentName } from './ui-names';
import { uiActionInfo } from './ui-action-authoring';
import { uiBehaviorEventBindings } from './ui-script-behaviors';
import { uiBehaviorInstanceDisplay } from './ui-object-inventory';
import { projectUiObjectComponents } from './ui-object-projection';

export interface UiClickExecutionStep {
  id: string;
  source: 'component' | 'beforeClick' | 'event' | 'callback' | 'action' | 'pageLogic';
  label: string;
  graphId?: string;
  nodeId?: string;
  ownerId?: string;
  ownerName?: string;
  instanceId?: string;
  inactive?: string;
  fallback?: string;
}

export function uiClickExecutionSteps(project: Project, pageId: string, componentId: string): UiClickExecutionStep[] {
  const authored = uiPageComponents(project, pageId);
  const resolved = resolveUiControllerPage(project, authored, pageId, { deferActive: true });
  const peers = projectUiObjectComponents(sortUiComponents(resolved.components));
  const component = peers.find(item => item.id === componentId && item.kind === 'button');
  if (!component) return [];
  const graphs = new Map(projectGraphs(project).map(graph => [graph.id, graph]));
  const activity = createUiAuthorActivityReader(project, authored);
  const steps: UiClickExecutionStep[] = uiBehaviorEventBindings(project, peers, 'click', componentId).map((binding, index) => {
    const { host, behavior, graph } = binding;
    const entryName = binding.entryNodeId ? graph.nodes.find(node => node.id === binding.entryNodeId)?.name : binding.scriptFunction;
    const instanceName = uiBehaviorInstanceDisplay(behavior, graph).name;
    return {
      id: `component/${host.id}/${behavior.id}/${binding.eventId ?? index}`, source: 'component',
      label: entryName ? `${instanceName} · ${entryName}` : instanceName,
      graphId: graph.id, nodeId: binding.entryNodeId, ownerId: host.id, ownerName: componentName(host), instanceId: behavior.id,
      inactive: activity(host),
    };
  });
  const route = indexUiAuthorRoutes(project, authored, pageId, resolved).get(componentId)?.find(link => link.route.kind === 'action');
  for (const handler of uiClickHandlers(project, pageId, componentId, peers)) {
    if (route && handler.source === 'action') continue;
    const graph = graphs.get(handler.graphId), node = graph?.nodes.find(item => item.id === handler.nodeId);
    steps.push({ id: `${handler.source}/${handler.graphId}/${handler.nodeId ?? ''}`, source: handler.source,
      label: node?.name ?? graph?.name ?? '蓝图已删除', graphId: graph?.id, nodeId: node?.id,
      inactive: graph ? undefined : '引用已失效' });
  }
  if (route?.route.kind === 'action') {
    const behavior = route.behavior && route.owner.scriptBehaviors?.find(item => item.id === route.behavior!.behaviorId);
    const base = authored.find(item => item.id === componentId);
    steps.push({ id: `pageLogic/${route.owner.id}/${behavior?.id ?? 'controller'}`, source: 'pageLogic',
      label: uiControllerActionLabel(project, route.route), ownerId: route.owner.id, ownerName: componentName(route.owner),
      instanceId: behavior?.id, graphId: behavior?.graphId,
      inactive: activity(route.owner) ?? (behavior?.enabled === false ? '组件已停用' : !behavior && route.owner.controller?.enabled === false ? '页面逻辑已停用' : undefined),
      fallback: base?.action ? uiActionInfo[base.action].name : undefined });
  } else if (component.action && component.action !== 'blueprint') {
    steps.push({ id: 'action', source: 'action', label: uiActionInfo[component.action].name });
  }
  return steps;
}
