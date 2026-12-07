export const fallbackEditorPageId = 'builtin:gamePresets';

export interface WorkspaceNavigationState {
  projectId: string;
  editorPageTabs: string[];
  closedWorkspaces: string[];
  workspaceEmpty: boolean;
  runtimeWorkspaceOpen: boolean;
  editorPageId: string;
  editorPageCreate: boolean;
  editorPageFocus?: { presetId?: string; request: number };
}

export type WorkspaceNavigationChange =
  | { kind: 'reveal'; id: string }
  | { kind: 'editor'; id: string; presetId?: string }
  | { kind: 'runtime' }
  | { kind: 'create'; open: boolean }
  | { kind: 'close'; id: string; empty: boolean };

export function initialWorkspaceNavigation(projectId: string, editorPageTabs: string[], closedWorkspaces: string[]): WorkspaceNavigationState {
  return { projectId, editorPageTabs, closedWorkspaces, workspaceEmpty: false, runtimeWorkspaceOpen: false, editorPageId: fallbackEditorPageId, editorPageCreate: false };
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
      if (change.id.startsWith('editor-page:')) next.editorPageTabs = state.editorPageTabs.filter(id => `editor-page:${id}` !== change.id);
      else if (change.id === 'gameRuntime') next.runtimeWorkspaceOpen = false;
      else if (!state.closedWorkspaces.includes(change.id)) next.closedWorkspaces = [...state.closedWorkspaces, change.id];
      return next;
    }
  }
}
