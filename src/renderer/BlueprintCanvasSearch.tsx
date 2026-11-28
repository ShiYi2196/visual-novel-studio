import { useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type Ref } from 'react';
import { ChevronLeft, ChevronRight, Search, X } from 'lucide-react';
import { canvasSearchExcerpt, indexCanvasItems, matchCanvasItems, type CanvasSearchItem } from './BlueprintCanvasIndex';
import './blueprint-canvas-guidance.css';

export interface CanvasFinder { open(): void }
export function canvasFindShortcut(event: KeyboardEvent) {
  return !event.defaultPrevented && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229 && (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'f'
    && event.target instanceof Element && !event.target.closest('input, textarea, select, button, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="dialog"], [role="menu"]');
}
export const canvasSearchPageSize = 32;

export function BlueprintCanvasSearch<Item extends CanvasSearchItem>({ ref, variant, items, locate, returnToCanvas }: {
  ref: Ref<CanvasFinder>; variant: 'blueprint' | 'flow'; items(): Item[]; locate(item: Item): void; returnToCanvas(): void;
}) {
  const compact = variant === 'blueprint', label = compact ? '查找本图节点' : '搜索流程图';
  const [open, setOpen] = useState(false), [query, setQuery] = useState(''), [cursor, setCursor] = useState(0);
  const root = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null), input = useRef<HTMLInputElement>(null), panel = useRef<HTMLDivElement>(null);
  const ids = useId(), showing = open && (compact || !!query.trim());
  const entries = useMemo(() => showing ? indexCanvasItems(items()) : [], [showing, items]);
  const matches = useMemo(() => matchCanvasItems(entries, query, compact), [entries, query, compact]);
  const active = Math.min(cursor, Math.max(0, matches.length - 1)), first = Math.floor(active / canvasSearchPageSize) * canvasSearchPageSize;
  const activate = () => { setOpen(true); if (!compact || open) { input.current?.focus(); input.current?.select(); } };
  useImperativeHandle(ref, () => ({ open: activate }), [open, compact]);
  const close = (restore = false) => { setOpen(false); if (restore) returnToCanvas(); };
  const choose = (item: Item) => { setOpen(false); setQuery(''); setCursor(0); locate(item); returnToCanvas(); };
  useLayoutEffect(() => {
    if (!showing || !panel.current || !root.current) return;
    const surface = panel.current, anchor = compact ? trigger.current! : root.current;
    surface.showPopover();
    const position = () => {
      const bounds = anchor.getBoundingClientRect(), width = surface.offsetWidth, height = surface.offsetHeight;
      surface.style.left = `${Math.max(8, Math.min(bounds.right - width, window.innerWidth - width - 8))}px`;
      surface.style.top = `${Math.max(8, Math.min(bounds.bottom + 5, window.innerHeight - height - 8))}px`;
    };
    position(); if (compact) { input.current?.focus(); input.current?.select(); }
    const observer = new ResizeObserver(position); observer.observe(anchor); observer.observe(surface);
    window.addEventListener('resize', position); window.addEventListener('scroll', position, true);
    return () => { observer.disconnect(); window.removeEventListener('resize', position); window.removeEventListener('scroll', position, true); if (surface.matches(':popover-open')) surface.hidePopover(); };
  }, [showing, compact]);
  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => { if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false); };
    document.addEventListener('pointerdown', outside); document.addEventListener('focusin', outside);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('focusin', outside); };
  }, [open]);
  useEffect(() => { if (showing) panel.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' }); }, [showing, active, query]);
  const keys = (event: KeyboardEvent) => {
    if (!showing && !open || event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); return; }
    if (event.target !== input.current || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault(); event.stopPropagation(); if (matches.length) setCursor((active + (event.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length);
    } else if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); if (matches[active]) choose(matches[active]); }
  };
  const field = <div className="search compact"><Search size={14} aria-hidden="true" /><input ref={input} aria-label={label} title={label + '（画布上 Ctrl+F）'} aria-controls={showing ? ids + '-results' : undefined} aria-describedby={showing ? ids + '-count' : undefined}
    placeholder={compact ? '名称、类型、说明或拼音首字母…' : '查找剧情、对白或组…'} value={query} onChange={event => { setQuery(event.target.value); setCursor(0); setOpen(true); }} onFocus={() => setOpen(true)} />
    {query && <button type="button" aria-label={compact ? '清空节点查找' : '清空流程图搜索'} onClick={() => { setQuery(''); setCursor(0); input.current?.focus(); }}><X size={13} /></button>}</div>;
  return <div ref={root} className={compact ? 'blueprint-canvas-finder' : 'story-flow-search'} onKeyDown={keys}>
    {compact ? <button ref={trigger} type="button" className="small-button blueprint-find-trigger" aria-label={label} title="查找已有节点（Ctrl+F），不会添加节点" aria-expanded={showing} aria-haspopup="dialog" onClick={() => open ? close() : activate()}><Search size={15} /><span>查找节点</span></button> : field}
    {showing && <div ref={panel} popover="manual" className={'blueprint-find-popup ' + (compact ? 'blueprint-find-nodes' : 'story-flow-search-results')} role={compact ? 'dialog' : 'region'} aria-label={compact ? '本图节点查找' : '流程图搜索结果'}>
      {compact && <><header><strong>查找本图节点</strong><button type="button" aria-label="关闭节点查找" onClick={() => close(true)}><X size={15} /></button></header>{field}</>}
      <div className="blueprint-find-counter"><span id={ids + '-count'} role="status">{matches.length} 个结果{matches.length > canvasSearchPageSize && ` · ${first + 1}–${Math.min(matches.length, first + canvasSearchPageSize)}`}</span>
        {matches.length > canvasSearchPageSize && <div><button type="button" disabled={!first} aria-label="上一页查找结果" onClick={() => setCursor(first - canvasSearchPageSize)}><ChevronLeft size={15} /></button>
          <button type="button" disabled={first + canvasSearchPageSize >= matches.length} aria-label="下一页查找结果" onClick={() => setCursor(first + canvasSearchPageSize)}><ChevronRight size={15} /></button></div>}</div>
      <div className="blueprint-find-rows" id={ids + '-results'}>{matches.slice(first, first + canvasSearchPageSize).map((item, index) => <button key={item.id} type="button" aria-current={first + index === active ? 'true' : undefined} data-find-node={item.id} onClick={() => choose(item)}><strong>{item.name}</strong><span>{item.location}</span>{item.detail && <small>{canvasSearchExcerpt(item.detail, query)}</small>}</button>)}
      {!matches.length && <p>{compact ? '本图没有匹配的节点。试试节点类型，或用「添加节点」创建。' : '没有匹配的内容。试试章节名、段落名或一句对白。'}</p>}</div>
      <footer>↑ ↓ 选择 · Enter 定位 · Esc 返回画布</footer><span className="blueprint-find-announcement" aria-live="polite">{matches[active] && `${active + 1}/${matches.length}：${matches[active].name}，${matches[active].location}`}</span>
    </div>}
  </div>;
}
