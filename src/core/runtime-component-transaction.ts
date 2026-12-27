import { compileBehaviorScript, evaluateBehaviorScriptTransaction, validScriptValue, type ScriptCapabilities, type ScriptJournal, type ScriptValue } from './behavior-script';
import type { IrValue, LoweredBlueprintGraph } from './blueprints/ir';
import { createBlueprintIrVm } from './blueprints/ir-vm';
import { lowerBlueprintGraph, type ComponentSlot } from './blueprints/lowering';
import { componentBlueprintTransactionLimits, componentBlueprintTransactionProblem, evaluateComponentBlueprintTransaction } from './component-transaction-blueprint';
import { componentBlueprintNodeProblems, componentBlueprintPins } from './component-v2-blueprint';
import { componentDefinitionV2, uiComponentArguments } from './component-v2-contract';
import { componentInputReferencesProblem, componentInputsProblem, componentMessageValueProblem, componentScriptCapabilities, prepareComponentScriptJournal } from './component-v2-execution';
import { componentRuntimeKey, componentRuntimeLeaseAlive, type ComponentRuntimeLease, type ComponentRuntimeSnapshot } from './component-v2-state';
import type { BlueprintGraph, ComponentValue, Project, VariableValue } from './model';
import { isReusableBlueprint, projectGraphs } from './project-resources';
import { runtimeObjectPlan, type RuntimeObjectBinding as Binding } from './runtime-object-plan';
import { validateUiScriptJournal } from './ui-script-component-writes';

export interface RuntimeComponentInvocation {
  snapshot: ComponentRuntimeSnapshot;
  lease: ComponentRuntimeLease;
  eventId: string;
  payload?: Readonly<Record<string, ComponentValue | null | undefined>>;
  getVariable: (id: string) => VariableValue | undefined;
  step?: () => boolean;
}

type RuntimeEntry = { binding: Binding; programs: LoweredBlueprintGraph[]; entryId?: string };
const entryKey = (hostId: string, mountId: string, eventId: string) => JSON.stringify([hostId, mountId, eventId]);
const stepLimit = 4096;

export function checkSynchronousGraphBudget(graph: BlueprintGraph) {
  const { nodes, links, dataDepth } = componentBlueprintTransactionLimits;
  if (graph.nodes.length > nodes || graph.links.length > links) throw new Error('蓝图节点或连线数量超出同步执行上限。');
  const inputs = new Map<string, string[]>();
  const outputs = new Map(graph.nodes.map(node => [node.id, new Set(node.pins.filter(pin => pin.direction === 'output' && pin.dataType !== 'exec').map(pin => pin.id))]));
  for (const link of graph.links) {
    if (!outputs.get(link.fromNodeId)?.has(link.fromPinId)) continue;
    const dependencies = inputs.get(link.toNodeId) ?? [];
    dependencies.push(link.fromNodeId);
    inputs.set(link.toNodeId, dependencies);
  }
  const visiting = new Set<string>(), costs = new Map<string, { size: number; depth: number }>();
  const cost = (id: string): { size: number; depth: number } => {
    const cached = costs.get(id);
    if (cached) return cached;
    if (visiting.has(id)) throw new Error('同步蓝图的数据连线存在循环。');
    visiting.add(id);
    let size = 1, depth = 1;
    for (const source of inputs.get(id) ?? []) {
      const upstream = cost(source);
      size += upstream.size;
      depth = Math.max(depth, upstream.depth + 1);
      if (depth > dataDepth || size > stepLimit) throw new Error('同步蓝图的数据表达式超过执行预算。');
    }
    visiting.delete(id);
    costs.set(id, { size, depth });
    return { size, depth };
  };
  for (const node of graph.nodes) cost(node.id);
}

function componentSlots(project: Project, graph: BlueprintGraph) {
  const definition = componentDefinitionV2(graph)!;
  const slots = new Map<string, ComponentSlot>();
  for (const node of graph.nodes) {
    const issues = componentBlueprintNodeProblems(project, graph, node);
    if (issues.length) throw new Error(`「${node.name}」${issues.join(' ')}`);
    const type = node.pins.find(pin => pin.id === 'value')?.dataType;
    switch (node.type) {
      case 'event': {
        const pins = componentBlueprintPins(project, graph, node);
        if (node.pins.some(pin => pin.id !== 'exec' && !pins?.some(expected => expected.id === pin.id && expected.dataType === pin.dataType && pin.direction === 'output'))) {
          throw new Error(`「${node.name}」数据引脚与组件事件声明不一致。`);
        }
        break;
      }
      case 'getComponentState': case 'setComponentState':
        slots.set(node.id, { key: `state:${node.properties.stateId}`, type });
        break;
      case 'getComponentVariable': case 'setComponentVariable':
        slots.set(node.id, { key: `variable:${node.properties.fieldId}`, type });
        break;
      case 'getComponentEventValue':
        slots.set(node.id, { key: String(node.properties.key), type });
        break;
      case 'sendComponentMessage': {
        const message = definition.messages?.find(item => item.name === node.properties.message);
        if (!message || !message.payloadType && Object.hasOwn(node.properties, 'value')) throw new Error('发送的消息与载荷声明不一致。');
        slots.set(node.id, { key: message.name, type: message.payloadType });
        break;
      }
    }
  }
  return slots;
}

