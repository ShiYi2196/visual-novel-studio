import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export interface ParameterMenuAction {
  label: string; shortcut?: string; disabled?: boolean; danger?: boolean; separator?: boolean; run: () => void;
}
export function ParameterContextMenu({ x, y, actions, close, label = '参数操作', retainEditor, className }: { x: number; y: number; actions: ParameterMenuAction[]; close: () => void; label?: string; retainEditor?: HTMLElement; className?: string }) {
  const menu = useRef<HTMLDivElement>(null);
  const [portalHost] = useState(() => document.activeElement?.closest('dialog[open]') ?? document.body);
  const [position, setPosition] = useState({ left: x, top: y });
  useLayoutEffect(() => {
    const bounds = menu.current!.getBoundingClientRect();
    setPosition({ left: Math.max(8, Math.min(x, window.innerWidth - bounds.width - 8)), top: Math.max(8, Math.min(y, window.innerHeight - bounds.height - 8)) });
    if (!retainEditor || document.activeElement !== retainEditor) (menu.current!.querySelector<HTMLButtonElement>('button:not(:disabled)') ?? menu.current!).focus({ preventScroll: true });
  }, [x, y, retainEditor]);
  useEffect(() => {
    const outside = (event: PointerEvent) => { if (!menu.current?.contains(event.target as Node)) close(); };
    const blur = () => close();
    const editorKey = (event: KeyboardEvent) => {
      if (!retainEditor || event.target !== retainEditor) return;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault(); event.stopPropagation();
        const entries = menu.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)');
        entries?.[event.key === 'ArrowDown' ? 0 : entries.length - 1]?.focus({ preventScroll: true });
      } else {
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); }
        close();
      }
    };
    window.addEventListener('pointerdown', outside); window.addEventListener('blur', blur); window.addEventListener('resize', blur);
    if (retainEditor) window.addEventListener('keydown', editorKey, true);
    return () => { window.removeEventListener('pointerdown', outside); window.removeEventListener('blur', blur); window.removeEventListener('resize', blur); window.removeEventListener('keydown', editorKey, true); };
  }, [close, retainEditor]);
  return createPortal(<div ref={menu} className={'parameter-context-menu' + (className ? ' ' + className : '')} role="menu" tabIndex={-1} aria-label={label} style={position} onMouseDown={event => { if (retainEditor && document.activeElement === retainEditor) event.preventDefault(); }} onContextMenu={event => { event.preventDefault(); event.stopPropagation(); }} onKeyDown={event => {
    event.stopPropagation();
    if (event.key === 'Escape' || event.key === 'Tab') { event.preventDefault(); close(); return; }
    const buttons = [...menu.current!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
      buttons[next]?.focus();
    }
  }}>{actions.map((action, index) => <button key={index} type="button" role="menuitem" aria-label={action.label} disabled={action.disabled} className={`${action.danger ? 'danger-text' : ''} ${action.separator ? 'menu-separator' : ''}`} onClick={() => { close(); action.run(); }}><span>{action.label}</span>{action.shortcut && <kbd>{action.shortcut}</kbd>}</button>)}</div>, portalHost);
}
