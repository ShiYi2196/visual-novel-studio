import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Check, MoreHorizontal } from 'lucide-react';
import { useUiPropertySourceCardCommand } from './UiPropertyControl';

export interface UiMenuItem {
  key: string;
  label: string;
  icon?: ReactNode;
  disabled?: boolean;
  title?: string;
  disabledReason?: string;
  danger?: boolean;
  active?: boolean;
  dividerBefore?: boolean;
  navigation?: boolean;
  onSelect: () => void;
}

export function UiDropdownMenu({ label, items, sourceActions, disabled = false, className = '', propertySources = false }: {
  label: string;
  items: readonly UiMenuItem[];
  sourceActions?: () => UiMenuItem[];
  disabled?: boolean;
  className?: string;
  propertySources?: boolean;
}) {
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const menuId = useId();
  const [open, setOpen] = useState(false);
  const sources = useUiPropertySourceCardCommand();
  const entries: readonly UiMenuItem[] = [...(propertySources && sources ? [sources] : []), ...(open && sourceActions ? sourceActions() : []), ...items];

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const element = detailsRef.current;
      if (element && !element.contains(event.target as Node)) {
        element.open = false;
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return;
      const element = detailsRef.current;
      if (element?.open) {
        event.preventDefault(); event.stopPropagation();
        element.open = false;
        setOpen(false);
        element.querySelector<HTMLElement>('summary')?.focus({ preventScroll: true });
      }
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open]);

  const close = () => {
    if (detailsRef.current) detailsRef.current.open = false;
    setOpen(false);
    detailsRef.current?.querySelector('summary')?.focus({ preventScroll: true });
  };

  return <details ref={detailsRef} className={`ui-card-menu ${className}`} onToggle={event => setOpen(event.currentTarget.open)} onClick={event => event.stopPropagation()} onBlur={event => {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) { event.currentTarget.open = false; setOpen(false); }
  }} onKeyDown={event => {
    if (disabled || event.nativeEvent.isComposing || event.ctrlKey || event.altKey || event.metaKey) return;
    const element = event.currentTarget;
    if (event.key === 'Escape' && element.open) { event.preventDefault(); event.stopPropagation(); close(); return; }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) || !element.open && !event.key.startsWith('Arrow')) return;
    event.preventDefault(); event.stopPropagation(); element.open = true;
    const buttons = Array.from(element.querySelectorAll<HTMLElement>('button[role="menuitem"]:not(:disabled), a[role="menuitem"]'));
    const current = buttons.indexOf(document.activeElement as HTMLElement);
    const next = event.key === 'Home' || current < 0 && event.key === 'ArrowDown' ? 0 : event.key === 'End' || current < 0 ? buttons.length - 1 : (current + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
    buttons[next]?.focus({ preventScroll: true });
  }}>
    <summary className="icon-button" aria-label={label} aria-haspopup="menu" aria-expanded={open} title={label} aria-disabled={disabled || undefined} onClick={event => {
      if (disabled) event.preventDefault();
    }}><MoreHorizontal size={14} aria-hidden="true" /></summary>
    <div className="ui-card-menu-items" role="menu" aria-label={label}>
      {entries.map(item => <div key={item.key}>
        {item.dividerBefore && <hr className="ui-card-menu-divider" />}
        {item.navigation && !item.disabled ? <a href="#" role="menuitem" title={item.title} aria-label={item.label} onClick={event => {
          event.preventDefault(); event.stopPropagation(); close(); item.onSelect();
        }}>{item.icon}<span>{item.label}</span></a> : <button type="button" role="menuitem" className={item.danger ? 'danger-text' : item.active ? 'active' : undefined} disabled={item.disabled} title={item.title} aria-label={item.label} aria-describedby={open && item.disabled && item.disabledReason ? `${menuId}-${item.key}` : undefined} onClick={event => {
          event.stopPropagation();
          close();
          item.onSelect();
        }}>
          {item.icon}
          <span>{item.label}</span>
          {item.active && <Check size={12} className="ui-card-menu-check" aria-hidden="true" />}
        </button>}
        {open && item.disabled && item.disabledReason && <small className="ui-card-menu-reason" id={`${menuId}-${item.key}`}>{item.disabledReason}</small>}
      </div>)}
    </div>
  </details>;
}
