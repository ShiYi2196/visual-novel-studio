import { createContext, useContext, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { UiAnimationProperty } from '../core/ui-animation';
import { createUiMotionDragSession, uiMotionCanvasValue } from '../core/ui-motion-drag-preview';

export { uiMotionCanvasValue } from '../core/ui-motion-drag-preview';

const DragSession = createContext<ReturnType<typeof createUiMotionDragSession> | undefined>(undefined);
const noPreview = () => undefined;
const noSubscription = () => noPreview;

export function UiMotionDragPreviewProvider({ children }: { children: ReactNode }) {
  const [session] = useState(createUiMotionDragSession);
  return <DragSession.Provider value={session}>{children}</DragSession.Provider>;
}

export const useUiMotionDragSession = () => useContext(DragSession);

export function useUiMotionDragPreview() {
  const session = useUiMotionDragSession();
  return useSyncExternalStore(session?.subscribe ?? noSubscription, session?.getSnapshot ?? noPreview, noPreview);
}

export function useUiMotionCanvasPose() {
  const session = useUiMotionDragSession();
  return useSyncExternalStore(session?.subscribePose ?? noSubscription, session?.getPoseSnapshot ?? noPreview, noPreview);
}

export function useUiMotionCanvasValue(componentId: string | undefined, time: number, property: UiAnimationProperty | undefined) {
  const session = useUiMotionDragSession();
  return useSyncExternalStore(session?.subscribePose ?? noSubscription, () => uiMotionCanvasValue(session?.getPoseSnapshot(), componentId, time, property), noPreview);
}
