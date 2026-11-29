/**
 * A small language for describing where a document keeps the identity of
 * something else, and one walk that reads or rewrites those identities.
 * What the shapes say about a project lives in `project-references.ts`.
 */
import type { ReferenceKind } from './project-references';

export type ReferencePath = readonly (string | number)[];
export interface FoundReference {
  kind: ReferenceKind;
  id: string;
  /** `define` is where the identity is declared; `use` points at one declared elsewhere. */
  role: 'define' | 'use';
  path: ReferencePath;
  /** The identity is the key at the end of `path`, not the value stored there. */
  key?: true;
  /** The use changes what it names. */
  writes?: true;
  /** Rewrites the stored identity in place. Record keys and values inside encoded text are handled by the walk. */
  replace(id: string): void;
}
export interface ReferenceContext {
  /**
   * Some values only become identities through what they are passed to, such as
   * the inputs of a blueprint call. Those are reported when they name something
   * the context knows.
   */
  defines?(kind: ReferenceKind, id: string): boolean;
  isAssetParameter?(id: string): boolean;
  gamePresetPage?(id: string): string | undefined;
  pageInputType?(pageId: string, id: string): string | undefined;
  pageOutputType?(pageId: string, id: string): string | undefined;
  gamePresetField?(presetId: string, inputId: string): { widget?: string; columns?: readonly { key: string; type: string }[] } | undefined;
}
export type ReferenceVisitor = (found: FoundReference) => void;
export interface ReferenceWalk { visit: ReferenceVisitor; context: ReferenceContext; literal?(path: ReferencePath, key?: true): void }
type Replace = (next: unknown) => void;
export type CustomReferenceVisit = (value: unknown, path: ReferencePath, walk: ReferenceWalk, replace: Replace) => void;

export type ReferenceShape =
  | { t: 'id'; kind: ReferenceKind; role: 'define' | 'use'; writes?: true }
  /** A plain value that is an identity only when it names something of one of these kinds. */
  | { t: 'maybe'; kinds: readonly ReferenceKind[] }
  /** A page address: `ui:<system page>` or the identity of a custom page. */
  | { t: 'page'; known?: true }
  | { t: 'object'; fields: Readonly<Record<string, ReferenceShape>> }
  | { t: 'list'; item: ReferenceShape }
  | { t: 'record'; key?: ReferenceShape; value?: ReferenceShape }
  /** Text holding encoded JSON, as blueprint nodes keep structured settings. */
  | { t: 'json'; shape: ReferenceShape }
  /** An object whose meaning depends on one of its fields. `rest` applies to every case. */
  | { t: 'by'; field: string; cases: Readonly<Record<string, ReferenceShape>>; rest?: ReferenceShape }
  | { t: 'lazy'; shape: () => ReferenceShape }
  /** Identity-shaped text that names something outside the project, with the reason. */
  | { t: 'none'; reason: string }
  /** Content the schema cannot describe. `shape` covers its typed fields. */
  | { t: 'custom'; shape?: ReferenceShape; before?: boolean; manual?: boolean; visit: CustomReferenceVisit };

export const use = (kind: ReferenceKind): ReferenceShape => ({ t: 'id', kind, role: 'use' });
/** A use that changes what it names, such as setting a variable. */
export const writes = (kind: ReferenceKind): ReferenceShape => ({ t: 'id', kind, role: 'use', writes: true });
export const define = (kind: ReferenceKind): ReferenceShape => ({ t: 'id', kind, role: 'define' });
export const maybe = (...kinds: ReferenceKind[]): ReferenceShape => ({ t: 'maybe', kinds });
export const object = (fields: Record<string, ReferenceShape>): ReferenceShape => ({ t: 'object', fields });
export const list = (item: ReferenceShape): ReferenceShape => ({ t: 'list', item });
export const record = (key?: ReferenceShape, value?: ReferenceShape): ReferenceShape => ({ t: 'record', key, value });
export const json = (shape: ReferenceShape): ReferenceShape => ({ t: 'json', shape });
export const by = (field: string, cases: Record<string, ReferenceShape>, rest?: ReferenceShape): ReferenceShape => ({ t: 'by', field, cases, rest });
export const lazy = (shape: () => ReferenceShape): ReferenceShape => {
  // Recursive shapes are walked for every value they describe, so build each one once.
  let built: ReferenceShape | undefined;
  return { t: 'lazy', shape: () => built ??= shape() };
};
export const none = (reason: string): ReferenceShape => ({ t: 'none', reason });
export const pageAddress: ReferenceShape = { t: 'page' };
/** A page chosen in a blueprint. Older nodes may hold a menu screen's name instead, so only a declared custom page counts. */
export const pageValue: ReferenceShape = { t: 'page', known: true };
export const stageObjectAddress: ReferenceShape = { t: 'custom', visit(value, path, walk, replace) {
  if (typeof value !== 'string') return;
  const visual = value.match(/^stage:visual:([a-z][a-z0-9_]{0,63})$/);
  if (visual) { visitShape(use('visualInstance'), visual[1], path, walk, next => { if (typeof next === 'string') replace('stage:visual:' + next); }); return; }
  const numbered = value.match(/^stage:actor:actor-number:([a-z][a-z0-9_]{0,63}):([1-9][0-9]*)$/);
  if (numbered) { visitShape(use('character'), numbered[1], path, walk, next => { if (typeof next === 'string') replace('stage:actor:actor-number:' + next + ':' + numbered[2]); }); return; }
  const actor = value.match(/^stage:actor:([a-z][a-z0-9_]{0,63})$/);
  if (actor) visitShape(use('character'), actor[1], path, walk, next => { if (typeof next === 'string') replace('stage:actor:' + next); });
} };

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

