import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { Project } from '../core/model';
import { ProjectDiagnosticsClient, type ProjectDiagnosticsCheck, type ProjectDiagnosticsOptions, type ProjectDiagnosticsState } from './project-diagnostics-client';

const createWorker = () => new Worker(new URL('./project-diagnostics.worker.ts', import.meta.url), { type: 'module' });

export function useProjectDiagnostics(project: Project, ready: boolean, { sessionKey, verifiedText }: ProjectDiagnosticsOptions = {}) {
  const [checked, setChecked] = useState<ProjectDiagnosticsState>(() => ({ source: project, issues: [], initialized: false }));
  const client = useRef<ProjectDiagnosticsClient>(undefined);
  useLayoutEffect(() => {
    const active = client.current ??= new ProjectDiagnosticsClient(project, createWorker, setChecked);
    active.update(project, ready, { sessionKey, verifiedText });
  }, [project, ready, sessionKey, verifiedText]);
  useLayoutEffect(() => () => {
    client.current?.dispose();
    client.current = undefined;
  }, []);
  const retry = useCallback(() => client.current?.retry(), []);
  const checkNow = useCallback((source: Project, expectedSession?: string | number): Promise<ProjectDiagnosticsCheck> =>
    client.current?.checkNow(source, expectedSession) ?? Promise.resolve({ kind: 'cancelled' }), []);
  return { ...checked, source: checked.initialized ? checked.source : project, retry, checkNow };
}
