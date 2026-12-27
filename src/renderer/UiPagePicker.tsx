import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, ChevronRight, Search } from 'lucide-react';
import type { Project } from '../core/model';
import { builtinUiPages, type BuiltinUiPage } from '../core/ui-page-catalog';
import type { UiPageDescriptor } from '../core/ui-pages';
import { searchUiPageDirectory, uiPickerDirectory } from '../core/ui-page-directory';
import { uiAuthoringPages } from '../core/ui-page-authoring-visibility';
import { uiSelectionFallback } from '../core/ui-page-authoring';
import { optionalUiPanels } from '../core/ui-optional-panels';
import type { UiPageUsage } from '../core/ui-page-usages';
import { useUiPageRequest } from './UiReferenceSelect';
import './ui-page-picker.css';

interface Props {
  project: Project; selectedId?: string; advanced: boolean;
  usages: ReadonlyMap<string, readonly UiPageUsage[]>;
  onSelect: (pageId: string) => void;
}
export function UiPagePicker({ project, selectedId, advanced, usages, onSelect }: Props) {
  const picker = useRef<HTMLSelectElement>(null);
  const pickerId = `ui-page-picker-${advanced ? 'events' : 'design'}-${project.id}`;
  const directoryId = useId();
  const panel = useRef<HTMLDivElement>(null), search = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false), [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useState(new Set<string>());
  const available = useMemo(() => uiAuthoringPages(project), [project]);
  const directories = useMemo(() => uiPickerDirectory(project, available, selectedId, usages), [project, available, selectedId, usages]);
  const filtered = useMemo(() => searchUiPageDirectory(directories, query), [directories, query]);
  const currentGroup = directories.find(group => group.pages.some(page => page.id === selectedId));
  const current = currentGroup?.pages.find(page => page.id === selectedId);
  const request = useUiPageRequest();
  useLayoutEffect(() => {
    if (request?.pageId) {
      request.select(undefined);
      if (available.some(page => page.id === request.pageId && !page.disabled)) onSelect(request.pageId);
    } else if (!current && optionalUiPanels.some(role => selectedId === 'ui:' + role && !project.ui.disabledPages?.includes(role))) {
      const fallback = uiSelectionFallback(project);
      onSelect(fallback.page === 'custom' ? fallback.customPageId ?? 'custom' : 'ui:' + fallback.page);
    }
  }, [request, available, current, selectedId, project, onSelect]);
  const value = (page: UiPageDescriptor) => page.template && !advanced ? page.kind : !advanced && Object.hasOwn(builtinUiPages, page.id) ? '@page:' + page.id : page.id;
  const caption = (page: UiPageDescriptor) => page.name + (page.disabled ? '（已停用）' : page.template && builtinUiPages[page.kind as BuiltinUiPage].group === 'legacy' ? '（旧版布局）' : '');
  const select = (id: string) => {
    setOpen(false); onSelect(id);
    requestAnimationFrame(() => {
      const trigger = document.getElementById(pickerId);
      if (trigger instanceof HTMLSelectElement && trigger.selectedOptions[0]?.dataset.pageId === id) trigger.focus({ preventScroll: true });
    });
  };
  const collapse = (id: string, fold: boolean) => setCollapsed(previous => {
    if (previous.has(id) === fold) return previous;
    const next = new Set(previous); if (fold) next.add(id); else next.delete(id); return next;
  });
  const show = (text = '') => {
    if (currentGroup) {
      collapse(currentGroup.id, false);
    }
    setQuery(text); setOpen(true);
  };
  const pageEntry = (page: UiPageDescriptor) => <button key={page.id} type="button" data-page-id={page.id} aria-current={page.id === selectedId ? 'page' : undefined} onClick={() => select(page.id)}><span>{caption(page)}</span>{page.id === selectedId && <Check size={13} />}</button>;
  useLayoutEffect(() => {
    const menu = panel.current, anchor = picker.current;
    if (!open || !menu || !anchor) return;
    menu.showPopover();
    const position = () => {
      const bounds = anchor.getBoundingClientRect();
      menu.style.left = Math.max(8, Math.min(bounds.left, innerWidth - menu.offsetWidth - 8)) + 'px';
      menu.style.top = Math.max(8, Math.min(bounds.bottom + 4, innerHeight - menu.offsetHeight - 8)) + 'px';
    };
    const dismissOutside = (event: Event) => { if (event.target instanceof Node && !menu.contains(event.target) && !anchor.contains(event.target)) setOpen(false); };
    position(); search.current?.focus();
    menu.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'nearest' });
    const resize = new ResizeObserver(position); resize.observe(menu); resize.observe(anchor);
    window.addEventListener('resize', position); window.addEventListener('scroll', position, true);
    document.addEventListener('pointerdown', dismissOutside, true); document.addEventListener('focusin', dismissOutside, true);
    return () => {
      resize.disconnect(); window.removeEventListener('resize', position); window.removeEventListener('scroll', position, true);
      document.removeEventListener('pointerdown', dismissOutside, true); document.removeEventListener('focusin', dismissOutside, true);
      menu.hidePopover();
    };
  }, [open]);
  return <>
    <label className="ui-blueprint-page ui-page-picker"><span>当前页面</span><select id={pickerId} ref={picker} data-choice-search="off" aria-label={advanced ? '事件图页面' : '设计页面'} aria-expanded={open} aria-controls={open ? directoryId : undefined} aria-haspopup="dialog" title={current?.name} value={current ? value(current) : '@empty'} onMouseDown={event => { if (event.button === 0) { event.preventDefault(); event.currentTarget.focus(); } }} onClick={() => open ? setOpen(false) : show()} onKeyDown={event => {
      if (event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return;
      if (['ArrowDown', 'ArrowUp', 'Enter', ' ', 'F4'].includes(event.key)) { event.preventDefault(); show(); }
      else if (!event.altKey && event.key.length === 1) { event.preventDefault(); show(event.key); }
    }} onChange={event => {
      const id = event.target.selectedOptions[0]?.dataset.pageId;
      if (id) select(id);
    }}>
      {!current && <option value="@empty">选择页面</option>}
      {directories.map(group => <optgroup key={group.id} label={group.name}>{group.pages.map(page => <option key={page.id} value={value(page)} data-page-id={page.id}>{caption(page)}</option>)}</optgroup>)}
    </select></label>
    {open && createPortal(<div ref={panel} id={directoryId} popover="manual" className="ui-page-directory" role="dialog" aria-label="页面目录" onKeyDown={event => {
      event.stopPropagation();
      if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
      if (event.key === 'Escape') { event.preventDefault(); setOpen(false); picker.current?.focus(); return; }
      const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button'));
      const target = event.target, index = buttons.findIndex(button => button === target);
      if (target === search.current) {
        if (!['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) return;
        event.preventDefault();
        const entries = buttons.filter(button => button.dataset.pageId);
        const first = !query.trim() && entries.find(button => button.dataset.pageId === selectedId) || (event.key === 'ArrowUp' ? entries.at(-1) : entries[0]);
        if (event.key === 'Enter') first?.click(); else (first || buttons[0])?.focus();
      } else if (index >= 0) {
        const button = buttons[index], source = button.closest('section')?.querySelector<HTMLButtonElement>('[data-source-group]');
        const group = source;
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Home' || event.key === 'End') {
          event.preventDefault();
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : event.key === 'ArrowDown' ? Math.min(index + 1, buttons.length - 1) : index - 1;
          (buttons[next] ?? search.current)?.focus();
        } else if (group && ['ArrowLeft', 'ArrowRight'].includes(event.key)) {
          event.preventDefault();
          if (button === group && !query.trim()) {
            if (group.dataset.sourceGroup) collapse(group.dataset.sourceGroup, event.key === 'ArrowLeft');
          }
          if (event.key === 'ArrowLeft') group.focus();
          if (event.key === 'ArrowRight' && button === group) requestAnimationFrame(() => {
            const first = group.parentElement?.querySelector<HTMLButtonElement>('[data-page-id]');
            first?.focus();
          });
        }
      }
    }}>
      <div className="ui-page-directory-search"><Search size={14} /><input ref={search} aria-label="搜索页面或扩展" placeholder="搜索页面或扩展…" value={query} onChange={event => setQuery(event.target.value)} /></div>
      <div className="ui-page-directory-results">{filtered.map(group => {
        const expanded = !!query.trim() || !collapsed.has(group.id);
        return <section key={group.id} aria-label={group.name}><button type="button" data-source-group={group.id} aria-expanded={expanded} aria-disabled={query.trim() ? true : undefined} title={group.id === '@local' ? group.name : `${group.name} · ${group.id}`} onClick={() => { if (!query.trim()) collapse(group.id, expanded); }}>
          {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}<strong>{group.name}</strong><small>{group.pages.length}</small></button>
          {expanded && group.pages.map(pageEntry)}</section>;
      })}{!filtered.length && <p role="status">没有匹配的页面</p>}</div>
    </div>, document.body)}
  </>;
}
