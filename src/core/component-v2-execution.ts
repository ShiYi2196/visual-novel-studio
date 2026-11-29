import type { BlueprintGraph, Project, VariableValue } from './model';
import { componentValueSchema, type ComponentValue, type ComponentMessage } from './component-v2-schema';
import { componentDefinitionV2, componentFieldForPin, componentFieldValueProblem, componentReferenceField, componentReferenceValueProblem } from './component-v2-contract';
import { uiRepeatRow } from './ui-repeat';
import type { UiComponent } from './model';
import type { ScriptCapabilities, ScriptJournal, ScriptType } from './behavior-script';
import { uiScriptComponentWriteGroups, type UiPropertyWriteGroup } from './ui-script-component-writes';
import { componentRuntimeLeaseAlive, copyComponentRuntimeValue, enqueueComponentRuntimeMessage, setComponentRuntimeState, type ComponentRuntimeLease, type ComponentRuntimeSnapshot } from './component-v2-state';
import { projectGraphs } from './project-resources';

export const componentClosingOperations = ['showUiPage', 'closeUiPage', 'preventPageClose', 'delay', 'confirmMessage', 'openDataDialog', 'finishDataDialog', 'runClickPlan', 'uiAction', 'switchScene', 'startDialogue', 'sceneAction', 'savedAction', 'effect', 'showBackground', 'showCharacter', 'hideCharacter', 'showChapter', 'camera', 'shake', 'animateUiProperty', 'playUiAnimation', 'playUiAnimationPreset', 'startTask', 'debounce', 'waitTask', 'finishMinigame'] as const;

export function componentVariableCapabilities(project: Project, graph: BlueprintGraph, inputs: Readonly<Record<string, ComponentValue>>): NonNullable<ScriptCapabilities['variables']> {
  const capabilities: NonNullable<ScriptCapabilities['variables']> = {};
  for (const declaration of componentDefinitionV2(graph)?.capabilities?.variables ?? []) {
    const value = inputs[declaration.fieldId], ids = Array.isArray(value) ? value : [value];
    if (value === undefined || value === '') continue;
    for (const [index, id] of ids.entries()) {
      const variable = project.variables.find(variable => variable.id === id);
      if (!variable || !['string', 'number', 'boolean', 'asset'].includes(variable.type) || declaration.access === 'readWrite' && variable.source) throw new Error('组件变量能力引用了不可读写的变量。');
      capabilities[Array.isArray(value) ? declaration.fieldId + ':' + index : declaration.fieldId] = { id: variable.id, type: variable.type as 'string' | 'number' | 'boolean' | 'asset', access: declaration.access };
    }
  }
  return capabilities;
}

export function componentScriptCapabilities(project: Project, graph: BlueprintGraph, inputs: Readonly<Record<string, ComponentValue>>): ScriptCapabilities {
  const definition = componentDefinitionV2(graph), capabilities: ScriptCapabilities = { variables: componentVariableCapabilities(project, graph, inputs), state: {}, components: {}, messages: {}, functions: {} };
  if (!definition) return capabilities;
  for (const field of definition.state ?? []) capabilities.state![field.id] = { type: field.type, ...(field.itemType ? { itemType: field.itemType } : {}) };
  for (const declaration of definition.capabilities?.objects ?? []) {
    const value = inputs[declaration.fieldId], ids = Array.isArray(value) ? value : [value];
    if (value === undefined || value === '') continue;
    for (const id of ids) {
      if (typeof id !== 'string') throw new Error('组件对象能力需要有效的对象或组件引用。');
      const existing = capabilities.components![id] ?? {};
      capabilities.components![id] = { ...existing, read: ['text', 'numberValue'], ...(declaration.access === 'write' ? { write: ['text', 'numberValue'] as const } : {}) };
    }
  }
  for (const name of definition.capabilities?.emits ?? []) {
    const message = definition.messages?.find(message => message.name === name);
    if (!message) throw new Error('组件消息能力缺少声明。');
    capabilities.messages![name] = { type: message.payloadType };
  }
  for (const id of definition.capabilities?.functions ?? []) {
    const target = projectGraphs(project).find(graph => graph.id === id);
    if (!target || target.kind !== 'function' || target.native || componentDefinitionV2(target) || target.exposedOutputs.length > 1) throw new Error('组件同步调用只能选择至多一个返回值的独立受限函数，不能调用其他组件定义。');
    const permitted = new Set(['string', 'number', 'boolean', 'component', 'asset', 'list', 'uiTransform']);
    if (target.exposedInputs.some(pin => !permitted.has(pin.dataType)) || target.exposedOutputs.some(pin => !permitted.has(pin.dataType))) throw new Error('组件同步函数使用了不受支持的参数类型。');
    capabilities.functions![id] = { inputs: target.exposedInputs.map(pin => ({ id: pin.id, type: pin.dataType as Exclude<ScriptType, 'void'> })), output: (target.exposedOutputs[0]?.dataType ?? 'void') as ScriptType };
  }
  return capabilities;
}

