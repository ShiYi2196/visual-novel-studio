import type { BlueprintGraph, Project, UiComponent } from './model';
import { compileBehaviorScript, type ScriptExpression, type ScriptStatement } from './behavior-script';
import type { UiBehaviorDefinitionV2, UiScriptBehavior } from './behavior-script-schema';
import { inspectBlueprintInterfaceChange } from './blueprint-interface';
import { synchronizeBlueprintSignatures } from './blueprint';
import { projectEditSnapshot, projectReadSnapshot } from './project-mutation';
import { projectGraphs } from './project-resources';
import { componentIdentitySchema, componentMessageSchema } from './component-v2-schema';

const editableGraphs = (project: Project) => [...new Set([...projectGraphs(project), ...(project.ui.prefabs ?? []).flatMap(prefab => prefab.graphs), ...(project.ui.prefabInstances ?? []).flatMap(instance => instance.baseline.graphs)])];

function componentGraph(project: Project, graphId: string): BlueprintGraph & { componentDefinition: UiBehaviorDefinitionV2 } {
  const graph = projectGraphs(project).find(item => item.id === graphId);
  if (!graph || graph.componentDefinition?.version !== 2) throw new Error('第二版组件定义已变化，请重新打开。');
  return graph as BlueprintGraph & { componentDefinition: UiBehaviorDefinitionV2 };
}

function componentMounts(project: Project, graphId: string): UiScriptBehavior[] {
  const mounts = new Set<UiScriptBehavior>();
  const add = (components?: UiComponent[]) => { for (const component of components ?? []) for (const behavior of component.scriptBehaviors ?? []) if (behavior.graphId === graphId) mounts.add(behavior); };
  add(project.ui.components);
  for (const instance of project.ui.instances ?? []) add(instance.components);
  for (const page of project.ui.customPages ?? []) add(page.components);
  for (const prefab of project.ui.prefabs ?? []) add(prefab.components);
  for (const instance of project.ui.prefabInstances ?? []) add(instance.baseline.components);
  for (const game of project.minigames) for (const object of game.stageObjects ?? []) for (const mount of object.components) {
    if (mount.graphId === graphId) mounts.add(mount);
  }
  return [...mounts];
}

function staleComponentInputValues(project: Project, graphId: string, validPinIds: readonly string[]) {
  const valid = new Set(validPinIds), removed: { mount: UiScriptBehavior; fieldId: string }[] = [];
  for (const mount of componentMounts(project, graphId)) for (const fieldId of Object.keys(mount.inputs)) if (!valid.has(fieldId)) {
    removed.push({ mount, fieldId });
  }
  return removed;
}

export function countStaleComponentInputValues(project: Project, graphId: string, validPinIds: readonly string[]) {
  return staleComponentInputValues(project, graphId, validPinIds).length;
}

export function removeStaleComponentInputValues(project: Project, graphId: string, validPinIds: readonly string[]) {
  const removed = staleComponentInputValues(project, graphId, validPinIds);
  for (const { mount, fieldId } of removed) delete mount.inputs[fieldId];
  return removed.length;
}

export function renameComponentEventId(project: Project, graphId: string, previousId: string, nextId: string): void {
  const graph = componentGraph(project, graphId), definition = graph.componentDefinition!;
  if (!componentIdentitySchema.safeParse(nextId).success) throw new Error('事件标识需以小写字母开头，只能包含小写字母、数字和下划线，最多 64 位。');
  if ((definition.events ?? []).some(event => event.id === nextId && event.id !== previousId)) throw new Error('该事件标识已被此组件使用。');
  const event = definition.events?.find(item => item.id === previousId);
  if (!event) throw new Error('组件事件已变化，请重新打开。');
  if (previousId === nextId) return;
  const mounts = componentMounts(project, graphId);
  if (mounts.some(({ eventSources }) => eventSources && Object.hasOwn(eventSources, previousId) && Object.hasOwn(eventSources, nextId))) throw new Error('改名会覆盖某个实例已有的事件来源，请先整理该实例。');
  event.id = nextId;
  if (graph.actionModule?.eventId === previousId) graph.actionModule.eventId = nextId;
  for (const { eventSources: sources } of mounts) {
    if (sources && Object.hasOwn(sources, previousId)) {
      sources[nextId] = sources[previousId];
      delete sources[previousId];
    }
  }
}

