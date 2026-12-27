import { useEffect, useState } from 'react';
import { errorMessage } from '../core/error-message';
import { WorkspaceStatus } from './lazy-workspace';

let cachedTools: typeof import('../core/investigation-scene') | undefined;

export function useInvestigationSceneTools(required: boolean) {
  const [tools, setTools] = useState(cachedTools);
  const [error, setError] = useState<string>();
  useEffect(() => {
    if (!required || tools || error !== undefined) return;
    let active = true;
    void import('../core/investigation-scene').then(module => {
      cachedTools = module;
      if (active) setTools(module);
    }, reason => {
      if (active) setError(errorMessage(reason));
    });
    return () => { active = false; };
  }, [required, tools, error]);
  const status = required && !tools && <WorkspaceStatus label="场景交互工具" error={error} retry={error === undefined ? undefined : () => setError(undefined)} />;
  return { tools, status };
}
