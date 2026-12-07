import { Immer, current, isDraft, original, type Draft } from 'immer';
import type { BlueprintGraph, Project } from './model';
import { propagateManagedListTemplates } from './ui-managed-list-update';
import { cloneData } from './clone-data';
export { cloneData } from './clone-data';

// Existing authoring helpers also operate on fresh, mutable imports. Keep
// freezing local to their callers; editor snapshots are protected by drafting.
const transactions = new Immer({ autoFreeze: false });

/** Copy only changed branches while preserving the existing mutation API. */
export function mutateProject(before: Project, edit: (draft: Project, before: Project) => void): Project {
  const after = transactions.produce(before, draft => { edit(draft, before); });
  return propagateManagedListTemplates(before, after);
}

/** Snapshot one draft record without asking Immer to recursively clone raw,
 * untouched resources under a modified root (our authoring API cannot freeze them).
 * Newly assigned mutable values are detached, so later edits cannot alter the capture. */
function snapshotRecord<T extends object>(draft: T, fields: Record<string, (value: any) => any> = {}): T {
  if (!isDraft(draft)) return cloneData(draft);
  const base = original(draft as Draft<T>) as T;
  const result: Record<string, unknown> = {};
  const keys = Object.keys(draft);
  let changed = keys.length !== Object.keys(base).length;
  for (const key of keys) {
    const value = (draft as Record<string, unknown>)[key], prior = (base as Record<string, unknown>)[key];
    const next = fields[key] ? fields[key](value) : isDraft(value) ? current(value)
      : value === prior || !value || typeof value !== 'object' ? value : cloneData(value);
    result[key] = next;
    if (!Object.hasOwn(base, key) || next !== prior) changed = true;
  }
  return changed ? result as T : base;
}

function snapshotArray<T>(array: T[], item: (value: T) => T): T[] {
  if (!isDraft(array)) return cloneData(array);
  const base = original<T[]>(array as Draft<T[]>) as T[];
  const result = array.map(item);
  return result.length === base.length && result.every((value, index) => value === base[index]) ? base : result;
}

const snapshotGraph = (graph: BlueprintGraph) => snapshotRecord(graph, {
  nodes: (nodes: BlueprintGraph['nodes']) => snapshotArray(nodes, node => isDraft(node) ? current(node) : cloneData(node)),
  links: (links: BlueprintGraph['links']) => snapshotArray(links, link => isDraft(link) ? current(link) : cloneData(link)),
});

/** Read-only transaction state; untouched resource and graph/node identities survive. */
export function projectReadSnapshot(project: Project): Project {
  return isDraft(project) ? snapshotRecord(project, {
    blueprints: (graphs: BlueprintGraph[]) => snapshotArray(graphs, snapshotGraph),
    timelinePresets: (graphs?: BlueprintGraph[]) => graphs && snapshotArray(graphs, snapshotGraph),
  }) : project;
}

/** Mutable callers need a defensive copy; transaction captures include any pending
 * performance materialization and cannot be overwritten by the following edit. */
export function projectEditSnapshot(project: Project): Project {
  return isDraft(project) ? projectReadSnapshot(project) : cloneData(project);
}
