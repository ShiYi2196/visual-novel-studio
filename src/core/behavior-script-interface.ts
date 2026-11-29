import { behaviorScriptPins, type ScriptProgram } from './behavior-script';
import { componentFieldPinType } from './component-v2-contract';
import type { BlueprintGraph, BlueprintPin } from './model';
import { cloneData } from './project-mutation';

function retainPins(next: BlueprintPin[], previous: BlueprintPin[]): BlueprintPin[] {
  return next.map(pin => {
    const old = previous.find(item => item.id === pin.id && item.dataType === pin.dataType);
    return old ? { ...pin, name: old.name, description: old.description, defaultValue: old.defaultValue, required: old.required } : pin;
  });
}

export function inspectBehaviorScriptInterface(graph: BlueprintGraph, program: ScriptProgram) {
  const pins = behaviorScriptPins(program);
  const exposedInputs = retainPins(pins.exposedInputs, graph.exposedInputs);
  const exposedOutputs = retainPins(pins.exposedOutputs, graph.exposedOutputs);
  const componentDefinition = graph.componentDefinition ? cloneData(graph.componentDefinition) : undefined;
  const impacts: string[] = [];
  if (componentDefinition?.version === 2) {
    const names = new Map(graph.exposedInputs.map(pin => [pin.id, pin.name]));
    const fields = componentDefinition.fields ?? {};
    const compatible = (id: string) => {
      const next = exposedInputs.find(pin => pin.id === id);
      const previous = graph.exposedInputs.find(pin => pin.id === id);
      return !!next && next.dataType === previous?.dataType && (!fields[id] || componentFieldPinType(fields[id]) === next.dataType);
    };
    for (const id of Object.keys(fields)) if (!compatible(id)) {
      impacts.push(`字段“${names.get(id) ?? id}”已移除或改变类型；同步清除它的字段设置，可撤销恢复。`);
      delete fields[id];
    }
    for (const [id, field] of Object.entries(fields)) if (field.visibleWhen && !compatible(field.visibleWhen.fieldId)) {
      impacts.push(`字段“${names.get(id) ?? id}”的显示条件不再适用；恢复为始终显示。`);
      delete field.visibleWhen;
    }
    for (const pin of exposedInputs) if (pin.dataType === 'list' && !fields[pin.id]) {
      fields[pin.id] = { type: 'list', itemType: 'string', defaultValue: [] };
    }
    if (Object.keys(fields).length) componentDefinition.fields = fields;
    else delete componentDefinition.fields;
    for (const key of ['targets', 'routes'] as const) {
      const entries = componentDefinition[key];
      if (!entries) continue;
      for (const id of Object.keys(entries)) if (!exposedInputs.some(pin => pin.id === id && pin.dataType === 'component')) {
        impacts.push(`字段“${names.get(id) ?? id}”不再是组件引用；清除${key === 'targets' ? '目标类型' : '页面功能'}设置。`);
        delete entries[id];
      }
      if (!Object.keys(entries).length) delete componentDefinition[key];
    }
    const retainCapabilities = <Capability extends { fieldId: string }>(entries: Capability[] | undefined, kind: 'variables' | 'objects') => entries?.filter(entry => {
        const field = fields[entry.fieldId];
        const type = field?.type === 'list' ? field.itemType : field?.type;
        const valid = compatible(entry.fieldId) && (kind === 'variables' ? type === 'variable' : type === 'object' || type === 'component');
        if (!valid) impacts.push(`字段“${names.get(entry.fieldId) ?? entry.fieldId}”的${kind === 'variables' ? '变量' : '对象'}访问能力不再适用；同步移除授权。`);
        return valid;
      });
    if (componentDefinition.capabilities) {
      const capabilities = componentDefinition.capabilities;
      if (capabilities.variables) capabilities.variables = retainCapabilities(capabilities.variables, 'variables');
      if (capabilities.objects) capabilities.objects = retainCapabilities(capabilities.objects, 'objects');
    }
  }
  return { exposedInputs, exposedOutputs, componentDefinition, impacts };
}
