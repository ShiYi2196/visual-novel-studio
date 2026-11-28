import type { Project, UiComponent } from './model';
import { canStoreUiTemplates, iconScaleFormat, latestProjectFormat, pageAndBindingFormat, projectFormatVersion } from './project-format';
import { sameProjectValue } from './project-history';
import { refreshUiTemplateFontSizes } from './ui-component-templates';
import type { UiController } from './ui-controller-schema';

export interface UiDraft { base: Project; value: Project }
export type UiDraftMergeChoice = 'current' | 'draft';
export type UiDraftMergeChoices = Readonly<Record<string, UiDraftMergeChoice>>;
export interface UiDraftMergeConflict {
  kind: 'structure' | 'field';
  key: string;
  path: readonly (string | number)[];
  base: unknown;
  value: unknown;
  current: unknown;
  controllerOpenSlots?: { base: UiController['openSlots']; value: UiController['openSlots']; current: UiController['openSlots'] };
  controllerEnabled?: { base: boolean; value: boolean; current: boolean; merged: boolean };
  controllerLock?: { base: boolean; value: boolean; current: boolean };
}
export interface UiDraftMergeResult { project: Project; conflicts: UiDraftMergeConflict[] }
const same = sameProjectValue;

function customEntryArray(path: readonly (string | number)[]) {
  // nodeId is an identity only for this saved flow-entry collection.
  return path.length >= 7
    && path[path.length - 4] === 'list'
    && path[path.length - 3] === 'flowContent'
    && path[path.length - 2] === 'custom'
    && path[path.length - 1] === 'entries'
    && path.includes('components');
}

function textSegmentArray(path: readonly (string | number)[]) {
  return path.at(-1) === 'captionParts';
}

/** Only unique original matches and unique field matches prove unchanged positions.
 * Repeated styles and equal similarity scores cannot establish segment identity. */
function itemMoved(base: unknown[], side: unknown[]) {
  if (base.length !== side.length) return true;
  if (same(base, side)) return false;
  if (![...base, ...side].every(item => item && typeof item === 'object' && !Array.isArray(item))) return true;
  if (base.length < 2) return false;
  const duplicate = (items: unknown[]) => items.some((item, index) => items.some((candidate, other) => other !== index && same(item, candidate)));
  if (duplicate(base) || duplicate(side)) return true;

  const columns = Array<number>(base.length).fill(-1), exact = new Set<number>();
  for (let row = 0; row < base.length; row++) {
    const column = side.findIndex(item => same(item, base[row]));
    if (column < 0) continue;
    if (column !== row) return true;
    columns[row] = column; exact.add(column);
  }
  for (let row = 0; row < base.length; row++) {
    if (columns[row] >= 0) continue;
    const left = base[row] as Record<string, unknown>;
    const keys = Object.keys(left).filter(key => left[key] !== undefined);
    let highest = -1, candidateColumn = -1, tied = false;
    for (let column = 0; column < side.length; column++) {
      if (exact.has(column)) continue;
      const right = side[column] as Record<string, unknown>;
      const score = keys.filter(key => Object.hasOwn(right, key) && same(left[key], right[key])).length;
      if (score > highest) { highest = score; candidateColumn = column; tied = false; }
      else if (score === highest) tied = true;
    }
    if (tied || candidateColumn < 0 || candidateColumn !== row) return true;
    columns[row] = candidateColumn;
  }
  return new Set(columns).size !== base.length;
}

function conflictKey(path: readonly (string | number)[], base: unknown, value: unknown, current: unknown) {
  return JSON.stringify([path, base, value, current]);
}

function captionField(path: readonly (string | number)[]) {
  return path.some(part => part === 'captionParts');
}

const objectValue = (value: any) => !!value && typeof value === 'object' && !Array.isArray(value);

function withoutControllerLock({ controller: _controller, editor, ...component }: UiComponent) {
  const { locked: _locked, ...settings } = editor ?? {};
  return Object.keys(settings).length ? { ...component, editor: settings } : component;
}

function controllerWiring({ enabled: _enabled, ...wiring }: UiController) { return wiring; }

function sameController(left?: UiController, right?: UiController) {
  return left === right || !!left && !!right && (left.enabled !== false) === (right.enabled !== false) && same(controllerWiring(left), controllerWiring(right));
}

