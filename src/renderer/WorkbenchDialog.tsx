import { useLayoutEffect, useRef, type ReactNode } from 'react';

export function WorkbenchDialog({ label, onCancel, onSaveShortcut, busy, isolateEscape, projectShortcuts, children }: {
  label: string; onCancel: () => void; onSaveShortcut?: () => void; busy?: boolean; isolateEscape?: boolean;
  projectShortcuts?: boolean; children: ReactNode;
}) {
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
    onKeyDown={event => {
      const key = event.key.toLowerCase(), command = (event.ctrlKey || event.metaKey) && !event.altKey;
      if (projectShortcuts && command && !busy && !composing.current && (key === 's' || key === 'z' || key === 'y')) return;
      if (isolateEscape && event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault(); event.stopPropagation();
        if (!busy && !composing.current) onCancel();
      } else if (event.key === 'F5' || event.key === 'F6' || command && key === 's') {
        const save = !event.defaultPrevented && !busy && command && key === 's' && !event.shiftKey && !event.repeat && !composing.current && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229;
        event.preventDefault(); event.stopPropagation();
        if (save) onSaveShortcut?.();
      } else if (command && (key === 'z' || key === 'y')) event.stopPropagation();
    }}
    onCancel={event => { event.preventDefault(); event.stopPropagation(); if (!busy && !composing.current) onCancel(); }}>{children}</dialog>;
}
