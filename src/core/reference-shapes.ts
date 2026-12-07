/**
 * A small language for describing where a document keeps the identity of
 * something else, and one walk that reads or rewrites those identities.
 * What the shapes say about a project lives in `project-references.ts`.
 */
import type { ReferenceKind } from './project-references';
import { isBuiltinUiAnimationPresetId } from './ui-animation-preset-schema';

export type ReferencePath = readonly (string | number)[];
export interface ReferenceOwner { kind: 'page' | 'graph' | 'uiClickPlan'; id: string }
export interface InteractionNodeContract { type: 'runClickPlan' | 'openDataDialog' | 'finishDataDialog' | 'startGame'; owner: ReferenceOwner }
export interface InteractionReferenceScope {
  planId?: string; graphId?: string; pages?: readonly string[]; planPages?: readonly string[];
  variableWrite?: boolean;
  producerAt?(id: string, path: ReferencePath): ReferenceOwner | undefined;
  nodes?: ReadonlyMap<string, InteractionNodeContract>;
}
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
  storyTarget?: true;
  owner?: ReferenceOwner;
  possibleOwners?: readonly ReferenceOwner[];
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
  graphInputType?(graphId: string, id: string): string | undefined;
  pageInputType?(pageId: string, id: string): string | undefined;
  pageOutputType?(pageId: string, id: string): string | undefined;
  clickPlanPort?(planId: string, direction: 'inputs' | 'outputs', id: string): { type: string; itemType?: string } | undefined;
  clickPlanPages?(planId: string): readonly string[];
  interactionVariableWrite?(kind: 'module' | 'planInput' | 'planOutput', id: string, portId: string): boolean;
  installationContext?(installation: unknown, context: ReferenceContext): ReferenceContext;
  interactionScope?: InteractionReferenceScope;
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
export function withReferenceContext(shape: ReferenceShape, derive: (value: unknown, path: ReferencePath, context: ReferenceContext) => ReferenceContext): ReferenceShape {
  return { t: 'custom', shape, manual: true, visit(value, path, walk, replace) {
    visitShape(shape, value, path, { ...walk, context: derive(value, path, walk.context) }, replace);
  } };
}
export function ownedIdentity(kind: ReferenceKind, owners: (context: ReferenceContext) => readonly ReferenceOwner[], role: 'define' | 'use' = 'use', write = false): ReferenceShape {
  const shape = role === 'define' ? define(kind) : write ? writes(kind) : use(kind);
  return { t: 'custom', shape, manual: true, visit(value, path, walk, replace) {
    const addresses = owners(walk.context);
    visitShape(shape, value, path, { ...walk, visit: found => walk.visit(addresses.length === 1 ? { ...found, owner: addresses[0] }
      : addresses.length > 1 ? { ...found, possibleOwners: addresses } : found) }, replace);
  } };
}
export const pageAddress: ReferenceShape = { t: 'page' };
/** A page chosen in a blueprint. Older nodes may hold a menu screen's name instead, so only a declared custom page counts. */
export const pageValue: ReferenceShape = { t: 'page', known: true };
export const storyTargetAddress: ReferenceShape = { t: 'custom', shape: use('node'), manual: true, visit(value, path, walk, replace) {
  visitShape(use('node'), value, path, { ...walk, visit: found => walk.visit({ ...found, storyTarget: true }) }, replace);
} };
export const uiAnimationPresetAddress: ReferenceShape = { t: 'custom', shape: use('uiAnimationPreset'), manual: true, visit(value, path, walk, replace) {
  if (typeof value !== 'string' || !value) return;
  if (isBuiltinUiAnimationPresetId(value)) walk.visit({ kind: 'builtinUiAnimationPreset', id: value, role: 'use', path, replace() {} });
  else visitShape(use('uiAnimationPreset'), value, path, walk, replace);
} };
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
      if (new Set(entries.map(([key]) => key)).size !== entries.length) throw new Error(`重命名会覆盖 ${path.join('.')} 中已有的同名项目。`);
      for (const key of Object.keys(value)) delete value[key];
      for (const [key, item] of entries) {
        if (key === '__proto__') Object.defineProperty(value, key, { value: item, enumerable: true, writable: true, configurable: true });
        else value[key] = item;
      }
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

function copyDocumentTree(value: unknown, ancestors: WeakSet<object>): unknown {
  if (!value || typeof value !== 'object') return value;
  const array = Array.isArray(value);
  if (!array && Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) return structuredClone(value);
  if (ancestors.has(value)) throw new Error('引用数据包含循环对象，不能保存或复制。');
  ancestors.add(value);
  const result = array ? (value as unknown[]).map(item => copyDocumentTree(item, ancestors))
    : Object.fromEntries(Object.entries(value).map(([key, item]) => [key, copyDocumentTree(item, ancestors)]));
  ancestors.delete(value);
  return result;
}

/** Returns a copy of `value` in which each identity `rewrite` answers for has its new name. */
export function rewriteReferences<T>(value: T, shape: ReferenceShape, rewrite: (found: CollectedReference) => string | undefined, context: ReferenceContext = {}): T {
  const copy = copyDocumentTree(value, new WeakSet()) as T;
  // Each stored identity is visited once, so a new name is never mistaken for an old one.
  visitReferences(copy, shape, found => {
    const { replace, ...described } = found;
    const next = rewrite(described);
    if (next !== undefined && next !== found.id) replace(next);
  }, context);
  return copy;
}
