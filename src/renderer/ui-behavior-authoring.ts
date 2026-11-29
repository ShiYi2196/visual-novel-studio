import { makeId, type BlueprintGraph, type Project, type UiComponent } from '../core/model';
import { createBlueprintGraph, synchronizeBlueprintSignatures } from '../core/blueprint';
import { blueprintUsages } from '../core/blueprint-usages';
import { blueprintStateScope } from '../core/blueprint-state';
import { componentDefinitionV2, componentFieldForPin } from '../core/component-v2-contract';
import { availableBlueprintName } from '../core/blueprint-names';
import { behaviorScriptPins, compileBehaviorScript } from '../core/behavior-script';
import type { UiScriptBehavior, UiScriptInput } from '../core/behavior-script-schema';
import { behaviorScriptTextWriteInputs } from '../core/behavior-script-authoring';
import { addProjectGraphs, projectGraphs } from '../core/project-resources';
import { componentV2ProjectFormat, requireProjectFormat, uiBehaviorProjectFormat, uiContentMatches } from '../core/project-format';
import { editTarget, templatePage } from '../core/ui-component-templates';
import { resolveUiControllerPage, uiControllerChoices, uiControllerTargetMatches } from '../core/ui-controller-routes';
import { hasUiBehaviorRoutes } from '../core/ui-behavior-routes';
import { uiPage } from '../core/ui-pages';
import { uiRepeatRow } from '../core/ui-repeat';
import { uiComponentTargetLabels, uiScriptTextTargetIds } from '../core/ui-component-targets';
import { isUiBehaviorDefinition, setUiBehaviorDefinition, uiBehaviorDefinitionProblem, uiBehaviorDefinitions, uiBehaviorIsRouteOnly, uiBehaviorTargetMatches } from '../core/ui-behavior-definition';
import { resolveUiBehaviorEventSource, uiScriptEvents } from '../core/ui-script-behaviors';
import { componentNames, uiStageDisplayName } from '../core/ui-names';

export type UiBehaviorKind = UiComponent['kind'] | 'stageDisplay';
export const behaviorTargetName = (kind: UiBehaviorKind) => kind === 'stageDisplay' ? uiStageDisplayName : kind === 'button' ? '点击交互' : componentNames[kind];
export { uiBehaviorImplementation as behaviorImplementation } from '../core/ui-object-inventory';

export function uiBehaviorRouteChoices(project: Project, pageId: string) {
  const page = uiPage(project, pageId);
  return page ? uiControllerChoices(project, page.kind, page.id).filter(choice => choice.route.kind !== 'stage') : [];
}

export function setUiBehaviorPinRoute(project: Project, graph: BlueprintGraph, pinId: string, pageId: string, key: string) {
  const definition = graph.componentDefinition;
  if (!definition || !graph.exposedInputs.some(pin => pin.id === pinId && pin.dataType === 'component')) throw new Error('组件定义或目标字段已变化。');
  if (key) {
    const choice = uiBehaviorRouteChoices(project, pageId).find(item => item.key === key);
    if (!choice) throw new Error('此页面功能已不存在，请重新选择。');
    (definition.routes ??= {})[pinId] = choice.route;
  } else if (definition.routes) {
    delete definition.routes[pinId];
    if (!Object.keys(definition.routes).length) delete definition.routes;
  }
}

export function createUiBehaviorResource(project: Project, implementation: 'script' | 'blueprint') {
  const next = createBlueprintGraph('function', availableBlueprintName(project, implementation === 'script' ? '新脚本组件' : '新蓝图组件'));
  if (implementation === 'script') {
    const source = 'function on_event(): void {\n  return;\n}';
    next.nodes = []; next.script = { language: 'vns-ts', version: 2, source };
    Object.assign(next, behaviorScriptPins(compileBehaviorScript(source, { version: 2 })));
    next.componentDefinition = { version: 2, events: [{ id: 'show', event: 'show', scriptFunction: 'on_event' }] };
  } else {
    const entry = next.nodes[0];
    next.componentDefinition = { version: 2, events: [{ id: 'show', event: 'show', entryNodeId: entry.id }] };
  }
  addProjectGraphs(project, next);
  setUiBehaviorDefinition(project, next.id, true);
  synchronizeBlueprintSignatures(project);
  return next.id;
}

