import type { BlueprintGraph, BlueprintPin, Project, UiComponent } from './model';
import type { UiBehaviorDefinitionV2, UiScriptBehavior, UiScriptInput } from './behavior-script-schema';
import { componentValueSchema, type ComponentEvent, type ComponentField, type ComponentValue } from './component-v2-schema';
import { isUiTransform } from './ui-transform-value';
import { cloneData } from './project-mutation';

export function componentDefinitionV2(graph: BlueprintGraph | undefined): UiBehaviorDefinitionV2 | undefined {
  return graph?.componentDefinition?.version === 2 ? graph.componentDefinition : undefined;
}

export function componentFieldPinType(field: ComponentField): BlueprintPin['dataType'] {
  if (field.type === 'enum' || field.type === 'color' || field.type === 'variable') return 'string';
  if (field.type === 'object') return 'component';
  if (field.type === 'list') return 'list';
  return field.type;
}

export function componentFieldForPin(graph: BlueprintGraph, pin: BlueprintPin): ComponentField | undefined {
  const authored = componentDefinitionV2(graph)?.fields?.[pin.id];
  if (authored) return authored.targetKind || !graph.componentDefinition?.targets?.[pin.id] ? authored : { ...authored, targetKind: graph.componentDefinition.targets[pin.id] };
  if (['string', 'number', 'boolean', 'asset', 'component', 'uiTransform'].includes(pin.dataType)) return { type: pin.dataType as ComponentField['type'], defaultValue: pin.defaultValue, ...(graph.componentDefinition?.targets?.[pin.id] ? { targetKind: graph.componentDefinition.targets[pin.id] } : {}) };
}

export function componentReferenceField(field: ComponentField): boolean {
  return ['asset', 'component', 'object', 'variable'].includes(field.type);
}

export function componentFieldTypeDefault(field: ComponentField): ComponentValue | undefined {
  switch (field.type) {
    case 'number': return Math.max(field.min ?? -Infinity, Math.min(field.max ?? Infinity, 0));
    case 'boolean': return false;
    case 'uiTransform': return {};
    case 'color': return '#ffffff';
    case 'list': return [];
    case 'string': return '';
    case 'enum': return field.options?.[0]?.value;
    default: return undefined;
  }
}

export function componentInputDefault(graph: BlueprintGraph, pin: BlueprintPin, field = componentFieldForPin(graph, pin)): ComponentValue | undefined {
  if (!componentDefinitionV2(graph) || !field) return pin.defaultValue;
  const authored = field.defaultValue ?? pin.defaultValue;
  if (authored !== undefined || pin.required) return authored;
  return componentReferenceField(field) ? '' : componentFieldTypeDefault(field);
}

export function componentFieldValueProblem(field: ComponentField, value: unknown): string | undefined {
  if (!componentValueSchema.safeParse(value).success) return '字段值必须是受支持的有限值，不能包含任意对象。';
  if (field.type === 'uiTransform') return isUiTransform(value) ? undefined : '需要界面变换。';
  if (field.type === 'list') {
    if (!Array.isArray(value)) return '需要列表。';
    if (value.length > (field.maxItems ?? 1024)) return `列表最多 ${field.maxItems ?? 1024} 项。`;
    if (!field.itemType) return '列表需要声明每项类型。';
    const item: ComponentField = { ...field, type: field.itemType, itemType: undefined, maxItems: undefined };
    for (let index = 0; index < value.length; index++) {
      const problem = componentFieldValueProblem(item, value[index]);
      if (problem) return `第 ${index + 1} 项：${problem}`;
    }
    return;
  }
  if (field.type === 'number') {
    if (typeof value !== 'number') return '需要数值。';
    if (field.min !== undefined && value < field.min) return `不能小于 ${field.min}。`;
    if (field.max !== undefined && value > field.max) return `不能大于 ${field.max}。`;
    return;
  }
  if (field.type === 'boolean') return typeof value === 'boolean' ? undefined : '需要开关。';
  if (typeof value !== 'string') return '需要文字或对应资源引用。';
  if (field.type === 'color' && !/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(value)) return '颜色使用 #RRGGBB 或 #RRGGBBAA。';
  if (field.type === 'enum' && !field.options?.some(option => option.value === value)) return '此值不在已声明的选项中。';
}

