import { createContext } from 'react';

export const EditorPageNavigationContext = createContext<((presetId?: string) => void) | undefined>(undefined);
export { fallbackEditorPageId } from './workspace-navigation-state';

export function readEditorPageTabs(projectId: string): string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(`vns-editor-pages:${projectId}`) ?? '[]');
    return Array.isArray(stored) ? [...new Set(stored.filter((id): id is string => typeof id === 'string' && id.length <= 128))].slice(0, 128) : [];
  } catch { return []; }
}

export function storeEditorPageTabs(projectId: string, ids: string[]): void {
  try { localStorage.setItem(`vns-editor-pages:${projectId}`, JSON.stringify(ids)); } catch { return; }
}
