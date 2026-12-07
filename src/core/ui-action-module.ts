import { behaviorScriptPins, compileBehaviorScript, type ScriptProgram } from './behavior-script';
import { blueprintNodeDefaults, blueprintPin, createBlueprintGraph, synchronizeBlueprintSignatures } from './blueprint';
import { availableBlueprintName } from './blueprint-names';
import { componentDefinitionV2, componentFieldForPin, componentInputDefault, componentReferenceField } from './component-v2-contract';
import { componentInputReferencesProblem, componentInputsProblem } from './component-v2-execution';
import { componentIdentitySchema, componentValueSchema, type ComponentField, type ComponentValue } from './component-v2-schema';
import { makeId, type BlueprintGraph, type Project, type UiComponent } from './model';
import { pageCallableProjectFormat, requireProjectFormat, uiInteractionProjectFormat } from './project-format';
import { uiActionCategorySchema } from './ui-interaction-stack-schema';
import { cloneData, projectEditSnapshot } from './project-mutation';
import { addProjectGraphs } from './project-resources';
import { uiBehaviorDefinitionProblem } from './ui-behavior-definition';
import { uiValueTypeMatches, type UiValueType } from './ui-value-stack-schema';

export const uiActionModuleOutputTypes = ['string', 'number', 'boolean', 'asset', 'component', 'list', 'uiTransform', 'scene', 'character', 'ui'] as const;
type ActionModuleOutputType = typeof uiActionModuleOutputTypes[number];
const actionModuleOutputType = (type: string): type is ActionModuleOutputType => (uiActionModuleOutputTypes as readonly string[]).includes(type);
export type UiActionModuleImplementation = 'blueprint' | 'script';
export type UiActionModuleGraph = BlueprintGraph & { actionModule: NonNullable<BlueprintGraph['actionModule']> };
export type UiActionModulePorts = Record<string, ComponentValue>;

export function isUiActionModule(graph?: BlueprintGraph): graph is UiActionModuleGraph {
  return graph?.actionModule?.version === 1;
}

export function uiActionModuleEntry(graph: BlueprintGraph) {
  const events = componentDefinitionV2(graph)?.events ?? [];
  const eventId = graph.actionModule?.eventId;
  return eventId ? events.find(event => event.id === eventId) : events.find(event => event.event === 'click') ?? events[0];
}

export function uiActionModuleScriptProgram(graph: BlueprintGraph): ScriptProgram {
  if (graph.script?.version !== 2) throw new Error('动作模块需要第二版受限脚本。');
  const entry = uiActionModuleEntry(graph);
  if (graph.actionModule?.eventId && !entry) throw new Error('请选择有效的动作执行入口。');
  const program = compileBehaviorScript(graph.script.source, { version: 2, functionName: entry?.scriptFunction });
  if (program.output !== (graph.exposedOutputs[0]?.dataType ?? 'void')) throw new Error('所选执行函数的返回类型与公开输出不一致。');
  return program;
}

export function uiActionModuleProblem(graph: BlueprintGraph): string | undefined {
  const definition = componentDefinitionV2(graph);
  if (!isUiActionModule(graph) || !definition) return '动作模块需要第二版组件契约。';
  if (graph.kind !== 'function' || graph.native || graph.uiPageId || graph.uiInstanceId || graph.timeline || graph.timelineComponent || graph.performanceKind || graph.visualComposition || graph.compositionContainer) return '动作模块必须使用独立蓝图或受限脚本。';
  if (Object.keys(definition.routes ?? {}).length || graph.nodes.some(node => node.type === 'uiComponentRoute')) return '动作模块只在点击步骤中运行，不能注册常驻页面联动。';
  const common = uiBehaviorDefinitionProblem(graph);
  if (common) return common;
  const entry = uiActionModuleEntry(graph);
  if ((graph.actionModule.eventId && !entry) || (!graph.script && !entry?.entryNodeId)) return '请选择有效的动作执行入口。';
  const passOutput = graph.exposedOutputs.find(pin => pin.id === graph.actionModule.passOutputId);
  if (graph.actionModule.passOutputId && passOutput?.dataType !== 'boolean') return '请选择有效的开关输出作为放行结果。';
  if (passOutput?.defaultValue !== undefined) return '放行条件不能依赖默认值。请选择不带默认值的开关输出，并明确返回本次结果。';
  for (const [direction, pins] of [['input', graph.exposedInputs], ['output', graph.exposedOutputs]] as const) {
    const ids = new Set<string>();
    for (const pin of pins) {
      if (pin.direction !== direction || !componentIdentitySchema.safeParse(pin.id).success || ids.has(pin.id)) return `动作模块端口“${pin.name}”的方向或标识无效。`;
      ids.add(pin.id);
      if (direction === 'input') {
        const field = componentFieldForPin(graph, pin);
        if (!field) return `动作模块端口“${pin.name}”不支持此数据类型。`;
        const fallback = componentInputDefault(graph, pin, field);
        if (fallback !== undefined && !uiValueTypeMatches(valueType(field), fallback, field.itemType)) return `动作模块输入“${pin.name}”的默认值与声明类型不符。`;
      } else {
        if (!actionModuleOutputType(pin.dataType)) return `动作模块端口“${pin.name}”不支持此数据类型。`;
        if (pin.defaultValue !== undefined && !uiValueTypeMatches(pin.dataType, pin.defaultValue)) return `动作模块输出“${pin.name}”的默认值与声明类型不符。`;
      }
    }
  }
  if (graph.script) {
    try { uiActionModuleScriptProgram(graph); }
    catch (failure) { return failure instanceof Error ? failure.message : String(failure); }
  }
}