export function updateComponentEventKind(project: Project, graphId: string, eventId: string, kind: NonNullable<UiBehaviorDefinitionV2['events']>[number]['event']): void {
  const { componentDefinition: definition } = componentGraph(project, graphId);
  const event = definition.events?.find(item => item.id === eventId);
  if (!event) throw new Error('组件事件已变化，请重新打开。');
  if (kind === event.event) return;
  const previous = event.event;
  const message = kind === 'message' ? definition.messages?.find(item => definition.capabilities?.receives?.includes(item.name))?.name : undefined;
  if (kind === 'message' && !message) throw new Error('请先声明具名消息并启用订阅能力。');
  event.event = kind;
  if (kind === 'timer') event.intervalSeconds = 1; else delete event.intervalSeconds;
  if (message) event.message = message; else delete event.message;
  if (!['click', 'valueChanged', 'textCommitted'].includes(kind) || !['click', 'valueChanged', 'textCommitted'].includes(previous)) clearEventSources(project, graphId, eventId);
}

function clearEventSources(project: Project, graphId: string, eventId: string): void {
  for (const mount of componentMounts(project, graphId)) {
    if (!mount.eventSources || !Object.hasOwn(mount.eventSources, eventId)) continue;
    delete mount.eventSources[eventId];
    if (!Object.keys(mount.eventSources).length) delete mount.eventSources;
  }
}

export function removeComponentEvent(project: Project, graphId: string, eventId: string): void {
  const graph = componentGraph(project, graphId), definition = graph.componentDefinition;
  const event = definition.events?.find(item => item.id === eventId);
  if (!event) throw new Error('组件事件已变化，请重新打开。');
  if (definition.events?.length === 1) throw new Error('至少保留一个组件事件；可修改其触发时机与执行入口。');
  if (graph.actionModule && (graph.actionModule.eventId ?? definition.events?.find(item => item.event === 'click')?.id ?? definition.events?.[0]?.id) === eventId) throw new Error('此事件正在作为动作模块入口，请先选择其他动作入口。');
  definition.events = definition.events?.filter(item => item.id !== eventId);
  const entryId = event.entryNodeId;
  if (entryId && graph.nodes.some(node => node.id === entryId && node.type === 'event') && !definition.events?.some(item => item.entryNodeId === entryId)) {
    graph.nodes = graph.nodes.filter(node => node.id !== entryId);
    graph.links = graph.links.filter(link => link.fromNodeId !== entryId && link.toNodeId !== entryId);
  }
  clearEventSources(project, graphId, eventId);
}

export function inspectComponentFieldRemoval(project: Project, graphId: string, fieldId: string) {
  const graph = componentGraph(project, graphId), definition = graph.componentDefinition;
  if (graph.script) throw new Error('脚本组件字段请从源码中移除，再检查并应用字段变化。');
  const pin = graph.exposedInputs.find(item => item.id === fieldId);
  if (!pin) throw new Error('组件字段已移除。');
  const nodes = graph.nodes.filter(node => node.type === 'getInput' && node.properties.inputId === fieldId || ['getComponentVariable', 'setComponentVariable'].includes(node.type) && node.properties.fieldId === fieldId);
  const mounts = componentMounts(project, graphId).filter(mount => Object.hasOwn(mount.inputs, fieldId));
  const conditions = Object.entries(definition.fields ?? {}).filter(([, field]) => field.visibleWhen?.fieldId === fieldId).map(([id]) => id);
  const clearsRoute = Object.hasOwn(definition.routes ?? {}, fieldId), clearsTarget = Object.hasOwn(definition.targets ?? {}, fieldId);
  const clearsCapability = [...definition.capabilities?.variables ?? [], ...definition.capabilities?.objects ?? []].some(item => item.fieldId === fieldId);
  const calls = inspectBlueprintInterfaceChange(projectReadSnapshot(project), graphId, { kind: 'remove', direction: 'input', pinId: fieldId });
  const confirmationKey = JSON.stringify([calls.confirmationKey, nodes.map(item => [item.id, item.name]), mounts.map(item => [item.id, item.inputs[fieldId]]), conditions, clearsRoute, clearsTarget, clearsCapability]);
  return { pin, nodes, mounts, conditions, clearsRoute, clearsTarget, clearsCapability, calls, confirmationKey };
}

