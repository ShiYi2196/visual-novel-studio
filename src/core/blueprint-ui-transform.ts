import type { BlueprintNode, BlueprintPin } from './model';
import { uiTransformFieldNames, uiTransformFields, type UiTransformField } from './ui-transform-value';

export function blueprintTransformFields(node: Pick<BlueprintNode, 'properties'>): UiTransformField[] {
  const selected = new Set(String(node.properties.fields ?? '').split(','));
  return uiTransformFields.filter(field => selected.has(field));
}

export function blueprintTransformPins(node: Pick<BlueprintNode, 'properties'>): BlueprintPin[] {
  return [...blueprintTransformFields(node).map(id => ({ id, name: uiTransformFieldNames[id], dataType: 'number' as const, direction: 'input' as const, required: false })),
    { id: 'result', name: '界面变换', dataType: 'uiTransform', direction: 'output', required: false }];
}

export function setBlueprintTransformField(node: BlueprintNode, field: UiTransformField, enabled: boolean) {
  const fields = new Set(blueprintTransformFields(node));
  if (enabled) fields.add(field);
  else { fields.delete(field); delete node.properties[field]; }
  node.properties.fields = uiTransformFields.filter(key => fields.has(key)).join(',');
  node.pins = blueprintTransformPins(node);
}