function valueType(field: ComponentField): UiValueType {
  return field.type === 'enum' ? 'string' : field.type;
}

export function uiActionModuleInputPorts(graph: BlueprintGraph) {
  return graph.exposedInputs.flatMap(pin => {
    const field = componentFieldForPin(graph, pin);
    if (!field) return [];
    const fallback = componentInputDefault(graph, pin, field);
    const defaultValue = pin.required && componentReferenceField(field) && fallback === '' ? undefined : fallback;
    return [{ id: pin.id, name: pin.name, type: valueType(field), itemType: field.itemType, required: pin.required, defaultValue, field }];
  });
}

export function uiActionModuleOutputPorts(graph: BlueprintGraph) {
  return graph.exposedOutputs.flatMap(pin => actionModuleOutputType(pin.dataType)
    ? [{ id: pin.id, name: pin.name, type: pin.dataType, defaultValue: pin.defaultValue, required: pin.required || graph.actionModule?.passOutputId === pin.id }] : []);
}

export function resolveUiActionModuleInputs(project: Project, graph: BlueprintGraph, supplied: Readonly<Record<string, unknown>>, peers: readonly UiComponent[], host: UiComponent): UiActionModulePorts {
  if (!peers.some(peer => peer.id === host.id && peer.page === host.page)) throw new Error('动作模块的原按钮不属于当前页面实例。');
  for (const id of Object.keys(supplied)) if (!graph.exposedInputs.some(pin => pin.id === id)) throw new Error(`动作模块输入“${id}”已不存在。`);
  const result: UiActionModulePorts = {};
  for (const pin of uiActionModuleInputPorts(graph)) {
    const value = Object.hasOwn(supplied, pin.id) ? supplied[pin.id] : pin.defaultValue;
    if (value === undefined) continue;
    const parsed = componentValueSchema.safeParse(value);
    if (!parsed.success || !uiValueTypeMatches(pin.type, parsed.data, pin.itemType)) throw new Error(`动作模块输入“${pin.name}”的值类型无效。`);
    result[pin.id] = parsed.data;
  }
  const issue = componentInputsProblem(graph, result) ?? componentInputReferencesProblem(project, graph, result, peers, host);
  if (issue) throw new Error(issue);
  return result;
}

export function uiActionModuleResult(graph: BlueprintGraph, returned: Readonly<Record<string, unknown>>): { allow: boolean; outputs: UiActionModulePorts } {
  if (!isUiActionModule(graph)) throw new Error('动作模块已不存在。');
  const ports = uiActionModuleOutputPorts(graph), passOutputId = graph.actionModule.passOutputId;
  if (ports.length !== graph.exposedOutputs.length || new Set(ports.map(port => port.id)).size !== ports.length || ports.some(port => !componentIdentitySchema.safeParse(port.id).success)
    || (passOutputId && !ports.some(port => port.id === passOutputId && port.type === 'boolean'))) throw new Error('动作模块的输出契约无效。');
  for (const id of Object.keys(returned)) if (!ports.some(port => port.id === id)) throw new Error(`动作模块返回了未声明的结果“${id}”。`);
  const outputs: UiActionModulePorts = {};
  for (const port of ports) {
    const present = Object.hasOwn(returned, port.id), value = present ? returned[port.id] : port.id === passOutputId ? undefined : port.defaultValue;
    if (value === undefined && !present && !port.required && port.id !== passOutputId) continue;
    const parsed = componentValueSchema.safeParse(value);
    if (!parsed.success || !uiValueTypeMatches(port.type, parsed.data)) throw new Error(`动作模块结果“${port.name}”缺失或类型不符。`);
    outputs[port.id] = parsed.data;
  }
  return { allow: !passOutputId || outputs[passOutputId] === true, outputs };
}

