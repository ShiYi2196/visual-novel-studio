import { memo, useEffect, useId, useMemo, useRef, useState, type DragEvent } from 'react';
import { ChevronRight, Clapperboard, Film, Folder, FolderOpen, FolderPlus, Image, Layers, ListFilter, Plus, Search, SearchX, Shapes, Sparkles, Square, SquarePlus, Type, UserRound, Workflow, X } from 'lucide-react';
import { blueprintCatalog } from '../core/blueprint';
import { createContentFolder, moveContent } from '../core/content-browser';
import { effectiveCharacter, type Project, type VisualObject } from '../core/model';
import { timelineNodeTypes } from '../core/performance-timeline';
import { isTimelineResource } from '../core/project-resources';
import type { Commit } from './editor';
import type { AssetUrl } from './StageEditor';
import { LibraryImage, TimelineLibraryMedia } from './TimelineLibraryMedia';
import { libraryListing, type LibraryTab, type MediaFilter } from './performance-library-model';
import './performance-library.css';

type ActionType = (typeof timelineNodeTypes)[number] | 'image' | 'audio' | 'video';
const tabs = [
  { id: 'media', label: '素材', icon: Clapperboard }, { id: 'characters', label: '角色', icon: UserRound },
  { id: 'actions', label: '添加', icon: SquarePlus }, { id: 'compositions', label: '组合', icon: Layers },
] as const;
const objects = [
  { content: 'text', name: '文字', icon: Type }, { content: 'image', name: '图片', icon: Image }, { content: 'video', name: '视频', icon: Film },
  { content: 'solid', name: '色块', icon: Square }, { content: 'group', name: '组合', icon: Layers }, { content: 'particles', name: '粒子效果', icon: Sparkles },
] as const;
const dragKeys = {
  'application/vns-asset': 'asset:', 'application/vns-character': 'character:',
  'application/vns-timeline': 'timeline:', 'application/vns-blueprint': 'blueprint:',
};
const copy = (type: string, id: string) => (event: DragEvent<HTMLButtonElement>) => { event.dataTransfer.setData(type, id); event.dataTransfer.effectAllowed = 'copy'; };
const mediaBatchSize = 60;

