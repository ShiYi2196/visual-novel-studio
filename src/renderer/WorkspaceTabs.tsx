import { useCallback, useEffect, useRef, useState, type ComponentType } from 'react';
import { flushSync } from 'react-dom';
import { moveWorkspaceTab, visibleWorkspaceOrder } from './workspace-tab-order';

type Tab = { id: string; label: string; Icon: ComponentType<{ size?: number }>; active: boolean; select: () => void };
const key = 'vns-workspace-tab-order';

export function WorkspaceTabs({ items }: { items: Tab[] }) {
  const ids = items.map(item => item.id);
  const [order, setOrder] = useState<string[]>(() => {
    try { return visibleWorkspaceOrder(ids, JSON.parse(localStorage.getItem(key) ?? '[]')); } catch { return ids; }
  });
  const [draft, setDraft] = useState<string[]>(), [dragging, setDragging] = useState<string>();
  const row = useRef<HTMLDivElement>(null);
  const gesture = useRef<{ source: string; pointer: number; moved?: string[] }>(undefined);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined), suppressClick = useRef(false);
  const sorted = visibleWorkspaceOrder(ids, draft ?? order);
  const persist = (next: string[]) => {
    setOrder(next);
    try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* Keep the order for this window. */ }
  };
  const finish = useCallback((accept: boolean) => {
    const current = gesture.current;
    if (!current) return;
    gesture.current = undefined;
    clearTimeout(timer.current);
    if (current.moved && accept) persist(current.moved);
    if (!accept) suppressClick.current = true;
    setDraft(undefined); setDragging(undefined);
    if (row.current?.hasPointerCapture(current.pointer)) row.current.releasePointerCapture(current.pointer);
  }, []);
  useEffect(() => {
    const cancel = () => finish(false);
    const escape = (event: KeyboardEvent) => {
      if (gesture.current && event.key === 'Escape' && !event.isComposing) { event.preventDefault(); event.stopPropagation(); cancel(); }
    };
    window.addEventListener('blur', cancel);
    window.addEventListener('keydown', escape, true);
    return () => { clearTimeout(timer.current); window.removeEventListener('blur', cancel); window.removeEventListener('keydown', escape, true); };
  }, [finish]);
  return <div className="tabs reorderable-tabs" role="group" aria-label="创作工作区" ref={row}
    onPointerMove={event => {
      const current = gesture.current;
      if (!current?.moved || event.pointerId !== current.pointer) return;
      const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-workspace-tab]');
      if (!target || !event.currentTarget.contains(target)) return;
      const next = moveWorkspaceTab(current.moved, current.source, target.dataset.workspaceTab!);
      if (next !== current.moved) { current.moved = next; setDraft(next); }
    }}
    onPointerUp={event => { if (gesture.current?.pointer === event.pointerId) finish(true); }}
    onPointerLeave={() => { if (gesture.current && !gesture.current.moved) finish(false); }}
    onPointerCancel={event => { if (gesture.current?.pointer === event.pointerId) finish(false); }}
    onLostPointerCapture={event => { if (event.target === event.currentTarget && gesture.current?.pointer === event.pointerId) finish(false); }}>
    {sorted.map((id, index) => {
    const tab = items.find(item => item.id === id)!;
    return <button type="button" key={id} data-workspace-tab={id} aria-pressed={tab.active} tabIndex={tab.active || !items.some(item => item.active) && index === 0 ? 0 : -1}
      className={`${tab.active ? 'active' : ''} ${dragging === id ? 'tab-dragging' : ''}`} title={`${tab.label} · 左右键选择，回车打开；长按拖动或 Alt + 左右键排序`}
      onPointerDown={event => {
        if (event.button !== 0 || !event.isPrimary || gesture.current) return;
        suppressClick.current = false;
        gesture.current = { source: id, pointer: event.pointerId };
        timer.current = setTimeout(() => {
          const current = gesture.current;
          if (!current || !row.current) return;
          row.current.setPointerCapture(current.pointer);
          current.moved = sorted; setDragging(id); suppressClick.current = true;
        }, 350);
      }}
      onClick={event => { if (!suppressClick.current || !event.detail) tab.select(); suppressClick.current = false; }}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.ctrlKey || event.metaKey || event.shiftKey || gesture.current) return;
        const delta = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
        if (event.altKey) {
          if (delta) {
            event.preventDefault();
            const target = sorted[index + delta];
            if (target) { const button = event.currentTarget; flushSync(() => persist(moveWorkspaceTab(sorted, id, target))); button.focus(); }
          }
          return;
        }
        const next = delta ? (index + delta + sorted.length) % sorted.length : event.key === 'Home' ? 0 : event.key === 'End' ? sorted.length - 1 : -1;
        if (next >= 0) { event.preventDefault(); row.current?.querySelectorAll<HTMLButtonElement>('[data-workspace-tab]')[next]?.focus(); }
      }}>
      <tab.Icon size={16} />{tab.label}
    </button>;
  })}</div>;
}
