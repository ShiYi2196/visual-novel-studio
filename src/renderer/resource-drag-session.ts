import { useLayoutEffect, useRef } from 'react';
import { resourceDragSessionType, resourceDropMatches } from '../core/resource-session';

export function useResourceDragBoundary(session: string | undefined, onRejected: (message: string) => void) {
  const rejected = useRef(onRejected); rejected.current = onRejected;
  useLayoutEffect(() => {
    if (!session) return;
    const start = (event: DragEvent) => {
      const transfer = event.dataTransfer;
      if (transfer && event.target instanceof Element && event.target.closest('[draggable="true"]')) transfer.setData(resourceDragSessionType, session);
    };
    const drop = (event: DragEvent) => {
      if (!event.dataTransfer || resourceDropMatches(event.dataTransfer, session)) return;
      event.preventDefault(); event.stopImmediatePropagation();
      rejected.current('不能拖入其他作品的素材或过期窗口的资源，请在当前作品中重新拖动。');
    };
    window.addEventListener('dragstart', start, true); window.addEventListener('drop', drop, true);
    return () => { window.removeEventListener('dragstart', start, true); window.removeEventListener('drop', drop, true); };
  }, [session]);
}