export function removeComponentField(project: Project, graphId: string, fieldId: string, confirmationKey: string): void {
  const plan = inspectComponentFieldRemoval(project, graphId, fieldId);
  if (plan.confirmationKey !== confirmationKey) throw new Error('字段用法已变化，请重新查看影响。');
  if (plan.nodes.length) throw new Error('此字段仍被蓝图节点使用。请先重新绑定或删除相关节点。');
  const before = projectEditSnapshot(project);
  const graph = componentGraph(project, graphId), definition = graph.componentDefinition;
  graph.exposedInputs = graph.exposedInputs.filter(pin => pin.id !== fieldId);
  for (const mount of plan.mounts) delete mount.inputs[fieldId];
  for (const id of plan.conditions) delete definition.fields![id].visibleWhen;
  for (const values of [definition.fields, definition.routes, definition.targets]) if (values) delete values[fieldId];
  const capabilities = definition.capabilities;
  if (capabilities?.variables) capabilities.variables = capabilities.variables.filter(item => item.fieldId !== fieldId);
  if (capabilities?.objects) capabilities.objects = capabilities.objects.filter(item => item.fieldId !== fieldId);
  synchronizeBlueprintSignatures(project, before);
}

export function renameComponentMessage(project: Project, graphId: string, previousName: string, nextName: string): void {
  const graph = componentGraph(project, graphId), definition = graph.componentDefinition!;
  const parsed = componentMessageSchema.safeParse({ name: nextName });
  if (!parsed.success || parsed.data.name !== nextName) throw new Error('消息名称需为 1–120 个字母、数字或 _ : . - 字符。');
  if ((definition.messages ?? []).some(message => message.name === nextName && message.name !== previousName)) throw new Error('该消息名称已被此组件使用。');
  const message = definition.messages?.find(item => item.name === previousName);
  if (!message) throw new Error('组件消息已变化，请重新打开。');
  if (previousName === nextName) return;
  const graphs = editableGraphs(project);
  for (const current of graphs) {
    const candidate = current.componentDefinition;
    if (current !== graph && candidate?.version === 2 && candidate.messages?.some(item => item.name === previousName || item.name === nextName)) throw new Error('同名消息在其他组件定义中共用；请为新消息选择独立名称，或先解除共享。');
    if (current === graph || candidate?.version === 2 && (candidate.events?.some(event => event.message === previousName) || candidate.capabilities?.emits?.includes(previousName) || candidate.capabilities?.receives?.includes(previousName))) assertScriptDoesNotReferenceMessage(current, previousName);
  }
  message.name = nextName;
  for (const event of definition.events ?? []) if (event.message === previousName) event.message = nextName;
  for (const kind of ['emits', 'receives'] as const) {
    const entries = definition.capabilities?.[kind];
    if (entries) definition.capabilities![kind] = entries.map(name => name === previousName ? nextName : name);
  }
  for (const current of graphs) for (const node of current.nodes) {
    if ((node.type === 'sendComponentMessage' || node.type === 'eventComponentMessage') && node.properties.message === previousName) node.properties.message = nextName;
  }
}