export function compileRuntimeGraph(project: Project, graph: BlueprintGraph, graphs: ReadonlyMap<string, BlueprintGraph>, includeDebugMetadata = false) {
  if (!componentDefinitionV2(graph)) throw new Error('运行组件需要第二版组件定义。');
  const programs: LoweredBlueprintGraph[] = [];
  const functions = new Set(componentDefinitionV2(graph)?.capabilities?.functions);
  const included = new Set<string>();
  const include = (owner: BlueprintGraph) => {
    checkSynchronousGraphBudget(owner);
    for (const node of owner.nodes) {
      if (node.type !== 'callFunction') continue;
      const id = String(node.properties.graphId), helper = graphs.get(id);
      if (!functions.has(id)) throw new Error(`调用的函数没有在组件能力中声明，请先授权「${helper?.name ?? id}」。`);
      if (!helper || !isReusableBlueprint(helper) || node.properties.wait === false || node.properties.actorTransitions) {
        throw new Error('只能同步调用组件能力中声明的独立函数。');
      }
      if (included.has(id)) continue;
      if (included.size + 1 >= componentBlueprintTransactionLimits.graphs) throw new Error('同步调用涉及过多函数。');
      const issue = componentBlueprintTransactionProblem(project, id);
      if (issue) throw new Error(`「${issue.graphName}」${issue.message}`);
      included.add(id);
      include(helper);
    }
    const program = lowerBlueprintGraph(project, owner, { profile: 'godot-component-transaction', includeDebugMetadata, componentSlots: owner === graph ? componentSlots(project, graph) : undefined });
    if (program.diagnostics.length) throw new Error(program.diagnostics.map(issue => issue.message).join(' '));
    programs.push(program);
  };
  if (!graph.script) include(graph);
  return programs;
}

function eventValues(binding: Binding, payload: RuntimeComponentInvocation['payload'] = {}) {
  const values: Record<string, ComponentValue> = { self: binding.host.id, source: binding.source.id };
  if (binding.behavior.event === 'timer') {
    const { elapsed, count } = payload;
    if (typeof elapsed !== 'number' || !Number.isFinite(elapsed) || elapsed < 0 || typeof count !== 'number' || !Number.isSafeInteger(count) || count < 1) throw new Error('定时事件的累计次数或秒数无效。');
    Object.assign(values, { elapsed, count });
  }
  if (binding.behavior.event === 'message') {
    const definition = componentDefinitionV2(binding.graph)!;
    const message = definition.messages?.find(item => item.name === binding.message);
    const value = payload.message ?? payload.value;
    if (!message || payload.messageName !== message.name || !definition.capabilities?.receives?.includes(message.name) || componentMessageValueProblem(message, value)) {
      throw new Error('消息名称、订阅能力或载荷与组件声明不一致。');
    }
    values.messageName = message.name;
    if (value != null) values.message = values.value = value;
    if (typeof payload.source === 'string' && payload.source) values.source = payload.source;
  }
  return values;
}

