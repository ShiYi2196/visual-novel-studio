import type { UiComponent } from './model';

export interface UiEventObject {
  object: UiComponent;
  members: readonly UiComponent[];
}

export function uiEventObjectDirectory(components: readonly UiComponent[]) {
  const componentsById = new Map(components.map(component => [component.id, component]));
  const rows = new Map<string, { object: UiComponent; members: UiComponent[] }>();
  const ownerByComponentId = new Map<string, UiEventObject>();
  const nested: UiComponent[] = [];
  const parentFor = (component: UiComponent) => {
    const parentId = component.objectId ?? (!component.objectRoot && component.templatePart ? component.parentId : undefined);
    const parent = parentId && parentId !== component.id ? componentsById.get(parentId) : undefined;
    return parent?.page === component.page ? parent : undefined;
  };
  for (const component of components) {
    if (component.objectId || parentFor(component)) { nested.push(component); continue; }
    const row = { object: component, members: [] };
    rows.set(component.id, row);
    ownerByComponentId.set(component.id, row);
  }
  for (const member of nested) {
    const visited = new Set([member.id]);
    let parent = parentFor(member);
    while (parent && !visited.has(parent.id)) {
      const owner = ownerByComponentId.get(parent.id);
      const row = owner && rows.get(owner.object.id);
      if (row) { row.members.push(member); ownerByComponentId.set(member.id, row); break; }
      visited.add(parent.id);
      parent = parentFor(parent);
    }
  }
  return { rows, ownerByComponentId };
}