function walkShape(shape: ReferenceShape, value: unknown, path: ReferencePath, walk: ReferenceWalk, replace: Replace): void {
  if (value === undefined || value === null) return;
  switch (shape.t) {
    case 'id':
      if (typeof value === 'string' && value) walk.visit({ kind: shape.kind, id: value, role: shape.role, path, replace, ...(shape.writes ? { writes: true as const } : {}) });
      return;
    case 'maybe': {
      if (typeof value !== 'string' || !value || !walk.context.defines) return;
      const kind = shape.kinds.find(candidate => walk.context.defines!(candidate, value));
      if (kind) walk.visit({ kind, id: value, role: 'use', path, replace });
      return;
    }
    case 'page':
      if (typeof value !== 'string' || !value) return;
      if (value.startsWith('ui:')) walk.visit({ kind: 'builtinPage', id: value.slice(3), role: 'use', path, replace: next => replace('ui:' + next) });
      else if (!shape.known || walk.context.defines?.('customPage', value)) walk.visit({ kind: 'customPage', id: value, role: 'use', path, replace });
      return;
    case 'object':
      if (!isRecord(value)) return;
      for (const [key, field] of Object.entries(shape.fields)) if (Object.hasOwn(value, key)) {
        walk.literal?.([...path, key], true);
        walkShape(field, value[key], [...path, key], walk, next => { value[key] = next; });
      }
      return;
    case 'list':
      if (!Array.isArray(value)) return;
      value.forEach((item, index) => walkShape(shape.item, item, [...path, index], walk, next => { value[index] = next; }));
      return;
    case 'record': {
      if (!isRecord(value)) return;
      const renamed = new Map<string, string>();
      const keys: ReferenceWalk = { context: walk.context, visit: found => walk.visit({ ...found, key: true }), literal: walk.literal && (path => walk.literal!(path, true)) };
      for (const key of Object.keys(value)) {
        if (shape.key) walkShape(shape.key, key, [...path, key], keys, next => { if (typeof next === 'string' && next !== key) renamed.set(key, next); });
        if (shape.value) walkShape(shape.value, value[key], [...path, key], walk, next => { value[key] = next; });
      }
      if (!renamed.size) return;
      // Rebuild in the original order so a renamed key keeps its place.
      const entries = Object.entries(value).map(([key, item]) => [renamed.get(key) ?? key, item] as const);
      for (const key of Object.keys(value)) delete value[key];
      for (const [key, item] of entries) value[key] = item;
      return;
    }
    case 'json': {
      if (typeof value !== 'string' || !value) return;
      let decoded: unknown;
      try { decoded = JSON.parse(value); } catch { return; }
      let changed = false;
      const inner: ReferenceWalk = { ...walk, visit: found => walk.visit({ ...found, replace: next => { changed = true; found.replace(next); } }) };
      walkShape(shape.shape, decoded, path, inner, next => { decoded = next; changed = true; });
      if (changed) replace(JSON.stringify(decoded));
      return;
    }
    case 'by': {
      if (!isRecord(value)) return;
      if (shape.rest) walkShape(shape.rest, value, path, walk, replace);
      const chosen = shape.cases[String(value[shape.field])];
      if (chosen) walkShape(chosen, value, path, walk, replace);
      return;
    }
    case 'lazy': walkShape(shape.shape(), value, path, walk, replace); return;
    case 'none': if (typeof value === 'string') walk.literal?.(path); return;
    case 'custom':
      if (shape.before) shape.visit(value, path, walk, replace);
      if (shape.shape && !shape.manual) walkShape(shape.shape, value, path, walk, replace);
      if (!shape.before) shape.visit(value, path, walk, replace);
      return;
  }
}

/** Lets content the schema cannot describe (blueprint node settings) reuse the same walk. */
export function visitShape(shape: ReferenceShape, value: unknown, path: ReferencePath, walk: ReferenceWalk, replace: Replace = () => undefined): void {
  walkShape(shape, value, path, walk, replace);
}

/** Calls `visit` for every identity declared or used in `value`. `replace` edits `value` itself. */
export function visitReferences(value: unknown, shape: ReferenceShape, visit: ReferenceVisitor, context: ReferenceContext = {}): void {
  walkShape(shape, value, [], { visit, context }, () => undefined);
}

export type CollectedReference = Omit<FoundReference, 'replace'>;
export function collectReferences(value: unknown, shape: ReferenceShape, context: ReferenceContext = {}): CollectedReference[] {
  const found: CollectedReference[] = [];
  visitReferences(value, shape, ({ replace: _replace, ...described }) => found.push(described), context);
  return found;
}

/** Returns a copy of `value` in which each identity `rewrite` answers for has its new name. */
export function rewriteReferences<T>(value: T, shape: ReferenceShape, rewrite: (found: CollectedReference) => string | undefined, context: ReferenceContext = {}): T {
  const copy = structuredClone(value);
  // Each stored identity is visited once, so a new name is never mistaken for an old one.
  visitReferences(copy, shape, found => {
    const { replace, ...described } = found;
    const next = rewrite(described);
    if (next !== undefined && next !== found.id) replace(next);
  }, context);
  return copy;
}