export function componentMessageValueProblem(declaration: ComponentMessage, value: unknown): string | undefined {
  if (!declaration.payloadType) return value === undefined || value === null ? undefined : '无载荷消息不能附带值。';
  if (declaration.payloadType === 'list') return Array.isArray(value) && componentValueSchema.safeParse(value).success ? undefined : '消息载荷需要受支持的有限值列表。';
  return componentFieldValueProblem({ type: declaration.payloadType }, value);
}

export function componentObjectCapability(graph: BlueprintGraph, inputs: Readonly<Record<string, ComponentValue>>, identity: unknown, access: 'read' | 'write'): boolean {
  const definition = componentDefinitionV2(graph);
  if (!definition) return true;
  return typeof identity === 'string' && identity !== '' && (definition.capabilities?.objects ?? []).some(declaration => {
    const value = inputs[declaration.fieldId];
    return (access === 'read' || declaration.access === 'write') && (Array.isArray(value) ? value.includes(identity) : value === identity);
  });
}

export function componentInputsProblem(graph: BlueprintGraph, inputs: Readonly<Record<string, ComponentValue>>): string | undefined {
  for (const pin of graph.exposedInputs) {
    const field = componentFieldForPin(graph, pin);
    if (!field) continue;
    const value = inputs[pin.id];
    if (value === undefined || value === '' && componentReferenceField(field) && pin.required) return `组件字段“${pin.name}”：${pin.required ? '缺少必填值。' : '没有可用的字段值。'}`;
    const problem = componentFieldValueProblem(field, value);
    if (problem) return '组件字段“' + pin.name + '”：' + problem;
  }
}

export function componentInputReferencesProblem(project: Project, graph: BlueprintGraph, inputs: Readonly<Record<string, ComponentValue>>, peers: readonly UiComponent[], owner: UiComponent): string | undefined {
  for (const pin of graph.exposedInputs) {
    const field = componentFieldForPin(graph, pin), value = inputs[pin.id];
    if (!field || !pin.required && (value === undefined || value === '' && ['asset', 'component', 'object', 'variable'].includes(field.type))) continue;
    const issue = componentReferenceValueProblem(project, peers, field, value, owner);
    if (issue) return '组件字段“' + pin.name + '”：' + issue;
    if (field.type === 'component' || field.type === 'object' || field.type === 'list' && ['component', 'object'].includes(field.itemType ?? '')) {
      const values = Array.isArray(value) ? value : [value];
      if (values.some(id => { const target = peers.find(peer => peer.id === id); return target && !!uiRepeatRow(peers, target); })) return '组件字段“' + pin.name + '”：目标不能位于重复记录行中。';
    }
  }
}

export function prepareComponentScriptJournal(project: Project, graph: BlueprintGraph, inputs: Readonly<Record<string, ComponentValue>>, snapshot: ComponentRuntimeSnapshot, lease: ComponentRuntimeLease, journal: Readonly<ScriptJournal>): { snapshot: ComponentRuntimeSnapshot; groups: UiPropertyWriteGroup[]; variables: Record<string, VariableValue> } {
  if (!componentRuntimeLeaseAlive(snapshot, lease)) throw new Error('组件实例已经关闭或停用，全部写入已取消。');
  const definition = componentDefinitionV2(graph);
  if (!definition) throw new Error('事务需要第二版组件定义。');
  const capabilities = componentScriptCapabilities(project, graph, inputs);
  const targets = new Set(Object.entries(capabilities.components ?? {}).filter(([, access]) => access.write?.length).map(([id]) => id));
  const groups = uiScriptComponentWriteGroups(journal.writes, targets);
  const allowedVariables = new Map(Object.values(capabilities.variables ?? {}).filter(access => access.access === 'readWrite').map(access => [access.id, access]));
  const variables: Record<string, VariableValue> = {};
  for (const write of journal.variableWrites) {
    const declaration = allowedVariables.get(write.id);
    if (!declaration || typeof write.value !== (declaration.type === 'asset' ? 'string' : declaration.type) || typeof write.value === 'number' && !Number.isFinite(write.value)) throw new Error('事务包含未声明或无效的变量写入。');
    variables[write.id] = write.value as VariableValue;
  }
  const changes = Object.fromEntries(journal.stateWrites.map(write => [write.id, copyComponentRuntimeValue(write.value)]));
  let next = setComponentRuntimeState(snapshot, lease, changes, (name, value) => {
    const field = definition.state?.find(field => field.id === name);
    return !!field && !componentFieldValueProblem({ type: field.type, itemType: field.itemType }, value);
  });
  for (const message of journal.messages) {
    const declaration = definition.messages?.find(declaration => declaration.name === message.name);
    if (!declaration || !definition.capabilities?.emits?.includes(message.name)) throw new Error('事务包含未声明的消息。');
    if (componentMessageValueProblem(declaration, message.value)) throw new Error('消息载荷不符合声明。');
    next = enqueueComponentRuntimeMessage(next, lease.pageId, lease.pageToken, message.name, message.value ?? null, lease);
  }
  return { snapshot: next, groups, variables };
}
