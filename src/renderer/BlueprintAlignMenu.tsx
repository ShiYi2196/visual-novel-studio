import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { AlignHorizontalJustifyStart, AlignHorizontalJustifyCenter, AlignHorizontalJustifyEnd, AlignVerticalJustifyStart, AlignVerticalJustifyCenter, AlignVerticalJustifyEnd, AlignHorizontalDistributeCenter, AlignVerticalDistributeCenter, MoveHorizontal, type LucideIcon } from 'lucide-react';
import type { BlueprintAlignOperation } from '../core/blueprint-align';
import { moveMenuIndex } from './menu-navigation';
import { viewportMenuPosition } from './menu-position';
import './blueprint-debug-canvas.css';

export type { BlueprintAlignOperation } from '../core/blueprint-align';
export interface BlueprintAlignMenuProps {
  selectedNodeCount: number;
  canStraighten: boolean;
  disabled?: boolean;
  onAlign: (operation: BlueprintAlignOperation) => void;
}
interface AlignMenuItem { operation: BlueprintAlignOperation; label: string; icon: LucideIcon; shortcut?: string }
const groups: readonly { label: string; items: readonly AlignMenuItem[] }[] = [
  { label: '节点对齐', items: [
    { operation: 'alignLeft', label: '左对齐', icon: AlignHorizontalJustifyStart },
    { operation: 'alignCenterX', label: '水平居中', icon: AlignHorizontalJustifyCenter },
    { operation: 'alignRight', label: '右对齐', icon: AlignHorizontalJustifyEnd },
    { operation: 'alignTop', label: '顶对齐', icon: AlignVerticalJustifyStart },
    { operation: 'alignMiddleY', label: '垂直居中', icon: AlignVerticalJustifyCenter },
    { operation: 'alignBottom', label: '底对齐', icon: AlignVerticalJustifyEnd },
  ] },
  { label: '等距分布', items: [
    { operation: 'distributeHorizontal', label: '水平等距分布', icon: AlignHorizontalDistributeCenter },
    { operation: 'distributeVertical', label: '垂直等距分布', icon: AlignVerticalDistributeCenter },
  ] },
  { label: '连线编排', items: [
    { operation: 'straightenConnections', label: '拉直连线', icon: MoveHorizontal, shortcut: 'Q' },
  ] },
];
const availableSelector = '.blueprint-align-item[role="menuitem"]:not(:disabled)';

