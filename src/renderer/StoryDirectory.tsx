import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, ChevronDown, ChevronRight, Layers, ListTree, PanelLeftClose, PanelLeftOpen, PencilLine, Plus, Search, Trash2 } from 'lucide-react';
import type { Project } from '../core/model';
import { IconButton } from './components';
import { searchStory, storySearchIndex, type StorySearchEntry } from '../core/story-search';
import { useStableCallbacks } from './useStableCallbacks';
import { initialStoryDirectoryCollapsed } from '../core/story-graph';
import './story-authoring-controls.css';

const StoryChapterRow = memo(function StoryChapterRow({ id, name, active, expanded, selectable, removeDisabled, toggle, select, remove }: {
  id: string; name: string; active: boolean; expanded: boolean; selectable: boolean; removeDisabled: boolean;
  toggle: (id: string) => void; select: (id: string) => void; remove: (id: string) => void;
}) {
  return <div className={`chapter-row ${active ? 'active' : ''}`}>
    {selectable && <button className="chapter-toggle" aria-label={`${expanded ? '收起' : '展开'}目录章节：${name}`} aria-expanded={expanded} onClick={() => toggle(id)}>{expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}</button>}
    <button className="chapter-label" title={name} aria-current={active ? 'location' : undefined} aria-expanded={selectable ? undefined : expanded} onClick={() => select(id)}>{!selectable && (expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />)}<BookOpen size={14} /><span>{name}</span></button>
    <IconButton title="删除章节" disabled={removeDisabled} onClick={() => remove(id)}><Trash2 size={12} /></IconButton>
  </div>;
});

const StorySceneRow = memo(function StorySceneRow({ id, name, active, expanded, count, removeDisabled, toggle, select, rename, remove }: {
  id: string; name: string; active: boolean; expanded: boolean; count: number; removeDisabled: boolean;
  toggle: (id: string) => void; select: (id: string) => void; rename: (id: string) => void; remove: (id: string) => void;
}) {
  return <div className={`scene-row ${active ? 'active' : ''}`}>
    <button title={name} aria-current={active ? 'location' : undefined} onClick={() => select(id)} onDoubleClick={() => rename(id)}><Layers size={14} /><span>{name}</span><small>{count}</small></button>
    <button type="button" className="scene-toggle" aria-label={`${expanded ? '收起' : '展开'}小章节：${name}`} aria-expanded={expanded} onClick={() => toggle(id)}>{expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}</button>
    {active && <IconButton title="重命名小章节" onClick={() => rename(id)}><PencilLine size={13} /></IconButton>}
    <IconButton title="删除小章节" disabled={removeDisabled} onClick={() => remove(id)}><Trash2 size={12} /></IconButton>
  </div>;
});

const StoryNodeRow = memo(function StoryNodeRow({ id, label, kind, active, select }: {
  id: string; label: string; kind: Project['nodes'][number]['kind']; active: boolean; select: (id: string) => void;
}) {
  return <button className={`tree-node ${active ? 'active' : ''}`} title={label} aria-current={active ? 'location' : undefined} onClick={() => select(id)}><span className={`node-dot ${kind}`} /><span>{label}</span></button>;
});

