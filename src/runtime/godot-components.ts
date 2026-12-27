import type { LoweredBlueprintGraph } from '../core/blueprints/ir';
import { compileRuntimeGraph } from '../core/runtime-component-transaction';
import { validScriptValue } from '../core/behavior-script';
import { componentDefinitionV2, componentFieldForPin, componentFieldPinType, componentFieldValueProblem } from '../core/component-v2-contract';
import { componentFieldSchema, componentMessageSchema, componentStateSchema } from '../core/component-v2-schema';
import { componentMessageBudget, componentTimerBudget } from '../core/component-v2-state';
import type { BlueprintGraph, ComponentField, Project } from '../core/model';
import { projectGraphs } from '../core/project-resources';
import { runtimeObjectPlan, type RuntimeObjectMount } from '../core/runtime-object-plan';
import { compileGodotComponentScript } from './godot-component-script';

type CompiledScript = ReturnType<typeof compileGodotComponentScript>;

type InputSource = { key: string; parameter?: string };
type InputRule = Pick<ComponentField, 'type' | 'itemType' | 'maxItems' | 'min' | 'max' | 'assetKind' | 'variableType' | 'access'> & {
  name: string; required: boolean; options?: string[];
};

function checkComponentValues(graph: BlueprintGraph) {
  const definition = componentDefinitionV2(graph)!;
  for (const item of definition.state ?? []) {
    const problem = componentFieldValueProblem({ type: item.type, itemType: item.itemType }, item.initial);
    if (problem || !componentStateSchema.safeParse(item).success) {
      throw new Error(`实例状态「${item.name}」${problem ?? '的类型或初始值无效。'}`);
    }
  }
  for (const [id, field] of Object.entries(definition.fields ?? {})) {
    if (field.type === 'list' && !componentFieldSchema.safeParse(field).success) throw new Error(`列表字段「${id}」的列表项类型、范围或数量限制无效。`);
  }
  for (const message of definition.messages ?? []) {
    if (!componentMessageSchema.safeParse(message).success) throw new Error(`消息「${message.name}」的名称或载荷类型无效。`);
  }
}

function checkMessageConstants(graph: BlueprintGraph, program: LoweredBlueprintGraph) {
  const messages = componentDefinitionV2(graph)!.messages ?? [];
  for (const block of program.blocks) for (const statement of block.statements) {
    if (statement.kind !== 'effect' || statement.effectId !== 'sendComponentMessage') continue;
    const [name, payload] = statement.args;
    if (name.kind !== 'const' || payload?.kind !== 'const') continue;
    const message = messages.find(item => item.name === name.value);
    if (!validScriptValue(payload.value, message?.payloadType ?? 'void')) throw new Error(`消息「${name.value}」的固定载荷与声明类型不符。`);
  }
}

function prepareInstance(project: Project, mount: RuntimeObjectMount, script?: CompiledScript['program'], activeId?: string) {
  const { binding: { behavior, graph }, definition, target, inputs, fields, state } = mount;
  const sources = new Map<string, InputSource>();
  const rules = new Map<string, InputRule>();
  for (const pin of graph.exposedInputs) {
    const field = componentFieldForPin(graph, pin)!;
    const input = behavior.inputs[pin.id];
    const dynamic = input && !['constant', 'variable', 'asset', 'list'].includes(input.source);
    if (field.type === 'component' || field.type === 'object') throw new Error(`「${pin.name}」不能引用页面对象。`);
    if (field.type === 'list' || dynamic || script && field.type !== 'variable') {
      const { type, itemType, maxItems, min, max, assetKind, variableType, access, options } = field;
      rules.set(pin.id, { name: pin.name, required: pin.required, type, itemType, maxItems, min, max, assetKind, variableType, access,
        options: options?.map(option => option.value) });
    }
    if (!dynamic) continue;
    if (field.type === 'variable' || field.itemType === 'variable') throw new Error(`「${pin.name}」不能用事件数据或参数值授予引用权限。`);
    if (input.source === 'parameter') {
      const parameter = project.variables.find(item => item.id === input.parameterId);
      if (!parameter || parameter.source || parameter.type !== componentFieldPinType(field)) throw new Error(`「${pin.name}」需要同类型的普通参数。`);
      sources.set(pin.id, { key: input.source, parameter: parameter.id });
    } else if (['message', 'messageName', 'value', 'previous', 'count', 'elapsed'].includes(input.source)) {
      sources.set(pin.id, { key: input.source });
    } else throw new Error(`暂不支持「${pin.name}」的输入来源。`);
  }
  for (const [slot, capability] of Object.entries(fields)) {
    const [fieldId, index] = slot.split(':');
    const variable = project.variables.find(item => item.id === capability.id);
    const input = behavior.inputs[fieldId];
    const bound = input?.source === 'variable' && index === undefined && input.variableId === capability.id
      || input?.source === 'list' && input.itemType === 'variable' && index !== undefined && input.values[Number(index)] === capability.id;
    const writable = input && 'access' in input && input.access === 'readWrite';
    if (!variable || variable.source || !bound || capability.access === 'readWrite' && !writable) {
      throw new Error(`变量字段「${slot}」需要明确授权的普通参数。`);
    }
  }
  const types = Object.fromEntries((definition.state ?? []).map(item => [item.id, item.type]));
  const itemTypes = Object.fromEntries((definition.state ?? []).filter(item => item.type === 'list').map(item => [item.id, item.itemType!]));
  const payloads = (names: string[] = []) => Object.fromEntries(names.map(name => [name, definition.messages!.find(item => item.name === name)!.payloadType ?? 'void']));
  const events = mount.events.map(({ id, event, entry, interval, message }) => ({ id, event, entry: script ? script.entries[id] : entry!, interval, message }));
  return { id: mount.id, hostId: mount.hostId, name: `${mount.name} / ${graph.name}`, graphId: graph.id, activeId, ...(target ? { target } : {}),
    ...(script && { scriptVersion: script.version }),
    state, types, itemTypes, inputs, inputRules: Object.fromEntries(rules), sources: Object.fromEntries(sources), fields,
    emits: payloads(definition.capabilities?.emits), receives: payloads(definition.capabilities?.receives), events };
}

