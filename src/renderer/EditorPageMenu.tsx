import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, ChevronRight, Plus, Search } from 'lucide-react';
import type { Project } from '../core/model';
import { fallbackEditorPageId } from './editor-page-navigation';
import { editorPageOptions } from './editor-page-options';
import { editorPageDirectory } from '../core/editor-page-directory';
import { useExtensionCapabilities } from './useExtensionCapabilities';
import './editor-pages.css';

export function EditorPageMenu({ project, disabled, workspaces = [], openPageIds = [], onOpen, onClose, onCreate, onCreatePreset, onExtensions }: {
  project: Project; disabled?: boolean; workspaces?: { id: string; name: string; open: boolean; select: () => void }[]; openPageIds?: readonly string[]; onOpen: (id: string) => void; onClose: (workspaceId: string) => void; onCreate: () => void; onCreatePreset: () => void; onExtensions: () => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null), menu = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number }>(), [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useState(new Set<string>());
  const close = (focus = false) => { setPosition(undefined); if (focus) trigger.current?.focus(); };
  useEffect(() => {
    if (!position) return;
    const dismiss = (event: PointerEvent) => { if (event.target instanceof Node && !menu.current?.contains(event.target) && !trigger.current?.contains(event.target)) close(); };
    const resize = () => close();
    document.addEventListener('pointerdown', dismiss, true); window.addEventListener('resize', resize);
    return () => { document.removeEventListener('pointerdown', dismiss, true); window.removeEventListener('resize', resize); };
  }, [position]);
  const capabilities = useExtensionCapabilities(project);
  const { presets, gamePages } = editorPageOptions(project, capabilities);
  const local = [...workspaces];
  if (presets.length) local.push({ id: `editor-page:${fallbackEditorPageId}`, name: '全部玩法', open: openPageIds.includes(fallbackEditorPageId), select: () => onOpen(fallbackEditorPageId) });
  const groups = editorPageDirectory(project, local, query, capabilities);
  const select = (id: string) => { const workspace = local.find(item => item.id === id); if (workspace) workspace.select(); else if (id.startsWith('editor-page:')) onOpen(id.slice(12)); };
  const isOpen = (id: string) => local.find(item => item.id === id)?.open ?? openPageIds.includes(id.slice(12));
  const fold = (id: string, value: boolean) => setCollapsed(previous => { const next = new Set(previous); if (value) next.add(id); else next.delete(id); return next; });
  return <><button ref={trigger} type="button" title="添加页面" aria-label="添加页面" className="icon-button workspace-page-add" disabled={disabled} aria-haspopup="dialog" aria-expanded={!!position} onClick={() => {
    if (position) { close(true); return; }
    const bounds = trigger.current!.getBoundingClientRect(); setQuery('');
    setPosition({ left: Math.min(bounds.left, Math.max(8, window.innerWidth - 312)), top: bounds.bottom + 6 });
  }}><Plus size={17} /></button>{position && createPortal(<div ref={menu} className="editor-page-menu" role="dialog" aria-label="添加页面" style={position} onKeyDown={event => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
      buttons[(index + (event.key === 'ArrowDown' ? 1 : buttons.length - 1) + buttons.length) % buttons.length]?.focus();
    }
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      const target = event.target instanceof HTMLElement ? event.target.closest<HTMLButtonElement>('[data-editor-group]') : null;
      if (target && !query.trim()) { event.preventDefault(); fold(target.dataset.editorGroup!, event.key === 'ArrowLeft'); }
    }
  }}><div className="editor-page-menu-search"><Search size={14} /><input autoFocus aria-label="搜索编辑页" placeholder="搜索页面" value={query} onChange={event => setQuery(event.target.value)} /></div>
    <div className="editor-page-menu-list">{groups.map(group => {
      const expanded = !!query.trim() || !collapsed.has(group.id);
      return <section key={group.id} aria-label={group.name}><button type="button" className="editor-page-group" data-editor-group={group.id} aria-expanded={expanded} onClick={() => { if (!query.trim()) fold(group.id, expanded); }}>{expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}<strong>{group.name}</strong><small>{group.pages.length}</small></button>
        {expanded && group.pages.map(page => <div key={page.id} className="editor-page-menu-row" data-editor-page={page.id}><button type="button" className="editor-page-menu-name" title={page.description ?? page.name} onClick={() => { close(); select(page.id); }}>{page.name}</button><button type="button" className="editor-page-menu-toggle" role="switch" aria-label={`打开${page.name}页面`} aria-checked={isOpen(page.id)} title={isOpen(page.id) ? '关闭页签' : '打开页签'} onClick={() => isOpen(page.id) ? onClose(page.id) : select(page.id)}><span /></button></div>)}
      </section>;
    })}{!groups.length && <p>没有匹配的页面</p>}
    </div><div className="editor-page-menu-footer">
      <button type="button" onClick={() => { close(); onCreate(); }}>新建编辑页…</button>
      {!presets.length && gamePages.length > 0 && <button type="button" onClick={() => { close(true); onCreatePreset(); }}>新建预设…</button>}
      <button type="button" onClick={() => { close(); onExtensions(); }}>管理扩展…</button>
    </div>
  </div>, document.body)}</>;
}
