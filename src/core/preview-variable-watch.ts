import type { PreviewOptions, RuntimeEvent } from './bridge';
import { variableValueType, type Project, type Variable, type VariableValue } from './model';
import { parameterSets, storyParametersId } from './parameter-sets';
import { previewLocation } from './preview-origin';

export const previewChangeLimit = 60;

export interface PreviewWatchField {
  variable: Variable;
  initial: VariableValue;
  group: 'story' | 'settings' | 'data';
}

export interface PreviewVariableChange {
  number: number;
  variable: Variable;
  before: VariableValue;
  after: VariableValue;
  location?: { nodeId: string; lineId?: string; label: string };
}

export interface PreviewVariableWatch {
  fields: PreviewWatchField[];
  previous: ReadonlyMap<string, VariableValue>;
  changes: PreviewVariableChange[];
  pinned: ReadonlySet<string>;
}

export function previewVariableSample(variable: Variable, samples?: RuntimeEvent['variables']) {
  if (!samples || !Object.hasOwn(samples, variable.id)) return;
  const sample = samples[variable.id];
  if (typeof sample === variableValueType(variable) && (typeof sample !== 'number' || Number.isFinite(sample))) return sample;
}

export function createPreviewVariableWatch(project: Project, options: PreviewOptions): PreviewVariableWatch {
  const settings = new Set(parameterSets(project).filter(group => group.kind === 'settings').map(group => group.id));
  const fields = project.variables.map((variable): PreviewWatchField => ({
    variable, initial: previewVariableSample(variable, options.variables) ?? variable.initial,
    group: variable.source ? 'data' : settings.has(variable.parameterSetId ?? storyParametersId) ? 'settings' : 'story',
  }));
  return { fields, previous: new Map(), changes: [], pinned: new Set() };
}

export function togglePreviewVariable(watch: PreviewVariableWatch, variableId: string) {
  if (!watch.fields.some(field => field.group === 'story' && field.variable.id === variableId)) return watch;
  const pinned = new Set(watch.pinned);
  if (pinned.has(variableId)) pinned.delete(variableId);
  else pinned.add(variableId);
  return { ...watch, pinned };
}

function historyValue(value: VariableValue) {
  if (typeof value !== 'string' || value.length <= 160) return value;
  return `${value.slice(0, 110)}…${value.slice(-45)}`;
}

export function observePreviewVariables(watch: PreviewVariableWatch, project: Project, event: RuntimeEvent): PreviewVariableWatch {
  if (event.kind !== 'position' || !event.variables) return watch;
  let previous: Map<string, VariableValue> | undefined;
  let location: PreviewVariableChange['location'];
  const changes: PreviewVariableChange[] = [];
  let number = watch.changes[0]?.number ?? 0;
  for (const { variable, initial, group } of watch.fields) {
    if (group !== 'story') continue;
    const after = previewVariableSample(variable, event.variables);
    if (after === undefined) continue;
    const before = watch.previous.get(variable.id) ?? initial;
    if (before === after) continue;
    if (!previous) {
      previous = new Map(watch.previous);
      const origin = previewLocation(project, event);
      if (origin && (!event.lineId || origin.line)) location = { nodeId: origin.node.id, lineId: origin.line?.id, label: origin.label };
    }
    previous.set(variable.id, after);
    changes.push({ number: ++number, variable, before: historyValue(before), after: historyValue(after), location });
  }
  if (!previous) return watch;
  return { ...watch, previous, changes: changes.reverse().concat(watch.changes).slice(0, previewChangeLimit) };
}