function evaluateEventGraph(entry: RuntimeEntry, request: RuntimeComponentInvocation, inputs: Record<string, ComponentValue>, payload: Record<string, ComponentValue>, capabilities: ScriptCapabilities) {
  const { lease, snapshot, getVariable, step } = request;
  const { binding, programs, entryId } = entry;
  const journal: ScriptJournal = { writes: [], variableWrites: [], stateWrites: [], messages: [] };
  const state = snapshot.instances[componentRuntimeKey(lease)].state;
  const pendingState = new Map<string, ScriptValue>(), pendingVariables = new Map<string, ScriptValue>();
  let dataBudget = 1048576, changes = 0;
  const charge = (value: IrValue) => {
    if (++changes > 1024) throw new Error('单次事务最多 1024 项修改或消息。');
    dataBudget -= typeof value === 'string' ? value.length : typeof value === 'object' ? JSON.stringify(value).length : 1;
    if (dataBudget < 0) throw new Error('达到同步组件数据预算，全部写入已取消。');
  };
  const fields = capabilities.variables ?? {};
  const variable = (scope: string, key: string, write: boolean) => {
    const fieldId = key.slice('variable:'.length);
    const field = scope === 'component' && key.startsWith('variable:') && Object.hasOwn(fields, fieldId) ? fields[fieldId]
      : (scope === 'project' || scope === 'player') && Object.values(fields).find(item => item.id === key && (!write || item.access === 'readWrite'));
    if (!field || write && field.access !== 'readWrite') throw new Error(`组件没有变量「${key}」的${write ? '写入' : '读取'}能力。`);
    return field;
  };
  const args: Record<string, IrValue> = { ...inputs };
  for (const [key, value] of Object.entries(payload)) {
    args[`event:${key}`] = value;
    args[`event:${entryId}:${key}`] = value;
  }
  const vm = createBlueprintIrVm(programs, {
    maxSteps: stepLimit, maxCallDepth: componentBlueprintTransactionLimits.callDepth,
    readState(scope, key) {
      if (scope === 'component' && key.startsWith('state:')) {
        const id = key.slice('state:'.length);
        if (!Object.hasOwn(state, id)) throw new Error('组件私有状态不存在。');
        return pendingState.get(id) ?? state[id];
      }
      const field = variable(scope, key, false);
      const value = pendingVariables.get(field.id) ?? getVariable(field.id);
      if (!validScriptValue(value, field.type)) throw new Error('组件读取的变量值无效。');
      return value;
    },
    writeState(scope, key, value) {
      charge(value);
      if (scope === 'component' && key.startsWith('state:')) {
        const id = key.slice('state:'.length);
        if (!Object.hasOwn(state, id)) throw new Error('组件私有状态不存在。');
        pendingState.set(id, value as ScriptValue);
        journal.stateWrites.push({ id, value: value as ScriptValue });
      } else {
        const field = variable(scope, key, true);
        if (!validScriptValue(value, field.type)) throw new Error('组件写入的变量值无效。');
        pendingVariables.set(field.id, value);
        journal.variableWrites.push({ id: field.id, value });
      }
    },
    effect(effectId, args, scope) {
      if (effectId !== 'sendComponentMessage' || scope !== 'component' || typeof args[0] !== 'string') return false;
      charge(args[1] ?? null);
      journal.messages.push({ name: args[0], ...(args.length > 1 ? { value: args[1] as ScriptValue } : {}) });
    },
  });
  const result = vm.start(binding.graph.id, args, { entryId: `entry:${entryId}`, taskHandle: `component:${lease.mountId}:${request.eventId}` });
  if (step) for (let index = 0; index < (result.continuation.steps ?? 0); index++) if (!step()) throw new Error('组件事件超过执行预算。');
  if (result.status !== 'completed') throw new Error(result.error?.message ?? '组件事件必须同步完成。');
  return journal;
}

export function createRuntimeComponentExecutor(project: Project, { storyOnly = false }: { storyOnly?: boolean } = {}) {
  const plan = runtimeObjectPlan(project, { scope: storyOnly ? 'story' : undefined });
  const problems = new Set(plan.problems);
  const entries = new Map<string, RuntimeEntry>();
  const graphs = new Map(projectGraphs(project).map(graph => [graph.id, graph]));
  const compiled = new Map<string, LoweredBlueprintGraph[]>();
  for (const mount of plan.mounts) {
    const { graph } = mount.binding;
    try {
      const programs = compiled.get(graph.id) ?? compileRuntimeGraph(project, graph, graphs);
      compiled.set(graph.id, programs);
      for (const event of mount.events) entries.set(entryKey(mount.hostId, mount.id, event.id), { binding: event.binding, programs, entryId: event.entry });
    } catch (error) {
      problems.add(`${mount.scope === 'story' ? '在场' : '常驻'}组件「${mount.name} / ${graph.name}」${error instanceof Error ? error.message : String(error)}`);
    }
  }

  const execute = (request: RuntimeComponentInvocation) => {
    const { snapshot, lease, eventId, getVariable, step } = request;
    const instance = componentRuntimeKey(lease);
    const entry = entries.get(entryKey(lease.hostId, lease.mountId, eventId));
    if (!entry || !componentRuntimeLeaseAlive(snapshot, lease) || entry.binding.graph.id !== snapshot.instances[instance].graphId) throw new Error('组件挂载、事件入口或实例租约无效。');
    const { graph, behavior, host, scriptFunction } = entry.binding;
    const payload = eventValues(entry.binding, request.payload);
    const inputs = uiComponentArguments(graph, behavior, host.id, payload, { parameter: getVariable });
    const issue = componentInputsProblem(graph, inputs) ?? componentInputReferencesProblem(project, graph, inputs, [], host);
    if (issue) throw new Error(issue);
    const capabilities = componentScriptCapabilities(project, graph, inputs);
    const journal = graph.script ? evaluateBehaviorScriptTransaction(compileBehaviorScript(graph.script.source, { version: 2, functionName: scriptFunction }), inputs, {
      instance, capabilities, getVariable, step,
      getState: id => snapshot.instances[instance].state[id] as ScriptValue,
      callBlueprint: (id, args, transaction) => evaluateComponentBlueprintTransaction(project, id, args, transaction),
    }).journal : evaluateEventGraph(entry, request, inputs, payload, capabilities);
    validateUiScriptJournal(journal, capabilities);
    const prepared = prepareComponentScriptJournal(project, graph, inputs, snapshot, lease, journal);
    if (prepared.groups.length) throw new Error('常驻和在场组件不能写入页面对象。');
    return { snapshot: prepared.snapshot, variables: prepared.variables };
  };
  return { problems: [...problems], execute, mounts: plan.mounts };
}

export type RuntimeComponentExecutor = ReturnType<typeof createRuntimeComponentExecutor>;