export function prepareGodotComponents(project: Project, active: ReadonlySet<string>, switches: ReadonlyMap<string, string>, problem: (message: string) => void) {
  const plan = runtimeObjectPlan(project, { active });
  for (const message of plan.problems) problem(message);
  if (!plan.mounts.length) return;
  const graphs = new Map(projectGraphs(project).map(graph => [graph.id, graph]));
  const programs = new Map<string, LoweredBlueprintGraph>();
  const scripts = new Map<string, CompiledScript>();
  const instances: ReturnType<typeof prepareInstance>[] = [];
  const messages = new Map<string, string>();
  function prepareMount(mount: RuntimeObjectMount) {
    const { graph } = mount.binding;
    const story = mount.scope === 'story';
    const { definition } = mount;
    let script = scripts.get(graph.id);
    if (!programs.has(graph.id) && !script) checkComponentValues(graph);
    if (script) script.checkMount(mount.fields);
    else if (graph.script) script = compileGodotComponentScript(project, mount, graphs);
    const instance = prepareInstance(project, mount, script?.program, story ? undefined : switches.get(mount.hostId));
    const declarations = new Map<string, string>();
    for (const item of definition.messages ?? []) {
      if (!definition.capabilities?.emits?.includes(item.name) && !definition.capabilities?.receives?.includes(item.name)) continue;
      const type = item.payloadType ?? 'void';
      const key = `${story ? 'story' : 'runtime'}:${item.name}`;
      if (messages.has(key) && messages.get(key) !== type) throw new Error(`消息「${item.name}」的载荷类型与其他${story ? '在场' : '常驻'}组件不一致。`);
      declarations.set(key, type);
    }
    if (script) scripts.set(graph.id, script);
    else if (!programs.has(graph.id)) {
      const compiled = compileRuntimeGraph(project, graph, graphs, true);
      for (const program of compiled) if (program.graphId === graph.id) checkMessageConstants(graph, program);
      for (const program of compiled) programs.set(program.graphId, program);
    }
    for (const [key, type] of declarations) messages.set(key, type);
    return instance;
  }
  for (const mount of plan.mounts) {
    const { graph } = mount.binding;
    try {
      instances.push(prepareMount(mount));
    } catch (error) {
      problem(`${mount.scope === 'story' ? '在场' : '常驻'}对象「${mount.name}」的自定义组件「${graph.name}」${error instanceof Error ? error.message : String(error)}`);
    }
  }
  const rules = instances.flatMap(owner => Object.values(owner.inputRules));
  const references = {
    ...(rules.some(rule => rule.type === 'asset' || rule.itemType === 'asset') && {
      assets: Object.fromEntries(project.assets.map(asset => [asset.id, asset.kind])),
    }),
    ...(rules.some(rule => rule.itemType === 'variable') && {
      variables: Object.fromEntries(project.variables.map(variable => [variable.id, { type: variable.type, writable: !variable.source }])),
    }),
  };
  const scriptPrograms = scripts.size ? Object.fromEntries([...scripts].map(([id, script]) => [id, script.program] as const)) : undefined;
  return { programs: Object.fromEntries(programs), scripts: scriptPrograms,
    instances, references, messageBudget: componentMessageBudget, timerBudget: componentTimerBudget };
}
