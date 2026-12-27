import type { UiComponent } from './model';

export interface UiEventObject {
  object: UiComponent;
  members: readonly UiComponent[];
}

export function uiEventObjectDirectory(components: readonly UiComponent[]) {
  const unique = new Map<string, UiComponent | undefined>();
  for (const component of components) {
    if (component.id) unique.set(component.id, unique.has(component.id) ? undefined : component);
  }
  const rows = new Map<string, { object: UiComponent; members: UiComponent[] }>();
  const ownerByComponentId = new Map<string, UiEventObject>();
  for (const object of unique.values()) {
    if (!object?.objectRoot || object.kind !== 'panel' || object.objectId) continue;
    const row = { object, members: [] };
    rows.set(object.id, row);
    ownerByComponentId.set(object.id, row);
  }
  for (const member of unique.values()) {
    if (!member?.objectId || member.objectRoot || member.parentId) continue;
    const row = rows.get(member.objectId);
    if (!row || row.object.page !== member.page) continue;
    row.members.push(member);
    ownerByComponentId.set(member.id, row);
  }
  return { rows, ownerByComponentId, components: components.filter(component => ownerByComponentId.has(component.id)) };
}

export type UiEventObjectDirectory = ReturnType<typeof uiEventObjectDirectory>;
