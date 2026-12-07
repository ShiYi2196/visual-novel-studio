import { useLayoutEffect, useRef, type RefObject } from 'react';

export function useTextareaSelection(inputRef: RefObject<HTMLTextAreaElement | null>, onSelection: (input: HTMLTextAreaElement) => void, enabled = true, onCompositionInterrupted?: (input: HTMLTextAreaElement) => void) {
  const latest = useRef(onSelection);
  const interrupted = useRef(onCompositionInterrupted);
  useLayoutEffect(() => { latest.current = onSelection; interrupted.current = onCompositionInterrupted; });
  useLayoutEffect(() => {
    const input = inputRef.current;
    if (!input || !enabled) return;
    const document = input.ownerDocument;
    const view = document.defaultView;
    if (!view) return;
    let frame = 0;
    let dragging = false;
    let composing = false;
    let windowInterrupted = false;
    const sync = () => {
      frame = 0;
      if (!dragging && !composing && document.activeElement === input) latest.current(input);
    };
    const schedule = () => { if (!frame) frame = view.requestAnimationFrame(sync); };
    const beginDrag = () => { dragging = true; };
    const finishDrag = () => { dragging = false; schedule(); };
    const beginComposition = () => { composing = true; windowInterrupted = false; };
    const finishComposition = () => { composing = false; windowInterrupted = false; schedule(); };
    const blur = () => { dragging = false; composing = false; windowInterrupted = false; };
    const windowBlur = () => { dragging = false; windowInterrupted = composing; };
    const windowFocus = () => {
      if (windowInterrupted) { composing = false; windowInterrupted = false; interrupted.current?.(input); }
      schedule();
    };
    input.addEventListener('selectionchange', schedule);
    input.addEventListener('select', schedule);
    input.addEventListener('focus', schedule);
    input.addEventListener('click', finishDrag);
    input.addEventListener('keyup', schedule);
    input.addEventListener('pointerdown', beginDrag);
    input.addEventListener('compositionstart', beginComposition);
    input.addEventListener('compositionend', finishComposition);
    input.addEventListener('blur', blur);
    view.addEventListener('pointerup', finishDrag, true);
    view.addEventListener('pointercancel', finishDrag, true);
    view.addEventListener('blur', windowBlur);
    view.addEventListener('focus', windowFocus);
    return () => {
      if (frame) view.cancelAnimationFrame(frame);
      input.removeEventListener('selectionchange', schedule);
      input.removeEventListener('select', schedule);
      input.removeEventListener('focus', schedule);
      input.removeEventListener('click', finishDrag);
      input.removeEventListener('keyup', schedule);
      input.removeEventListener('pointerdown', beginDrag);
      input.removeEventListener('compositionstart', beginComposition);
      input.removeEventListener('compositionend', finishComposition);
      input.removeEventListener('blur', blur);
      view.removeEventListener('pointerup', finishDrag, true);
      view.removeEventListener('pointercancel', finishDrag, true);
      view.removeEventListener('blur', windowBlur);
      view.removeEventListener('focus', windowFocus);
    };
  }, [inputRef, enabled]);
}
