import { useLayoutEffect, useRef, type ReactNode } from 'react';

export function WorkbenchDialog({ label, onCancel, busy, children }: { label: string; onCancel: () => void; busy?: boolean; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef(document.activeElement instanceof HTMLElement ? document.activeElement : null);
  const composing = useRef(false);
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    element.querySelector<HTMLElement>('[data-dialog-initial]')?.focus({ preventScroll: true });
    return () => {
      element.close();
      const previous = opener.current;
      if (previous?.isConnected && !previous.closest('[inert], [hidden]') && (!document.activeElement || document.activeElement === document.body || element.contains(document.activeElement))) previous.focus({ preventScroll: true });
    };
  }, []);
  return <dialog ref={dialog} className="modal-backdrop author-dialog-host" aria-label={label} aria-modal="true" aria-busy={busy || undefined}
    onCompositionStartCapture={() => { composing.current = true; }} onCompositionEndCapture={() => { composing.current = false; }}
    onKeyDownCapture={event => { if (event.key === 'Escape' && (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || composing.current)) { event.preventDefault(); event.stopPropagation(); } }}
    onCancel={event => { event.preventDefault(); if (!busy && !composing.current) onCancel(); }}>{children}</dialog>;
}