export function uiBehaviorV2UpgradeProblem(project: Project, graph: BlueprintGraph): string | undefined {
  if (graph.componentDefinition?.version !== 1) return '此资源不再是第一版组件定义。';
  if (graph.script) return '第一版脚本使用不同的执行与权限规则，不能直接升级。请新建第二版组件（脚本实现），检查并迁移源码后替换挂载。';
  if (uiContentMatches(project, component => !!component.scriptBehaviors?.some(instance => instance.graphId === graph.id)) || blueprintUsages(project, graph.id).length || project.minigames.some(game => game.stageObjects?.some(object => object.components.some(instance => instance.graphId === graph.id)))) return '此定义仍有挂载或调用。请先移除引用，或新建第二版组件后逐个替换，以保留原事件含义。';
  const roots = graph.nodes.filter(node => node.type === 'event');
  if (roots.length !== 1 && !uiBehaviorIsRouteOnly(graph)) return '旧蓝图组件必须恰有一个通用事件开始节点，才能安全转换。请先整理事件图。';
  if (graph.nodes.some(node => node.type === 'callFunction' || node.type === 'callMacro' || ['getVariable', 'setVariable'].includes(node.type) && blueprintStateScope(project, node) !== 'call')) return '此组件仍有旧版函数或变量节点。请先移除这些操作，再在第二版组件中声明对应能力。';
}

export function upgradeUiBehaviorDefinitionToV2(project: Project, graphId: string): void {
  const graph = projectGraphs(project).find(item => item.id === graphId);
  if (!graph || graph.componentDefinition?.version !== 1) throw new Error('此资源不再是第一版组件定义。');
  const problem = uiBehaviorV2UpgradeProblem(project, graph);
  if (problem) throw new Error(problem);
  const roots = graph.nodes.filter(node => node.type === 'event');
  const fields = Object.fromEntries(graph.exposedInputs.flatMap(pin => {
    const field = componentFieldForPin(graph, pin);
    return field ? [[pin.id, field]] : [];
  }));
  graph.componentDefinition = { ...graph.componentDefinition, version: 2, fields, ...(roots.length ? { events: [{ id: 'show', event: 'show', entryNodeId: roots[0].id }] } : {}) };
  requireProjectFormat(project, componentV2ProjectFormat);
  synchronizeBlueprintSignatures(project);
}

export function uiScriptBehaviorOptions(project: Project, host: UiComponent, peers: UiComponent[]) {
  return uiBehaviorCanAttach(host, peers) ? uiBehaviorDefinitions(project) : [];
}

export function uiBehaviorCanAttach(host: UiComponent, peers: UiComponent[]) { return !uiRepeatRow(peers, host) && (host.scriptBehaviors?.length ?? 0) < 16; }

export function uiBehaviorPageContext(project: Project, peers: UiComponent[], pageId: string) {
  const projection = hasUiBehaviorRoutes(project, peers) || peers.some(component => component.controller?.routes.some(route => ['input', 'preference', 'pageOutput'].includes(route.kind))) ? resolveUiControllerPage(project, peers, pageId) : undefined;
  const projected = projection?.components ?? peers, projectedById = new Map(projected.map(item => [item.id, item]));
  const repeated = peers.some(item => item.repeat);
  const candidates = uiComponentTargetLabels(peers).filter(({ component }) => !repeated || !uiRepeatRow(peers, component));
  const members = new Map<string, UiComponent[]>();
  for (const item of projected) if (item.objectId) {
    const group = members.get(item.objectId);
    if (group) group.push(item); else members.set(item.objectId, [item]);
  }
  const eventSource = (host: UiComponent, instance: UiScriptBehavior, choice = instance.sourceId) => {
    const selected = projectedById.get(instance.definition && instance.event !== 'show' && choice || host.id);
    if (!selected || selected.page !== host.page || projectedById.get(host.id)?.page !== host.page) return;
    return resolveUiBehaviorEventSource([selected, ...(members.get(selected.id) ?? [])], selected, { ...instance, sourceId: undefined });
  };
  return { project, peers, pageId, candidates, projectedById, eventSource, routeProblems: projection?.problems ?? [], textTargets: () => uiScriptTextTargetIds(project, peers, pageId) };
}

