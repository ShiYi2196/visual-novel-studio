import { effectiveUiComponents, type BlueprintGraph, type Project, type UiComponent, type VariableValue } from './model';
import type { UiScriptBehavior } from './behavior-script-schema';
import { behaviorScriptProblem } from './behavior-script';
import { projectGraphs } from './project-resources';
import { projectUiInputEventComponents, uiControlValueType, uiTextInput } from './ui-control-events';
import { parameterSuits } from './game-data';
import { uiRepeatDataProblem, uiRepeatRow } from './ui-repeat';
import { isUiBehaviorDefinition, uiBehaviorDefinitionProblem, uiBehaviorIsRouteOnly, uiBehaviorTargetMatches } from './ui-behavior-definition';
import { uiObjectComponentHasInput } from './ui-object-projection';

export const uiScriptEventNames: Record<UiScriptBehavior['event'], string> = { click: '点击', valueChanged: '数值变化', textCommitted: '文字提交', show: '页面显示' };

export function uiScriptEvents(project: Project, component: UiComponent): UiScriptBehavior['event'][] {
  return ['show', ...(component.kind === 'button' ? ['click' as const] : []), ...(uiControlValueType(project, component) ? ['valueChanged' as const] : []), ...(uiTextInput(project, component) ? ['textCommitted' as const] : [])];
}

export function uiScriptArguments(graph: BlueprintGraph, behavior: UiScriptBehavior, componentId: string, payload: Record<string, VariableValue>, parameter: (id: string) => VariableValue | undefined): Record<string, VariableValue> {
  const result: Record<string, VariableValue> = {};
  for (const pin of graph.exposedInputs) {
    const source = behavior.inputs[pin.id];
    const value = !source ? pin.defaultValue : source.source === 'constant' ? source.value : source.source === 'component' ? source.componentId : source.source === 'self' ? componentId : source.source === 'parameter' ? parameter(source.parameterId) : payload[source.source];
    if (value !== undefined && typeof value !== 'object') result[pin.id] = value;
  }
  return result;
}

function sourceResolver(peers: readonly UiComponent[]) {
  const byId = new Map(peers.map(peer => [peer.id, peer])), inputs = new Map<string, UiComponent | null>();
  for (const peer of peers) if (peer.objectId && uiObjectComponentHasInput(peer)) inputs.set(peer.objectId, inputs.has(peer.objectId) ? null : peer);
  return (host: UiComponent, behavior: UiScriptBehavior): UiComponent | undefined => {
    const owner = byId.get(host.id);
    if (!owner || owner.page !== host.page) return;
    if (!behavior.definition || behavior.event === 'show') return owner;
    const source = behavior.sourceId ? byId.get(behavior.sourceId) : owner;
    if (source?.page !== owner.page) return;
    return source.objectRoot ? inputs.get(source.id) ?? undefined : source;
  };
}

export function resolveUiBehaviorEventSource(peers: readonly UiComponent[], host: UiComponent, behavior: UiScriptBehavior): UiComponent | undefined {
  return sourceResolver(peers)(host, behavior);
}

interface Binding { host: UiComponent; behavior: UiScriptBehavior; graph: BlueprintGraph; source: UiComponent }
interface BindingProblem { componentId: string; graphId: string; message: string }

