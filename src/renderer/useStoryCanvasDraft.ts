import { createContext, useContext, useLayoutEffect, useRef } from 'react';
import type { GodotStoryDraft } from '../core/godot-canvas';

export type PublishDraft = (owner: object, draft?: GodotStoryDraft) => void;
export const StoryCanvasDraftContext = createContext<PublishDraft | undefined>(undefined);

/** 拖动是局部状态。只通知所属预览的队列，松手、取消或控件卸载时恢复原帧。 */
export function useStoryCanvasDraft(draft?: GodotStoryDraft, target?: PublishDraft) {
  const context = useContext(StoryCanvasDraftContext);
  const publish = target ?? context;
  const owner = useRef({}).current;
  const active = !!draft;
  useLayoutEffect(() => {
    if (draft) publish?.(owner, draft);
  }, [publish, owner, draft]);
  useLayoutEffect(() => {
    if (publish && active) return () => publish(owner);
  }, [publish, owner, active]);
}
