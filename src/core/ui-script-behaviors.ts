import { effectiveUiComponents, type BlueprintGraph, type Project, type UiComponent, type VariableValue } from './model';
import type { UiScriptBehavior } from './behavior-script-schema';
import { behaviorScriptProblem } from './behavior-script';
import { projectGraphs } from './project-resources';
import { projectUiInputEventComponents, uiControlValueType, uiTextInput } from './ui-control-events';
import { parameterSuits } from './game-data';
import { uiRepeatDataProblem, uiRepeatRow } from './ui-repeat';
import { isUiBehaviorDefinition, uiBehaviorDefinitionProblem, uiBehaviorIsRouteOnly, uiBehaviorTargetMatches } from './ui-behavior-definition';
import { uiObjectComponentHasInput } from './ui-object-projection';
import { componentDefinitionV2, componentFieldForPin, componentFieldPinType, componentFieldValueProblem, componentInputDefault, componentReferenceField, componentReferenceValueProblem, uiComponentArguments, uiComponentEvents } from './component-v2-contract';
import type { ComponentEvent } from './component-v2-schema';
import { uiBuiltinFieldProblem } from './ui-builtin-components';

export { uiComponentArguments, uiComponentEvents } from './component-v2-contract';

export const uiScriptEventNames: Record<UiScriptBehavior['event'], string> = { click: '点击', valueChanged: '数值变化', textCommitted: '文字提交', show: '页面显示', hide: '页面关闭', timer: '每隔几秒', message: '收到消息' };

export function uiScriptEvents(project: Project, component: UiComponent): UiScriptBehavior['event'][] {
  return ['show', 'hide', 'timer', 'message', ...(component.kind === 'button' ? ['click' as const] : []), ...(uiControlValueType(project, component) ? ['valueChanged' as const] : []), ...(uiTextInput(project, component) ? ['textCommitted' as const] : [])];
}

export function uiScriptArguments(graph: BlueprintGraph, behavior: UiScriptBehavior, componentId: string, payload: Record<string, VariableValue>, parameter: (id: string) => VariableValue | undefined): Record<string, VariableValue> {
  const result: Record<string, VariableValue> = {};
  if (graph.componentDefinition?.version !== 2 && graph.script?.version !== 2) {
    for (const pin of graph.exposedInputs) {
      const source = behavior.inputs[pin.id];
      const value = !source ? pin.defaultValue : source.source === 'constant' ? source.value : source.source === 'component' ? source.componentId : source.source === 'self' ? componentId : source.source === 'parameter' ? parameter(source.parameterId) : source.source === 'value' || source.source === 'previous' ? payload[source.source] : undefined;
      if (value !== undefined && typeof value !== 'object') result[pin.id] = value;
    }
    return result;
  }
  for (const [id, value] of Object.entries(uiComponentArguments(graph, behavior, componentId, payload, { parameter }))) if (typeof value !== 'object') result[id] = value;
  return result;
}

function sourceResolver(peers: readonly UiComponent[]) {
  const byId = new Map(peers.map(peer => [peer.id, peer])), inputs = new Map<string, UiComponent | null>();
  for (const peer of peers) if (peer.objectId && uiObjectComponentHasInput(peer)) inputs.set(peer.objectId, inputs.has(peer.objectId) ? null : peer);
  return (host: UiComponent, behavior: UiScriptBehavior): UiComponent | undefined => {
    const owner = byId.get(host.id);
    if (!owner || owner.page !== host.page) return;
    if (!behavior.definition || ['show', 'hide', 'timer', 'message'].includes(behavior.event)) return owner;
    const source = behavior.sourceId ? byId.get(behavior.sourceId) : owner;
    if (source?.page !== owner.page) return;
    return source.objectRoot ? inputs.get(source.id) ?? undefined : source;
  };
}

export function resolveUiBehaviorEventSource(peers: readonly UiComponent[], host: UiComponent, behavior: UiScriptBehavior): UiComponent | undefined {
  return sourceResolver(peers)(host, behavior);
}

interface Binding { host: UiComponent; behavior: UiScriptBehavior; graph: BlueprintGraph; source: UiComponent; eventId?: string; entryNodeId?: string; scriptFunction?: string; intervalSeconds?: number; message?: string }
interface BindingProblem { componentId: string; graphId: string; message: string }

