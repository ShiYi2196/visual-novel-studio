import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronRight, Plus, Search, X } from 'lucide-react';
import { nodePickerResults } from './NodePickerResults';
import { moveMenuGeometry, moveMenuIndex, useMenuWheel } from './menu-navigation';
import { useViewportMenu } from './useViewportMenu';

export interface NodePickerItem { id: string; name: string; hint: string; category: string; keywords?: readonly string[]; disabled?: boolean; choose: () => void }
export interface DeferredNodePickerGroup { id: string; category: string; items(): NodePickerItem[] }
export function NodePicker({ x, y, items, deferredGroups, onClose, title = '添加节点', embedded = false, closeOnChoose = true, initialQuery = '', ariaLabel, description, emptyMessage, headerAction, onQueryChange }: { x: number; y: number; items: NodePickerItem[]; deferredGroups?: readonly DeferredNodePickerGroup[]; onClose: () => void; title?: string; embedded?: boolean; closeOnChoose?: boolean; initialQuery?: string; ariaLabel?: string; description?: string; emptyMessage?: string; headerAction?: ReactNode; onQueryChange?: (query: string) => boolean }) {
  const [query, setQuery] = useState(initialQuery);
  const [active, setActive] = useState(0);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const root = useViewportMenu(embedded ? undefined : { x, y });
  const input = useRef<HTMLInputElement>(null);
  const { groups, available, positions, count } = useMemo(() => {
    const extra = deferredGroups?.flatMap(group => query.trim() || expanded.has(group.id) ? group.items() : []);
    return nodePickerResults(extra?.length ? [...extra, ...items] : items, query, collapsed, !embedded);
  }, [items, query, collapsed, embedded, deferredGroups, expanded]);
  const deferred = new Map(deferredGroups?.map(group => [group.category, group] as const));
  const categories = query.trim() || !deferred.size ? [...groups.keys()] : [...deferred.keys(), ...[...groups.keys()].filter(key => !deferred.has(key))];
  const current = available[Math.min(active, Math.max(0, available.length - 1))];
  useMenuWheel(root, '.node-picker-results');
  useEffect(() => { input.current?.focus(); const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) onClose(); }; document.addEventListener('pointerdown', outside); return () => document.removeEventListener('pointerdown', outside); }, []);
  useEffect(() => {
    const list = root.current?.querySelector<HTMLElement>('.node-picker-results'), item = list?.querySelector<HTMLElement>('[data-active="true"]');
    if (!list || !item || deferredGroups?.length && !query && !expanded.size && active === 0) return;
    const top = item.offsetTop - list.offsetTop;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (top + item.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = top + item.offsetHeight - list.clientHeight;
  }, [current?.id]);
  const choose = (item: NodePickerItem) => { if (!item.disabled) { item.choose(); if (closeOnChoose) onClose(); } };
  return <div ref={root} role="dialog" aria-label={ariaLabel ?? (embedded ? '中文指令面板' : '添加蓝图节点')} className={`node-picker ${embedded ? 'text-command-palette' : ''}`} style={embedded ? { position: 'absolute', left: 14, top: 12 } : { left: Math.max(8, Math.min(x, innerWidth - 340)), top: Math.max(8, Math.min(y, innerHeight - Math.min(450, innerHeight - 16))) }} onPointerDown={event => event.stopPropagation()} onKeyDown={event => {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    if ((event.target as HTMLElement).closest('button') && (event.key === 'Enter' || event.code === 'Space')) return;
    if ((event.target as HTMLElement).closest('input') && event.code === 'Space') return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); const canvas = root.current?.closest<HTMLElement>('.generic-blueprint-workspace .flow-container'); onClose(); canvas?.focus({ preventScroll: true }); }
    if (embedded && /^Arrow(?:Up|Down|Left|Right)$/.test(event.key) && (!(event.target instanceof HTMLInputElement) || !query || event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault(); event.stopPropagation();
      const elements = available.map(item => root.current?.querySelector<HTMLElement>(`[data-node-picker-item="${CSS.escape(item.id)}"]`)).filter((item): item is HTMLElement => !!item);
      setActive(previous => moveMenuGeometry(elements, previous, event.key));
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); event.stopPropagation(); setActive(previous => moveMenuIndex(previous, event.key === 'ArrowDown' ? 1 : -1, available.length)); }
    if (event.key === 'Enter' || event.code === 'Space') { event.preventDefault(); event.stopPropagation(); if (current) choose(current); }
  }}>
    <div className="node-picker-heading"><strong>{title}</strong>{headerAction}<button title="关闭节点搜索" onClick={onClose}><X size={15} /></button></div>
    {description && <p className="node-picker-description">{description}</p>}
    <div className="search"><Search size={15} /><input ref={input} aria-label={embedded ? '筛选中文指令' : '搜索要添加的节点'} placeholder="输入名称、用途或拼音首字母…" value={query} onChange={event => { if (!(event.nativeEvent as InputEvent).isComposing && onQueryChange?.(event.target.value)) return; setQuery(event.target.value); setActive(0); }} /></div>
    <div className="node-picker-results">{categories.map(group => {
      const lazy = deferred.get(group), members = groups.get(group) ?? [], open = !!query.trim() || (lazy ? expanded.has(lazy.id) : !collapsed.has(group));
      return <section key={group}><button className="menu-group-toggle" data-node-picker-group={lazy?.id} aria-expanded={open} onClick={() => {
        const update = lazy ? setExpanded : setCollapsed, key = lazy?.id ?? group;
        update(previous => { const next = new Set(previous); next.has(key) ? next.delete(key) : next.add(key); return next; }); setActive(0);
      }}><ChevronRight size={13} />{group}{(!lazy || open) && <small>{members.length}</small>}</button>{open && members.map(item => <button key={item.id} disabled={item.disabled} data-active={current?.id === item.id} data-node-picker-item={item.id} onMouseEnter={() => { const position = positions.get(item.id); if (position !== undefined) setActive(position); }} onClick={() => choose(item)} title={item.hint}><Plus size={14} /><span><strong>{item.name}</strong><small>{item.hint}</small></span></button>)}</section>;
    })}{!count && !categories.length && <p>{emptyMessage ?? '没有兼容的节点，试试其他搜索词。'}</p>}</div>
    <footer>滚轮滚动 · {embedded ? '方向键' : '↑ ↓'} 选择 · Enter / 空格 添加 · Esc 关闭</footer>
  </div>;
}