function mergeController(base: UiController | undefined, value: UiController | undefined, current: UiController | undefined, path: (string | number)[], conflicts: UiDraftMergeConflict[], choices?: UiDraftMergeChoices) {
  if (!base || !value || !current) {
    if (sameController(base, current)) return value;
    if (sameController(base, value) || sameController(current, value)) return current;
    const key = conflictKey(path, base, value, current), choice = choices?.[key];
    if (!choice) conflicts.push({ kind: 'structure', key, path, base, value, current });
    return choice === 'draft' ? value : current;
  }
  const baseOn = base.enabled !== false, draftOn = value.enabled !== false, currentOn = current.enabled !== false;
  const enabled = current.enabled === base.enabled || (currentOn === baseOn && draftOn !== baseOn) ? value.enabled : current.enabled;
  const original = controllerWiring(base), draft = controllerWiring(value), live = controllerWiring(current);
  let selected = current;
  if (same(original, live)) selected = value;
  else if (!same(original, draft) && !same(draft, live)) {
    const conflictPath = [...path, 'routes'];
    const hasOpenSlots = [original, draft, live].some(item => item.openSlots !== undefined);
    const key = hasOpenSlots ? conflictKey(conflictPath, original, draft, live) : conflictKey(conflictPath, base.routes, value.routes, current.routes);
    const choice = choices?.[key];
    if (!choice) conflicts.push({ kind: 'structure', key, path: conflictPath, base: base.routes, value: value.routes, current: current.routes,
      ...(hasOpenSlots ? { controllerOpenSlots: { base: base.openSlots, value: value.openSlots, current: current.openSlots } } : {}),
      controllerEnabled: { base: baseOn, value: draftOn, current: currentOn, merged: enabled !== false },
    });
    if (choice === 'draft') selected = value;
  }
  if (selected.enabled === enabled) return selected;
  return enabled === undefined ? controllerWiring(selected) : { ...selected, enabled };
}

/** Apply only authored changes, preserving imports and other edits made outside the UI draft. */
function merge(base: any, value: any, current: any, path: (string | number)[] = [], conflicts: UiDraftMergeConflict[] = [], choices?: UiDraftMergeChoices): any {
  if (base === current || value === current) return value;
  if (same(base, current)) return value;
  if (same(base, value)) return current;
  if (same(value, current)) return current;
  if (path.at(-3) === 'components' && path.at(-1) === 'controller') return mergeController(base, value, current, path, conflicts, choices);
  if (captionField(path) && (!base || typeof base !== 'object') && (!value || typeof value !== 'object') && (!current || typeof current !== 'object')) {
    const key = conflictKey(path, base, value, current);
    const choice = choices?.[key];
    if (choice) return choice === 'draft' ? value : current;
    conflicts.push({ kind: 'field', key, path: [...path], base, value, current });
    return current;
  }
  if (textSegmentArray(path) && (Array.isArray(base) || Array.isArray(value) || Array.isArray(current))) {
    const structuralChange = !Array.isArray(base) || !Array.isArray(value) || !Array.isArray(current)
      || base.length !== value.length || base.length !== current.length
      || itemMoved(base, value) || itemMoved(base, current);
    if (structuralChange) {
      const key = conflictKey(path, base, value, current);
      const choice = choices?.[key];
      if (choice) return choice === 'draft' ? value : current;
      conflicts.push({ kind: 'structure', key, path: [...path], base, value, current });
      return current;
    }
    return base.map((item, index) => merge(item, value[index], current[index], [...path, index], conflicts, choices));
  }
  if (path.at(-1) === 'style' && [base, value, current].every(item => item === undefined || objectValue(item))
    && [base, value, current].some(item => item?.captionParts !== undefined)) {
    const nextPath = [...path, 'captionParts'];
    const captionParts = merge(base?.captionParts, value?.captionParts, current?.captionParts, nextPath, conflicts, choices);
    const withoutParts = (style: any) => style && Object.fromEntries(Object.entries(style).filter(([key]) => key !== 'captionParts'));
    const style = merge(withoutParts(base), withoutParts(value), withoutParts(current), path, conflicts, choices);
    const result = { ...style };
    if (captionParts !== undefined) result.captionParts = captionParts;
    return Object.keys(result).length ? result : undefined;
  }
  const flowEntries = customEntryArray(path);
  const key = flowEntries ? 'nodeId' : 'id';
  const entriesHaveUniqueKeys = (items: any[]) => items.every(item => item && typeof item[key] === 'string')
    && new Set(items.map(item => item[key])).size === items.length;
  if (flowEntries && Array.isArray(base) && Array.isArray(value) && Array.isArray(current)
    && ![base, value, current].every(entriesHaveUniqueKeys)) return current;
  if (Array.isArray(base) && Array.isArray(value) && Array.isArray(current)
    && (flowEntries
      ? [base, value, current].every(entriesHaveUniqueKeys)
      : [...base, ...value, ...current].every(item => item && typeof item.id === 'string'))) {
    const before = new Map(base.map(item => [item[key], item]));
    const after = new Map(value.map(item => [item[key], item]));
    const result = current.filter(item => !before.has(item[key]) || after.has(item[key]))
      .map(item => after.has(item[key]) ? merge(before.get(item[key]), after.get(item[key]), item, [...path, item[key]], conflicts, choices) : item);
    const ids = new Set(result.map(item => item[key]));
    const merged = [...result, ...value.filter(item => !ids.has(item[key]) && !before.has(item[key]))];
    // ID-based merging must preserve deliberate list order (gallery groups,
    // selector options, etc.), while property-only edits keep concurrent order.
    const commonBefore = base.filter(item => after.has(item[key])).map(item => item[key]);
    const commonAfter = value.filter(item => before.has(item[key])).map(item => item[key]);
    if (!same(commonBefore, commonAfter) || value.some(item => !before.has(item[key]))) {
      const byId = new Map(merged.map(item => [item[key], item]));
      return [...value.flatMap(item => byId.has(item[key]) ? [byId.get(item[key])] : []), ...merged.filter(item => !after.has(item[key]))];
    }
    return merged;
  }
  if (base && value && current && !Array.isArray(base) && typeof base === 'object' && typeof value === 'object' && typeof current === 'object') {
    if (path.at(-2) === 'components' && (base.controller || value.controller || current.controller)) {
      const locked = { base: !!base.editor?.locked, value: !!value.editor?.locked, current: !!current.editor?.locked };
      if (locked.base !== locked.value || locked.base !== locked.current) {
        const from = [base.controller, locked.base], author = [value.controller, locked.value], live = [current.controller, locked.current];
        const draftUnchanged = locked.base === locked.value && sameController(base.controller, value.controller);
        const currentUnchanged = locked.base === locked.current && sameController(base.controller, current.controller);
        let selected = currentUnchanged ? value : current;
        if (!draftUnchanged && !currentUnchanged && (locked.value !== locked.current || !sameController(value.controller, current.controller))) {
          const conflictPath = [...path, 'controller'];
          const key = conflictKey(conflictPath, from, author, live);
          const choice = choices?.[key];
          if (!choice) conflicts.push({ kind: 'structure', key, path: conflictPath, base: base.controller,
            value: value.controller, current: current.controller, controllerLock: locked });
          if (choice === 'draft') selected = value;
        }
        const result: UiComponent = { ...merge(withoutControllerLock(base), withoutControllerLock(value), withoutControllerLock(current), path, conflicts, choices) };
        if (selected.controller !== undefined) result.controller = selected.controller;
        if (selected.editor?.locked !== undefined) result.editor = { ...result.editor, locked: selected.editor.locked };
        return result;
      }
    }
    const result = { ...current };
    for (const key of new Set([...Object.keys(base), ...Object.keys(value)])) {
      if (same(base[key], value[key])) continue;
      if (!(key in value)) {
        if (key === 'controller' || key === 'captionParts' || captionField(path) || (key === 'style' && (base[key]?.captionParts !== undefined || current[key]?.captionParts !== undefined))) {
          const merged = merge(base[key], undefined, current[key], [...path, key], conflicts, choices);
          if (merged === undefined) delete result[key]; else result[key] = merged;
        } else delete result[key];
      } else result[key] = merge(base[key], value[key], current[key], [...path, key], conflicts, choices);
    }
    return result;
  }
  return value;
}

