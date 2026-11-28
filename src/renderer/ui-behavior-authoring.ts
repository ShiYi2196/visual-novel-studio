import { makeId, type BlueprintGraph, type Project, type UiComponent } from '../core/model';
import { createBlueprintGraph } from '../core/blueprint';
import { availableBlueprintName } from '../core/blueprint-names';
import { behaviorScriptPins, compileBehaviorScript } from '../core/behavior-script';
import type { UiScriptBehavior, UiScriptInput } from '../core/behavior-script-schema';
import { behaviorScriptTextWriteInputs } from '../core/behavior-script-authoring';
import { addProjectGraphs, projectGraphs } from '../core/project-resources';
import { requireProjectFormat, uiBehaviorProjectFormat } from '../core/project-format';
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
    next.nodes = []; next.script = { language: 'vns-ts', version: 1, source };
    Object.assign(next, behaviorScriptPins(compileBehaviorScript(source)));
  }
  addProjectGraphs(project, next);
  setUiBehaviorDefinition(project, next.id, true);
  return next.id;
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
  const instance: UiScriptBehavior = { id: makeId('behavior'), graphId, event: 'click', inputs: {}, definition: true };
  const source = context.eventSource(host, instance), events = source ? uiScriptEvents(project, source) : [];
  instance.event = uiBehaviorIsRouteOnly(graph) ? 'show' : events.includes('valueChanged') ? 'valueChanged' : events.includes('click') ? 'click' : 'show';
  const target = editTarget(project, page, host);
  (target.scriptBehaviors ??= []).push(instance);
  requireProjectFormat(project, uiBehaviorProjectFormat);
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
  requireProjectFormat(project, uiBehaviorProjectFormat);
}

export function uiStoredInputCaption(input: UiScriptInput) {
  switch (input.source) {
    case 'self': return '挂载对象';
    case 'value': return '本次值';
    case 'previous': return '上次值';
    case 'constant': return `固定值：${JSON.stringify(input.value)}`;
    case 'component': return `组件：${input.componentId}`;
    case 'parameter': return `作品变量：${input.parameterId}`;
  }
}
