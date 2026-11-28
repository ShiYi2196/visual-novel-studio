import { useCallback, useEffect, useRef } from 'react';

export function useTimelineDragFrame(update: () => void) {
  const latest = useRef(update); latest.current = update;
  const frame = useRef<number | undefined>(undefined);
  const cancel = useCallback(() => {
    if (frame.current !== undefined) cancelAnimationFrame(frame.current);
    frame.current = undefined;
  }, []);
  const flush = useCallback(() => { cancel(); latest.current(); }, [cancel]);
  const schedule = useCallback(() => {
    if (frame.current === undefined) frame.current = requestAnimationFrame(flush);
  }, [flush]);
  useEffect(() => cancel, [cancel]);
  return { cancel, schedule, flush };
}