/** Native top-layer menu: a narrow toolbar never clips or hides its commands. */
export function BlueprintAlignMenu({ selectedNodeCount, canStraighten, disabled = false, onAlign }: BlueprintAlignMenuProps) {
  const id = useId(), trigger = useRef<HTMLButtonElement>(null), menu = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const wasOpen = useRef(false), initialFocus = useRef<'first' | 'last'>('first');
  const count = Number.isFinite(selectedNodeCount) ? Math.max(0, Math.floor(selectedNodeCount)) : 0;
  const items = () => Array.from(menu.current?.querySelectorAll<HTMLButtonElement>(availableSelector) ?? []);
  const focusItem = (edge: 'first' | 'last') => {
    const available = items(), item = edge === 'last' ? available.at(-1) : available[0];
    (item ?? menu.current)?.focus({ preventScroll: true });
    item?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };
  const close = () => {
    if (menu.current?.matches(':popover-open')) menu.current.hidePopover();
    setOpen(false); trigger.current?.focus({ preventScroll: true });
  };
  const disabledReason = (operation: BlueprintAlignOperation): string | undefined => {
    if (disabled) return '当前蓝图不可编辑';
    if (operation === 'straightenConnections') return canStraighten ? undefined : '需选中连线或相连节点';
    const minimum = operation === 'distributeHorizontal' || operation === 'distributeVertical' ? 3 : 2;
    return count >= minimum ? undefined : `需选中至少 ${minimum} 个节点`;
  };
  useLayoutEffect(() => {
    const button = trigger.current, panel = menu.current;
    if (!open || !button || !panel) return;
    const position = () => {
      if (button.getClientRects().length === 0) { panel.hidePopover(); setOpen(false); return false; }
      const anchor = button.getBoundingClientRect(), bounds = panel.getBoundingClientRect();
      const below = anchor.bottom + 6, above = anchor.top - bounds.height - 6;
      const point = { x: anchor.right - bounds.width, y: below + bounds.height > window.innerHeight - 8 && above >= 8 ? above : below };
      const placement = viewportMenuPosition(point, bounds, { width: window.innerWidth, height: window.innerHeight });
      panel.style.left = placement.left + 'px'; panel.style.top = placement.top + 'px';
      return true;
    };
    if (!position()) return;
    focusItem(initialFocus.current); initialFocus.current = 'first';
    const observer = new ResizeObserver(position); observer.observe(panel); observer.observe(button);
    window.addEventListener('resize', position); window.addEventListener('scroll', position, true);
    return () => { observer.disconnect(); window.removeEventListener('resize', position); window.removeEventListener('scroll', position, true); };
  }, [open]);
  useLayoutEffect(() => {
    if (!open) return;
    if (disabled) { close(); return; }
    const focused = menu.current?.ownerDocument.activeElement;
    if (focused instanceof HTMLButtonElement && menu.current?.contains(focused) && focused.disabled) focusItem('first');
  }, [open, disabled, count, canStraighten]);
  const keyboardAllowed = (event: KeyboardEvent) => !event.defaultPrevented && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229 && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey;
  const triggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (!keyboardAllowed(event)) return;
    if (event.key === 'Escape' && menu.current?.matches(':popover-open')) { event.preventDefault(); event.stopPropagation(); close(); return; }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault(); event.stopPropagation();
    initialFocus.current = event.key === 'ArrowUp' || event.key === 'End' ? 'last' : 'first';
    if (menu.current?.matches(':popover-open')) { focusItem(initialFocus.current); initialFocus.current = 'first'; }
    else menu.current?.showPopover();
  };
  const menuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!keyboardAllowed(event)) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); return; }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End', 'Enter', ' '].includes(event.key)) return;
    event.preventDefault(); event.stopPropagation();
    const available = items(), focused = menu.current?.ownerDocument.activeElement;
    const index = available.findIndex(item => item === focused);
    if (event.key === 'Enter' || event.key === ' ') { if (index >= 0) available[index].click(); return; }
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? available.length - 1
      : index < 0 ? event.key === 'ArrowUp' ? available.length - 1 : 0
      : moveMenuIndex(index, event.key === 'ArrowUp' ? -1 : 1, available.length);
    const item = available[next];
    item?.focus({ preventScroll: true }); item?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };
  return <>
    <button ref={trigger} type="button" className="icon-button blueprint-align-trigger" disabled={disabled} aria-label="对齐与分布" title={disabled ? '当前蓝图不可编辑' : '对齐、等距分布与拉直连线（Q）'} aria-expanded={open} aria-haspopup="menu" aria-controls={id} popoverTarget={id} onKeyDown={triggerKeyDown}><AlignHorizontalJustifyStart size={16} aria-hidden="true" /></button>
    <div ref={menu} id={id} popover="auto" role="menu" tabIndex={-1} aria-label="对齐与分布" className="blueprint-toolbar-menu blueprint-align-menu" onKeyDown={menuKeyDown} onToggle={event => {
      const visible = event.currentTarget.matches(':popover-open');
      if (!visible && wasOpen.current) {
        const document = event.currentTarget.ownerDocument, focused = document.activeElement;
        // Explicit closes return to the trigger. Light-dismiss must not steal
        // focus from a field the user has just clicked outside the menu.
        if (!focused || focused === document.body || event.currentTarget.contains(focused)) trigger.current?.focus({ preventScroll: true });
      }
      wasOpen.current = visible; setOpen(visible);
    }}>
      <header role="presentation" className="blueprint-align-menu-heading"><strong>对齐与分布</strong><span>{count} 个节点</span></header>
      {groups.map(group => <div key={group.label} role="group" aria-label={group.label} className="blueprint-align-menu-group">
        {group.items.map(item => {
          const reason = disabledReason(item.operation), Icon = item.icon;
          return <button key={item.operation} type="button" role="menuitem" tabIndex={-1} className="blueprint-align-item" data-operation={item.operation} disabled={!!reason} aria-disabled={!!reason} aria-keyshortcuts={item.shortcut} title={reason ?? item.label + (item.shortcut ? `（${item.shortcut}）` : '')} onClick={() => { if (disabledReason(item.operation)) return; close(); onAlign(item.operation); }}>
            <Icon size={16} aria-hidden="true" /><span>{item.label}</span>{item.shortcut && <kbd aria-hidden="true">{item.shortcut}</kbd>}
          </button>;
        })}
      </div>)}
    </div>
  </>;
}
