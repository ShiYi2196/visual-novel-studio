import { useCallback, useSyncExternalStore, type ReactNode } from 'react';
import type { Project, UiComponent } from '../core/model';
import { uiProperties, type UiProperty } from '../core/ui-properties';

type ColorPreview = { property: UiProperty; value: string };
type PreviewEntry = { owner: symbol; preview: ColorPreview };
const previews = new Map<string, PreviewEntry>();
const listeners = new Map<string, Set<() => void>>();

export const uiDesignColorPreviewKey = (project: Project, id: string) => JSON.stringify([project.id, project.ui.activeInstanceId, id]);

export function previewUiDesignColor(key: string, owner: symbol, property: UiProperty, value?: string) {
  const previous = previews.get(key);
  if (value === undefined) {
    if (previous?.owner !== owner) return;
    previews.delete(key);
  } else {
    if (previous?.owner === owner && previous.preview.property === property && previous.preview.value === value) return;
    previews.set(key, { owner, preview: { property, value } });
  }
  listeners.get(key)?.forEach(listener => listener());
}

export function withUiDesignColorPreview(component: UiComponent, preview: ColorPreview) {
  const { path, color } = uiProperties[preview.property];
  if (!color || !path.length) return component;
  const patch = (target: Record<string, unknown>, index: number): Record<string, unknown> => {
    const key = path[index], nested = target[key];
    return { ...target, [key]: index === path.length - 1 ? preview.value : patch(nested && typeof nested === 'object' ? nested as Record<string, unknown> : {}, index + 1) };
  };
  return patch(component as unknown as Record<string, unknown>, 0) as unknown as UiComponent;
}

export function UiDesignColorPreview({ project, component, children }: { project: Project; component: UiComponent; children: (design: UiComponent) => ReactNode }) {
  const key = uiDesignColorPreviewKey(project, component.id);
  const subscribe = useCallback((listener: () => void) => {
    const subscribers = listeners.get(key) ?? new Set();
    listeners.set(key, subscribers); subscribers.add(listener);
    return () => { subscribers.delete(listener); if (!subscribers.size) listeners.delete(key); };
  }, [key]);
  const snapshot = useCallback(() => previews.get(key)?.preview, [key]);
  const preview = useSyncExternalStore(subscribe, snapshot, () => undefined);
  return children(preview ? withUiDesignColorPreview(component, preview) : component);
}
