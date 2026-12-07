import { useCallback, useEffect, useRef } from 'react';
import type { Project } from '../core/model';
import type { StudioBridge } from '../core/bridge';

export function useProjectRecovery({ project, dirty, ready, busy, blocked, bridge, status }: {
  project: Project; dirty: boolean; ready: boolean; busy: boolean; blocked: () => boolean;
  bridge: StudioBridge; status: (message: string) => void;
}) {
  const attempted = useRef<Project | undefined>(undefined);
  const justRecovered = useRef<Project | undefined>(undefined);
  useEffect(() => {
    if (!ready || busy || blocked()) return;
    if (justRecovered.current === project) return;
    justRecovered.current = undefined;
    // After discard/undo, clear the last recovery too. The desktop serializes
    // this behind in-flight writes, so a slow old write cannot resurrect it.
    if (!dirty && attempted.current?.id !== project.id) return;
    let active = true;
    const timer = setTimeout(() => {
      if (blocked()) return;
      attempted.current = project;
      void bridge.autosave(project, { projectDirty: dirty, clear: !dirty }).then(result => {
        if (!active) return;
        if (!dirty) { attempted.current = undefined; return; }
        if (result.savedAt) status(result.locationMissing ? '工程位置已失效，编辑内容已暂存，请重新定位工程' : '恢复副本已自动保存');
      }).catch(error => { if (active) status(`自动恢复保存失败：${String(error)}`); });
    }, dirty ? 2000 : 0);
    return () => { active = false; clearTimeout(timer); };
  }, [project, dirty, ready, busy, blocked, bridge, status]);
  return useCallback((recovered?: Project) => { attempted.current = recovered; justRecovered.current = recovered; }, []);
}
