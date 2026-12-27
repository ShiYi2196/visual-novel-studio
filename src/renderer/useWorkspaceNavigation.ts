import { useEffect, useMemo, useState } from 'react';
import type { Project } from '../core/model';
import { readEditorPageTabs, storeEditorPageTabs } from './editor-page-navigation';
import { readClosedWorkspaces, storeClosedWorkspaces } from './workspace-page-visibility';
import { changeWorkspaceNavigation, initialWorkspaceNavigation, reconcileEditorPageTabs, type WorkspaceNavigationChange } from './workspace-navigation-state';

export function useWorkspaceNavigation(project: Project, session: number, editing: boolean, dirty: boolean) {
  const initial = useMemo(() => initialWorkspaceNavigation(project.id, readEditorPageTabs(project), readClosedWorkspaces(project.id), session), [project.id, session]);
  const [state, setState] = useState(initial);
  const current = useMemo(() => {
    if (state.projectId !== project.id || state.session !== session) return initial;
    return reconcileEditorPageTabs(state, project, editing, dirty);
  }, [state, initial, project.id, session, project.editorPages, project.gamePresets?.length, project.extensions?.installed, editing, dirty]);
  if (current !== state) setState(current);

  useEffect(() => {
    storeEditorPageTabs(project, current.editorPageTabs);
  }, [project.id, session, project.editorPages, project.gamePresets?.length, current.editorPageTabs]);
  useEffect(() => {
    if (current.closedWorkspaces !== initial.closedWorkspaces) storeClosedWorkspaces(project.id, current.closedWorkspaces);
  }, [project.id, initial, current.closedWorkspaces]);

  const change = (event: WorkspaceNavigationChange) => {
    setState(previous => {
      if (previous.projectId !== project.id || previous.session !== session) return previous;
      return changeWorkspaceNavigation(previous, event);
    });
  };
  return {
    ...current,
    missingEditorPage: editing && !current.workspaceEmpty && !current.editorPageTabs.includes(current.editorPageId),
    revealWorkspace: (id: string) => change({ kind: 'reveal', id }),
    openEditorPage: (id: string, presetId?: string) => change({ kind: 'editor', id, presetId }),
    openRuntime: () => change({ kind: 'runtime' }),
    closeWorkspace: (id: string, empty: boolean) => change({ kind: 'close', id, empty }),
    setEditorPageCreate: (open: boolean | 'preset') => change({ kind: 'create', open }),
  };
}
