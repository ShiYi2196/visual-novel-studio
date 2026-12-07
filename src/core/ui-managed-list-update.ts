import { sameProjectValue } from './project-history';
import { type Project, type UiComponent, makeId, uiComponentLimit } from './model';
import { managedListDescendants, managedRowTemplateProblem } from './ui-managed-list';
import type { ManagedList, ManagedListRow } from './ui-managed-list-schema';

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
function inherit(base: unknown, local: unknown, source: unknown): unknown {
  if (sameProjectValue(base, local)) return source;
  if (!record(base) && base !== undefined || !record(local) || !record(source)) return local;
  const merged = { ...local };
  for (const field of new Set([...Object.keys(record(base) ? base : {}), ...Object.keys(source)])) {
    const next = inherit(record(base) ? base[field] : undefined, local[field], source[field]);
    if (next === undefined) delete merged[field]; else merged[field] = next;
  }
  return merged;
}

function derived(node: UiComponent, row: ManagedListRow, list: ManagedList): UiComponent {
  const mapped = { ...node, id: row.parts[node.id] };
  if (node.id === list.templateRootId) mapped.parentId = list.viewportId;
  else if (node.objectId) mapped.objectId = row.parts[node.objectId];
  else if (node.parentId) mapped.parentId = row.parts[node.parentId];
  return mapped;
}

function updatePage(before: UiComponent[], after: UiComponent[]): UiComponent[] {
  if (before === after || !before.some(component => component.scriptBehaviors?.some(behavior => behavior.builtin?.list))) return after;
  const original = new Map(before.map(node => [node.id, node])), updated = new Map(after.map(node => [node.id, node]));
  const locked = (node: UiComponent) => { const seen = new Set<string>(); let cursor: UiComponent | undefined = node; while (cursor && !seen.has(cursor.id)) { if (cursor.editor?.locked) return true; seen.add(cursor.id); cursor = updated.get(cursor.objectId ?? cursor.parentId ?? ''); } return false; };
  let changed = false;
  for (const host of after) for (const mounted of host.scriptBehaviors ?? []) {
    const list = mounted.builtin?.list;
    if (!list) continue;
    const prior = original.get(host.id)?.scriptBehaviors?.find(behavior => behavior.id === mounted.id)?.builtin?.list;
    if (!prior || prior.templateRootId !== list.templateRootId) continue;
    const oldTemplate = managedListDescendants(before, prior.templateRootId), template = managedListDescendants(after, list.templateRootId);
    if (!template.length || oldTemplate.length === template.length && oldTemplate.every((node, index) => node === template[index])) continue;
    const problem = managedRowTemplateProblem(template); if (problem) throw new Error(problem);
    const oldParts = new Map(oldTemplate.map(node => [node.id, node])), newParts = new Map(template.map(node => [node.id, node]));
    const propagate = (current: ManagedListRow): ManagedListRow => {
      const row = { ...current, parts: { ...current.parts } };
      const removable = new Set<string>();
      for (const node of template) if (!row.parts[node.id] && !oldParts.has(node.id)) row.parts[node.id] = makeId('ui');
      for (const [sourceId, id] of Object.entries(row.parts)) {
        const old = oldParts.get(sourceId), source = newParts.get(sourceId), local = updated.get(id);
        if (old === source) continue;
        if (!source) {
          if (!old) continue;
          if (local && sameProjectValue(derived(old, current, prior), local) && !locked(local)) removable.add(id);
          delete row.parts[sourceId];
        } else if (!old) updated.set(id, derived(source, row, list));
        else if (local) {
          if (locked(local)) continue;
          const merged = { ...inherit(derived(old, current, prior), local, derived(source, row, list)) as UiComponent };
          if (sourceId === list.templateRootId) Object.assign(merged, { parentId: local.parentId, x: local.x, y: local.y, width: local.width, height: local.height, name: local.name });
          updated.set(id, merged);
        }
      }
      if (removable.size) {
        for (const local of updated.values()) {
          if (removable.has(local.id)) continue;
          let parent = local.objectId ?? local.parentId;
          while (parent && removable.delete(parent)) { const ancestor = updated.get(parent); parent = ancestor?.objectId ?? ancestor?.parentId; }
        }
        for (const id of removable) updated.delete(id);
      }
      return row;
    };
    const next = { ...list, cells: list.cells.map(propagate), items: list.items.map(item => item.row ? { ...item, row: propagate(item.row) } : item) };
    updated.set(host.id, { ...host, scriptBehaviors: host.scriptBehaviors!.map(behavior => behavior === mounted ? { ...behavior, builtin: { ...mounted.builtin!, list: next } } : behavior) });
    changed = true;
  }
  if (updated.size > uiComponentLimit) throw new Error('更新行预制体后超过当前方案的对象数量上限。');
  return changed ? [...updated.values()] : after;
}

export function propagateManagedListTemplates(before: Project, after: Project): Project {
  if (!before.ui || !after.ui || before.ui === after.ui || before.id !== after.id) return after;
  const components = updatePage(before.ui.components, after.ui.components);
  let changed = components !== after.ui.components;
  const pages = after.ui.customPages === before.ui.customPages ? after.ui.customPages : after.ui.customPages.map(page => {
    const prior = before.ui.customPages.find(item => item.id === page.id);
    const nodes = prior && updatePage(prior.components, page.components);
    if (!nodes || nodes === page.components) return page;
    changed = true; return { ...page, components: nodes };
  });
  const instances = after.ui.instances === before.ui.instances ? after.ui.instances : after.ui.instances?.map(instance => {
    const prior = before.ui.instances?.find(item => item.id === instance.id);
    const nodes = prior && updatePage(prior.components, instance.components);
    if (!nodes || nodes === instance.components) return instance;
    changed = true; return { ...instance, components: nodes };
  });
  return changed ? { ...after, ui: { ...after.ui, components, customPages: pages, ...(instances ? { instances } : {}) } } : after;
}