function version2InputProblems(project: Project, peers: readonly UiComponent[], host: UiComponent, source: UiComponent, graph: BlueprintGraph, behavior: UiScriptBehavior, event: ComponentEvent): string[] {
  const issues: string[] = [];
  for (const inputId of Object.keys(behavior.inputs)) if (!graph.exposedInputs.some(pin => pin.id === inputId)) issues.push(`输入“${inputId}”已不存在，请重新设置。`);
  for (const pin of graph.exposedInputs) {
    const input = behavior.inputs[pin.id], field = componentFieldForPin(graph, pin);
    if (!field) { issues.push(`输入“${pin.name}”没有字段类型声明。`); continue; }
    const issue = (problem: string) => issues.push(`输入“${pin.name}”：${problem}`);
    const fallback = componentInputDefault(graph, pin, field);
    if (!input && !pin.required && fallback === '' && componentReferenceField(field)) continue;
    const expected = componentFieldPinType(field);
    if (input?.source === 'source') {
      if (field.type !== 'object' && field.type !== 'component') { issue('触发对象来源只用于对象或组件字段。'); continue; }
      const customPage = host.page === 'custom' ? project.ui.customPages.find(page => page.components.some(component => component.id === host.id)) : undefined;
      if (customPage && !customPage.components.some(component => component.id === source.id)) { issue('触发对象必须属于当前页面。'); continue; }
      const problem = componentReferenceValueProblem(project, peers, field, source.id, host);
      if (problem) issue(problem);
      if (uiRepeatRow(peers, source)) issue('触发对象不能位于按数据重复的记录行内。');
      continue;
    }
    if (input?.source === 'messageName' && field.type === 'variable') { issue('消息名称是文字，不能作为作品变量引用。'); continue; }
    if (input?.source === 'parameter') {
      const variable = project.variables.find(variable => variable.id === input.parameterId);
      if (!variable || !parameterSuits(variable) || variable.type !== expected) issue('参数来源不存在或值类型不符。');
      const rowProblem = uiRepeatDataProblem(project, peers, host, input.parameterId);
      if (rowProblem) issue(rowProblem);
      if (field.type === 'variable') issue('作品变量字段需要选择变量引用，不能读取后只传当前值。');
      continue;
    }
    if (input?.source === 'pageInput') {
      const pageId = host.page === 'custom' ? project.ui.customPages.find(page => page.components.some(component => component.id === host.id))?.id : 'ui:' + host.page;
      const parameter = project.ui.pageInterfaces?.[input.pageId]?.inputs.find(parameter => parameter.id === input.parameterId);
      if (input.pageId !== pageId || !parameter || parameter.dataType !== expected) issue('页面输入必须来自本页且类型一致。');
      if (field.type === 'variable') issue('作品变量引用必须直接选择变量。');
      continue;
    }
    if (input && ['value', 'previous', 'message', 'count', 'elapsed', 'messageName'].includes(input.source)) {
      let payloadType: string | undefined;
      if (input.source === 'messageName') payloadType = event.event === 'message' ? 'string' : undefined;
      else if (input.source === 'count' || input.source === 'elapsed') payloadType = behavior.event === 'timer' ? 'number' : undefined;
      else if (input.source === 'message' || input.source === 'value' && behavior.event === 'message') payloadType = behavior.event === 'message' ? componentDefinitionV2(graph)?.messages?.find(message => message.name === event.message)?.payloadType : undefined;
      else if (behavior.event === 'valueChanged' || input.source === 'value' && behavior.event === 'textCommitted') payloadType = uiControlValueType(project, source);
      if (payloadType === expected) {
        const problem = input.source === 'messageName' ? componentFieldValueProblem(field, event.message) : undefined;
        if (problem) issue(problem);
        continue;
      }
      if (pin.required) { issue(input.source === 'messageName' ? '消息名称仅由收到消息事件提供，类型为文字。' : input.source === 'message' ? '消息载荷与字段类型不符。' : '当前事件不提供此类型的值。'); continue; }
      if (fallback === '' && componentReferenceField(field)) continue;
    }
    if (input?.source === 'constant' && (['component', 'object', 'asset', 'variable'].includes(field.type) || field.type === 'list' && ['component', 'object', 'asset', 'variable'].includes(field.itemType ?? ''))) {
      issue('资源引用需要显式选择目标，不能写成普通常量。'); continue;
    }
    if (input?.source === 'asset' && field.type !== 'asset'
      || input?.source === 'object' && field.type !== 'object'
      || input?.source === 'component' && field.type !== 'component'
      || input?.source === 'self' && field.type !== 'object' && field.type !== 'component') { issue('来源的引用类型与字段声明不匹配。'); continue; }
    if (input?.source === 'variable' && field.type !== 'variable') { issue('变量引用只用于作品变量字段。'); continue; }
    if (input?.source === 'variable' && field.access === 'readWrite' && input.access !== 'readWrite') { issue('此字段需要明确允许修改变量。'); continue; }
    if (input?.source === 'list' && (field.type !== 'list' || input.itemType !== field.itemType || field.access === 'readWrite' && input.access !== 'readWrite')) { issue('列表项类型或权限不匹配。'); continue; }
    const value = uiComponentArguments(graph, behavior, host.id, {}, { parameter: () => undefined })[pin.id];
    if (value === undefined || value === '' && componentReferenceField(field)) { issue(pin.required ? '缺少必填值。' : '没有可用的字段值。'); continue; }
    const problem = componentFieldValueProblem(field, value) ?? componentReferenceValueProblem(project, peers, field, value, host);
    if (problem) issue(problem);
    if (['component', 'object'].includes(field.type) || field.type === 'list' && ['component', 'object'].includes(field.itemType ?? '')) {
      const targets = Array.isArray(value) ? value : [value];
      if (targets.some(id => { const target = peers.find(peer => peer.id === id); return target && uiRepeatRow(peers, target); })) issue('目标不能位于按数据重复的记录行内。');
    }
  }
  return issues;
}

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
    if (behavior.builtin) {
      const problem = uiBuiltinFieldProblem(project, host, behavior.builtin, peers);
      if (problem) issue(problem);
      continue;
    }
    if (repeated(host)) { issue('组件按页面实例触发，不能挂在按数据重复的记录行内。'); continue; }
    const graph = graphs.get(behavior.graphId);
    if (graph?.actionModule) { issue('按钮动作模块只能在点击步骤中调用，不能注册为页面组件。'); continue; }
    if (!graph || (behavior.definition ? !isUiBehaviorDefinition(graph) : !graph.script || graph.native || graph.kind !== 'function')) {
      issue(behavior.definition ? `组件定义“${behavior.graphId}”不可用，实例字段已保留，可重新连接。` : '旧版脚本挂载引用的函数不存在。'); continue;
    }
    if (!definitionProblems.has(graph.id)) definitionProblems.set(graph.id, graph.componentDefinition ? uiBehaviorDefinitionProblem(graph) : behaviorScriptProblem(graph));
    const invalid = definitionProblems.get(graph.id);
    if (invalid) { issue(invalid); continue; }
    const routeOnly = !!behavior.definition && uiBehaviorIsRouteOnly(graph);
    const version2 = behavior.definition && componentDefinitionV2(graph);
    if (version2) {
      for (const functionId of version2.capabilities?.functions ?? []) if (!graphs.has(functionId) || graphs.get(functionId)?.kind !== 'function' || graphs.get(functionId)?.native) issues.push(`能力声明引用的函数“${functionId}”不可用。`);
      const events = uiComponentEvents(graph, behavior);
      if (Object.keys(behavior.eventSources ?? {}).some(id => !events.some(event => event.id === id))) { issue('组件保留了已删除事件的来源，请重新设置。'); continue; }
      if (Object.values(behavior.eventSources ?? {}).some(id => byId.get(id)?.page !== host.page)) { issue('组件事件来源必须属于当前页面。'); continue; }
      const eventBindings: Binding[] = [];
      for (const event of events) {
        const attached = { ...behavior, event: event.event, sourceId: behavior.eventSources?.[event.id] ?? behavior.sourceId };
        const source = routeOnly ? byId.get(host.id) : resolve(host, attached);
        if (!source || repeated(source) || !uiScriptEvents(project, source).includes(event.event)) { issues.push(`事件“${event.id}”需要同页支持“${uiScriptEventNames[event.event]}”的来源。`); continue; }
        issues.push(...version2InputProblems(project, peers, host, source, graph, attached, event));
        eventBindings.push({ host, behavior: attached, graph, source, eventId: event.id, entryNodeId: event.entryNodeId, scriptFunction: event.scriptFunction, intervalSeconds: event.intervalSeconds, message: event.message });
      }
      if (issues.length) [...new Set(issues)].forEach(issue);
      else if (!routeOnly && behavior.enabled !== false) bindings.push(...eventBindings);
      continue;
    }
    const source = routeOnly ? byId.get(host.id) : resolve(host, behavior);
    if (!source || repeated(source) || !routeOnly && !uiScriptEvents(project, source).includes(behavior.event)) {
      issue(`请在同一页面选择支持“${uiScriptEventNames[behavior.event]}”的事件来源；不能引用重复记录或有多项输入的对象。`); continue;
    }
    for (const inputId of Object.keys(behavior.inputs)) if (!graph.exposedInputs.some(pin => pin.id === inputId)) issues.push('输入“' + inputId + '”已不存在，请重新设置。');
    for (const pin of graph.exposedInputs) {
      const input = behavior.inputs[pin.id]; let type: string | undefined;
      if (input?.source === 'source' || input?.source === 'messageName') { issues.push(`输入“${pin.name}”的事件来源仅用于第二版组件，请先升级组件定义。`); continue; }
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
      else if ((input.source === 'value' || input.source === 'previous') && (behavior.event === 'valueChanged' || input.source === 'value' && behavior.event === 'textCommitted')) type = uiControlValueType(project, source);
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
