import type { Project } from './model';

type SnapshotFieldUpdate = ProjectSnapshotUpdate | { kind: 'remove' };
export type ProjectSnapshotUpdate =
  | { kind: 'replace'; value: unknown }
  | { kind: 'patch'; fields: [key: string, update: SnapshotFieldUpdate][] };

function snapshotContainer(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object') return false;
  const prototype = Object.getPrototypeOf(value);
  return Array.isArray(value) || prototype === Object.prototype || prototype === null;
}

function snapshotUpdate(before: unknown, next: unknown): ProjectSnapshotUpdate | undefined {
  if (Object.is(before, next)) return undefined;
  if (!snapshotContainer(before) || !snapshotContainer(next) || Object.getPrototypeOf(before) !== Object.getPrototypeOf(next)
    || (Array.isArray(before) && before.length !== next.length)) return { kind: 'replace', value: next };
  const fields: [string, SnapshotFieldUpdate][] = [];
  for (const key of Object.keys(before)) {
    if (!Object.hasOwn(next, key)) fields.push([key, { kind: 'remove' }]);
    else {
      const update = snapshotUpdate(before[key], next[key]);
      if (update) fields.push([key, update]);
    }
  }
  for (const key of Object.keys(next)) {
    if (!Object.hasOwn(before, key)) fields.push([key, { kind: 'replace', value: next[key] }]);
  }
  return fields.length ? { kind: 'patch', fields } : undefined;
}

function setOwnField(target: object, key: string, value: unknown) {
  Object.defineProperty(target, key, { value, enumerable: true, configurable: true, writable: true });
}

function applySnapshotUpdate(before: unknown, update: ProjectSnapshotUpdate | undefined): unknown {
  if (!update) return before;
  if (update.kind === 'replace') return update.value;
  if (!snapshotContainer(before)) throw new Error('后台检查的工程快照无法应用修改。');
  const array = Array.isArray(before);
  const next = array ? new Array<unknown>(before.length) : { ...before };
  if (array) for (const key of Object.keys(before)) setOwnField(next, key, before[key]);
  else if (Object.getPrototypeOf(before) === null) Object.setPrototypeOf(next, null);
  for (const [key, field] of update.fields) {
    if (field.kind === 'remove') Reflect.deleteProperty(next, key);
    else setOwnField(next, key, applySnapshotUpdate(Object.hasOwn(before, key) ? before[key] : undefined, field));
  }
  return next;
}

export function projectSnapshotUpdate(before: Project, next: Project): ProjectSnapshotUpdate | undefined {
  return snapshotUpdate(before, next);
}

export function applyProjectSnapshotUpdate(before: Project, update: ProjectSnapshotUpdate | undefined): Project {
  return applySnapshotUpdate(before, update) as Project;
}
