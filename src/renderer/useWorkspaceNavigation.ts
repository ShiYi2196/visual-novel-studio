import { useEffect, useRef, useState } from 'react';
import { readEditorPageTabs, storeEditorPageTabs } from './editor-page-navigation';
import { readClosedWorkspaces, storeClosedWorkspaces } from './workspace-page-visibility';
import { changeWorkspaceNavigation, initialWorkspaceNavigation, type WorkspaceNavigationChange } from './workspace-navigation-state';

const readNavigation = (projectId: string) => initialWorkspaceNavigation(projectId, readEditorPageTabs(projectId), readClosedWorkspaces(projectId));

export function useWorkspaceNavigation(projectId: string) {
  const [state, setState] = useState(() => readNavigation(projectId));
  const currentProject = useRef(projectId);
  currentProject.current = projectId;
  useEffect(() => setState(readNavigation(projectId)), [projectId]);
  const change = (event: WorkspaceNavigationChange) => {
    if (currentProject.current !== projectId) return;
    setState(previous => {
      if (currentProject.current !== projectId) return previous;
      const before = previous.projectId === projectId ? previous : readNavigation(projectId);
      const next = changeWorkspaceNavigation(before, event);
      if (next.editorPageTabs !== before.editorPageTabs) storeEditorPageTabs(projectId, next.editorPageTabs);
      if (next.closedWorkspaces !== before.closedWorkspaces) storeClosedWorkspaces(projectId, next.closedWorkspaces);
      return next;
    });
  };
  return {
    ...(state.projectId === projectId ? state : readNavigation(projectId)),
    revealWorkspace: (id: string) => change({ kind: 'reveal', id }),
    openEditorPage: (id: string, presetId?: string) => change({ kind: 'editor', id, presetId }),
    openRuntime: () => change({ kind: 'runtime' }),
    closeWorkspace: (id: string, empty: boolean) => change({ kind: 'close', id, empty }),
    setEditorPageCreate: (open: boolean) => change({ kind: 'create', open }),
  };
}
