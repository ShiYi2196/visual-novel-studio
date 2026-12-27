import { createContext, useContext } from 'react';
import type { BlueprintBreakpoint, BlueprintDebugSnapshot } from '../core/blueprint-debug';
import type { Project } from '../core/model';

/** Local preview/debug state only; it is never part of a project edit transaction. */
export interface BlueprintDebugController {
  readonly enabled: boolean;
  readonly live: boolean;
  readonly waiting: boolean;
  readonly compiledProject?: Project;
  readonly snapshot?: BlueprintDebugSnapshot;
  readonly points: readonly BlueprintBreakpoint[];
  readonly toggleBreakpoint: (graphId: string, nodeId: string) => Promise<{ ok: boolean; message?: string }> | { ok: boolean; message?: string };
}

export const BlueprintDebugContext = createContext<BlueprintDebugController | undefined>(undefined);

/** Editors without the preview provider keep their normal authoring behavior. */
export function useBlueprintDebug(): BlueprintDebugController | undefined {
  return useContext(BlueprintDebugContext);
}
