import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Search, X } from 'lucide-react';
import type { Project } from '../core/model';
import { filterPlayerFlowSourceTree, playerFlowSourceTree, playerFlowTreeItems, type PlayerFlowSource, type PlayerFlowSourceItem, type ScriptPlayerFlowSelectionChange } from '../core/player-flow-authoring';
import { UiFlowAuthoringDialog } from './UiFlowAuthoringDialog';
import { IconButton } from './components';

const sourceKind = { chapter: '章节', scene: '小章节', node: '段落' };

export function UiFlowSourcePicker({ project, mode, title, current, occupied, existing, disabled, close, onApply }: {
  project: Project; mode: 'script' | 'add' | 'repair'; title: string; current?: ReadonlyMap<string, string>; occupied?: ReadonlySet<string>;
  existing?: ReadonlyMap<string, string>;
  disabled?: boolean; close: () => void; onApply: (changes: ScriptPlayerFlowSelectionChange[]) => boolean;
}) {
  const tree = useMemo(() => playerFlowSourceTree(project, mode === 'script' ? 'script' : 'custom'), [project.chapters, project.scenes, project.nodes, project.characters, mode]);
  const all = useMemo(() => new Map(playerFlowTreeItems(tree).map(item => [item.key, item])), [tree]);
  const [query, setQuery] = useState(''), [open, setOpen] = useState<Set<string>>(() => new Set(tree.slice(0, 1).map(item => item.key)));
  const [searchClosed, setSearchClosed] = useState<Set<string>>(() => new Set());
  const [initial] = useState(() => new Map(current));
  const [staged, setStaged] = useState<Map<string, string | undefined>>(() => new Map()), [error, setError] = useState('');
  const [locateKey, setLocateKey] = useState<string>();
  const treePane = useRef<HTMLDivElement>(null);
  const filtered = useMemo(() => filterPlayerFlowSourceTree(tree, query), [tree, query]);
  const searching = !!query.trim();
  const selected = new Map(initial);
  for (const [id, key] of staged) { if (key) selected.set(id, key); else selected.delete(id); }
  const invalid = [...staged].some(([nodeId, key]) => key !== undefined && all.get(key)?.source?.nodeId !== nodeId);
  const changes: ScriptPlayerFlowSelectionChange[] = [...staged].flatMap(([nodeId, key]) => {
    const owner = key ? all.get(key)?.source?.owner : undefined;
    return key === initial.get(nodeId) || key && !owner ? [] : [{ nodeId, previousKey: initial.get(nodeId), owner }];
  });
  const isBlocked = (source: PlayerFlowSource | undefined) => !!source && (occupied?.has(source.nodeId) || selected.has(source.nodeId) && !all.has(selected.get(source.nodeId)!));
  useLayoutEffect(() => {
    if (!locateKey) return;
    const row = treePane.current?.querySelector(`[data-flow-source="${CSS.escape(locateKey)}"]`);
    row?.scrollIntoView({ block: 'nearest' });
    row?.querySelector<HTMLElement>('input:not(:disabled), button')?.focus({ preventScroll: true });
    setLocateKey(undefined);
  }, [locateKey]);
  const locate = (item: PlayerFlowSourceItem) => {
    setQuery('');
    setSearchClosed(new Set());
    const ancestors = (roots: readonly PlayerFlowSourceItem[]): string[] | undefined => {
      for (const candidate of roots) {
        if (candidate.key === item.key) return [];
        const path = ancestors(candidate.children);
        if (path) return [candidate.key, ...path];
      }
    };
    setOpen(previous => new Set([...previous, ...(ancestors(tree) ?? [])]));
    setLocateKey(item.key);
  };
  const write = (items: readonly PlayerFlowSourceItem[], checked: boolean, onlyEmpty = false) => {
    setError('');
    setStaged(before => {
      const next = mode === 'repair' ? new Map<string, string | undefined>() : new Map(before);
      for (const item of items) if (item.source && !isBlocked(item.source)) {
        const id = item.source.nodeId;
        if (onlyEmpty && (next.has(id) ? next.get(id) : initial.get(id))) continue;
        if (!checked && !selected.has(id)) continue;
        const key = checked ? item.key : undefined;
        if (key === initial.get(id)) next.delete(id); else next.set(id, key);
      }
      return next;
    });
  };
  const render = (item: PlayerFlowSourceItem) => {
    const expanded = searching ? !searchClosed.has(item.key) : open.has(item.key);
    const source = item.source, chosen = source ? selected.get(source.nodeId) ?? existing?.get(source.nodeId) : undefined;
    const blocked = isBlocked(source), checked = chosen !== undefined;
    const descendantItems = item.kind === 'node' ? [] : playerFlowTreeItems(item.children).filter(child => child.source && !isBlocked(child.source));
    const childIds = new Set(descendantItems.map(child => child.source!.nodeId));
    if (source) childIds.delete(source.nodeId);
    const canExpand = !!(item.children.length || item.lines.length);
    const alias = chosen !== undefined && chosen !== item.key;
    const sourceName = alias ? all.get(chosen)?.name : undefined;
    const selectionDisabled = disabled || !source || blocked;
    const choiceType = mode === 'repair' ? 'radio' : 'checkbox';
    return <li key={item.key} data-flow-source={item.key} data-flow-source-entry={source?.nodeId}>
      <div className="ui-flow-source-row">
        {canExpand ? <button type="button" className="icon-button ui-flow-source-expand" aria-label={`${expanded ? '折叠' : '展开'}${sourceKind[item.kind]}：${item.name}`} aria-expanded={expanded} onClick={() => {
          if (searching) setSearchClosed(previous => toggled(previous, item.key)); else setOpen(previous => toggled(previous, item.key));
        }}>{expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</button> : <span className="ui-flow-source-expand" />}
        <label>
          <input type={choiceType} aria-label={`${sourceKind[item.kind]}入口：${item.name}`} checked={checked} disabled={selectionDisabled} onChange={event => write([item], event.target.checked)} />
          <span><strong>{item.name}</strong><small>{sourceKind[item.kind]}{!source ? ' · 无入口' : occupied?.has(source.nodeId) ? ` · 已在本图${sourceName ? ` · 来源「${sourceName}」` : ''}` : alias ? ` · 同一入口已选${sourceName ? ` · 来源「${sourceName}」` : ''}` : item.promotesHeading ? ' · 使用此来源时添加剧本段落标题' : item.lines.length ? ` · ${item.lines.length} 句正文` : ''}</small></span>
        </label>
        {alias && !selectionDisabled && <button type="button" className="text-button ui-flow-source-use-name" aria-label={`改用${sourceKind[item.kind]}名称：${item.name}`} onClick={() => write([item], true)}>用此名称</button>}
        {mode !== 'repair' && childIds.size > 0 && <div className="ui-flow-source-bulk">
          <button type="button" className="text-button" disabled={disabled || ![...childIds].some(id => !selected.has(id))} aria-label={`勾选子项：${item.name}`} onClick={() => write(descendantItems.filter(child => childIds.has(child.source!.nodeId)), true, true)}>勾选子项</button>
          {[...childIds].some(id => selected.has(id)) && <button type="button" className="text-button" disabled={disabled} aria-label={`取消子项：${item.name}`} onClick={() => write(descendantItems.filter(child => childIds.has(child.source!.nodeId)), false)}>取消子项</button>}
        </div>}
      </div>
      {expanded && !!item.lines.length && <ul className="ui-flow-source-lines" aria-label={`${item.name}的正文`}>
        {item.lines.map(line => <li key={line.id} data-flow-source-line={line.id}>
          <label>
            <input type={choiceType} checked={checked} disabled={selectionDisabled} aria-label={`通过${line.speaker === '旁白' ? '旁白' : `${line.speaker}的台词`}勾选段落入口：${item.name}，${line.text}`} onChange={event => write([item], event.target.checked)} />
            <strong>{line.speaker}</strong><span>{line.text}</span>
          </label>
        </li>)}
      </ul>}
      {expanded && !!item.children.length && <ul className="ui-flow-source-children">{item.children.map(render)}</ul>}
    </li>;
  };
  return <UiFlowAuthoringDialog label={title} scope={mode === 'script' ? '工程共用 · 跟随剧本的剧情图' : '仅此剧情流程图'} close={close} actions={<>
    {(error || invalid) && <p role="alert">{error || '剧情入口已变化。请重新打开窗口确认选择。'}</p>}
    <button type="button" className="small-button" onClick={close}>取消</button>
    <button type="button" className="primary" disabled={disabled || invalid || !changes.length} onClick={() => {
      if (onApply(changes)) close(); else setError('剧情入口已变化。请重新打开窗口确认选择。');
    }}>{mode === 'repair' ? '确认修复' : mode === 'script' ? '应用选择' : `确认添加${changes.length ? `（${changes.length}）` : ''}`}</button>
  </>}>
    <div className="ui-flow-dialog-tools">
      <label className="ui-flow-source-search"><Search size={15} /><input type="search" placeholder="搜索章节、段落或旁白／台词" aria-label="搜索剧情来源" data-dialog-initial value={query} onChange={event => { setQuery(event.target.value); setSearchClosed(new Set()); }} /></label>
      <p>{mode === 'repair' ? '选择替代入口，保留原节点的文字、外观和位置。' : '旁白与台词勾选所属段落。章节复选框只选入口，批量选择使用“勾选子项”。'}</p>
    </div>
    <div className="ui-flow-dialog-body ui-flow-dialog-split ui-flow-source-body">
      <div className="ui-flow-dialog-scroll" ref={treePane}>
        {filtered.length ? <ul className="ui-flow-source-tree" aria-label="剧情来源目录">{filtered.map(render)}</ul> : <p className="muted">没有匹配的剧情。</p>}
      </div>
      <aside className="ui-flow-dialog-scroll ui-flow-source-summary" aria-label="已选剧情摘要">
        <h3>{mode === 'script' ? `已显示 ${selected.size} 个入口` : `已选 ${selected.size} 个入口`}</h3>
        {mode === 'script' && <p>待应用 {changes.length} 项</p>}
        {!selected.size && <p>尚未选择剧情。</p>}
        <ul>{[...selected].map(([id, key]) => {
          const item = all.get(key);
          return <li key={id}>{item ? <button type="button" className="ui-flow-source-summary-locate" aria-label={`在目录中定位：${item.name}`} onClick={() => locate(item)}><strong>{item.name}</strong><small>{item.path}</small></button> : <span>{id}</span>}{item && !isBlocked(item.source) && <IconButton title={`取消选择：${item.name}`} disabled={disabled} onClick={() => write([item], false)}><X size={14} /></IconButton>}</li>;
        })}</ul>
        {mode === 'script' && changes.some(change => !change.owner) && <div className="ui-flow-source-removed"><h3>待隐藏</h3><ul>{changes.filter(change => !change.owner).map(change => {
          const item = all.get(initial.get(change.nodeId) ?? '');
          return item && <li key={change.nodeId}><span>{item.name}</span><button type="button" className="text-button" disabled={disabled} onClick={() => write([item], true)}>保留</button></li>;
        })}</ul></div>}
      </aside>
    </div>
  </UiFlowAuthoringDialog>;
}

function toggled(previous: Set<string>, key: string): Set<string> {
  const result = new Set(previous);
  if (result.has(key)) result.delete(key); else result.add(key);
  return result;
}