export function addUiScriptBehavior(project: Project, pageId: string, componentId: string, graphId: string) {
  const page = templatePage(project, pageId), host = page?.components.find(item => item.id === componentId);
  if (!page || !host) throw new Error('挂载对象已不存在。');
  const graph = uiScriptBehaviorOptions(project, host, page.components).find(item => item.id === graphId);
  if (!graph) throw new Error('该定义已不可用，或当前对象不能再添加组件。');
  const context = uiBehaviorPageContext(project, page.components, pageId);
  const definition = componentDefinitionV2(graph);
  const instance: UiScriptBehavior = { id: makeId('behavior'), graphId, event: definition?.events?.[0]?.event ?? 'click', inputs: {}, definition: true, ...(definition ? { version: 2 } : {}) };
  if (definition) {
    for (const event of definition.events ?? []) {
      if (!['click', 'valueChanged', 'textCommitted'].includes(event.event)) continue;
      const source = context.eventSource(host, { ...instance, event: event.event }, componentId);
      if (source && uiScriptEvents(project, source).includes(event.event)) (instance.eventSources ??= {})[event.id] = componentId;
      else {
        const choice = context.candidates.find(candidate => {
          const selected = context.eventSource(host, { ...instance, event: event.event }, candidate.component.id);
          return selected && uiScriptEvents(project, selected).includes(event.event);
        });
        if (choice) (instance.eventSources ??= {})[event.id] = choice.component.id;
      }
    }
    requireProjectFormat(project, componentV2ProjectFormat);
  } else {
    const source = context.eventSource(host, instance), events = source ? uiScriptEvents(project, source) : [];
    instance.event = uiBehaviorIsRouteOnly(graph) ? 'show' : events.includes('valueChanged') ? 'valueChanged' : events.includes('click') ? 'click' : 'show';
    requireProjectFormat(project, uiBehaviorProjectFormat);
  }
  const target = editTarget(project, page, host);
  (target.scriptBehaviors ??= []).push(instance);
  return instance.id;
}

export function uiBehaviorInputTargets(graph: BlueprintGraph, pinId: string, context: ReturnType<typeof uiBehaviorPageContext>, textTargets?: ReadonlySet<string>, definition = true) {
  const filter = definition && graph.componentDefinition?.targets?.[pinId], route = definition && graph.componentDefinition?.routes?.[pinId];
  const writes = textTargets && behaviorScriptTextWriteInputs(graph).has(pinId);
  return context.candidates.filter(({ component }) => (!filter || uiBehaviorTargetMatches(component, filter)) && (!writes || textTargets?.has(component.id)) && (!route || uiControllerTargetMatches(context.project, route, component, context.peers, context.pageId)));
}

export function reconnectUiBehavior(project: Project, behavior: UiScriptBehavior, graphId: string) {
  const graph = projectGraphs(project).find(item => item.id === graphId);
  if (!graph || !isUiBehaviorDefinition(graph)) throw new Error('此组件定义已不存在。');
  const issue = uiBehaviorDefinitionProblem(graph); if (issue) throw new Error(issue);
  behavior.graphId = graph.id;
  behavior.definition = true;
  if (componentDefinitionV2(graph)) { behavior.version = 2; requireProjectFormat(project, componentV2ProjectFormat); }
  else { delete behavior.version; requireProjectFormat(project, uiBehaviorProjectFormat); }
}

export function uiStoredInputCaption(input: UiScriptInput) {
  switch (input.source) {
    case 'self': return '挂载对象';
    case 'value': return '本次值';
    case 'previous': return '上次值';
    case 'constant': return `固定值：${JSON.stringify(input.value)}`;
    case 'component': return `组件：${input.componentId}`;
    case 'parameter': return `作品变量：${input.parameterId}`;
    case 'variable': return `作品变量引用：${input.variableId}`;
    case 'object': return `界面对象：${input.objectId}`;
    case 'asset': return `素材：${input.assetId}`;
    case 'pageInput': return `页面输入：${input.parameterId}`;
    case 'list': return `列表：${input.values.length} 项`;
    case 'message': return '消息内容';
    case 'count': return '定时累计次数';
    case 'elapsed': return '定时累计秒数';
  }
}
