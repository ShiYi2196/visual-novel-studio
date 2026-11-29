import type { UiScriptBehavior } from './behavior-script-schema';
import { uiBuiltinReferenceFields } from './ui-builtin-references';

export function visitUiBehaviorComponentReferences(behavior: UiScriptBehavior, visit: (id: string, source: boolean, replace: (id: string) => void) => void): void {
  if (behavior.sourceId) visit(behavior.sourceId, true, id => { behavior.sourceId = id; });
  for (const [event, id] of Object.entries(behavior.eventSources ?? {})) visit(id, true, replacement => { behavior.eventSources![event] = replacement; });
  for (const input of Object.values(behavior.inputs)) {
    if (input.source === 'component') visit(input.componentId, false, id => { input.componentId = id; });
    if (input.source === 'object') visit(input.objectId, false, id => { input.objectId = id; });
    if (input.source === 'list' && (input.itemType === 'component' || input.itemType === 'object')) for (const [index, value] of input.values.entries()) {
      if (typeof value === 'string' && value) visit(value, false, id => { input.values[index] = id; });
    }
  }
  if (behavior.builtin) for (const field of uiBuiltinReferenceFields(behavior.builtin)) {
    if (field.type !== 'component' && field.type !== 'object') continue;
    if (!field.list && typeof field.value === 'string' && field.value) visit(field.value, false, id => { behavior.builtin!.fields[field.fieldId] = id; });
    const values = field.value;
    if (field.list && Array.isArray(values)) for (const [index, value] of values.entries()) if (typeof value === 'string' && value) visit(value, false, id => { values[index] = id; });
  }
}

export function uiBehaviorReferencesComponents(behavior: UiScriptBehavior, ids: ReadonlySet<string>): boolean {
  let found = false;
  visitUiBehaviorComponentReferences(behavior, id => { if (ids.has(id)) found = true; });
  return found;
}