export function applyUiDraft(current: Project, draft?: UiDraft): Project {
  return mergeUiDraft(current, draft).project;
}

export function mergeUiDraft(current: Project, draft?: UiDraft, choices?: UiDraftMergeChoices): UiDraftMergeResult {
  if (!draft || same(draft.base, draft.value)) return { project: current, conflicts: [] };
  const conflicts: UiDraftMergeConflict[] = [];
  const project: Project = merge(draft.base, draft.value, current, [], conflicts, choices);
  let version = current.schemaVersion > draft.value.schemaVersion ? current.schemaVersion : draft.value.schemaVersion;
  if (version < latestProjectFormat && project !== current && projectFormatVersion.values.has(version)) {
    const contentFormat = pageAndBindingFormat(project), iconFormat = iconScaleFormat(project.exportSettings);
    if (version < contentFormat) version = contentFormat;
    if (version < iconFormat) version = iconFormat;
    if (!canStoreUiTemplates({ schemaVersion: version, ui: project.ui })) version = 2;
  }
  return { project: project.schemaVersion === version ? project : { ...project, schemaVersion: version }, conflicts };
}

/** Refresh materialized template fallbacks only when a merge is about to be accepted or saved. */
export function prepareUiDraftSave(current: Project, draft?: UiDraft, choices?: UiDraftMergeChoices): UiDraftMergeResult {
  const result = mergeUiDraft(current, draft, choices);
  if (!result.conflicts.length && draft && result.project.schemaVersion >= 2 && draft.base.ui !== current.ui && draft.base.ui !== draft.value.ui) {
    return { ...result, project: refreshUiTemplateFontSizes(result.project) };
  }
  return result;
}

export function uiDraftChanged(draft?: UiDraft): boolean {
  return !!draft && !same(draft.base, draft.value);
}
