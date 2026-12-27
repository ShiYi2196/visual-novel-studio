import { editorPageExtension } from '../core/editor-pages';
import type { Project } from '../core/model';

export const fallbackEditorPageId = 'builtin:gamePresets';

export function availableEditorPageIds(project: Pick<Project, 'editorPages' | 'gamePresets'>) {
  const ids = new Set(project.editorPages?.map(page => page.id));
  if (project.gamePresets?.length) ids.add(fallbackEditorPageId);
  return ids;
}

export interface WorkspaceNavigationState {
  projectId: string;
  session: number;
  editorPageTabs: string[];
  closedWorkspaces: string[];
  workspaceEmpty: boolean;
  runtimeWorkspaceOpen: boolean;
  editorPageId: string;
  activeExtensionPageId?: string;
  editorPageCreate: boolean | 'preset';
  editorPageFocus?: { presetId?: string; request: number };
}

export type WorkspaceNavigationChange =
  | { kind: 'reveal'; id: string }
  | { kind: 'editor'; id: string; presetId?: string }
  | { kind: 'runtime' }
  | { kind: 'create'; open: boolean | 'preset' }
  | { kind: 'close'; id: string; empty: boolean };

export function initialWorkspaceNavigation(projectId: string, editorPageTabs: string[], closedWorkspaces: string[], session = 0): WorkspaceNavigationState {
  return { projectId, session, editorPageTabs, closedWorkspaces, workspaceEmpty: false, runtimeWorkspaceOpen: false, editorPageId: fallbackEditorPageId, editorPageCreate: false };
}

export function reconcileEditorPageTabs(state: WorkspaceNavigationState, project: Project, editing: boolean, dirty: boolean): WorkspaceNavigationState {
  const available = availableEditorPageIds(project);
  const selected = state.editorPageId;
  const active = editing && !state.workspaceEmpty && state.editorPageTabs.includes(selected);
  const pendingRemoval = active && dirty && state.activeExtensionPageId === selected && !available.has(selected);
  const activeExtensionPageId = pendingRemoval || active && available.has(selected) && editorPageExtension(project, selected) ? selected : undefined;
  const tabs = state.editorPageTabs.filter(id => available.has(id) || pendingRemoval && id === selected);
  const editorPageTabs = tabs.length === state.editorPageTabs.length ? state.editorPageTabs : tabs;
  if (editorPageTabs === state.editorPageTabs && activeExtensionPageId === state.activeExtensionPageId) return state;
  return {
    ...state, editorPageTabs, activeExtensionPageId,
    editorPageFocus: editorPageTabs.includes(selected) ? state.editorPageFocus : undefined,
  };
}

export function changeWorkspaceNavigation(state: WorkspaceNavigationState, change: WorkspaceNavigationChange): WorkspaceNavigationState {
  switch (change.kind) {
    case 'reveal': {
      if (!state.workspaceEmpty && !state.closedWorkspaces.includes(change.id)) return state;
      return { ...state, workspaceEmpty: false, closedWorkspaces: state.closedWorkspaces.filter(id => id !== change.id) };
    }
    case 'editor': return { ...state, workspaceEmpty: false, editorPageId: change.id,
      editorPageTabs: state.editorPageTabs.includes(change.id) ? state.editorPageTabs : [...state.editorPageTabs, change.id],
      editorPageFocus: { presetId: change.presetId, request: (state.editorPageFocus?.request ?? 0) + 1 } };
    case 'runtime': return state.runtimeWorkspaceOpen ? state : { ...state, runtimeWorkspaceOpen: true };
    case 'create': return { ...state, editorPageCreate: change.open };
    case 'close': {
      const next = { ...state, workspaceEmpty: change.empty || state.workspaceEmpty };
      if (change.id.startsWith('editor-page:')) {
        next.editorPageTabs = state.editorPageTabs.filter(id => `editor-page:${id}` !== change.id);
        if (change.id === `editor-page:${state.editorPageId}`) {
          next.editorPageId = fallbackEditorPageId;
          next.activeExtensionPageId = undefined;
          next.editorPageFocus = undefined;
        }
      }
      else if (change.id === 'gameRuntime') next.runtimeWorkspaceOpen = false;
      else if (!state.closedWorkspaces.includes(change.id)) next.closedWorkspaces = [...state.closedWorkspaces, change.id];
      return next;
    }
  }
}
