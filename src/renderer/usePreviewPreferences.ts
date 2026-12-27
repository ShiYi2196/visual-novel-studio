import { useCallback, useRef, useState } from 'react';
import type { PreviewOptions } from '../core/bridge';
import { variableValueType, type Project, type VariableValue } from '../core/model';
import { defaultPreviewEngine, isPreviewEngine, previewModeFor } from '../core/preview-engines';

export type PreviewPreferences = Required<Pick<PreviewOptions, 'engine' | 'mode' | 'variables' | 'blueprintDebug' | 'blueprintBreakpoints'>> & Pick<PreviewOptions, 'entryId'>;
export type PreviewSettings = {
  values: PreviewPreferences;
  update: (changes: Partial<Omit<PreviewPreferences, 'engine'>>) => void;
};

function defaults(): PreviewPreferences {
  return { engine: defaultPreviewEngine, mode: previewModeFor(), variables: {}, blueprintDebug: true, blueprintBreakpoints: [] };
}

function savePreferences(key: string, values: PreviewPreferences) {
  if (key) try { localStorage.setItem(key, JSON.stringify(values)); } catch {}
}

export function parsePreviewPreferences(project: Project, serialized: string | null, migrate?: (values: PreviewPreferences) => void): PreviewPreferences {
  const values = defaults();
  if (!serialized) return values;
  let saved: PreviewOptions;
  try { saved = JSON.parse(serialized); } catch { return values; }
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return values;
  values.mode = previewModeFor(saved.mode);
  if (project.nodes.some(node => node.id === saved.entryId)) values.entryId = saved.entryId;
  const variables: Record<string, VariableValue> = saved.variables && typeof saved.variables === 'object' && !Array.isArray(saved.variables) ? saved.variables : {};
  values.variables = Object.fromEntries(project.variables.flatMap(variable => {
    const value = variables[variable.id];
    if (typeof value === 'number' && !Number.isFinite(value)) return [];
    return typeof value === variableValueType(variable) ? [[variable.id, value as VariableValue]] : [];
  }));
  values.blueprintDebug = saved.blueprintDebug !== false;
  if (Array.isArray(saved.blueprintBreakpoints)) {
    values.blueprintBreakpoints = saved.blueprintBreakpoints
      .filter(point => point && typeof point.graphId === 'string' && point.graphId && point.graphId.length <= 240
        && typeof point.nodeId === 'string' && point.nodeId && point.nodeId.length <= 240)
      .slice(0, 512).map(({ graphId, nodeId }) => ({ graphId, nodeId }));
  }
  if (!isPreviewEngine(saved.engine)) migrate?.(values);
  return values;
}

export function usePreviewPreferences() {
  const [values, setValues] = useState(defaults);
  const current = useRef({ key: '', values });
  const read = useCallback(() => current.current.values, []);
  const load = useCallback((project: Project) => {
    const key = `vns:preview-settings:${project.id}`;
    let serialized: string | null = null;
    try { serialized = localStorage.getItem(key); } catch {}
    const values = parsePreviewPreferences(project, serialized, migrated => savePreferences(key, migrated));
    current.current = { key, values };
    setValues(values);
  }, []);
  const update = useCallback<PreviewSettings['update']>(changes => {
    const { key, values } = current.current;
    const next: PreviewPreferences = { ...values, ...changes, engine: defaultPreviewEngine };
    current.current = { key, values: next };
    setValues(next);
    savePreferences(key, next);
  }, []);
  return { values, load, read, update };
}