export function createUiActionModule(project: Project, implementation: UiActionModuleImplementation): string {
  if (project.blueprints.length >= 256) throw new Error('作品中的蓝图资源已达 256 个，无法新建动作模块。');
  const before = projectEditSnapshot(project);
  const graph = createBlueprintGraph('function', availableBlueprintName(project, implementation === 'script' ? '新脚本动作模块' : '新蓝图动作模块'));
  graph.description = '由按钮点击步骤调用。';
  if (implementation === 'script') {
    const source = 'function on_click(): boolean {\n  return true;\n}';
    graph.nodes = [];
    graph.script = { language: 'vns-ts', version: 2, source };
    Object.assign(graph, behaviorScriptPins(compileBehaviorScript(source, { version: 2 })));
    graph.exposedOutputs[0].name = '允许继续';
    delete graph.exposedOutputs[0].defaultValue;
    graph.componentDefinition = { version: 2, events: [{ id: 'click', event: 'click', scriptFunction: 'on_click' }] };
    graph.actionModule = { version: 1, eventId: 'click', passOutputId: 'result' };
  } else {
    const entry = graph.nodes[0], result = blueprintNodeDefaults('setOutput', 1);
    entry.name = '按钮动作开始';
    graph.exposedOutputs = [blueprintPin('allow', '允许继续', 'output', 'boolean')];
    result.properties = { outputId: 'allow', value: true };
    graph.nodes.push(result);
    graph.links.push({ id: makeId('blink'), fromNodeId: entry.id, fromPinId: 'exec', toNodeId: result.id, toPinId: 'exec_in' });
    graph.componentDefinition = { version: 2, events: [{ id: 'click', event: 'click', entryNodeId: entry.id }] };
    graph.actionModule = { version: 1, eventId: 'click', passOutputId: 'allow' };
  }
  const issue = uiActionModuleProblem(graph);
  if (issue) throw new Error(issue);
  addProjectGraphs(project, graph);
  requireProjectFormat(project, uiInteractionProjectFormat);
  synchronizeBlueprintSignatures(project, before);
  return graph.id;
}

export function updateUiActionModule(project: Project, graphId: string, patch: Pick<NonNullable<BlueprintGraph['actionModule']>, 'eventId' | 'passOutputId' | 'category'>): void {
  const graph = project.blueprints.find(item => item.id === graphId);
  if (!isUiActionModule(graph)) throw new Error('动作模块已变化，请重新打开。');
  const next = cloneData(graph.actionModule);
  if (Object.hasOwn(patch, 'category')) {
    if (patch.category?.trim()) next.category = uiActionCategorySchema.parse(patch.category);
    else delete next.category;
  }
  for (const field of ['eventId', 'passOutputId'] as const) if (Object.hasOwn(patch, field)) {
    const value = patch[field];
    if (value === undefined) delete next[field];
    else if (field === 'eventId' && !componentDefinitionV2(graph)?.events?.some(event => event.id === value)) throw new Error('请选择有效的动作执行入口。');
    else if (field === 'passOutputId' && !graph.exposedOutputs.some(pin => pin.id === value && pin.dataType === 'boolean')) throw new Error('放行结果必须使用开关输出。');
    else next[field] = value;
  }
  if (Object.hasOwn(patch, 'passOutputId') && next.passOutputId) {
    const output = graph.exposedOutputs.find(pin => pin.id === next.passOutputId)!;
    delete output.defaultValue;
  }
  graph.actionModule = next;
  requireProjectFormat(project, next.category ? pageCallableProjectFormat : uiInteractionProjectFormat);
}

export function uiActionModuleOptions(project: Project) {
  const sources = new Map<string, { id: string; name: string }[]>();
  for (const extension of project.extensions?.installed ?? []) for (const resource of extension.resources) {
    if (resource.kind !== 'blueprint') continue;
    const owners = sources.get(resource.projectId) ?? [];
    if (!owners.some(owner => owner.id === extension.id)) owners.push({ id: extension.id, name: extension.name });
    sources.set(resource.projectId, owners);
  }
  return project.blueprints.filter(isUiActionModule).map(graph => {
    const owners = sources.get(graph.id) ?? [], implementation = graph.script ? 'script' : 'blueprint';
    return { id: graph.id, name: graph.name, category: graph.actionModule.category ?? '自定义逻辑', description: graph.description?.trim() || '未填写动作模块说明。', group: owners.length ? 'extension' : 'local',
      detail: [implementation === 'script' ? '脚本实现' : '蓝图实现', ...owners.map(owner => owner.name)].join(' · '), keywords: [graph.id, ...owners.map(owner => owner.id)].join(' '), implementation, problem: uiActionModuleProblem(graph) } as const;
  });
}