export function inspectUiBehaviorBindings(project: Project, peers: readonly UiComponent[], hosts = peers) {
  const bindings: Binding[] = [], problems: BindingProblem[] = [];
  if (!hosts.some(host => host.scriptBehaviors?.length)) return { bindings, problems };
  const page = projectUiInputEventComponents(project, peers), resolve = sourceResolver(page);
  const byId = new Map(page.map(item => [item.id, item])), graphs = new Map(projectGraphs(project).map(graph => [graph.id, graph]));
  const definitionProblems = new Map<string, string | undefined>();
  const hasRows = page.some(item => item.repeat);
  const repeated = (item: UiComponent) => hasRows && !!uiRepeatRow(page, item);
  for (const host of hosts) for (const behavior of host.scriptBehaviors ?? []) {
    const issues: string[] = [];
    const issue = (message: string) => problems.push({ componentId: host.id, graphId: behavior.graphId, message });
    if (host.scriptBehaviors!.some(other => other !== behavior && other.id === behavior.id)) { issue('同一对象上的组件实例标识重复。'); continue; }
    if (repeated(host)) { issue('组件按页面实例触发，不能挂在按数据重复的记录行内。'); continue; }
    const graph = graphs.get(behavior.graphId);
    if (!graph || (behavior.definition ? !isUiBehaviorDefinition(graph) : !graph.script || graph.native || graph.kind !== 'function')) {
      issue(behavior.definition ? `组件定义“${behavior.graphId}”不可用，实例字段已保留，可重新连接。` : '引用的文本函数不存在。'); continue;
    }
    if (!definitionProblems.has(graph.id)) definitionProblems.set(graph.id, graph.componentDefinition ? uiBehaviorDefinitionProblem(graph) : behaviorScriptProblem(graph));
    const invalid = definitionProblems.get(graph.id);
    if (invalid) { issue(invalid); continue; }
    const routeOnly = !!behavior.definition && uiBehaviorIsRouteOnly(graph);
    const source = routeOnly ? byId.get(host.id) : resolve(host, behavior);
    if (!source || repeated(source) || !routeOnly && !uiScriptEvents(project, source).includes(behavior.event)) {
      issue(`请在同一页面选择支持“${uiScriptEventNames[behavior.event]}”的事件来源；不能引用重复记录或有多项输入的对象。`); continue;
    }
    for (const inputId of Object.keys(behavior.inputs)) if (!graph.exposedInputs.some(pin => pin.id === inputId)) issues.push('输入“' + inputId + '”已不存在，请重新设置。');
    for (const pin of graph.exposedInputs) {
      const input = behavior.inputs[pin.id]; let type: string | undefined;
      if (!input && behavior.definition && !pin.required && (pin.defaultValue === undefined || pin.dataType === 'component' && pin.defaultValue === '')) continue;
      const targetKind = behavior.definition ? graph.componentDefinition?.targets?.[pin.id] : undefined;
      const targetType = (id: unknown) => {
        const target = typeof id === 'string' ? byId.get(id) : undefined;
        return target && target.page === host.page && !repeated(target) && uiBehaviorTargetMatches(target, targetKind) ? 'component' : undefined;
      };
      if (!input) type = pin.dataType === 'component' ? targetType(pin.defaultValue) : typeof pin.defaultValue;
      else if (input.source === 'constant') type = typeof input.value;
      else if (input.source === 'component') type = targetType(input.componentId);
      else if (input.source === 'self') type = targetType(host.id);
      else if (input.source === 'parameter') {
        const variable = project.variables.find(variable => variable.id === input.parameterId), rowProblem = uiRepeatDataProblem(project, page, host, input.parameterId);
        if (rowProblem) issues.push(rowProblem);
        type = variable && parameterSuits(variable) ? variable.type : undefined;
      }
      else if (behavior.event === 'valueChanged' || input.source === 'value' && behavior.event === 'textCommitted') type = uiControlValueType(project, source);
      if (type !== pin.dataType) issues.push('输入“' + pin.name + '”需要 ' + pin.dataType + ' 来源；组件引用须在同一页面且具备所需功能。');
    }
    if (issues.length) issues.forEach(issue);
    else if (!routeOnly && behavior.enabled !== false) bindings.push({ host, behavior, graph, source });
  }
  return { bindings, problems };
}

export function uiBehaviorEventBindings(project: Project, peers: readonly UiComponent[], event: UiScriptBehavior['event'], sourceId?: string) {
  return inspectUiBehaviorBindings(project, peers).bindings.filter(binding => binding.behavior.event === event && (!sourceId || binding.source.id === sourceId));
}

export function uiScriptBehaviorProblems(project: Project, component: UiComponent, peers?: readonly UiComponent[]): string[] {
  if (!component.scriptBehaviors?.length) return [];
  const instance = !peers && project.ui.instances?.find(instance => instance.components.includes(component));
  const page = peers ?? (component.page === 'custom' ? project.ui.customPages.find(page => page.components.some(peer => peer.id === component.id))?.components : effectiveUiComponents({ ...project.ui, activeInstanceId: instance ? instance.id : undefined }).filter(item => item.page === component.page)) ?? [];
  return [...new Set(inspectUiBehaviorBindings(project, page, [component]).problems.map(problem => problem.message))];
}

export function projectUiBehaviorProblems(project: Project) {
  const problems: (BindingProblem & { page: UiComponent['page']; instanceId?: string; customPageId?: string })[] = [];
  const mounted = (component: UiComponent) => !!component.scriptBehaviors?.length;
  if (project.ui.components.some(mounted) || project.ui.instances?.some(instance => instance.components.some(mounted))) {
    for (const scheme of [undefined, ...(project.ui.instances ?? []).map(instance => instance.id)]) {
      const scoped = { ...project, ui: { ...project.ui, activeInstanceId: scheme } };
      const components = effectiveUiComponents(scoped.ui), pages = new Set(components.filter(mounted).map(component => component.page));
      for (const page of pages) for (const problem of inspectUiBehaviorBindings(scoped, components.filter(item => item.page === page)).problems) {
        problems.push({ ...problem, page, instanceId: scheme });
      }
    }
  }
  for (const page of project.ui.customPages) if (page.components.some(mounted)) {
    for (const problem of inspectUiBehaviorBindings(project, page.components).problems) problems.push({ ...problem, page: 'custom', customPageId: page.id });
  }
  return problems;
}
