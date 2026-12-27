import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Eye, EyeOff, GripVertical, Layers, LockKeyhole, Scan, Search, UnlockKeyhole } from 'lucide-react';
import type { Project, UiComponent } from '../core/model';
import { reparentUiComponent, reorderUiList, uiHierarchyDepthLimit, uiListOrder, uiSubtreeIds } from '../core/ui-hierarchy';
import { buildUiObjectInventory, uiInventoryMatches, uiInventorySearchTerms } from '../core/ui-object-inventory';
import { setUiAuthorState, type UiAuthorStateProperty } from '../core/ui-author-state';
import { uiEventObjectDirectory } from '../core/ui-event-objects';
import { UI_EVENT_OBJECT_MIME, readUiObjectDrop, uiEventObjectDragReference } from '../core/ui-event-object-drag';
import type { UiControllerPage } from '../core/ui-controller-routes';
import { uiHierarchyStateIndex } from './ui-hierarchy-state';
import type { UiParentDrop } from './UiParentGuide';
import { componentName } from './UiNames';
import { IconButton } from './components';
import './ui-hierarchy-inventory.css';

type ListDrop = { targetId: string | null; placement: 'inside' | 'before' | 'after' };
type DropNotice = ListDrop & UiParentDrop;

const hierarchyControl = (target: EventTarget) => target instanceof Element && !!target.closest('input, button');

