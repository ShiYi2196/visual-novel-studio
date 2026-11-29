import type { BuiltinComponent } from './component-v2-schema';
import { uiAttachedBuiltinDescription } from './ui-builtin-description';

export function uiBuiltinReferenceFields(mount: BuiltinComponent) {
  const description = uiAttachedBuiltinDescription(mount.type);
  if (!description) return [];
  return Object.entries(description.fields).flatMap(([fieldId, field]) => {
    const type = field.type === 'list' ? field.itemType : field.type;
    if (!['asset', 'variable', 'component', 'object'].includes(type ?? '')) return [];
    return [{ fieldId, type, list: field.type === 'list', value: mount.fields[fieldId] }];
  });
}