export function StoryDirectory({ project, open, toggle, sceneId, nodeId, selectScene, selectNode, addScene, addChapter, renameScene, removeScene, removeChapter, selectChapter, activeChapterId }: {
  project: Project; open: boolean; toggle: () => void; sceneId: string; nodeId?: string;
  selectScene: (id: string) => void; selectNode: (id: string, lineId?: string) => void;
  addScene: () => void; addChapter: () => void; renameScene: (id: string) => void; removeScene: (id: string) => void; removeChapter: (id: string) => void;
  selectChapter?: (id: string) => void; activeChapterId?: string;
}) {
  const [query, setQuery] = useState('');
  const search = useRef<HTMLInputElement>(null);
  const [collapsed, setCollapsed] = useState<string[]>(() => initialStoryDirectoryCollapsed(project, sceneId, activeChapterId));
  const [sceneExpansion, setSceneExpansion] = useState<Record<string, boolean>>({});
  const [showContent, setShowContent] = useState(false);
  const actions = useStableCallbacks({
    toggleChapter: (id: string) => setCollapsed(previous => previous.includes(id) ? previous.filter(item => item !== id) : [...previous, id]),
    selectChapter: (id: string) => {
      if (selectChapter) { setCollapsed(previous => previous.includes(id) ? previous.filter(item => item !== id) : previous); selectChapter(id); }
      else setCollapsed(previous => previous.includes(id) ? previous.filter(item => item !== id) : [...previous, id]);
    },
    toggleScene: (id: string) => setSceneExpansion(previous => ({ ...previous, [id]: !(previous[id] ?? (id === sceneId || !!selectChapter && project.scenes.find(scene => scene.id === id)?.chapterId === activeChapterId)) })),
    selectScene: (id: string) => { setSceneExpansion(previous => ({ ...previous, [id]: true })); selectScene(id); },
    selectNode, renameScene, removeScene, removeChapter,
  });
  const sceneIndex = useMemo(() => {
    const byChapter = new Map<string, Project['scenes']>();
    const chapterByScene = new Map<string, string>();
    for (const scene of project.scenes) {
      const scenes = byChapter.get(scene.chapterId);
      if (scenes) scenes.push(scene); else byChapter.set(scene.chapterId, [scene]);
      if (!chapterByScene.has(scene.id)) chapterByScene.set(scene.id, scene.chapterId);
    }
    return { byChapter, chapterByScene };
  }, [project.scenes]);
  const nodeIndex = useMemo(() => {
    const byScene = new Map<string, Project['nodes']>();
    const entryScenes = new Set<string>();
    for (const node of project.nodes) {
      const nodes = byScene.get(node.sceneId);
      if (nodes) nodes.push(node); else byScene.set(node.sceneId, [node]);
      if (node.id === project.entryId) entryScenes.add(node.sceneId);
    }
    return { byScene, entryScenes };
  }, [project.nodes, project.entryId]);
  const entryChapters = useMemo(() => new Set(project.scenes.filter(scene => nodeIndex.entryScenes.has(scene.id)).map(scene => scene.chapterId)), [project.scenes, nodeIndex.entryScenes]);
  useEffect(() => { setQuery(''); setCollapsed(initialStoryDirectoryCollapsed(project, sceneId, activeChapterId)); setSceneExpansion({}); }, [project.id]);
  useEffect(() => {
    const chapterId = activeChapterId ?? sceneIndex.chapterByScene.get(sceneId);
    if (chapterId) setCollapsed(previous => previous.includes(chapterId) ? previous.filter(id => id !== chapterId) : previous);
  }, [sceneId, activeChapterId]);
  useEffect(() => { setSceneExpansion(previous => previous[sceneId] === false ? { ...previous, [sceneId]: true } : previous); }, [sceneId]);
  const searching = !!query.trim();
  const index = useMemo(() => open && searching ? storySearchIndex(project) : [], [open, searching, project.chapters, project.scenes, project.nodes, project.characters]);
  const results = useMemo(() => searchStory(index, query), [index, query]);
  const collapsedIds = useMemo(() => new Set(collapsed), [collapsed]);
  const selectResult = (entry: StorySearchEntry) => {
    setSceneExpansion(previous => ({ ...previous, [entry.sceneId]: true }));
    entry.nodeId ? selectNode(entry.nodeId, entry.lineId) : selectScene(entry.sceneId);
  };
  if (!open) return <aside className="story-directory-rail" aria-label="剧情目录已收起"><IconButton title="展开剧情目录" onClick={toggle}><PanelLeftOpen size={16} /></IconButton><span>剧情目录</span></aside>;
  return <aside className="sidebar story-directory" aria-label="剧情目录">
    <div className="story-directory-heading"><BookOpen size={15} /><strong>剧情目录</strong><div className="spacer" /><IconButton title="收起剧情目录" onClick={toggle}><PanelLeftClose size={16} /></IconButton></div>
    <div className="sidebar-search"><Search size={14} /><input ref={search} aria-label="搜索剧情目录" placeholder="搜索章节或对白…" value={query} onChange={event => setQuery(event.target.value)} onKeyDown={event => {
      if (event.nativeEvent.isComposing || event.keyCode === 229) return;
      if (event.key === 'Escape' && query) { event.preventDefault(); event.stopPropagation(); setQuery(''); }
      if (event.key === 'Enter' && results.entries[0]) { event.preventDefault(); event.stopPropagation(); selectResult(results.entries[0]); }
    }} />{query && <button type="button" className="story-search-clear" aria-label="清除剧情搜索" title="清除搜索（Esc）" onClick={() => { setQuery(''); search.current?.focus(); }}>×</button>}</div>
    <div className="sidebar-heading story-author-directory-summary"><span>{project.chapters.length} 章 · {project.scenes.length} 小章节</span><div className="spacer" />{!selectChapter && <IconButton title="显示未命名的对白和演出" aria-pressed={showContent} disabled={searching} onClick={() => setShowContent(value => !value)}><ListTree size={14} /></IconButton>}</div>
    <div className="story-directory-actions" role="group" aria-label="添加剧情目录项">
      <button type="button" className="small-button" title="添加章节" aria-label="添加章节" onClick={addChapter}><Plus size={13} />章节</button>
      <button type="button" className="small-button" title="在当前章节下添加小章节" aria-label="添加小章节" onClick={addScene}><Plus size={13} />小章节</button>
    </div>
    <div className="sidebar-scroll">
      {searching ? <div className="story-search-results" aria-label="剧情搜索结果">
        <p className="story-search-count" role="status">{results.total ? `${results.total} 条匹配${results.total > results.entries.length ? ` · 显示前 ${results.entries.length} 条` : ''}` : '没有找到匹配内容'}</p>
        {!results.total && <p className="story-search-hint">可搜索对白、发言角色、选项或章节名，用空格组合关键词。</p>}
        {results.entries.map(entry => <button key={entry.key} className="story-search-result" onClick={() => selectResult(entry)} title={entry.label}>
          <small>{entry.kind} · {entry.context}</small><span>{entry.label}</span>
        </button>)}
        {results.total > results.entries.length && <p className="story-search-hint">添加章节或角色名可缩小范围。</p>}
      </div> : project.chapters.map(chapter => {
        const scenes = sceneIndex.byChapter.get(chapter.id) ?? [];
        const expanded = !collapsedIds.has(chapter.id);
        return <div className="chapter-tree" key={chapter.id}>
          <StoryChapterRow id={chapter.id} name={chapter.name} active={activeChapterId === chapter.id} expanded={expanded} selectable={!!selectChapter}
            removeDisabled={project.chapters.length <= 1 || entryChapters.has(chapter.id)} toggle={actions.toggleChapter} select={actions.selectChapter} remove={actions.removeChapter} />
          {expanded && scenes.map(scene => {
            const nodes = nodeIndex.byScene.get(scene.id) ?? [];
            const sceneExpanded = sceneExpansion[scene.id] ?? (scene.id === sceneId || !!selectChapter && chapter.id === activeChapterId);
            return <div key={scene.id} data-story-directory-scene={scene.id}>
            <StorySceneRow id={scene.id} name={scene.name} active={scene.id === sceneId} expanded={sceneExpanded} count={nodes.length}
              removeDisabled={project.scenes.length <= 1 || nodeIndex.entryScenes.has(scene.id)} toggle={actions.toggleScene} select={actions.selectScene} rename={actions.renameScene} remove={actions.removeScene} />
            {sceneExpanded && nodes.filter(node => showContent || !!selectChapter || node.textHeading !== false).map(node => <StoryNodeRow id={node.id} key={node.id} active={node.id === nodeId} kind={node.kind} select={actions.selectNode}
              label={node.textHeading === false && node.kind === 'passage' ? node.lines.find(line => line.text.trim())?.text.slice(0, 24) ?? '演出' : node.textHeading === false && node.kind === 'choice' ? '选择：' + node.prompt : node.name} />)}
          </div>; })}
        </div>;
      })}
    </div>
  </aside>;
}