export function componentFieldVisible(field: ComponentField, values: Readonly<Record<string, ComponentValue | undefined>>): boolean {
  return !field.visibleWhen || values[field.visibleWhen.fieldId] === field.visibleWhen.equals;
}

export function uiComponentEvents(graph: BlueprintGraph, behavior: UiScriptBehavior): ComponentEvent[] {
  const definition = componentDefinitionV2(graph);
  if (definition?.events?.length) return definition.events;
  return [{ id: 'default', event: behavior.event }];
}

export function componentInitialState(graph: BlueprintGraph): Record<string, ComponentValue> {
  return Object.fromEntries((componentDefinitionV2(graph)?.state ?? []).map(state => [state.id, cloneData(state.initial)]));
}

export interface ComponentArgumentContext {
  parameter(id: string): ComponentValue | undefined;
  pageInput?(pageId: string, parameterId: string): ComponentValue | undefined;
}

export function uiComponentArguments(graph: BlueprintGraph, behavior: UiScriptBehavior, componentId: string, payload: Readonly<Record<string, ComponentValue>>, context: ComponentArgumentContext): Record<string, ComponentValue> {
  const result: Record<string, ComponentValue> = {};
  const inputValue = (input: UiScriptInput | undefined, fallback: ComponentValue | undefined, field: ComponentField | undefined, required: boolean): ComponentValue | undefined => {
    if (!input) return fallback;
    if (input.source === 'constant') return input.value;
    if (input.source === 'component') return input.componentId;
    if (input.source === 'object') return input.objectId;
    if (input.source === 'asset') return input.assetId;
    if (input.source === 'variable') return input.variableId;
    if (input.source === 'parameter') return context.parameter(input.parameterId);
    if (input.source === 'pageInput') return context.pageInput?.(input.pageId, input.parameterId) ?? fallback;
    if (input.source === 'list') return input.values;
    if (input.source === 'self') return componentId;
    const value = payload[input.source] ?? fallback;
    if (value === undefined || required || !field) return value;
    const compatible = field.type === 'list' ? Array.isArray(value)
      : field.type === 'uiTransform' ? typeof value === 'object' && !Array.isArray(value)
        : typeof value === (field.type === 'number' || field.type === 'boolean' ? field.type : 'string');
    return compatible ? value : fallback;
  };
  for (const pin of graph.exposedInputs) {
    const field = componentFieldForPin(graph, pin), value = inputValue(behavior.inputs[pin.id], componentInputDefault(graph, pin, field), field, pin.required);
    if (value !== undefined && componentValueSchema.safeParse(value).success) result[pin.id] = cloneData(value);
  }
  return result;
}

export function componentReferenceValueProblem(project: Project, peers: readonly UiComponent[], field: ComponentField, value: ComponentValue, owner: UiComponent): string | undefined {
  if (field.type === 'list') {
    if (!Array.isArray(value) || !field.itemType) return '列表类型不匹配。';
    for (const item of value) {
      const problem = componentReferenceValueProblem(project, peers, { ...field, type: field.itemType, itemType: undefined }, item, owner);
      if (problem) return problem;
    }
    return;
  }
  if (field.type === 'asset') {
    const asset = project.assets.find(asset => asset.id === value);
    if (!asset || field.assetKind && asset.kind !== field.assetKind) return '素材不存在或类型不匹配。';
  }
  if (field.type === 'variable') {
    const variable = project.variables.find(variable => variable.id === value);
    if (!variable || field.variableType && variable.type !== field.variableType) return '作品变量不存在或类型不匹配。';
    if (field.access === 'readWrite' && variable.source) return '引擎提供的数据只能读取。';
  }
  if (field.type === 'object' || field.type === 'component') {
    const target = peers.find(component => component.id === value);
    if (!target || target.page !== owner.page) return '目标必须属于当前页面。';
    if (field.type === 'object' && !target.objectRoot) return '需要对象根。';
    if (field.type === 'component' && target.objectRoot) return '需要对象上的组件。';
    if (field.targetKind && (field.targetKind === 'stageDisplay' ? !target.stageDisplay : !!target.stageDisplay || target.kind !== field.targetKind)) return '目标组件类型不匹配。';
  }
}