function assertScriptDoesNotReference(graph: BlueprintGraph, id: string, kind: 'message' | 'state') {
  if (graph.script?.version !== 2) return;
  const label = kind === 'message' ? '消息' : '状态';
  let program: ReturnType<typeof compileBehaviorScript>;
  try { program = compileBehaviorScript(graph.script.source, { version: 2 }); }
  catch { throw new Error(`无法核对脚本“${graph.name}”的${label}用法。请先检查并修正源码。`); }
  const visit = (expression: ScriptExpression): boolean => {
    if (expression.kind === 'unary') return visit(expression.operand);
    if (expression.kind === 'binary') return visit(expression.left) || visit(expression.right);
    if (expression.kind === 'conditional') return visit(expression.condition) || visit(expression.yes) || visit(expression.no);
    if (expression.kind !== 'call') return false;
    const matches = kind === 'message' ? expression.name === 'emitMessage' : expression.name === 'setState' || expression.name.startsWith('getState');
    const name = expression.args[0];
    return matches && (name?.kind !== 'literal' || name.value === id) || expression.args.some(visit);
  };
  const walk = (body: ScriptStatement[]): boolean => body.some(statement => statement.kind === 'if' ? visit(statement.condition) || walk(statement.yes) || walk(statement.no)
    : statement.kind === 'for' ? visit(statement.initial) || visit(statement.condition) || visit(statement.update.expression) || walk(statement.body)
      : !!statement.expression && visit(statement.expression));
  if (Object.values(program.functions ?? { [program.name]: program }).some(entry => walk(entry.body))) throw new Error(`脚本“${graph.name}”仍在引用此${label}。请先迁移脚本中的引用；不会自动修改源码。`);
}

function assertScriptDoesNotReferenceMessage(graph: BlueprintGraph, message: string) { assertScriptDoesNotReference(graph, message, 'message'); }

function assertComponentMessageRemovable(project: Project, graphId: string, name: string) {
  const graph = componentGraph(project, graphId), definition = graph.componentDefinition;
  if (!definition.messages?.some(item => item.name === name)) throw new Error('组件消息已变化，请重新打开。');
  if (definition.events?.some(event => event.message === name)) throw new Error('此消息仍用于组件事件，请先更改或删除对应订阅事件。');
  assertScriptDoesNotReferenceMessage(graph, name);
  if (graph.nodes.some(node => node.type === 'sendComponentMessage' && node.properties.message === name)) throw new Error('此消息仍有发送节点，请先修改或删除这些节点。');
  const others = editableGraphs(project).filter(current => current !== graph);
  if (definition.capabilities?.emits?.includes(name) && !others.some(current => current.componentDefinition?.version === 2 && current.componentDefinition.capabilities?.emits?.includes(name))) {
    if (others.some(current => current.nodes.some(node => node.type === 'eventComponentMessage' && node.properties.message === name)
      || current.componentDefinition?.version === 2 && current.componentDefinition.events?.some(event => event.message === name))) throw new Error('除本组件外没有同名消息发送方；请先移除其他组件或页面逻辑中的订阅。');
  }
  return definition;
}

export function componentMessageRemovalProblem(project: Project, graphId: string, name: string): string | undefined {
  try { assertComponentMessageRemovable(project, graphId, name); }
  catch (error) { return error instanceof Error ? error.message : String(error); }
}

export function removeComponentMessage(project: Project, graphId: string, name: string): void {
  const definition = assertComponentMessageRemovable(project, graphId, name);
  definition.messages = definition.messages?.filter(item => item.name !== name);
  if (!definition.messages?.length) delete definition.messages;
  for (const kind of ['emits', 'receives'] as const) {
    const entries = definition.capabilities?.[kind];
    if (entries) definition.capabilities![kind] = entries.filter(message => message !== name);
  }
}

export function removeComponentState(project: Project, graphId: string, stateId: string): void {
  const graph = componentGraph(project, graphId), definition = graph.componentDefinition;
  if (!definition.state?.some(state => state.id === stateId)) throw new Error('组件状态已变化，请重新打开。');
  if (graph.nodes.some(node => ['getComponentState', 'setComponentState'].includes(node.type) && node.properties.stateId === stateId)) throw new Error('此状态仍被蓝图节点引用；请先移除相关节点，再删除状态。');
  assertScriptDoesNotReference(graph, stateId, 'state');
  definition.state = definition.state.filter(state => state.id !== stateId);
  if (!definition.state.length) delete definition.state;
}