export type PerformanceLibraryActions = {
  add: (type: ActionType, assetId?: string, characterId?: string) => void;
  compositionAdd?: (content: VisualObject['content'], assetId?: string) => void;
  resourceAdd?: (id: string) => void;
};
export const PerformanceLibrary = memo(function PerformanceLibrary({ project, assetUrl, add, commit, compositionAdd, insideComposition = false, resourceAdd, currentGraphId }: PerformanceLibraryActions & {
  project: Project; assetUrl: AssetUrl; commit: Commit; insideComposition?: boolean; currentGraphId?: string;
}) {
  const [tab, setTab] = useState<LibraryTab>('media'), [query, setQuery] = useState(''), [filter, setFilter] = useState<MediaFilter>('all');
  const [folderId, setFolderId] = useState<string>();
  const [mediaLimit, setMediaLimit] = useState(mediaBatchSize);
  const list = useRef<HTMLDivElement>(null), searchBox = useRef<HTMLInputElement>(null), prefix = useId();
  useEffect(() => { setFolderId(undefined); setFilter('all'); setQuery(''); }, [project.id]);
  const activeFilter = insideComposition && filter === 'audio' ? 'all' : filter;
  const changeTab = (id: LibraryTab) => { if (id !== tab) { setFolderId(undefined); setTab(id); } };
  useEffect(() => { if (list.current) list.current.scrollTop = 0; setMediaLimit(mediaBatchSize); }, [project.id, tab, query, folderId, activeFilter]);
  const search = query.trim().toLocaleLowerCase();
  const matches = (name: string) => name.toLocaleLowerCase().includes(search);
  const { trail, visibleFolders, assets, resources, characters } = useMemo(() => libraryListing(project, tab, folderId, search, activeFilter, insideComposition, currentGraphId), [project, tab, folderId, search, activeFilter, insideComposition, currentGraphId]);
  const commands = tab === 'actions' && !insideComposition ? timelineNodeTypes.filter(type => matches(blueprintCatalog[type].name)) : [];
  const visualObjects = tab === 'actions' && compositionAdd ? objects.filter(object => matches(object.name)) : [];
  const assetCards = useMemo(() => assets.slice(0, mediaLimit).map(asset => ({ asset, src: assetUrl(asset.id) })), [assets, mediaLimit, assetUrl]);
  const characterCards = useMemo(() => characters.map(item => {
    const effective = effectiveCharacter(project, item.id)!;
    const portrait = effective.expressions.find(expression => expression.id === effective.defaultExpressionId) ?? effective.expressions[0];
    return { item, portrait, src: portrait ? assetUrl(portrait.assetId) : undefined };
  }), [characters, project, assetUrl]);
  const count = assets.length + characters.length + resources.length + commands.length + visualObjects.length;
  const clear = () => { setQuery(''); searchBox.current?.focus(); };
  const dropInto = (event: DragEvent<HTMLButtonElement>, id: string) => {
    for (const [type, prefix] of Object.entries(dragKeys)) {
      const value = event.dataTransfer.getData(type);
      if (!value) continue;
      event.preventDefault(); event.stopPropagation();
      commit('移动演出素材到文件夹', draft => { moveContent(draft, [prefix + value], id); });
      break;
    }
  };
  const rootName = '全部' + (tab === 'characters' ? '角色' : tab === 'compositions' ? '组合' : '素材');
  const commandButtons = commands.map(type => <button type="button" key={type} className="performance-library-action library-command" draggable onDragStart={copy('application/vns-timeline-action', type)} onClick={() => add(type)}><Workflow size={14} aria-hidden="true" /><span>{blueprintCatalog[type].name}</span><Plus size={12} aria-hidden="true" /></button>);
  return <aside className="performance-library" aria-label="演出素材库">
    <div className="performance-library-tabs" role="tablist" aria-label="演出素材分类">{tabs.map(({ id, label, icon: Icon }, index) => <button type="button" key={id} role="tab" id={`${prefix}-${id}`} aria-controls={tab === id ? prefix + '-items' : undefined} tabIndex={tab === id ? 0 : -1} aria-selected={tab === id} onClick={() => changeTab(id)} onKeyDown={event => {
      if (event.nativeEvent.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
      const next = event.key === 'ArrowRight' ? (index + 1) % tabs.length : event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : undefined;
      if (next === undefined) return;
      event.preventDefault(); event.stopPropagation(); changeTab(tabs[next].id); document.getElementById(`${prefix}-${tabs[next].id}`)?.focus();
    }}><Icon size={16} aria-hidden="true" /><span>{label}</span></button>)}</div>
    <div className="library-tools"><div className="performance-library-search"><Search size={14} aria-hidden="true" /><input ref={searchBox} aria-label="搜索演出素材" placeholder={'搜索' + (tab === 'actions' ? '对象或指令' : tab === 'characters' ? '角色' : tab === 'compositions' ? '组合' : '素材')} value={query} onChange={event => setQuery(event.target.value)} onKeyDown={event => { if (event.key === 'Escape' && !event.nativeEvent.isComposing && query) { event.preventDefault(); event.stopPropagation(); clear(); } }} />
      {query && <button type="button" aria-label="清空素材搜索" title="清空素材搜索" onClick={clear}><X size={13} /></button>}</div>
      {tab === 'media' && <label className="library-kind-filter" data-active={activeFilter !== 'all'} title="筛选素材类型"><ListFilter size={13} aria-hidden="true" /><select aria-label="筛选素材类型" value={activeFilter} onChange={event => setFilter(event.target.value as MediaFilter)}><option value="all">全部</option><option value="image">图片</option><option value="video">视频</option>{!insideComposition && <option value="audio">音频</option>}</select></label>}</div>
    {tab !== 'actions' && <nav className="performance-library-folders" aria-label="演出素材文件夹"><FolderOpen size={14} aria-hidden="true" />
      <ol><li><button type="button" aria-current={!folderId ? 'location' : undefined} onClick={() => setFolderId(undefined)}>{rootName}</button></li>{trail.map(folder => <li key={folder.id}><ChevronRight size={11} aria-hidden="true" /><button type="button" title={folder.name} aria-current={folder.id === folderId ? 'location' : undefined} onClick={() => setFolderId(folder.id)}>{folder.name}</button></li>)}</ol>
      <span className="library-result-count" aria-label={`${count} 项`}>{count}</span>
      {tab === 'characters' && <button type="button" className="library-new-folder" aria-label="创建角色分类" title="创建角色分类" onClick={() => commit('创建角色分类', draft => { for (const name of ['主角', '重要NPC', 'NPC']) createContentFolder(draft, name, folderId); })}><FolderPlus size={15} /></button>}
    </nav>}
    <div ref={list} className="performance-library-items" id={prefix + '-items'} role="tabpanel" aria-labelledby={`${prefix}-${tab}`}>
      {!!visibleFolders.length && <div className="library-folder-strip" role="group" aria-label="子文件夹">{visibleFolders.map(folder => <button key={folder.id} type="button" className="performance-library-item performance-library-folder" aria-label={'打开文件夹 ' + folder.name} onClick={() => setFolderId(folder.id)} onDragOver={event => { if (event.dataTransfer.types.some(type => type in dragKeys)) event.preventDefault(); }} onDrop={event => dropInto(event, folder.id)}><Folder size={13} aria-hidden="true" /><span>{folder.name}</span></button>)}</div>}
      {assetCards.map(({ asset, src }) => <TimelineLibraryMedia key={'asset:' + asset.id} asset={asset} src={src} onAdd={() => compositionAdd && asset.kind !== 'audio' ? compositionAdd(asset.kind === 'video' ? 'video' : 'image', asset.id) : add(asset.kind === 'image' ? 'image' : asset.kind === 'video' ? 'video' : 'audio', asset.id)} />)}
      {assetCards.length < assets.length && <button type="button" className="library-more-media" onClick={() => setMediaLimit(previous => previous + mediaBatchSize)}>显示更多素材（剩余 {assets.length - assetCards.length}）</button>}
      {characterCards.map(({ item, portrait, src }) => <button type="button" key={item.id} className="performance-library-item library-list-card" data-library-kind="character" draggable aria-label={'添加角色 ' + item.name} title={`${item.name} · 点击添加到播放头，或拖入轨道`} onDragStart={copy('application/vns-character', item.id)} onClick={() => add('showCharacter', undefined, item.id)}><span className="library-art" aria-hidden="true"><LibraryImage portrait src={src} /></span><span className="library-card-copy"><strong>{item.name}</strong><small>{portrait?.name ?? '角色'}</small></span><Plus className="library-card-add" size={13} aria-hidden="true" /></button>)}
      {resources.map(graph => <button type="button" key={graph.id} className="performance-library-item library-list-card" data-library-kind="composition" draggable aria-label={'添加组合资源 ' + graph.name} title={`${graph.name} · 点击添加到播放头，或拖入轨道`} onDragStart={copy(isTimelineResource(graph) ? 'application/vns-timeline' : 'application/vns-blueprint', graph.id)} onClick={() => resourceAdd?.(graph.id)}><span className="library-art" aria-hidden="true"><Layers size={18} /></span><span className="library-card-copy"><strong>{graph.name}</strong><small>{graph.visualComposition ? '画面组合' : '时间轴组合'}</small></span><Plus className="library-card-add" size={13} aria-hidden="true" /></button>)}
      {!!visualObjects.length && <><div className="library-group-label">画面对象</div>{visualObjects.map(({ content, name, icon: Icon }) => <button key={content} type="button" className="performance-library-action" draggable onDragStart={copy('application/vnd.vns-composition-object', content)} onClick={() => compositionAdd?.(content)}><Icon size={15} aria-hidden="true" /><span>{name}</span></button>)}</>}
      {!!commands.length && (search ? <><div className="library-group-label">演出指令</div>{commandButtons}</> : <details className="performance-library-commands"><summary>演出指令</summary>{commandButtons}</details>)}
      {!count && !visibleFolders.length && <div className="performance-library-empty" role="status">{search ? <SearchX size={23} /> : tab === 'characters' ? <UserRound size={23} /> : tab === 'compositions' ? <Layers size={23} /> : tab === 'actions' ? <Shapes size={23} /> : <Clapperboard size={23} />}<strong>{search ? '没有匹配的内容' : tab === 'characters' ? '暂无角色' : tab === 'compositions' ? '暂无组合资源' : '暂无素材'}</strong>
        {search ? <button type="button" onClick={clear}>清除搜索条件</button> : tab === 'media' && activeFilter !== 'all' ? <button type="button" onClick={() => setFilter('all')}>显示全部类型</button> : folderId && <small>此文件夹为空</small>}</div>}
    </div>
  </aside>;
});