export function componentV2DefinitionProblem(graph: BlueprintGraph): string | undefined {
  const definition = componentDefinitionV2(graph);
  if (!definition) return;
  const fields = definition.fields ?? {};
  if (Object.keys(fields).some(id => id === 'constructor' || id === 'prototype')) return '组件字段使用了保留名称。';
  for (const [id, field] of Object.entries(fields)) {
    const pin = graph.exposedInputs.find(pin => pin.id === id);
    if (!pin) return `组件字段“${id}”没有对应的公开输入。`;
    if (pin.dataType !== componentFieldPinType(field)) return `字段“${pin.name}”的蓝图引脚类型需要 ${componentFieldPinType(field)}。`;
    if (field.visibleWhen && (!graph.exposedInputs.some(input => input.id === field.visibleWhen!.fieldId) || field.visibleWhen.fieldId === id)) return `字段“${pin.name}”的显隐条件必须引用其他公开字段。`;
    const value = field.defaultValue ?? pin.defaultValue;
    if (value !== undefined) {
      const problem = componentFieldValueProblem(field, value);
      if (problem) return `字段“${pin.name}”的默认值：${problem}`;
    }
    if ((['component', 'object', 'variable'].includes(field.type) && value)
      || field.type === 'list' && ['component', 'object', 'variable'].includes(field.itemType ?? '') && Array.isArray(value) && value.length) return `字段“${pin.name}”的目标应由挂载实例指定，不能固定在定义内。`;
  }
  const unique = (items: readonly string[]) => new Set(items).size === items.length;
  if (!unique((definition.state ?? []).map(state => state.id))) return '实例状态标识重复。';
  if (!unique((definition.messages ?? []).map(message => message.name))) return '组件消息名称重复。';
  const events = definition.events ?? [];
  if (!unique(events.map(event => event.id))) return '组件事件标识重复。';
  for (const event of events) {
    if (graph.script) {
      if (event.entryNodeId) return '脚本实现不能引用蓝图事件入口。';
    } else if (!event.entryNodeId || !graph.nodes.some(node => node.id === event.entryNodeId && node.type === 'event')) return `事件“${event.id}”需要连接本定义内的事件开始节点。`;
    if (event.event === 'message' && !definition.messages?.some(message => message.name === event.message)) return `事件“${event.id}”订阅的消息尚未声明。`;
  }
  const capabilities = definition.capabilities;
  if (!unique((capabilities?.variables ?? []).map(capability => capability.fieldId)) || !unique((capabilities?.objects ?? []).map(capability => capability.fieldId))
    || !unique(capabilities?.emits ?? []) || !unique(capabilities?.receives ?? []) || !unique(capabilities?.functions ?? [])) return '同类能力声明不能重复。';
  for (const capability of capabilities?.variables ?? []) {
    const field = fields[capability.fieldId];
    if (!field || field.type !== 'variable' && !(field.type === 'list' && field.itemType === 'variable')) return `变量能力“${capability.fieldId}”必须指向作品变量字段。`;
    if (capability.access === 'readWrite' && field.access !== 'readWrite') return `变量字段“${capability.fieldId}”未允许修改。`;
  }
  for (const capability of capabilities?.objects ?? []) {
    const field = fields[capability.fieldId];
    if (!field || !['object', 'component'].includes(field.type) && !(field.type === 'list' && ['object', 'component'].includes(field.itemType ?? ''))) return `对象能力“${capability.fieldId}”必须指向对象或组件字段。`;
  }
  for (const message of [...capabilities?.emits ?? [], ...capabilities?.receives ?? []]) if (!definition.messages?.some(item => item.name === message)) return `能力中使用的消息“${message}”尚未声明。`;
  for (const event of events) if (event.event === 'message' && !capabilities?.receives?.includes(event.message!)) return `消息“${event.message}”没有声明订阅能力。`;
}
