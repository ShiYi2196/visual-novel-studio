import { createContext } from 'react';
import type { Project } from '../core/model';
import { availableEditorPageIds } from './workspace-navigation-state';

export const EditorPageNavigationContext = createContext<((presetId?: string) => void) | undefined>(undefined);
export { fallbackEditorPageId } from './workspace-navigation-state';

const storageKey = (projectId: string) => `vns-editor-pages:${projectId}`;

export function readEditorPageTabs(project: Project): string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(storageKey(project.id)) ?? '[]');
    if (!Array.isArray(stored)) return [];
    const available = availableEditorPageIds(project);
    return stored.filter((id): id is string => typeof id === 'string' && available.delete(id));
  } catch { return []; }
}

export function storeEditorPageTabs(project: Project, ids: readonly string[]): void {
  const available = availableEditorPageIds(project);
  const tabs = ids.filter(id => available.delete(id));
  try {
    const key = storageKey(project.id);
    const saved = localStorage.getItem(key);
    const value = JSON.stringify(tabs);
    if ((saved ?? '[]') !== value) localStorage.setItem(key, value);
  } catch { return; }
}