export function UiHierarchy({ project, pageId, components: pageComponents, previewComponents, projection, viewport, visible: isVisible, selectedId: requestedId, selectedIds: requestedIds, referenceId, select, edit, move, reparent, reorder, canEdit, canReorder, title, origin, highlight, locate, previewDrop, contextMenu }: {
  project: Project; pageId: string;
  viewport?: { width: number; height: number };
  components: UiComponent[]; selectedId?: string; selectedIds: string[]; referenceId?: string; select: (id?: string, additive?: boolean) => void;
  previewComponents?: readonly UiComponent[];
  projection?: UiControllerPage;
  visible: (component: UiComponent) => boolean;
  edit: (id: string, change: (component: UiComponent) => void, stateProperty?: UiAuthorStateProperty) => void;
  move: (id: string, index: number) => void; reparent: (id: string, parentId?: string) => boolean; canEdit: (id: string) => boolean; canReorder: boolean;
  reorder: (id: string, targetId: string, placement: 'before' | 'after') => boolean;
  title: string; origin: (id: string) => string; highlight: (id?: string) => void; locate: (id: string) => void;
  previewDrop: (drop?: UiParentDrop) => void;
  contextMenu?: (event: React.MouseEvent, id?: string) => void;
}) {
  const [query, setQuery] = useState(''), [expanded, setExpanded] = useState(true), [collapsed, setCollapsed] = useState(new Set<string>());
  const [renaming, setRenaming] = useState<string>(), [name, setName] = useState('');
  const [dragging, setDragging] = useState<string>(), [dropTarget, setDropTarget] = useState<ListDrop>();
  const [dropError, setDropError] = useState(''), [notice, setNotice] = useState<DropNotice>();
  const rows = useRef(new Map<string, HTMLDivElement>());
  const pressedControl = useRef<string | undefined>(undefined);
  const directory = useMemo(() => uiEventObjectDirectory(pageComponents), [pageComponents]);
  const { components, rows: objects, ownerByComponentId } = directory;
  const ordered = useMemo(() => uiListOrder(components).filter(component => component.objectRoot && isVisible(component)), [components, isVisible]);
  const inventory = useMemo(() => buildUiObjectInventory(project, pageId, directory), [project, pageId, directory]);
  const states = useMemo(() => uiHierarchyStateIndex(project, pageId, components, previewComponents, projection), [project, pageId, components, previewComponents, projection]);
  const selected = ownerByComponentId.get(requestedId ?? '')?.object, selectedId = selected?.id;
  const selectedIds = new Set(requestedIds.map(id => ownerByComponentId.get(id)?.object.id).filter(id => id !== undefined));
  const childMap = useMemo(() => {
    const result = new Map<string | undefined, UiComponent[]>();
    for (const object of ordered) {
      const siblings = result.get(object.parentId);
      if (siblings) siblings.push(object); else result.set(object.parentId, [object]);
    }
    return result;
  }, [ordered]);
  const children = (id?: string) => childMap.get(id) ?? [];
  const siblings = children(selected?.parentId), index = siblings.findIndex(component => component.id === selectedId);
  const source = objects.get(dragging ?? '')?.object, target = objects.get(dropTarget?.targetId ?? '')?.object;
  const dropParent = dropTarget?.placement === 'inside' ? dropTarget.targetId ?? undefined : target?.parentId;
  const sourceParent = source?.parentId;
  const ancestorIds = useMemo(() => {
    const parents = new Set<string>();
    let id = selected?.parentId;
    while (id && !parents.has(id)) { parents.add(id); id = objects.get(id)?.object.parentId; }
    return [...parents].join('/');
  }, [objects, selected]);
  const matching = useMemo(() => {
    const terms = uiInventorySearchTerms(query);
    if (!terms.length) return;
    const found = new Set<string>();
    for (const object of ordered) {
      const record = inventory.get(object.id);
      if (!record || !uiInventoryMatches(record, terms)) continue;
      let current: UiComponent | undefined = object;
      while (current && !found.has(current.id)) { found.add(current.id); current = objects.get(current.parentId ?? '')?.object; }
    }
    return found;
  }, [ordered, inventory, objects, query]);
  const visible: { component: UiComponent; depth: number; lockedBy?: UiComponent }[] = [];
  const visit = (parentId?: string, depth = 1, parentLock?: UiComponent) => { for (const c of children(parentId)) { if (matching && !matching.has(c.id)) continue; const lockedBy = c.editor?.locked ? c : parentLock; visible.push({ component: c, depth, lockedBy }); if ((!collapsed.has(c.id) || matching) && depth < uiHierarchyDepthLimit) visit(c.id, depth + 1, lockedBy); } };
  visit();
  const rootHasChildren = visible.length > 0;
  const rootExpanded = expanded || !!matching;
  useEffect(() => {
    setCollapsed(previous => { const next = new Set(previous); for (const id of ancestorIds.split('/')) next.delete(id); return next.size === previous.size ? previous : next; });
    const frame = requestAnimationFrame(() => rows.current.get(selectedId ?? '')?.scrollIntoView({ block: 'nearest' }));
    return () => cancelAnimationFrame(frame);
  }, [selectedId, ancestorIds]);
  useEffect(() => { setQuery(''); setExpanded(true); setCollapsed(new Set()); setRenaming(undefined); setDragging(undefined); setDropTarget(undefined); setDropError(''); setNotice(undefined); }, [pageId, project.ui.activeInstanceId]);
  useEffect(() => {
    previewDrop(dragging && dropTarget && dropParent !== sourceParent ? { sourceId: dragging, parentId: dropParent } : undefined);
    return () => previewDrop(undefined);
  }, [dragging, dropTarget, dropParent, sourceParent, previewDrop]);
  const toggle = (id: string) => setCollapsed(previous => { const next = new Set(previous); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const rename = (c: UiComponent) => { if (canEdit(c.id)) { setName(componentName(c)); setRenaming(c.id); } };
  const finishRename = () => { if (renaming && name.trim()) edit(renaming, c => { c.name = name.trim().slice(0, 120); }); setRenaming(undefined); };
  const changeState = (component: UiComponent, property: UiAuthorStateProperty, value: boolean) => {
    if (!canEdit(component.id) || states.field(component, property).source) return;
    edit(component.id, target => { if (!target.propertyControls?.[property]) setUiAuthorState(target, property, value); }, property);
  };
  const dropProblem = (source: string, target: ListDrop) => {
    const object = objects.get(source)?.object;
    if (!object || !canReorder || !canEdit(source)) return '当前对象无法调整。';
    if (target.targetId !== null && !objects.has(target.targetId)) return '目标对象已不存在。';
    if (target.placement !== 'inside') {
      try { return target.targetId && reorderUiList(components, source, target.targetId, target.placement, viewport).length ? '' : '已经位于这个列表位置。'; }
      catch (e) { return (e as Error).message; }
    }
    const parentId = target.targetId ?? undefined;
    if (parentId && uiSubtreeIds(components, source).has(parentId)) return '不能放入自身或自己的子对象。';
    if (object.parentId === parentId) return parentId ? '已经是这个对象的子对象。' : '已经位于页面根级。';
    try { reparentUiComponent(components, source, parentId, viewport); return ''; } catch (e) { return (e as Error).message; }
  };
  const rowDrop = (event: React.DragEvent, targetId: string): ListDrop => {
    const bounds = event.currentTarget.getBoundingClientRect(), edge = Math.min(12, bounds.height * .28);
    return { targetId, placement: event.clientY < bounds.top + edge ? 'before' : event.clientY > bounds.bottom - edge ? 'after' : 'inside' };
  };
  const dragOver = (event: React.DragEvent, target: ListDrop) => {
    if (!dragging) return;
    event.stopPropagation();
    const problem = dropProblem(dragging, target);
    setDropError(problem); setDropTarget(previous => problem ? undefined : previous?.targetId === target.targetId && previous.placement === target.placement ? previous : target);
    event.dataTransfer.dropEffect = problem ? 'none' : 'move';
    if (!problem) event.preventDefault();
  };
  const dragLeave = (event: React.DragEvent) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) { setDropTarget(undefined); setDropError(''); }
  };
  const endDrag = () => { setDragging(undefined); setDropTarget(undefined); setDropError(''); };
  const drop = (event: React.DragEvent, target: ListDrop) => {
    if (!dragging) return;
    event.preventDefault(); event.stopPropagation();
    let sourceId: string;
    try { sourceId = readUiObjectDrop(project, pageId, event.dataTransfer.getData(UI_EVENT_OBJECT_MIME)); }
    catch { endDrag(); return; }
    const parentId = target.placement === 'inside' ? target.targetId ?? undefined : objects.get(target.targetId ?? '')?.object.parentId;
    if (sourceId === dragging && !dropProblem(sourceId, target) && (target.placement === 'inside' ? reparent(sourceId, parentId) : reorder(sourceId, target.targetId!, target.placement))) {
      setExpanded(true);
      if (parentId) setCollapsed(previous => { const next = new Set(previous); next.delete(parentId); return next; });
      select(sourceId); setNotice({ sourceId, parentId, ...target });
    }
    endDrag();
  };
  let markerIndex = dropTarget && dropTarget.placement !== 'inside' ? visible.findIndex(row => row.component.id === dropTarget.targetId) : -1;
  const markerDepth = visible[markerIndex]?.depth ?? 1;
  if (markerIndex >= 0 && dropTarget?.placement === 'after') while (visible[markerIndex + 1]?.depth > markerDepth) markerIndex++;
  const completedParent = objects.get(notice?.parentId ?? '')?.object;
  const completed = notice && selectedId === notice.sourceId && selected?.parentId === notice.parentId && completedParent?.id === notice.parentId ? selected : undefined;
  return <aside className="ui-hierarchy" aria-label="对象层级">
    <header><Layers size={16} /><strong>层级</strong><span>{ordered.length}</span></header>
    <div className="ui-hierarchy-search"><Search size={14} /><input aria-label="搜索对象或组件" placeholder="搜索对象或组件…" value={query} onChange={e => setQuery(e.target.value)} /></div>
    <div className="ui-hierarchy-tools">
      <IconButton title="在列表中上移" disabled={selectedIds.size > 1 || !selected || index <= 0 || !canReorder || !canEdit(selected.id) || !!matching} onClick={() => move(selected!.id, index - 1)}><ArrowUp size={15} /></IconButton>
      <IconButton title="在列表中下移" disabled={selectedIds.size > 1 || !selected || index < 0 || index === siblings.length - 1 || !canReorder || !canEdit(selected.id) || !!matching} onClick={() => move(selected!.id, index + 1)}><ArrowDown size={15} /></IconButton>
      <IconButton title="定位所选对象" disabled={!selected || selected.editor?.hidden} onClick={() => selected && locate(selected.id)}><Scan size={15} /></IconButton><span>整理列表顺序</span>
    </div>
    <div className="ui-hierarchy-tree" role="tree" aria-multiselectable="true" aria-label="界面对象树">
      <div role="treeitem" aria-level={1} aria-label={title + ' · 页面根级'} aria-expanded={rootHasChildren ? rootExpanded : undefined} aria-selected={!selectedId} className={`ui-hierarchy-root${dropTarget?.targetId === null ? ' drop-target' : ''}`} tabIndex={selectedId && rootExpanded ? -1 : 0} onClick={() => select(undefined)} onDragOver={e => dragOver(e, { targetId: null, placement: 'inside' })} onDragLeave={dragLeave} onDrop={e => drop(e, { targetId: null, placement: 'inside' })} onKeyDown={event => {
        if (event.target !== event.currentTarget) return;
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); select(undefined); }
        else if (!matching && rootHasChildren && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) { event.preventDefault(); setExpanded(event.key === 'ArrowRight'); }
        else if (event.key === 'ArrowDown' && rootHasChildren && rootExpanded) { event.preventDefault(); select(visible[0].component.id); rows.current.get(visible[0].component.id)?.focus(); }
      }}>
        {rootHasChildren && <button type="button" disabled={!!matching} aria-expanded={rootExpanded} aria-label={rootExpanded ? '折叠画布层级' : '展开画布层级'} title={rootExpanded ? '收起本页全部对象' : '展开本页全部对象'} onClick={e => { e.stopPropagation(); setExpanded(!expanded); }}>{rootExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</button>}<Layers size={14} /><span title={title}>{title}</span><small>页面根级</small>
      </div>
      {(rootExpanded || !rootHasChildren) && <div role="group">{visible.map(({ component: c, depth, lockedBy }, i) => {
        const hasChildren = children(c.id).length > 0;
        const item = inventory.get(c.id)!;
        const provenance = origin(c.id);
        const gameState = states.effective.get(c.id);
        const active = states.field(c, 'active'), display = states.offersDisplay(c) ? states.field(c, 'visible') : undefined;
        const stateLocked = !!lockedBy || !canEdit(c.id);
        const lockHint = lockedBy ? ` · 「${componentName(lockedBy)}」已锁定，请先解锁。` : '';
        const gameStateLabel = gameState?.active === false ? active.own ? '上级已停用' : '已停用' : gameState?.visible === false ? display?.own ? '随上级隐藏' : '游戏隐藏' : '';
        const context = [c.parentId ? c.childLayer === 'background' ? '背景子对象' : '前方子对象' : '', provenance].filter(Boolean).join(' · ');
        const description = item.detail + (context ? `\n${context}` : '') + (gameStateLabel ? `\n${gameStateLabel}：包含父对象和参数初值的结果；画布眼睛只影响编辑视图。` : '');
        const isExpanded = !!matching || !collapsed.has(c.id);
        return <div key={c.id} role="treeitem" aria-level={depth + 1} aria-expanded={hasChildren ? isExpanded : undefined} aria-selected={selectedIds.has(c.id)} tabIndex={c.id === selectedId || !selectedId && i === 0 ? 0 : -1}
          ref={element => { if (element) rows.current.set(c.id, element); else rows.current.delete(c.id); }} data-hierarchy-id={c.id} data-parent-id={c.parentId} data-game-active={gameState?.active} data-game-visible={gameState?.visible} style={{ paddingLeft: `min(${8 + (depth - 1) * 16}px, 18%)` }}
          className={`ui-hierarchy-row ${selectedIds.has(c.id) ? 'selected' : ''} ${c.editor?.hidden ? 'hidden-preview' : ''} ${dropTarget?.placement === 'inside' && dropTarget.targetId === c.id ? 'drop-target' : ''} ${dragging === c.id ? 'drag-source' : ''}`}
          draggable={selectedIds.size < 2 && !renaming} onDragStart={event => {
            if (pressedControl.current === c.id || hierarchyControl(event.target) || event.ctrlKey || event.metaKey || event.shiftKey) { event.preventDefault(); return; }
            event.dataTransfer.setData(UI_EVENT_OBJECT_MIME, JSON.stringify(uiEventObjectDragReference(project, pageId, c.id)));
            const movable = canReorder && canEdit(c.id) && !lockedBy && !matching;
            event.dataTransfer.effectAllowed = movable ? 'copyMove' : 'copy';
            if (movable) setDragging(c.id);
            setNotice(undefined); highlight(undefined);
          }}
          onPointerDownCapture={e => { pressedControl.current = hierarchyControl(e.target) ? c.id : undefined; }} onPointerDown={e => { if ((e.ctrlKey || e.metaKey || e.shiftKey) && !hierarchyControl(e.target)) e.preventDefault(); }}
          onDragOver={e => dragOver(e, rowDrop(e, c.id))} onDragLeave={dragLeave} onDrop={e => drop(e, rowDrop(e, c.id))} onDragEnd={endDrag}
          onContextMenu={e => { if (hierarchyControl(e.target)) e.preventDefault(); else contextMenu?.(e, c.id); }} onMouseEnter={() => { if (!dragging) highlight(c.id); }} onMouseLeave={() => highlight(undefined)} onClick={e => { if (!hierarchyControl(e.target)) { select(c.id, e.ctrlKey || e.metaKey || e.shiftKey); e.currentTarget.focus(); } }} onDoubleClick={e => { if (!hierarchyControl(e.target)) rename(c); }}
          onKeyDown={e => {
            if (e.target !== e.currentTarget) return;
            if (e.key === 'F2') { e.preventDefault(); rename(c); }
            else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(c.id, e.ctrlKey || e.metaKey || e.shiftKey); }
            else if (e.key === 'ArrowRight' && hasChildren) { e.preventDefault(); if (!matching) setCollapsed(s => { const n = new Set(s); n.delete(c.id); return n; }); }
            else if (e.key === 'ArrowLeft') { e.preventDefault(); if (!matching && hasChildren && !collapsed.has(c.id)) toggle(c.id); else if (c.parentId) select(c.parentId); }
            else { const next = e.key === 'ArrowDown' ? Math.min(visible.length - 1, i + 1) : e.key === 'ArrowUp' ? Math.max(0, i - 1) : e.key === 'Home' ? 0 : e.key === 'End' ? visible.length - 1 : -1; if (next >= 0) { e.preventDefault(); select(visible[next].component.id); rows.current.get(visible[next].component.id)?.focus(); } }
          }}>
          {hasChildren ? <button type="button" className="ui-hierarchy-toggle" disabled={!!matching} aria-label={`${isExpanded ? '折叠' : '展开'} ${item.name}`} onClick={e => { e.stopPropagation(); toggle(c.id); }}>{isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}</button> : <GripVertical size={12} className="ui-hierarchy-grip" />}
          <input className="ui-hierarchy-active" type="checkbox" data-ui-hierarchy-state="active" aria-label={`启用对象 ${item.name}`} title={active.title + lockHint} checked={active.own} disabled={stateLocked || !!active.source} onChange={event => changeState(c, 'active', event.currentTarget.checked)} />
          <div className="ui-hierarchy-caption">{renaming === c.id ? <input autoFocus aria-label="对象名称" value={name} maxLength={120} onFocus={e => e.currentTarget.select()} onChange={e => setName(e.target.value)} onClick={e => e.stopPropagation()} onBlur={finishRename} onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter') finishRename(); if (e.key === 'Escape') setRenaming(undefined); }} /> : <span title={`${item.name}\n${c.id}`}>{item.name}</span>}<small data-ui-hierarchy-summary={c.id} className="ui-hierarchy-inventory" title={description}>{dropTarget?.placement === 'inside' && dropTarget.targetId === c.id ? <b>↳ 松开，设为父对象</b> : <>{gameStateLabel && <span className="ui-hierarchy-game-state">{gameStateLabel} · </span>}{item.summary}{context && ` · ${context}`}</>}</small></div>
          {i === markerIndex && <span className={`ui-hierarchy-insert insert-${dropTarget!.placement}`} data-list-drop-target={dropTarget!.targetId} data-list-drop-position={dropTarget!.placement} aria-hidden="true" style={{ left: `min(${8 + (markerDepth - 1) * 16}px, 18%)` }} />}
          {c.id === referenceId && <span className="ui-hierarchy-reference" title="最后选中的对象；对齐时保持它不动。">基准</span>}
          <button type="button" className="ui-hierarchy-toggle" disabled={!canEdit(c.id)} aria-label={`${c.editor?.hidden ? '在画布显示' : '在画布隐藏'} ${componentName(c)}`} title="仅控制设计画布中的可见性（包括子对象）" onClick={e => { e.stopPropagation(); edit(c.id, c => { c.editor = { ...c.editor, hidden: !c.editor?.hidden }; }); }}>{c.editor?.hidden ? <EyeOff size={14} /> : <Eye size={14} />}</button>
          <button type="button" className="ui-hierarchy-toggle" disabled={!canEdit(c.id)} aria-label={`${c.editor?.locked ? '解锁' : '锁定'} ${componentName(c)}`} title="锁定对象及子对象的画布拖动" onClick={e => { e.stopPropagation(); edit(c.id, c => { c.editor = { ...c.editor, locked: !c.editor?.locked }; }); }}>{c.editor?.locked ? <LockKeyhole size={14} /> : <UnlockKeyhole size={14} />}</button>
        </div>;
      })}{!visible.length && <p className="ui-hierarchy-empty">{matching ? '没有匹配的对象或组件' : '点击标题栏 + 创建对象'}</p>}</div>}
    </div>
    <footer className={`ui-hierarchy-feedback${source ? ' dragging' : completed ? ' completed' : ''}`} role="status" aria-live="polite">
      {source ? <><strong>{dropError || (target ? dropTarget?.placement === 'inside' ? `松开，将「${componentName(source)}」放入「${componentName(target)}」` : `松开，将「${componentName(source)}」移到「${componentName(target)}」${dropTarget?.placement === 'before' ? '之前' : '之后'}` : dropTarget?.targetId === null ? `松开，将「${componentName(source)}」移到页面根级` : '拖到行间排序，拖到行中设置父级')}</strong><span>{dropTarget?.placement !== 'inside' && dropParent === source.parentId ? '调整列表顺序 · 显示层级保持原值' : '画面位置与大小保持不变。'}</span></>
        : completed ? <><strong>{notice?.placement !== 'inside' ? `已调整「${componentName(completed)}」的列表位置` : completedParent ? `已将「${componentName(completed)}」放入「${componentName(completedParent)}」` : `已将「${componentName(completed)}」移到页面根级`}</strong><span>{notice?.placement !== 'inside' ? '显示层级不变' : '位置不变'}</span></>
          : <>拖到行间排序，拖到行中设为子对象。<br />拖到页面名称移到根级。<br />显示层级在右侧属性中设置。</>}
    </footer>
  </aside>;
}
